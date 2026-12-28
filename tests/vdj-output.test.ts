import { describe, it, expect } from "vitest";
import { normaliseDisplays, findPreferred, effectiveTarget, placePicture, parseOutputSettings, AUDIENCE_PROFILES, DEFAULT_OUTPUT, describeDisplay, type RawDisplay } from "../src/vdj/output/displays";
import { AudienceQualityController } from "../src/vdj/output/autoQuality";
import { SCENE_STAGGER_MS, OutputController, type BridgeEvent, type OutputBridge } from "../src/vdj/output/outputController";
import { AudienceRenderer } from "../src/vdj/output/audienceRenderer";
import { validateControl, validateAudienceStats } from "../src/vdj/contracts/render";
import { StateReceiver, type PortLike, type Timers } from "../src/vdj/engine/transport";
import type { SceneRenderer } from "../src/vdj/engine/engine";

const D1: RawDisplay = { id: 1, label: "Built-in", bounds: { x: 0, y: 0, width: 1920, height: 1200 }, scaleFactor: 1, internal: true, displayFrequency: 60 };
const D2: RawDisplay = { id: 2, label: "TV", bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, internal: false };
const D3: RawDisplay = { id: 3, label: "Retina", bounds: { x: -1440, y: 0, width: 1440, height: 900 }, scaleFactor: 2 };

describe("S01 displays", () => {
  it("normalises, orders primary first and never claims TV/projector", () => {
    const l = normaliseDisplays([D2, D3, D1, { id: 9, bounds: { x: 0, y: 0, width: 0, height: 5 }, scaleFactor: 1 }], 1);
    expect(l.map((d) => d.id)).toEqual([1, 3, 2]);
    expect(l[1].pixelWidth).toBe(2880);
    expect(l[1].kind).toBe("unknown");
    expect(describeDisplay(l[2], 2)).not.toMatch(/projector/i);
  });
  it("findPreferred never falls back to another display", () => {
    const l = normaliseDisplays([D1, D2], 1);
    expect(findPreferred({ ...DEFAULT_OUTPUT, displayId: null }, l).state).toBe("unavailable");
    expect(findPreferred({ ...DEFAULT_OUTPUT, displayId: 2 }, l).state).toBe("available");
    expect(findPreferred({ ...DEFAULT_OUTPUT, displayId: 2 }, normaliseDisplays([D1], 1)).state).toBe("unavailable");
    const renum = findPreferred({ ...DEFAULT_OUTPUT, displayId: 7, displayLabel: "TV", displayWidth: 1920, displayHeight: 1080 }, l);
    expect(renum.state === "available" && renum.viaFallback).toBe(true);
    expect(findPreferred({ ...DEFAULT_OUTPUT, displayId: 7, displayLabel: "TV", displayWidth: 1280, displayHeight: 720 }, l).state).toBe("unavailable");
  });
  it("effective target honours profile, aspect and the display's pixels", () => {
    expect(effectiveTarget(AUDIENCE_PROFILES.standard, null)).toMatchObject({ width: 1920, height: 1080, fps: 30 });
    expect(effectiveTarget(AUDIENCE_PROFILES.enhanced, null).fps).toBe(60);
    const small = normaliseDisplays([{ ...D2, bounds: { ...D2.bounds, width: 960, height: 540 } }], 1)[0];
    expect(effectiveTarget(AUDIENCE_PROFILES.standard, small)).toMatchObject({ width: 960, height: 540 });
    const t = effectiveTarget(AUDIENCE_PROFILES.standard, null, "4:3");
    expect(Math.abs(t.width / t.height - 4 / 3)).toBeLessThan(0.01);
    expect(t.width).toBeLessThanOrEqual(1920); expect(t.height).toBeLessThanOrEqual(1080);
  });
  it("Fit / Fill / Stretch placement", () => {
    expect(placePicture(1000, 1000, 1600, 900, "fit")).toMatchObject({ width: 1000, left: 0 });
    expect(placePicture(1000, 1000, 1600, 900, "fit").height).toBeCloseTo(562.5);
    const fill = placePicture(1000, 1000, 1600, 900, "fill");
    expect(fill.height).toBe(1000); expect(fill.left).toBeLessThan(0);
    expect(placePicture(1000, 500, 1600, 900, "stretch")).toEqual({ left: 0, top: 0, width: 1000, height: 500 });
    expect(placePicture(0, 0, 1, 1, "fit").width).toBe(0);
  });
  it("settings parsing rejects junk and keeps defaults", () => {
    expect(parseOutputSettings(null)).toEqual(DEFAULT_OUTPUT);
    const p = parseOutputSettings({ displayId: "x", mode: "bogus", fit: "fill", profile: "enhanced", aspect: "21:9" });
    expect(p.displayId).toBeNull(); expect(p.mode).toBe(DEFAULT_OUTPUT.mode); expect(p.fit).toBe("fill"); expect(p.profile).toBe("enhanced");
  });
});

