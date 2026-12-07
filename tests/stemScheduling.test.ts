/**
 * Audio-clock scheduled stem changes in the real deck worklet: when a quantised stem action reaches the
 * audio engine as `stemsMix { at }`, the change must start in the render quantum containing `at` — and two
 * decks given the same `at` must change in the same quantum (atomic stem swap). Each deck under test runs
 * beside an identical control deck; the first sample where they differ is where the change starts.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BLOCK, QUANTUM_S, add, audioClock, loadWorklet, makeDeck, sine } from "./helpers/workletHarness";

beforeAll(loadWorklet);
beforeEach(() => audioClock.reset(0));

/** A deck whose track is vocals (440 Hz) + drums (110 Hz), separated, playing, stems on at full level. */
function vocalDeck(gains = [1, 1, 1, 1]) {
  const vocals = sine(440, 3);
  const drums = sine(110, 3, 0.2);
  const silent = new Float32Array(vocals.length);
  const d = makeDeck([add(vocals, drums), add(vocals, drums)]);
  d.stems(vocals, drums, silent);
  d.send({ type: "stemsMix", enabled: true, gains });
  d.send({ type: "play", playing: true, seq: 2 });
  return d;
}

type Deck = ReturnType<typeof vocalDeck>;

/** Render `blocks` quanta of each deck pair in lockstep; returns the first differing sample (in seconds of the audio clock) per pair, or null. */
function firstDifference(pairs: [Deck, Deck][], blocks: number): (number | null)[] {
  const found: (number | null)[] = pairs.map(() => null);
  for (let b = 0; b < blocks; b++) {
    const t0 = audioClock.now;
    pairs.forEach(([x, control], i) => {
      const a = x.block();
      const c = control.block();
      if (found[i] !== null) return;
      const k = a.findIndex((v, j) => Math.abs(v - c[j]) > 1e-6);
      if (k >= 0) found[i] = t0 + k / 48000;
    });
    audioClock.step();
  }
  return found;
}

function warm(decks: Deck[], blocks: number) {
  for (let b = 0; b < blocks; b++) {
    decks.forEach((d) => d.block());
    audioClock.step();
  }
}

describe("scheduled stem mix", () => {
  it("starts the change in the quantum that contains `at` — not before, at most half a quantum off", () => {
    const d = vocalDeck();
    const control = vocalDeck();
    warm([d, control], 200);
    // Both decks identical; only `d` gets the scheduled change (100.3 ms ahead, mid-quantum).
    const at = audioClock.now + 0.1003;
    d.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at });
    const [changed] = firstDifference([[d, control]], 200);
    expect(changed).not.toBeNull();
    // The quantum containing `at` starts within half a quantum of it (the worklet applies at quantum starts).
    expect(changed!).toBeGreaterThanOrEqual(at - QUANTUM_S / 2 - 1e-9);
    expect(changed! - at).toBeLessThanOrEqual(QUANTUM_S / 2 + 1e-9);
    // It is the first sample of a quantum.
    expect(Math.round((changed! / QUANTUM_S) * BLOCK) % BLOCK).toBe(0);
  });

  it("two decks given the same `at` change in the same quantum (atomic swap)", () => {
    const a = vocalDeck();
    const aControl = vocalDeck();
    const b = vocalDeck([0, 1, 1, 1]); // B's vocals start muted
    const bControl = vocalDeck([0, 1, 1, 1]);
    warm([a, aControl, b, bControl], 100);
    const at = audioClock.now + 0.0507;
    a.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at }); // A's vocals out …
    b.send({ type: "stemsMix", enabled: true, gains: [1, 1, 1, 1], at }); // … B's vocals in, same moment
    const [ta, tb] = firstDifference([[a, aControl], [b, bControl]], 100);
    expect(ta).not.toBeNull();
    expect(ta).toBe(tb);
    expect(Math.abs(ta! - at)).toBeLessThanOrEqual(QUANTUM_S / 2 + 1e-9);
  });

  it("an immediate change never consumes a pending one (Phase 2B defect, fixed in 2C)", () => {
    const d = vocalDeck();
    const control = vocalDeck();
    warm([d, control], 50);
    const at = audioClock.now + 0.0503;
    d.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at });
    // An immediate message inside the lookahead window (same mix as now): the pending change must still
    // happen — at its time, not early, not dropped.
    d.send({ type: "stemsMix", enabled: true, gains: [1, 1, 1, 1] });
    const [changed] = firstDifference([[d, control]], 60);
    expect(changed).not.toBeNull();
    expect(Math.abs(changed! - at)).toBeLessThanOrEqual(QUANTUM_S / 2 + 1e-9);
  });

  it("the engine's timeline replaces pending changes: immediate state now, scheduled points at their time", () => {
    const d = vocalDeck();
    const control = vocalDeck();
    warm([d, control], 50);
    const early = audioClock.now + 0.02;
    d.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at: early }); // will be revoked
    const at = audioClock.now + 0.0603;
    // Engine message: nothing changes now, the revoked point is gone, one point later.
    d.send({ type: "stemsMix", enabled: true, gains: [1, 1, 1, 1], schedule: [{ at, enabled: true, gains: [0, 1, 1, 1] }] });
    const [changed] = firstDifference([[d, control]], 60);
    expect(changed).not.toBeNull();
    expect(changed!).toBeGreaterThan(early + QUANTUM_S); // the revoked change did not play
    expect(Math.abs(changed! - at)).toBeLessThanOrEqual(QUANTUM_S / 2 + 1e-9);
  });

  it("an empty timeline revokes every pending change", () => {
    const d = vocalDeck();
    const control = vocalDeck();
    warm([d, control], 50);
    d.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at: audioClock.now + 0.05 });
    d.send({ type: "stemsMix", enabled: true, gains: [1, 1, 1, 1], schedule: [] });
    const [changed] = firstDifference([[d, control]], 60);
    expect(changed).toBeNull();
  });

  it("loading a track clears pending changes (no stale change on the new track)", () => {
    const d = vocalDeck();
    const control = vocalDeck();
    warm([d, control], 50);
    d.send({ type: "stemsMix", enabled: true, gains: [0, 1, 1, 1], at: audioClock.now + 0.02 });
    for (const x of [d, control]) {
      x.send({ type: "load", channels: [sine(330, 1), sine(330, 1)], srcRate: 48000, seq: 3 });
      x.send({ type: "play", playing: true, seq: 4 });
    }
    const [changed] = firstDifference([[d, control]], 40);
    expect(changed).toBeNull();
  });
});
