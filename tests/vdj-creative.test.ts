import { describe, expect, it } from "vitest";
import { AccentBank, ColourEvolver, FormationScheduler, nextInCycle, type SchedulerInput } from "../src/vdj/presets/creative";

const base: SchedulerInput = { dt: 1 / 60, kind: 0, count: 7, morphS: 2, mode: 0, beatsPer: 8, holdS: 5, lock: false, next: 0, beat: 0 };
describe("FormationScheduler", () => {
  it("cycles 1..count-1 and leaves Seeded for Arcs", () => { expect(nextInCycle(0, 7)).toBe(1); expect(nextInCycle(6, 7)).toBe(1); expect(nextInCycle(3, 7)).toBe(4); });
  it("Continuous changes on time without a beat; queued changes wait for the morph; morph is monotone", () => {
    const s = new FormationScheduler(); s.step({ ...base, mode: 2, kind: 1 }); let changes = 0, last = 1, prev = 0;
    for (let k = 0; k < 60 * 30; k++) { const o = s.step({ ...base, mode: 2, kind: 1 }); if (o.to !== last) { changes++; last = o.to; prev = 0; } if (o.morphing) { expect(o.morph).toBeGreaterThanOrEqual(prev - 1e-9); prev = o.morph; } }
    expect(changes).toBeGreaterThanOrEqual(4); expect(changes).toBeLessThanOrEqual(5);
  });
  it("Next during a morph is queued, never a jump (from/to always change only at morph start)", () => {
    const s = new FormationScheduler(); s.step({ ...base, kind: 1 }); let o = s.step({ ...base, kind: 1, next: 1 });
    expect(o.to).toBe(2); expect(o.from).toBe(1);
    o = s.step({ ...base, kind: 1, next: 2 }); expect(o.to).toBe(2); expect(o.effective).toBe(3);   // queued
    for (let k = 0; k < 60 * 3; k++) o = s.step({ ...base, kind: 1, next: 2 });
    expect(o.to).toBe(3);
  });
  it("Hold stops automatic change and Next; Musical falls back to time when no beat arrives", () => {
    const s = new FormationScheduler(); s.step({ ...base, mode: 2, kind: 2, lock: true }); let o = s.step({ ...base, mode: 2, kind: 2, lock: true });
    for (let k = 0; k < 60 * 20; k++) o = s.step({ ...base, mode: 2, kind: 2, lock: true, next: k > 100 ? 1 : 0 }); expect(o.to).toBe(2);
    const m = new FormationScheduler(); m.step({ ...base, mode: 1, kind: 1 }); let fb = false, ch = 0, last = 1;
    for (let k = 0; k < 60 * 40; k++) { const q = m.step({ ...base, mode: 1, kind: 1, holdS: 6, beat: 0 }); fb ||= q.fallback; if (q.to !== last) { ch++; last = q.to; } }
    expect(fb).toBe(true); expect(ch).toBeGreaterThan(2);
  });
  it("Musical mode changes after N detected beats", () => {
    const s = new FormationScheduler(); s.step({ ...base, mode: 1, kind: 1, beatsPer: 8 }); let ch = 0, last = 1, t = 0;
    for (let k = 0; k < 60 * 20; k++) { t += 1 / 60; const o = s.step({ ...base, mode: 1, kind: 1, beatsPer: 8, beat: t % 0.5 < 0.08 ? 1 : 0 }); if (o.to !== last) { ch++; last = o.to; } }
    expect(ch).toBe(5);
  });
});
describe("AccentBank", () => {
  const ai = { dt: 1 / 60, on: true, source: 0, beat: 0, onset: 0, level: 0, strength: 1, attackS: 0.15, decayS: 1, durationS: 2, cooldownS: 1, motion: 1, influence: 1 };
  it("one bounded accent at a time with a cooldown, env within 0..1", () => {
    const a = new AccentBank(); let starts = 0, was = false, t = 0;
    for (let k = 0; k < 60 * 20; k++) { t += 1 / 60; const o = a.step({ ...ai, beat: t % 0.5 < 0.08 ? 1 : 0 }); if (o.active && !was) starts++; was = o.active; expect(o.env).toBeGreaterThanOrEqual(0); expect(o.env).toBeLessThanOrEqual(1.0001); }
    expect(starts).toBeGreaterThan(3); expect(starts).toBeLessThanOrEqual(10);
  });
  it("strength scales amplitude; off or zero strength never fires; the profile motion cap scales it", () => {
    const peak = (strength: number, on = true, motion = 1) => { const a = new AccentBank(); let m = 0; for (let k = 0; k < 600; k++) { const o = a.step({ ...ai, on, strength, motion, beat: k % 30 < 4 ? 1 : 0 }); m = Math.max(m, o.env * o.amp); } return m; };
    expect(peak(2)).toBeGreaterThan(peak(0.5) * 3); expect(peak(1, false)).toBe(0); expect(peak(0)).toBe(0); expect(peak(1, true, 0.3)).toBeLessThan(peak(1) * 0.4);
  });
});
describe("ColourEvolver", () => {
  const ci = { dt: 1 / 60, mode: 3, speed: 1, amount: 1, music: 1, energy: 0.5, beat: 0, lock: false, seed: 7, enabled: true };
  it("modes change the hue; default mode adds nothing and keeps the legacy progression", () => {
    const run = (mode: number) => { const c = new ColourEvolver(); let h = 0; for (let k = 0; k < 600; k++) h = c.step({ ...ci, mode, beat: mode === 4 && k % 30 < 3 ? 1 : 0 }).hue; return h; };
    expect(run(0)).toBe(0); for (const m of [1, 2, 3, 4, 5]) expect(Math.abs(run(m))).toBeGreaterThan(0.001);
    expect(new ColourEvolver().step({ ...ci, mode: 0 }).legacyProgress).toBe(true);
  });
  it("Lock holds the exact hue and unlock resumes without a jump", () => {
    const c = new ColourEvolver(); let o = c.step(ci); for (let k = 0; k < 300; k++) o = c.step(ci);
    const before = o.hue; o = c.step({ ...ci, lock: true }); const frozen = o.hue; expect(Math.abs(frozen - before)).toBeLessThan(0.01);
    for (let k = 0; k < 300; k++) { o = c.step({ ...ci, lock: true }); expect(o.hue).toBe(frozen); expect(o.legacyProgress).toBe(false); }
    o = c.step(ci); expect(Math.abs(o.hue - frozen)).toBeLessThan(0.01);
  });
});

