/**
 * Real-time budget of live stem mixing in the deck worklet, two and four decks at once (Phase 2B).
 * Runs in the serial "perf" group (npm run test:perf) so other test files can't steal the CPU mid-measurement.
 * One 128-frame quantum lasts 2.67 ms at 48 kHz; these are per-quantum costs for ALL decks together.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { QUANTUM_S, add, audioClock, loadWorklet, makeDeck, sine } from "../helpers/workletHarness";

beforeAll(loadWorklet);

function stemDeck(keylock: boolean) {
  // Eight seconds covers the one-second warm-up plus five-second measurement at 1.04x.
  // Keeping only the exercised window avoids GC of hundreds of MB affecting a later timed case.
  const v = Float32Array.from({ length: 48000 * 8 }, () => (Math.random() - 0.5) * 0.4);
  const dr = sine(110, 8, 0.2);
  const b = sine(55, 8, 0.2);
  const d = makeDeck([add(v, dr, b), add(v, dr, b)]);
  d.stems(v, dr, b);
  d.send({ type: "stemsMix", enabled: true, gains: [0.7, 1, 0.5, 0.8] });
  d.send({ type: "rate", rate: 1.04 });
  if (keylock) d.send({ type: "keylock", on: true });
  d.send({ type: "play", playing: true, seq: 2 });
  return d;
}

/** µs per quantum for `n` decks rendering together, with a scheduled stem change every 50 quanta. */
function measure(n: number, keylock: boolean): number {
  audioClock.reset(0);
  const decks = Array.from({ length: n }, () => stemDeck(keylock));
  const run = (quanta: number) => {
    for (let q = 0; q < quanta; q++) {
      if (q % 50 === 0) for (const d of decks) d.send({ type: "stemsMix", enabled: true, gains: [q % 100 ? 0 : 1, 1, 0.5, 0.8], at: audioClock.now + 0.02 });
      for (const d of decks) d.block();
      audioClock.step();
    }
  };
  run(375); // 1 s warm-up (JIT)
  const quanta = Math.round(5 / QUANTUM_S);
  const t0 = performance.now();
  run(quanta);
  return ((performance.now() - t0) / quanta) * 1000;
}

describe("stem mixing real-time budget", () => {
  it("two decks with stems (and key lock) stay well inside a quantum", () => {
    const us = measure(2, true);
    console.log(`stems, 2 decks + key lock: ${us.toFixed(1)} µs per quantum (${((us / 2667) * 100).toFixed(1)}% of real time)`);
    expect(us).toBeLessThan(800);
  });

  it("four decks with stems (and key lock) stay well inside a quantum", () => {
    const us = measure(4, true);
    console.log(`stems, 4 decks + key lock: ${us.toFixed(1)} µs per quantum (${((us / 2667) * 100).toFixed(1)}% of real time)`);
    expect(us).toBeLessThan(1600);
  });

  it("four decks with stems, no key lock", () => {
    const us = measure(4, false);
    console.log(`stems, 4 decks, no key lock: ${us.toFixed(1)} µs per quantum (${((us / 2667) * 100).toFixed(1)}% of real time)`);
    expect(us).toBeLessThan(800);
  });
});
