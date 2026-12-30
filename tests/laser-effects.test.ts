/** LS2: effect model, deterministic evaluator, generators, keyframes, presets, compatibility, library. Virtual only; no output. */
import { describe, expect, it } from "vitest";
import { MemDocs, makeStudio } from "./helpers/laserHarness";
import { DocStore } from "../src/setstudio/DocStore";
import { EffectLibrary } from "../src/laser/effects/EffectLibrary";
import { evaluateEffect, generate, loopPosition, durationSeconds } from "../src/laser/effects/evaluator";
import { migrateEffect, newEffect, requiredParams, type EffectDoc, type Layer } from "../src/laser/effects/model";
import { effectPresets, PRESET_COUNT } from "../src/laser/effects/presets";
import { effectCompatibility } from "../src/laser/effects/compat";
import { drawState, trimPaths } from "../src/laser/effects/render";
import { PES_MULTI_PROFILE } from "../src/laser/pes";
import { virtualPaths } from "../src/laser/patterns";

const layer = (o: Partial<Layer> & Pick<Layer, "param" | "generator">): Layer => ({ id: "l", name: "L", enabled: true, order: 0, startOffset: 0, duration: null, loop: "loop", loopCount: 0, combine: "replace", ...o });
const fx = (o: Partial<EffectDoc> = {}): EffectDoc => ({ ...newEffect("fx-t", 1), ...o });

describe("generators", () => {
  it("sine starts at min, peaks mid-cycle; triangle/saw/square/pulse behave", () => {
    expect(generate({ kind: "sine", min: 0, max: 10, cycles: 1, phase: 0 }, 0)).toBeCloseTo(0);
    expect(generate({ kind: "sine", min: 0, max: 10, cycles: 1, phase: 0 }, 0.5)).toBeCloseTo(10);
    expect(generate({ kind: "triangle", min: 0, max: 10, cycles: 1, phase: 0 }, 0.25)).toBeCloseTo(5);
    expect(generate({ kind: "sawtooth", min: 0, max: 10, cycles: 2, phase: 0 }, 0.75)).toBeCloseTo(5);
    expect(generate({ kind: "square", min: 0, max: 1, cycles: 1, phase: 0, duty: 0.5 }, 0.4)).toBe(1);
    expect(generate({ kind: "square", min: 0, max: 1, cycles: 1, phase: 0, duty: 0.5 }, 0.6)).toBe(0);
    expect(generate({ kind: "pulse", min: 0, max: 1, cycles: 1, phase: 0, duty: 0.1 }, 0.2)).toBe(0);
    expect(generate({ kind: "ramp", from: 0, to: 1, cycles: 2, easing: "linear" }, 0.75)).toBeCloseTo(0.5);
  });
  it("easing curves and the step sequence", () => {
    expect(generate({ kind: "linear", from: 0, to: 1, easing: "easeIn" }, 0.5)).toBeCloseTo(0.25);
    expect(generate({ kind: "linear", from: 0, to: 1, easing: "easeOut" }, 0.5)).toBeCloseTo(0.75);
    expect(generate({ kind: "linear", from: 0, to: 1, easing: "smooth" }, 0.5)).toBeCloseTo(0.5);
    expect(generate({ kind: "steps", values: ["a", "b", "c"] }, 0.99)).toBe("c");
    expect(generate({ kind: "steps", values: [] }, 0.5)).toBeNull();
  });
});