import { DEMO_CONFIGS, FORMATION_SETS, applyOrganismFormation, paramEnum } from "../src/vdj/presets/creative";
import { presetById, FACTORY_PRESETS } from "../src/vdj/presets/registry";
describe("demonstration configurations and inventories", () => {
  it("six demonstrations use only real parameters inside their ranges, on the three cinematic visuals", () => {
    expect(DEMO_CONFIGS).toHaveLength(6);
    for (const d of DEMO_CONFIGS) { const p = presetById(d.presetId)!; expect(p).toBeTruthy(); for (const [k, v] of Object.entries(d.params)) { const s = p.params.find((x) => x.id === k); expect(s, `${d.id}: ${k}`).toBeTruthy(); expect(v).toBeGreaterThanOrEqual(s!.min); expect(v).toBeLessThanOrEqual(s!.max); } }
    expect(new Set(DEMO_CONFIGS.map((d) => d.presetId)).size).toBe(3);
  });
  it("each cinematic visual lists seven formations and its accent types; twelve engines and 54 variations remain", () => {
    for (const id of Object.keys(FORMATION_SETS)) { expect(FORMATION_SETS[id].names).toHaveLength(7); expect(presetById(id)!.params.find((s) => s.id === "formation")!.max).toBe(6); }
    expect(paramEnum("factory.magnetic-universe", "waveType")).toHaveLength(6); expect(paramEnum("factory.electric-organism", "waveType")).toHaveLength(6); expect(paramEnum("x", "colMode")).toHaveLength(6);
    expect(FACTORY_PRESETS).toHaveLength(12); expect(FACTORY_PRESETS.reduce((n, p) => n + p.variations.length, 0)).toBe(54);
  });
  it("organism formations blend smoothly, retract while morphing and keep the user's higher independence", () => {
    const base = () => ({ symmetry: 5, complexity: 6, brAngle: 0.6, branchLen: 0.7, curvature: 0.6, twistAmt: 0.4, links: 0, asym: 0.9, stagger: 0, tendril: 0.014, grow: 0.9 } as Record<string, number>);
    const a = base(), la = applyOrganismFormation(a, 1, 1, 1, 1), b = base(), lb = applyOrganismFormation(b, 1, 6, 0.5, 1), c = base(), lc = applyOrganismFormation(c, 6, 6, 1, 1);
    expect(la.retract).toBe(0); expect(lb.retract).toBeGreaterThan(0.99); expect(b.grow).toBeLessThan(a.grow * 0.5); expect(lc.colony).toBe(1); expect(a.asym).toBe(0.9);
    const z = base(), lz = applyOrganismFormation(z, 3, 3, 1, 0); expect(z.symmetry).toBe(5); expect(lz.yoff).toBe(0);   // strength 0 leaves the variation untouched
  });
});
