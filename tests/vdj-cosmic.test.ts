import { describe, expect, it } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { FACTORY_PRESETS, presetById, resolveParams, COSMIC_PACK_LENGTH } from "../src/vdj/presets/registry";
import { MAX_PARAMS } from "../src/vdj/contracts/render";
import { COSMIC_STEP_FRAG, ORG_STEP_FRAG } from "../src/vdj/presets/feedbackShaders";
import { variationFingerprint } from "../src/vdj/presets/fingerprint";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";

const ID = "factory.cosmic-drift";
const cos = presetById(ID)!;
class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig() {
  const r = new R(); const clock = { t: 0 };
  const e = new VisualEngine({ session: "cos", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance");
  const run = (n: number, sc: "representative" | "high-energy" | "hostile-onsets" | "silence" = "representative", fps = 60) => { for (let i = 0; i < n; i++) { clock.t += 1000 / fps; e.feedAudio(scenarioFrame(sc, clock.t / 1000, i)); e.tick(clock.t); } };
  const last = () => r.draws.filter((x) => x.program).pop()?.program;
  return { e, r, run, last };
}

describe("Cosmic Drift (CV2B.3A)", () => {
  it("is a Classic Visualizer with five structurally different variations", () => {
    expect(cos.category).toBe("Classic Visualizers");
    expect(cos.variations.map((v) => v.name)).toEqual(["Nebula", "Deep Space", "Cosmic Dust", "Stellar Nursery", "Interstellar Drift"]);
    const structural = ["pDens", "complexity", "symmetry", "nebDensity", "distribution", "attract", "repulse", "flow", "cloudDepth", "scale"];
    const sigs = new Set(cos.variations.map((v) => structural.map((k) => (v.params as any)[k] ?? cos.defaultParams[k]).join(",")));
    expect(sigs.size).toBe(5);
    expect(new Set(cos.variations.map((v) => v.paletteId)).size).toBe(5);
  });
  const CPU_ONLY = ["trailOn", "trailLen", "trailThick", "trailTaper", "trailInt", "trailDepth", "trailCam", "trailMusic", "warpOn", "warpAmt", "warpMusic", "warpBeat", "warpAcc", "warpDec", "warpDur", "warpCool", "formation", "formMorph", "formAuto", "formAmt", "formSecs", "formBeats", "formLock", "formNext", "formCopies", "waveOn", "waveType", "waveSrc", "waveAmt", "waveSpeed", "waveAtk", "waveDec", "waveDur", "waveCool", "waveMusic", "colMode", "colSpeed", "colAmt", "colMusic", "colLock", "colSeed"];   // WP6: read on the CPU (formations, shockwave, hue offset) and handed to the shader through uCen, not through the packed uP array
  it("fits the parameter budget, packs a fixed-length uniform array and exposes only implemented controls", () => {
    expect(cos.params.length + 7).toBeLessThanOrEqual(MAX_PARAMS);
    expect(cos.pack(resolveParams(cos), { particleCount: 0, quality: 1 }).length).toBe(COSMIC_PACK_LENGTH);
    const groups = new Set(cos.params.map((p) => p.group).filter(Boolean));
    for (const g of ["Musical response", "Particles and formations", "Nebula and atmosphere", "Movement", "Appearance", "Evolution"]) expect(groups.has(g), g).toBe(true);
    // every control reaches the shader (camera settings reach the CPU camera service instead, see tests/vdj-camera.test.ts): each id other than the housekeeping counter appears in the pack mapping
    const packed = cos.pack(Object.fromEntries(cos.params.map((p, i) => [p.id, 1000 + i])) as any, { particleCount: 0, quality: 1 });
    for (const p of cos.params) if (p.group !== "Camera" && p.id !== "evoRun" && p.id !== "evoSeed" && p.id !== "evoOn" && p.id !== "evoSpeed" && p.id !== "evoMusic" && p.id !== "resp" && p.id !== "evoAmt" && !CPU_ONLY.includes(p.id)) expect(packed.includes(1000 + cos.params.indexOf(p)), p.id).toBe(true);
  });
  it("uses its own shader and a distinct fingerprint", () => {
    expect(COSMIC_STEP_FRAG).not.toBe(ORG_STEP_FRAG);
    expect(variationFingerprint(cos.variations[0].id)).toBeTruthy();
    expect(variationFingerprint(cos.variations[0].id)).not.toBe(variationFingerprint(presetById("factory.electric-organism")!.variations[0].id));
  });
  it("draws a feedback program selecting the cosmic source, finite and bounded, under hostile audio and the most aggressive settings", async () => {
    for (const v of cos.variations) {
      const m = await rig(); m.e.setExtendedRange(true);
      expect(m.e.usePreset(ID, v.id)).toBe(true);
      m.e.setParams({ resp: 3, bassMove: 3, midMove: 3, trebleMove: 3, beatMove: 3, onsetMove: 3, turb: 3, moveAmt: 3, flow: 2, expand: 3, dirMove: 2, sway: 2, attract: 2, repulse: 2, orbit: 2, pDens: 1.5, lumResp: 1, evoOn: 1, evoAmt: 1.5, evoSpeed: 3, gBeat: 4, gReactivity: 4, gMove: 4, gSpeed: 3 });
      m.run(120, "hostile-onsets");
      const d = m.last();
      expect(d.kind).toBe("feedback"); expect(d.id).toBe("cosmic"); expect(d.uniforms.uSrc).toBe(2);
      expect(d.uniforms.uP.length).toBe(COSMIC_PACK_LENGTH);
      for (const k of ["uP", "uAud", "uAud2", "uMod", "uFb", "uEvoA", "uEvoB", "uEvoC"]) for (const x of d.uniforms[k]) expect(Number.isFinite(x), `${v.id}.${k}`).toBe(true);
      expect(d.uniforms.uBright).toBeLessThanOrEqual(0.9 + 1e-9);
    }
  });
  it("travel advances continuously with the Movement speed control and musical energy, never backwards, and frame-rate independently", async () => {
    const dist = async (flow: number, sc: "high-energy" | "silence", fps = 60) => { const m = await rig(); m.e.usePreset(ID, cos.variations[0].id); m.e.setParams({ flow }); m.run(fps, sc, fps); const a = m.last().uniforms.uAud2[1]; m.run(fps * 2, sc, fps); const b = m.last().uniforms.uAud2[1]; return b - a; };
    const fast = await dist(1.5, "high-energy"), slow = await dist(0.3, "high-energy"), still = await dist(0, "high-energy"), quiet = await dist(1.5, "silence");
    expect(still).toBe(0); expect(slow).toBeGreaterThan(0); expect(fast).toBeGreaterThan(slow * 3); expect(quiet).toBeGreaterThan(0); expect(fast).toBeGreaterThan(quiet);
    const d30 = await dist(1, "high-energy", 30), d60 = await dist(1, "high-energy", 60);
    expect(Math.abs(d30 - d60) / d60).toBeLessThan(0.15);
  });
  it("orbital phase speeds up with mid-range energy; changing a control changes the speed, never the position", async () => {
    const m = await rig(); m.e.usePreset(ID, cos.variations[3].id); m.run(60, "high-energy");
    const p0 = m.last().uniforms.uEvoC[3]; m.e.setParams({ orbit: 2, midMove: 3 }); m.run(1, "high-energy"); const p1 = m.last().uniforms.uEvoC[3];
    expect(p1).toBeGreaterThanOrEqual(p0); expect(p1 - p0).toBeLessThan(0.2);
    m.run(120, "high-energy"); expect(m.last().uniforms.uEvoC[3]).toBeGreaterThan(p1);
  });
  it("a new seed changes the formation seed uniform meaningfully and restarting keeps it", async () => {
    const m = await rig(); m.e.usePreset(ID, cos.variations[0].id); m.run(10);
    const s0 = m.last().uniforms.uEvoC[2]; m.e.setParams({ evoSeed: 321 }); m.run(5); const s1 = m.last().uniforms.uEvoC[2];
    expect(s1).toBe(321); expect(s1).not.toBe(s0);
    m.e.setParams({ evoRun: 1 }); m.run(5); expect(m.last().uniforms.uEvoC[2]).toBe((321 + 37) % 1000);
  });
  it("quality reduces layer/nebula work through the quality factor and never below the floor", async () => {
    const m = await rig(); m.e.usePreset(ID, cos.variations[0].id);
    m.e.setLevel("high"); m.run(5); const hi = m.last().uniforms.uMod[3];
    m.e.setLevel("minimal"); m.run(5); const lo = m.last().uniforms.uMod[3];
    expect(hi).toBeGreaterThan(lo); expect(lo).toBeGreaterThanOrEqual(0.4);
  });
  it("has no per-particle buffers: nothing to allocate or leak", () => {
    expect(cos.resources.particlesMax).toBe(0);
    expect(FACTORY_PRESETS.filter((p) => p.category === "Classic Visualizers").length).toBe(6);
  });
});