describe("keyframes", () => {
  const k = (t: number, v: number | string, interp: "hold" | "linear" | "easeIn" = "linear") => ({ id: `k${t}`, t, v, interp });
  it("interpolates numbers per key interpolation and holds before/after", () => {
    const g = { kind: "keyframes" as const, keys: [k(0.2, 0), k(0.6, 10, "hold"), k(1, 20)] };
    expect(generate(g, 0)).toBe(0); expect(generate(g, 0.4)).toBeCloseTo(5); expect(generate(g, 0.8)).toBe(10); expect(generate(g, 1)).toBe(20);
  });
  it("discrete values never interpolate", () => {
    const g = { kind: "keyframes" as const, keys: [k(0, "virtual/circle"), k(0.5, "virtual/star")] };
    expect(generate(g, 0.49)).toBe("virtual/circle"); expect(generate(g, 0.5)).toBe("virtual/star");
  });
  it("migration strips interpolation from discrete parameters, sorts keys, drops invalid values", () => {
    const e = migrateEffect({ id: "a", layers: [{ param: "pattern", generator: { kind: "keyframes", keys: [{ t: 0.9, v: "virtual/star", interp: "linear" }, { t: 0.1, v: "virtual/circle", interp: "smooth" }, { t: 0.5, v: 5 }] } }] });
    const keys = (e.layers[0].generator as { keys: { t: number; interp: string }[] }).keys;
    expect(keys.map((x) => x.t)).toEqual([0.1, 0.9]); expect(keys.every((x) => x.interp === "hold")).toBe(true);
  });
});

describe("loops", () => {
  it("loop, once, pingpong and counted loops", () => {
    expect(loopPosition(2.5, 2, "loop").x).toBeCloseTo(0.5);
    expect(loopPosition(5, 2, "once")).toMatchObject({ x: 2, done: true });
    expect(loopPosition(2.5, 2, "pingpong").x).toBeCloseTo(1.5);
    expect(loopPosition(9, 2, "loop", 2)).toMatchObject({ x: 2, done: true });
  });
});

describe("evaluator", () => {
  const e = fx({ timing: { mode: "beats", duration: 4, loop: "loop" }, layers: [layer({ param: "rotation", generator: { kind: "ramp", from: 0, to: 360, cycles: 1, easing: "linear" } }), layer({ id: "b", param: "size", generator: { kind: "sine", min: 0.4, max: 1, cycles: 2, phase: 0 } })] });
  it("same input → same output; direct seek equals continuous playback", () => {
    const times = Array.from({ length: 300 }, (_, i) => i * 0.0243);
    const forward = times.map((t) => evaluateEffect(e, { seconds: t, bpm: 128 }));
    const shuffled = [...times.keys()].sort((x, y) => ((x * 7919) % 301) - ((y * 7919) % 301)); // arbitrary seek order
    for (const i of shuffled) expect(evaluateEffect(e, { seconds: times[i], bpm: 128 })).toEqual(forward[i]);
    expect(evaluateEffect(e, { seconds: 7.3, bpm: 128 })).toEqual(evaluateEffect(e, { seconds: 7.3, bpm: 128 }));
  });
  it("beat input wins over seconds; time mode ignores tempo", () => {
    expect(evaluateEffect(e, { seconds: 99, beat: 1, bpm: 60 }).params.rotation).toBeCloseTo(90);
    const t = fx({ timing: { mode: "time", duration: 2, loop: "loop" }, layers: [layer({ param: "rotation", generator: { kind: "ramp", from: 0, to: 360, cycles: 1, easing: "linear" } })] });
    expect(evaluateEffect(t, { seconds: 0.5, bpm: 200 }).params.rotation).toBeCloseTo(90);
    expect(evaluateEffect(t, { seconds: 0.5 }).warnings).toEqual([]);
  });
  it("bars and phrases timing units", () => {
    const b = fx({ timing: { mode: "bars", duration: 1, loop: "loop" }, layers: [layer({ param: "rotation", generator: { kind: "ramp", from: 0, to: 360, cycles: 1, easing: "linear" } })] });
    expect(evaluateEffect(b, { seconds: 0, beat: 2 }).params.rotation).toBeCloseTo(180);
    const p = fx({ timing: { mode: "phrases", duration: 1, loop: "loop" }, layers: b.layers });
    expect(evaluateEffect(p, { seconds: 0, beat: 16 }).params.rotation).toBeCloseTo(180);
  });
  it("warns when tempo is assumed for a musical effect", () => {
    expect(evaluateEffect(e, { seconds: 1 }).warnings.join(" ")).toMatch(/preview tempo/);
    expect(evaluateEffect(e, { seconds: 1, bpm: 120 }).warnings).toEqual([]);
  });
  it("layers combine deterministically (order, then array order); discrete params always replace", () => {
    const c = fx({ timing: { mode: "beats", duration: 4, loop: "loop" }, layers: [
      layer({ id: "a", order: 1, param: "posH", generator: { kind: "constant", value: 0.2 }, combine: "add" }),
      layer({ id: "b", order: 0, param: "posH", generator: { kind: "constant", value: 0.5 } }),
      layer({ id: "c", order: 2, param: "posH", generator: { kind: "constant", value: 0.5 }, combine: "multiply" }),
      layer({ id: "d", order: 0, param: "colour", generator: { kind: "constant", value: "#ff0000" } }),
      layer({ id: "e", order: 1, param: "colour", generator: { kind: "constant", value: "#00ff00" } }),
    ] });
    const s = evaluateEffect(c, { seconds: 0, bpm: 120 });
    expect(s.params.posH).toBeCloseTo(0.35); expect(s.params.colour).toBe("#00ff00"); expect(s.activeLayers).toEqual(["b", "d", "a", "e", "c"]);
  });
  it("start offsets, disabled layers, layer durations and clamping", () => {
    const c = fx({ timing: { mode: "beats", duration: 8, loop: "loop" }, layers: [
      layer({ id: "a", param: "size", generator: { kind: "constant", value: 5 }, startOffset: 2 }),
      layer({ id: "b", param: "posV", generator: { kind: "constant", value: 0.9 }, enabled: false }),
      layer({ id: "c", param: "posH", generator: { kind: "linear", from: 0, to: 1, easing: "linear" }, duration: 2, loop: "once" }),
    ] });
    expect(evaluateEffect(c, { seconds: 0, beat: 1 }).activeLayers).toEqual(["c"]);
    const s = evaluateEffect(c, { seconds: 0, beat: 3 });
    expect(s.params.size).toBe(1.4); expect(s.params.posV).toBe(0); expect(s.params.posH).toBe(1);
  });
  it("base pattern and base values are the starting state", () => {
    const s = evaluateEffect(fx({ basePattern: "virtual/star", base: { colour: "#112233", blackout: true } }), { seconds: 0, bpm: 120 });
    expect(s.pattern).toBe("virtual/star"); expect(s.params.colour).toBe("#112233"); expect(s.params.blackout).toBe(true);
  });
  it("durationSeconds follows the tempo", () => { expect(durationSeconds(e, 120)).toBeCloseTo(2); expect(durationSeconds(e, 60)).toBeCloseTo(4); });
});

