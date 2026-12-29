// For now AppendEntries is only a heartbeat. Milestone 2 makes it carry log entries.

import type { Effect, Message, NodeState, StepResult } from "./types";

type AppendEntries = Extract<Message, { type: "AppendEntries" }>;

export function sendHeartbeats(state: NodeState): StepResult {
  const message: AppendEntries = {
    type: "AppendEntries",
    term: state.currentTerm,
    leaderId: state.id,
  };
  return {
    state,
    effects: [
      { type: "setTimer", timer: "heartbeat" },
      ...state.peers.map((to): Effect => ({ type: "send", to, message })),
    ],
  };
}

export function handleAppendEntries(state: NodeState, request: AppendEntries): StepResult {
  // An old leader that has not noticed it was replaced. Our higher term in the
  // reply is what tells it to step down.
  const isStale = request.term < state.currentTerm;

  const reply: Effect = {
    type: "send",
    to: request.leaderId,
    message: { type: "AppendEntriesReply", term: state.currentTerm, success: !isStale },
  };
  if (isStale) return { state, effects: [reply] };

  // A candidate that hears from this term's leader has lost, so it follows too.
  return {
    state: { ...state, role: "follower", leaderId: request.leaderId, votesReceived: [] },
    effects: [{ type: "setTimer", timer: "election" }, reply],
  };
}
