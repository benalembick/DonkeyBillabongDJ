/**
 * Phase 2C pad meters (src/core/mixer/meters.ts): dBFS scaling, peak hold, honest clipping (full scale
 * only), release, sensitivity, reset and unavailable channels.
 */
import { describe, expect, it } from "vitest";
import { MeterBank, meterThresholds, segmentColour } from "../src/core/mixer/meters";

const lin = (db: number) => Math.pow(10, db / 20);

describe("scale", () => {
  it("eight segments: five green up to −12 dBFS, amber at −6 and −3, red only at 0 dBFS", () => {
    expect(meterThresholds(-48)).toEqual([-48, -39, -30, -21, -12, -6, -3, 0]);
    expect(meterThresholds(-60)[0]).toBe(-60);
    expect(meterThresholds(-36)).toEqual([-36, -30, -24, -18, -12, -6, -3, 0]);
    expect([0, 4, 5, 6, 7].map(segmentColour)).toEqual(["green", "green", "amber", "amber", "red"]);
  });

  it("level → lit segments", () => {
    const m = new MeterBank(() => null);
    expect(m.update("a", lin(-50), 0).lit).toBe(0);
    expect(m.update("b", lin(-20), 0).lit).toBe(4); // ≥ −48, −39, −30, −21
    expect(m.update("c", lin(-5), 0).lit).toBe(6); // + −12, −6
    expect(m.update("d", lin(-1), 0).lit).toBe(7); // + −3 — still not clipping
  });
});

describe("clipping", () => {
  it("is shown only when a sample reaches full scale — not near it", () => {
    const m = new MeterBank(() => null);
    expect(m.update("x", 0.999, 0).clip).toBe(false);
    const r = m.update("x", 1.0, 10);
    expect(r.clip).toBe(true);
    expect(r.lit).toBe(8);
  });

  it("latches for clipHoldMs, then clears", () => {
    const m = new MeterBank(() => null, { clipHoldMs: 2000 });
    m.update("x", 1.2, 0);
    expect(m.update("x", 0.1, 1500).clip).toBe(true);
    expect(m.update("x", 0.1, 2100).clip).toBe(false);
  });
});

describe("ballistics", () => {
  it("instant attack, release at the set dB/s", () => {
    const m = new MeterBank(() => null, { decayDbPerS: 24 });
    expect(m.update("x", lin(-6), 0).db).toBeCloseTo(-6, 6);
    expect(m.update("x", 0, 500).db).toBeCloseTo(-18, 6); // 0.5 s × 24 dB/s
    expect(m.update("x", 0, 5000).db).toBe(-Infinity); // below the floor: gone
  });

  it("peak hold stays for holdMs, then follows the level down", () => {
    const m = new MeterBank(() => null, { holdMs: 1500, decayDbPerS: 24 });
    m.update("x", lin(-3), 0);
    const held = m.update("x", lin(-30), 1000);
    expect(held.peakDb).toBeCloseTo(-3, 6);
    expect(held.peakSeg).toBe(6);
    const after = m.update("x", lin(-30), 1600);
    expect(after.peakDb).toBeLessThan(-3);
  });

  it("reset clears peak holds and clip latches (never audio)", () => {
    const m = new MeterBank(() => null);
    m.update("x", 1.1, 0);
    m.update("y", 1.1, 0);
    m.resetPeaks("x");
    expect(m.update("x", lin(-40), 1).clip).toBe(false);
    expect(m.update("y", lin(-40), 1).clip).toBe(true);
    m.resetPeaks();
    expect(m.update("y", lin(-40), 2).clip).toBe(false);
  });
});

describe("reading the audio engine's levels", () => {
  it("samples the existing level source; null = no meter (unavailable channel)", () => {
    let now = 0;
    const levels: Record<string, number | null> = { deck1: lin(-12), vocal: null };
    let reads = 0;
    const m = new MeterBank((id) => {
      reads++;
      return levels[id] ?? null;
    }, {}, () => now);
    expect(m.reading("deck1")?.lit).toBe(5);
    expect(m.reading("deck1")?.lit).toBe(5); // same instant: one read, cached
    expect(reads).toBe(1);
    now = 5;
    m.reading("deck1");
    expect(reads).toBe(2);
    expect(m.reading("vocal")).toBeNull();
  });
});
