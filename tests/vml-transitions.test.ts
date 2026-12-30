import { describe, expect, it } from "vitest";
import { TRANSITIONS, decodeTransition, easedProgress, encodeTransition } from "../src/vdj/layers/transitions";

describe("transition encoding", () => {
  it("round-trips every kind and keeps plain milliseconds meaning fade", () => {
    for (const k of TRANSITIONS) { if (k === "cut") continue; for (const ms of [100, 800, 5000]) expect(decodeTransition(encodeTransition(k, ms))).toEqual({ kind: k, ms }); }
    expect(decodeTransition(800)).toEqual({ kind: "fade", ms: 800 });
    expect(encodeTransition("cut", 800)).toBe(0); expect(decodeTransition(0).kind).toBe("cut");
  });
  it("is robust to hostile values", () => {
    for (const t of [NaN, -5, Infinity, 49999, 123456789]) { const d = decodeTransition(t); expect(TRANSITIONS).toContain(d.kind); expect(d.ms).toBeLessThanOrEqual(5000); }
    expect(decodeTransition(59999).kind).toBe("fade");   // unknown code → the safe default
  });
  it("eases monotonically within 0..1", () => {
    let last = -1; for (let e = -100; e <= 1200; e += 50) { const p = easedProgress(e, 1000); expect(p).toBeGreaterThanOrEqual(last); expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(1); last = p; }
  });
});
