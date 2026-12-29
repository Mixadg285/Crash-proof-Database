import { describe, expect, test } from "vitest";
import { checkOneLeaderPerTerm } from "../src/checks/invariants";
import { createNode, step } from "../src/raft/node";
import type { Effect, LogEntry, Message, NodeState, StepResult } from "../src/raft/types";
import { Cluster } from "../src/sim/cluster";
import { SeededRandom } from "../src/sim/random";

// ---- One server at a time: the voting rules ----

const PEERS = ["S2", "S3", "S4", "S5"];

const node = (changes: Partial<NodeState> = {}): NodeState => ({
  ...createNode("S1", PEERS),
  ...changes,
});

const receive = (state: NodeState, from: string, message: Message): StepResult =>
  step(state, { type: "message", from, message });

const requestVote = (candidateId: string, term: number, lastLogTerm = 0, lastLogIndex = 0) =>
  ({ type: "RequestVote", term, candidateId, lastLogTerm, lastLogIndex }) as const;

const vote = (term: number) => ({ type: "RequestVoteReply", term, voteGranted: true }) as const;

const logWithTerms = (...terms: number[]): LogEntry[] =>
  terms.map((term, i) => ({ term, index: i + 1, command: { kind: "noop" } }));

const grantedVote = ({ effects }: StepResult): boolean =>
  effects.some(
    (e) => e.type === "send" && e.message.type === "RequestVoteReply" && e.message.voteGranted,
  );

const setsTimer = ({ effects }: StepResult): boolean =>
  effects.some((e) => e.type === "setTimer");

describe("voting", () => {
  test("votes for only one candidate per term, but repeats a vote if asked again", () => {
    const first = receive(node(), "S2", requestVote("S2", 1));
    expect(grantedVote(first)).toBe(true);
    expect(grantedVote(receive(first.state, "S3", requestVote("S3", 1)))).toBe(false);
    expect(grantedVote(receive(first.state, "S2", requestVote("S2", 1)))).toBe(true);
    expect(grantedVote(receive(first.state, "S3", requestVote("S3", 2)))).toBe(true);
  });

  test("refuses a candidate from an older term", () => {
    const result = receive(node({ currentTerm: 5 }), "S2", requestVote("S2", 4));
    expect(grantedVote(result)).toBe(false);
    expect(result.state.currentTerm).toBe(5);
  });

  test("compares logs by last term first, then by length", () => {
    const voter = node({ currentTerm: 3, log: logWithTerms(1, 2, 2) });
    const ask = (lastTerm: number, lastIndex: number) =>
      grantedVote(receive(voter, "S2", requestVote("S2", 4, lastTerm, lastIndex)));
    expect(ask(1, 9)).toBe(false); // longer, but older
    expect(ask(2, 2)).toBe(false); // same term, shorter
    expect(ask(2, 3)).toBe(true); // identical
    expect(ask(3, 1)).toBe(true); // shorter, but newer
  });

  test("saves the vote to disk before sending it", () => {
    const { effects } = receive(node(), "S2", requestVote("S2", 1));
    const position = (type: Effect["type"]) => effects.findIndex((e) => e.type === type);
    expect(effects[position("save")]).toMatchObject({
      persistent: { currentTerm: 1, votedFor: "S2" },
    });
    expect(position("save")).toBeLessThan(position("send"));
  });

  test("refusing a vote does not reset the election timer, even in a newer term", () => {
    const voter = node({ currentTerm: 1, log: logWithTerms(1) });
    const result = receive(voter, "S2", requestVote("S2", 2));
    expect(grantedVote(result)).toBe(false);
    expect(result.state.currentTerm).toBe(2);
    expect(setsTimer(result)).toBe(false);
  });
});

describe("winning and losing", () => {
  const candidate = step(node({ currentTerm: 1 }), { type: "timerFired" }).state; // term 2

  test("needs 3 of 5 votes and does not count duplicates or old votes", () => {
    let state = receive(candidate, "S2", vote(2)).state;
    state = receive(state, "S2", vote(2)).state; // duplicate
    state = receive(state, "S3", vote(1)).state; // left over from term 1
    expect(state.role).toBe("candidate");
    expect(receive(state, "S3", vote(2)).state.role).toBe("leader");
  });

  test("a candidate follows the leader of its own term", () => {
    const { state } = receive(candidate, "S2", { type: "AppendEntries", term: 2, leaderId: "S2" });
    expect(state).toMatchObject({ role: "follower", leaderId: "S2", currentTerm: 2 });
  });

  test("a leader steps down, and restarts its election timer, on seeing a newer term", () => {
    const leader = node({ currentTerm: 2, role: "leader", leaderId: "S1" });
    const result = receive(leader, "S2", { type: "AppendEntriesReply", term: 3, success: false });
    expect(result.state).toMatchObject({ role: "follower", currentTerm: 3, votedFor: null });
    expect(result.effects).toContainEqual({ type: "setTimer", timer: "election" });
  });

  test("rejects a heartbeat from a replaced leader and tells it the new term", () => {
    const heartbeat = { type: "AppendEntries", term: 2, leaderId: "S2" } as const;
    const result = receive(node({ currentTerm: 3 }), "S2", heartbeat);
    expect(setsTimer(result)).toBe(false);
    expect(result.effects).toEqual([
      {
        type: "send",
        to: "S2",
        message: { type: "AppendEntriesReply", term: 3, success: false },
      },
    ]);
  });
});

