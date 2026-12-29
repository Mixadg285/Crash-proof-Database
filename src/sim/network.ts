import type { Message, NodeId } from "../raft/types";
import type { VirtualClock } from "./clock";
import type { SeededRandom } from "./random";

export interface NetworkOptions {
  minDelay: number; // ms
  maxDelay: number; // ms
  dropRate: number; // 0 loses nothing, 1 loses everything
}

/**
 * Delivers messages late, and sometimes not at all. Each message gets its own
 * random delay, so a later message can overtake an earlier one.
 */
export class Network {
  constructor(
    private clock: VirtualClock,
    private random: SeededRandom,
    private options: NetworkOptions,
    private deliver: (from: NodeId, to: NodeId, message: Message) => void,
  ) {}

  send(from: NodeId, to: NodeId, message: Message): void {
    const { minDelay, maxDelay, dropRate } = this.options;
    if (this.random.chance(dropRate)) return;
    const delay = this.random.between(minDelay, maxDelay);
    this.clock.schedule(delay, () => this.deliver(from, to, message));
  }
}
