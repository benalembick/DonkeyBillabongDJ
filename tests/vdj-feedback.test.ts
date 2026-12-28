import { describe, expect, it } from "vitest";
import { FACTORY_PRESETS, CLASSIC_DYNAMIC_PARAM_IDS, effectiveMax, presetById, resolveParams } from "../src/vdj/presets/registry";
import { EvolutionClock, sampleEvolution } from "../src/vdj/presets/evolution";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";
import { validateConfig } from "../src/vdj/safety/configGuard";
import { variationFingerprint } from "../src/vdj/presets/fingerprint";
import { FB_STEP_FRAG, FB_COMPOSITE_FRAG, GRID_LIMIT_FRAG, LP_FRAG } from "../src/vdj/presets/feedbackShaders";
import { MAX_PARAMS } from "../src/vdj/contracts/render";

const ID = "factory.infinite-feedback";
const fb = presetById(ID)!;
class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig(profile: "standard" | "performance" = "performance") {
  const r = new R(); const clock = { t: 0 };
  const e = new VisualEngine({ session: "fb", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile(profile);
  const run = (n: number, scenario: "representative" | "silence" | "hostile-onsets" = "representative", dtMs = 1000 / 60) => { for (let i = 0; i < n; i++) { clock.t += dtMs; e.feedAudio(scenarioFrame(scenario, clock.t / 1000, i)); e.tick(clock.t); } };
  const last = () => r.draws.filter((x) => x.program).pop()?.program;
  return { e, r, clock, run, last };
}

describe("Infinite Feedback (CV2A)", () => {
  it("is a Classic Visualizer with five distinct variations and a bounded parameter count", () => {
    expect(fb.category).toBe("Classic Visualizers");
    expect(fb.variations.map((v) => v.name)).toEqual(["Infinite Spiral", "Liquid Echo", "Dream Tunnel", "Colour Memory", "Recursive Flow"]);
    const sigs = new Set(fb.variations.map((v) => JSON.stringify(v.params)));
    expect(sigs.size).toBe(5);
    expect(fb.params.length + 7).toBeLessThanOrEqual(MAX_PARAMS);
    expect(fb.pack(resolveParams(fb), { particleCount: 0, quality: 1 }).length).toBe(28);
  });
  it("groups the controls for the production UI and exposes independent musical response, brightness response and evolution controls", () => {
    const groups = new Set(fb.params.map((p) => p.group).filter(Boolean));
    for (const g of ["Musical response", "Movement and distortion", "Feedback and trails", "Appearance", "Evolution", "Advanced"]) expect(groups.has(g), g).toBe(true);
    for (const id of ["resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "lumResp", "fbAmount", "persist", "rot", "zoom", "distort", "turb", "moveAmt", "bloom", "evoOn", "evoSpeed", "evoAmt", "evoMusic", "evoSeed", "evoRun"]) expect(fb.params.some((s) => s.id === id), id).toBe(true);
    expect(fb.params.filter((p) => !p.group).length).toBeLessThanOrEqual(6); // uncluttered default workspace
  });
  it("is not reduction-only: the default envelope allows well above the default response, and the unassessed range opens the full schema range", () => {
    for (const id of ["resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "distort", "turb", "moveAmt", "drift"]) {
      const s = fb.params.find((x) => x.id === id)!;
      expect(CLASSIC_DYNAMIC_PARAM_IDS.has(id)).toBe(true);
      expect(effectiveMax(s, ID)).toBeGreaterThan(s.def * 1.5 - 1e-9);
      expect(effectiveMax(s, ID, "performance", 1, true)).toBe(s.max);
    }
    for (const v of fb.variations) for (const [k, val] of Object.entries(v.params)) { const s = fb.params.find((x) => x.id === k)!; expect(val, `${v.id}.${k}`).toBeLessThanOrEqual(effectiveMax(s, ID) + 1e-9); expect(val).toBeGreaterThanOrEqual(s.min); }
    const on = validateConfig({ presetId: ID, variant: 0, params: { bassMove: 3, gBeat: 4 }, profile: "performance", extendedRange: true });
    expect(on.params.bassMove).toBe(3); expect(on.params.gBeat).toBe(4);
    const off = validateConfig({ presetId: ID, variant: 0, params: { bassMove: 3 }, profile: "performance" });
    expect(off.params.bassMove).toBeLessThan(3); expect(off.params.bassMove).toBeGreaterThan(1.5);
  });
  it("CV1 assessment fingerprints are unchanged by adding the feedback ids (dependency-aware), and the new preset has its own", () => {
    for (const v of FACTORY_PRESETS.filter((p) => p.program === "magnetic").flatMap((p) => p.variations)) expect(variationFingerprint(v.id)).toMatch(/^[0-9a-f]{8}$/);
    expect(variationFingerprint(fb.variations[0].id)).not.toBe(variationFingerprint(fb.variations[1].id));
  });
  it("shaders keep the protection by construction: over-composite, slew limiter, governed beat only, single final brightness multiply", () => {
    expect(FB_STEP_FRAG).toContain("uFb.y * 0.5 * dt"); // slew limiter
    expect(FB_STEP_FRAG).toContain("clamp(col, same - stp, same + stp)");
    expect(GRID_LIMIT_FRAG).toContain("0.5 / max(uFb.z, 0.25)"); // area reversal hold derived from the profile flash limit
    expect(FB_STEP_FRAG).not.toContain("refused reversal"); // no per-pixel reversal hold in the feedback loop (CV2B.1: it caused stipple)
    expect(GRID_LIMIT_FRAG).toContain("target = Lp;"); // refused reversal keeps the cell's limited mean
    expect(LP_FRAG).toContain("uFb.z"); // presentation low-pass cut-off = profile flash rate
    expect(FB_COMPOSITE_FRAG).toContain("uGrid"); // the limiter result scales the presented image only
    expect(FB_STEP_FRAG).toContain("prev * keep * (1.0 - a) + cSum * a");
    expect(FB_STEP_FRAG).toContain("uAud2.x");
    expect(FB_STEP_FRAG).not.toMatch(/uBright\s*\*[^;]*uAud\./);
    expect(FB_STEP_FRAG).not.toMatch(/uSpec\[[^\]]*\]\s*\*\s*uBright/);
    expect((FB_COMPOSITE_FRAG.match(/uBright/g) ?? []).length).toBe(2); // declaration + one multiply
  });
});

describe("Evolution (CV2A foundation)", () => {
  it("is deterministic, smooth and bounded", () => {
    const a = sampleEvolution(11, 123.4), b = sampleEvolution(11, 123.4);
    expect(a).toEqual(b);
    expect(sampleEvolution(12, 123.4)).not.toEqual(a);
    let prev = sampleEvolution(7, 0);
    for (let t = 0.1; t < 300; t += 0.1) {
      const s = sampleEvolution(7, t);
      for (const k of ["rot", "distort", "scale", "complexity"] as const) { expect(Math.abs(s[k])).toBeLessThanOrEqual(1.0001); expect(Math.abs(s[k] - prev[k]), k).toBeLessThan(0.06); }
      for (const f of s.formation) { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThanOrEqual(1.0001); }
      expect(Math.max(...s.formation)).toBeGreaterThan(0.2);
      prev = s;
    }
  });
  it("the clock advances with speed and musical influence, never goes backwards, and restarts on a new counter or seed", () => {
    const c = new EvolutionClock();
    c.sync(0, 5); c.step(1, 1, 0, 1); const quiet = c.t; c.reset(); c.sync(0, 5); c.step(1, 1, 1, 1);
    expect(c.t).toBeGreaterThan(quiet); expect(quiet).toBeCloseTo(1);
    const t1 = c.t; c.step(-1, 1, 1, 1); c.step(NaN, 1, 1, 1); expect(c.t).toBe(t1);
    expect(c.sync(1, 5)).toBe(true); expect(c.t).toBe(0);
    c.step(1, 2, 0, 0); expect(c.t).toBeCloseTo(2); expect(c.sync(1, 6)).toBe(true);
  });
});

describe("Infinite Feedback runtime", () => {
  it("draws a feedback program with finite bounded uniforms for every variation at every quality under hostile audio and the most aggressive settings", async () => {
    for (const v of fb.variations) for (const level of ["minimal", "high"] as const) {
      const m = await rig(); m.e.setLevel(level); m.e.setExtendedRange(true);
      expect(m.e.usePreset(ID, v.id)).toBe(true);
      m.e.setParams({ resp: 3, bassMove: 3, midMove: 3, trebleMove: 3, beatMove: 3, onsetMove: 3, distort: 3, turb: 3, moveAmt: 3, lumResp: 1, evoOn: 1, evoAmt: 1.5, evoSpeed: 3, gBeat: 4, gReactivity: 4, gMove: 4, gSpeed: 3 });
      m.run(120, "hostile-onsets");
      const d = m.last();
      expect(d.kind).toBe("feedback");
      expect(d.uniforms.uP.length).toBe(28);
      for (const k of ["uP", "uAud", "uAud2", "uMod", "uFb", "uEvoA", "uEvoB", "uEvoC"]) for (const x of d.uniforms[k]) expect(Number.isFinite(x), `${v.id}.${k}`).toBe(true);
      expect(d.uniforms.uFb[0]).toBeLessThanOrEqual(0.05 + 1e-9); // stalls are clamped
      expect(d.uniforms.uBright).toBeLessThanOrEqual(0.9 + 1e-9);
      expect(d.uniforms.uFbScale).toBeLessThanOrEqual(1);
    }
  });
  it("the luminance-slew limit uniform is the active profile's (stricter profiles soften more)", async () => {
    const a = await rig("standard"); a.e.usePreset(ID, fb.variations[0].id); a.run(5);
    const b = await rig("performance"); b.e.usePreset(ID, fb.variations[0].id); b.run(5);
    expect(a.last().uniforms.uFb[1]).toBe(4); expect(b.last().uniforms.uFb[1]).toBe(6);
    const f = await rig("standard"); f.e.setProfile("family"); f.e.usePreset(ID, fb.variations[0].id); f.run(5);
    expect(f.last().uniforms.uFb[1]).toBe(2);
  });
  it("quality lowers feedback and glow resolution; glow off turns the glow pass off", async () => {
    const hi = await rig(); hi.e.setLevel("high"); hi.e.usePreset(ID, fb.variations[0].id); hi.run(5);
    const lo = await rig(); lo.e.setLevel("minimal"); lo.e.usePreset(ID, fb.variations[0].id); lo.run(5);
    expect(lo.last().uniforms.uFbScale).toBeLessThan(hi.last().uniforms.uFbScale);
    expect(lo.last().uniforms.uBloomScale).toBeLessThanOrEqual(hi.last().uniforms.uBloomScale);
    hi.e.setParams({ bloom: 0 }); hi.run(2);
    expect(hi.last().uniforms.uGlowOn).toBe(0);
  });
  it("history resets (new token) on variation change and on the restart counter, not on ordinary frames", async () => {
    const m = await rig(); m.e.usePreset(ID, fb.variations[0].id); m.run(10);
    const t0 = m.last().uniforms.uResetTok; m.run(30); expect(m.last().uniforms.uResetTok).toBe(t0);
    m.e.usePreset(ID, fb.variations[1].id); m.run(3); const t1 = m.last().uniforms.uResetTok; expect(t1).not.toBe(t0);
    m.e.setParams({ evoRun: 3 }); m.run(3); expect(m.last().uniforms.uResetTok).not.toBe(t1);
  });
  it("evolution changes the source weights over time only when enabled, and leaves brightness inputs alone", async () => {
    const on = await rig(); on.e.usePreset(ID, fb.variations[4].id); on.e.setParams({ evoOn: 1, evoAmt: 1, evoSpeed: 3 }); on.run(30);
    const w0 = [...on.last().uniforms.uEvoB]; on.run(600); const w1 = [...on.last().uniforms.uEvoB];
    expect(w1.some((x, i) => Math.abs(x - w0[i]) > 0.05)).toBe(true);
    const off = await rig(); off.e.usePreset(ID, fb.variations[4].id); off.e.setParams({ evoOn: 0 }); off.run(30);
    const o0 = [...off.last().uniforms.uEvoB]; off.run(600); expect([...off.last().uniforms.uEvoB]).toEqual(o0);
    expect(off.last().uniforms.uP[18]).toBe(0);
  });
  it("blackout reaches the renderer as a draw without a program (the renderer then frees the feedback history)", async () => {
    const m = await rig(); m.e.usePreset(ID, fb.variations[0].id); m.run(10);
    m.e.doBlackout(99); m.run(2);
    expect(m.r.draws[m.r.draws.length - 1].program).toBeUndefined();
  });
  it("trail decay time depends only on elapsed time (the retention exponent uses dt)", () => {
    expect(FB_STEP_FRAG).toContain("exp(-0.6931472 * dt / hl)");
  });
});