describe("rendering", () => {
  it("blackout and missing patterns draw nothing; fixture patterns draw nothing without a stand-in; draw-on trims", () => {
    expect(drawState(evaluateEffect(fx({ base: { blackout: true } }), { seconds: 0, bpm: 120 }))).toEqual([]);
    expect(drawState(evaluateEffect(fx({ basePattern: "pes/x#3" }), { seconds: 0, bpm: 120 }))).toEqual([]);
    expect(drawState(evaluateEffect(fx({ basePattern: "pes/x#3" }), { seconds: 0, bpm: 120 }), () => "virtual/star").length).toBeGreaterThan(0);
    const full = virtualPaths("circle");
    const half = trimPaths(full, 0.5);
    const len = (ps: typeof full) => ps.reduce((a, p) => a + p.pts.reduce((b, q, i) => (i ? b + Math.hypot(q[0] - p.pts[i - 1][0], q[1] - p.pts[i - 1][1]) : 0), 0), 0);
    expect(len(half) / len(full)).toBeCloseTo(0.5, 1);
  });
});

describe("presets", () => {
  const presets = effectPresets(0);
  it("ships the documented set, all valid and editable-by-copy", () => {
    expect(presets.length).toBe(PRESET_COUNT);
    for (const c of ["Geometric", "Rhythmic", "Movement", "Colour", "Performance"]) expect(presets.some((p) => p.doc.category === c)).toBe(true);
    for (const n of ["Rotating Star", "Kaleidoscope", "Beat Pulse", "Heartbeat", "Figure Eight", "Colour Journey", "Gentle Introduction", "Finale", "Darkness"]) expect(presets.some((p) => p.doc.name === n)).toBe(true);
    for (const p of presets) { expect(migrateEffect(p.doc)).toEqual(p.doc); expect(p.doc.source.kind).toBe("preset"); }
  });
  it("every preset evaluates at a range of positions without warnings or non-finite numbers", () => {
    for (const p of presets) for (let t = 0; t < 40; t += 0.37) {
      const s = evaluateEffect(p.doc, { seconds: t, bpm: 120 });
      expect(s.warnings).toEqual([]);
      for (const v of Object.values(s.params)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    }
  });
  it("presets are virtual-only until a profile verifies what they use; none claim physical compatibility", () => {
    for (const p of presets) expect(["virtual-only", "provisional", "incompatible"]).toContain(effectCompatibility(p.doc, { profile: PES_MULTI_PROFILE, patternExists: () => true }).level);
  });
});

describe("compatibility", () => {
  const env = (profile = PES_MULTI_PROFILE, exists = true) => ({ profile, patternExists: () => exists });
  it("no profile → virtual only; unsupported capability → incompatible; missing pattern/stale profile → review", () => {
    const e = fx({ layers: [layer({ param: "rotation", generator: { kind: "constant", value: 5 } })] });
    expect(effectCompatibility(e, { profile: null, patternExists: () => true }).level).toBe("virtual-only");
    const noRot = { ...PES_MULTI_PROFILE, capabilities: PES_MULTI_PROFILE.capabilities.map((c) => (c.id === "rotation" ? { ...c, status: "unsupported" as const } : c)) };
    expect(effectCompatibility(e, env(noRot)).level).toBe("incompatible");
    expect(effectCompatibility(fx({ basePattern: "virtual/gone" }), env(PES_MULTI_PROFILE, false)).requiresReview).toBe(true);
    expect(effectCompatibility(fx({ profileRef: { id: PES_MULTI_PROFILE.id, baseRevision: 0, stateRevision: 0 } }), env()).staleProfile).toBe(true);
  });
  it("verified only when every used capability is verified", () => {
    const e = fx({ basePattern: null, layers: [layer({ param: "rotation", generator: { kind: "constant", value: 5 } })] });
    const v = { ...PES_MULTI_PROFILE, capabilities: PES_MULTI_PROFILE.capabilities.map((c) => (c.id === "rotation" ? { ...c, status: "verified" as const } : c)) };
    expect(effectCompatibility(e, env(v)).level).toBe("verified");
    expect(effectCompatibility(e, env()).level).toBe("provisional");
  });
  it("illustrative parameters are virtual-only even on a verified profile", () => {
    const e = fx({ basePattern: null, layers: [layer({ param: "patternAnim", generator: { kind: "constant", value: 0.5 } })] });
    const all = { ...PES_MULTI_PROFILE, capabilities: PES_MULTI_PROFILE.capabilities.map((c) => (c.id === "animationModes" ? { ...c, status: "illustrative" as const } : c)) };
    expect(effectCompatibility(e, env(all)).level).toBe("virtual-only");
  });
  it("requiredParams lists only what is used", () => {
    expect(requiredParams(fx({ basePattern: null }))).toEqual([]);
    expect(requiredParams(fx({ layers: [layer({ param: "size", generator: { kind: "constant", value: 1 } }), layer({ param: "zoom", enabled: false, generator: { kind: "constant", value: 1 } })] }))).toEqual(["pattern", "size"]);
  });
});

describe("EffectLibrary", () => {
  async function lib() {
    const { s } = await makeStudio();
    let i = 0; let t = 100;
    const store = new DocStore<EffectDoc>("lasereffect", new MemDocs(), migrateEffect);
    const l = new EffectLibrary({ store, studio: s, now: () => (t += 5), id: () => `x${++i}` });
    await l.load();
    return { l, store };
  }
  it("create, edit (revision bumps), undo/redo, favourite, delete", async () => {
    const { l } = await lib();
    const e = l.create("Mine");
    expect(l.user()).toHaveLength(1);
    expect(l.update(e.id, (d) => { d.name = "Renamed"; d.layers.push(layer({ id: "n", param: "size", generator: { kind: "constant", value: 1 } })); })).toBeNull();
    expect(l.get(e.id)!.revision).toBe(2); expect(l.get(e.id)!.layers).toHaveLength(1);
    l.undo(); expect(l.get(e.id)!.name).toBe("Mine"); l.redo(); expect(l.get(e.id)!.name).toBe("Renamed");
    l.setFavourite(e.id, true); expect(l.get(e.id)!.favourite).toBe(true);
    expect(l.remove(e.id)).toBeNull(); expect(l.user()).toHaveLength(0); l.undo(); expect(l.user()).toHaveLength(1);
  });
  it("presets are read-only but can be copied and edited", async () => {
    const { l } = await lib();
    expect(l.update("preset-rotating-star", () => undefined)).toMatch(/read-only/);
    expect(l.remove("preset-rotating-star")).toMatch(/Only your own/);
    const c = l.duplicate("preset-rotating-star")!;
    expect(c.id).not.toBe("preset-rotating-star"); expect(c.source.presetId).toBe("rotating-star");
    l.update(c.id, (d) => (d.name = "My star")); expect(l.user()[0].name).toBe("My star");
  });
  it("edits are validated: invalid values are coerced, not stored", async () => {
    const { l } = await lib(); const e = l.create();
    l.update(e.id, (d) => { d.layers.push(layer({ param: "posH", generator: { kind: "constant", value: 99 } })); d.timing.duration = -5; });
    expect((l.get(e.id)!.layers[0].generator as { value: number }).value).toBe(1); expect(l.get(e.id)!.timing.duration).toBeGreaterThan(0);
  });
  it("search, filters and sorting", async () => {
    const { l } = await lib();
    expect(l.views({ ...{ text: "heart", category: "", tag: "", favouritesOnly: false, source: "all" as const, compat: "all" as const } }).map((v) => v.doc.name)).toEqual(["Heartbeat"]);
    expect(l.views({ text: "", category: "Colour", tag: "", favouritesOnly: false, source: "preset", compat: "all" }).length).toBe(4);
    expect(l.views({ text: "", category: "", tag: "", favouritesOnly: false, source: "user", compat: "all" })).toHaveLength(0);
    expect(l.categories()).toContain("Performance"); expect(l.tags()).toContain("beat");
    expect(l.views(undefined, "name")[0].doc.name <= l.views(undefined, "name")[1].doc.name).toBe(true);
  });
  it("export/import round-trips, never overwrites, rejects garbage", async () => {
    const { l } = await lib();
    const a = l.create("A"); l.update(a.id, (d) => (d.tags = ["x"]));
    const text = l.exportEffects();
    const r = l.importEffects(text);
    expect(r).toMatchObject({ ok: true, imported: 1, skipped: 0 }); expect(l.user()).toHaveLength(2);
    expect(l.user().filter((e) => e.source.kind === "import")).toHaveLength(1);
    expect(l.importEffects("nope").ok).toBe(false); expect(l.importEffects('{"format":"x"}').ok).toBe(false);
    expect(l.importEffects(JSON.stringify({ format: "dbdj-laser-effects", effects: [{ nope: 1 }, { id: "ok" }] }))).toMatchObject({ imported: 1, skipped: 1 });
  });
  it("persists across a reload and never writes DMX", async () => {
    const p = new MemDocs(); const { s, rig } = await makeStudio(p);
    const store = new DocStore<EffectDoc>("lasereffect", p, migrateEffect);
    const l = new EffectLibrary({ store, studio: s }); await l.load();
    const e = l.create("Persist me"); await store.flush();
    const store2 = new DocStore<EffectDoc>("lasereffect", p, migrateEffect); const l2 = new EffectLibrary({ store: store2, studio: s }); await l2.load();
    expect(l2.get(e.id)!.name).toBe("Persist me");
    expect(rig.bridge.frames?.length ?? 0).toBe(0);
  });
});
