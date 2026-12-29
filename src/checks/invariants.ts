import type { NodeId } from "../raft/types";
import type { ClusterEvent } from "../sim/cluster";

/** Throws if any term ever had two different leaders. */
export function checkOneLeaderPerTerm(history: readonly ClusterEvent[]): void {
  const leaders = new Map<number, NodeId>();
  for (const { type, term, node } of history) {
    if (type !== "becameLeader") continue;
    const existing = leaders.get(term);
    if (existing && existing !== node) {
      throw new Error(`Term ${term} had two leaders: ${existing} and ${node}`);
    }
    leaders.set(term, node);
  }
}
