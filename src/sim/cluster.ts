import { createNode, EMPTY_DISK, step } from "../raft/node";
import type { Effect, Input, NodeId, NodeState, PersistentState } from "../raft/types";
import { VirtualClock } from "./clock";
import { Network, type NetworkOptions } from "./network";
import { SeededRandom } from "./random";

// The election timeout must be much longer than a heartbeat, or a healthy
// leader would keep being replaced. These follow the ranges in the Raft paper.
const HEARTBEAT_INTERVAL = 50;
const ELECTION_TIMEOUT_MIN = 150;
const ELECTION_TIMEOUT_MAX = 300;

const DEFAULT_NETWORK: NetworkOptions = { minDelay: 5, maxDelay: 25, dropRate: 0 };

export interface ClusterOptions {
  seed: number;
  size?: number;
  network?: Partial<NetworkOptions>;
}

export interface ClusterEvent {
  time: number;
  node: NodeId;
  type: "becameLeader" | "crashed" | "restarted";
  term: number;
}

interface Server {
  id: NodeId;
  /** What is in memory, or null while the server is crashed. */
  memory: NodeState | null;
  disk: PersistentState;
  cancelTimer: () => void;
}

/** Runs the servers: feeds inputs to the Raft core and carries out its effects. */
export class Cluster {
  readonly clock = new VirtualClock();
  /** Everything notable that happened, in order. */
  readonly history: ClusterEvent[] = [];
  readonly servers: readonly Server[];
  private random: SeededRandom;
  private network: Network;

  constructor({ seed, size = 5, network }: ClusterOptions) {
    this.random = new SeededRandom(seed);
    this.network = new Network(
      this.clock,
      this.random,
      { ...DEFAULT_NETWORK, ...network },
      (from, to, message) => this.handle(this.server(to), { type: "message", from, message }),
    );
    this.servers = Array.from({ length: size }, (_, i) => ({
      id: `S${i + 1}`,
      memory: null,
      disk: EMPTY_DISK,
      cancelTimer: () => {},
    }));
    for (const server of this.servers) this.boot(server);
  }

  runFor(ms: number): void {
    this.clock.runFor(ms);
  }

  crash(id: NodeId): void {
    const server = this.server(id);
    if (!server.memory) return;
    server.memory = null;
    server.cancelTimer();
    this.record(server, "crashed");
  }

  restart(id: NodeId): void {
    const server = this.server(id);
    if (server.memory) return;
    this.boot(server);
    this.record(server, "restarted");
  }

  /**
   * The running leader with the highest term. An old leader can still believe
   * it is in charge for a moment, but only ever in a lower term.
   */
  leader(): NodeState | null {
    let newest: NodeState | null = null;
    for (const { memory } of this.servers) {
      if (memory?.role !== "leader") continue;
      if (!newest || memory.currentTerm > newest.currentTerm) newest = memory;
    }
    return newest;
  }

  private boot(server: Server): void {
    const peers = this.servers.filter((other) => other !== server).map((other) => other.id);
    server.memory = createNode(server.id, peers, server.disk);
    this.handle(server, { type: "start" });
  }

  private handle(server: Server, input: Input): void {
    if (!server.memory) return; // crashed servers hear nothing
    const wasLeader = server.memory.role === "leader";
    const { state, effects } = step(server.memory, input);
    server.memory = state;
    for (const effect of effects) this.carryOut(server, effect);
    if (!wasLeader && state.role === "leader") this.record(server, "becameLeader");
  }

  private carryOut(server: Server, effect: Effect): void {
    switch (effect.type) {
      case "save":
        server.disk = effect.persistent;
        return;
      case "send":
        this.network.send(server.id, effect.to, effect.message);
        return;
      case "setTimer": {
        server.cancelTimer();
        const delay =
          effect.timer === "heartbeat"
            ? HEARTBEAT_INTERVAL
            : this.random.between(ELECTION_TIMEOUT_MIN, ELECTION_TIMEOUT_MAX);
        server.cancelTimer = this.clock.schedule(delay, () =>
          this.handle(server, { type: "timerFired" }),
        );
      }
    }
  }

  private record(server: Server, type: ClusterEvent["type"]): void {
    this.history.push({
      time: this.clock.now,
      node: server.id,
      type,
      term: server.disk.currentTerm,
    });
  }

  private server(id: NodeId): Server {
    const server = this.servers.find((candidate) => candidate.id === id);
    if (!server) throw new Error(`Unknown server: ${id}`);
    return server;
  }
}
