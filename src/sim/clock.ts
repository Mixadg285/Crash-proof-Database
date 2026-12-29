interface ScheduledEvent {
  time: number;
  action: () => void;
}

/** Simulated time. It only moves when told to, jumping from one event to the next. */
export class VirtualClock {
  now = 0;
  /** Sorted by time. Events at the same time keep the order they were scheduled in. */
  private events: ScheduledEvent[] = [];

  /** Runs `action` after `delay` ms of simulated time. Returns a function that cancels it. */
  schedule(delay: number, action: () => void): () => void {
    const event = { time: this.now + delay, action };
    const later = this.events.findIndex((other) => other.time > event.time);
    this.events.splice(later === -1 ? this.events.length : later, 0, event);
    return () => {
      this.events = this.events.filter((other) => other !== event);
    };
  }

  /** Jumps to the next event and runs it. Returns false if nothing is scheduled. */
  runNext(): boolean {
    const event = this.events.shift();
    if (!event) return false;
    this.now = event.time;
    event.action();
    return true;
  }

  runFor(ms: number): void {
    const end = this.now + ms;
    while (this.events[0] && this.events[0].time <= end) this.runNext();
    this.now = end;
  }
}