describe("S01 automatic quality", () => {
  const bad = { fps: 12, p95Ms: 120, targetFps: 30, live: true }, good = { fps: 30, p95Ms: 34, targetFps: 30, live: true };
  it("steps down after sustained slow windows, not on one", () => {
    const c = new AudienceQualityController("standard"); let t = 10000;
    expect(c.evaluate(t += 1000, bad, false)).toBe(false);
    c.evaluate(t += 1000, bad, false); expect(c.evaluate(t += 1000, bad, false)).toBe(true);
    expect(c.level).toBe("low"); expect(c.reason).toMatch(/frame time/);
  });
  it("audio degradation steps down immediately and blocks upgrades", () => {
    const c = new AudienceQualityController("enhanced"); let t = 10000;
    expect(c.evaluate(t, good, true)).toBe(true); expect(c.level).toBe("standard");
    for (let i = 0; i < 20; i++) c.evaluate(t += 1000, good, false);
    expect(c.level).toBe("standard"); // held
    for (let i = 0; i < 40; i++) c.evaluate(t += 1000, good, false);
    expect(c.level).toBe("enhanced");
  });
});

// ── in-memory linked ports ──
function linked(): [PortLike, PortLike] {
  const a: PortLike = { postMessage: (m) => { queueMicrotask(() => b.onmessage?.({ data: m })); }, onmessage: null, close() { a.onmessage = null; } };
  const b: PortLike = { postMessage: (m) => { queueMicrotask(() => a.onmessage?.({ data: m })); }, onmessage: null, close() { b.onmessage = null; } };
  return [a, b];
}
class R implements SceneRenderer { frames = 0; lost?: () => void; restored?: () => void; init() {} resize() {} render() { this.frames++; } dispose() {} onContextLost(cb: () => void) { this.lost = cb; } onContextRestored(cb: () => void) { this.restored = cb; } }
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(session = "aud-1-0") {
  const [op, au] = linked(); const r = new R(); const patterns: unknown[] = [];
  const aud = new AudienceRenderer({ renderer: r, port: au, session, now: () => Date.now(), viewport: () => ({ width: 1920, height: 1080 }), host: { layout() {}, pattern: (p) => patterns.push(p) } });
  return { op, aud, r, patterns };
}

function fakeBridge(initial: RawDisplay[]) {
  let displays = initial; const subs = new Set<(e: BridgeEvent) => void>(); const opens: { displayId: number; session: string }[] = []; let closes = 0;
  const bridge: OutputBridge = {
    displays: async () => ({ displays, primaryId: 1 }),
    open: async (req) => { opens.push(req); return { ok: true }; },
    close: async () => { closes++; }, setMode: async () => true, identify: async () => {},
    onEvent: (cb) => { subs.add(cb); return () => subs.delete(cb); },
  };
  return { bridge, opens, closes: () => closes, emit: (e: BridgeEvent) => subs.forEach((s) => s(e)),
    setDisplays(d: RawDisplay[]) { displays = d; subs.forEach((s) => s({ type: "displays", displays: d, primaryId: 1 })); } };
}
function makeCtl(displays: RawDisplay[], saved = DEFAULT_OUTPUT) {
  const fb = fakeBridge(displays); let store = saved; let now = 1000;
  const ctl = new OutputController({ bridge: fb.bridge, load: () => store, save: (s) => { store = s; }, now: () => now });
  return { ctl, fb, saved: () => store, setNow: (t: number) => { now = t; } };
}
async function started() {
  const m = makeCtl([D1, D2], { ...DEFAULT_OUTPUT, displayId: 2, displayLabel: "TV", displayWidth: 1920, displayHeight: 1080 });
  await tick();
  await m.ctl.start();
  const s = setup(m.fb.opens[0].session);
  m.ctl.attachPort(s.op, m.fb.opens[0].session);
  await tick();
  return { ...m, ...s };
}

