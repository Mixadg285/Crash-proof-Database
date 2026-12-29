// The vocabulary of the Raft core. Milestone 2 adds log replication, which
// brings commitIndex, nextIndex, matchIndex and the log fields of AppendEntries.

export type NodeId = string;
export type Role = "follower" | "candidate" | "leader";

export type Command =
  | { kind: "set"; key: string; value: string; requestId: string }
  | { kind: "delete"; key: string; requestId: string }
  | { kind: "noop" };

export interface LogEntry {
  term: number;
  index: number; // starts at 1
  command: Command;
}

/** Saved to disk: survives a crash. */
export interface PersistentState {
  currentTerm: number;
  votedFor: NodeId | null;
  log: LogEntry[];
}

/** Held in memory: lost in a crash. */
export interface VolatileState {
  role: Role;
  leaderId: NodeId | null;
  votesReceived: NodeId[]; // candidate only
}

export interface NodeState extends PersistentState, VolatileState {
  id: NodeId;
  peers: NodeId[]; // every other server
}

export type Message =
  | {
      type: "RequestVote";
      term: number;
      candidateId: NodeId;
      lastLogIndex: number;
      lastLogTerm: number;
    }
  | { type: "RequestVoteReply"; term: number; voteGranted: boolean }
  | { type: "AppendEntries"; term: number; leaderId: NodeId }
  | { type: "AppendEntriesReply"; term: number; success: boolean };

/** Everything that can happen to a node. */
export type Input =
  | { type: "start" }
  | { type: "timerFired" }
  | { type: "message"; from: NodeId; message: Message };

/**
 * Everything a node can ask the outside world to do.
 *
 * Each node has a single timer, and setting it replaces the previous one. A
 * leader uses it to send heartbeats. Everyone else uses it to notice that the
 * leader has gone quiet. The simulator picks the actual duration, because the
 * core is not allowed to use randomness.
 */
export type Effect =
  | { type: "save"; persistent: PersistentState }
  | { type: "send"; to: NodeId; message: Message }
  | { type: "setTimer"; timer: "election" | "heartbeat" };

export interface StepResult {
  state: NodeState;
  effects: Effect[];
}
