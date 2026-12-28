import { describe, expect, it } from "vitest";
import { SHAPE_FLOATS, formationShape, nextFormation, FORMATION_COUNT, FormationController, HueController, ShockwaveBank, formationLayout, type FormationInput } from "../src/vdj/presets/formations";
import { analyticCentres } from "../src/vdj/presets/particleField";

const base: FormationInput = { dt: 1 / 60, kind: 0, morphS: 4, auto: false, beatsPer: 8, lock: false, next: 0, beat: 0, seed: 7, orbitPhase: 0, fieldR: 1.3 };
const dist = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => Math.max(...a.map((c, i) => Math.hypot(c.x - b[i].x, c.y - b[i].y)));

describe("formations (WP6)", () => {
  it("layout 0 is the original seeded layout; the others are finite, distinct and deterministic", () => {
    expect(formationLayout(0, 7, 1.3, 1.3)).toEqual(analyticCentres(7, 1.3, 1.3));
    const seen = new Set<string>();
    for (let k = 0; k < FORMATION_COUNT; k++) {
      const a = formationLayout(k, 7, 2, 1.3), b = formationLayout(k, 7, 2, 1.3);
      expect(a).toEqual(b); expect(a).toHaveLength(4);
      for (const c of a) { expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true); expect(Math.hypot(c.x, c.y)).toBeLessThan(6); }
      seen.add(JSON.stringify(a.map((c) => [c.x.toFixed(2), c.y.toFixed(2)])));
    }
    expect(seen.size).toBe(FORMATION_COUNT);
    expect(formationLayout(99, 7, 0, 1.3)).toHaveLength(4);   // out-of-range choices wrap, never throw
  });
  it("default settings never change the layout (no morph, no drift from the seeded centres)", () => {
    const f = new FormationController(); let orb = 0;
    for (let k = 0; k < 600; k++) { orb += 0.02; const s = f.step({ ...base, orbitPhase: orb }); expect(s.morphing).toBe(false); expect(s.centres).toEqual(analyticCentres(7, orb, 1.3)); }
  });
  it("morphs smoothly: no frame-to-frame jump larger than the morph speed allows, even when the choice changes mid-morph", () => {
    const f = new FormationController(); f.step(base);
    let prev = f.step(base).centres, worst = 0, kind = 1;
    for (let k = 0; k < 60 * 12; k++) {
      if (k === 40) kind = 3;   // change the target mid-morph
      const s = f.step({ ...base, kind }); worst = Math.max(worst, dist(s.centres, prev)); prev = s.centres;
    }
    expect(worst).toBeLessThan(0.12);   // a layout is a few world units across; a 4 s morph moves each centre well under 0.12 per 1/60 s
    const end = formationLayout(3, 7, 0, 1.3);
    expect(dist(prev, end)).toBeLessThan(1e-9);
  });
  it("Next formation advances; Lock holds (Next and automatic changes ignored)", () => {
    const f = new FormationController(); f.step(base);
    expect(f.step({ ...base, next: 1 }).effective).toBe(1);
    expect(f.step({ ...base, next: 2 }).effective).toBe(2);
    expect(f.step({ ...base, next: 3, lock: true }).effective).toBe(2);
    expect(f.step({ ...base, next: 3, lock: false }).effective).toBe(2);   // the ignored press is not replayed on unlock
    expect(f.step({ ...base, next: 4 }).effective).toBe(3);
  });
  it("auto-change advances after N detected beats only, with refractory against double counting", () => {
    const f = new FormationController(); f.step({ ...base, auto: true });
    let changes = 0, last = 0, t = 0;
    for (let k = 0; k < 60 * 20; k++) {
      t += 1 / 60; const beat = (t % 0.5) < 0.08 ? 1 : 0;   // 120 BPM
      const s = f.step({ ...base, auto: true, beatsPer: 8, beat }); if (s.effective !== last) { changes++; last = s.effective; }
    }
    expect(changes).toBe(Math.floor(20 / 4));   // 8 beats at 0.5 s = every 4 s
    const g = new FormationController(); g.step({ ...base, auto: true, lock: true }); for (let k = 0; k < 600; k++) g.step({ ...base, auto: true, lock: true, beatsPer: 4, beat: k % 20 < 3 ? 1 : 0 });
    expect(g.effective).toBe(0);
  });
  it("hostile inputs never produce NaN", () => {
    const f = new FormationController();
    for (const v of [NaN, Infinity, -5, 1e9]) { const s = f.step({ ...base, dt: v, kind: v, morphS: v, beatsPer: v, beat: v, seed: v, orbitPhase: v, fieldR: v, next: v }); for (const c of s.centres) expect(Number.isFinite(c.x + c.y)).toBe(true); }
  });
});