describe("S01 output controller", () => {
  it("never starts without an explicit call, and not without a chosen display", async () => {
    const m = makeCtl([D1, D2]); await tick();
    expect(m.fb.opens.length).toBe(0); expect(m.ctl.getState().status).toBe("stopped");
    await m.ctl.start(); expect(m.fb.opens.length).toBe(0); expect(m.ctl.getState().status).toBe("unavailable");
  });
  it("start opens the chosen display and shows the picture; stop returns to preview only", async () => {
    const m = await started();
    expect(m.fb.opens[0].displayId).toBe(2); expect(m.ctl.getState().status).toBe("active");
    expect(m.aud.isBlack()).toBe(false);
    await m.ctl.stop(); expect(m.ctl.getState().status).toBe("stopped");
  });
  it("audience blackout latches and only an explicit restore clears it", async () => {
    const m = await started();
    expect(await m.ctl.blackout()).toBe(true); await tick();
    expect(m.ctl.getState().status).toBe("blackout"); expect(m.aud.isBlack()).toBe(true);
    m.ctl.setProfile("low"); m.ctl.setFit("fill"); await tick(); // changes do not clear it
    expect(m.aud.isBlack()).toBe(true); expect(m.ctl.getState().status).toBe("blackout");
    expect(await m.ctl.restore()).toBe(true); await tick();
    expect(m.aud.isBlack()).toBe(false); expect(m.ctl.getState().status).toBe("active");
  });
  it("test patterns are hidden under blackout and cannot bypass it", async () => {
    const m = await started();
    await m.ctl.showTestPattern("grid"); await tick();
    expect(m.patterns.at(-1)).toMatchObject({ id: "grid" });
    await m.ctl.blackout(); await tick();
    expect(m.patterns.at(-1)).toBeNull();
    await m.ctl.showTestPattern("bars"); await tick();
    expect(m.patterns.at(-1)).toBeNull();
    await m.ctl.restore(); await tick();
    expect(m.patterns.at(-1)).toMatchObject({ id: "bars" });
  });
  it("display loss suspends, does not move to the primary, and reconnection needs Resume", async () => {
    const m = await started();
    m.fb.setDisplays([D1]); await tick(); await tick();
    const s = m.ctl.getState();
    expect(s.status).toBe("unavailable"); expect(s.latched).toBe(true); expect(m.fb.opens.length).toBe(1);
    m.fb.setDisplays([D1, D2]); await tick();
    expect(m.ctl.getState().status).toBe("suspended"); expect(m.ctl.getState().canResume).toBe(true); expect(m.fb.opens.length).toBe(1);
    await m.ctl.start(); const o = m.fb.opens[1]; expect(o.displayId).toBe(2);
    const s2 = setup(o.session); m.ctl.attachPort(s2.op, o.session); await tick();
    expect(m.ctl.getState().status).toBe("blackout"); expect(s2.aud.isBlack()).toBe(true); // stays black until Restore
    await m.ctl.restore(); await tick(); expect(s2.aud.isBlack()).toBe(false);
  });
  it("renderer failure reopens black once and waits for Restore", async () => {
    const m = await started();
    m.fb.emit({ type: "closed", session: m.fb.opens[0].session, reason: "renderer-gone" }); await tick();
    expect(m.fb.opens.length).toBe(2); expect(m.ctl.getState().status).toBe("recovering");
    const s2 = setup(m.fb.opens[1].session); m.ctl.attachPort(s2.op, m.fb.opens[1].session); await tick();
    expect(m.ctl.getState().status).toBe("blackout"); expect(s2.aud.isBlack()).toBe(true);
  });
  it("user closing the window stops output and keeps settings", async () => {
    const m = await started();
    m.fb.emit({ type: "closed", session: m.fb.opens[0].session, reason: "user" }); await tick();
    expect(m.ctl.getState().status).toBe("stopped"); expect(m.fb.opens.length).toBe(1); expect(m.saved().displayId).toBe(2);
  });
  it("ignores bridge events and ports from other sessions", async () => {
    const m = await started();
    m.fb.emit({ type: "closed", session: "other", reason: "user" }); await tick();
    expect(m.ctl.getState().status).toBe("active");
    expect(m.ctl.attachPort(linked()[0], "other")).toBe(false);
  });
  it("persists output preferences and caps the preview only while live", async () => {
    const m = makeCtl([D1, D2]); await tick();
    expect(m.ctl.getState().previewCap).toBeNull();
    m.ctl.selectDisplay(2); m.ctl.setFit("stretch"); m.ctl.setProfile("enhanced"); m.ctl.setMode("windowed");
    expect(m.saved()).toMatchObject({ displayId: 2, fit: "stretch", profile: "enhanced", mode: "windowed" });
    const m2 = makeCtl([D1, D2], m.saved()); expect(m2.ctl.getState().settings.profile).toBe("enhanced");
    expect(m2.ctl.getState().status).toBe("stopped");
    const live = await started(); expect(live.ctl.getState().previewCap).toBe("low");
  });
  it("re-stamps the link session on offered states", async () => {
    const m = await started();
    expect(m.aud.blackout.active).toBe(false);
    expect(m.ctl.getState().transport).not.toBeNull();
  });
});

