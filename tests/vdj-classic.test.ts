import { describe, expect, it } from "vitest";
import { FACTORY_PRESETS, MAGNETIC_MAX_PARTICLES, RIBBON_MAX, effectiveMax, LEGACY_DYNAMIC_PARAM_IDS, CLASSIC_DYNAMIC_PARAM_IDS, presetById } from "../src/vdj/presets/registry";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";
import { validateConfig, variationAvailability } from "../src/vdj/safety/configGuard";
import { MAGNETIC_FRAG, MAGNETIC_VERT, RIBBON_FRAG, RIBBON_VERT, LIQUID_FRAG } from "../src/vdj/presets/classicShaders";
import { FACTORY_PALETTES } from "../src/vdj/palette/palette";

const classic = FACTORY_PRESETS.filter((p) => p.category === "Classic Visualizers" && p.program !== "feedback" && p.program !== "organism" && p.program !== "cosmic"); // CV1 presets; Infinite Feedback is covered in vdj-feedback.test.ts

describe("Classic Visualizers (CV1)", () => {
  it("are three original presets with five distinct variations and a palette from the shared set", () => {
    expect(classic.map((p) => p.name)).toEqual(["Magnetic Universe", "Liquid Light", "Harmonic Ribbons"]);
    for (const p of classic) {
      expect(p.variations).toHaveLength(5);
      expect(new Set(p.variations.map((v) => v.variant)).size).toBe(5);
      for (const v of p.variations) expect(FACTORY_PALETTES.some((x) => x.id === v.paletteId)).toBe(true);
    }
  });
  it("have independent musical-response controls that share the guard envelope and never reuse legacy envelope ids", () => {
    for (const p of classic) {
      for (const id of ["resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "lumResp"]) expect(p.params.some((s) => s.id === id), id).toBe(true);
      expect(p.params.find((s) => s.id === "bassMove")!.max).toBeGreaterThan(1.5);
      expect(p.params.find((s) => s.id === "lumResp")!.max).toBe(1); // brightness response stays bounded
      for (const s of p.params) expect(LEGACY_DYNAMIC_PARAM_IDS.has(s.id), `${p.id}.${s.id}`).toBe(false);
      for (const id of ["resp", "bassMove", "flow"]) expect(CLASSIC_DYNAMIC_PARAM_IDS.has(id)).toBe(true); // motion/response quantities are inside the combined envelope
    }
  });
  it("no variation asks for more than the combined envelope allows (nothing relies on being silently clamped)", () => {
    for (const p of classic) for (const v of p.variations) for (const [k, val] of Object.entries(v.params)) {
      const spec = p.params.find((x) => x.id === k)!;
      expect(val, `${v.id}.${k}`).toBeLessThanOrEqual(effectiveMax(spec, p.id) + 1e-9);
      expect(val, `${v.id}.${k}`).toBeLessThanOrEqual(spec.max); expect(val).toBeGreaterThanOrEqual(spec.min);
    }
  });
  it("shader sources carry no audio-to-brightness path other than the governed beat", () => {
    for (const src of [MAGNETIC_VERT + MAGNETIC_FRAG, RIBBON_VERT + RIBBON_FRAG, LIQUID_FRAG]) {
      expect(src).not.toMatch(/uSpec\[[^\]]*\]\s*\*\s*uBright/);
      expect(src).toContain("uAud2.x"); // governed beat is the luminance channel
      expect(src).not.toMatch(/uBright\s*\*[^;]*uAud\./); // smoothed band values do not scale brightness
    }
  });
  it("runtime produces bounded, finite draw programs for every variation at every quality and under hostile audio", async () => {
    class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
    for (const p of classic) for (const v of p.variations) for (const level of ["minimal", "high"] as const) {
      const r = new R(); const clock = { t: 0 };
      const e = new VisualEngine({ session: "cv", renderer: r, nowMs: () => clock.t });
      await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.setLevel(level);
      expect(e.usePreset(p.id, v.id)).toBe(true);
      e.setParams({ resp: 4, bassMove: 6, midMove: 6, trebleMove: 6, beatMove: 6, onsetMove: 6, lumResp: 1 });
      for (let i = 0; i < 180; i++) { clock.t = (i + 1) * 16.67; e.feedAudio(scenarioFrame("hostile-onsets", clock.t / 1000, i)); e.tick(clock.t); }
      const d = r.draws.filter((x) => x.program).pop()?.program;
      expect(d, `${v.id} draws a program`).toBeDefined();
      expect(d.uniforms.uP.length).toBeLessThanOrEqual(24);
      for (const val of d.uniforms.uP) expect(Number.isFinite(val)).toBe(true);
      if (p.program !== "liquid") { expect(d.count).toBeGreaterThan(0); expect(d.count).toBeLessThanOrEqual(p.program === "magnetic" ? MAGNETIC_MAX_PARTICLES : RIBBON_MAX); }
    }
  });
  it("are selectable even when unassessed or awaiting review; only a recorded failure restricts", () => {
    for (const p of classic) for (const v of p.variations) {
      const a = variationAvailability(v.id, "family", { table: {} });
      expect(a.state).toBe("caution");
      const ok = validateConfig({ presetId: p.id, variant: v.variant, params: {}, profile: "family" }, { table: {} });
      expect(ok.ok).toBe(true);
    }
    expect(presetById("factory.magnetic-universe")).toBeDefined();
  });
});

describe("Classic visualiser refinement (CV2B.4)", () => {
  const maxIndex = (src: string) => Math.max(...[...src.matchAll(/(?<!float )uP\[(\d+)\](?!;)/g)].map((m) => Number(m[1])));
  it("shader parameter slots stay inside the 24-slot array and the packed array fills exactly the slots the shader reads (no overlap, no overflow)", () => {
    for (const [id, src] of [["factory.liquid-light", LIQUID_FRAG], ["factory.harmonic-ribbons", RIBBON_VERT + RIBBON_FRAG]] as const) {
      const p = presetById(id)!; const packed = p.pack(Object.fromEntries(p.params.map((q) => [q.id, q.def])) as never, { particleCount: 1, quality: 1 });
      expect(packed.length).toBe(24); expect(maxIndex(src)).toBeLessThanOrEqual(23);
      for (let i = 17; i < (id === "factory.liquid-light" ? 23 : 24); i++) expect(src, `${id} reads slot ${i}`).toContain(`uP[${i}]`);
    }
  });
  it("new ids never collide with the safety-envelope lists, and the frame-feedback controls are CPU-side only", () => {
    for (const p of classic) for (const s of p.params) if (/^(fb|visc|flowDir|dirDrift|ripples|waves|colSep|indep|deform|shade|depthMix|pulse)/.test(s.id)) {
      expect(LEGACY_DYNAMIC_PARAM_IDS.has(s.id), s.id).toBe(false); expect(CLASSIC_DYNAMIC_PARAM_IDS.has(s.id), s.id).toBe(false);
    }
    for (const p of classic) { const packed = p.pack(Object.fromEntries(p.params.map((q) => [q.id, q.id === "fbPersist" ? 0.123456 : q.def])) as never, { particleCount: 1, quality: 1 }); expect(packed.includes(0.123456)).toBe(false); }
  });
  it("source feedback switches on only when enabled, is bounded and finite under hostile settings, and never carries extra history when off", async () => {
    class R { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
    for (const id of ["factory.liquid-light", "factory.harmonic-ribbons", "factory.magnetic-universe"]) for (const on of [0, 1]) {
      const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "cv", renderer: r as never, nowMs: () => clock.t }); await e.init(); e.start(); e.doRestore(1);
      expect(e.usePreset(id)).toBe(true); e.setParams({ fbOn: on, fbInt: 9, fbPersist: 9, fbDecay: -3, fbDist: 99, fbRot: 99, fbZoom: -99 });
      for (let i = 0; i < 90; i++) { clock.t = (i + 1) * 16.67; e.feedAudio(scenarioFrame("hostile-onsets", clock.t / 1000, i)); e.tick(clock.t); }
      const u = r.draws.filter((x) => x.program).pop().program.uniforms;
      if (!on) { expect(u.uSrc).toBeUndefined(); continue; }
      expect(u.uSrc).toBe(3);
      for (const k of ["uFbA", "uFbB", "uFbC", "uFb"]) for (const v of u[k]) expect(Number.isFinite(v), k).toBe(true);
      expect(u.uFbA[0]).toBeLessThanOrEqual(1); expect(u.uFbA[1]).toBeLessThan(1); expect(u.uFbA[1]).toBeGreaterThan(0.5); expect(u.uFbA[2]).toBeGreaterThanOrEqual(0); expect(u.uFbA[3]).toBeLessThanOrEqual(2);
      expect(Math.abs(u.uFbB[0])).toBeLessThanOrEqual(0.7 + 1e-9); expect(Math.abs(u.uFbB[1])).toBeLessThanOrEqual(0.25 + 1e-9);
    }
  });
  it("Magnetic Universe keeps its earlier look by default (feedback off); Liquid Light and Harmonic Ribbons default to feedback on", () => {
    expect(presetById("factory.magnetic-universe")!.params.find((q) => q.id === "fbOn")!.def).toBe(0);
    expect(presetById("factory.liquid-light")!.params.find((q) => q.id === "fbOn")!.def).toBe(1);
    expect(presetById("factory.harmonic-ribbons")!.params.find((q) => q.id === "fbOn")!.def).toBe(1);
  });
  it("the five variations of each new visual differ in more than one structural parameter and the recommended demonstrations use real parameters in range", async () => {
    const { CLASSIC_DEMOS } = await import("../src/vdj/presets/creative");
    for (const id of ["factory.liquid-light", "factory.harmonic-ribbons"]) { const p = presetById(id)!; const sigs = new Set(p.variations.map((v) => JSON.stringify(v.params))); expect(sigs.size).toBe(5); for (const v of p.variations) expect(Object.keys(v.params).length === 0 || Object.keys(v.params).length >= 4).toBe(true); }
    expect(CLASSIC_DEMOS).toHaveLength(2);
    for (const d of CLASSIC_DEMOS) { const p = presetById(d.presetId)!; for (const [k, v] of Object.entries(d.params)) { const sp = p.params.find((q) => q.id === k); expect(sp, `${d.id}.${k}`).toBeDefined(); expect(v).toBeGreaterThanOrEqual(sp!.min); expect(v).toBeLessThanOrEqual(effectiveMax(sp!, p.id)); } }
  });
});
