import { describe, expect, it } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { FACTORY_PRESETS, presetById, resolveParams, effectiveMax, ORGANISM_PACK_LENGTH } from "../src/vdj/presets/registry";
import { MAX_PARAMS } from "../src/vdj/contracts/render";
import { ORG_STEP_FRAG, FB_STEP_FRAG } from "../src/vdj/presets/feedbackShaders";
import { variationFingerprint } from "../src/vdj/presets/fingerprint";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";

const ID = "factory.electric-organism";
const org = presetById(ID)!;
class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig() {
  const r = new R(); const clock = { t: 0 };
  const e = new VisualEngine({ session: "org", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance");
  const run = (n: number, sc: "representative" | "high-energy" | "hostile-onsets" | "silence" = "representative") => { for (let i = 0; i < n; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame(sc, clock.t / 1000, i)); e.tick(clock.t); } };
  const last = () => r.draws.filter((x) => x.program).pop()?.program;
  return { e, r, run, last };
}

describe("Electric Organism (CV2B.2)", () => {
  it("is a Classic Visualizer with five distinct, genuinely different variations", () => {
    expect(org.category).toBe("Classic Visualizers");
    expect(org.variations.map((v) => v.name)).toEqual(["Electric Life", "Neural Network", "Living Plasma", "Deep Sea Organism", "Cosmic Roots"]);
    expect(new Set(org.variations.map((v) => JSON.stringify(v.params))).size).toBe(5);
    // not palette changes alone: the structural parameters differ between variations
    const structural = ["symmetry", "complexity", "branchLen", "brAngle", "tendril", "curvature", "twistAmt"];
    const sigs = new Set(org.variations.map((v) => structural.map((k) => (v.params as any)[k] ?? org.defaultParams[k]).join(",")));
    expect(sigs.size).toBe(5);
    expect(new Set(org.variations.map((v) => v.paletteId)).size).toBeGreaterThanOrEqual(4);
  });
  it("fits the parameter budget and packs a fixed-length uniform array", () => {
    expect(org.params.length + 7).toBeLessThanOrEqual(MAX_PARAMS);
    expect(org.pack(resolveParams(org), { particleCount: 0, quality: 1 }).length).toBe(ORGANISM_PACK_LENGTH);
    expect(FACTORY_PRESETS.filter((p) => p.category === "Classic Visualizers").length).toBe(6);
  });
  it("exposes the requested creative controls in understandable groups", () => {
    const ids = org.params.map((p) => p.id);
    for (const id of ["symmetry", "complexity", "branchLen", "tendril", "grow", "growSpeed", "curvature", "twistAmt", "persist", "bloom", "colourEvo", "resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "lumResp", "breathe", "turb", "evoOn"]) expect(ids, id).toContain(id);
    const groups = new Set(org.params.map((p) => p.group).filter(Boolean));
    for (const g of ["Musical response", "Branching", "Growth and shape", "Movement and distortion", "Feedback and trails", "Appearance", "Evolution"]) expect(groups.has(g), g).toBe(true);
  });
  it("movement ranges are not reduction-only: the default envelope sits above the default, and the extended range opens the schema maximum", () => {
    for (const id of ["bassMove", "midMove", "trebleMove", "curvature", "twistAmt", "distort"]) {
      const s = org.params.find((x) => x.id === id)!;
      expect(effectiveMax(s, ID, "performance")).toBeGreaterThan(s.def);
      expect(effectiveMax(s, ID, "performance", 1, true)).toBe(s.max);
    }
  });
  it("uses its own source shader inside the shared feedback step (same protection tail) and keeps brightness out of the audio terms", () => {
    expect(ORG_STEP_FRAG).toContain("orgTree");
    expect(FB_STEP_FRAG).not.toContain("orgTree(sO");
    for (const f of [ORG_STEP_FRAG, FB_STEP_FRAG]) { expect(f).toContain("clamp(col, same - stp, same + stp)"); expect(f).not.toMatch(/uBright\s*\*[^;]*uAud\./); }
    expect(ORG_STEP_FRAG).toContain("prev * keep * (1.0 - a) + cSum * a");
  });
  it("fingerprints change with the shader and are distinct from Infinite Feedback", () => {
    const a = variationFingerprint(org.variations[0].id), b = variationFingerprint(presetById("factory.infinite-feedback")!.variations[0].id);
    expect(a).toBeTruthy(); expect(a).not.toBe(b);
  });
  it("draws a feedback program that selects the organism source, with finite bounded uniforms, under hostile audio and the most aggressive settings", async () => {
    for (const v of org.variations) {
      const m = await rig(); m.e.setExtendedRange(true);
      expect(m.e.usePreset(ID, v.id)).toBe(true);
      m.e.setParams({ resp: 3, bassMove: 3, midMove: 3, trebleMove: 3, beatMove: 3, onsetMove: 3, distort: 3, turb: 3, moveAmt: 3, curvature: 2, twistAmt: 2, lumResp: 1, evoOn: 1, evoAmt: 1.5, evoSpeed: 3, gBeat: 4, gReactivity: 4, gMove: 4, gSpeed: 3 });
      m.run(120, "hostile-onsets");
      const d = m.last();
      expect(d.kind).toBe("feedback"); expect(d.id).toBe("organism"); expect(d.uniforms.uSrc).toBe(1);
      expect(d.uniforms.uP.length).toBe(ORGANISM_PACK_LENGTH);
      for (const k of ["uP", "uAud", "uAud2", "uMod", "uFb", "uEvoA", "uEvoB", "uEvoC"]) for (const x of d.uniforms[k]) expect(Number.isFinite(x), `${v.id}.${k}`).toBe(true);
      expect(d.uniforms.uBright).toBeLessThanOrEqual(0.9 + 1e-9);
    }
  });
  it("mid-range energy speeds up the writhing phase (continuous, never backwards); silence leaves a slow baseline", async () => {
    const phase = async (mid: number, sc: "high-energy" | "silence") => { const m = await rig(); m.e.usePreset(ID, org.variations[0].id); m.e.setParams({ midMove: mid }); m.run(10, sc); const p0 = m.last().uniforms.uAud2[1]; m.run(60, sc); const p1 = m.last().uniforms.uAud2[1]; return { p0, p1 }; };
    const hi = await phase(3, "high-energy"), lo = await phase(0, "high-energy"), sil = await phase(3, "silence");
    expect(hi.p1).toBeGreaterThan(hi.p0); expect(lo.p1).toBeGreaterThan(lo.p0); expect(sil.p1).toBeGreaterThan(sil.p0);
    expect(hi.p1 - hi.p0).toBeGreaterThan((lo.p1 - lo.p0) * 1.5);
  });
});