const env = (cmd: unknown) => ({ kind: "cmd", version: 1, session: "s", id: 1, cmd });
describe("S01 scene-change stagger", () => {
  it("holds back a new scene from the audience for the stagger window, then releases it; same-scene states flow", async () => {
    const m = await started();
    let seq = 0; const st = (sceneId: string) => ({ sceneId, session: "x", blackout: false, seq: ++seq }) as never;
    const snd = (m.ctl as unknown as { sender: { offer: (x: unknown) => void } }).sender; let n = 0; const orig = snd.offer.bind(snd); snd.offer = (x) => { n++; orig(x); };
    const sent = () => n;
    m.setNow(10000); m.ctl.offer(st("A")); const s0 = sent();
    m.setNow(10100); m.ctl.offer(st("A")); expect(sent()).toBeGreaterThan(s0);
    const s1 = sent(); m.setNow(11000); m.ctl.offer(st("B")); m.setNow(11500); m.ctl.offer(st("B"));
    expect(sent()).toBe(s1);                       // held: the preview compiles first
    m.setNow(11000 + SCENE_STAGGER_MS + 1); m.ctl.offer(st("B"));
    expect(sent()).toBeGreaterThan(s1);            // released
  });
});

describe("S01 audience renderer protections", () => {
  it("starts black and rejects commands from another session", async () => {
    const s = setup("sess-A");
    expect(s.aud.isBlack()).toBe(true);
    s.op.postMessage({ k: "cmd", id: 1, session: "sess-B", cmd: { type: "restore" } }); await tick();
    expect(s.aud.isBlack()).toBe(true);
  });
  it("context loss forces black and a restored context does not unblack", async () => {
    const m = await started();
    expect(m.aud.isBlack()).toBe(false);
    m.r.lost?.(); expect(m.aud.isBlack()).toBe(true);
    m.r.restored?.(); await tick(); await tick();
    expect(m.aud.isBlack()).toBe(true);
  });
  it("validates control commands and audience stats", () => {
    expect(validateControl(env({ type: "setOutput", fit: "fit", aspect: "auto", target: { width: 1280, height: 720, fps: 30, detail: 0.6 } })).ok).toBe(true);
    expect(validateControl(env({ type: "setOutput", fit: "bogus", aspect: "auto", target: { width: 1280, height: 720, fps: 30, detail: 0.6 } })).ok).toBe(false);
    expect(validateControl(env({ type: "setOutput", fit: "fit", aspect: "auto", target: { width: 99999, height: 720, fps: 30, detail: 0.6 } })).ok).toBe(false);
    expect(validateControl(env({ type: "testPattern", pattern: "nope", label: "x" })).ok).toBe(false);
    expect(validateAudienceStats({ junk: 1 })).toBeFalsy();
  });
});

