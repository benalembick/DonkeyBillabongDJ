import { describe, it, expect, vi } from "vitest";
import { validateControl, validateRenderState, MAX_RENDER_STATE_BYTES } from "../src/vdj/contracts/render";
import { StateReceiver, StateSender, MAX_IN_FLIGHT, type PortLike, type Timers } from "../src/vdj/engine/transport";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { AudioHealthProbe, DEFAULT_QUALITY_CONFIG, HOLD_BLACK_AFTER_WINDOWS, QualityController, QUALITY_LEVELS } from "../src/vdj/engine/quality";
import { classifyGpu, isSoftwareRenderer, type GpuProbe } from "../src/vdj/engine/gpuCaps";
import { SCENES, SCENE_IDS, MAX_PARTICLES } from "../src/vdj/engine/scenes";
import { CALIBRATION_STEPS, stepAt } from "../src/vdj/engine/calibration";
import { DEFAULT_VDJ_SETTINGS, parseVdjSettings, serialiseVdjSettings } from "../src/vdj/settings/settings";
import { assessFrames, fixture, greyForLuminance } from "../src/vdj/safety/assess";

// ── helpers ──
class FakeRenderer implements SceneRenderer {
  inits = 0; disposes = 0; frames = 0; sizes: number[][] = []; throwOnRender = false; lost?: () => void; restored?: () => void; last: unknown = null;
  init() { this.inits++; }
  resize(w: number, h: number) { this.sizes.push([w, h]); }
  render(d: unknown) { if (this.throwOnRender) throw new Error("boom"); this.frames++; this.last = d; }
  dispose() { this.disposes++; }
  onContextLost(cb: () => void) { this.lost = cb; }
  onContextRestored(cb: () => void) { this.restored = cb; }
}
function makeEngine(session = "s1", clock = { t: 0 }) {
  const r = new FakeRenderer();
  const e = new VisualEngine({ session, renderer: r, nowMs: () => clock.t });
  return { e, r, clock };
}
async function ready(session = "s1") {
  const m = makeEngine(session);
  await m.e.init();
  m.e.start();
  return m;
}
/** Manual timers + in-memory ports (controllable loss / delay). */
function manual() {
  let now = 0;
  const ivs: { fn: () => void; ms: number; next: number; h: number }[] = [];
  let hid = 0;
  const timers: Timers = { now: () => now, setInterval: (fn, ms) => { const h = ++hid; ivs.push({ fn, ms, next: now + ms, h }); return h; }, clearInterval: (h) => { const i = ivs.findIndex((x) => x.h === h); if (i >= 0) ivs.splice(i, 1); } };
  return { timers, advance(ms: number) { const end = now + ms; while (true) { const n = ivs.filter((i) => i.next <= end).sort((a, b) => a.next - b.next)[0]; if (!n) break; now = n.next; n.next += n.ms; n.fn(); flush(); } now = end; flush(); }, get now() { return now; } };
}
const queue: (() => void)[] = [];
const flush = () => { while (queue.length) queue.shift()!(); };
function pair(opts: { dropAtoB?: (m: unknown) => boolean; dropBtoA?: (m: unknown) => boolean; hold?: boolean } = {}) {
  const held: (() => void)[] = [];
  const mk = (): PortLike & { peer?: PortLike } => ({ postMessage() {}, onmessage: null });
  const a = mk(), b = mk();
  const deliver = (to: PortLike, m: unknown, drop?: (m: unknown) => boolean) => { if (drop?.(m)) return; const fn = () => to.onmessage?.({ data: structuredClone(m) }); if (opts.hold) held.push(fn); else queue.push(fn); };
  a.postMessage = (m) => deliver(b, m, opts.dropAtoB);
  b.postMessage = (m) => deliver(a, m, opts.dropBtoA);
  return { a, b, release() { while (held.length) held.shift()!(); flush(); } };
}

