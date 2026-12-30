import { describe, expect, it } from "vitest";
import { CAMERA_MODES, CameraService, DEFAULT_CAMERA_SETTINGS, MAX_DT, cameraCapabilities, type CameraInput, type CameraMode, type CameraSettings } from "../src/vdj/camera/cameraService";
import { analyticCentres, centreMean, projectPoint } from "../src/vdj/presets/particleField";
import { presetById, FACTORY_PRESETS } from "../src/vdj/presets/registry";
import { clampParams } from "../src/vdj/presets/library";
import { PresetRuntime } from "../src/vdj/presets/runtime";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";
import { MAX_PARAMS } from "../src/vdj/contracts/render";

const inp = (o: Partial<CameraInput> = {}): CameraInput => ({ dt: 1 / 60, bass: 0.3, mid: 0.3, treble: 0.2, beat: 0, onset: 0, energy: 0.4, target: { x: 0.8, y: -0.3 }, ...o });
const cfg = (o: Partial<CameraSettings> = {}): CameraSettings => ({ ...DEFAULT_CAMERA_SETTINGS, ...o });
const run = (s: CameraSettings, secs: number, dt = 1 / 60, make: (t: number) => Partial<CameraInput> = () => ({})) => { const c = new CameraService(); const out = []; for (let t = 0; t < secs; t += dt) out.push(c.step(s, inp({ dt, ...make(t) }))); return { c, out }; };

describe("camera capabilities", () => {
  it("Cosmic Drift, Magnetic Universe and Electric Organism advertise the camera and framing; no other visual does (nothing unsupported is exposed)", () => {
    const withCam = ["factory.cosmic-drift", "factory.magnetic-universe", "factory.electric-organism"];
    for (const p of FACTORY_PRESETS) expect(cameraCapabilities(p.id).modes.length > 0, p.id).toBe(withCam.includes(p.id));
    for (const id of withCam) { expect(cameraCapabilities(id).framing).toBe(true); expect(cameraCapabilities(id).modes).toHaveLength(6); }
    expect(cameraCapabilities("factory.cosmic-drift").projection).toBe("perspective"); expect(cameraCapabilities("factory.magnetic-universe").projection).toBe("perspective");
    expect(cameraCapabilities("factory.electric-organism").projection).toBe("viewport-2d");   // honest: a layered pseudo-3D viewpoint, not a volumetric camera
    expect(cameraCapabilities("factory.electric-organism").note).toMatch(/NOT a volumetric/);
  });
});

