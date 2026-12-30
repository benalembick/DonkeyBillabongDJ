import { describe, it, expect } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { SCENE_IDS } from "../src/vdj/engine/scenes";
import { validateRenderState, MAX_RENDER_STATE_BYTES, QUALITY_LEVEL_IDS } from "../src/vdj/contracts/render";
import {
  FACTORY_PALETTES, MAX_CUSTOM_PALETTES, MIN_PALETTE_TRANSITION_S, PaletteTransition, createCustomPalette, factoryPalette, hexToSrgb, linearToSrgb1,
  paletteUniform, sampleGradient, srgbToHex, srgbToLinear1, validatePalette,
} from "../src/vdj/palette/palette";
import { FACTORY_PRESETS, GALAXY_MAX_PARTICLES, isFactoryPresetId, presetById, resolveParams, variationById } from "../src/vdj/presets/registry";
import { FACTORY_REACTIVITY, MappingEvaluator, ZERO_SOURCES, applyCurve, validateMapping, validateMappings } from "../src/vdj/presets/mappings";
import { PresetRuntime } from "../src/vdj/presets/runtime";
import { FRAGMENTS } from "../src/vdj/presets/shaders";
import {
  MAX_USER_VARIANTS, duplicateVariant, effectiveTiming, factoryLook, randomiseAppearance, renameVariant, deleteVariant, resetAll, resetParameter,
  resetPalette, restoreParentDefaults, saveAsNew, seededRandom, validateFavourites, validateUserVariants,
} from "../src/vdj/presets/library";
import { DEFAULT_VDJ_SETTINGS, MAX_SETTINGS_BYTES, parseVdjSettings, serialiseVdjSettings } from "../src/vdj/settings/settings";
import { SCENARIOS, scenarioFrame } from "../src/vdj/audio/syntheticFrame";


class FakeRenderer implements SceneRenderer {
  draws: any[] = [];
  init() {} resize() {} dispose() {}
  render(d: unknown) { this.draws.push(d); }
  onContextLost() {} onContextRestored() {}
}
async function engineWith(presetId: string, variationId?: string) {
  const clock = { t: 0 };
  const r = new FakeRenderer();
  const e = new VisualEngine({ session: "p1", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1);
  expect(e.usePreset(presetId, variationId)).toBe(true);
  return { e, r, clock };
}
const tickN = (m: Awaited<ReturnType<typeof engineWith>>, scenario: any, seconds: number, fps = 60) => {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) { m.clock.t = (i + 1) * (1000 / fps); m.e.feedAudio(scenarioFrame(scenario, m.clock.t / 1000, i)); m.e.tick(m.clock.t); }
};