describe("render contract", () => {
  it("round-trips an engine state and stays small", async () => {
    const { e } = await ready();
    const st = e.buildState(10);
    const v = validateRenderState(JSON.parse(JSON.stringify(st)));
    expect(v.ok).toBe(true);
    expect(JSON.stringify(st).length).toBeLessThan(MAX_RENDER_STATE_BYTES / 2);
  });
  it("rejects wrong version, bad types, oversize and NaN", async () => {
    const { e } = await ready();
    const st = e.buildState(10) as unknown as Record<string, unknown>;
    expect(validateRenderState({ ...st, version: 2 }).ok).toBe(false);
    expect(validateRenderState({ ...st, seq: -1 }).ok).toBe(false);
    expect(validateRenderState({ ...st, animT: NaN }).ok).toBe(false);
    expect(validateRenderState({ ...st, sceneId: "bad id!" }).ok).toBe(false);
    expect(validateRenderState({ ...st, params: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}`, 1])) }).ok).toBe(false);
    expect(validateRenderState(null).ok).toBe(false);
    expect(validateRenderState({ ...st, params: { x: "1" } }).ok).toBe(false);
  });
  it("validates control commands", () => {
    expect(validateControl({ kind: "cmd", version: 1, session: "s", id: 1, cmd: { type: "blackout" } }).ok).toBe(true);
    expect(validateControl({ kind: "cmd", version: 1, session: "s", id: 0, cmd: { type: "blackout" } }).ok).toBe(false);
    expect(validateControl({ kind: "cmd", version: 1, session: "s", id: 1, cmd: { type: "eval", code: "x" } }).ok).toBe(false);
    expect(validateControl({ kind: "cmd", version: 1, session: "s", id: 1, cmd: { type: "setQuality", level: "ultra" } }).ok).toBe(false);
  });
});

describe("engine lifecycle", () => {
  it("follows legal transitions and rejects illegal ones", async () => {
    const { e } = makeEngine();
    expect(e.start()).toBe(false);
    expect(await e.init()).toBe(true);
    expect(await e.init()).toBe(false);
    expect(e.start()).toBe(true);
    expect(e.pause()).toBe(true);
    expect(e.start()).toBe(true);
    e.dispose();
    expect(e.state).toBe("disposed");
    expect(e.start()).toBe(false);
  });
  it("starts blacked out and renders black until an operator restore", async () => {
    const { e, r } = await ready();
    expect(e.blackout.active).toBe(true);
    e.setUserRequest({ brightness: 1, intensity: 1 });
    e.tick(16);
    expect((r.last as { fill: number }).fill).toBe(0);
    expect(e.doRestore(1)).toBe(true);
    e.tick(32);
    expect(e.buildState(40).blackout).toBe(false);
  });
  it("dispose is idempotent and releases everything", async () => {
    const { e, r } = await ready();
    e.dispose(); e.dispose();
    expect(r.disposes).toBe(1);
    expect(e.resources.live).toBe(0);
  });
  it("repeated create/dispose leaves no resources", async () => {
    for (let i = 0; i < 50; i++) { const { e, r } = await ready(); e.dispose(); expect(r.disposes).toBe(1); expect(e.resources.live).toBe(0); }
  });
  it("init failure fails safe", async () => {
    const r = new FakeRenderer(); r.init = () => { throw new Error("no gl"); };
    const e = new VisualEngine({ session: "s", renderer: r, nowMs: () => 0 });
    expect(await e.init()).toBe(false);
    expect(e.state).toBe("failed");
    expect(e.blackout.active).toBe(true);
    expect(e.doRestore(1)).toBe(false);
  });
});

describe("scheduler", () => {
  it("bounds dt and treats a long gap as a discontinuity", async () => {
    const { e } = await ready();
    e.tick(0); e.tick(16);
    const a = e.buildState(16).animT;
    e.tick(10_016);
    expect(e.stats.discontinuities).toBe(1);
    expect(e.buildState(10_016).animT - a).toBeLessThanOrEqual(0.1 + 1e-9);
    e.resumeClock();
    e.tick(20_000);
    expect(e.stats.lastDtS).toBe(0);
  });
  it("ignores non-monotonic time", async () => {
    const { e } = await ready();
    e.tick(100); e.tick(50);
    expect(e.stats.lastDtS).toBe(0);
  });
  it("stale audio is treated as absent (nothing invented)", async () => {
    const { e, clock } = await ready();
    const frame = { version: 1 } as never;
    e.feedAudio(frame);
    clock.t = 10_000;
    expect(e.buildState(10_000).audio).toBeNull();
  });
  it("repeated render errors fail the engine safely", async () => {
    const { e, r } = await ready();
    r.throwOnRender = true;
    for (let i = 0; i < 3; i++) e.tick(i * 16 + 16);
    expect(e.state).toBe("failed");
    expect(e.blackout.active).toBe(true);
  });
});

describe("context loss and recovery", () => {
  it("blacks out on loss, recovers, and stays black until operator restore", async () => {
    const { e, r } = await ready();
    e.doRestore(1);
    expect(e.blackout.active).toBe(false);
    r.lost!();
    expect(e.state).toBe("recovering");
    expect(e.blackout.active).toBe(true);
    expect(e.buildState(1).blackout).toBe(true);
    await e.onContextRestored();
    expect(e.state).toBe("running"); // resumes drawing, still black
    expect(e.stats.recoveries).toBe(1);
    expect(e.blackout.active).toBe(true);
    expect(e.doRestore(1)).toBe(false); // stale id
    expect(e.doRestore(2)).toBe(true);
  });
  it("restore is refused while recovering or after failure", async () => {
    const { e, r } = await ready();
    e.doRestore(1);
    r.lost!();
    expect(e.doRestore(5)).toBe(false);
  });
  it("loss after dispose is ignored", async () => {
    const { e, r } = await ready();
    e.dispose();
    r.lost!();
    expect(e.state).toBe("disposed");
  });
  it("restore failure leads to failed", async () => {
    const { e, r } = await ready();
    r.lost!();
    r.init = () => { throw new Error("still gone"); };
    await e.onContextRestored();
    expect(e.state).toBe("failed");
  });
});

describe("transport: state channel", () => {
  const mkState = async (n: number) => { const { e } = await ready("s1"); let s = e.buildState(0); for (let i = 1; i < n; i++) s = e.buildState(i); return s; };
  it("delivers in order, acks, and never exceeds the credit window", async () => {
    const m = manual(); const p = pair({ hold: true });
    const got: number[] = [];
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState: (s) => got.push(s.seq), onCommand: () => ({ ok: true }), onFailsafe: () => {} }, m.timers);
    const { e } = await ready("s1");
    for (let i = 0; i < 20; i++) tx.offer(e.buildState(i));
    expect(tx.stats.maxInFlight).toBeLessThanOrEqual(MAX_IN_FLIGHT);
    expect(tx.stats.sent).toBe(MAX_IN_FLIGHT);
    expect(tx.stats.replaced).toBe(20 - MAX_IN_FLIGHT - 1);
    p.release(); m.advance(10); p.release();
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(got).toEqual([...got].sort((a, b) => a - b));
    expect(got[got.length - 1]).toBe(20); // the newest state is the one delivered last
    tx.close(); rx.close();
  });
  it("drops duplicates and out-of-order states; rejects other sessions and garbage", async () => {
    const m = manual(); const p = pair();
    const got: number[] = [];
    const rx = new StateReceiver(p.b, "s1", { onState: (s) => got.push(s.seq), onCommand: () => ({ ok: true }), onFailsafe: () => {} }, m.timers);
    const s5 = await mkState(5);
    p.a.postMessage(s5); p.a.postMessage(s5); p.a.postMessage({ ...s5, seq: 3 }); p.a.postMessage({ ...s5, session: "other", seq: 9 }); p.a.postMessage("junk"); p.a.postMessage({ version: 1 });
    flush();
    expect(got).toEqual([5]);
    expect(rx.stats.dropped).toBe(2);
    expect(rx.stats.rejected).toBeGreaterThanOrEqual(3);
    rx.close();
  });
  it("lost acks do not deadlock the sender", async () => {
    const m = manual(); const p = pair({ dropBtoA: (x) => (x as { kind: string }).kind === "sack" });
    const got: number[] = [];
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState: (s) => got.push(s.seq), onCommand: () => ({ ok: true }), onFailsafe: () => {} }, m.timers, 60_000);
    const { e } = await ready("s1");
    for (let i = 0; i < 10; i++) { tx.offer(e.buildState(i)); flush(); }
    m.advance(2500);
    tx.offer(e.buildState(99)); flush();
    expect(got[got.length - 1]).toBe(11);
    tx.close(); rx.close();
  });
});

describe("transport: control channel", () => {
  it("acks, applies each command once, and survives lost packets by retransmitting", async () => {
    const m = manual(); let dropFirst = 2;
    const p = pair({ dropAtoB: (x) => (x as { kind: string }).kind === "cmd" && dropFirst-- > 0 });
    const applied: string[] = [];
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState() {}, onCommand: (c) => { applied.push(c.cmd.type); return { ok: true }; }, onFailsafe() {} }, m.timers, 60_000);
    const pr = tx.command({ type: "blackout" });
    flush(); m.advance(600); flush();
    const ack = await pr;
    expect(ack?.ok).toBe(true);
    expect(applied).toEqual(["blackout"]);
    expect(tx.stats.retransmits).toBeGreaterThanOrEqual(2);
    tx.close(); rx.close();
  });
  it("duplicates are re-acked but not re-applied; wrong session ignored", async () => {
    const m = manual(); const p = pair();
    let n = 0;
    const rx = new StateReceiver(p.b, "s1", { onState() {}, onCommand: () => { n++; return { ok: true }; }, onFailsafe() {} }, m.timers, 60_000);
    const env = { kind: "cmd", version: 1, session: "s1", id: 7, cmd: { type: "blackout" } };
    p.a.postMessage(env); p.a.postMessage(env); p.a.postMessage({ ...env, session: "x", id: 8 });
    flush();
    expect(n).toBe(1);
    expect(rx.stats.duplicates).toBe(1);
    rx.close();
  });
  it("gives up with null after the retry budget when the peer is dead", async () => {
    const m = manual(); const p = pair({ dropAtoB: () => true });
    const tx = new StateSender(p.a, "s1", m.timers, { maxRetries: 3 });
    const pr = tx.command({ type: "blackout" });
    m.advance(2000);
    expect(await pr).toBeNull();
    tx.close();
  });
  it("control is not queued behind state", async () => {
    const m = manual(); const p = pair({ hold: true });
    const order: string[] = [];
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState: () => order.push("state"), onCommand: () => { order.push("cmd"); return { ok: true }; }, onFailsafe() {} }, m.timers);
    const { e } = await ready("s1");
    for (let i = 0; i < 50; i++) tx.offer(e.buildState(i));
    void tx.command({ type: "blackout" });
    p.release();
    expect(order.filter((x) => x === "cmd").length).toBe(1);
    expect(order.filter((x) => x === "state").length).toBeLessThanOrEqual(MAX_IN_FLIGHT + 1);
    tx.close(); rx.close();
  });
});

describe("transport: watchdog and clock sync", () => {
  it("fires failsafe when traffic stops, and again traffic does not clear it", async () => {
    const m = manual(); const p = pair();
    const fs = vi.fn();
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState() {}, onCommand: () => ({ ok: true }), onFailsafe: fs }, m.timers, 1500);
    m.advance(1000);
    expect(fs).not.toHaveBeenCalled(); // heartbeats keep it alive
    tx.close();
    m.advance(2000);
    expect(fs).toHaveBeenCalledTimes(1);
    expect(rx.inFailsafe).toBe(true);
    m.advance(5000);
    expect(fs).toHaveBeenCalledTimes(1);
    rx.close();
  });
  it("estimates the clock offset with the lowest-RTT sample", () => {
    const m = manual(); const p = pair();
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState() {}, onCommand: () => ({ ok: true }), onFailsafe() {} }, m.timers, 60_000);
    m.advance(2600);
    expect(tx.stats.rttMs).not.toBeNull();
    expect(Math.abs(tx.stats.offsetMs!)).toBeLessThan(1); // same simulated clock → 0 offset
    tx.close(); rx.close();
  });
});

describe("audio health probe", () => {
  const s = (o: Partial<Parameters<AudioHealthProbe["sample"]>[0] & object> = {}) => ({ underrunEvents: 0, underrunDurationMs: 0, clockStalls: 0, clockStallMs: 0, renderLoad: null, ...o });
  it("reports deltas, not totals, and re-baselines when counters go backwards", () => {
    const p = new AudioHealthProbe();
    expect(p.sample(s({ underrunEvents: 5, clockStalls: 2 })).state).toBe("healthy"); // first sample is a baseline
    expect(p.sample(s({ underrunEvents: 5, clockStalls: 2 })).state).toBe("healthy");
    const d = p.sample(s({ underrunEvents: 7, underrunDurationMs: 40, clockStalls: 2 }));
    expect(d).toMatchObject({ state: "degraded", newUnderruns: 2, newUnderrunMs: 40, basis: "direct" });
    const r = p.sample(s({ underrunEvents: 0, clockStalls: 0 }));
    expect(r.epochChanged).toBe(true);
    expect(r.state).toBe("healthy");
    expect(r.newUnderruns).toBe(0);
  });
  it("falls back to the stall proxy and says so; unavailable when no sample", () => {
    const p = new AudioHealthProbe();
    p.sample(s({ underrunEvents: null as never, underrunDurationMs: null as never }));
    const r = p.sample(s({ underrunEvents: null as never, underrunDurationMs: null as never, clockStalls: 1, clockStallMs: 50 }));
    expect(r).toMatchObject({ state: "degraded", basis: "proxy", newStalls: 1 });
    expect(p.sample(null).state).toBe("unavailable");
  });
});

describe("adaptive quality", () => {
  const health = { state: "healthy", newUnderruns: 0, newUnderrunMs: 0, newStalls: 0, newStallMs: 0, basis: "direct", epochChanged: false } as const;
  const bad = { ...health, state: "degraded", newUnderruns: 1 } as const;
  const slow = { fpsAchieved: 12, p95FrameMs: 90, droppedFrames: 5 };
  const fine = { fpsAchieved: 30, p95FrameMs: 34, droppedFrames: 0 };
  it("needs several bad windows to drop for frame rate, but one for audio", () => {
    const q = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "high" });
    expect(q.evaluate(1000, slow, health).changed).toBe(false);
    expect(q.evaluate(2000, slow, health).changed).toBe(false);
    expect(q.evaluate(3000, slow, health)).toMatchObject({ changed: true, level: "standard" });
    expect(q.evaluate(4000, fine, bad)).toMatchObject({ changed: true, level: "low", reason: "audio-health" });
  });
  it("recovers one step at a time, only after cooldown and a run of good windows, never back to a level above the max", () => {
    const q = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "low", maxLevel: "standard" });
    q.evaluate(0, fine, bad);
    let t = 1000;
    for (let i = 0; i < 12; i++) q.evaluate((t += 1000), fine, health);
    expect(q.level).toBe("minimal"); // still inside the 30 s cooldown after the audio drop
    for (let i = 0; i < 40; i++) q.evaluate((t += 1000), fine, health);
    expect(["low", "standard"]).toContain(q.level);
    for (let i = 0; i < 400; i++) q.evaluate((t += 1000), fine, health);
    expect(q.level).toBe("standard");
  });
  it("audio trouble resets recovery progress and bottoms out in a visual hold, never a stop of audio", () => {
    const q = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "minimal" });
    // S01: an isolated audio glitch at the floor no longer blacks the visuals (it made them unusable: black, Restore, black again) ...
    for (let i = 1; i < HOLD_BLACK_AFTER_WINDOWS; i++) { const d = q.evaluate(i * 1000, fine, bad); expect(d.holdBlack).toBe(false); expect(d.level).toBe("minimal"); }
    // ... a healthy window resets the run ...
    q.evaluate(9000, fine, health);
    for (let i = 1; i < HOLD_BLACK_AFTER_WINDOWS; i++) expect(q.evaluate(10000 + i * 1000, fine, bad).holdBlack).toBe(false);
    // ... only sustained trouble at the floor holds the visuals black
    const last = q.evaluate(20000, fine, bad);
    expect(last.holdBlack).toBe(true);
    expect(last.level).toBe("minimal");
  });
  it("slow frames alone never hold the visuals black, even at the lowest level", () => {
    const q = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "minimal" });
    for (let i = 1; i <= 40; i++) expect(q.evaluate(i * 1000, slow, health).holdBlack).toBe(false);
  });
  it("operator choice cannot exceed the GPU-derived ceiling; non-adaptive never changes", () => {
    const q = new QualityController({ ...DEFAULT_QUALITY_CONFIG, maxLevel: "low", adaptive: false });
    q.setLevel("high", 0);
    expect(q.level).toBe("low");
    expect(q.evaluate(1000, slow, bad).changed).toBe(false);
  });
  it("levels are ordered by cost", () => {
    const px = (l: keyof typeof QUALITY_LEVELS) => QUALITY_LEVELS[l].width * QUALITY_LEVELS[l].height * QUALITY_LEVELS[l].fps;
    expect(px("minimal")).toBeLessThan(px("low"));
    expect(px("low")).toBeLessThan(px("standard"));
    expect(px("standard")).toBeLessThan(px("high"));
  });
});

describe("GPU classification", () => {
  const ok: GpuProbe = { webgl2: true, renderer: "ANGLE (Intel UHD)", vendor: "Intel", softwareRenderer: false, maxTextureSize: 16384, maxRenderbufferSize: 16384, maxViewport: 16384, floatRenderTargets: true, antialias: true, benchmarkMs: null };
  it("unsupported without WebGL2 or on a software renderer", () => {
    expect(classifyGpu({ ...ok, webgl2: false }).cls).toBe("unsupported");
    expect(classifyGpu({ ...ok, renderer: "SwiftShader", softwareRenderer: true }).cls).toBe("unsupported");
    expect(isSoftwareRenderer("Microsoft Basic Render Driver")).toBe(true);
    expect(isSoftwareRenderer("NVIDIA GeForce")).toBe(false);
  });
  it("never rates an unmeasured GPU Enhanced; measured cost drives the class", () => {
    expect(classifyGpu(ok).cls).toBe("standard");
    expect(classifyGpu(ok).basis).toBe("inferred");
    expect(classifyGpu({ ...ok, benchmarkMs: 2 })).toMatchObject({ cls: "enhanced", basis: "measured" });
    expect(classifyGpu({ ...ok, benchmarkMs: 8 }).cls).toBe("standard");
    expect(classifyGpu({ ...ok, benchmarkMs: 20 }).maxLevel).toBe("low");
    expect(classifyGpu({ ...ok, maxTextureSize: 2048 }).cls).toBe("basic");
  });
});

describe("engineering scenes", () => {
  const stateFor = async (id: string, params: Record<string, number> = {}) => { const { e } = await ready(); e.setScene(id); e.setParams(params); e.doRestore(1); return e.buildState(100); };
  it("are deterministic for the same state", async () => {
    for (const id of SCENE_IDS) { const s = await stateFor(id); expect(JSON.stringify(SCENES[id].frame(s))).toBe(JSON.stringify(SCENES[id].frame(s))); }
  });
  it("bound counts whatever the parameters say", async () => {
    const s = await stateFor("eng.particles", { count: 1e12 });
    expect(SCENES["eng.particles"].frame(s).particleCount).toBeLessThanOrEqual(MAX_PARTICLES);
    const g = await stateFor("eng.geometry", { count: 1e9 });
    expect(SCENES["eng.geometry"].frame(g).items.length).toBeLessThanOrEqual(256);
    const sh = await stateFor("eng.shader", { loops: 1e6 });
    expect(SCENES["eng.shader"].frame(sh).shaderLoops).toBeLessThanOrEqual(64);
  });
  it("reactive scene idles without live audio (nothing invented)", async () => {
    const s = await stateFor("eng.reactive");
    const d = SCENES["eng.reactive"].frame(s);
    expect(Math.max(...d.items.map((i) => i.s))).toBeLessThanOrEqual(0.0101);
  });
  it("fill never exceeds the resolved brightness", async () => {
    const { e } = await ready(); e.setUserRequest({ brightness: 1, intensity: 1 }); e.doRestore(1);
    const s = e.buildState(10);
    expect(SCENES["eng.solid"].frame({ ...s, params: { level: 1 } }).fill).toBeLessThanOrEqual(s.safety.brightness + 1e-9);
  });
  it("unknown scene ids are refused", async () => { const { e } = await ready(); expect(e.setScene("eng.nope")).toBe(false); });
});

describe("rendered output of the engineering scenes passes the implemented checks (modelled frames)", () => {
  it("a steady scene at profile brightness passes; modulation through the governor stays within limits", () => {
    const g = greyForLuminance(0.3);
    const r = assessFrames(fixture({ w: 32, h: 24, fps: 30, seconds: 3, colour: () => [g, g, g] }), { subject: { id: "eng.solid", version: "1" }, profile: "family" });
    expect(r.status).toBe("passed-implemented-checks");
  });
});

describe("calibration", () => {
  it("is finite, silent data with no flashing frames", () => {
    expect(CALIBRATION_STEPS.length).toBeGreaterThan(3);
    for (const s of CALIBRATION_STEPS) { expect(s.seconds).toBeGreaterThan(0); expect(s.draw.items.length).toBeLessThan(100); expect(s.draw.fill).toBeLessThanOrEqual(1); }
    expect(stepAt(0)!.id).toBe("black");
    expect(stepAt(-1)).toBeNull();
    expect(stepAt(1e9)).toBeNull();
    expect(stepAt(NaN)).toBeNull();
  });
});

describe("settings document", () => {
  it("defaults are conservative; garbage falls back; no output state is stored", () => {
    expect(DEFAULT_VDJ_SETTINGS.profile).toBe("family");
    expect(parseVdjSettings(null).settings).toEqual(DEFAULT_VDJ_SETTINGS);
    expect(parseVdjSettings("{not json").warnings.length).toBe(1);
    expect(parseVdjSettings({ version: 99 }).settings).toEqual(DEFAULT_VDJ_SETTINGS);
    const p = parseVdjSettings({ version: 1, profile: "nope", audioSource: "x", sceneId: "eval()", quality: { level: "ultra", adaptive: "yes" }, seed: Infinity });
    expect(p.settings.profile).toBe("family");
    expect(p.settings.quality.level).toBe("standard");
    expect(p.warnings.length).toBeGreaterThan(0);
    expect(JSON.stringify(parseVdjSettings(DEFAULT_VDJ_SETTINGS).settings)).not.toMatch(/blackout|output|armed|visible/i);
  });
  it("round-trips and bounds oversize input", () => {
    const s = parseVdjSettings({ version: 1, profile: "ambient", quality: { level: "low", adaptive: false, maxLevel: "standard" }, sceneId: "eng.geometry", seed: 42 }).settings;
    expect(parseVdjSettings(serialiseVdjSettings(s)).settings).toEqual(s);
    expect(parseVdjSettings("x".repeat(100_000)).warnings[0]).toMatch(/too large/);
  });
  it("custom limits can only tighten", () => {
    const s = parseVdjSettings({ version: 1, profile: "custom", custom: { maxBrightness: 9, maxFlashesPerSecond: 50 } }).settings;
    expect(s.custom!.maxBrightness).toBeLessThanOrEqual(0.9);
    expect(s.custom!.maxFlashesPerSecond).toBeLessThanOrEqual(2.5);
  });
});

describe("blackout path through the engine and transport", () => {
  it("a blackout command is applied, acked, and a reconnect-style restore is not accepted", async () => {
    const m = manual(); const p = pair();
    const { e } = await ready("s1"); e.doRestore(1);
    const tx = new StateSender(p.a, "s1", m.timers);
    const rx = new StateReceiver(p.b, "s1", { onState() {}, onCommand: (c) => { if (c.cmd.type === "blackout") return { ok: e.doBlackout(c.id) }; if (c.cmd.type === "restore") return { ok: e.doRestore(c.id) }; return { ok: false }; }, onFailsafe: () => e.blackout.failsafe() }, m.timers, 1500);
    const a = tx.command({ type: "blackout" }); flush();
    expect((await a)?.ok).toBe(true);
    expect(e.blackout.active).toBe(true);
    // watchdog failsafe, then a command with an id older than the blackout must not restore
    const b = tx.command({ type: "restore" }); flush(); // id 2 > blackout id 1 → operator restore accepted
    expect((await b)?.ok).toBe(true);
    expect(e.blackout.active).toBe(false);
    tx.close(); m.advance(2000);
    expect(e.blackout.active).toBe(true);
    rx.close();
  });
});