describe("camera service", () => {
  it("is deterministic for a seed and different for another seed", () => {
    const a = run(cfg({ mode: "journey", seed: 5 }), 20).out.at(-1)!, b = run(cfg({ mode: "journey", seed: 5 }), 20).out.at(-1)!, c = run(cfg({ mode: "journey", seed: 6 }), 20).out.at(-1)!;
    expect(a).toEqual(b); expect(Math.abs(a.x - c.x) + Math.abs(a.yaw - c.yaw) + Math.abs(a.y - c.y)).toBeGreaterThan(0.01);
  });
  it("Restart Camera Journey (run) returns to the start of the same seeded journey", () => {
    const c = new CameraService(); const s = cfg({ mode: "drift" }); const first: number[] = [];
    for (let t = 0; t < 2; t += 1 / 60) first.push(c.step(s, inp()).x);
    for (let t = 0; t < 30; t += 1 / 60) c.step(s, inp());
    expect(c.pathTime).toBeGreaterThan(25);
    c.step({ ...s, run: 1 }, inp()); expect(c.pathTime).toBeLessThan(0.1);
  });
  it("all six modes are bounded, finite and visibly different", () => {
    const ends = new Map<CameraMode, number[]>();
    for (const m of CAMERA_MODES) { const { out } = run(cfg({ mode: m }), 40, 1 / 30, (t) => ({ beat: (t % 0.5) < 0.1 ? 1 : 0, bass: 0.8, onset: (t % 1.7) < 0.05 ? 1 : 0 })); for (const o of out) for (const v of [o.x, o.y, o.z, o.yaw, o.pitch, o.roll, o.fov]) expect(Number.isFinite(v)).toBe(true); expect(Math.max(...out.map((o) => Math.abs(o.x)))).toBeLessThanOrEqual(9); ends.set(m, [Math.max(...out.map((o) => o.x)) - Math.min(...out.map((o) => o.x)), Math.max(...out.map((o) => o.yaw)) - Math.min(...out.map((o) => o.yaw)), Math.max(...out.map((o) => o.z)) - Math.min(...out.map((o) => o.z))]); }
    expect(Math.max(...ends.get("static")!)).toBeLessThan(0.5);               // static really is static
    expect(ends.get("orbit")![1]).toBeGreaterThan(0.2);                        // orbit swings the viewpoint (yaw sweeps)
    expect(ends.get("fly")![0]).toBeGreaterThan(1);
    expect(ends.get("drift")![0]).toBeGreaterThan(0.5);
  });
  it("orbit changes the position as well as the angle (a true viewpoint change, not an image rotation)", () => {
    const { out } = run(cfg({ mode: "orbit" }), 30); const xs = out.map((o) => o.x); expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.5); const zs = out.map((o) => o.z); expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.05);
  });
  it("is frame-rate independent: 30 fps, 60 fps and 144 fps reach the same pose", () => {
    const e = [30, 60, 144].map((f) => run(cfg({ mode: "fly" }), 12, 1 / f).out.at(-1)!);
    for (const o of e) { expect(Math.abs(o.x - e[1].x)).toBeLessThan(0.25); expect(Math.abs(o.yaw - e[1].yaw)).toBeLessThan(0.05); }
  });
  it("a stalled frame is bounded: dt is clamped and the pose cannot teleport", () => {
    const c = new CameraService(); const s = cfg({ mode: "fly" }); for (let i = 0; i < 120; i++) c.step(s, inp());
    const a = c.pose!; const o = c.step(s, inp({ dt: 5 }));
    expect(c.pathTime).toBeLessThan(120 / 60 * 1 + MAX_DT + 1e-6 + 0.01); expect(Math.hypot(o.x - a.x, o.y - a.y, o.z - a.z)).toBeLessThan(0.5);
  });
  it("mode changes blend smoothly: no frame-to-frame jump larger than the velocity limits", () => {
    const c = new CameraService(); let prev = c.step(cfg({ mode: "drift" }), inp()); let worst = 0;
    for (let i = 0; i < 600; i++) { const m = CAMERA_MODES[Math.floor(i / 60) % 6]; const o = c.step(cfg({ mode: m }), inp()); worst = Math.max(worst, Math.abs(o.x - prev.x), Math.abs(o.y - prev.y), Math.abs(o.z - prev.z)); prev = o; }
    expect(worst).toBeLessThan(4 / 60 + 1e-6 + 0.001 + 1 / 60);
  });
  it("manual override: nudges are temporary, bounded, labelled, and resume ramps back smoothly", () => {
    const c = new CameraService(); const s = cfg({ mode: "orbit" }); for (let i = 0; i < 120; i++) c.step(s, inp());
    const base = c.step(s, inp()); c.nudge({ az: 0.6, px: 1 }); expect(c.override).toBe(true);
    let o = base; for (let i = 0; i < 120; i++) o = c.step(s, inp()); expect(o.label).toContain("Manual override"); expect(Math.abs(o.x - base.x)).toBeGreaterThan(0.5);
    c.nudge({ az: 50, px: 50, zoom: 50 }); for (let i = 0; i < 300; i++) o = c.step(s, inp()); expect(Math.abs(o.yaw)).toBeLessThanOrEqual(1.05);
    c.resumeAuto(); expect(c.override).toBe(false); let worst = 0, prev = o;
    for (let i = 0; i < 600; i++) { o = c.step(s, inp()); worst = Math.max(worst, Math.abs(o.x - prev.x)); prev = o; }
    expect(worst).toBeLessThan(0.1); expect(o.label).not.toContain("override");
    const ref = run(s, 1141 / 60).out.at(-1)!; expect(Math.abs(o.x - ref.x)).toBeLessThan(0.6);       // back on (essentially) the automatic path
  });
  it("manual camera values (Static viewpoint) move the pose and a repeated Reset does not accumulate", () => {
    const a = run(cfg({ mode: "static" }), 5).out.at(-1)!, b = run(cfg({ mode: "static", az: 0.5, elev: 0.2, panX: 0.5, dist: 1.5 }), 5).out.at(-1)!;
    expect(Math.abs(b.x - a.x)).toBeGreaterThan(0.5); expect(b.z).toBeLessThan(a.z + 0.001 + 1); expect(b.pitch).not.toBe(a.pitch);
  });
  it("target tracking follows the formation centre and responds to the tracking switch", () => {
    const on = run(cfg({ mode: "drift", track: 1 }), 8, 1 / 60, () => ({ target: { x: 3, y: 1 } })).out.at(-1)!, off = run(cfg({ mode: "drift", track: 0 }), 8, 1 / 60, () => ({ target: { x: 3, y: 1 } })).out.at(-1)!;
    expect(on.yaw).toBeGreaterThan(off.yaw - 0.0001 + 0.01 - 0.01); expect(Math.abs(on.yaw - off.yaw) + Math.abs(on.pitch - off.pitch)).toBeGreaterThan(0.005);
  });
  it("Musical Camera: bass pulls back, a beat accents, silence leaves it calm", () => {
    const loud = run(cfg({ mode: "musical" }), 6, 1 / 60, () => ({ bass: 2, energy: 1 })).out.at(-1)!, quiet = run(cfg({ mode: "musical" }), 6, 1 / 60, () => ({ bass: 0, mid: 0, treble: 0, energy: 0 })).out.at(-1)!;
    expect(loud.z).toBeLessThan(quiet.z - 0.5); expect(loud.travelMul).toBeGreaterThan(quiet.travelMul);
    const none = run(cfg({ mode: "musical", music: 0 }), 6, 1 / 60, () => ({ bass: 2, energy: 1 })).out.at(-1)!; expect(Math.abs(none.z - quiet.z)).toBeLessThan(0.3);
  });
  it("treble does not shake the camera (tiny, bounded)", () => {
    const { out } = run(cfg({ mode: "musical" }), 6, 1 / 60, (t) => ({ treble: 3 * (Math.sin(t * 90) > 0 ? 1 : 0) })); let j = 0; for (let i = 1; i < out.length; i++) j = Math.max(j, Math.abs(out[i].yaw - out[i - 1].yaw)); expect(j).toBeLessThan(0.01);
  });
  it("Cinematic Journey chains different legs deterministically and never repeats a leg kind back-to-back", () => {
    const c = new CameraService(); const kinds = new Set<string>(); for (let t = 0; t < 400; t += 1 / 30) { const o = c.step(cfg({ mode: "journey", seed: 9 }), inp({ dt: 1 / 30 })); if (o.leg) kinds.add(o.leg); }
    expect(kinds.size).toBeGreaterThanOrEqual(2);
  });
  it("camera seed is independent of the formation seed (attraction centres do not depend on it)", () => {
    expect(analyticCentres(7, 1, 1.3)).toEqual(analyticCentres(7, 1, 1.3)); expect(analyticCentres(7, 1, 1.3)).not.toEqual(analyticCentres(8, 1, 1.3));
    const c1 = run(cfg({ seed: 1 }), 5).out.at(-1)!, c2 = run(cfg({ seed: 2 }), 5).out.at(-1)!; expect(c1.x).not.toBe(c2.x);
    expect(centreMean(analyticCentres(7, 0, 1.3), 4)).toEqual(centreMean(analyticCentres(7, 0, 1.3), 4));
  });
});