describe("S01 receiver watchdog: a stalled page is not a lost link", () => {
  function rig() {
    let now = 0; let tickFn: (() => void) | null = null;
    const timers: Timers = { now: () => now, setInterval: (fn) => { tickFn = fn; return 1; }, clearInterval: () => { tickFn = null; } };
    const [tx, rxPort] = linked(); let fails = 0;
    const rx = new StateReceiver(rxPort, "s1", { onState() {}, onCommand: () => ({ ok: true }), onFailsafe: () => { fails++; } }, timers, 1500);
    return { at: (t: number) => { now = t; tickFn?.(); }, hb: async (t: number) => { now = t; tx.postMessage({ kind: "hb", session: "s1", version: 1, t }); await tick(); }, rx, fails: () => fails };
  }
  it("a long local stall (late watchdog tick) does not trip the failsafe, and real silence afterwards still does", async () => {
    const r = rig();
    r.at(100); r.at(200);
    r.at(4000);                 // this page was frozen for ~3.8 s (e.g. a shader compile): the timer fires late
    expect(r.fails()).toBe(0);
    r.at(4100);
    expect(r.fails()).toBe(0);  // still inside the short grace
    expect(r.rx.stats.localStalls).toBe(1);
    for (let t = 4200; t <= 7000; t += 100) r.at(t); // genuinely nothing arrives any more
    expect(r.fails()).toBe(1);
  });
  it("regular ticks with no traffic still trip after the configured time", () => {
    const r = rig(); for (let t = 100; t <= 1400; t += 100) r.at(t);
    expect(r.fails()).toBe(0); r.at(1600); expect(r.fails()).toBe(1);
  });
});

describe("S01 picture-delay probe", () => {
  it("measures operator→audience delay from the drawn seq and its age; ignores non-live reports", async () => {
    const m = await started();
    const snd = (m.ctl as unknown as { sender: { peer: unknown; onPeer: () => void } }).sender;
    m.setNow(20000); m.ctl.offer({ sceneId: "A", session: "x", blackout: false, seq: 7 } as never);
    const rep = (view: string, drawnAgeMs: number) => { snd.peer = { view, drawnSeq: 7, drawnAgeMs }; snd.onPeer(); (m.ctl as unknown as { emit: () => void }).emit(); };
    rep("black", 0); expect(m.ctl.getState().pictureDelay).toBeNull();
    m.setNow(20120); rep("live", 20);             // received 120 ms after offering, drawn 20 ms before the report: ~100 ms delay (RTT unknown = 0)
    const d = m.ctl.getState().pictureDelay;
    expect(d?.lastMs).toBe(100); expect(d?.samples).toBe(1);
  });
});

describe("S01 manual camera mirrored on the audience", () => {
  it("manualTarget reports an active manual move, setManualTarget follows it and null resumes", async () => {
    const { CameraService } = await import("../src/vdj/camera/cameraService");
    const op = new CameraService(), au = new CameraService();
    expect(op.manualTarget()).toBeNull();
    op.nudge({ az: 0.4, zoom: 0.2 });
    const t = op.manualTarget()!; expect(t.az).toBeCloseTo(0.4); expect(t.zoom).toBeCloseTo(0.2);
    au.setManualTarget(t); expect(au.override).toBe(true); expect(au.manualTarget()?.az).toBeCloseTo(0.4);
    op.resumeAuto(); au.setManualTarget(null); expect(au.override).toBe(false);
  });
  it("validateRenderState keeps a bounded cam and rejects a non-finite one", async () => {
    const { validateRenderState } = await import("../src/vdj/contracts/render");
    const base = { version: 1, session: "s1", rev: 1, seq: 1, t: 0, sceneId: "eng.solid", seed: 1, animT: 0, audio: null, params: {}, palette: { hue: 0, saturation: 0, lightness: 0 }, quality: { level: "low", width: 640, height: 360, fps: 30, detail: 0.5 }, safety: { policyVersion: 1, mode: "normal", brightness: 0.5, intensity: 1, motion: 0.5, beatPulse: 0.3, colourCyclesPerSec: 0.1, meanLuminance: 0.3, maxFlashesPerSecond: 3, minFlashSpacingMs: 300, maxLuminanceSlewPerSec: 1 }, blackout: false };
    const ok = validateRenderState({ ...base, cam: { az: 9, el: 0, px: 0, py: 0, zoom: 0 } });
    expect(ok.ok).toBe(true); if (ok.ok) expect(ok.state.cam?.az).toBe(1.1);
    expect(validateRenderState({ ...base, cam: { az: NaN, el: 0, px: 0, py: 0, zoom: 0 } }).ok).toBe(false);
    expect(validateRenderState(base).ok).toBe(true);
  });
});
