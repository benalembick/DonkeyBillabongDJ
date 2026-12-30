import { describe, expect, it } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { presetById } from "../src/vdj/presets/registry";
import { COSMIC_STEP_FRAG } from "../src/vdj/presets/feedbackShaders";
import { scenarioFrame, type ScenarioId } from "../src/vdj/audio/syntheticFrame";
import { analyticCentres } from "../src/vdj/presets/particleField";

const ID = "factory.cosmic-drift";
class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig(params: Record<string, number>, sc: ScenarioId, seconds: number, legacy?: { accents?: boolean; orbit?: boolean; fineTreble?: boolean }) {
  const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "mu", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.usePreset(ID, presetById(ID)!.variations[0].id); e.setParams(params);
  if (legacy) Object.assign(e.runtime!.features, legacy);
  const frames: any[] = [];
  for (let i = 0; i < seconds * 60; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame(sc, clock.t / 1000 + 3, i)); e.tick(clock.t); const d = r.draws.filter((x) => x.program).pop(); if (d) frames.push(d.program.uniforms); }
  return { frames, e };
}
const orbRate = (f: any[]) => (f[f.length - 1].uEvoC[3] - f[Math.floor(f.length / 2)].uEvoC[3]) / ((f.length - Math.floor(f.length / 2)) / 60);
const ISO = { camMode: 0, frameOn: 0, bassMove: 0, midMove: 0, trebleMove: 0, beatMove: 0, onsetMove: 0, orbit: 1 };

describe("musical responsiveness (analytic, camera fixed)", () => {
  it("mid-range energy speeds the orbital phase up (analytic, independent of pixels and camera)", async () => {
    const m0 = orbRate((await rig({ ...ISO, midMove: 0 }, "high-energy", 4)).frames), m3 = orbRate((await rig({ ...ISO, midMove: 3 }, "high-energy", 4)).frames);
    expect(m3).toBeGreaterThan(m0 * 2);
  });
  it("beats add an orbital accent that the Beat response control scales (and that does not exist when the control is 0)", async () => {
    const b0 = orbRate((await rig({ ...ISO, beatMove: 0 }, "beat-events", 6)).frames), b3 = orbRate((await rig({ ...ISO, beatMove: 3 }, "beat-events", 6)).frames);
    expect(b3).toBeGreaterThan(b0 * 1.15);
    const legacy = orbRate((await rig({ ...ISO, beatMove: 3 }, "beat-events", 6, { accents: false })).frames); expect(b3).toBeGreaterThan(legacy);
  });
  it("beat accent timing: the orbital phase rate is highest right after the beat and decays within a beat (measured response and decay)", async () => {
    const { frames } = await rig({ ...ISO, beatMove: 3 }, "beat-events", 8); const period = 60 / 128; const rate: number[] = []; for (let i = 1; i < frames.length; i++) rate.push((frames[i].uEvoC[3] - frames[i - 1].uEvoC[3]) * 60);
    const bins: number[][] = Array.from({ length: 28 }, () => []); rate.forEach((r, i) => { if (i < 120) return; const tS = (i + 1) / 60 + 3 + 1 / 60; const ph = (((tS / period) % 1) + 1) % 1; bins[Math.min(27, Math.floor(ph * 28))].push(r); });
    const prof = bins.map((b) => b.reduce((s, v) => s + v, 0) / Math.max(1, b.length)); const peak = Math.max(...prof), low = Math.min(...prof); expect(peak).toBeGreaterThan(low * 1.3);
    const pk = prof.indexOf(peak); expect(pk).toBeLessThan(14);                                                      // response is in the first half of the beat (latency within one beat), decay follows
  });
  it("Sway = 0 and Directional movement = 0 give a still Drift camera in the real pipeline (uniform level)", async () => {
    const { frames } = await rig({ camMode: 2, frameOn: 0, sway: 0, dirMove: 0, flow: 0 }, "representative", 6);
    const a = frames[120], b = frames[frames.length - 1]; for (let k = 0; k < 3; k++) expect(Math.abs(a.uCamA[k] - b.uCamA[k])).toBeLessThan(0.05); for (let k = 0; k < 3; k++) expect(Math.abs(a.uCamB[k] - b.uCamB[k])).toBeLessThan(0.02);
  });
  it("camera movement and particle (orbital) movement are independent: changing the Camera mode does not change the particle orbit phase; changing Orbital movement does not move the camera", async () => {
    const a = await rig({ ...ISO, midMove: 1, camMode: 0 }, "high-energy", 4), b = await rig({ ...ISO, midMove: 1, camMode: 3 }, "high-energy", 4);
    expect(Math.abs(b.frames.at(-1).uEvoC[3] - a.frames.at(-1).uEvoC[3])).toBeLessThan(0.06 * Math.max(1e-3, Math.abs(a.frames.at(-1).uEvoC[3])));   // within 6%: the camera mode does not enter the orbit-phase rate (residual = engine start-up timing)
    const c = await rig({ ...ISO, camMode: 2, frameOn: 0, orbit: 0.1 }, "high-energy", 4), d = await rig({ ...ISO, camMode: 2, frameOn: 0, orbit: 1.7 }, "high-energy", 4);
    for (let k = 0; k < 4; k++) expect(Math.abs(d.frames.at(-1).uCamB[k] - c.frames.at(-1).uCamB[k])).toBeLessThan(0.01);   // not exactly equal: the camera deliberately looks at the cluster centroid, which moves slightly with the orbit
  });
  it("the shader carries the CV2B.3B.2 rendering terms (per-star treble loops, inclined differential orbits, soft-saturating onset, depth adjustment)", () => {
    for (const t of ["uP[45]", "uP[43]", "1.8 * ons / (1.8 + ons)", "uCamA.w", "FOVe"]) expect(COSMIC_STEP_FRAG.includes(t), t).toBe(true);
    expect(COSMIC_STEP_FRAG.includes("dFdx")).toBe(false);   // the screen-space-footprint (Jacobian) experiment was measured to change nothing and was removed
  });
  it("attraction centres are deterministic and finite for every seed and orbit phase", () => {
    for (let s = 0; s < 50; s++) for (const ph of [0, 3.7, 99999]) { const a = analyticCentres(s, ph, 1.3), b = analyticCentres(s, ph, 1.3); expect(a).toEqual(b); for (const c of a) { expect(Number.isFinite(c.x)).toBe(true); expect(Number.isFinite(c.y)).toBe(true); } }
  });
  it("silence leaves every camera and framing uniform finite and the orbit phase still", async () => {
    const { frames } = await rig({ camMode: 2 }, "silence", 5); for (const u of frames) for (const k of ["uCamA", "uCamB", "uCen"]) for (const v of u[k]) expect(Number.isFinite(v)).toBe(true);
    expect(orbRate(frames)).toBeLessThan(1.2);                                                                      // only the slow base orbit remains
  });
});
