import { describe, expect, test } from "vitest";
import { VirtualClock } from "../src/sim/clock";
import { Network } from "../src/sim/network";
import { SeededRandom } from "../src/sim/random";

describe("virtual clock", () => {
  test("runs events in time order, and ties in the order they were scheduled", () => {
    const clock = new VirtualClock();
    const seen: string[] = [];
    clock.schedule(20, () => seen.push(`late at ${clock.now}`));
    clock.schedule(10, () => seen.push(`first at ${clock.now}`));
    clock.schedule(10, () => seen.push(`second at ${clock.now}`));
    clock.runFor(15);
    expect(seen).toEqual(["first at 10", "second at 10"]);
    expect(clock.now).toBe(15);
    clock.runFor(5);
    expect(seen).toHaveLength(3);
  });

  test("does not run cancelled events", () => {
    const clock = new VirtualClock();
    let ran = false;
    const cancel = clock.schedule(10, () => (ran = true));
    cancel();
    clock.runFor(100);
    expect(ran).toBe(false);
  });
});

describe("seeded random", () => {
  const draw = (seed: number) => {
    const random = new SeededRandom(seed);
    return Array.from({ length: 1000 }, () => random.between(1, 6));
  };

  test("repeats for the same seed and differs for another", () => {
    expect(draw(7)).toEqual(draw(7));
    expect(draw(7)).not.toEqual(draw(8));
  });

  test("covers the whole range and stays inside it", () => {
    expect(new Set(draw(7))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
  });
});

describe("network", () => {
  function sendMany(dropRate: number): { term: number; time: number }[] {
    const clock = new VirtualClock();
    const received: { term: number; time: number }[] = [];
    const options = { minDelay: 5, maxDelay: 25, dropRate };
    const network = new Network(clock, new SeededRandom(1), options, (_from, _to, message) =>
      received.push({ term: message.term, time: clock.now }),
    );
    for (let term = 1; term <= 1000; term++) {
      network.send("S1", "S2", { type: "AppendEntriesReply", term, success: true });
    }
    clock.runFor(1000);
    return received;
  }

  test("delays messages within the limits and can reorder them", () => {
    const received = sendMany(0);
    expect(received).toHaveLength(1000);
    expect(received.every(({ time }) => time >= 5 && time <= 25)).toBe(true);
    const terms = received.map(({ term }) => term);
    expect(terms).not.toEqual([...terms].sort((a, b) => a - b));
  });

  test("drops roughly the requested share of messages", () => {
    const { length } = sendMany(0.3);
    expect(length).toBeGreaterThan(600);
    expect(length).toBeLessThan(800);
  });
});
