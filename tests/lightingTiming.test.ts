/**
 * Phase L5A §10: lighting timing diagnostics — passive, bounded instrumentation of the existing tick, scheduler
 * and output path. Simulated clocks and the fake bridge only; nothing here measures physical fixtures.
 */
import { describe, expect, it } from "vitest";
import { LightingTimingDiagnostics, NOMINAL_TICK_MS } from "../src/lighting/timing/TimingDiagnostics";
import { createLightingRig } from "./helpers/lightingHarness";

describe("LightingTimingDiagnostics", () => {
  it("tick intervals: mean, jitter, delayed and missed frames", () => {
    let t = 0;
    const d = new LightingTimingDiagnostics(() => t);
    const intervals = [25, 25, 25, 31, 25, 40, 25, 25];
    d.beginTick(t);
    d.endTick(false, t + 0.5);
    for (const iv of intervals) {
      t += iv;
      d.beginTick(t);
      d.endTick(true, t + 1);
    }
    const r = d.report();
    expect(r.ticks).toBe(intervals.length + 1);
    expect(r.interval.n).toBe(intervals.length);
    expect(r.interval.max).toBe(40);
    expect(r.delayedFrames).toBe(1); // 31 ms (> 25 + 5)
    expect(r.missedFrames).toBe(1); // 40 ms (> 1.5 × 25)
    expect(r.jitterMs).toBeGreaterThan(0);
    expect(r.submit.n).toBe(intervals.length);
    expect(r.driverCompletion).toBe("not measured");
    expect(r.physicalResponse).toBe("not measured");
  });

  it("scheduled actions: scheduler delay vs the expected boundary, then tick quantisation to the next frame", () => {
    let t = 1000;
    const d = new LightingTimingDiagnostics(() => t);
    d.observe({ id: 1, type: "lighting", key: "k", label: "Scene 1", status: "queued", requestedAt: 1000, executedAt: null, dueInMs: 300 }, 1000);
    t = 1303;
    d.observe({ id: 1, type: "lighting", key: "k", label: "Scene 1", status: "completed", requestedAt: 1000, executedAt: 1303, dueInMs: 0 }, 1303);
    d.beginTick(1320);
    const r = d.report();
    expect(r.schedulerDelay.mean).toBeCloseTo(3, 5); // 3 ms late
    expect(r.tickQuantisation.mean).toBeCloseTo(17, 5); // visible in the frame 17 ms later
    expect(r.recentActions[0].frameAt).toBe(1320);
  });

  it("ignores non-lighting actions and stays bounded under rapid triggering", () => {
    const d = new LightingTimingDiagnostics(() => 0);
    d.observe({ id: 9, type: "stem", key: "s", label: "Stem", status: "completed", requestedAt: 0, executedAt: 1, dueInMs: null });
    expect(d.report().recentActions).toEqual([]);
    for (let i = 0; i < 5000; i++) {
      d.observe({ id: i, type: "lighting", key: `k${i}`, label: "x", status: "queued", requestedAt: i, executedAt: null, dueInMs: 10 }, i);
      d.immediateAction(`i${i}`, "now", i);
      d.beginTick(i * 25);
    }
    const r = d.report();
    expect(r.recentActions.length).toBeLessThanOrEqual(32);
    expect(r.interval.n).toBeLessThanOrEqual(512);
    expect(r.immediateLatency.n).toBeLessThanOrEqual(128);
  });

  it("is fed by the real LightingService tick (nothing transmitted while disarmed)", async () => {
    const r = await createLightingRig();
    for (let i = 0; i < 10; i++) r.tick();
    const rep = r.svc.timing.report();
    expect(rep.ticks).toBe(10);
    expect(rep.submit.n).toBe(0); // disarmed: no output submission
    expect(rep.compute.n).toBe(10);
    expect(NOMINAL_TICK_MS).toBe(25);
  });
});