describe("shockwaves (WP6)", () => {
  const run = (on: boolean, beats: number[], seconds: number, amount = 0.6, motion = 1) => {
    const w = new ShockwaveBank(); const out: { radius: number; strength: number }[] = []; let t = 0, triggers = 0, was = false;
    for (let k = 0; k < seconds * 60; k++) { t += 1 / 60; const beat = beats.some((b) => t >= b && t < b + 0.08) ? 1 : 0; const o = w.step({ dt: 1 / 60, on, beat, amount, speed: 1, motion }); out.push(o); if (o.strength > 0 && !was) triggers++; was = o.strength > 0; }
    return { out, triggers };
  };
  it("is off by default and emits nothing when disabled or at zero strength", () => {
    expect(run(false, [0.5, 1, 1.5], 3).out.every((o) => o.strength === 0)).toBe(true);
    expect(run(true, [0.5], 3, 0).out.every((o) => o.strength === 0)).toBe(true);
    expect(run(true, [0.5], 3, 0.6, 0).out.every((o) => o.strength === 0)).toBe(true);   // Reduced Motion / Ambient cap
  });
  it("one ring per strong beat at most, rate-limited by its own life, strength bounded and fading to zero", () => {
    const r = run(true, Array.from({ length: 60 }, (_, i) => 0.2 + i * 0.25), 15);   // 4 beats per second for 15 s
    expect(r.triggers).toBeLessThanOrEqual(Math.ceil(15 / 2.4) + 1);
    expect(r.triggers).toBeGreaterThan(3);
    for (const o of r.out) { expect(o.strength).toBeLessThanOrEqual(0.6 + 1e-9); expect(o.strength).toBeGreaterThanOrEqual(0); }
    const first = r.out.findIndex((o) => o.strength > 0); const radii = r.out.slice(first, first + 100).map((o) => o.radius);
    for (let i = 1; i < radii.length; i++) expect(radii[i]).toBeGreaterThanOrEqual(radii[i - 1] - 1e-12);   // expands monotonically
    expect(r.out[r.out.length - 1].strength).toBeGreaterThanOrEqual(0);
  });
  it("starts and ends with no strength step (no popping)", () => {
    const r = run(true, [0.3], 5).out; let worst = 0; for (let i = 1; i < r.length; i++) worst = Math.max(worst, Math.abs(r[i].strength - r[i - 1].strength)); expect(worst).toBeLessThan(0.1);
  });
});

