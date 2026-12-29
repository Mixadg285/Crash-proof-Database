// The Raft core: input in, new state and effects out. Nothing in src/raft may
// use real time, randomness or React. That is what makes every run replayable.

import { handleRequestVote, handleRequestVoteReply, startElection } from "./election";
import { handleAppendEntries, sendHeartbeats } from "./replication";
import type {
  Effect,
  Input,
  Message,
  NodeId,
  NodeState,
  PersistentState,
  StepResult,
} from "./types";

export const EMPTY_DISK: PersistentState = { currentTerm: 0, votedFor: null, log: [] };

/** Builds a server from what is on its disk. Everything else starts from zero. */
export function createNode(id: NodeId, peers: NodeId[], disk = EMPTY_DISK): NodeState {
  return { ...disk, id, peers, role: "follower", leaderId: null, votesReceived: [] };
}

export function step(state: NodeState, input: Input): StepResult {
  const result = handleInput(state, input);
  return saveBeforeSending(state, result);
}

function handleInput(state: NodeState, input: Input): StepResult {
  switch (input.type) {
    case "start":
      return { state, effects: [{ type: "setTimer", timer: "election" }] };
    case "timerFired":
      return state.role === "leader" ? sendHeartbeats(state) : startElection(state);
    case "message": {
      const current = adoptNewerTerm(state, input.message.term);
      const handled = handleMessage(current.state, input.from, input.message);
      return { state: handled.state, effects: [...current.effects, ...handled.effects] };
    }
  }
}

function handleMessage(state: NodeState, from: NodeId, message: Message): StepResult {
  switch (message.type) {
    case "RequestVote":
      return handleRequestVote(state, message);
    case "RequestVoteReply":
      return handleRequestVoteReply(state, from, message);
    case "AppendEntries":
      return handleAppendEntries(state, message);
    case "AppendEntriesReply":
      // A newer term was already dealt with above. Milestone 2 uses the rest.
      return { state, effects: [] };
  }
}

/** Seeing a higher term means we are out of date: move to it and become a follower. */
function adoptNewerTerm(state: NodeState, term: number): StepResult {
  if (term <= state.currentTerm) return { state, effects: [] };

  // A leader's timer was for heartbeats, so it needs an election timer again.
  // Other roles keep the one already running: a newer term on its own is not a
  // reason to reset it.
  const effects: Effect[] =
    state.role === "leader" ? [{ type: "setTimer", timer: "election" }] : [];

  return {
    state: {
      ...state,
      currentTerm: term,
      votedFor: null,
      role: "follower",
      leaderId: null,
      votesReceived: [],
    },
    effects,
  };
}

/**
 * Raft is only safe if a server's promises are on disk before anyone hears
 * them. Doing that here, for every input, means no handler can forget.
 */
function saveBeforeSending(before: NodeState, { state, effects }: StepResult): StepResult {
  const changed =
    state.currentTerm !== before.currentTerm ||
    state.votedFor !== before.votedFor ||
    state.log !== before.log;
  if (!changed) return { state, effects };

  const { currentTerm, votedFor, log } = state;
  return {
    state,
    effects: [{ type: "save", persistent: { currentTerm, votedFor, log } }, ...effects],
  };
}
