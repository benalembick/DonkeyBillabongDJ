import { describe, expect, it } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { FACTORY_PRESETS, presetById } from "../src/vdj/presets/registry";
import { scenarioFrame, type ScenarioId } from "../src/vdj/audio/syntheticFrame";
import { splitSections } from "../src/vdj/presets/library";
import { cameraCapabilities } from "../src/vdj/camera/cameraService";

class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig(id: string, vi: number, params: Record<string, number>, sc: ScenarioId, seconds: number) {
  const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "ci", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.usePreset(id, presetById(id)!.variations[vi].id); e.setParams(params);
  const u: any[] = [];
  for (let i = 0; i < seconds * 60; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame(sc, clock.t / 1000 + 3, i)); e.tick(clock.t); const d = r.draws.filter((x) => x.program).pop(); if (d) u.push(d.program.uniforms); }
  return { u, e };
}
const MAG = "factory.magnetic-universe", ORG = "factory.electric-organism";

describe("shared camera on Magnetic Universe and Electric Organism (WP3)", () => {
  it("defaults: Magnetic drifts, Organism starts Static so its factory composition is unchanged until a mode is chosen; both expose the full Camera and Framing parameter set", () => {
    const m = presetById(MAG)!, o = presetById(ORG)!, c = presetById("factory.cosmic-drift")!;
    expect(m.params.find((p) => p.id === "camMode")!.def).toBe(2); expect(m.params.find((p) => p.id === "frameOn")!.def).toBe(0); expect(o.params.find((p) => p.id === "frameOn")!.def).toBe(0); expect(c.params.find((p) => p.id === "frameOn")!.def).toBe(1); expect(o.params.find((p) => p.id === "camMode")!.def).toBe(0);
    const ids = (p: typeof m) => p.params.filter((q) => q.group === "Camera").map((q) => q.id).sort();
    expect(ids(m)).toEqual(ids(c)); expect(ids(o)).toEqual(ids(c)); expect(ids(m)).toHaveLength(27);
  });
  it("every camera mode yields finite view uniforms on every variation of both visuals, in music and in silence", async () => {
    for (const id of [MAG, ORG]) for (let vi = 0; vi < 5; vi++) for (const mode of [0, 1, 2, 3, 4, 5]) for (const sc of ["representative", "silence"] as ScenarioId[]) {
      const { u } = await rig(id, vi, { camMode: mode }, sc, 2);
      for (const f of u) for (const k of ["uCamA", "uCamB"]) { expect(f[k], `${id}/${vi}/${mode}/${k}`).toHaveLength(4); for (const v of f[k]) expect(Number.isFinite(v)).toBe(true); }
      expect(u.at(-1).uCamB[3]).toBeGreaterThan(0.3); expect(u.at(-1).uCamB[3]).toBeLessThan(3);
    }
  });
  it("Static camera is still; Drift / Orbit / Musical / Journey move the real viewpoint; Fly Through changes the view too (Magnetic)", async () => {
    for (const id of [MAG, ORG]) {
      const st = (await rig(id, 1, { camMode: 0, frameOn: 0 }, "representative", 6)).u; const a = st[120], b = st.at(-1);
      for (let k = 0; k < 4; k++) expect(Math.abs(a.uCamB[k] - b.uCamB[k]), `${id} static ${k}`).toBeLessThan(0.02);
      for (const mode of [1, 2, 4, 5]) { const m = (await rig(id, 1, { camMode: mode, frameOn: 0 }, "representative", 12)).u; const d = [0, 1, 2, 3].reduce((s, k) => s + Math.abs(m.at(-1).uCamB[k] - st.at(-1).uCamB[k]), 0) + [0, 1, 2].reduce((s, k) => s + Math.abs(m.at(-1).uCamA[k] - st.at(-1).uCamA[k]), 0); expect(d, `${id} mode ${mode}`).toBeGreaterThan(0.05); }
    }
  });
  it("Magnetic: the legacy auto-turn is off in Static, so a static camera is genuinely still; other modes keep it", async () => {
    expect((await rig(MAG, 0, { camMode: 0 }, "representative", 1)).u.at(-1).uCamA[3]).toBe(0); expect((await rig(MAG, 0, { camMode: 2 }, "representative", 1)).u.at(-1).uCamA[3]).toBe(1);
  });
  it("camera and framing parameters never reach the formation pack, so camera settings and seeds cannot change the formation", () => {
    for (const id of [MAG, ORG]) { const p = presetById(id)!; const base = p.defaultParams; const cam = { ...base, camMode: 4, camSeed: 321, camRun: 5, frameOn: 0, frameMargin: 0.4, camDist: 2 };
      expect(p.pack(cam as never, { particleCount: 1000, quality: 1 })).toEqual(p.pack(base as never, { particleCount: 1000, quality: 1 })); }
  });
  it("camera and framing settings are stored in the camera section and restored (schema 2); other sections are untouched", () => {
    for (const id of [MAG, ORG]) { const p = presetById(id)!; const s = splitSections(p, { ...p.defaultParams, camMode: 3, frameStyle: 2 }); expect(s.camera!.camMode).toBe(3); expect(s.camera!.frameStyle).toBe(2); expect(Object.keys(s.camera!).length).toBe(27); expect(s.visual!.camMode).toBeUndefined(); }
  });
  it("framing (when switched on) is bounded for both visuals; the camera note for the Organism does not claim a volumetric camera", async () => {
    for (const id of [MAG, ORG]) { const { e } = await rig(id, 2, { camMode: 2, frameOn: 1 }, "bass-dominant", 8); const f = e.runtime?.cameraInfo()?.framing; expect(f).toBeTruthy(); expect(f!.zoom).toBeGreaterThanOrEqual(0.84); expect(f!.zoom).toBeLessThanOrEqual(2.0); }
    expect(cameraCapabilities(ORG).projection).toBe("viewport-2d");
  });
  it("no other factory visual gained camera parameters (nothing unsupported is exposed)", () => {
    for (const p of FACTORY_PRESETS) if (![MAG, ORG, "factory.cosmic-drift"].includes(p.id)) expect(p.params.some((q) => q.group === "Camera"), p.id).toBe(false);
  });
  it("blackout keeps the camera valid and draws no program", async () => {
    const { e } = await rig(MAG, 0, { camMode: 2 }, "representative", 2); e.doBlackout(9); const r = (e as any).o.renderer as R; r.draws.length = 0; e.tick(5000);
    expect(r.draws.filter((d) => d.program).length).toBe(0); expect(e.runtime?.cameraInfo()).toBeTruthy();
  });
});
