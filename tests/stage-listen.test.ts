import { describe, expect, it } from "vitest";
import { DEFAULT_LISTEN, listenLook, sanitiseListen } from "../src/lighting/stage/listen";
import type { AnalysisFrame } from "../src/lighting/intelligence/types";

const band = (level: number) => ({ level, peak: level });
const frame = (over: Partial<{ bass: number; mid: number; high: number; phase: number; beat: number | null; signal: boolean }> = {}) =>
  ({
    at: 1000,
    signal: over.signal ?? true,
    level: 0.6,
    bands: { bass: band(over.bass ?? 0.9), lowMid: band(over.mid ?? 0.2), mid: band(over.mid ?? 0.2), presence: band(over.high ?? 0.1), high: band(over.high ?? 0.1) },
    energy: { smoothed: 0.7 },
    timing: { bpm: 128, beat: over.beat === undefined ? 8 : over.beat, phase: over.phase ?? 0, beatInBar: 0, bar: 2, beatCrossed: false, downbeatCrossed: false, phraseCrossed: false, phraseBars: 8, phrasePos: 0 },
  }) as unknown as AnalysisFrame;
const on = { ...DEFAULT_LISTEN, on: true };

describe("stage listen", () => {
  it("does nothing when off or without a frame", () => {
    expect(listenLook(DEFAULT_LISTEN, frame(), "a", 0, 1, true, 0.3)).toBeNull();
    expect(listenLook(on, null, "a", 0, 1, true, 0.3)).toBeNull();
  });
  it("never starts listening from stored settings", () => {
    expect(sanitiseListen({ ...on, colour: "bogus" }).on).toBe(false);
    expect(sanitiseListen({ colour: "bogus" }).colour).toBe(DEFAULT_LISTEN.colour);
  });
  it("pulses brighter on the beat than late in it", () => {
    const hit = listenLook(on, frame({ phase: 0 }), "a", 0, 1, false, 0.3)!.brightness!;
    const late = listenLook(on, frame({ phase: 0.9 }), "a", 0, 1, false, 0.3)!.brightness!;
    expect(hit).toBeGreaterThan(late);
  });
  it("colours from the bands: bass-heavy is red-dominant", () => {
    const c = listenLook(on, frame(), "a", 0, 1, false, 0.3)!.colour!;
    expect(parseInt(c.slice(1, 3), 16)).toBeGreaterThan(parseInt(c.slice(5, 7), 16));
  });
  it("moves and changes gobo only on heads", () => {
    const head = listenLook(on, frame(), "h", 0, 1, true, 0.3)!;
    const par = listenLook(on, frame(), "p", 0, 1, false, 0.3)!;
    expect(head.pan).toBeDefined();
    expect(head.gobo).toBeGreaterThan(0);
    expect(par.pan).toBeUndefined();
    expect(par.gobo).toBeUndefined();
  });
  it("sits dim with no signal", () => {
    expect(listenLook(on, frame({ signal: false }), "a", 0, 1, false, 0.3)!.brightness!).toBeLessThan(0.3);
  });
  it("beat jumps still step when the source has no beat grid", () => {
    const a = (at: number) => ({ ...frame({ beat: null }), at }) as AnalysisFrame;
    const jump = { ...on, movement: "beat" as const };
    const p1 = listenLook(jump, a(0), "h", 0, 1, true, 0.3)!.pan;
    const p2 = listenLook(jump, a(1000), "h", 0, 1, true, 0.3)!.pan;
    expect(p1).toBeDefined();
    expect(p2).not.toBe(p1);
  });
});