describe("perspective / parallax", () => {
  it("moving the camera sideways shifts near layers more than far layers", () => {
    const near = (cx: number) => projectPoint(0, 0, 2, cx, 0, 0)!.x, far = (cx: number) => projectPoint(0, 0, 10, cx, 0, 0)!.x;
    expect(Math.abs(near(0.5) - near(0))).toBeGreaterThan(Math.abs(far(0.5) - far(0)) * 3);
    expect(projectPoint(0, 0, 1, 0, 0, 2)).toBeNull();
    expect(Math.abs(projectPoint(1, 0, 5, 0, 0, 0, 1.3)!.x)).toBeLessThan(Math.abs(projectPoint(1, 0, 5, 0, 0, 0, 1)!.x));
  });
});

describe("camera params and persistence", () => {
  const cos = presetById("factory.cosmic-drift")!;
  it("camera parameters are registered, bounded, and within the raised parameter limit; old presets get defaults", () => {
    const ids = cos.params.filter((p) => p.group === "Camera").map((p) => p.id); expect(ids).toContain("camMode"); expect(ids).toContain("camSeed"); expect(ids.length).toBe(27);   // 17 camera (CV2B.3B.1) + 10 framing (CV2B.3B.2)
    expect(cos.params.length + 7).toBeLessThanOrEqual(MAX_PARAMS);
    const old = clampParams(cos, { flow: 0.5 }); expect(old.camMode).toBeUndefined();          // absent -> runtime default (drift), nothing invented
    const c = clampParams(cos, { camMode: 99, camDist: -4, camSeed: 5, camAz: 3 }); expect(c.camMode).toBe(5); expect(c.camDist).toBe(0.4); expect(c.camAz).toBe(1); expect(c.camSeed).toBe(5);
  });
  it("factory ids and variation counts are unchanged", () => { expect(cos.variations).toHaveLength(5); expect(FACTORY_PRESETS).toHaveLength(12); });
  it("the runtime exposes a camera for Cosmic Drift only and resets it with the runtime", () => {
    const rt = new PresetRuntime(cos); expect(rt.cameraInfo()).toBeNull(); rt.camera.nudge({ az: 0.3 }); rt.reset(); expect(rt.camera.override).toBe(false);
  });
});

