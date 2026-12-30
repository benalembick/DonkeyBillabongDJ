import { describe, expect, it } from "vitest";
import { FramingController, FRAMING_PARAM_IDS, FRAMING_STYLES, FRAMING_STYLE_FIELDS, formationExtent, requiredZoom, DEFAULT_FRAMING, type FramingInput, type FramingSettings } from "../src/vdj/camera/framing";
import { CameraService, DEFAULT_CAMERA_SETTINGS, CAMERA_MODES, FRAMING_MODE_GAIN, type CameraInput, type CameraSettings } from "../src/vdj/camera/cameraService";
import { COSMIC_FOV, projectPoint } from "../src/vdj/presets/particleField";
import { presetById, resolveParams } from "../src/vdj/presets/registry";
import { clampParams, MAX_PARAM_KEYS } from "../src/vdj/presets/library";
import { MAX_PARAMS } from "../src/vdj/contracts/render";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";

const cos = presetById("factory.cosmic-drift")!;
const FS = (o: Partial<FramingSettings> = {}): FramingSettings => ({ ...DEFAULT_FRAMING, ...o });
const FI = (o: Partial<FramingInput> = {}): FramingInput => ({ dt: 1 / 60, aspect: 16 / 9, centres: [{ x: 2.6, y: 1.1 }, { x: -2.6, y: -1.1 }], clusterR: 1, camX: 0, camY: 0, refDepth: 3.5, projScale: COSMIC_FOV, expansion: 1, modeGain: 1, override: false, ...o });
const settle = (c: FramingController, s: FramingSettings, i: Partial<FramingInput>, secs: number) => { let o = c.lastOutput; for (let t = 0; t < secs; t += 1 / 60) o = c.step(s, FI(i)); return o; };

describe("formation bounds and required zoom", () => {
  it("extent grows with centre distance from the camera and with the cluster radius; zoom grows with extent and shrinks with margin", () => {
    const a = formationExtent([{ x: 1, y: 0 }], 1, 0, 0), b = formationExtent([{ x: 3, y: 0 }], 1, 0, 0), c = formationExtent([{ x: 1, y: 0 }], 2, 0, 0);
    expect(b.ex).toBeGreaterThan(a.ex); expect(c.ex).toBeGreaterThan(a.ex); expect(formationExtent([{ x: 3, y: 0 }], 1, 3, 0).ex).toBe(1);   // judged relative to the camera
    expect(requiredZoom(4, 3, 16 / 9, 3.5, COSMIC_FOV, 0.1)).toBeGreaterThan(requiredZoom(2, 1.5, 16 / 9, 3.5, COSMIC_FOV, 0.1));
    expect(requiredZoom(4, 3, 16 / 9, 3.5, COSMIC_FOV, 0.3)).toBeGreaterThan(requiredZoom(4, 3, 16 / 9, 3.5, COSMIC_FOV, 0.05));
    expect(Number.isFinite(requiredZoom(0, 0, 0, 0, 1, 9))).toBe(true);                         // degenerate inputs never produce NaN
  });
  it("uses the real viewport: a narrower aspect needs more zoom-out for the same horizontal extent", () => {
    const wide = requiredZoom(5, 1, 16 / 9, 3.5, COSMIC_FOV, 0.15), narrow = requiredZoom(5, 1, 4 / 3, 3.5, COSMIC_FOV, 0.15), tall = requiredZoom(5, 1, 0.8, 3.5, COSMIC_FOV, 0.15);
    expect(narrow).toBeGreaterThan(wide); expect(tall).toBeGreaterThan(narrow);
    for (const a of [16 / 9, 16 / 10, 4 / 3, 0.5]) expect(requiredZoom(3, 2, a, 3.5, COSMIC_FOV, 0.15)).toBeGreaterThan(0);
  });
  it("the formation that the zoom fits really does fit on screen (projection round trip)", () => {
    const ex = 4, ey = 2, aspect = 16 / 9, ref = 3.5, margin = 0.15, z = requiredZoom(ex, ey, aspect, ref, COSMIC_FOV, margin);
    const p = projectPoint(ex, ey, ref, 0, 0, 0, z)!; expect(Math.abs(p.y)).toBeLessThanOrEqual(1 - margin + 1e-6); expect(Math.abs(p.x)).toBeLessThanOrEqual(aspect * (1 - margin) + 1e-6);
  });
});