describe("palette engine", () => {
  it("ships the twelve required factory palettes, all valid and unique", () => {
    const names = FACTORY_PALETTES.map((p) => p.name);
    for (const n of ["Neon", "Rainbow", "Ocean", "Fire", "Sunset", "Pastel", "Monochrome", "Gold", "Purple & Pink", "Christmas", "Cool Blue", "DonkeyBillabong"]) expect(names).toContain(n);
    expect(new Set(FACTORY_PALETTES.map((p) => p.id)).size).toBe(FACTORY_PALETTES.length);
    for (const p of FACTORY_PALETTES) { expect(validatePalette(p).ok).toBe(true); expect(p.owner).toBe("factory"); }
  });
  it("sRGB <-> linear conversion round-trips and hex parsing is exact", () => {
    for (const v of [0, 0.02, 0.2, 0.5, 0.9, 1]) expect(linearToSrgb1(srgbToLinear1(v))).toBeCloseTo(v, 6);
    expect(srgbToLinear1(0.5)).toBeCloseTo(0.2140, 3);
    expect(srgbToHex(hexToSrgb("#38a4ff"))).toBe("#38a4ff");
  });
  it("gradient sampling is clamped, wraps when asked, and the uniform is a fixed 8-stop linear array", () => {
    const p = factoryPalette("neon")!;
    expect(sampleGradient(p, -5)).toEqual(sampleGradient(p, 0));
    expect(sampleGradient(p, 9)).toEqual(sampleGradient(p, 1));
    expect(sampleGradient(p, 0.25, true)).toEqual(sampleGradient(p, 1.25, true));
    expect(paletteUniform(p).length).toBe(24);
    for (const v of paletteUniform(p)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it("rejects malformed palettes", () => {
    const p = factoryPalette("neon")!;
    expect(validatePalette(null).ok).toBe(false);
    expect(validatePalette({ ...p, stops: [p.stops[0]] }).ok).toBe(false);
    expect(validatePalette({ ...p, stops: Array.from({ length: 9 }, (_, i) => ({ pos: i / 8, color: "#ffffff" })) }).ok).toBe(false);
    expect(validatePalette({ ...p, stops: [{ pos: 0, color: "red" }, { pos: 1, color: "#fff" }] }).ok).toBe(false);
  });
  it("a palette change is always a timed crossfade of at least one second", () => {
    const t = new PaletteTransition(factoryPalette("neon")!);
    t.set(factoryPalette("fire")!, 0.01);
    expect(t.active).toBe(true);
    const start = Array.from(t.sample().stops);
    t.step(0.25); // never a hard cut: after 0.25 s we are partway
    const mid = Array.from(t.sample().stops);
    expect(mid).not.toEqual(Array.from(paletteUniform(factoryPalette("fire")!)));
    expect(mid).not.toEqual(start);
    let elapsed = 0; while (t.active && elapsed < 5) { t.step(0.05); elapsed += 0.05; }
    expect(elapsed).toBeGreaterThanOrEqual(MIN_PALETTE_TRANSITION_S - 0.3);
    expect(Array.from(t.sample().stops)).toEqual(Array.from(paletteUniform(factoryPalette("fire")!)));
  });
  it("custom palettes are bounded and never replace a factory palette", () => {
    const base = factoryPalette("ocean")!;
    const c = createCustomPalette(base, "custom.a", "Mine", 0);
    expect(c.ok && c.palette.owner).toBe("user");
    expect(createCustomPalette(base, "custom.b", "x", MAX_CUSTOM_PALETTES).ok).toBe(false);
    expect(factoryPalette("ocean")!.owner).toBe("factory");
  });
});

describe("factory preset registry", () => {
  it("contains the six legacy presets (4 variations) and the five Classic Visualizers (5 variations)", () => {
    expect(FACTORY_PRESETS.map((p) => p.name)).toEqual(["Spectrum Bars", "Circular Spectrum", "Neon Tunnel", "Particle Galaxy", "Reactive Plasma", "Geometric Pulse", "Magnetic Universe", "Liquid Light", "Harmonic Ribbons", "Infinite Feedback", "Electric Organism", "Cosmic Drift"]);
    for (const p of FACTORY_PRESETS) expect(p.variations.length).toBe(p.category === "Classic Visualizers" ? 5 : 4);
    expect(FACTORY_PRESETS.flatMap((p) => p.variations).length).toBe(54);
  });
  it("engineering scenes are not part of the production library and cannot be selected as presets", () => {
    for (const id of SCENE_IDS) { expect(isFactoryPresetId(id)).toBe(false); expect(presetById(id)).toBeUndefined(); }
  });
  it("every preset/variation is internally consistent", () => {
    const ids = new Set<string>();
    for (const p of FACTORY_PRESETS) {
      expect(p.id.startsWith("factory.")).toBe(true); expect(p.owner).toBe("factory");
      expect(FRAGMENTS[p.program] !== undefined || ["galaxy", "magnetic", "ribbons", "feedback", "organism", "cosmic"].includes(p.program)).toBe(true);
      expect(p.supportedTimingModes).toEqual(["free", "beat", "bar"]); // phrase is not offered: no authoritative phrase data
      expect(p.pack(resolveParams(p), { particleCount: 100, quality: 1 }).length).toBe(p.category === "Classic Visualizers" ? (p.program === "magnetic" ? 20 : p.program === "feedback" ? 28 : p.program === "organism" ? 38 : p.program === "cosmic" ? 48 : p.program === "liquid" || p.program === "ribbons" ? 24 : 17) : 8);
      for (const s of p.params) { expect(s.min).toBeLessThanOrEqual(s.def); expect(s.def).toBeLessThanOrEqual(s.max); }
      for (const v of p.variations) {
        expect(ids.has(v.id)).toBe(false); ids.add(v.id);
        expect(variationById(v.id)?.parent).toBe(p.id);
        expect(factoryPalette(v.paletteId)).toBeDefined();
        expect(FACTORY_REACTIVITY[v.reactivityId]).toBeDefined();
        for (const [k, val] of Object.entries(v.params)) { const spec = p.params.find((x) => x.id === k); expect(spec, `${v.id}.${k}`).toBeDefined(); expect(val).toBeGreaterThanOrEqual(spec!.min); expect(val).toBeLessThanOrEqual(spec!.max); }
      }
    }
  });
  it("never claims a configuration is safe", () => {
    for (const p of FACTORY_PRESETS) for (const s of [p.safety, ...p.variations.map((v) => v.safety)]) expect(["not-assessed", "assessed-implemented-checks", "requires-review", "failed-implemented-checks"]).toContain(s.status);
    expect(JSON.stringify(FACTORY_PRESETS.map((p) => p.limitations))).not.toMatch(/\bis safe\b|guaranteed safe/i);
  });
  it("resolveParams clamps to the schema and ignores junk", () => {
    const p = presetById("factory.spectrum-bars")!;
    const r = resolveParams(p, { barCount: 9999, spacing: -4, nope: 3, height: Number.NaN });
    expect(r.barCount).toBe(64); expect(r.spacing).toBe(0); expect(r.nope).toBeUndefined(); expect(r.height).toBe(p.defaultParams.height);
  });
});

describe("mappings", () => {
  it("curves are bounded and monotone", () => {
    for (const c of ["linear", "easeIn", "easeOut", "smoothstep"] as const) { let prev = -1; for (let i = 0; i <= 10; i++) { const y = applyCurve(c, i / 10); expect(y).toBeGreaterThanOrEqual(prev - 1e-9); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(1); prev = y; } }
  });
  it("validation rejects unknown sources/targets and limits the count", () => {
    const m = FACTORY_REACTIVITY.balanced.mappings[0];
    expect(validateMapping(m)).not.toBeNull();
    expect(validateMapping({ ...m, source: "exec" })).toBeNull();
    expect(validateMapping({ ...m, target: "safety.brightnessLimit" })).toBeNull();
    expect(validateMappings(Array.from({ length: 40 }, () => m)).length).toBeLessThanOrEqual(8);
  });
  it("evaluator is frame-rate independent", () => {
    const maps = [{ ...FACTORY_REACTIVITY.balanced.mappings[0], enabled: true, source: "bass" as const, target: "scale" as const, inMin: 0, inMax: 1, outMin: 0, outMax: 1, amount: 1, attackMs: 100, releaseMs: 100, invert: false, curve: "linear" as const }];
    const run = (fps: number) => { const ev = new MappingEvaluator(); let o = 0; for (let i = 0; i < fps * 0.2; i++) o = ev.evaluate(maps, { ...ZERO_SOURCES, bass: 1 }, 1 / fps, ["scale"]).scale; return o; };
    expect(run(30)).toBeCloseTo(run(120), 2);
  });
});

describe("preset runtime and engine integration", () => {
  it("is deterministic: same inputs give identical draws", async () => {
    const a = await engineWith("factory.circular-spectrum"); const b = await engineWith("factory.circular-spectrum");
    tickN(a, "representative", 2); tickN(b, "representative", 2);
    const ua = a.r.draws.at(-1).program.uniforms, ub = b.r.draws.at(-1).program.uniforms;
    expect(JSON.stringify(Array.from(ua.uSpec as any))).toBe(JSON.stringify(Array.from(ub.uSpec as any)));
    expect(ua.uPhase).toBe(ub.uPhase);
  });
  it("every preset renders through the engine at every quality level without error", async () => {
    for (const p of FACTORY_PRESETS) for (const lv of QUALITY_LEVEL_IDS) {
      const m = await engineWith(p.id); m.e.setLevel(lv); tickN(m, "high-energy", 0.5, 30);
      const d = m.r.draws.at(-1); expect(d.program.id).toBe(p.program === "galaxy" ? "galaxy" : p.program);
      expect(m.e.stats.renderErrors).toBe(0);
      if (p.program === "galaxy") { expect(d.program.count).toBeLessThanOrEqual(GALAXY_MAX_PARTICLES); expect(d.program.count).toBeGreaterThan(0); }
    }
  });
  it("galaxy particle count falls with quality", async () => {
    const counts: number[] = [];
    for (const lv of ["minimal", "low", "standard", "high"] as const) { const m = await engineWith("factory.particle-galaxy"); m.e.setLevel(lv); tickN(m, "representative", 0.2, 30); counts.push(m.r.draws.at(-1).program.count); }
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    expect(counts[0]).toBeLessThan(counts[3]);
  });
  it("silence decays to rest and invents nothing", async () => {
    const m = await engineWith("factory.spectrum-bars");
    tickN(m, "high-energy", 1);
    expect(Math.max(...Array.from(m.r.draws.at(-1).program.uniforms.uSpec as any as number[]))).toBeGreaterThan(0.3);
    tickN(m, "silence", 3);
    const u = m.r.draws.at(-1).program.uniforms;
    expect(Math.max(...Array.from(u.uSpec as any as number[]))).toBeLessThan(0.02);
    expect(u.uAud2[0]).toBeLessThan(0.02);
  });
  it("beat timing falls back to a smooth wave when timing confidence is low, and says so", async () => {
    const m = await engineWith("factory.neon-tunnel"); m.e.setTiming("beat");
    tickN(m, "silence", 0.5);
    const rt = (m.e as any).runtime as PresetRuntime;
    expect(rt.status.timingRequested).toBe("beat"); expect(rt.status.timingFallback).toBe(true);
    tickN(m, "beat-events", 1);
    expect(rt.status.timingFallback).toBe(false);
  });
  it("timing modes unsupported by a preset fall back to free", () => {
    const p = { ...presetById("factory.neon-tunnel")!, supportedTimingModes: ["free"] as const };
    expect(effectiveTiming(p as any, "bar")).toEqual({ mode: "free", fellBack: true });
    expect(effectiveTiming(presetById("factory.neon-tunnel")!, "bar")).toEqual({ mode: "bar", fellBack: false });
  });
  it("motion cap (reduced-motion profile) reduces animation travel", async () => {
    const travel = async (profile: any) => { const m = await engineWith("factory.neon-tunnel"); m.e.setProfile(profile); tickN(m, "representative", 3); return m.r.draws.at(-1).program.uniforms.uPhase as number; };
    const family = await travel("family"); const reduced = await travel("reducedMotion");
    expect(reduced).toBeLessThan(family);
  });
  it("animation phase is frame-rate independent", async () => {
    const run = async (fps: number) => { const m = await engineWith("factory.geometric-pulse"); tickN(m, "low-energy", 2, fps); return m.r.draws.at(-1).program.uniforms.uPhase as number; };
    expect(await run(30)).toBeCloseTo(await run(60), 1);
  });
  it("hostile onsets cannot make the governed beat drive exceed the profile's flash limit", async () => {
    const m = await engineWith("factory.spectrum-bars"); tickN(m, "hostile-onsets", 6, 60);
    const beats = m.r.draws.map((d) => d.program.uniforms.uAud2[0] as number);
    const mean = beats.reduce((a, b) => a + b, 0) / beats.length;
    let crossings = 0; for (let i = 1; i < beats.length; i++) if ((beats[i - 1] - mean) * (beats[i] - mean) < 0 && Math.abs(beats[i] - beats[i - 1]) > 0.05) crossings++;
    expect(crossings / 6 / 2).toBeLessThanOrEqual(4); // < ~3-4 large swings per second even with 8 onsets/s offered
  });
  it("RenderState with a look stays within the transport size bound and validates", async () => {
    for (const p of FACTORY_PRESETS) {
      const m = await engineWith(p.id, p.variations[1].id); tickN(m, "representative", 0.1, 30);
      const st = m.e.buildState(1000); const text = JSON.stringify(st);
      expect(text.length).toBeLessThan(MAX_RENDER_STATE_BYTES);
      expect(validateRenderState(JSON.parse(text)).ok).toBe(true);
      expect(st.look?.variation).toBe(p.variations[1].id);
    }
  });
  it("unknown presets/variations are refused and setScene clears the preset", async () => {
    const m = await engineWith("factory.spectrum-bars");
    expect(m.e.usePreset("factory.nope")).toBe(false);
    expect(m.e.usePreset("factory.spectrum-bars", "factory.neon-tunnel.hexagonal")).toBe(false);
    expect(m.e.usePreset("eng.solid")).toBe(false);
    m.e.setScene("eng.geometry"); m.clock.t = 16; m.e.tick(16);
    expect(m.e.buildState(16).look).toBeUndefined();
  });
  it("blackout still wins over a preset and clears only by explicit operator action", async () => {
    const m = await engineWith("factory.particle-galaxy");
    m.e.doBlackout(2); tickN(m, "high-energy", 0.2, 30);
    const d = m.r.draws.at(-1); expect(d.items).toEqual([]); expect(d.program).toBeUndefined();
    expect(m.e.doRestore(3)).toBe(true); tickN(m, "high-energy", 0.2, 30);
    expect(m.r.draws.at(-1).program).toBeDefined();
  });
  it("applyLook applies a customised look, clamped, with unsupported values defaulted", async () => {
    const m = await engineWith("factory.circular-spectrum");
    expect(m.e.applyLook("factory.spectrum-bars", { params: { barCount: 1e6 }, variant: 99, reactivityId: "gentle", mappings: null, timing: "bar" }, factoryPalette("gold")!)).toBe(true);
    const st = m.e.buildState(10);
    expect(st.params.barCount).toBe(64); expect(st.look?.variant).toBe(0); expect(st.look?.palette.id).toBe("gold");
    expect(m.e.applyLook("nope", { params: {}, variant: 0, reactivityId: "gentle", mappings: null, timing: "free" }, factoryPalette("gold")!)).toBe(false);
  });
});

describe("user variants, reset and randomise", () => {
  const draft = () => ({ ...factoryLook("factory.spectrum-bars", "factory.spectrum-bars.neon")!, name: "Mine", parent: "factory.spectrum-bars", basedOn: "factory.spectrum-bars.neon" });
  it("save / rename / duplicate / delete never touch the factory presets", () => {
    const before = JSON.stringify(FACTORY_PRESETS.map((p) => [p.defaultParams, p.variations.map((v) => v.params)]));
    const s = saveAsNew([], draft() as any);
    expect(s.ok).toBe(true); if (!s.ok) return;
    expect(s.value.added.id).toMatch(/^user\.\d+$/);
    const d = duplicateVariant(s.value.list, s.value.added.id); expect(d.ok && d.value.list.length).toBe(2);
    const r = renameVariant(s.value.list, s.value.added.id, "  <b>New</b>  \n"); expect(r[0].name).not.toMatch(/[<>\n]/);
    expect(deleteVariant(s.value.list, s.value.added.id)).toEqual([]);
    expect(JSON.stringify(FACTORY_PRESETS.map((p) => [p.defaultParams, p.variations.map((v) => v.params)]))).toBe(before);
  });
  it("saved preset count is bounded", () => {
    let list: any[] = [];
    for (let i = 0; i < MAX_USER_VARIANTS; i++) { const s = saveAsNew(list, draft() as any); expect(s.ok).toBe(true); if (s.ok) list = s.value.list; }
    expect(saveAsNew(list, draft() as any).ok).toBe(false);
  });
  it("validation drops unknown parents, bad palettes and out-of-range numbers", () => {
    const good = { id: "user.1", name: "ok", parent: "factory.neon-tunnel", basedOn: null, variant: 2, params: { speed: 999, bogus: 1 }, paletteId: "nope", reactivityId: "nope", mappings: null, timing: "weird" };
    const v = validateUserVariants([good, { ...good, id: "user.2", parent: "factory.missing" }, { ...good, id: "../etc" }, "x", null], []);
    expect(v.length).toBe(1);
    expect(v[0].params.bogus).toBeUndefined(); expect(v[0].timing).toBe("free"); expect(factoryPalette(v[0].paletteId)).toBeDefined();
    expect(v[0].reactivityId).toBe("balanced");
  });
  it("favourites keep only known ids and are bounded", () => {
    expect(validateFavourites(["factory.neon-tunnel", "factory.neon-tunnel", "x", "user.1", 3], [])).toEqual(["factory.neon-tunnel"]);
    expect(validateFavourites(["user.1"], ["user.1"])).toEqual(["user.1"]);
  });
  it("resets restore factory values", () => {
    const look = { ...factoryLook("factory.neon-tunnel", null)!, paletteId: "fire" };
    look.params = { ...look.params, speed: 0.1 };
    expect(resetParameter(look, "factory.neon-tunnel", null, "speed").params.speed).toBe(presetById("factory.neon-tunnel")!.defaultParams.speed);
    expect(resetPalette(look, "factory.neon-tunnel", null).paletteId).toBe(presetById("factory.neon-tunnel")!.defaultPaletteId);
    expect(resetAll("factory.neon-tunnel", null)).toEqual(factoryLook("factory.neon-tunnel", null));
    const s = saveAsNew([], draft() as any); if (!s.ok) throw new Error("x");
    const mod = { ...s.value.added, params: { barCount: 10 }, paletteId: "fire" };
    const back = restoreParentDefaults(mod);
    expect(back.params).toEqual({}); expect(back.paletteId).toBe(variationById("factory.spectrum-bars.neon")!.paletteId);
  });
  it("randomise is seeded, bounded, honours locks, never touches safety and is deterministic", () => {
    const base = factoryLook("factory.reactive-plasma", null)!;
    const a = randomiseAppearance("factory.reactive-plasma", base, 7, { amount: 1 }); const b = randomiseAppearance("factory.reactive-plasma", base, 7, { amount: 1 });
    expect(a).toEqual(b);
    expect(randomiseAppearance("factory.reactive-plasma", base, 8, { amount: 1 })).not.toEqual(a);
    const p = presetById("factory.reactive-plasma")!;
    for (let seed = 1; seed <= 200; seed++) {
      const r = randomiseAppearance("factory.reactive-plasma", base, seed, { amount: 1, locked: ["speed"] });
      for (const spec of p.params) { expect(r.params[spec.id]).toBeGreaterThanOrEqual(spec.min); expect(r.params[spec.id]).toBeLessThanOrEqual(spec.max); }
      expect(r.params.speed).toBe(base.params.speed);
      expect(factoryPalette(r.paletteId)).toBeDefined();
      expect(Object.keys(r).sort()).toEqual(Object.keys(base).sort()); // no extra fields (no safety/limit field exists)
    }
    const low = randomiseAppearance("factory.reactive-plasma", base, 3, { amount: 1, qualityIsLow: true });
    expect(low.params.complexity ?? 0).toBeLessThanOrEqual(p.defaultParams.complexity ?? 99);
    const rnd = seededRandom(5); const xs = Array.from({ length: 1000 }, rnd); expect(Math.min(...xs)).toBeGreaterThanOrEqual(0); expect(Math.max(...xs)).toBeLessThan(1);
  });
});

describe("settings document (V1.4)", () => {
  it("defaults are unchanged for old documents and visuals default to empty", () => {
    const p = parseVdjSettings({ version: 1, profile: "ambient" });
    expect(p.settings.visuals).toEqual(DEFAULT_VDJ_SETTINGS.visuals); expect(p.settings.profile).toBe("ambient");
  });
  it("round-trips selection, custom palettes, saved presets and favourites", () => {
    const pal = createCustomPalette(factoryPalette("ocean")!, "custom.1", "Mine", 0); if (!pal.ok) throw new Error("x");
    const sv = saveAsNew([], { ...factoryLook("factory.spectrum-bars", null)!, name: "A", parent: "factory.spectrum-bars", basedOn: null, paletteId: "custom.1" } as any); if (!sv.ok) throw new Error("x");
    const doc = { version: 1, visuals: { presetId: "factory.spectrum-bars", variationId: "factory.spectrum-bars.neon", paletteId: "custom.1", params: { barCount: 20 }, variant: 2, reactivityId: "gentle", timing: "beat", customPalettes: [pal.palette], userVariants: sv.value.list, favourites: ["factory.spectrum-bars", "user.1"] } };
    const s = parseVdjSettings(serialiseVdjSettings(parseVdjSettings(doc).settings)).settings;
    expect(s.visuals.presetId).toBe("factory.spectrum-bars"); expect(s.visuals.paletteId).toBe("custom.1");
    expect(s.visuals.customPalettes.length).toBe(1); expect(s.visuals.userVariants.length).toBe(1);
    expect(s.visuals.favourites).toEqual(["factory.spectrum-bars", "user.1"]); expect(s.visuals.timing).toBe("beat");
  });
  it("hostile or corrupt visuals fall back to safe defaults", () => {
    const s = parseVdjSettings({ version: 1, visuals: { presetId: "eng.solid", paletteId: "x", params: { speed: 1e9 }, customPalettes: "no", userVariants: [{ id: "user.1" }], favourites: [1, 2], timing: "z", reactivityId: "custom", mappings: [{ source: "exec" }] } }).settings;
    expect(s.visuals.presetId).toBeNull(); expect(s.visuals.paletteId).toBe("neon"); expect(s.visuals.customPalettes).toEqual([]);
    expect(s.visuals.userVariants).toEqual([]); expect(s.visuals.favourites).toEqual([]); expect(s.visuals.timing).toBe("free"); expect(s.visuals.reactivityId).toBe("balanced");
  });
  it("a document at the maximum counts stays within the size limit and never stores output/safety-limit state", () => {
    let list: any[] = []; for (let i = 0; i < MAX_USER_VARIANTS; i++) { const s = saveAsNew(list, { ...factoryLook("factory.reactive-plasma", null)!, name: "N".repeat(40), parent: "factory.reactive-plasma", basedOn: null } as any); if (s.ok) list = s.value.list; }
    const customs = Array.from({ length: MAX_CUSTOM_PALETTES + 4 }, (_, i) => { const r = createCustomPalette(factoryPalette("rainbow")!, `custom.${i}`, "P".repeat(32), 0); return r.ok ? r.palette : null; }).filter(Boolean);
    const parsed = parseVdjSettings({ version: 1, visuals: { customPalettes: customs, userVariants: list } });
    expect(parsed.settings.visuals.customPalettes.length).toBe(MAX_CUSTOM_PALETTES);
    const text = serialiseVdjSettings(parsed.settings);
    expect(text.length).toBeLessThanOrEqual(MAX_SETTINGS_BYTES);
    expect(text).not.toMatch(/blackout|armed|maxBrightness|flash/i);
  });
});

describe("synthetic scenarios", () => {
  it("are deterministic and clearly marked simulated", () => {
    for (const s of SCENARIOS) { const a = scenarioFrame(s, 1.234, 3), b = scenarioFrame(s, 1.234, 3); expect(a).toEqual(b); expect(a.source).toBe("demo"); }
  });
});