// ---- Five servers together ----

const elections = (cluster: Cluster) =>
  cluster.history.filter((event) => event.type === "becameLeader").length;

/** Every running server agrees on who the leader is. */
function expectAgreement(cluster: Cluster): void {
  const running = cluster.servers.flatMap(({ memory }) => memory ?? []);
  expect(running.filter(({ role }) => role === "leader")).toHaveLength(1);
  expect(new Set(running.map(({ leaderId }) => leaderId)).size).toBe(1);
  expect(new Set(running.map(({ currentTerm }) => currentTerm)).size).toBe(1);
}

function clusterWithLeader(seed = 1) {
  const cluster = new Cluster({ seed });
  cluster.runFor(2000);
  const leader = cluster.leader();
  if (!leader) throw new Error("No leader was elected");
  return { cluster, leader };
}

describe("cluster", () => {
  test("elects a leader from a fresh start", () => {
    expectAgreement(clusterWithLeader().cluster);
  });

  test("heartbeats keep a healthy leader in place", () => {
    const { cluster, leader } = clusterWithLeader();
    const before = elections(cluster);
    cluster.runFor(60_000);
    expect(cluster.leader()?.id).toBe(leader.id);
    expect(elections(cluster)).toBe(before);
  });

  test("elects a new leader when the old one crashes, and the old one returns as a follower", () => {
    const { cluster, leader } = clusterWithLeader();
    cluster.crash(leader.id);
    expect(cluster.leader()).toBeNull();

    cluster.runFor(2000);
    const newLeader = cluster.leader();
    expect(newLeader?.id).not.toBe(leader.id);
    expect(newLeader?.currentTerm).toBeGreaterThan(leader.currentTerm);
    expectAgreement(cluster);

    cluster.restart(leader.id);
    cluster.runFor(2000);
    expect(cluster.leader()?.id).toBe(newLeader?.id);
    expectAgreement(cluster);
  });

  test("elects nobody with 3 of 5 servers down, and recovers when one returns", () => {
    const { cluster, leader } = clusterWithLeader();
    const others = leader.peers.slice(0, 2);
    const before = elections(cluster);
    for (const id of [leader.id, ...others]) cluster.crash(id);
    cluster.runFor(10_000);
    expect(elections(cluster)).toBe(before);

    cluster.restart(leader.id);
    cluster.runFor(5000);
    expectAgreement(cluster);
  });

  test("the same seed replays exactly the same run", () => {
    const run = (seed: number) => {
      const { cluster, leader } = clusterWithLeader(seed);
      cluster.crash(leader.id);
      cluster.runFor(2000);
      return cluster.history;
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(43));
  });
});

describe("1,000 random seeds", () => {
  test("a new leader always takes over after a crash", () => {
    for (let seed = 1; seed <= 1000; seed++) {
      withSeed(seed, () => {
        const { cluster, leader } = clusterWithLeader(seed);
        cluster.crash(leader.id);
        cluster.runFor(3000);
        expectAgreement(cluster);
        checkOneLeaderPerTerm(cluster.history);
      });
    }
  });

  test("no term has two leaders despite crashes, restarts and lost messages", () => {
    for (let seed = 1; seed <= 1000; seed++) {
      withSeed(seed, () => {
        // Slow, lossy messages cause many tied and competing elections.
        const network = { minDelay: 5, maxDelay: 150, dropRate: 0.1 };
        const cluster = new Cluster({ seed, network });
        const random = new SeededRandom(seed + 1_000_000);
        for (let i = 0; i < 50; i++) {
          const id = `S${random.between(1, 5)}`;
          if (random.chance(0.5)) cluster.crash(id);
          else cluster.restart(id);
          cluster.runFor(random.between(0, 300));
        }
        checkOneLeaderPerTerm(cluster.history);
      });
    }
  });
});

/** Names the seed when a run fails, so the same run can be replayed. */
function withSeed(seed: number, run: () => void): void {
  try {
    run();
  } catch (error) {
    throw new Error(`Failed with seed ${seed}`, { cause: error });
  }
}