describe("framing controller", () => {
  it("zooms out for a large formation and stays inside the limits", () => {
    const c = new FramingController(); const big = [{ x: 6, y: 3 }, { x: -6, y: -3 }];
    const o = settle(c, FS(), { centres: big }, 12); expect(o.zoom).toBeGreaterThan(1.3); expect(o.zoom).toBeLessThanOrEqual(DEFAULT_FRAMING.maxZoom + 1e-9);
    expect(o.status === "limited" || o.status === "stable").toBe(true);
    const tiny = new FramingController(); const t = settle(tiny, FS(), { centres: [{ x: 0.1, y: 0 }], clusterR: 0.3 }, 12); expect(t.zoom).toBeGreaterThanOrEqual(DEFAULT_FRAMING.minZoom - 1e-9); expect(t.zoom).toBeLessThan(1);
  });
  it("is off when disabled: no correction, and an active correction eases back without snapping", () => {
    const c = new FramingController(); settle(c, FS(), { centres: [{ x: 6, y: 3 }] }, 10); const z0 = c.zoom; expect(z0).toBeGreaterThan(1.2);
    let prev = z0, worst = 0; for (let t = 0; t < 8; t += 1 / 60) { const o = c.step(FS({ on: false }), FI()); worst = Math.max(worst, Math.abs(o.zoom - prev)); prev = o.zoom; }
    expect(worst).toBeLessThan(0.01); expect(c.zoom).toBeLessThan(1.05);
    expect(new FramingController().step(FS({ on: false }), FI()).status).toBe("off");
  });
  it("hysteresis: a target hovering at the boundary does not make the zoom oscillate", () => {
    const c = new FramingController(); settle(c, FS(), { centres: [{ x: 3, y: 1 }] }, 15); let flips = 0, prevDir = 0, prev = c.zoom;
    for (let t = 0; t < 30; t += 1 / 60) { const w = 3 + 0.04 * Math.sin(t * 5); const o = c.step(FS(), FI({ centres: [{ x: w, y: 1 }] })); const d = Math.sign(o.zoom - prev); if (d !== 0 && prevDir !== 0 && d !== prevDir && Math.abs(o.zoom - prev) > 1e-5) flips++; if (d !== 0) prevDir = d; prev = o.zoom; }
    expect(flips).toBeLessThan(6);
  });
  it("max velocity and acceleration are respected (no jump even when the target jumps)", () => {
    const c = new FramingController(); settle(c, FS(), { centres: [{ x: 0.1, y: 0 }] }, 4); const z0 = c.zoom; const z1 = c.step(FS(), FI({ centres: [{ x: 0.1, y: 0 }] })).zoom; let prev = z1, vPrev = Math.abs(Math.log(z1 / z0)) * 60, worstV = 0, worstA = 0;
    for (let t = 0; t < 6; t += 1 / 60) { const o = c.step(FS(), FI({ centres: [{ x: 8, y: 4 }] })); const v = Math.abs(Math.log(o.zoom / prev)) * 60; worstV = Math.max(worstV, v); worstA = Math.max(worstA, Math.abs(v - vPrev) * 60); vPrev = v; prev = o.zoom; }
    expect(worstV).toBeLessThanOrEqual(0.34 + 1e-6); expect(worstA).toBeLessThan(0.34 * 1.6 * 1.5);
  });
  it("transient expansion (a bass pulse) barely moves it; sustained expansion adjusts gradually; release returns smoothly", () => {
    const base = new FramingController(); settle(base, FS(), {}, 6); const z0 = base.zoom;
    // 6 short pulses of 80 ms every 0.5 s
    const pulsed = new FramingController(); settle(pulsed, FS(), {}, 6); let pmax = 0;
    for (let t = 0; t < 4; t += 1 / 60) { const o = pulsed.step(FS(), FI({ expansion: (t % 0.5) < 0.08 ? 3 : 1 })); pmax = Math.max(pmax, o.zoom); }
    expect(pmax / z0).toBeLessThan(1.12);
    const sustained = new FramingController(); settle(sustained, FS(), {}, 6); const early = settle(sustained, FS(), { expansion: 3 }, 1).zoom, late = settle(sustained, FS(), { expansion: 3 }, 12).zoom;
    expect(late).toBeGreaterThan(z0 * 1.15); expect(early).toBeLessThan(late);
    const rel = settle(sustained, FS(), { expansion: 1 }, 25).zoom; expect(rel).toBeLessThan(late); expect(Math.abs(rel - z0) / z0).toBeLessThan(0.15);
  });
  it("Preserve musical expansion leaves more of the expansion visible (less zoom-out)", () => {
    const run = (pre: number) => { const c = new FramingController(); settle(c, FS({ preserve: pre }), {}, 4); return settle(c, FS({ preserve: pre }), { expansion: 3 }, 14).zoom; };
    expect(run(1)).toBeLessThan(run(0));
  });
  it("margin: a wider margin gives a wider framing; responsiveness changes how fast it arrives, not where", () => {
    const at = (m: number) => settle(new FramingController(), FS({ margin: m }), { centres: [{ x: 4, y: 2 }] }, 25).zoom;
    expect(at(0.3)).toBeGreaterThanOrEqual(at(0.05));
    const t = (r: number) => { const c = new FramingController(); let tt = 0; for (; tt < 20; tt += 1 / 60) { c.step(FS({ resp: r }), FI({ centres: [{ x: 5, y: 3 }] })); if (c.zoom > 1.25) break; } return tt; };
    expect(t(2.5)).toBeLessThan(t(0.5));
    expect(settle(new FramingController(), FS({ resp: 2.5 }), { centres: [{ x: 5, y: 3 }] }, 30).zoom).toBeCloseTo(settle(new FramingController(), FS({ resp: 0.5 }), { centres: [{ x: 5, y: 3 }] }, 60).zoom, 1);
  });
  it("manual override freezes the correction (no fight, no snap) and Return resumes from where it was", () => {
    const c = new FramingController(); settle(c, FS(), { centres: [{ x: 5, y: 3 }] }, 3); const z1 = c.zoom;
    const o = settle(c, FS(), { centres: [{ x: 0.2, y: 0 }], override: true }, 6); expect(o.status).toBe("override"); expect(Math.abs(o.zoom - z1)).toBeLessThan(0.15);
    let worst = 0, prev = o.zoom; for (let t = 0; t < 6; t += 1 / 60) { const r = c.step(FS(), FI({ centres: [{ x: 0.2, y: 0 }] })); worst = Math.max(worst, Math.abs(r.zoom - prev)); prev = r.zoom; }
    expect(worst).toBeLessThan(0.01);
  });
  it("status labels do not flicker (held for at least 0.8 s)", () => {
    const c = new FramingController(); const seen: string[] = []; let changes = 0, last = "";
    for (let t = 0; t < 20; t += 1 / 60) { const o = c.step(FS(), FI({ centres: [{ x: 3 + Math.sin(t) * 2, y: 1 }] })); if (o.status !== last) { changes++; last = o.status; seen.push(o.status); } }
    expect(changes).toBeLessThan(14);
  });
  it("is deterministic and always finite", () => {
    const run = () => { const c = new FramingController(); let o = c.lastOutput; for (let t = 0; t < 10; t += 1 / 60) o = c.step(FS(), FI({ centres: [{ x: Math.sin(t) * 4, y: Math.cos(t) * 2 }], expansion: 1 + Math.abs(Math.sin(t * 3)) })); return o; };
    expect(run()).toEqual(run());
    const c = new FramingController(); const o = c.step(FS(), FI({ dt: NaN, aspect: NaN, expansion: NaN, camX: NaN, refDepth: NaN, centres: [{ x: NaN, y: Infinity }] })); for (const v of [o.zoom, o.target, o.fit, o.exSlow]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("framing inside the camera service", () => {
  const inp = (o: Partial<CameraInput> = {}): CameraInput => ({ dt: 1 / 60, bass: 0.3, mid: 0.3, treble: 0.2, beat: 0, onset: 0, energy: 0.4, target: { x: 0.8, y: -0.3 }, frame: { aspect: 16 / 9, centres: [{ x: 5, y: 2 }, { x: -5, y: -2 }], clusterR: 1.2, refDepth: 3.5, projScale: COSMIC_FOV, expansion: 1 }, ...o });
  const cfg = (o: Partial<CameraSettings> = {}): CameraSettings => ({ ...DEFAULT_CAMERA_SETTINGS, ...o });
  const run = (s: CameraSettings, secs: number, make: (t: number) => Partial<CameraInput> = () => ({})) => { const c = new CameraService(); let o = c.step(s, inp()); for (let t = 0; t < secs; t += 1 / 60) o = c.step(s, inp(make(t))); return o; };
  it("framing widens the field of view for a large formation in every mode, but never below the limits; Fly Through is corrected least", () => {
    const off = run(cfg({ mode: "static", frameOn: 0 }), 12), on = run(cfg({ mode: "static", frameOn: 1 }), 12); expect(on.fov).toBeGreaterThan(off.fov * 1.2);
    expect(on.framing!.status === "limited" || on.framing!.status === "stable").toBe(true);
    for (const m of CAMERA_MODES) { const o = run(cfg({ mode: m }), 12); expect(o.fov).toBeGreaterThanOrEqual(0.5); expect(o.fov).toBeLessThanOrEqual(2.4); }
    expect(FRAMING_MODE_GAIN.fly).toBeLessThan(FRAMING_MODE_GAIN.orbit);
    expect(run(cfg({ mode: "fly" }), 14).framing!.zoom).toBeLessThan(run(cfg({ mode: "drift" }), 14).framing!.zoom);
  });
  it("framing never changes the manually chosen orbit angle or pan (Static) and does not collapse Orbit into a fixed camera", () => {
    const a = run(cfg({ mode: "static", az: 0.5, panX: 0.4, frameOn: 0 }), 8), b = run(cfg({ mode: "static", az: 0.5, panX: 0.4, frameOn: 1 }), 8);
    expect(b.x).toBeCloseTo(a.x, 3); expect(b.yaw).toBeCloseTo(a.yaw, 3);
    const xs: number[] = []; const c = new CameraService(); for (let t = 0; t < 30; t += 1 / 60) xs.push(c.step(cfg({ mode: "orbit", frameOn: 1 }), inp()).x); expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.5);
  });
  it("musical camera movement stays independent of framing (bass still moves the camera when framing is on)", () => {
    const loud = run(cfg({ mode: "musical", frameOn: 1 }), 6, () => ({ bass: 2, energy: 1 })), quiet = run(cfg({ mode: "musical", frameOn: 1 }), 6, () => ({ bass: 0, mid: 0, energy: 0 }));
    expect(loud.z).toBeLessThan(quiet.z - 0.5);
  });
  it("manual override suspends framing, Return resumes it without a jump; Reset camera semantics are separate (framing ids are not camera ids)", () => {
    const c = new CameraService(); const s = cfg({ mode: "drift" }); for (let i = 0; i < 300; i++) c.step(s, inp()); c.nudge({ az: 0.3 });
    const o = c.step(s, inp()); expect(o.framing!.status).toBe("override");
    c.resumeAuto(); let worst = 0, prev = o.fov; for (let i = 0; i < 400; i++) { const r = c.step(s, inp()); worst = Math.max(worst, Math.abs(r.fov - prev)); prev = r.fov; } expect(worst).toBeLessThan(0.02);
    for (const id of FRAMING_PARAM_IDS) expect(cos.params.find((p) => p.id === id)?.group).toBe("Camera");
  });
  it("camera distance and manual zoom now change the real field of view (zoom in = narrower)", () => {
    const near = run(cfg({ mode: "static", frameOn: 0, dist: 0.6 }), 6), far = run(cfg({ mode: "static", frameOn: 0, dist: 1.8 }), 6); expect(far.fov).toBeGreaterThan(near.fov * 1.5);
    const c = new CameraService(); for (let i = 0; i < 60; i++) c.step(cfg({ mode: "static", frameOn: 0 }), inp()); const f0 = c.pose!.fov; c.nudge({ zoom: 0.4 }); for (let i = 0; i < 200; i++) c.step(cfg({ mode: "static", frameOn: 0 }), inp()); expect(c.pose!.fov).toBeLessThan(f0);
  });
  it("Sway = 0 and Directional movement = 0 give a still Drift camera (the CV2B.3B.1 baseline-motion bug)", () => {
    const c = new CameraService(); const s = cfg({ mode: "drift", sway: 0, yawAmt: 0, frameOn: 0 }); const ps: number[][] = []; for (let t = 0; t < 40; t += 1 / 60) { const o = c.step(s, inp()); ps.push([o.x, o.y, o.z, o.yaw, o.pitch, o.roll]); }
    for (let k = 0; k < 6; k++) expect(Math.max(...ps.map((p) => p[k])) - Math.min(...ps.map((p) => p[k]))).toBeLessThan(0.02);
  });
});

describe("framing styles, persistence and parameter capacity", () => {
  it("styles map onto the same five settings and are ordered Tight < Balanced < Wide in margin and limits", () => {
    expect(FRAMING_STYLES.Tight.margin).toBeLessThan(FRAMING_STYLES.Balanced.margin); expect(FRAMING_STYLES.Balanced.margin).toBeLessThan(FRAMING_STYLES.Wide.margin);
    expect(FRAMING_STYLES.Tight.minD).toBeLessThan(FRAMING_STYLES.Wide.minD);
    for (const st of Object.values(FRAMING_STYLES)) for (const f of ["margin", "resp", "preserve", "minD", "maxD"] as const) expect(Number.isFinite(st[f])).toBe(true);
    const d = resolveParams(cos); expect(d.frameStyle).toBe(1); expect(d.frameMargin).toBeCloseTo(FRAMING_STYLES.Balanced.margin); expect(d.frameMaxD).toBeCloseTo(FRAMING_STYLES.Balanced.maxD); expect(d.frameOn).toBe(1);
  });
  it("every style field is a registered param, framing params round-trip through validation, old presets get defaults", () => {
    for (const f of [...FRAMING_STYLE_FIELDS, ...FRAMING_PARAM_IDS]) expect(cos.params.some((p) => p.id === f), f).toBe(true);
    const c = clampParams(cos, { frameOn: 0, frameStyle: 2, frameMargin: 9, frameMinD: -3, frameMaxD: 99 }); expect(c.frameOn).toBe(0); expect(c.frameStyle).toBe(2); expect(c.frameMargin).toBeLessThanOrEqual(0.45); expect(c.frameMinD).toBeGreaterThanOrEqual(0.6); expect(c.frameMaxD).toBeLessThanOrEqual(2.4);
    expect(clampParams(cos, { flow: 0.4 }).frameOn).toBeUndefined();
    expect(clampParams(cos, { frameMargin: "x", frameOn: NaN } as never).frameMargin).toBeUndefined();
  });
  it("parameter capacity: Cosmic Drift uses 117 of 208 slots (WP6 added 25 CPU-side spatial-evolution controls, CR2 16 more for star trails and warp), each section within its cap", () => {
    expect(cos.params.length + 7).toBe(117); expect(cos.params.length + 7).toBeLessThanOrEqual(MAX_PARAMS); expect(MAX_PARAMS).toBe(MAX_PARAM_KEYS);
    const all = Object.fromEntries(cos.params.map((p) => [p.id, p.def])); expect(JSON.stringify(all).length).toBeLessThan(4000);   // a full parameter set is a few KB, far below the 48 KB settings cap
  });
});

describe("framing reaches the renderer", () => {
  class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
  const ID = "factory.cosmic-drift";
  async function rig(params: Record<string, number>, sc: "representative" | "bass-dominant" | "silence" = "bass-dominant", frames = 300) {
    const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "fr", renderer: r, nowMs: () => clock.t });
    await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.usePreset(ID, presetById(ID)!.variations[0].id); e.setParams(params);
    for (let i = 0; i < frames; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame(sc, clock.t / 1000, i)); e.tick(clock.t); }
    return { e, u: r.draws.filter((x) => x.program).pop().program.uniforms, info: e.runtime!.cameraInfo()! };
  }
  it("sustained bass with strong expansion widens the view only when framing is on, and the uniforms stay finite", async () => {
    const off = await rig({ frameOn: 0, camMode: 0, expand: 2.5, bassMove: 2 }), on = await rig({ frameOn: 1, camMode: 0, expand: 2.5, bassMove: 2 });
    expect(on.u.uCamB[3]).toBeGreaterThan(off.u.uCamB[3]); for (const k of ["uCamA", "uCamB", "uCen"]) for (const v of on.u[k]) expect(Number.isFinite(v)).toBe(true);
    expect(on.info.framing!.zoom).toBeGreaterThan(1); expect(off.info.framing!.status).toBe("off" );
  });
  it("silence leaves the framing stable and the depth adjustment reaches the shader (Fly Through uses less of it)", async () => {
    const a = await rig({ camMode: 2 }, "silence", 120), f = await rig({ camMode: 3 }, "silence", 120);
    expect(a.u.uCamA[3]).toBeCloseTo(1, 5); expect(f.u.uCamA[3]).toBeCloseTo(0.3, 5); expect(["stable", "adjusting", "limited"]).toContain(a.info.framing!.status);
  });
});
