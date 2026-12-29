import { sendHeartbeats } from "./replication";
import type { Effect, Message, NodeId, NodeState, StepResult } from "./types";

type RequestVote = Extract<Message, { type: "RequestVote" }>;
type RequestVoteReply = Extract<Message, { type: "RequestVoteReply" }>;

/** The election timer ran out: move to a new term, vote for ourselves, ask the others. */
export function startElection(state: NodeState): StepResult {
  const candidate: NodeState = {
    ...state,
    currentTerm: state.currentTerm + 1,
    votedFor: state.id,
    role: "candidate",
    leaderId: null,
    votesReceived: [state.id],
  };

  const last = lastLogPosition(candidate);
  const message: RequestVote = {
    type: "RequestVote",
    term: candidate.currentTerm,
    candidateId: candidate.id,
    lastLogIndex: last.index,
    lastLogTerm: last.term,
  };

  return {
    state: candidate,
    effects: [
      // If this election is tied, the timer fires again and we try the next term.
      { type: "setTimer", timer: "election" },
      ...candidate.peers.map((to): Effect => ({ type: "send", to, message })),
    ],
  };
}

export function handleRequestVote(state: NodeState, request: RequestVote): StepResult {
  const { candidateId } = request;
  const isCurrentTerm = request.term === state.currentTerm;
  // Voting again for the same candidate is fine: our first reply may have been lost.
  const voteIsFree = state.votedFor === null || state.votedFor === candidateId;
  const voteGranted = isCurrentTerm && voteIsFree && isUpToDate(state, request);

  const reply: Effect = {
    type: "send",
    to: candidateId,
    message: { type: "RequestVoteReply", term: state.currentTerm, voteGranted },
  };
  if (!voteGranted) return { state, effects: [reply] };

  return {
    state: { ...state, votedFor: candidateId },
    effects: [{ type: "setTimer", timer: "election" }, reply],
  };
}

export function handleRequestVoteReply(
  state: NodeState,
  from: NodeId,
  reply: RequestVoteReply,
): StepResult {
  const isUseful =
    state.role === "candidate" &&
    reply.term === state.currentTerm && // not a leftover from an older election
    reply.voteGranted &&
    !state.votesReceived.includes(from); // not a duplicate
  if (!isUseful) return { state, effects: [] };

  const candidate = { ...state, votesReceived: [...state.votesReceived, from] };
  if (candidate.votesReceived.length < majority(candidate)) {
    return { state: candidate, effects: [] };
  }

  // Won. Announce it straight away, so nobody else starts an election.
  return sendHeartbeats({ ...candidate, role: "leader", leaderId: state.id, votesReceived: [] });
}

/** More than half of the servers: 3 of 5. */
export function majority(state: NodeState): number {
  const clusterSize = state.peers.length + 1;
  return Math.floor(clusterSize / 2) + 1;
}

/** Is the candidate's log at least as recent as ours? Last term first, then length. */
function isUpToDate(state: NodeState, request: RequestVote): boolean {
  const ours = lastLogPosition(state);
  if (request.lastLogTerm !== ours.term) return request.lastLogTerm > ours.term;
  return request.lastLogIndex >= ours.index;
}

function lastLogPosition(state: NodeState): { index: number; term: number } {
  const last = state.log.at(-1);
  return { index: last?.index ?? 0, term: last?.term ?? 0 };
}