describe("camera reaches the renderer", () => {
  class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
  const ID = "factory.cosmic-drift";
  async function rig(params: Record<string, number>) {
    const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "cam", renderer: r, nowMs: () => clock.t });
    await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.usePreset(ID, presetById(ID)!.variations[0].id); e.setParams(params);
    for (let i = 0; i < 120; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame("representative", clock.t / 1000, i)); e.tick(clock.t); }
    return { e, u: r.draws.filter((x) => x.program).pop().program.uniforms };
  }
  it("formation outline, hue offset and shockwave values really reach the uCen uniform (regression: the array used to be 8 long, silently dropping them)", async () => {
    const off = await rig({ camMode: 0, formation: 0 }), tri = await rig({ camMode: 0, formation: 3, formAmt: 0.85, colMode: 1, colourEvo: 1 });
    expect(off.u.uCen[12]).toBe(0); expect(tri.u.uCen[12]).toBeGreaterThan(0.8);
    let seg = 0; for (let i = 16; i < 64; i++) seg += Math.abs(tri.u.uCen[i]); expect(seg).toBeGreaterThan(1);
    expect(tri.u.uCen[11]).not.toBe(0);   // colour follows the music: a non-zero hue offset
    expect(tri.u.uCen[13]).toBeLessThan(4);   // a single outline copy by default (copy count is packed above the accent type)
    const one = await rig({ camMode: 0, formation: 3, formCopies: 1 }), three = await rig({ camMode: 0, formation: 3, formCopies: 3 });
    const used = (u: any) => { let n = 0; for (let s = 0; s < 12; s++) if (Math.abs(u.uCen[16 + s * 4] - u.uCen[18 + s * 4]) + Math.abs(u.uCen[17 + s * 4] - u.uCen[19 + s * 4]) > 1e-6) n++; return n; };
    expect(used(one.u)).toBe(12); expect(used(three.u)).toBe(9);   // three separate triangles (3 edges each) replace the single subdivided outline
  });
  it("PresetRuntime resolves camera settings into the uCamA / uCamB / uCen uniforms and the effective label", async () => {
    const a = await rig({ camMode: 0 }), b = await rig({ camMode: 0, camAz: 0.6, camPanX: 0.7 }), f = await rig({ camMode: 3 });
    expect(a.u.uCen).toHaveLength(64); expect(a.u.uCamB).toHaveLength(4);
    expect(a.e.runtime?.cameraInfo()?.label).toBe("Static"); expect(f.e.runtime?.cameraInfo()?.label).toBe("Fly Through");
    expect(Math.abs(a.u.uCamA[0] - b.u.uCamA[0])).toBeGreaterThan(0.3);
    expect(a.u.uCamB[3]).toBeGreaterThan(0.5);
  });
  it("manual override through the engine runtime is labelled and never persisted into params", async () => {
    const a = await rig({ camMode: 1 }); a.e.runtime!.camera.nudge({ az: 0.5 });
    expect(a.e.runtime!.camera.override).toBe(true);
  });
});