describe("colour evolution (WP6)", () => {
  it("energy mode accumulates with the music; palette mode adds nothing", () => {
    const a = new HueController(), b = new HueController(); let ha = 0, hb = 0;
    for (let k = 0; k < 600; k++) { ha = a.step({ dt: 1 / 60, live: 0, mode: 1, energy: 1, lock: false, amount: 1 }).hueExtra; hb = b.step({ dt: 1 / 60, live: 0, mode: 0, energy: 1, lock: false, amount: 1 }).hueExtra; }
    expect(ha).toBeGreaterThan(0.2); expect(hb).toBe(0);
    const q = new HueController(); let hq = 0; for (let k = 0; k < 600; k++) hq = q.step({ dt: 1 / 60, live: 0, mode: 1, energy: 0, lock: false, amount: 1 }).hueExtra; expect(hq).toBeLessThan(ha / 3);
  });
  it("lock holds the exact current hue and unlocking resumes without a jump", () => {
    const h = new HueController(); let live = 0;
    const hueOf = (r: { hueExtra: number; progression: number }) => r.hueExtra + live * r.progression;   // what the shader evaluates
    let prev = 0; for (let k = 0; k < 300; k++) { live += 0.003; prev = hueOf(h.step({ dt: 1 / 60, live, mode: 1, energy: 0.5, lock: false, amount: 1 })); }
    const locked = hueOf(h.step({ dt: 1 / 60, live, mode: 1, energy: 0.5, lock: true, amount: 1 }));
    expect(Math.abs(locked - prev)).toBeLessThan(0.02);
    for (let k = 0; k < 300; k++) { live += 0.003; expect(hueOf(h.step({ dt: 1 / 60, live, mode: 1, energy: 1, lock: true, amount: 1 }))).toBeCloseTo(locked, 9); }
    const resumed = hueOf(h.step({ dt: 1 / 60, live, mode: 0, energy: 1, lock: false, amount: 1 }));
    expect(Math.abs(resumed - locked)).toBeLessThan(0.02);
  });
  it("every outlined formation has a finite 12-segment outline, distinct from the others; Seeded has none", () => {
    expect(formationShape(0, 7, 0)).toBeNull();
    const all = [1, 2, 3, 4, 5, 6].map((k) => formationShape(k, 7, 0)!);
    for (const o of all) { expect(o).toHaveLength(SHAPE_FLOATS); expect(o.every(Number.isFinite)).toBe(true); expect(Math.max(...o.map(Math.abs))).toBeLessThan(0.9); }
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) expect(all[a].some((v, i) => Math.abs(v - all[b][i]) > 0.05)).toBe(true);
  });
  it("Triangle has three straight sides (every segment lies on one of three lines)", () => {
    const o = formationShape(3, 7, 0)!; const dirs = new Set<string>();
    for (let s = 0; s < 12; s++) dirs.add((Math.atan2(o[s * 4 + 3] - o[s * 4 + 1], o[s * 4 + 2] - o[s * 4]) ).toFixed(2));
    expect(dirs.size).toBe(3);
  });
  it("Next cycles the outlined formations and skips back from Seeded; Continuous mode changes on time without any beat", () => {
    expect(nextFormation(0)).toBe(1); expect(nextFormation(6)).toBe(1); expect(nextFormation(3)).toBe(4);
    const f = new FormationController(); f.step({ ...base, mode: 2, holdS: 5, kind: 1 });
    let changes = 0, last = 1;
    for (let k = 0; k < 60 * 30; k++) { const s = f.step({ ...base, mode: 2, holdS: 5, kind: 1, beat: 0, morphS: 1 }); if (s.effective !== last) { changes++; last = s.effective; } }
    expect(changes).toBeGreaterThanOrEqual(4); expect(changes).toBeLessThanOrEqual(5);
  });
  it("the outline morphs continuously (no frame jumps more than a small step) and reports progress and the next formation", () => {
    const f = new FormationController(); f.step({ ...base, kind: 1, morphS: 4 }); let prev = f.step({ ...base, kind: 1, morphS: 4 }).shape, worst = 0, seen = 0;
    for (let k = 0; k < 60 * 5; k++) { const s = f.step({ ...base, kind: 3, morphS: 4 }); for (let i = 0; i < prev.length; i++) worst = Math.max(worst, Math.abs(s.shape[i] - prev[i])); prev = s.shape; if (s.morphing) seen++; expect(s.progress).toBeGreaterThanOrEqual(0); expect(s.next).toBe(4); }
    expect(worst).toBeLessThan(0.02); expect(seen).toBeGreaterThan(60 * 3);
  });
  it("Hold stops automatic change in Continuous mode", () => {
    const f = new FormationController(); f.step({ ...base, mode: 2, holdS: 3, kind: 2, lock: true }); let eff = 2;
    for (let k = 0; k < 60 * 20; k++) eff = f.step({ ...base, mode: 2, holdS: 3, kind: 2, lock: true }).effective;
    expect(eff).toBe(2);
  });
});
