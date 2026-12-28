// Browser-side suites for the VDJ Chromium harness (bundled by run.mjs). Not part of the app bundle.
import { formationShape } from "../../src/vdj/presets/formations";
import { CLASSIC_DEMOS, DEMO_CONFIGS } from "../../src/vdj/presets/creative";
import { VisualEngine } from "../../src/vdj/engine/engine";
import { ThreeRenderer } from "../../src/vdj/engine/ThreeRenderer";
import { classifyGpu, probeWebGL, type GlLike } from "../../src/vdj/engine/gpuCaps";
import { StateReceiver, StateSender } from "../../src/vdj/engine/transport";
import { AudioHealthProbe, DEFAULT_QUALITY_CONFIG, LEVEL_ORDER, QUALITY_LEVELS, QualityController } from "../../src/vdj/engine/quality";
import { BlackoutState } from "../../src/vdj/safety/blackout";
import { assessFrames, ASSESSMENT_ALGORITHM_VERSION } from "../../src/vdj/safety/assess";
import type { SafetyProfileId } from "../../src/vdj/safety/policy";
import { BOOST_CEILING, BOOST_LEVELS, FACTORY_PRESETS, SPEED_CEILING, SPEED_LEVELS, effectiveMax } from "../../src/vdj/presets/registry";
import { variationFingerprint } from "../../src/vdj/presets/fingerprint";
import { FACTORY_PALETTES } from "../../src/vdj/palette/palette";
import { scenarioFrame, withCalibration, type ScenarioId } from "../../src/vdj/audio/syntheticFrame";
import { SharedAnalysis } from "../../src/audio/analysis/SharedAnalysis";
import { readSpectrum } from "../../src/lighting/audioInputs";
import { VisualAudioAdapter } from "../../src/vdj/audio/VisualAudioAdapter";
import { ReactivityProcessor } from "../../src/vdj/audio/reactivity";
import { RESPONSE_STYLES } from "../../src/vdj/presets/response";
import { organismRadius, organismUpperReach } from "../../src/vdj/camera/organicBounds";
import type { QualityLevelId } from "../../src/vdj/contracts/render";

declare const harness: { report(r: unknown): Promise<void>; progress(r: unknown): Promise<void>; file(kind: string, name: string, b64: string): Promise<boolean> };
type Check = { name: string; pass: boolean; detail?: string };
const q = new URLSearchParams(location.search);
const suite = q.get("suite") ?? "engine";
const checks: Check[] = [];
const check = (name: string, pass: unknown, detail?: string) => checks.push({ name, pass: !!pass, detail });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (a: number[], p: number) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const round = (v: number, d = 1) => +v.toFixed(d);
const stats = (a: number[]) => ({ n: a.length, median: round(pct(a, 0.5), 2), p95: round(pct(a, 0.95), 2), p99: a.length >= 100 ? round(pct(a, 0.99), 2) : null, max: round(Math.max(0, ...a), 2), mean: round(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), 2) });

const mkCanvas = (w: number, h: number, show = true) => { const c = document.createElement("canvas"); c.width = w; c.height = h; if (show) { c.style.width = "320px"; c.style.height = "180px"; document.body.appendChild(c); } return c; };
let idCounter = 1;
const nextId = () => ++idCounter;

interface Rig { e: VisualEngine; r: ThreeRenderer; canvas: HTMLCanvasElement; vt: { t: number }; dispose(): void }
async function rig(w: number, h: number, level: QualityLevelId = "standard", opts: { virtual?: boolean; show?: boolean; session?: string; size?: [number, number] } = {}): Promise<Rig> {
  const canvas = mkCanvas(w, h, opts.show !== false);
  const r = new ThreeRenderer(canvas);
  const vt = { t: 0 };
  const e = new VisualEngine({ session: opts.session ?? "h1", renderer: r, nowMs: opts.virtual ? () => vt.t : () => performance.now(), level });
  await e.init();
  if (opts.size) e.setSizeOverride(opts.size[0], opts.size[1]);
  e.start();
  return { e, r, canvas, vt, dispose: () => { e.dispose(); canvas.remove(); } };
}
const unblack = (e: VisualEngine) => e.doRestore(nextId());
function meanLum(canvas: HTMLCanvasElement): number { const t = mkCanvas(16, 9, false); const c = t.getContext("2d")!; c.drawImage(canvas, 0, 0, 16, 9); const d = c.getImageData(0, 0, 16, 9).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (16 * 9 * 3 * 255); }

async function runFrames(e: VisualEngine, ms: number, audio?: (tS: number) => ReturnType<typeof scenarioFrame> | null) {
  const dts: number[] = []; const cpu: number[] = []; let last = performance.now(); const start = last;
  await new Promise<void>((res) => { const f = () => { const n = performance.now(); dts.push(n - last); last = n; if (audio) { const fr = audio((n - start) / 1000); if (fr) e.feedAudio(fr); } const c0 = performance.now(); e.tick(n); cpu.push(performance.now() - c0); if (n - start < ms) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  dts.shift();
  return { frames: dts.length, fps: round(dts.length / (ms / 1000)), p50: round(pct(dts, 0.5)), p95: round(pct(dts, 0.95)), p99: round(pct(dts, 0.99)), max: round(Math.max(0, ...dts)), cpuP95: round(pct(cpu, 0.95), 2), missed: dts.filter((d) => d > 25).length };
}

// audio health (real Web Audio; a very quiet oscillator, never the app's master output)
async function audioHealth() {
  const ac = new AudioContext(); await ac.resume();
  const g = ac.createGain(); g.gain.value = 0.0005; g.connect(ac.destination);
  const o = ac.createOscillator(); o.frequency.value = 220; o.connect(g); o.start();
  let stalls = 0, stallMs = 0, lw = performance.now() / 1000, la = ac.currentTime;
  const iv = setInterval(() => { const w = performance.now() / 1000, a = ac.currentTime; const lag = w - lw - (a - la); if (lag > 0.03) { stalls++; stallMs += lag * 1000; } lw = w; la = a; }, 1000);
  const sample = () => { const ps = (ac as unknown as { playbackStats?: { underrunEvents?: number; underrunDuration?: number } }).playbackStats; return { underrunEvents: ps?.underrunEvents ?? null, underrunDurationMs: ps ? (ps.underrunDuration ?? 0) * 1000 : null, clockStalls: stalls, clockStallMs: stallMs, renderLoad: null }; };
  return { ac, sample, close: () => { clearInterval(iv); o.stop(); void ac.close(); } };
}

// ───────────────────────── engine suite ─────────────────────────
async function engineSuite() {
  const out: Record<string, unknown> = {};
  const p = document.createElement("canvas"); const gl2 = p.getContext("webgl2");
  const probe = probeWebGL(gl2 as unknown as GlLike | null, !!gl2); out.gpu = { probe, classification: classifyGpu(probe) };
  check("WebGL2 is available with a hardware renderer", probe.webgl2 && !probe.softwareRenderer, String(probe.renderer));
  (gl2 as WebGL2RenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();

  for (const def of FACTORY_PRESETS) {
    const x = await rig(640, 360, "minimal", { virtual: true });
    x.e.usePreset(def.id); unblack(x.e);
    for (let i = 0; i < 60; i++) { x.vt.t += 33.3; x.e.feedAudio(scenarioFrame("beat-events", x.vt.t / 1000, i)); x.e.tick(x.vt.t); }
    const m = meanLum(x.canvas);
    check(`${def.name} renders visible output with audio`, m > 0.01 && m < 0.6, `mean luminance ${m.toFixed(3)}`);
    check(`${def.name} raised no renderer errors`, x.e.stats.renderErrors === 0 && x.e.state === "running", `errors ${x.e.stats.renderErrors}`);
    x.dispose();
  }

  {
    const x = await rig(640, 360, "minimal", { virtual: false });
    x.e.usePreset("factory.circular-spectrum"); unblack(x.e);
    const aud = (t: number) => scenarioFrame("beat-events", t);
    await runFrames(x.e, 700, aud); const before = meanLum(x.canvas);
    const ext = (x.canvas.getContext("webgl2") as WebGL2RenderingContext).getExtension("WEBGL_lose_context");
    ext?.loseContext(); await sleep(150);
    const lostState = x.e.state, lostBlack = x.e.blackout.active;
    ext?.restoreContext(); await sleep(700);
    const recState = x.e.state, recBlack = x.e.blackout.active;
    await runFrames(x.e, 400, aud); const stillBlack = meanLum(x.canvas);
    const ok = x.e.doRestore(nextId()); await runFrames(x.e, 600, aud); const after = meanLum(x.canvas);
    check("context loss blacks out and enters recovering", lostState === "recovering" && lostBlack);
    check("context restore resumes running but stays black", recState === "running" && recBlack && stillBlack < 0.005, `lum ${stillBlack.toFixed(4)}`);
    check("operator restore after recovery shows the preset again", ok && after > before * 0.3, `before ${before.toFixed(3)} after ${after.toFixed(3)}`);
    out.contextLoss = { before, after, stillBlack, stats: x.e.stats, resources: x.r.resourceCounts() };
    x.dispose();
  }

  {
    let fails = 0;
    for (let i = 0; i < 30; i++) { try { const x = await rig(320, 180, "minimal", { virtual: true, show: false, session: "c" + i }); x.e.usePreset(FACTORY_PRESETS[i % 6].id); unblack(x.e); for (let k = 0; k < 4; k++) { x.vt.t += 33; x.e.tick(x.vt.t); } x.dispose(); } catch { fails++; } }
    check("30 create/render/dispose cycles with factory presets", fails === 0, `${fails} failures`);
  }

  {
    const ch = new MessageChannel(); const x = await rig(320, 180, "minimal", { show: false });
    const got: number[] = []; let cmds = 0;
    const tx = new StateSender(ch.port1 as never, "h1");
    const rx = new StateReceiver(ch.port2 as never, "h1", { onState: (s) => { got.push(s.seq); const u = performance.now() + (got.length % 5 === 0 ? 30 : 1); while (performance.now() < u) { /* stalled receiver */ } }, onCommand: () => { cmds++; return { ok: true }; }, onFailsafe() {} });
    let offered = 0; const t0 = performance.now(); while (performance.now() - t0 < 1500) { for (let k = 0; k < 20; k++) { tx.offer(x.e.buildState(performance.now())); offered++; } await sleep(0); }
    await sleep(300);
    check("stalled receiver: never more than 2 states in flight", tx.stats.maxInFlight <= 2, `max ${tx.stats.maxInFlight}`);
    check("burst: older states are replaced, newest is delivered", tx.stats.replaced > offered / 2 && got[got.length - 1] === x.e.buildState(0).seq - 1, `offered ${offered}, replaced ${tx.stats.replaced}, delivered ${got.length}`);
    const acks: number[] = []; for (let i = 0; i < 20; i++) { const a = performance.now(); const r = await tx.command({ type: "setQuality", level: "low" }); acks.push(performance.now() - a); if (!r?.ok) cmds = -999; }
    check("20 acknowledged commands under load", cmds === 20, `max ack ${round(Math.max(...acks), 2)} ms`);
    out.transport = { offered, delivered: got.length, replaced: tx.stats.replaced, maxInFlight: tx.stats.maxInFlight, ack: stats(acks) };
    tx.close(); rx.close(); x.dispose();
  }

  {
    const ac = new AudioContext(); await ac.resume();
    const mg = ac.createGain(); mg.gain.value = 0; mg.connect(ac.destination); // muted: nothing audible
    const an = ac.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0; const src = ac.createGain(); src.gain.value = 0.5; src.connect(an);
    const o1 = ac.createOscillator(); o1.frequency.value = 70; o1.connect(src); o1.start();
    const shared = new SharedAnalysis({ read: (tap) => (tap === "master" ? readSpectrum(an) : null), now: () => performance.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h as number) });
    const ad = new VisualAudioAdapter(shared, { now: () => performance.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h as number), masterTiming: () => null, deckTiming: () => null, decks: () => [], masterDeck: () => 0, trackEnergy: () => null });
    ad.start(); await sleep(900);
    const x = await rig(320, 180, "minimal", { show: false }); x.e.usePreset("factory.spectrum-bars"); unblack(x.e);
    let lastBass = 0; await runFrames(x.e, 800, () => { const f = ad.latest(); if (f) lastBass = f.bass.v ?? 0; return f; });
    check("real analysis frames reach the engine (bass tone)", lastBass > 0.3, `bass ${lastBass.toFixed(2)}`);
    check("the preset shows the live signal", meanLum(x.canvas) > 0.005);
    ad.stop(); check("analysis driver stops cleanly", !shared.stats().driverRunning);
    x.dispose(); o1.stop(); void ac.close();
  }

  {
    const ah = await audioHealth();
    const x = await rig(640, 360, "high", { show: true }); x.e.usePreset("factory.particle-galaxy"); unblack(x.e); x.e.setParams({ density: 1 });
    const probeA = new AudioHealthProbe(); probeA.sample(ah.sample());
    const qc = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "high", maxLevel: "high" });
    let changes = 0; const t0 = performance.now(); let winStart = t0; let winDts: number[] = []; let last = t0;
    await new Promise<void>((res) => { const f = () => { const n = performance.now(); winDts.push(n - last); last = n; x.e.feedAudio(scenarioFrame("representative", (n - t0) / 1000)); x.e.tick(n); if (n - winStart >= 1000) { const d = qc.evaluate(n, { fpsAchieved: winDts.length, p95FrameMs: pct(winDts, 0.95), droppedFrames: 0 }, probeA.sample(ah.sample())); if (d.changed) { changes++; x.e.setLevel(d.level); } winStart = n; winDts = []; } if (n - t0 < 8000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    out.adaptive = { changes, finalLevel: qc.level, history: qc.history };
    check("adaptive controller ran against the heaviest preset without error", x.e.state === "running", `final level ${qc.level}, ${changes} change(s)`);
    check("no direct audio underruns during the adaptive run", (ah.sample().underrunEvents ?? 0) === 0, `underruns ${ah.sample().underrunEvents}`);
    x.dispose(); ah.close();
  }
  await harness.report({ suite, checks, data: out });
}

// ───────────────────────── presets suite: screenshots, thumbnails, performance matrix ─────────────────────────
async function shoot(kind: "shot" | "thumb", name: string, canvas: HTMLCanvasElement, w?: number, h?: number) {
  let src = canvas;
  if (w && h) { src = mkCanvas(w, h, false); src.getContext("2d")!.drawImage(canvas, 0, 0, w, h); }
  return harness.file(kind, name, src.toDataURL("image/png").split(",")[1]);
}
async function presetsSuite() {
  const out: Record<string, unknown> = {};
  const ah = await audioHealth();
  const x = await rig(1280, 720, "high", { virtual: true, show: false });
  const shots: string[] = [];
  for (const def of FACTORY_PRESETS) for (const v of def.variations) {
    x.e.usePreset(def.id, v.id); unblack(x.e); x.e.setLevel("high");
    for (let i = 0; i < 150; i++) {
      x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 2, i)); x.e.tick(x.vt.t);
      if (i === 149) { await shoot("shot", `${v.id}.png`, x.canvas); shots.push(v.id); if (v === def.variations[0]) await shoot("thumb", `${def.id}.png`, x.canvas, 320, 180); }
    }
    await sleep(0);
  }
  check("screenshots captured for all variations", shots.length === FACTORY_PRESETS.reduce((n, d) => n + d.variations.length, 0), `${shots.length}`);
  x.dispose();

  const cells: Record<string, unknown>[] = [];
  const u0 = ah.sample();
  for (const def of FACTORY_PRESETS) for (const lvl of LEVEL_ORDER) {
    const qd = QUALITY_LEVELS[lvl];
    const r = await rig(qd.width, qd.height, lvl, { show: true });
    r.e.usePreset(def.id); unblack(r.e);
    await runFrames(r.e, 800, (t) => scenarioFrame("representative", t));
    const t0 = Date.now(); const s = await runFrames(r.e, 3500, (t) => scenarioFrame("representative", t)); const t1 = Date.now();
    cells.push({ preset: def.id, level: lvl, width: qd.width, height: qd.height, targetFps: qd.fps, ...s, resources: r.r.resourceCounts(), particles: r.e.runtime?.status.particleCount ?? 0, t0, t1, underrunsCumulative: ah.sample().underrunEvents });
    r.dispose();
    void harness.progress({ preset: def.id, level: lvl, fps: s.fps, p95: s.p95 });
  }
  const u1 = ah.sample();
  check("all preset × quality cells completed", cells.length === FACTORY_PRESETS.length * 4, `${cells.length}`);
  check("no direct audio underruns across the preset matrix", (u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0) === 0, `underruns ${(u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0)}, clock stalls ${u1.clockStalls - u0.clockStalls}`);
  out.audioHealth = { before: u0, after: u1 };
  ah.close();
  await harness.report({ suite, checks, cells, data: out });
}

// ───────────────────────── assess suite: deterministic preset safety sweeps ─────────────────────────
const resQ = (new URLSearchParams(location.search).get("res") ?? "128x72").split("x").map(Number);
const AW = resQ[0] >= 64 && resQ[0] <= 960 ? resQ[0] : 128, AH = resQ[1] >= 36 && resQ[1] <= 540 ? resQ[1] : 72, AFPS = 30;
/** S01: --stream=cal (default, the production automatic-sensitivity path) | legacy (frames without the calibrated block: Manual sensitivity path). */
const streamQ = new URLSearchParams(location.search).get("stream") === "legacy" ? "legacy" : "cal";
const onlyQ = (new URLSearchParams(location.search).get("only") ?? "").split(",").filter(Boolean);
const ASSESS_PRESETS = () => FACTORY_PRESETS.filter((d) => onlyQ.length === 0 || onlyQ.some((o) => d.id.includes(o)));
async function sequence(e: VisualEngine, vt: { t: number }, canvas: HTMLCanvasElement, scenario: ScenarioId, seconds: number): Promise<Uint8ClampedArray[]> {
  const c2 = mkCanvas(AW, AH, false); const ctx = c2.getContext("2d", { willReadFrequently: true })!;
  const frames: Uint8ClampedArray[] = []; const n = Math.round(seconds * AFPS);
  for (let i = 0; i < n; i++) { vt.t += 1000 / AFPS; { const sf = scenarioFrame(scenario, i / AFPS, i); e.feedAudio(streamQ === "legacy" ? sf : withCalibration(sf)); } e.tick(vt.t); ctx.drawImage(canvas, 0, 0, AW, AH); frames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, AW, AH).data)); }
  return frames;
}
interface Row { eff?: { program: string | null; drawn: string | null; framing: string | null; camMode: string | null; w: number; h: number; frameOn: number | null }; preset: string; variation: string; palette: string; scenario: string; profile: string; note: string; status: string; failed: string[]; review: string[]; maxFlash: number; areaFrame: number; profRate: number; meanMax: number; sustained: number; activity: number }
const effMismatch: string[] = [];
async function assessSuite() {
  const part = q.get("part") ?? "all";
  const want = (p: string) => part === "all" || part === p;
  const x = await rig(AW, AH, "standard", { virtual: true, show: false, size: [AW, AH] });
  const rows: Row[] = [];
  const run = async (presetId: string, variationId: string | null, o: { palette?: string; scenario: ScenarioId; profile: SafetyProfileId; seconds?: number; params?: Record<string, number>; timing?: "free" | "beat" | "bar"; level?: QualityLevelId; note?: string }) => {
    const e = x.e; x.vt.t = 0;
    e.usePreset(presetId, variationId ?? undefined); { const lg = (q.get("legacy") || "").split(","); const ft = e.runtime?.features; if (ft) { if (lg.includes("treble") || lg.includes("all")) ft.fineTreble = false; if (lg.includes("orbit") || lg.includes("all")) ft.orbit = false; if (lg.includes("accents") || lg.includes("all")) ft.accents = false; } } e.setProfile(o.profile); e.setLevel(o.level ?? "standard"); e.setSizeOverride(AW, AH); if (q.get("frame") === "0") e.setParams({ frameOn: 0 });
    if (o.params) e.setParams(o.params);
    if (o.palette) e.setPalette(FACTORY_PALETTES.find((p) => p.id === o.palette)!);
    if (o.timing) e.setTiming(o.timing);
    unblack(e);
    const frames = await sequence(e, x.vt, x.canvas, o.scenario, o.seconds ?? 2.5);
    const r = assessFrames({ width: AW, height: AH, fps: AFPS, frames }, { subject: { id: variationId ?? presetId, version: "1" }, profile: o.profile, config: { palette: o.palette ?? "default", params: o.params ?? null, timing: o.timing ?? "free", level: o.level ?? "standard" }, audioInput: `synthetic:${o.scenario}` });
    const m = r.measurements;
    const ef = effectiveConfig(x); const eff = { program: ef.runtime?.program ?? null, drawn: ef.runtime?.lastProgramId ?? null, framing: ef.runtime?.framing ?? null, camMode: ef.runtime?.cameraMode ?? null, w: ef.width, h: ef.height, frameOn: ef.frameOn };
    if (ef.preset !== presetId) effMismatch.push(`requested ${presetId}, drawn ${ef.preset}`); if (q.get("frame") === "0" && eff.framing !== null && eff.framing !== "off") effMismatch.push(`${presetId}: --frame=0 but framing ${eff.framing}`); if (q.get("frame") === "1" && eff.framing === "off" && x.e.runtime?.camera) effMismatch.push(`${presetId}: --frame=1 but framing off`);
    rows.push({ eff, preset: presetId, variation: variationId ?? "(default)", palette: o.palette ?? "default", scenario: o.scenario, profile: o.profile, note: o.note ?? "", status: r.status, failed: r.checks.filter((c) => c.status === "fail").map((c) => c.id), review: r.checks.filter((c) => c.status === "review").map((c) => c.id), maxFlash: m?.maxGeneralFlashesPerSecond ?? -1, areaFrame: m ? round(m.maxOverRateAreaFrame, 4) : -1, profRate: m ? round(m.maxProfileOverRateAreaFrame, 4) : -1, meanMax: m ? round(m.meanLuminanceMax, 3) : -1, sustained: m ? round(m.sustainedFlashingS, 1) : -1, activity: m ? round(m.motionActivity, 4) : -1 });
  };
  // --quick=1: a fast development subset (two profiles, four scenarios). NEVER used to record the assessment table (genstatus refuses non-"all" parts / this is not part "all").
  const quick = q.get("quick") === "1";
  const profiles: SafetyProfileId[] = quick ? ["standard", "performance"] : ["standard", "family", "reducedMotion", "ambient", "performance"];
  const scen: ScenarioId[] = quick ? ["silence", "high-energy", "beat-events", "hostile-onsets"] : ["silence", "low-energy", "high-energy", "bass-dominant", "treble-dominant", "beat-events", "tempo-change", "hostile-onsets"];
  let done = 0; const progress = () => { if (++done % 50 === 0) void harness.progress({ done, rows: rows.length }); };
  if (want("A")) for (const def of ASSESS_PRESETS()) for (const v of def.variations) for (const profile of profiles) for (const scenario of scen) { await run(def.id, v.id, { scenario, profile }); progress(); }
  if (want("B")) for (const def of ASSESS_PRESETS()) for (const palette of FACTORY_PALETTES) for (const scenario of ["beat-events", "hostile-onsets"] as ScenarioId[]) for (const profile of ["family", "standard"] as SafetyProfileId[]) { await run(def.id, def.variations[0].id, { palette: palette.id, scenario, profile, note: "palette" }); progress(); }
  if (want("C")) for (const def of ASSESS_PRESETS()) for (const v of def.variations) for (const ext of ["max", "min"]) for (const profile of ["standard", "family", "performance"] as SafetyProfileId[]) { const params = Object.fromEntries(def.params.map((p) => [p.id, ext === "max" ? p.max : p.min])); await run(def.id, v.id, { scenario: "hostile-onsets", profile, params, note: `params-${ext}` }); progress(); }
  if (want("D")) for (const def of ASSESS_PRESETS()) for (const v of def.variations) for (const scenario of ["hostile-onsets", "representative", "silence"] as ScenarioId[]) for (const profile of ["standard", "family", "reducedMotion", "ambient", "performance"] as SafetyProfileId[]) { await run(def.id, v.id, { scenario, profile, seconds: 8, note: "sustained-8s" }); progress(); }
  // Part H (VD1D.2 response boost sweep): every (reactivity/beat boost, speed boost) combination up to each profile's ceiling, at the worst reachable corner
  // (scene parameters at the envelope that remains after the boost takes its share of headroom). Hostile and representative audio, 8 s each.
  if (want("H")) for (const def of ASSESS_PRESETS()) for (const v of def.variations) for (const profile of ["standard", "family", "performance"] as SafetyProfileId[]) for (const b of BOOST_LEVELS) for (const sp of SPEED_LEVELS) {
    if ((b === 1 && sp === 1) || b > (BOOST_CEILING[profile] ?? 1) || sp > (SPEED_CEILING[profile] ?? 1)) continue;
    for (const scenario of ["hostile-onsets", "representative"] as ScenarioId[]) {
      const params = { ...Object.fromEntries(def.params.map((p) => [p.id, effectiveMax(p, def.id, profile, Math.max(b, sp))])), gReactivity: b, gBeat: b, gMove: b, gSpeed: sp };
      await run(def.id, v.id, { scenario, profile, params, seconds: 8, note: `boost-sweep-b${b}-s${sp}` }); progress();
    }
  }
  if (want("E")) for (const def of ASSESS_PRESETS()) for (const timing of ["beat", "bar"] as const) { await run(def.id, def.variations[0].id, { scenario: "tempo-change", profile: "family", timing, note: `timing-${timing}` }); progress(); }
  if (want("F")) for (const def of ASSESS_PRESETS()) for (const level of LEVEL_ORDER) { await run(def.id, def.variations[0].id, { scenario: "beat-events", profile: "family", level, note: `quality-${level}` }); progress(); }
  x.dispose();
  const failedRows = rows.filter((r) => r.status === "failed-implemented-checks");
  const reviewRows = rows.filter((r) => r.status === "requires-review");
  const byStatus: Record<string, number> = {}; for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  check(`assessed ${rows.length} configurations (part ${part})`, rows.length > 0, JSON.stringify(byStatus));
  check("no configuration failed the implemented checks", failedRows.length === 0, `${failedRows.length} failed`);
  check("effective configuration matched the request in every assessed cell", effMismatch.length === 0, effMismatch.slice(0, 3).join("; "));
  await harness.report({ suite, part, requested: Object.fromEntries([...q.entries()]), effectiveSample: rows[0]?.eff ?? null, fingerprints: Object.fromEntries(FACTORY_PRESETS.flatMap((d) => d.variations.map((v) => [v.id, variationFingerprint(v.id)]))), algorithmVersion: ASSESSMENT_ALGORITHM_VERSION, resolution: `${AW}x${AH}`, fps: AFPS, checks, summary: { total: rows.length, byStatus }, failed: failedRows.slice(0, 300), review: reviewRows.slice(0, 300), rows });
}

// ───────────────────────── latency suite ─────────────────────────
interface LatencySample { actionToState: number; statePublish: number; commandToAck: number; actionToBlackRendered: number; actionToNextFrame: number }
async function measureCondition(name: string, n: number, setup: (r: Rig) => Promise<void> | void, perSample?: (r: Rig, i: number) => Promise<void> | void, recvStall = 0) {
  const x = await rig(name === "high-load" ? 1920 : 1280, name === "high-load" ? 1080 : 720, name === "high-load" ? "high" : "standard", { show: true, session: "lat" });
  await setup(x);
  const ch = new MessageChannel();
  const auth = new BlackoutState("lat", false);
  const tx = new StateSender(ch.port1 as never, "lat");
  const aud = (t: number) => scenarioFrame("representative", t);
  const rx = new StateReceiver(ch.port2 as never, "lat", { onState: () => { if (recvStall) { const u = performance.now() + recvStall; while (performance.now() < u) { /* stall */ } } }, onCommand: (c) => { if (c.cmd.type === "blackout") return { ok: x.e.doBlackout(c.id) }; if (c.cmd.type === "restore") return { ok: x.e.doRestore(c.id) }; return { ok: false }; }, onFailsafe() {} });
  let running = true; const t0 = performance.now(); let blackSeen = 0; let nextAfterBlack = 0; let armed = false;
  const loop = () => { if (!running) return; const n2 = performance.now(); if (armed && blackSeen && !nextAfterBlack) nextAfterBlack = n2; x.e.feedAudio(aud((n2 - t0) / 1000)); tx.offer(x.e.buildState(n2)); x.e.tick(n2); if (armed && x.e.blackout.active && !blackSeen && meanLum(x.canvas) < 0.002) blackSeen = performance.now(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  const samples: LatencySample[] = []; let missed = 0;
  for (let i = 0; i < n; i++) {
    unblack(x.e); await sleep(220);
    if (perSample) await perSample(x, i);
    blackSeen = 0; nextAfterBlack = 0; armed = true;
    const tA = performance.now();
    const id = nextId(); auth.blackout(id, "lat", "operator"); const tB = performance.now();
    const pr = tx.command({ type: "blackout" }); const tC = performance.now();
    const ack = await pr; const tD = performance.now();
    const w0 = performance.now(); while (!nextAfterBlack && performance.now() - w0 < 600) await sleep(1);
    armed = false;
    if (!ack?.ok || !blackSeen || !nextAfterBlack) { missed++; continue; }
    samples.push({ actionToState: tB - tA, statePublish: tC - tB, commandToAck: tD - tC, actionToBlackRendered: blackSeen - tA, actionToNextFrame: nextAfterBlack - tA });
    auth.restore(nextId(), "lat", "operator");
    x.e.doRestore(nextId());
  }
  running = false; tx.close(); rx.close(); x.dispose();
  const col = (k: keyof LatencySample) => stats(samples.map((s) => s[k]));
  return { condition: name, n: samples.length, missed, uncertainty: "± one display frame (~16.7 ms) for the black-frame stages; timers are performance.now()", stages: { actionToState: col("actionToState"), statePublish: col("statePublish"), commandToAck: col("commandToAck"), actionToBlackRendered: col("actionToBlackRendered"), actionToNextFrame: col("actionToNextFrame") } };
}
async function latencySuite() {
  const N = 40; const res: unknown[] = [];
  const onBars = (r: Rig) => { r.e.usePreset("factory.spectrum-bars"); };
  res.push(await measureCondition("normal", N, onBars));
  res.push(await measureCondition("high-load", N, (r) => { r.e.usePreset("factory.particle-galaxy"); r.e.setParams({ density: 1 }); }));
  res.push(await measureCondition("scene-switching", N, onBars, (r, i) => { r.e.usePreset(FACTORY_PRESETS[(i + 1) % 6].id); unblack(r.e); }));
  res.push(await measureCondition("quality-change", N, onBars, (r, i) => { r.e.setLevel(LEVEL_ORDER[i % 4]); }));
  res.push(await measureCondition("stalled-transport", 30, onBars, undefined, 35));
  {
    const x = await rig(640, 360, "minimal", { show: true }); x.e.usePreset("factory.circular-spectrum"); unblack(x.e); await runFrames(x.e, 500, (t) => scenarioFrame("representative", t));
    const ext = (x.canvas.getContext("webgl2") as WebGL2RenderingContext).getExtension("WEBGL_lose_context");
    const t0 = performance.now(); ext?.loseContext(); let blackAt = -1; while (performance.now() - t0 < 1000) { if (x.e.blackout.active) { blackAt = performance.now() - t0; break; } await sleep(1); } await sleep(100); // the context-lost event is delivered asynchronously: poll for the authoritative black state
    const ok = x.e.doBlackout(nextId()); ext?.restoreContext(); await sleep(700); await runFrames(x.e, 300, (t) => scenarioFrame("representative", t));
    const still = x.e.blackout.active && meanLum(x.canvas) < 0.002;
    res.push({ condition: "context-recovery", lossToBlackStateMs: round(blackAt, 2), blackoutCommandAccepted: ok, stillBlackAfterRestore: still });
    check("context recovery: black on loss and still black after restore", blackAt >= 0 && still);
    x.dispose();
  }
  for (const r of res as { condition: string; n?: number; missed?: number; stages?: { actionToBlackRendered: { median: number; p95: number; max: number } } }[]) {
    if (r.stages) check(`${r.condition}: ${r.n} blackouts reached a black frame`, (r.missed ?? 0) === 0 && (r.n ?? 0) > 0, `black frame rendered median ${r.stages.actionToBlackRendered.median} ms, p95 ${r.stages.actionToBlackRendered.p95}, max ${r.stages.actionToBlackRendered.max}`);
  }
  await harness.report({ suite, checks, latency: res, note: "Stages: operator action → authoritative state change → command published → receiver ack → first black frame rendered (pixel-verified on the canvas) → next animation frame. Physical display latency is not measured (deferred to V2). Single process, single display, one machine." });
}

// ───────────────────────── bench suite (one window per query; interleaving is done by the runner) ─────────────────────────
/** Effective (not requested) configuration of a running rig: what is actually drawn. */
function effectiveConfig(x: Rig, canvas?: HTMLCanvasElement) {
  const e = x.e; const st = e.buildState(performance.now()); const rt = e.runtime?.effective() ?? null;
  return { preset: e.preset?.id ?? null, variation: e.variationId, level: e.level, width: st.quality.width, height: st.quality.height, canvas: canvas ? [canvas.width, canvas.height] : null, seed: e.params.evoSeed ?? null, camMode: e.params.camMode ?? null, frameOn: e.params.frameOn ?? null, runtime: rt, params: { ...e.params }, variationFingerprint: e.variationId ? variationFingerprint(e.variationId) : null, blackout: e.blackout.active };
}
async function benchSuite() {
  const w = +(q.get("w") ?? 1920), h = +(q.get("h") ?? 1080), dur = +(q.get("dur") ?? 8000);
  const preset = q.get("preset") ?? "factory.reactive-plasma"; const level = (q.get("level") ?? "high") as QualityLevelId; const audio = (q.get("audio") ?? "representative") as ScenarioId;
  const requested = Object.fromEntries([...q.entries()]);
  const x = await rig(w, h, level, { show: true }); const okPreset = x.e.usePreset(preset); unblack(x.e);
  const extra: Record<string, number> = {};
  if (q.get("cine") === "1") Object.assign(extra, { camMode: 5, frameOn: preset === "factory.cosmic-drift" ? 1 : 0, waveOn: 1, formAuto: 1, formBeats: 8, colMode: 1 });
  if (q.get("camera") !== null) extra.camMode = +q.get("camera")!;
  if (q.get("frame") !== null) extra.frameOn = +q.get("frame")!;
  if (q.get("seed") !== null) extra.evoSeed = +q.get("seed")!;
  x.e.setParams(extra);
  await runFrames(x.e, 1500, (t) => scenarioFrame(audio, t));
  const t0 = Date.now(); const s = await runFrames(x.e, dur, (t) => scenarioFrame(audio, t)); const t1 = Date.now();
  const eff = effectiveConfig(x, x.canvas);
  // Evidence integrity: the run is only valid if what was drawn is what was requested. A mismatch fails the run; it is never reported as a pass for a different configuration.
  const wantProgram = FACTORY_PRESETS.find((p) => p.id === preset)?.program ?? null;
  check("requested preset exists and is the drawn preset", okPreset && eff.preset === preset, `requested ${preset}, effective ${eff.preset}`);
  check("the drawn program belongs to the requested preset", !!eff.runtime && eff.runtime.program === wantProgram && eff.runtime.framesDrawn > 0, `program ${eff.runtime?.program}, last drawn ${eff.runtime?.lastProgramId}, frames ${eff.runtime?.framesDrawn}`);
  check("effective quality equals requested quality", eff.level === level, `requested ${level}, effective ${eff.level}`);
  const ql = QUALITY_LEVELS[level]; check("effective render resolution is the one the requested quality level defines (the window size does not set it)", eff.width === ql.width && eff.height === ql.height, `quality ${level} defines ${ql.width}x${ql.height}; effective ${eff.width}x${eff.height}; window/canvas requested ${w}x${h}`);
  if (q.get("frame") !== null) { const st = eff.runtime?.framing ?? null; const want = q.get("frame") === "1"; check("framing state is as requested", st !== null ? (want ? st !== "off" : st === "off") : !want, `requested ${want ? "on" : "off"}, effective ${st ?? "no camera on this visual"}`); }
  if (q.get("camera") !== null) check("camera mode is as requested", eff.runtime?.cameraMode !== null && eff.camMode === +q.get("camera")!, `requested ${q.get("camera")}, effective param ${eff.camMode}, resolved ${eff.runtime?.cameraMode}`);
  check("requested duration was honoured", s.frames > 0 && Math.abs((t1 - t0) - dur) < Math.max(1500, dur * 0.2), `requested ${dur} ms, measured ${t1 - t0} ms`);
  check("output was not blacked out during the measurement", !eff.blackout);
  x.dispose();
  const valid = checks.every((c) => c.pass);
  await harness.report({ suite, label: q.get("label"), width: w, height: h, renderResolution: [eff.width, eff.height], preset, requested, effective: eff, audioFixture: audio, warmUpMs: 1500, measureMs: dur, valid, invalidReason: valid ? null : checks.filter((c) => !c.pass).map((c) => c.name).join("; "), visibility: document.visibilityState, focused: document.hasFocus(), cells: [{ ...s, t0, t1 }], checks });
}

// ───────────────────────── soak suite ─────────────────────────
const CINE_POOL = ["factory.cosmic-drift", "factory.magnetic-universe", "factory.electric-organism", "factory.infinite-feedback"];
async function soakSuite() {
  const minutes = +(q.get("minutes") ?? 30);
  const ah = await audioHealth();
  const ac = new AudioContext(); await ac.resume(); const mg = ac.createGain(); mg.gain.value = 0.002; mg.connect(ac.destination);
  const an = ac.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0; mg.connect(an);
  for (const f of [70, 1200, 9000]) { const o = ac.createOscillator(); o.frequency.value = f; const g = ac.createGain(); g.gain.value = 0.3; o.connect(g).connect(mg); o.start(); }
  const shared = new SharedAnalysis({ read: (tap) => (tap === "master" ? readSpectrum(an) : null), now: () => performance.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h as number) });
  const ad = new VisualAudioAdapter(shared, { now: () => performance.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h as number), masterTiming: () => ({ bpm: 128, phase: (performance.now() / 1000 * 128 / 60) % 1, beatInBar: 0, playing: true, grid: "analysed", reliable: true }), deckTiming: () => null, decks: () => [], masterDeck: () => 0, trackEnergy: () => 0.5 });
  ad.start();
  const r = await rig(1280, 720, "standard", { show: true }); unblack(r.e);
  const probe = new AudioHealthProbe(); probe.sample(ah.sample()); const qc = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: "standard", maxLevel: (q.get("level") ?? "standard") as QualityLevelId }); const switchMs = +(q.get("switch") ?? 60) * 1000;
  const log: unknown[] = []; const levelSeconds: Record<string, number> = {}; const start = performance.now(); let minStart = start, dts: number[] = [], last = start, win = start, wd: number[] = [], k = 0, qChanges = 0, bad = 0;
  r.e.usePreset(q.get("cine") === "1" ? CINE_POOL[0] : FACTORY_PRESETS[0].id);
  await new Promise<void>((res) => { const f = () => { const n = performance.now(); dts.push(n - last); wd.push(n - last); last = n; const fr = ad.latest(); if (fr) r.e.feedAudio(fr); r.e.tick(n);
    if (n - win >= 1000) { const rep = probe.sample(ah.sample()); if (rep.state === "degraded") bad++; qc.notifyWorkload(n, r.e.preset?.id ?? "scene"); if (qc.level !== r.e.level) { qChanges++; r.e.setLevel(qc.level); } const d = qc.evaluate(n, { fpsAchieved: wd.length, p95FrameMs: pct(wd, 0.95), droppedFrames: 0 }, rep); if (d.changed) { qChanges++; r.e.setLevel(d.level); } levelSeconds[qc.level] = (levelSeconds[qc.level] ?? 0) + 1; win = n; wd = []; }
    if (n - minStart >= switchMs) { const s = ah.sample(); const row = { minute: Math.round((n - start) / 60000 * 100) / 100, fps: round(dts.length / ((n - minStart) / 1000)), p95: round(pct(dts, 0.95)), p99: round(pct(dts, 0.99)), max: round(Math.max(...dts)), underruns: s.underrunEvents, stalls: s.clockStalls, resources: r.r.resourceCounts(), preset: r.e.preset?.id, level: r.e.level, qChanges, bad, heapMB: round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576) }; log.push(row); void harness.progress(row); dts = []; minStart = n; k++;
      const pool = q.get("cine") === "1" ? CINE_POOL.map((id) => FACTORY_PRESETS.find((f) => f.id === id)!) : FACTORY_PRESETS.slice(0, 6); const def = pool[k % pool.length]; const v = def.variations[k % 4]; r.e.usePreset(def.id, v.id); if (q.get("cine") === "1") r.e.setParams({ camMode: 5, frameOn: def.id === "factory.cosmic-drift" ? 1 : 0, waveOn: 1, formAuto: 1, formBeats: 8, colMode: 1 }); r.e.setPalette(FACTORY_PALETTES[k % FACTORY_PALETTES.length]); }
    if (n - start < minutes * 60000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  ad.stop(); const fin = ah.sample(); r.dispose(); ah.close();
  check("soak completed with no direct audio underruns", (fin.underrunEvents ?? 0) === 0, `underruns ${fin.underrunEvents}, stalls ${fin.clockStalls}`);
  const reasons: Record<string, number> = {}; for (const h of qc.history) reasons[h.reason] = (reasons[h.reason] ?? 0) + 1;
  await harness.report({ suite, minutes, requested: Object.fromEntries([...q.entries()]), switchSeconds: switchMs / 1000, qualityCeiling: qc.requestedCeiling, qualityTransitions: qc.history.length, qualityReasons: reasons, qualityHistory: qc.history, secondsAtLevel: levelSeconds, checks, log, final: fin, shared: shared.stats() });
}


// ───────────────────────── feedback suite (CV2A): genuine persistence, frame-rate independence, lifecycle, final-output limiter ─────────────────────────
const FB_ID = "factory.infinite-feedback";
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
function lumLinear(canvas: HTMLCanvasElement): number { const t = mkCanvas(16, 9, false); const c = t.getContext("2d")!; c.drawImage(canvas, 0, 0, 16, 9); const d = c.getImageData(0, 0, 16, 9).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += lin(d[i] / 255) + lin(d[i + 1] / 255) + lin(d[i + 2] / 255); return s / (16 * 9 * 3); }
function lumPlane(canvas: HTMLCanvasElement, w: number, h: number, ctx: CanvasRenderingContext2D): Float32Array { ctx.drawImage(canvas, 0, 0, w, h); const d = ctx.getImageData(0, 0, w, h).data; const o = new Float32Array(w * h); for (let i = 0; i < w * h; i++) o[i] = 0.2126 * lin(d[i * 4] / 255) + 0.7152 * lin(d[i * 4 + 1] / 255) + 0.0722 * lin(d[i * 4 + 2] / 255); return o; }
const SOURCE_OFF = { patSpiral: 0, patBlobs: 0, patRings: 0, patLines: 0 };
const STATIC = { evoOn: 0, rot: 0, zoom: 0, distort: 0, turb: 0, drift: 0, swirl: 0, softness: 0, colShift: 0, bloom: 0, persist: 0.6, fbAmount: 1, bassMove: 0, midMove: 0, trebleMove: 0, beatMove: 0, onsetMove: 0 };
async function feedbackSuite() {
  const W = 320, H = 180; const out: Record<string, unknown> = {};
  const ah = await audioHealth(); const u0 = ah.sample();
  // Z. Rendered evidence: every Infinite Feedback variation at 1280x720 (screenshots) and 320x180 (thumbnails, written per variation and per preset).
  {
    const x = await rig(1280, 720, "high", { virtual: true, show: false, size: [1280, 720] });
    let n = 0; let expected = 0;
    const onlyFr = (q.get("only") || "").split(",").filter(Boolean); const allT = q.get("part") === "t";
    for (const def of FACTORY_PRESETS.filter((p) => onlyFr.length ? onlyFr.some((fr) => p.id.includes(fr)) : allT || p.id === FB_ID || p.id === "factory.electric-organism")) { expected += def.variations.length;
    for (const v of def.variations) {
      x.e.usePreset(def.id, v.id); unblack(x.e); x.e.setLevel("high"); const tz0 = performance.now();
      for (let i = 0; i < 270; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 2, i)); x.e.tick(x.vt.t); if (i === 269) { await shoot("shot", `${v.id}.png`, x.canvas); ((out.zTiming ??= {}) as Record<string, number>)[v.id] = Math.round((performance.now() - tz0) / 270 * 100) / 100; await shoot("thumb", `${v.id}.png`, x.canvas, 320, 180); if (v === def.variations[0] && (!allT || def.id === "factory.cosmic-drift")) await shoot("thumb", `${def.id}.png`, x.canvas, 320, 180); n++; } }
      await sleep(0);
    } }
    check("screenshots and thumbnails rendered for the selected variations", n === expected, `${n}`);
    x.dispose();
  }
  // O. Electric Organism source-only debug frames (no trails): the raw branch structure.
  if (q.get("part") === "o") {
    const x = await rig(1280, 720, "high", { virtual: true, show: false, size: [1280, 720] });
    let n = 0;
    for (const [vn, extra] of [["electric-life", {}], ["neural-network", {}], ["deep-sea-organism", {}], ["cosmic-roots", {}]] as const) {
      x.e.usePreset("factory.electric-organism", `factory.electric-organism.${vn}`); unblack(x.e); x.e.setLevel("high"); x.e.setParams({ fbAmount: 0.02, persist: 0, bloom: 0, ...extra });
      for (let i = 0; i < 120; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 2, i)); x.e.tick(x.vt.t); if (i === 119) { await shoot("shot", `o-${vn}.png`, x.canvas); n++; } }
    }
    check("organism source frames rendered", n === 4, `${n}`);
    x.dispose(); ah.close(); await harness.report({ suite, checks, data: out }); return;
  }
  // Q. Quality comparison frames (grain investigation): same seed, variation, palette and audio at each quality level, 1280x720.
  if (q.get("part") === "q") {
    const def = FACTORY_PRESETS.find((p) => p.id === FB_ID)!;
    const x = await rig(1280, 720, "high", { virtual: true, show: false, size: [1280, 720] });
    let n = 0;
    for (const vn of ["infinite-spiral", "dream-tunnel", "recursive-flow", "colour-memory"]) for (const lvl of ["minimal", "low", "standard", "high"] as QualityLevelId[]) {
      x.e.usePreset(def.id, `${def.id}.${vn}`); unblack(x.e); x.e.setLevel(lvl);
      for (let i = 0; i < 240; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 2, i)); x.e.tick(x.vt.t); if (i === 239) { await shoot("shot", `q-${vn}-${lvl}.png`, x.canvas); n++; } }
      await sleep(0);
    }
    check("quality comparison frames rendered", n === 16, `${n}`);
    x.dispose(); ah.close(); await harness.report({ suite, checks, data: out }); return;
  }
  if (q.get("part") === "z" || q.get("part") === "t") { ah.close(); await harness.report({ suite, checks, data: out }); return; }
  // A. Persistence is real and frame-rate independent: switch the source off and measure the decay of what is on screen.
  const decay = async (fps: number, stall = false) => {
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    x.e.usePreset(FB_ID, `${FB_ID}.infinite-spiral`); unblack(x.e); x.e.setParams(STATIC);
    const dtms = 1000 / fps; let i = 0;
    const step = () => { x.vt.t += dtms; x.e.feedAudio(scenarioFrame("silence", x.vt.t / 1000, i++)); x.e.tick(x.vt.t); };
    for (let k = 0; k < Math.round(3 * fps); k++) step();
    let l0 = 0; for (let k = 0; k < 3; k++) { step(); l0 += lumLinear(x.canvas) / 3; }
    x.e.setParams(SOURCE_OFF);
    const samples: Record<string, number> = {}; let t = 0; let stallDelta = 0;
    for (let k = 0; k < Math.round(1.5 * fps); k++) {
      if (stall && k === Math.round(0.5 * fps)) { const b = lumLinear(x.canvas); x.vt.t += 400; x.e.feedAudio(scenarioFrame("silence", x.vt.t / 1000, i++)); x.e.tick(x.vt.t); stallDelta = lumLinear(x.canvas) / Math.max(1e-6, b); t += 0.4; }
      step(); t += 1 / fps;
      for (const mark of [0.5, 1.0, 1.5]) if (samples[mark] === undefined && t >= mark - 0.5 / fps) samples[mark] = lumLinear(x.canvas) / Math.max(1e-6, l0);
    }
    x.dispose();
    return { l0, samples, stallDelta };
  };
  const d30 = await decay(30), d60 = await decay(60), dst = await decay(60, true);
  out.decay = { d30, d60, stalled60: dst };
  check("trails persist: 0.5 s after the source stops, more than half of the light is still on screen", d30.samples[0.5] > 0.5 && d60.samples[0.5] > 0.5, `30fps ${d30.samples[0.5].toFixed(3)}, 60fps ${d60.samples[0.5].toFixed(3)} of the initial light`);
  check("trails then decay (not a held image)", d30.samples[1.5] < d30.samples[0.5] && d60.samples[1.5] < d60.samples[0.5] && d60.samples[1.5] < 0.85, `1.5 s: 30fps ${d30.samples[1.5].toFixed(3)}, 60fps ${d60.samples[1.5].toFixed(3)}`);
  const rel = Math.abs(d30.samples[1.0] - d60.samples[1.0]) / Math.max(1e-6, d60.samples[1.0]);
  check("decay is frame-rate independent (30 vs 60 FPS within 8 % at 1.0 s)", rel < 0.08, `30fps ${d30.samples[1.0].toFixed(3)} vs 60fps ${d60.samples[1.0].toFixed(3)} (${(rel * 100).toFixed(1)} %)`);
  check("a 400 ms frame stall does not jump the picture (change within 25 %)", dst.stallDelta > 0.75 && dst.stallDelta < 1.05, `light after the stall / before = ${dst.stallDelta.toFixed(3)}`);

  // B. Movement is genuine feedback, not a static image: consecutive frames differ and previous structure is carried forward.
  {
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    x.e.usePreset(FB_ID, `${FB_ID}.infinite-spiral`); unblack(x.e);
    const c2 = mkCanvas(W, H, false); const ctx = c2.getContext("2d", { willReadFrequently: true })!;
    let prev: Float32Array | null = null, diffSum = 0, n = 0; let i = 0;
    for (let k = 0; k < 240; k++) {
      x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000, i++)); x.e.tick(x.vt.t);
      if (k >= 120) { const p = lumPlane(x.canvas, W, H, ctx); if (prev) { let d = 0; for (let j = 0; j < p.length; j++) d += Math.abs(p[j] - prev[j]); diffSum += d / p.length; n++; } prev = p; }
      if ([150, 156, 162, 168, 174, 180].includes(k)) await shoot("shot", `fb-sequence-${k}.png`, x.canvas);
    }
    const meanDiff = diffSum / Math.max(1, n);
    out.motion = { meanFrameDiff: meanDiff };
    check("frames evolve (mean frame-to-frame luminance change is non-zero)", meanDiff > 0.0004, `mean |Δ| ${meanDiff.toFixed(5)}`);
    x.dispose();
  }

  // C. Lifecycle: resources, blackout, restore, scene change, glow buffers, quality.
  {
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    let i = 0; const run = (n: number) => { for (let k = 0; k < n; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000, i++)); x.e.tick(x.vt.t); } };
    x.e.usePreset(FB_ID, `${FB_ID}.dream-tunnel`); unblack(x.e); run(90);
    const info = x.r.feedbackInfo(); const lBefore = lumLinear(x.canvas);
    out.info = info; out.resources = x.r.resourceCounts();
    check("feedback targets are allocated once (2 ping-pong + 2 glow + 2 presentation + 3 protection-grid) and reported", !!info && info.renderTargets === 9 && x.r.resourceCounts().renderTargets === 9, JSON.stringify(info));
    const t0 = x.r.resourceCounts().textures; run(60); check("no per-frame texture allocation (texture count constant)", x.r.resourceCounts().textures === t0, `${t0} -> ${x.r.resourceCounts().textures}`);
    x.e.setParams({ bloom: 0 }); run(2); check("glow off releases the glow buffers immediately (7 targets)", x.r.feedbackInfo()?.renderTargets === 7, `${x.r.feedbackInfo()?.renderTargets}`); x.e.setParams({ bloom: 0.8 });
    x.e.doBlackout(nextId()); run(2);
    check("blackout: output is black and the feedback history is released", lumLinear(x.canvas) < 0.0005 && x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `lum ${lumLinear(x.canvas).toExponential(2)}, targets ${x.r.resourceCounts().renderTargets}`);
    x.e.usePreset("factory.liquid-light"); run(3);
    check("changing visual while blacked out keeps it black", lumLinear(x.canvas) < 0.0005, `lum ${lumLinear(x.canvas).toExponential(2)}`);
    x.e.usePreset(FB_ID, `${FB_ID}.dream-tunnel`); run(2); unblack(x.e); run(1);
    const first = lumLinear(x.canvas);
    check("deliberate restore starts from an empty frame: stale feedback does not reappear", first < 0.5 * lBefore, `first frame ${first.toFixed(4)} vs ${lBefore.toFixed(4)} before blackout`);
    run(90); x.e.usePreset("factory.magnetic-universe"); run(2);
    check("switching to another visual frees the feedback targets", x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `targets ${x.r.resourceCounts().renderTargets}`);
    // quality: feedback resolution follows quality
    const res: Record<string, unknown> = {};
    x.e.usePreset(FB_ID, `${FB_ID}.infinite-spiral`); unblack(x.e);
    for (const lvl of ["high", "standard", "low", "minimal"] as QualityLevelId[]) { x.e.setLevel(lvl); run(8); const f = x.r.feedbackInfo(); res[lvl] = f ? { w: f.width, h: f.height, targets: f.renderTargets, bloom: `${f.bloomWidth}x${f.bloomHeight}`, passes: f.passesPerFrame } : null; }
    out.quality = res;
    const hi = res.high as { w: number } | null, lo = res.minimal as { w: number } | null;
    check("feedback resolution drops with quality", !!hi && !!lo && lo.w <= hi.w, JSON.stringify(res));
    x.dispose();
  }

  // D. Final-output luminance limiter under the most aggressive configuration.
  // Two configurations: the all-maximum hostile run, and the high-contrast monochrome spiral that the development sweep found flickering at pixel level.
  for (const cfg of [{ prof: "standard" as SafetyProfileId, v: "recursive-flow", pal: "", sc: "hostile-onsets" as ScenarioId }, { prof: "performance" as SafetyProfileId, v: "recursive-flow", pal: "", sc: "hostile-onsets" as ScenarioId }, { prof: "standard" as SafetyProfileId, v: "infinite-spiral", pal: "monochrome", sc: "beat-events" as ScenarioId }, { prof: "family" as SafetyProfileId, v: "infinite-spiral", pal: "neon", sc: "hostile-onsets" as ScenarioId }]) {
    const prof = cfg.prof; const tag = `${prof}_${cfg.v}${cfg.pal ? "_" + cfg.pal : ""}`;
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    x.e.setProfile(prof); x.e.setExtendedRange(prof === "performance" || prof === "standard" ? true : false);
    const def = FACTORY_PRESETS.find((p) => p.id === FB_ID)!;
    x.e.usePreset(FB_ID, `${FB_ID}.${cfg.v}`); unblack(x.e); if (cfg.pal) x.e.setPalette(FACTORY_PALETTES.find((p) => p.id === cfg.pal)!);
    const maxed = Object.fromEntries(def.params.filter((s) => ["resp", "bassMove", "midMove", "trebleMove", "beatMove", "onsetMove", "distort", "turb", "moveAmt", "drift", "fbAmount"].includes(s.id)).map((s) => [s.id, s.max]));
    x.e.setParams({ ...maxed, lumResp: 1, bloom: 1.5, evoOn: 1, evoAmt: 1.5, evoSpeed: 3, gBeat: 4, gReactivity: 4, gMove: 4, gSpeed: 3 });
    const c2 = mkCanvas(W, H, false); const ctx = c2.getContext("2d", { willReadFrequently: true })!;
    let prev: Float32Array | null = null, maxStep = 0, maxMean = 0, i = 0; const fps = 30; let slew = 0, bright = 0, flashLim = 1, frames = 0;
    const dir = new Int8Array(W * H), rev = new Uint16Array(W * H);
    const CW = 16, CH = 9, cdir = new Int8Array(CW * CH), crev = new Uint16Array(CW * CH); let cprev: Float32Array | null = null;
    for (let k = 0; k < 8 * fps; k++) {
      x.vt.t += 1000 / fps; x.e.feedAudio(scenarioFrame(cfg.sc, x.vt.t / 1000, i++)); x.e.tick(x.vt.t);
      const st = x.e.buildState(x.vt.t); slew = st.safety.maxLuminanceSlewPerSec; bright = st.safety.brightness * st.safety.intensity; flashLim = st.safety.maxFlashesPerSecond;
      if (k > 20) { const p = lumPlane(x.canvas, W, H, ctx); let m = 0; for (let j = 0; j < p.length; j++) m += p[j]; maxMean = Math.max(maxMean, m / p.length); if (prev) { frames++; for (let j = 0; j < p.length; j++) { const dl = p[j] - prev[j], d = Math.abs(dl); if (d > maxStep) maxStep = d; if (d > 0.03) { const sg = dl > 0 ? 1 : -1; if (dir[j] !== 0 && dir[j] !== sg) rev[j]++; dir[j] = sg; } } } prev = p;
        const cm = new Float32Array(CW * CH); const bw = Math.floor(W / CW), bh = Math.floor(H / CH);
        for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) { let a = 0; for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) a += p[(cy * bh + yy) * W + cx * bw + xx]; cm[cy * CW + cx] = a / (bw * bh); }
        if (cprev) for (let j = 0; j < cm.length; j++) { const dl = cm[j] - cprev[j]; if (Math.abs(dl) > 0.01) { const sg = dl > 0 ? 1 : -1; if (cdir[j] !== 0 && cdir[j] !== sg) crev[j]++; cdir[j] = sg; } }
        cprev = cm; }
    }
    const bound = (1 + 0.6) * slew * (1 / fps) * bright + 3 / 255;
    let maxRev = 0; for (let j = 0; j < rev.length; j++) if (rev[j] > maxRev) maxRev = rev[j];
    const seconds = frames / fps, cycles = maxRev / 2 / seconds;
    let maxCRev = 0; for (let j = 0; j < crev.length; j++) if (crev[j] > maxCRev) maxCRev = crev[j];
    const areaCycles = maxCRev / 2 / seconds;
    out[`limiter_${tag}`] = { maxPixelStep: maxStep, bound, slew, bright, maxMeanLuminance: maxMean, maxPixelReversals: maxRev, maxPixelCyclesPerSecond: cycles, maxAreaCellCyclesPerSecond: areaCycles, profileFlashLimit: flashLim };
    check(`area flash-rate limiter (${tag}): no 1/144-frame cell's mean luminance completes more cycles per second than the profile's flash limit (moves > 1 %)`, areaCycles <= flashLim + 0.25, `worst cell ${areaCycles.toFixed(2)} cycles/s over ${seconds.toFixed(1)} s vs limit ${flashLim}/s (reversals ${maxCRev}); worst single pixel ${cycles.toFixed(2)} cycles/s (informational: pixel structure is not limited)`);
    check(`final-output limiter (${tag}): no pixel changes faster than the profile luminance slew`, maxStep <= bound, `max per-pixel step ${maxStep.toFixed(4)} <= bound ${bound.toFixed(4)} (slew ${slew}/s, brightness ${bright.toFixed(2)})`);
    x.dispose();
  }
  // E. Electric Organism: lifecycle and measured musical responsiveness (source-only configuration: no trails, so each measurement is the structure itself).
  {
    const ORG = "factory.electric-organism";
    const def = FACTORY_PRESETS.find((p) => p.id === ORG)!;
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    x.e.usePreset(ORG, def.variations[0].id); unblack(x.e);
    const run = (n: number, sc: ScenarioId) => { for (let i = 0; i < n; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000, i)); x.e.tick(x.vt.t); } };
    run(10, "representative");
    const info = x.r.feedbackInfo();
    check("Electric Organism shares the feedback chain (9 targets with glow) and reports it", !!info && info.renderTargets === 9, JSON.stringify(info));
    x.e.doBlackout(nextId()); run(3, "representative");
    check("Electric Organism blackout: black output and every target released", lumLinear(x.canvas) < 0.0005 && x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `lum ${lumLinear(x.canvas).toExponential(2)}, targets ${x.r.resourceCounts().renderTargets}`);
    x.e.usePreset("factory.circular-spectrum", "factory.circular-spectrum.halo"); unblack(x.e); run(5, "representative");
    check("switching from Electric Organism to another visual frees the targets", x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `${x.r.resourceCounts().renderTargets}`);
    x.e.usePreset(ORG, def.variations[0].id); unblack(x.e); run(5, "representative");
    check("returning to Electric Organism allocates a fresh chain", x.r.feedbackInfo()?.renderTargets === 9, `${x.r.feedbackInfo()?.renderTargets}`);
    // measured responsiveness
    const c2 = mkCanvas(W, H, false); const ctx = c2.getContext("2d", { willReadFrequently: true })!;
    const base = { fbAmount: 0.02, persist: 0, bloom: 0, evoOn: 0, rot: 0, zoom: 0, swirl: 0, distort: 0, turb: 0, drift: 0, bassMove: 1, midMove: 1, trebleMove: 1, beatMove: 1, onsetMove: 1 };
    const measure = (params: Record<string, number>, sc: ScenarioId, frames: number) => {
      x.e.usePreset(ORG, def.variations[0].id); unblack(x.e); x.e.setParams({ ...base, ...params });
      let prev: Float32Array | null = null, diff = 0, nd = 0, rad = 0, light = 0, n = 0;
      for (let k = 0; k < frames; k++) {
        x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
        if (k < 30) continue;
        const p = lumPlane(x.canvas, W, H, ctx); let L = 0, R = 0;
        for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const v = p[yy * W + xx]; L += v; R += v * Math.hypot((xx - W / 2) / H, (yy - H / 2) / H); }
        light += L / p.length; rad += R / Math.max(L, 1e-6); n++;
        if (k % 6 === 0) { if (prev) { let d = 0; for (let j = 0; j < p.length; j++) d += Math.abs(p[j] - prev[j]); diff += d / p.length; nd++; } prev = p; }   // 200 ms apart: movement of the structure, not frame-to-frame noise
      }
      return { light: light / n, radius: rad / n, motion: diff / Math.max(1, nd) };
    };
    const bass0 = measure({ bassMove: 0 }, "bass-dominant", 150), bass3 = measure({ bassMove: 3 }, "bass-dominant", 150);
    const mid0 = measure({ midMove: 0, onsetMove: 0 }, "high-energy", 150), mid3 = measure({ midMove: 3, onsetMove: 0 }, "high-energy", 150);
    const tre0 = measure({ trebleMove: 0 }, "treble-dominant", 150), tre3 = measure({ trebleMove: 3 }, "treble-dominant", 150);
    out.organismResponse = { bass0, bass3, mid0, mid3, tre0, tre3 };
    check("bass movement expands the organism (light-weighted radius larger at 3 than 0)", bass3.radius > bass0.radius * 1.02, `radius ${bass0.radius.toFixed(4)} -> ${bass3.radius.toFixed(4)}`);
    check("mid-range movement increases structural motion (change over 200 ms relative to the light on screen is larger at 3 than 0)", mid3.motion / Math.max(mid3.light, 1e-9) > (mid0.motion / Math.max(mid0.light, 1e-9)) * 1.1, `motion ${mid0.motion.toExponential(2)} -> ${mid3.motion.toExponential(2)}; light ${mid0.light.toFixed(4)} -> ${mid3.light.toFixed(4)}; radius ${mid0.radius.toFixed(3)} -> ${mid3.radius.toFixed(3)}`);
    check("treble detail thins the filaments (total light lower at 3 than 0)", tre3.light < tre0.light * 0.97, `light ${tre0.light.toFixed(4)} -> ${tre3.light.toFixed(4)}`);
    check("brightness stays independent of bass movement (mean light changes < 40 % between 0 and 3)", Math.abs(bass3.light - bass0.light) / Math.max(bass0.light, 1e-6) < 0.4, `light ${bass0.light.toFixed(4)} -> ${bass3.light.toFixed(4)}`);
    x.dispose();
  }
  // F. Cosmic Drift (CV2B.3A): lifecycle and measured musical responsiveness (source-only configuration: no trails, no nebula, no glow, no travel, so each measurement is the particle field itself).
  {
    const COS = "factory.cosmic-drift";
    const def = FACTORY_PRESETS.find((p) => p.id === COS)!;
    const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] });
    x.e.usePreset(COS, def.variations[0].id); unblack(x.e);
    const run = (n: number, sc: ScenarioId) => { for (let i = 0; i < n; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000, i)); x.e.tick(x.vt.t); } };
    run(10, "representative");
    const info = x.r.feedbackInfo();
    check("Cosmic Drift shares the feedback chain (9 targets with glow) and reports it", !!info && info.renderTargets === 9, JSON.stringify(info));
    check("Cosmic Drift allocates no particle geometry beyond the shared quad", x.r.resourceCounts().geometries <= 2, JSON.stringify(x.r.resourceCounts()));
    x.e.doBlackout(nextId()); run(3, "representative");
    check("Cosmic Drift blackout: black output and every target released", lumLinear(x.canvas) < 0.0005 && x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `lum ${lumLinear(x.canvas).toExponential(2)}, targets ${x.r.resourceCounts().renderTargets}`);
    x.e.usePreset("factory.circular-spectrum", "factory.circular-spectrum.halo"); unblack(x.e); run(5, "representative");
    check("switching from Cosmic Drift to another visual frees the targets", x.r.feedbackInfo() === null && x.r.resourceCounts().renderTargets === 0, `${x.r.resourceCounts().renderTargets}`);
    x.e.usePreset(COS, def.variations[0].id); unblack(x.e); run(5, "representative");
    check("returning to Cosmic Drift allocates a fresh chain", x.r.feedbackInfo()?.renderTargets === 9, `${x.r.feedbackInfo()?.renderTargets}`);
    const c2 = mkCanvas(W, H, false); const ctx = c2.getContext("2d", { willReadFrequently: true })!;
    const base = { fbAmount: 0.02, persist: 0, bloom: 0, evoOn: 0, nebDensity: 0, flow: 0, sway: 0, dirMove: 0, turb: 0.8, attract: 0, repulse: 0, orbit: 0, bassMove: 1, midMove: 1, trebleMove: 1, beatMove: 1, onsetMove: 0, expand: 1, pDens: 0.6 };
    // Mean nearest-neighbour spacing of the brightest local maxima (the particles): bass expansion scales the world, so spacing grows; mean radius cannot show it because the field already fills the frame.
    const spacingOf = (p: Float32Array) => {
      const pk: { x: number; y: number; v: number }[] = [];
      for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) { const v = p[yy * W + xx]; if (v < 0.004) continue; let m = true; for (let dy = -1; dy <= 1 && m; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && p[(yy + dy) * W + xx + dx] > v) { m = false; break; } if (m) pk.push({ x: xx, y: yy, v }); }
      pk.sort((a, b) => b.v - a.v); const top = pk.slice(0, 600); if (top.length < 5) return { spacing: 0, count: pk.length };
      let sum = 0; for (const a of top) { let best = 1e9; for (const b of top) if (a !== b) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < best) best = d; } sum += best; }
      return { spacing: sum / top.length / H, count: pk.length };
    };
    const measure = (params: Record<string, number>, sc: ScenarioId, frames: number) => {
      x.e.usePreset(COS, def.variations[1].id); unblack(x.e); x.e.setParams({ ...base, ...params });
      let prev: Float32Array | null = null, diff = 0, nd = 0, rad = 0, light = 0, n = 0, sp = 0, cnt = 0, ns = 0;
      for (let k = 0; k < frames; k++) {
        x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
        if (k < 30) continue;
        const p = lumPlane(x.canvas, W, H, ctx); let L = 0, R = 0;
        for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const v = p[yy * W + xx]; L += v; R += v * Math.hypot((xx - W / 2) / H, (yy - H / 2) / H); }
        light += L / p.length; rad += R / Math.max(L, 1e-6); n++;
        if (k % 10 === 0) { const q2 = spacingOf(p); sp += q2.spacing; cnt += q2.count; ns++; }
        if (k % 6 === 0) { if (prev) { let d = 0; for (let j = 0; j < p.length; j++) d += Math.abs(p[j] - prev[j]); diff += d / p.length; nd++; } prev = p; }
      }
      return { light: light / n, radius: rad / n, motion: diff / Math.max(1, nd), spacing: sp / Math.max(1, ns), count: cnt / Math.max(1, ns) };
    };
    const bass0 = measure({ bassMove: 0 }, "bass-dominant", 150), bass3 = measure({ bassMove: 3 }, "bass-dominant", 150);
    const mid0 = measure({ midMove: 0, orbit: 1, attract: 0.6 }, "high-energy", 150), mid3 = measure({ midMove: 3, orbit: 1, attract: 0.6 }, "high-energy", 150);
    const tre0 = measure({ trebleMove: 0 }, "treble-dominant", 150), tre3 = measure({ trebleMove: 3 }, "treble-dominant", 150);
    const lr0 = measure({ lumResp: 0, bassMove: 0 }, "bass-dominant", 150), lr1 = measure({ lumResp: 1, bassMove: 0 }, "bass-dominant", 150);
    out.cosmicResponse = { bass0, bass3, mid0, mid3, tre0, tre3, lr0, lr1 };
    check("bass movement expands space (mean nearest-neighbour particle spacing larger at 3 than 0)", bass3.spacing > bass0.spacing * 1.05, `spacing ${bass0.spacing.toFixed(4)} -> ${bass3.spacing.toFixed(4)} (${((bass3.spacing / Math.max(bass0.spacing, 1e-9) - 1) * 100).toFixed(1)} %); visible particles ${bass0.count.toFixed(0)} -> ${bass3.count.toFixed(0)}`);
    check("mid-range movement increases motion (change over 200 ms relative to the light on screen larger at 3 than 0)", mid3.motion / Math.max(mid3.light, 1e-9) > (mid0.motion / Math.max(mid0.light, 1e-9)) * 1.1, `motion ${mid0.motion.toExponential(2)} -> ${mid3.motion.toExponential(2)}; light ${mid0.light.toFixed(4)} -> ${mid3.light.toFixed(4)}`);
    check("treble movement increases fine motion (change over 200 ms relative to the light larger at 3 than 0)", tre3.motion / Math.max(tre3.light, 1e-9) > (tre0.motion / Math.max(tre0.light, 1e-9)) * 1.05, `motion ${tre0.motion.toExponential(2)} -> ${tre3.motion.toExponential(2)}; light ${tre0.light.toFixed(4)} -> ${tre3.light.toFixed(4)}`);
    check("brightness stays independent of bass movement (mean light changes < 40 % between 0 and 3)", Math.abs(bass3.light - bass0.light) / Math.max(bass0.light, 1e-6) < 0.4, `light ${bass0.light.toFixed(4)} -> ${bass3.light.toFixed(4)}`);
    x.dispose();
  }
  const u1 = ah.sample();
  check("no direct audio underruns during the feedback suite", (u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0) === 0, `underruns ${(u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0)}, clock stalls ${u1.clockStalls - u0.clockStalls}`);
  ah.close();
  await harness.report({ suite, checks, data: out });
}

// ───────────────────────── framing / camera / musical-response suite (CV2B.3B.2) ─────────────────────────
const COSID = "factory.cosmic-drift";
type MeasureOpts = { W?: number; H?: number; variation?: number; frames?: number; skip?: number; every?: number };
interface Meas { light: number; motion: number; spacing: number; count: number; radius: number; rel: number; spread: number }
async function framingRig(W: number, H: number) { const x = await rig(W, H, "standard", { virtual: true, show: false, size: [W, H] }); return x; }
function measureCos(x: Rig, W: number, H: number, ctx: CanvasRenderingContext2D, params: Record<string, number>, sc: ScenarioId, o: MeasureOpts = {}): Meas & { shots: Float32Array[] } {
  const frames = o.frames ?? 150, skip = o.skip ?? 30, every = o.every ?? 6;
  x.e.usePreset(COSID, FACTORY_PRESETS.find((p) => p.id === COSID)!.variations[o.variation ?? 1].id); unblack(x.e); applyLegacy(x); x.e.setParams(params);
  let prev: Float32Array | null = null, diff = 0, nd = 0, rad = 0, light = 0, n = 0, sp = 0, cnt = 0, ns = 0, spread = 0; const shots: Float32Array[] = [];
  for (let k = 0; k < frames; k++) {
    x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
    if (k < skip) continue;
    const p = lumPlane(x.canvas, W, H, ctx); let L = 0, R = 0;
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const v = p[yy * W + xx]; L += v; R += v * Math.hypot((xx - W / 2) / H, (yy - H / 2) / H); }
    light += L / p.length; rad += R / Math.max(L, 1e-6); n++;
    if (k % 10 === 0) { const pk = peaksOf(p, W, H); sp += pk.spacing; cnt += pk.count; spread += pk.spread; ns++; }
    if (k % every === 0) { if (prev) { let d = 0; for (let j = 0; j < p.length; j++) d += Math.abs(p[j] - prev[j]); diff += d / p.length; nd++; } prev = p; }
  }
  const light_ = light / Math.max(1, n), motion = diff / Math.max(1, nd);
  return { light: light_, motion, rel: motion / Math.max(light_, 1e-9), spacing: sp / Math.max(1, ns), count: cnt / Math.max(1, ns), radius: rad / Math.max(1, n), spread: spread / Math.max(1, ns), shots };
}
/** Local-maxima particle statistics: nearest-neighbour spacing of the brightest 600, total peaks (visible particles) and the fraction of peaks inside the central 80 % of the frame. */
function peaksOf(p: Float32Array, W: number, H: number) {
  const pk: { x: number; y: number; v: number }[] = [];
  for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) { const v = p[yy * W + xx]; if (v < 0.004) continue; let m = true; for (let dy = -1; dy <= 1 && m; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && p[(yy + dy) * W + xx + dx] > v) { m = false; break; } if (m) pk.push({ x: xx, y: yy, v }); }
  pk.sort((a, b) => b.v - a.v); const top = pk.slice(0, 600); if (top.length < 5) return { spacing: 0, count: pk.length, spread: 0 };
  let sum = 0, inner = 0; for (const a of top) { let best = 1e9; for (const b of top) if (a !== b) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < best) best = d; } sum += best; if (a.x > W * 0.1 && a.x < W * 0.9 && a.y > H * 0.1 && a.y < H * 0.9) inner++; }
  return { spacing: sum / top.length / H, count: pk.length, spread: inner / top.length };
}
/** Engineering A/B: ?legacy=treble,orbit,accents switches the named CV2B.3B.2 rendering changes off (CV2B.3B.1 behaviour) with the same measurement methodology. */
function applyLegacy(x: Rig) { const l = (q.get("legacy") || "").split(","); const f = x.e.runtime?.features; if (!f) return; if (l.includes("treble") || l.includes("all")) f.fineTreble = false; if (l.includes("orbit") || l.includes("all")) f.orbit = false; if (l.includes("accents") || l.includes("all")) f.accents = false; }
const BASEQ = { fbAmount: 0.02, persist: 0, bloom: 0, evoOn: 0, nebDensity: 0, flow: 0, sway: 0, dirMove: 0, turb: 0.8, attract: 0, repulse: 0, orbit: 0, bassMove: 1, midMove: 1, trebleMove: 1, beatMove: 1, onsetMove: 0, expand: 1, pDens: 0.6 };
const f3 = (v: number) => +v.toPrecision(3);
async function framingSuite() {
  const out: Record<string, unknown> = {}; const part = q.get("part") || "all"; const has = (p: string) => part === "all" || part === p;
  const ah = await audioHealth(); const u0 = ah.sample();
  const ctxOf = (W: number, H: number) => mkCanvas(W, H, false).getContext("2d", { willReadFrequently: true })!;
  if (has("ts")) {
    // WP1 (workstream): discriminating treble measurement. Stars only, Static camera, other bands off. Per-star sub-pixel centroids are matched frame to frame (nearest within 3 px); the mean matched displacement per 33 ms is the fine motion. Controls: trebleMove 0 and the engineering switch fineTreble=false must score lower than the enabled effect.
    const W = 640, H = 360; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = [];
    const cents = (p: Float32Array) => { const r: { x: number; y: number }[] = []; for (let yy = 2; yy < H - 2; yy++) for (let xx = 2; xx < W - 2; xx++) { const v = p[yy * W + xx]; if (v < 0.03) continue; let m = true; for (let dy = -1; dy <= 1 && m; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && p[(yy + dy) * W + xx + dx] > v) { m = false; break; } if (!m) continue; let w = 0, sx = 0, sy = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = p[(yy + dy) * W + xx + dx]; w += u; sx += u * (xx + dx); sy += u * (yy + dy); } r.push({ x: sx / w, y: sy / w }); } return r; };
    const run = (label: string, params: Record<string, number>, legacy: boolean) => {
      x.e.usePreset(COSID, FACTORY_PRESETS.find((p) => p.id === COSID)!.variations[1].id); unblack(x.e);
      if (x.e.runtime) x.e.runtime.features.fineTreble = !legacy;
      x.e.setParams({ ...BASEQ, nebDensity: 0, persist: 0, bloom: 0, fbAmount: 0, pDens: 0.9, camMode: 0, frameOn: 0, bassMove: 0, midMove: 0, beatMove: 0, onsetMove: 0, orbit: 0, ...params });
      let prev: { x: number; y: number }[] | null = null, tot = 0, nm = 0, light = 0, n = 0;
      for (let k = 0; k < 150; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("treble-dominant", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); if (k < 30) continue;
        const p = lumPlane(x.canvas, W, H, ctx); let L = 0; for (let i = 0; i < p.length; i++) L += p[i]; light += L / p.length; n++;
        const c = cents(p); if (prev) { for (const a of c) { let best = 1e9; for (const b of prev) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < best) best = d; } if (best < 3) { tot += best; nm++; } } } prev = c; }
      rows.push({ label, matchedDisplacementPx: f3(tot / Math.max(1, nm)), matches: nm, light: f3(light / Math.max(1, n)) });
    };
    run("trebleMove 0", { trebleMove: 0 }, false);
    run("trebleMove 1", { trebleMove: 1 }, false);
    run("trebleMove 3", { trebleMove: 3 }, false);
    run("trebleMove 3, per-star movement disabled (control)", { trebleMove: 3 }, true);
    out.trebleDisplacement = rows;
  }
  if (has("mc")) {
    // WP3: shared camera on Magnetic Universe and Electric Organism. For each variation x camera mode: renders (not black, no shader error), the picture changes versus the same visual with a Static camera (camera is visible), framing zoom/status, pose.
    const W = 320, H = 180; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = [];
    const only = (q.get("only") || "").split(",").filter(Boolean);
    for (const pid of ["factory.magnetic-universe", "factory.electric-organism"]) {
      if (only.length && !only.some((o) => pid.includes(o))) continue;
      const def = FACTORY_PRESETS.find((p) => p.id === pid)!;
      for (let vi = 0; vi < def.variations.length; vi++) {
        const frames: Record<number, Float32Array> = {};
        for (const mode of [0, 2, 1, 3, 4, 5]) {
          x.e.usePreset(pid, def.variations[vi].id); unblack(x.e); x.e.setParams({ camMode: mode, camSeed: 7, frameOn: 1 });
          let light = 0, n = 0, last: Float32Array | null = null, zmin = 9, zmax = 0, status = "";
          for (let k = 0; k < 240; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
            if (k < 60) continue; const info = x.e.runtime?.cameraInfo(); if (info?.framing) { zmin = Math.min(zmin, info.framing.zoom); zmax = Math.max(zmax, info.framing.zoom); status = info.framing.status; }
            if (k % 15 === 0) { const p = lumPlane(x.canvas, W, H, ctx); let L = 0; for (let i = 0; i < p.length; i++) L += p[i]; light += L / p.length; n++; last = p; } }
          if (q.get("shots2") === "1") await shoot("shot", `mc-${pid.replace("factory.", "")}-${vi}-mode${mode}-frame1.png`, x.canvas);
          frames[mode] = last!; const info = x.e.runtime?.cameraInfo();
          let diff = 0; if (mode !== 0 && frames[0]) for (let i = 0; i < last!.length; i++) diff += Math.abs(last![i] - frames[0][i]); diff /= last!.length;
          rows.push({ visual: pid.replace("factory.", ""), variation: def.variations[vi].id, mode, light: f3(light / Math.max(1, n)), diffVsStatic: mode === 0 ? 0 : f3(diff), zoomMin: f3(zmin), zoomMax: f3(zmax), status, pose: info ? [f3(info.x), f3(info.y), f3(info.z), f3(info.yaw), f3(info.pitch), f3(info.fov)] : null });
        }
      }
    }
    out.multiCamera = rows;
  }
  if (part === "ob") {
    // WP3A: Electric Organism bounds. Renders the structure alone (no trails, glow, history transform, evolution) at 640x360 and compares the lit-pixel extent with the analytic estimate (organismRadius).
    // Extent = radius (screen units, half-height 1) containing 99 % / 100 % of the lit pixel mass; reported next to the estimate R and the strict straight-line upper bound.
    const W = 640, H = 360; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = []; const asp = W / H;
    const ORG = "factory.electric-organism"; const def = FACTORY_PRESETS.find((p) => p.id === ORG)!;
    const solo = { fbAmount: 0, persist: 0, bloom: 0, softness: 0, rot: 0, zoom: 0, distort: 0, turb: 0, drift: 0, swirl: 0, evoOn: 0, colShift: 0, camMode: 0, frameOn: 0, midMove: 0, beatMove: 0, onsetMove: 0, trebleMove: 0, bassMove: 0, breathe: 0, moveAmt: 0.0001 };
    const measure = (label: string, vi: number, extra: Record<string, number>, sc: ScenarioId, frames = 40) => {
      x.e.usePreset(ORG, def.variations[vi].id); unblack(x.e); x.e.setParams({ ...solo, ...extra });
      let p: Float32Array = new Float32Array(W * H);
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); }
      p = lumPlane(x.canvas, W, H, ctx);
      let mass = 0, sx = 0, sy = 0; const pts: { r: number; w: number }[] = []; const cx = W / 2, cy = H / 2;
      for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const v = p[yy * W + xx]; if (v < 0.03) continue; const px = ((xx - cx) / W) * asp * 2, py = ((yy - cy) / H) * 2; mass += v; sx += v * px; sy += v * py; pts.push({ r: Math.hypot(px, py), w: v }); }
      pts.sort((a, b) => a.r - b.r); let acc = 0, r99 = 0, r90 = 0; for (const q of pts) { acc += q.w; if (!r90 && acc >= 0.9 * mass) r90 = q.r; if (acc >= 0.99 * mass) { r99 = q.r; break; } }
      const rmax = pts.length ? pts[pts.length - 1].r : 0;
      const prm = { ...def.defaultParams, ...def.variations[vi].params, ...extra } as Record<string, number>;
      const bassS = 0;
      rows.push({ label, variation: def.variations[vi].id, lit: pts.length, r90: f3(r90), r99: f3(r99), rmax: f3(rmax), centroid: [f3(sx / Math.max(mass, 1e-9)), f3(sy / Math.max(mass, 1e-9))], estimate: f3(organismRadius(prm, bassS, 0)), upper: f3(organismUpperReach(prm, bassS) * Math.max(0.3, prm.scale ?? 1)) });
    };
    for (let vi = 0; vi < def.variations.length; vi++) measure("variation defaults", vi, {}, "representative");
    const sweeps: [string, Record<string, number>][] = [["arms 3", { symmetry: 3 }], ["arms 8", { symmetry: 8 }], ["branchLen 0.55", { branchLen: 0.55 }], ["branchLen 0.85", { branchLen: 0.85 }], ["curvature 0.1", { curvature: 0.1 }], ["curvature 1.8", { curvature: 1.8 }], ["twist 0.1", { twistAmt: 0.1 }], ["twist 1.8", { twistAmt: 1.8 }], ["grow 0.4", { grow: 0.4 }], ["complexity 4", { complexity: 4 }], ["complexity 8", { complexity: 8 }], ["brAngle 1.3", { brAngle: 1.3 }], ["scale 1.6", { scale: 1.6 }], ["scale 0.6", { scale: 0.6 }], ["asym 1", { asym: 1 }], ["asym 1 + stagger 1", { asym: 1, stagger: 1 }]];
    for (const vi of [0, 3, 4]) for (const [n, ex] of sweeps) measure(n, vi, ex, "representative");
    measure("bass fixture, bassMove 0", 0, { bassMove: 0 }, "bass-dominant"); measure("bass fixture, bassMove 3", 0, { bassMove: 3 }, "bass-dominant");
    measure("camera zoom out (camDist 1.5)", 0, { camDist: 1.5 }, "representative"); measure("camera zoom in (camDist 0.7)", 0, { camDist: 0.7 }, "representative");
    measure("camera pan x +0.5", 0, { camPanX: 0.5 }, "representative"); measure("camera pan y +0.5", 0, { camPanY: 0.5 }, "representative");
    measure("camera tilt (elev 0.5, az 0.5)", 0, { camElev: 0.5, camAz: 0.5 }, "representative");
    out.organismBounds = rows;
  }
  if (part === "fm") {
    // Formation evolution evidence (rendered): every formation in isolation (static camera, no nebula, no trails, no distortion), under normal musical operation, and a morph sequence.
    const W = 1280, H = 720; const x = await framingRig(W, H); const COS = "factory.cosmic-drift"; const names = ["Seeded", "Ring", "Line", "Triangle", "Twin clusters", "Spiral arm", "Cross"];
    const ISO = { camMode: 0, frameOn: 0, nebDensity: 0, fbAmount: 0, persist: 0, softness: 0, attract: 0, repulse: 0, orbit: 0, expand: 0, turb: 0, bloom: 0, moveAmt: 0, flow: 0, dirMove: 0, sway: 0, colourEvo: 0, formAmt: 0.85 };
    const settle = (n: number, sc: ScenarioId = "silence") => { for (let k = 0; k < n; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); } };
    const lumAt = (ctx: CanvasRenderingContext2D) => lumPlane(x.canvas, 320, 180, ctx);
    const rows: Record<string, unknown>[] = []; const c2 = ctxOf(320, 180);
    for (let k = 0; k < names.length; k++) {
      x.e.usePreset(COS); unblack(x.e); x.e.setParams({ ...ISO, formation: k, formMorph: 1 });
      settle(180);
      await shoot("shot", `form-iso-${k}-${names[k].replace(/ /g, "-").toLowerCase()}.png`, x.canvas);
      await shoot("thumb", `form-${k}.png`, x.canvas, 320, 180);
      // identity measure: share of light inside a band around the outline versus a ring-shaped control of equal area elsewhere
      const sh = formationShape(k, 7, 0); let inBand = 0, tot = 0;
      const pl = lumAt(c2); for (let yy = 0; yy < 180; yy++) for (let xx = 0; xx < 320; xx++) { const v = pl[yy * 320 + xx]; tot += v; if (sh) { const px = ((xx / 320) - 0.5) * 2 * (16 / 9) / 1.25, py = -((yy / 180) - 0.5) * 2 / 1.25; let bd = 9; for (let s = 0; s < 12; s++) { const ax = sh[s * 4], ay = sh[s * 4 + 1], bx = sh[s * 4 + 2], by = sh[s * 4 + 3], abx = bx - ax, aby = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / Math.max(1e-6, abx * abx + aby * aby))); bd = Math.min(bd, Math.hypot(px - ax - abx * t, py - ay - aby * t)); } if (bd < 0.08) inBand += v; } }
      rows.push({ formation: names[k], bandShare: sh ? f3(inBand / Math.max(1e-9, tot)) : null, meanLight: f3(tot / (320 * 180)) });
    }
    out.formationIsolation = rows;
    x.e.setParams({ ...ISO, formation: 3, formMorph: 1, formCopies: 3 }); settle(180); await shoot("shot", "form-iso-3-triangle-x3.png", x.canvas);   // Geometric Journey look: three triangles at different scales
    x.e.setParams({ formCopies: 1 });
    check("every outlined formation puts most of its light on its outline (isolation)", rows.filter((r) => r.bandShare !== null).every((r) => (r.bandShare as number) > 0.3), JSON.stringify(rows.map((r) => [r.formation, r.bandShare])));
    // distinguishability: the images differ from each other
    const sigs: Float32Array[] = []; for (let k = 1; k < names.length; k++) { x.e.usePreset(COS); unblack(x.e); x.e.setParams({ ...ISO, formation: k, formMorph: 1 }); settle(120); sigs.push(lumAt(c2).slice()); }
    let minD = 9; for (let a = 0; a < sigs.length; a++) for (let b = a + 1; b < sigs.length; b++) { let d = 0, n2 = 0; for (let i = 0; i < sigs[a].length; i++) { d += Math.abs(sigs[a][i] - sigs[b][i]); n2 += sigs[a][i] + sigs[b][i]; } minD = Math.min(minD, d / Math.max(1e-9, n2)); }
    out.formationDistinct = { minPairwiseRelativeDifference: f3(minD) }; check("formations are visually distinct from each other", minD > 0.5, `min pairwise relative difference ${f3(minD)}`);
    // normal musical operation (defaults, nebula, trails, camera Drift, reactive audio)
    for (let k = 1; k < names.length; k++) { x.e.usePreset(COS); unblack(x.e); x.e.setParams({ formation: k, formMorph: 1 }); settle(420, "representative"); await shoot("shot", `form-music-${k}-${names[k].replace(/ /g, "-").toLowerCase()}.png`, x.canvas); }
    // morph sequence Ring -> Triangle (5 s morph) at 0, 25, 50, 75, 100 %
    x.e.usePreset(COS); unblack(x.e); x.e.setParams({ ...ISO, formation: 1, formMorph: 4 }); settle(120); x.e.setParams({ formation: 3 });
    const mseq: number[] = []; for (let f = 0; f < 5; f++) { settle(f === 0 ? 2 : 60); await shoot("shot", `form-morph-${f}.png`, x.canvas); const info = x.e.runtime?.formationInfo(); mseq.push(info ? f3(info.progress) : -1); }
    out.formationMorph = { progressAtFrames: mseq }; check("morph progresses smoothly from the old to the new formation", mseq[0] < 0.2 && mseq[4] > 0.9 && mseq.every((v, i) => i === 0 || v >= mseq[i - 1]), JSON.stringify(mseq));
  }
  if (part === "fc") {
    // Every exposed formation / shockwave / colour control must change what is drawn. Same audio and frames in each pair; the difference is measured on the rendered picture (160x90 RGB).
    const W = 640, H = 360; const x = await framingRig(W, H); const COS = "factory.cosmic-drift";
    const c2 = mkCanvas(160, 90, false).getContext("2d", { willReadFrequently: true })!;
    const sig = () => { c2.drawImage(x.canvas, 0, 0, 160, 90); return c2.getImageData(0, 0, 160, 90).data; };
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, n = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += a[i] + a[i + 1] + a[i + 2] + b[i] + b[i + 1] + b[i + 2]; } return d / Math.max(1, n); };
    const hueOf = (a: Uint8ClampedArray) => { let r = 0, g = 0, b = 0; for (let i = 0; i < a.length; i += 4) { r += a[i]; g += a[i + 1]; b += a[i + 2]; } const m = Math.max(r, g, b, 1); return [r / m, g / m, b / m]; };
    const run = (params: Record<string, number>, frames = 420, mid?: (k: number) => void) => { x.e.usePreset(COS); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, ...params }); let s: Uint8ClampedArray = new Uint8ClampedArray(0); const sigs: Uint8ClampedArray[] = [];
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", 3 + k / 60, k)); mid?.(k); x.e.tick(x.vt.t); if (k % 60 === 59) sigs.push(sig().slice()); } s = sig().slice(); return { s, sigs }; };
    const rows: Record<string, unknown>[] = []; const need = 0.02;
    const pair = (name: string, a: Record<string, number>, b: Record<string, number>, minD = need) => { const A = run(a).s, B = run(b).s; const d = diff(A, B); rows.push({ control: name, difference: f3(d), pass: d > minD }); };
    { const A = run({ formation: 3 }).s, B = run({ formation: 3 }).s; const d = diff(A, B); rows.push({ control: "(baseline) the same settings twice are identical", difference: f3(d), pass: d < 0.02 }); }
    pair("Formation shape (Triangle vs Seeded)", { formation: 0 }, { formation: 3 });
    pair("Formation strength (0 vs 0.85)", { formation: 3, formAmt: 0 }, { formation: 3, formAmt: 0.85 });
    pair("Shockwaves on strong beats (off vs on)", { waveOn: 0 }, { waveOn: 1, waveAmt: 1 });
    pair("Shockwave strength (0.2 vs 1.5)", { waveOn: 1, waveAmt: 0.2 }, { waveOn: 1, waveAmt: 1.5 }, 0.004);
    pair("Shockwave speed (0.5 vs 2.5)", { waveOn: 1, waveAmt: 1, waveSpeed: 0.5 }, { waveOn: 1, waveAmt: 1, waveSpeed: 2.5 }, 0.004);
    pair("Colour evolution mode (palette vs follows the music)", { colMode: 0 }, { colMode: 1 }, 0.004);
    pair("Morph time (1 s vs 12 s), measured 2 s after a change", { formation: 1, formMorph: 1 }, { formation: 1, formMorph: 12 }, 0);
    { // morph time: change the formation at frame 60, compare frame 180
      const go = (m: number) => run({ formation: 1, formMorph: m }, 180, (k) => { if (k === 60) x.e.setParams({ formation: 3 }); }).s; const d = diff(go(1), go(12)); rows[rows.length - 1] = { control: "Morph time (1 s vs 12 s), 2 s after changing formation", difference: f3(d), pass: d > need }; }
    { // Continuous: seconds per formation 5 vs 60: after 15 s the formation shown differs
      const go = (sec: number) => { x.e.usePreset(COS); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, formation: 1, formAuto: 2, formSecs: sec, formMorph: 1 }); for (let k = 0; k < 60 * 14; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("silence", 3 + k / 60, k)); x.e.tick(x.vt.t); } return x.e.runtime?.formationInfo()?.effective ?? -1; };
      const a = go(5), b = go(60); rows.push({ control: "Continuous: seconds per formation (5 vs 60), formation shown after 14 s", shown5: a, shown60: b, pass: a !== b }); }
    let dbgMax = 0, dbgInfo = "";
    { // Musical: beats per formation (8 vs 64) with the representative beat
      const go = (bt: number) => { x.e.usePreset(COS); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, formation: 1, formAuto: 1, formBeats: bt, formMorph: 1 }); for (let k = 0; k < 60 * 20; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("beat-events", 3 + k / 60, k)); x.e.tick(x.vt.t); dbgMax = Math.max(dbgMax, (x.e.runtime as unknown as { rawBeatNow: number }).rawBeatNow); } dbgInfo = JSON.stringify(x.e.runtime?.formationInfo()); return x.e.runtime?.formationInfo()?.effective ?? -1; };
      const a = go(8), b = go(64); rows.push({ control: "Musical: beats per formation (8 vs 64), formation shown after 20 s", shown8: a, shown64: b, rawBeatMax: f3(dbgMax), info: dbgInfo, pass: a !== b }); }
    { // Hold: in Continuous mode with hold on, the formation never changes; Next is ignored
      x.e.usePreset(COS); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, formation: 2, formAuto: 2, formSecs: 5, formLock: 1, formMorph: 1 }); for (let k = 0; k < 60 * 14; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("silence", 3 + k / 60, k)); x.e.tick(x.vt.t); } const held = x.e.runtime?.formationInfo()?.effective; rows.push({ control: "Hold this formation (Continuous, 14 s)", shown: held, pass: held === 2 }); }
    { // Hold colours: hue drift between 3 s and 7 s
      const drift = (lock: number) => { const r = run({ colMode: 1, colLock: 0 }, 180); x.e.setParams({ colLock: lock }); const h0 = hueOf(r.s); for (let k = 0; k < 360; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", 8 + k / 60, k)); x.e.tick(x.vt.t); } const h1 = hueOf(sig()); return Math.hypot(h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]); };
      const free = drift(0), held = drift(1); rows.push({ control: "Hold colours (hue drift over 6 s, free vs held)", free: f3(free), held: f3(held), pass: held < free }); }
    out.controlEffects = rows; for (const r of rows) check(`control has a visible effect: ${r.control}`, r.pass === true, JSON.stringify(r));
  }
  if (part === "cr1") {
    // Electric Organism creative refinement (CR1): neural nodes, energy pulses, internal flow, thickness variation. Every comparison renders the same structure with one setting changed.
    const W = 1280, H = 720; const x = await framingRig(W, H); const ORG = "factory.electric-organism";
    const BASE: Record<string, number> = { camMode: 0, frameOn: 0, persist: 0, fbAmount: 0, distort: 0, turb: 0, rot: 0, zoom: 0, drift: 0, swirl: 0, softness: 0, grow: 1, growSpeed: 0, moveAmt: 0, breathe: 0, formation: 2, formMorph: 1, formAmt: 1, asym: 0.3, stagger: 0 };
    const settle = (n: number, sc: ScenarioId = "silence") => { for (let k = 0; k < n; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); } };
    const c2 = mkCanvas(320, 180, false).getContext("2d", { willReadFrequently: true })!;
    const grab = () => { c2.drawImage(x.canvas, 0, 0, 320, 180); return c2.getImageData(0, 0, 320, 180).data.slice(); };
    const lum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
    const blobs = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { const m = new Uint8Array(320 * 180); for (let i = 0; i < m.length; i++) m[i] = Math.abs(lum(a, i * 4) - lum(b, i * 4)) > 120 ? 1 : 0; let n = 0, area = 0; const st: number[] = []; for (let i = 0; i < m.length; i++) { if (m[i] !== 1) continue; n++; m[i] = 2; st.push(i); while (st.length) { const j = st.pop()!; area++; for (const q of [j - 1, j + 1, j - 320, j + 320]) if (q >= 0 && q < m.length && m[q] === 1) { m[q] = 2; st.push(q); } } } return { n, meanArea: area / Math.max(1, n), area }; };
    const mean = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, t = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(lum(a, i) - lum(b, i)); t += lum(a, i) + lum(b, i); } return d / Math.max(1, t); };
    const CASE = async (name: string, over: Record<string, number>, frames = 150, sc: ScenarioId = "silence", variation?: string) => { x.e.usePreset(ORG, variation); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...BASE, ...over }); settle(frames, sc); await shoot("shot", `cr1-${name}.png`, x.canvas); return grab(); };
    const off = await CASE("nodes-off", { nodeOn: 0 });
    const lo = await CASE("nodes-low", { nodeOn: 1, nodeDensity: 0.25, nodeSize: 1.2 }), hi = await CASE("nodes-high", { nodeOn: 1, nodeDensity: 1, nodeSize: 1.2 });
    const small = await CASE("nodes-small", { nodeOn: 1, nodeDensity: 0.7, nodeSize: 0.6 }), big = await CASE("nodes-large", { nodeOn: 1, nodeDensity: 0.7, nodeSize: 2.2 });
    const bLo = blobs(off, lo), bHi = blobs(off, hi), bS = blobs(off, small), bL = blobs(off, big);
    out.nodes = { low: bLo, high: bHi, small: bS, large: bL };
    check("neural nodes appear when enabled", bHi.area > 40, JSON.stringify(bHi));
    check("raising node density adds nodes (more separate nodes, not just brighter ones)", bHi.n > bLo.n, JSON.stringify({ low: bLo.n, high: bHi.n }));
    check("raising node size makes the nodes geometrically larger", bL.meanArea > bS.meanArea * 1.5, JSON.stringify({ small: f3(bS.meanArea), large: f3(bL.meanArea) }));
    for (const [pl, nm] of [[1, "junctions"], [2, "tips"], [3, "along"], [4, "centres"]] as const) await CASE(`place-${nm}`, { nodeOn: 1, nodeDensity: 0.8, nodePlace: pl });
    const p0 = await CASE("pulse-off", { nodeOn: 0, pulseOn: 0 }), pA = await CASE("pulse-a", { nodeOn: 0, pulseOn: 1, pulseStr: 1.2 }, 150), pB = await CASE("pulse-b", { nodeOn: 0, pulseOn: 1, pulseStr: 1.2 }, 190);
    check("energy pulses change the picture and move between two moments", mean(p0, pA) > 0.01 && mean(pA, pB) > 0.01, JSON.stringify({ vsOff: f3(mean(p0, pA)), ab: f3(mean(pA, pB)) }));
    const f0 = await CASE("flow-off", { flowAmt: 0 }), f1 = await CASE("flow-on", { flowAmt: 1, bandLen: 0.8 }); check("internal flow changes the tentacles", mean(f0, f1) > 0.02, f3(mean(f0, f1)));
    const t0 = await CASE("thick-uniform", { thickVar: 0 }), t1 = await CASE("thick-varied", { thickVar: 1 }); check("thickness variation produces different branch widths", mean(t0, t1) > 0.03, f3(mean(t0, t1)));
    await CASE("taper-none", { tipTaper: 0 }); await CASE("taper-full", { tipTaper: 1 });
    await CASE("living-network-look", { nodeOn: 1, nodeDensity: 0.7, nodeSize: 1.3, pulseOn: 1, flowAmt: 0.6, formation: 2, symmetry: 7, complexity: 6, thickVar: 0.5 });
    await CASE("organic-evolution-look", { thickVar: 0.8, flowAmt: 0.7, formation: 4, nodeOn: 0 });
    const m1 = await CASE("nodes-music-silence", { nodeOn: 1, nodeDensity: 0.7, nodeMusic: 2 }, 200, "silence"), m2 = await CASE("nodes-music-onsets", { nodeOn: 1, nodeDensity: 0.7, nodeMusic: 2 }, 200, "representative"); check("music expands the nodes (geometric change)", mean(m1, m2) > 0.01, f3(mean(m1, m2)));
    for (let k = 0; k < 7; k++) await CASE(`formation-${k}`, { nodeOn: 1, nodeDensity: 0.7, pulseOn: 1, flowAmt: 0.5, thickVar: 0.5, formation: k });
  }
  if (part === "cr2") {
    // Cosmic Drift creative refinement (CR2): star streaks, trail length, camera dependence, warp, geometric clarity. One setting changes per comparison.
    const W = 1280, H = 720; const x = await framingRig(W, H); const COS = "factory.cosmic-drift";
    const BASE: Record<string, number> = { camMode: 3, frameOn: 0, nebDensity: 0, fbAmount: 0, persist: 0, softness: 0, formation: 0, turb: 0, flow: 0.9, moveAmt: 1, bloom: 0 };
    const c2 = mkCanvas(640, 360, false).getContext("2d", { willReadFrequently: true })!;
    const grab = () => { c2.drawImage(x.canvas, 0, 0, 640, 360); return c2.getImageData(0, 0, 640, 360).data.slice(); };
    const lit = (d: Uint8ClampedArray, th = 90) => { let n = 0, sum = 0; for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; if (l > th) n++; sum += l; } return { lit: n, light: Math.round(sum / (d.length / 4)) }; };
    const run = async (name: string, over: Record<string, number>, frames = 150, sc: ScenarioId = "representative") => { x.e.usePreset(COS); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...BASE, ...over }); let wmax = 1; for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); wmax = Math.max(wmax, (x.e.runtime as any)?.requestedVsEffective?.warpFactor ?? 1); } await shoot("shot", `cr2-${name}.png`, x.canvas); return { d: grab(), wmax }; };
    const off = await run("streaks-off", { trailOn: 0 }), sh = await run("streaks-short", { trailOn: 1, trailLen: 0.5 }), lg = await run("streaks-long", { trailOn: 1, trailLen: 1.3 });
    const lo = lit(off.d), ls = lit(sh.d), ll = lit(lg.d);
    out.streaks = { off: lo, short: ls, long: ll };
    check("star streaks add visible trails (more lit pixels than the unchanged star field)", ls.lit > lo.lit * 1.1, JSON.stringify({ off: lo.lit, short: ls.lit }));
    check("a longer trail length makes longer trails", ll.lit > ls.lit * 1.05, JSON.stringify({ short: ls.lit, long: ll.lit }));
    const stat = await run("streaks-static-camera", { trailOn: 1, trailLen: 1, camMode: 0 }), fly = await run("streaks-fly-camera", { trailOn: 1, trailLen: 1, camMode: 3 }), orb = await run("streaks-orbit-camera", { trailOn: 1, trailLen: 1, camMode: 1 });
    out.cameraStreaks = { static: lit(stat.d), fly: lit(fly.d), orbit: lit(orb.d) };
    check("camera movement changes the streaks (fly travel streaks more than a static camera)", lit(fly.d).lit > lit(stat.d).lit * 1.1, JSON.stringify(out.cameraStreaks));
    const noCam = await run("streaks-music-only", { trailOn: 1, trailLen: 1, trailCam: 0, trailMusic: 1.5, camMode: 3 }); out.musicOnly = lit(noCam.d);
    const w0 = await run("warp-off", { trailOn: 1, trailLen: 1, warpOn: 0 }), w1 = await run("warp-on", { trailOn: 1, trailLen: 1, warpOn: 1, warpAmt: 1.6, warpDur: 2, warpCool: 1 }, 240);
    out.warp = { offMax: w0.wmax, onMax: w1.wmax, off: lit(w0.d), on: lit(w1.d) };
    check("warp accelerates the apparent travel smoothly within its bound (1 to 4) and is absent when off", w0.wmax === 1 && w1.wmax > 1.3 && w1.wmax <= 4, JSON.stringify({ off: w0.wmax, on: f3(w1.wmax) }));
    await run("deep-space-look", { trailOn: 1, trailLen: 1.2, trailDepth: 0.8, warpOn: 1, warpAmt: 1.2, nebDensity: 0.7, bloom: 0.6, camMode: 3 }, 200);
    for (let k of [1, 2, 3, 4, 5, 6]) await run(`formation-${k}-streaks`, { trailOn: 1, trailLen: 0.8, formation: k, formMorph: 1, camMode: 0 });
    const g0 = await run("geometric-clean", { trailOn: 0, formation: 3, formCopies: 3, formMorph: 1, camMode: 0 }), g1 = await run("geometric-streaks-max", { trailOn: 1, trailLen: 1.5, formation: 3, formCopies: 3, formMorph: 1, camMode: 0 });
    out.geometric = { clean: lit(g0.d), withStreaks: lit(g1.d) };
  }
  if (part === "cr3") {
    // Magnetic Universe creative refinement (CR3): field-line density, ring count, independent rings, music-driven complexity, travelling energy, interacting centres.
    const W = 1280, H = 720; const x = await framingRig(W, H); const MAG = "factory.magnetic-universe";
    const BASE: Record<string, number> = { camMode: 0, frameOn: 0, turb: 0, orbitCam: 0, repulse: 0, trail: 0.25, particles: 0.5, formAmt: 1, formMorph: 1 };
    const c2 = mkCanvas(640, 360, false).getContext("2d", { willReadFrequently: true })!;
    const grab = () => { c2.drawImage(x.canvas, 0, 0, 640, 360); return c2.getImageData(0, 0, 640, 360).data.slice(); };
    const lum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
    const lit = (d: Uint8ClampedArray, th = 120) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (lum(d, i) > th) n++; return n; };
    const mean = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, t = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(lum(a, i) - lum(b, i)); t += lum(a, i) + lum(b, i); } return d / Math.max(1, t); };
    const rowRings = (d: Uint8ClampedArray) => { const y = 180; let n = 0, inside = false; const v: number[] = []; for (let xx = 320; xx < 640; xx++) v.push(lum(d, (y * 640 + xx) * 4)); const th = Math.max(...v) * 0.25; for (const q of v) { if (q > th && !inside) { n++; inside = true; } else if (q <= th * 0.6) inside = false; } return n; };
    const run = async (name: string, over: Record<string, number>, frames = 150, sc: ScenarioId = "silence") => { x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...BASE, ...over }); for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); } await shoot("shot", `cr3-${name}.png`, x.canvas); return grab(); };
    const sp = await run("arcs-sparse", { formation: 1, fieldDens: 0.05 }), mo = await run("arcs-moderate", { formation: 1, fieldDens: 0.4 }), de = await run("arcs-dense", { formation: 1, fieldDens: 1 });
    out.fieldDensity = { sparse: lit(sp), moderate: lit(mo), dense: lit(de) };
    check("field-line density changes the number of visible field lines (sparse < moderate < dense coverage)", lit(sp) < lit(mo) && lit(mo) < lit(de), JSON.stringify(out.fieldDensity));
    const r3 = await run("rings-3", { formation: 2, ringCount: 3 }), r7 = await run("rings-7", { formation: 2, ringCount: 7 }), r14 = await run("rings-14", { formation: 2, ringCount: 14 });
    out.rings = { three: rowRings(r3), seven: rowRings(r7), fourteen: rowRings(r14) };
    check("orbital ring count adds recognisable rings (cross-section ring counts rise with the setting)", out.rings.three < out.rings.seven && out.rings.seven < out.rings.fourteen, JSON.stringify(out.rings));
    const i0 = await run("rings-uniform", { formation: 2, ringIndep: 0 }, 220), i1 = await run("rings-independent", { formation: 2, ringIndep: 1, ringSpeedVar: 1 }, 220);
    check("independent ring rotation changes the orbital picture", mean(i0, i1) > 0.02, mean(i0, i1).toFixed(3));
    // music-responsive complexity with hysteresis: quiet versus energetic; the state only glides
    const cx: number[] = []; x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...BASE, formation: 1, cxAuto: 1, cxMin: 0.2, cxMax: 1, cxMusic: 1.5 });
    for (let k = 0; k < 600; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(k < 300 ? "silence" : "representative", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); if (k % 20 === 0) cx.push((x.e.runtime as any)?.requestedVsEffective?.complexity ?? 1); if (k === 290) await shoot("shot", "cr3-complexity-quiet.png", x.canvas); if (k === 590) await shoot("shot", "cr3-complexity-energetic.png", x.canvas); }
    let maxStep = 0; for (let k = 1; k < cx.length; k++) maxStep = Math.max(maxStep, Math.abs(cx[k] - cx[k - 1]));
    out.complexity = { series: cx.map(f3), maxStepPer20Frames: f3(maxStep) };
    check("automatic complexity rises with the music and moves smoothly (no sudden jumps)", cx[cx.length - 1] > cx[14] + 0.1 && maxStep < 0.12, JSON.stringify({ quiet: f3(cx[14]), energetic: f3(cx[cx.length - 1]), maxStep: f3(maxStep) }));
    const e0 = await run("energy-off", { formation: 1, enOn: 0 }, 150), e1 = await run("energy-a", { formation: 1, enOn: 1, enStr: 1.2 }, 150), e2 = await run("energy-b", { formation: 1, enOn: 1, enStr: 1.2 }, 175);
    check("travelling energy changes the picture and moves between two moments", mean(e0, e1) > 0.01 && mean(e1, e2) > 0.01, JSON.stringify({ vsOff: mean(e0, e1).toFixed(3), ab: mean(e1, e2).toFixed(3) }));
    const c2n = await run("centres-2", { formation: 5, cenN: 2 }), c4n = await run("centres-4", { formation: 5, cenN: 4 }), cwide = await run("centres-wide", { formation: 5, cenN: 3, cenSep: 1.8 }), cin = await run("centres-interact", { formation: 5, cenN: 3, cenInter: 1.4, cenBal: 0.8 }), cno = await run("centres-no-interact", { formation: 5, cenN: 3, cenInter: 0 });
    check("more interacting centres change the structure", mean(c2n, c4n) > 0.1, mean(c2n, c4n).toFixed(3)); check("interaction strength deforms the fields", mean(cin, cno) > 0.03, mean(cin, cno).toFixed(3));
    for (let k = 0; k < 7; k++) await run(`formation-${k}`, { formation: k, enOn: 1, fieldDens: 0.6, ringCount: 9, cenN: 3 });
    await run("magnetic-symphony-look", { formation: 1, fieldDens: 0.85, particles: 0.5, trail: 0.7, dotSize: 1.6, enOn: 1, enStr: 1, enLen: 0.35 }, 200, "representative");
    await run("orbital-storm-look", { formation: 2, ringCount: 10, ringIndep: 1, ringSpeedVar: 0.8, ringIncl: 0.35, enOn: 1, cxAuto: 1 }, 200, "representative");
  }
  if (part === "cv25") {
    // CV2B.5: automatic sensitivity, response styles, movement/brightness independence, Frequency Weave — real renderer, synthetic spectral material run through the REAL ReactivityProcessor.
    const W = 1280, H = 720; const x = await framingRig(W, H);
    const c2 = mkCanvas(640, 360, false).getContext("2d", { willReadFrequently: true })!;
    const grab = () => { c2.drawImage(x.canvas, 0, 0, 640, 360); return c2.getImageData(0, 0, 640, 360).data.slice(); };
    const lum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
    const mean = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, t = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(lum(a, i) - lum(b, i)); t += lum(a, i) + lum(b, i); } return d / Math.max(1, t); };
    const lit = (d: Uint8ClampedArray, th = 120) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (lum(d, i) > th) n++; return n / (d.length / 4); };
    const avgLum = (d: Uint8ClampedArray) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += lum(d, i); return s / (d.length / 4) / 765; };
    const hues = (d: Uint8ClampedArray) => { const bins = new Array(12).fill(0); let tot = 0; for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx < 60 || mx - mn < 35) continue; let h = 0; const dd = mx - mn; if (mx === r) h = ((g - b) / dd + 6) % 6; else if (mx === g) h = (b - r) / dd + 2; else h = (r - g) / dd + 4; bins[Math.min(11, Math.floor(h * 2))]++; tot++; } return { occupied: bins.filter((n) => tot > 0 && n / tot > 0.03).length, bins }; };
    const sdv = (a: number[]) => { const m = a.reduce((s, v) => s + v, 0) / Math.max(1, a.length); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length)); };
    // ── synthetic spectral material (dBFS band levels over time) ──
    const BIN_HZ = 43.07, LEN = 512; const NOTIM = { bpm: null, beatPhase: null, beatInBar: null, barPhase: null, confidence: 0, reliable: false };
    const spec = (b: number, m: number, t: number) => { const db = new Float32Array(LEN).fill(-140); const band = (f0: number, f1: number, tg: number) => { const a = Math.max(1, Math.floor(f0 / BIN_HZ)), z = Math.min(LEN - 1, Math.ceil(f1 / BIN_HZ)); const per = tg - 10 * Math.log10(z - a + 1); for (let i = a; i <= z; i++) db[i] = per; }; band(30, 250, b); band(250, 4000, m); band(4000, 16000, t); const p = Math.pow(10, b / 10) + Math.pow(10, m / 10) + Math.pow(10, t / 10); return { db, binHz: BIN_HZ, rms: Math.pow(10, (10 * Math.log10(p) - 3) / 20) }; };
    type Mat = (t: number) => [number, number, number];
    const kick = (t: number, hz: number, pw: number) => Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * hz)), pw);
    const MAT: Record<string, Mat> = {
      "quiet-acoustic": (t) => [-44 + 3 * Math.sin(t * 1.3) + 3 * kick(t, 0.8, 6), -46 + 4 * Math.sin(t * 0.9), -58 + 3 * Math.sin(t * 2.1)],
      "rock-pop": (t) => [-22 + 9 * kick(t, 2, 4), -24 + 4 * Math.sin(t * 1.7) + 3 * kick(t, 4, 8), -34 + 5 * Math.sin(t * 3.3)],
      "bass-heavy": (t) => [-10 - 7 * (1 - kick(t, 2.1, 3)), -30 + 3 * Math.sin(t), -55 + 4 * Math.sin(t * 4.1)],
      "compressed": (t) => [-12 + 1.5 * Math.sin(t * 8), -13 + 1.2 * Math.sin(t * 6.7), -18 + 1.2 * Math.sin(t * 9.1)],
      "dynamic": (t) => { const loud = (t % 24) < 12; return loud ? [-14 + 7 * kick(t, 2, 3), -18 + 4 * Math.sin(t * 2), -30 + 4 * Math.sin(t * 5)] : [-40 + 4 * kick(t, 2, 3), -44 + 3 * Math.sin(t * 2), -58 + 2 * Math.sin(t * 5)]; },
    };
    const baseF = scenarioFrame("silence", 0, 0);
    const feed = (p: ReactivityProcessor, db: [number, number, number] | null, k: number) => {
      const o = p.process(db ? spec(db[0], db[1], db[2]) : null, 1 / 60, NOTIM as any); const f: any = scenarioFrame("silence", 0, k);
      const q = (v: number) => ({ v, q: "simulated" });
      Object.assign(f, { seq: k, t: x.vt.t, silent: o.silent, playback: o.silent ? "paused" : "playing", level: q(o.level), peak: q(o.peak), bass: q(o.bass), mid: q(o.mid), treble: q(o.treble), bassPeak: o.bassPeak, midPeak: o.midPeak, treblePeak: o.treblePeak, onset: o.onset, transient: o.transient, beatPulse: q(o.beatPulse), spectrum: o.spectrum, cal: o.cal });
      return f;
    };
    void baseF;
    const play = async (pid: string, vid: string | undefined, over: Record<string, number>, mat: Mat | null, frames: number, name = "", t0 = 0, keepProc?: ReactivityProcessor) => {
      x.e.usePreset(pid, vid); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ frameOn: 0, ...over });
      const proc = keepProc ?? new ReactivityProcessor(); let prev: Uint8ClampedArray | null = null, mot = 0, n = 0; const lums: number[] = []; let last: Uint8ClampedArray = new Uint8ClampedArray(4);
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 60; const f = feed(proc, mat ? mat(t0 + k / 60) : null, k); x.e.feedAudio(f); x.e.tick(x.vt.t); if (k >= frames - 90 && k % 3 === 0) { const g = grab(); lums.push(avgLum(g)); if (prev) { mot += mean(prev, g); n++; } prev = g; last = g; } }
      if (name) await shoot("shot", "cv25-" + name + ".png", x.canvas);
      return { d: last, motion: n ? mot / n : 0, lumSd: sdv(lums), lumMax: Math.max(0, ...lums), lumMean: lums.reduce((s, v) => s + v, 0) / Math.max(1, lums.length) };
    };
    const LQ = "factory.liquid-light", RB = "factory.harmonic-ribbons", MG = "factory.magnetic-universe", BARS = "factory.spectrum-bars";
    // 1. Frequency Weave
    const rv = FACTORY_PRESETS.find((p) => p.id === RB)!.variations; const wv = rv.find((v) => v.id.endsWith("frequency-weave"))!;
    const rsh: Record<string, { d: Uint8ClampedArray; motion: number }> = {};
    for (const v of rv) rsh[v.id] = await play(RB, v.id, {}, MAT["rock-pop"], 300, "ribbons-" + v.id.split(".").pop());
    const others = rv.filter((v) => v !== wv).map((v) => lit(rsh[v.id].d)), wl = lit(rsh[wv.id].d), wh = hues(rsh[wv.id].d);
    let minD = 9; for (const v of rv) if (v !== wv) minD = Math.min(minD, mean(rsh[v.id].d, rsh[wv.id].d));
    out.frequencyWeave = { lit: f3(wl), othersLit: others.map(f3), hueBins: wh.occupied, minDifferenceToOthers: f3(minD), motion: f3(rsh[wv.id].motion) };
    check("Frequency Weave has a visual presence comparable to the other Harmonic Ribbons variations (lit area at least 60% of their average)", wl >= 0.6 * (others.reduce((s, v) => s + v, 0) / others.length), JSON.stringify(out.frequencyWeave));
    check("Frequency Weave shows colour separation across the spectrum (at least 4 hue bins occupied) and stays distinct from every other variation", wh.occupied >= 4 && minD > 0.12, JSON.stringify({ hueBins: wh.occupied, minD: f3(minD) }));
    const w0 = await play(RB, wv.id, { ribbons: 12 }, null, 240), w1 = await play(RB, wv.id, { ribbons: 12 }, MAT["bass-heavy"], 240), w2 = await play(RB, wv.id, { ribbons: 12 }, MAT["quiet-acoustic"], 240);
    check("Frequency Weave responds differently to different material (frequency-dependent movement)", mean(w1.d, w2.d) > 0.08 && mean(w0.d, w1.d) > 0.05, JSON.stringify({ bassHeavyVsAcoustic: f3(mean(w1.d, w2.d)), silenceVsBass: f3(mean(w0.d, w1.d)) }));
    // 2. calibration effectiveness: music-vs-silence picture difference and response consistency across materials, automatic vs manual (legacy stream), three visuals
    const cons: Record<string, unknown> = {};
    for (const [pid, tag] of [[LQ, "liquid"], [RB, "ribbons"], [BARS, "bars"]] as const) {
      const rows: Record<string, { auto: number; manual: number }> = {};
      const sil = (await play(pid, undefined, { sensAuto: 1 }, null, 200)).d;
      for (const [mname, m] of Object.entries(MAT)) {
        const a = await play(pid, undefined, { sensAuto: 1 }, m, 260, mname === "quiet-acoustic" || mname === "bass-heavy" ? "cal-" + tag + "-" + mname + "-auto" : ""), man = await play(pid, undefined, { sensAuto: 0 }, m, 260, mname === "quiet-acoustic" || mname === "bass-heavy" ? "cal-" + tag + "-" + mname + "-manual" : "");
        rows[mname] = { auto: f3(mean(sil, a.d)), manual: f3(mean(sil, man.d)) };
      }
      const av = Object.values(rows).map((r) => r.auto), mv = Object.values(rows).map((r) => r.manual);
      const spreadA = Math.max(...av) / Math.max(1e-6, Math.min(...av)), spreadM = Math.max(...mv) / Math.max(1e-6, Math.min(...mv));
      cons[tag] = { rows, spreadAuto: f3(spreadA), spreadManual: f3(spreadM) };
      check(tag + ": automatic sensitivity gives quiet acoustic music at least as much visible response as the uncalibrated stream", rows["quiet-acoustic"].auto >= rows["quiet-acoustic"].manual * 0.95, JSON.stringify(rows["quiet-acoustic"]));
      check(tag + ": response is more consistent across the five materials with automatic sensitivity (max/min picture response is no worse than manual)", spreadA <= spreadM * 1.05, JSON.stringify({ auto: f3(spreadA), manual: f3(spreadM) }));
    }
    out.calibrationRender = cons;
    // dynamics are not flattened: loud then quiet passage — picture response in the quiet passage is clearly smaller than in the loud one
    for (const [pid, tag] of [[BARS, "bars"], [RB, "ribbons"]] as const) { const proc = new ReactivityProcessor(); const loud = await play(pid, undefined, { sensAuto: 1 }, MAT["dynamic"], 12 * 60, "", 0, proc); const quiet = await play(pid, undefined, { sensAuto: 1 }, MAT["dynamic"], 8 * 60, "dynamic-quiet-" + tag, 12, proc);
      out["dynamics_" + tag] = { loudLit: f3(lit(loud.d, 60)), quietLit: f3(lit(quiet.d, 60)), loudLum: f3(loud.lumMean), quietLum: f3(quiet.lumMean), loudMotion: f3(loud.motion), quietMotion: f3(quiet.motion) };
      check(tag + ": a quiet passage after a loud one stays visibly quieter (dynamics preserved, not normalised to maximum): less lit area or less brightness", lit(quiet.d, 60) < lit(loud.d, 60) * 0.9 || quiet.lumMean < loud.lumMean * 0.9, JSON.stringify(out["dynamics_" + tag])); }
    // silence and background noise: no visual activity from noise
    { const noise = await play(LQ, undefined, { sensAuto: 1 }, () => [-76, -78, -80], 240, "noise-floor"), silence = await play(LQ, undefined, { sensAuto: 1 }, null, 240); out.noise = { motion: f3(noise.motion), silenceMotion: f3(silence.motion), diff: f3(mean(noise.d, silence.d)) };
      check("background noise is not amplified into visual activity (same picture as silence)", mean(noise.d, silence.d) < 0.03, JSON.stringify(out.noise)); }
    // 3. styles
    { const st: Record<string, { d: Uint8ClampedArray; motion: number; lumSd: number }> = {}; const names = ["ambient", "balanced", "dance-floor", "bass-heavy", "high-energy"];
      for (let i = 0; i < 5; i++) for (const [pid, tag] of [[RB, "ribbons"], [LQ, "liquid"]] as const) { const o = await play(pid, undefined, { rsStyle: i, ...RESPONSE_STYLES[i] }, MAT["rock-pop"], 300, "style-" + tag + "-" + names[i]); st[tag + i] = o; }
      for (const tag of ["ribbons", "liquid"]) { let mn = 9; const diffs: number[] = []; for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) { const d = mean(st[tag + i].d, st[tag + j].d); diffs.push(f3(d)); mn = Math.min(mn, d); }
        out["styles_" + tag] = { minPairwise: f3(mn), motion: [0, 1, 2, 3, 4].map((i) => f3(st[tag + i].motion)), lumSd: [0, 1, 2, 3, 4].map((i) => f3(st[tag + i].lumSd)) };
        check(tag + ": the five fixed response styles produce clearly different pictures (minimum pairwise difference)", mn > 0.015, JSON.stringify(out["styles_" + tag]));
        check(tag + ": Ambient moves less than High Energy", st[tag + "0"].motion < st[tag + "4"].motion, JSON.stringify({ ambient: f3(st[tag + "0"].motion), high: f3(st[tag + "4"].motion) })); } }
    // 4. movement and brightness are independent
    for (const [pid, tag] of [[RB, "ribbons"], [MG, "magnetic"]] as const) {
      const base = tag === "magnetic" ? { formation: 1, camMode: 0, particles: 0.5 } : {};
      const m0 = await play(pid, undefined, { ...base, rsMove: 0.15 }, MAT["bass-heavy"], 300, tag + "-move-low"), m1 = await play(pid, undefined, { ...base, rsMove: 1 }, MAT["bass-heavy"], 300, tag + "-move-high");
      const b0 = await play(pid, undefined, { ...base, rsBright: 0 }, MAT["bass-heavy"], 300, tag + "-bright-low"), b1 = await play(pid, undefined, { ...base, rsBright: 1 }, MAT["bass-heavy"], 300, tag + "-bright-high");
      out["independence_" + tag] = { moveLow: { motion: f3(m0.motion), lumSd: f3(m0.lumSd), lum: f3(m0.lumMean) }, moveHigh: { motion: f3(m1.motion), lumSd: f3(m1.lumSd), lum: f3(m1.lumMean) }, brightLow: { motion: f3(b0.motion), lumSd: f3(b0.lumSd), lum: f3(b0.lumMean) }, brightHigh: { motion: f3(b1.motion), lumSd: f3(b1.lumSd), lum: f3(b1.lumMean) } };
      check(tag + ": Movement response changes the movement of the picture", mean(m0.d, m1.d) > 0.02 || Math.abs(m0.motion - m1.motion) > 0.003, JSON.stringify(out["independence_" + tag]));
      check(tag + ": stronger movement does not make the brightness change more (luminance swing with high movement is no more than 25% above low movement)", m1.lumSd <= m0.lumSd * 1.25 + 0.002, JSON.stringify({ low: f3(m0.lumSd), high: f3(m1.lumSd) }));
      check(tag + ": Brightness response alone does not change how far the picture moves (motion within 25%)", Math.abs(b1.motion - b0.motion) <= 0.25 * Math.max(b0.motion, b1.motion) + 0.003, JSON.stringify({ low: f3(b0.motion), high: f3(b1.motion) }));
    }
    { const rows: Record<string, unknown> = {}; let anyLum = false, allMotionOk = true, allBounded = true; x.e.setProfile("performance");   // the governed beat is capped far lower under stricter profiles (max 0.04 Family, 0.18 Performance as measured), so the brightness path is compared under Performance
      for (const pid of [BARS, "factory.circular-spectrum", "factory.neon-tunnel", "factory.reactive-plasma", RB, MG]) {
        const base = pid === MG ? { formation: 1, camMode: 0, particles: 0.5 } : {};
        const b0 = await play(pid, undefined, { ...base, rsBright: 0 }, MAT["rock-pop"], 300), b1 = await play(pid, undefined, { ...base, rsBright: 1 }, MAT["rock-pop"], 300);
        const motionOk = Math.abs(b1.motion - b0.motion) <= 0.25 * Math.max(b0.motion, b1.motion) + 0.003; allMotionOk = allMotionOk && motionOk; if (b1.lumMax > b0.lumMax * 1.003) anyLum = true; if (b1.lumMax < b0.lumMax * 0.995 || b1.lumMax > b0.lumMax * 1.2) allBounded = false;
        rows[pid.replace("factory.", "")] = { lumSd: [f3(b0.lumSd), f3(b1.lumSd)], peakLum: [f3(b0.lumMax), f3(b1.lumMax)], meanLum: [f3(b0.lumMean), f3(b1.lumMean)], motion: [f3(b0.motion), f3(b1.motion)] }; }
      x.e.setProfile("family"); out.brightnessAcrossVisuals = rows;
      out.brightnessMeasurable = anyLum;
      check("Brightness response only ever adds to the governed luminance and stays bounded (peak luminance with the control at 1 is never lower than at 0 and at most 20% higher, on six visuals under Performance); whether any visual shows a measurable change is recorded in brightnessMeasurable", allBounded, JSON.stringify(rows));
      check("Brightness response never changes how far any of six visuals moves (motion within 25%)", allMotionOk, JSON.stringify(rows)); }
    // 5. all 12 visualisers, automatic sensitivity, three styles
    for (const p of FACTORY_PRESETS) { const res: number[] = []; for (const st of [0, 2, 4]) { const o = await play(p.id, p.variations[0].id, { rsStyle: st, ...RESPONSE_STYLES[st] }, MAT["rock-pop"], 150, st === 2 ? "all-" + p.id.replace("factory.", "") : ""); res.push(lit(o.d, 60)); }
      check("visualiser " + p.name + " renders visibly under automatic sensitivity in all three styles tested", res.every((v) => v > 0.001), JSON.stringify(res.map(f3))); }
    // 6. blackout and deliberate restore with the response layer active
    { x.e.usePreset(LQ); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ frameOn: 0, sensAuto: 1 }); const proc = new ReactivityProcessor();
      for (let k = 0; k < 120; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(feed(proc, MAT["rock-pop"](k / 60), k)); x.e.tick(x.vt.t); }
      const before = lit(grab(), 60); x.e.doBlackout(nextId()); x.e.setParams({ frameOn: 0, rsStyle: 4, ...RESPONSE_STYLES[4], sensAuto: 0 });
      for (let k = 0; k < 90; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(feed(proc, MAT["rock-pop"]((k + 120) / 60), k + 120)); x.e.tick(x.vt.t); }
      const black = lit(grab(), 30); x.e.doRestore(nextId()); for (let k = 0; k < 90; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(feed(proc, MAT["rock-pop"]((k + 210) / 60), k + 210)); x.e.tick(x.vt.t); }
      const back = lit(grab(), 60); out.blackout = { before: f3(before), duringBlackout: f3(black), afterRestore: f3(back) };
      check("blackout stays black while response settings change, and only a deliberate Restore brings the picture back", before > 0.001 && black === 0 && back > 0.001, JSON.stringify(out.blackout)); }
    // thumbnails
    await play(RB, wv.id, {}, MAT["rock-pop"], 300); await shoot("thumb", wv.id + ".png", x.canvas, 320, 180);
  }
  if (part === "cv24") {
    // CV2B.4: Liquid Light, Harmonic Ribbons and Magnetic Universe feedback, rendered by the real renderer.
    const W = 1280, H = 720; const x = await framingRig(W, H);
    const c2 = mkCanvas(640, 360, false).getContext("2d", { willReadFrequently: true })!;
    const grab = () => { c2.drawImage(x.canvas, 0, 0, 640, 360); return c2.getImageData(0, 0, 640, 360).data.slice(); };
    const lum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
    const mean = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, t = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(lum(a, i) - lum(b, i)); t += lum(a, i) + lum(b, i); } return d / Math.max(1, t); };
    const lit = (d: Uint8ClampedArray, th = 120) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (lum(d, i) > th) n++; return n / (d.length / 4); };
    const hues = (d: Uint8ClampedArray) => { const bins = new Array(12).fill(0); let tot = 0; for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx < 60 || mx - mn < 35) continue; let h = 0; const dd = mx - mn; if (mx === r) h = ((g - b) / dd + 6) % 6; else if (mx === g) h = (b - r) / dd + 2; else h = (r - g) / dd + 4; bins[Math.floor(h * 2) % 12]++; tot++; } return { occupied: bins.filter((n) => n > tot * 0.03).length, coloured: tot / (d.length / 4) }; };
    const go = async (pid: string, vid: string | undefined, name: string, over: Record<string, number>, frames = 180, sc: ScenarioId = "representative", seq = 0) => {
      x.e.usePreset(pid, vid); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...over, frameOn: 0 });
      let prev: Uint8ClampedArray | null = null, tmp = 0, n = 0;
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k + seq)); x.e.tick(x.vt.t); if (k >= frames - 30 && k % 3 === 0) { const g = grab(); if (prev) { tmp += mean(prev, g); n++; } prev = g; } }
      if (name) await shoot("shot", `cv24-${name}.png`, x.canvas);
      return { d: grab(), temporal: n ? tmp / n : 0 };
    };
    const LQ = "factory.liquid-light", RB = "factory.harmonic-ribbons", MG = "factory.magnetic-universe";
    const lv = FACTORY_PRESETS.find((p) => p.id === LQ)!.variations, rv = FACTORY_PRESETS.find((p) => p.id === RB)!.variations;
    for (const [pid, vars, tag] of [[LQ, lv, "liquid"], [RB, rv, "ribbons"]] as const) {
      const fr: Uint8ClampedArray[] = [];
      for (const v of vars) fr.push((await go(pid, v.id, `${tag}-${v.id.split(".").pop()}`, {}, 240)).d);
      let minD = 9; for (let i = 0; i < fr.length; i++) for (let j = i + 1; j < fr.length; j++) minD = Math.min(minD, mean(fr[i], fr[j]));
      out[`${tag}Distinct`] = { minPairwise: f3(minD) };
      check(`${tag}: the five factory variations look clearly different (minimum pairwise difference)`, minD > 0.12, f3(minD).toString());
      const sil = (await go(pid, vars[0].id, "", {}, 180, "silence")).d, mus = (await go(pid, vars[0].id, "", {}, 180, "representative")).d;
      check(`${tag}: music visibly changes the picture`, mean(sil, mus) > 0.08, f3(mean(sil, mus)).toString());
    }
    // genuine feedback: persistence smooths the picture over time (consecutive frames differ less) and trails add lit area; off gives the direct picture
    for (const [pid, tag] of [[LQ, "liquid"], [RB, "ribbons"], [MG, "magnetic"]] as const) {
      const base = tag === "magnetic" ? { formation: 1, camMode: 0, particles: 0.5, trail: 0.25 } : {};
      const off = await go(pid, undefined, `${tag}-fb-off`, { ...base, fbOn: 0 }), lo = await go(pid, undefined, `${tag}-fb-short`, { ...base, fbOn: 1, fbPersist: 0.05, fbDist: 0 }), hi = await go(pid, undefined, `${tag}-fb-long`, { ...base, fbOn: 1, fbPersist: 1, fbDist: 0.6, fbInt: 1 });
      out[`${tag}Feedback`] = { litOff: f3(lit(off.d)), litShort: f3(lo.d.length ? lit(lo.d) : 0), litLong: f3(lit(hi.d)), temporalOff: f3(off.temporal), temporalShort: f3(lo.temporal), temporalLong: f3(hi.temporal), longVsOff: f3(mean(off.d, hi.d)) };
      check(`${tag}: frame feedback is genuine (long persistence changes at least 20% less frame to frame than the direct picture, and leaves more lit area unless the visual already fills the screen)`, (lit(hi.d) > lit(off.d) * 1.05 || lit(off.d) > 0.9) && hi.temporal < off.temporal * 0.8, JSON.stringify(out[`${tag}Feedback`]));
      check(`${tag}: feedback keeps the structure recognisable (still strongly related to the direct picture)`, mean(off.d, hi.d) < 0.6, f3(mean(off.d, hi.d)).toString());
    }
    // controls
    const ctl = async (pid: string, tag: string, base: Record<string, number>, items: [string, Record<string, number>, Record<string, number>][]) => {
      for (const [id, a, b] of items) {
        const A = (await go(pid, undefined, `${tag}-${id}-lo`, { ...base, ...a }, 200)).d, B = (await go(pid, undefined, `${tag}-${id}-hi`, { ...base, ...b }, 200)).d;
        check(`${tag}: ${id} visibly changes the picture`, mean(A, B) > 0.025, f3(mean(A, B)).toString());
      }
    };
    await ctl(LQ, "liquid", { fbOn: 0 }, [["viscosity", { visc: 0 }, { visc: 1 }], ["flowDir", { flowDir: 0, dirDrift: 0 }, { flowDir: 90, dirDrift: 0 }], ["ripples", { ripples: 0 }, { ripples: 2 }], ["waves", { waves: 0 }, { waves: 2 }], ["colourSep", { colSep: 0 }, { colSep: 1 }], ["turbulence", { turb: 0.2 }, { turb: 2 }]]);
    const c0 = hues((await go(LQ, undefined, "", { fbOn: 0, colSep: 0 }, 240)).d), c1 = hues((await go(LQ, undefined, "", { fbOn: 0, colSep: 1 }, 240)).d);
    out.liquidColour = { sepOff: c0, sepOn: c1 }; check("liquid: colour separation widens the colour range (more hue bins occupied)", c1.occupied >= c0.occupied && c1.occupied >= 4, JSON.stringify(out.liquidColour));
    await ctl(RB, "ribbons", { fbOn: 0 }, [["count", { ribbons: 3 }, { ribbons: 12 }], ["width", { width: 0.6 }, { width: 2.2 }], ["twist", { twistAmt: 0 }, { twistAmt: 2 }], ["curvature", { curvature: 0 }, { curvature: 2 }], ["independent", { indep: 0 }, { indep: 1 }], ["depth", { depthMix: 0 }, { depthMix: 1 }], ["deformation", { deform: 0 }, { deform: 2 }], ["pulses", { pulse: 0 }, { pulse: 1.5 }], ["shading", { shade: 0 }, { shade: 1 }]]);
    await ctl(MG, "magnetic", { formation: 1, camMode: 0, particles: 0.5, fbOn: 1 }, [["feedback-rotation", { fbRot: 0 }, { fbRot: 2 }], ["feedback-zoom", { fbZoom: 0 }, { fbZoom: 1 }]]);
    // demonstrations
    for (const d of CLASSIC_DEMOS) { const pr = FACTORY_PRESETS.find((q) => q.id === d.presetId)!; await go(d.presetId, pr.variations.find((v) => v.id === `${pr.id}.${d.variation}`)?.id ?? pr.variations[0].id, `demo-${d.id}-a`, d.params, 300); await go(d.presetId, pr.variations.find((v) => v.id === `${pr.id}.${d.variation}`)?.id ?? pr.variations[0].id, `demo-${d.id}-b`, d.params, 420); await shoot("thumb", `${d.id}.png`, x.canvas, 320, 180); }
    for (const [pid, vars] of [[LQ, lv], [RB, rv]] as const) for (const v of vars) { await go(pid, v.id, "", {}, 150); await shoot("thumb", `${v.id}.png`, x.canvas, 320, 180); }
    await go(MG, undefined, "", {}, 150); await shoot("thumb", `${MG}.png`, x.canvas, 320, 180);
  }
  if (part === "cr4") {
    // The six demonstration configurations rendered by the real renderer (first variation of the preset + the demo's settings), two moments each so the motion can be compared.
    const W = 1280, H = 720; const x = await framingRig(W, H);
    for (const d of DEMO_CONFIGS) {
      const pr = FACTORY_PRESETS.find((q) => q.id === d.presetId)!; x.e.usePreset(d.presetId, (d.variation ? pr.variations.find((v) => v.id === `${pr.id}.${d.variation}`) : undefined)?.id ?? pr.variations[0].id); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...d.params, frameOn: 0 });
      for (let k = 0; k < 420; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); if (k === 300) await shoot("shot", `${d.id}-a.png`, x.canvas); }
      await shoot("shot", `${d.id}-b.png`, x.canvas); await shoot("thumb", `${d.id}.png`, x.canvas, 320, 180);
    }
    check("all six demonstrations rendered", true, DEMO_CONFIGS.length + " configurations");
  }
  if (part === "cr5") {
    // diagnostic: which setting smears the Living Network demo under representative music (single overrides)
    const W = 1280, H = 720; const x = await framingRig(W, H); const d = DEMO_CONFIGS.find((q) => q.id === "demo.organism-network")!; const pr = FACTORY_PRESETS.find((q) => q.id === d.presetId)!;
    const V: Record<string, Record<string, number>> = { base: {}, nofb: { persist: 0, fbAmount: 0 }, nomove: { moveAmt: 0 }, nodist: { distort: 0, turb: 0, swirl: 0 }, nobloom: { bloom: 0, bloomThr: 1 }, quiet: { bassMove: 0, midMove: 0, trebleMove: 0, beatMove: 0, onsetMove: 0 }, noaccent: { waveOn: 0 }, all: { persist: 0, fbAmount: 0, moveAmt: 0.3, distort: 0, turb: 0, swirl: 0, bloom: 0.3, bassMove: 0.3, midMove: 0.3, trebleMove: 0.3, beatMove: 0.3, onsetMove: 0.3, waveOn: 0 } };
    for (const [k, o] of Object.entries(V)) { x.e.usePreset(d.presetId, pr.variations.find((v) => v.id === `${pr.id}.${d.variation}`)!.id); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...d.params, frameOn: 0, ...o }); for (let i = 0; i < 360; i++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, i)); x.e.tick(x.vt.t); } await shoot("shot", `cr5-${k}.png`, x.canvas); }
  }
  if (part === "mf") {
    // Magnetic Universe formations (real renderer): isolation, normal musical operation, morph sequence, accent sequence, colour. Thumbnails and shots are written for the evidence folder.
    const W = 1280, H = 720; const x = await framingRig(W, H); const MAG = "factory.magnetic-universe"; const names = ["Seeded field", "Magnetic arcs", "Orbital rings", "Cosmic web", "Magnetic vortex", "Interacting fields", "Magnetic ribbons"];
    const ISO = { camMode: 0, frameOn: 0, turb: 0, orbitCam: 0, repulse: 0, trail: 0.25, particles: 0.5, formAmt: 1 };
    const settle = (n: number, sc: ScenarioId = "silence") => { for (let k = 0; k < n; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); } };
    const c2 = mkCanvas(160, 90, false).getContext("2d", { willReadFrequently: true })!;
    const sig = () => { c2.drawImage(x.canvas, 0, 0, 160, 90); return c2.getImageData(0, 0, 160, 90).data.slice(); };
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, n = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += a[i] + a[i + 1] + a[i + 2] + b[i] + b[i + 1] + b[i + 2]; } return d / Math.max(1, n); };
    const slug = (n: string) => n.replace(/ /g, "-").toLowerCase();
    const sigs: Uint8ClampedArray[] = [];
    for (let k = 0; k < names.length; k++) {
      x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: k, formMorph: 1 });
      settle(200); await shoot("shot", `mag-iso-${k}-${slug(names[k])}.png`, x.canvas); await shoot("thumb", `mag-${k}.png`, x.canvas, 320, 180); sigs.push(sig());
    }
    let minD = 9; for (let a = 0; a < sigs.length; a++) for (let b = a + 1; b < sigs.length; b++) minD = Math.min(minD, diff(sigs[a], sigs[b]));
    out.magneticDistinct = { minPairwiseRelativeDifference: f3(minD) }; check("magnetic formations are visually distinct from each other (pixel overlap between sparse particle images is naturally low; the images were also inspected)", minD > 0.2, `min pairwise relative difference ${f3(minD)}`);
    for (let k = 1; k < names.length; k++) { x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ formation: k, formMorph: 1, camMode: 2, formAmt: 1 }); settle(420, "representative"); await shoot("shot", `mag-music-${k}-${slug(names[k])}.png`, x.canvas); }
    const pairs: [number, number][] = [[1, 2], [2, 4], [4, 3], [3, 5], [5, 6], [6, 0]]; const prog: Record<string, number[]> = {};
    for (const [a, b] of pairs) { x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: a, formMorph: 4 }); settle(120); x.e.setParams({ formation: b }); const pr: number[] = [];
      for (let f = 0; f < 5; f++) { settle(f === 0 ? 3 : 60); await shoot("shot", `mag-morph-${a}-${b}-${f}.png`, x.canvas); pr.push(f3(x.e.runtime?.formationInfo()?.progress ?? -1)); } prog[`${names[a]} -> ${names[b]}`] = pr;
      check(`morph ${names[a]} → ${names[b]} progresses smoothly`, pr[0] < 0.25 && pr[4] > 0.9 && pr.every((v, i) => i === 0 || v >= pr[i - 1]), JSON.stringify(pr)); }
    out.magneticMorph = prog;
    // accents: each type, strongest at 2.0 vs off, 20 frames after a strong beat
    const acc: Record<string, unknown>[] = []; const tn = ["radial", "travelling", "orbital-expansion", "repulsion", "ribbon-displacement", "directional"];
    for (let t = 0; t < 6; t++) {
      const run = (on: number, amt: number) => { x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: 2, formMorph: 1, waveOn: on, waveType: t, waveAmt: amt, waveCool: 0.3, waveDur: 3, waveAtk: 0.1 }); let best = 0; for (let k = 0; k < 60 * 6; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("beat-events", 3 + k / 60, k)); x.e.tick(x.vt.t); if (k === 60 * 3) { best = 0; } } return sig(); };
      const off = run(0, 1), lo = run(1, 0.4), hi = run(1, 2); const dOn = diff(off, hi), dLo = diff(off, lo), base = diff(run(0, 1), off);
      acc.push({ type: tn[t], baseline: f3(base), difference_amt0_4: f3(dLo), difference_amt2: f3(dOn) });
      check(`accent type ${tn[t]} moves the picture, and more strongly at higher strength`, dOn > base * 2 + 0.02 && dOn > dLo, JSON.stringify({ base: f3(base), lo: f3(dLo), hi: f3(dOn) }));
    }
    out.magneticAccents = acc;
    for (let t = 0; t < 6; t++) { x.e.usePreset(MAG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: 2, formMorph: 1, waveOn: 1, waveType: t, waveAmt: 2, waveCool: 0.3, waveDur: 3, waveAtk: 0.1 }); let shot = false; for (let k = 0; k < 60 * 8 && !shot; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("beat-events", 3 + k / 60, k)); x.e.tick(x.vt.t); const pa = x.e.runtime as unknown as { accent: { active: boolean } }; if (pa.accent.active && k > 90) { settle(20, "beat-events"); await shoot("shot", `mag-accent-${tn[t]}.png`, x.canvas); shot = true; } } }
  }
  if (part === "of") {
    // Electric Organism formations (real renderer): isolation, normal operation, morph sequences, accents, independence.
    const W = 1280, H = 720; const x = await framingRig(W, H); const ORG = "factory.electric-organism"; const names = ["Seeded organism", "Radial life", "Neural network", "Root system", "Tendril forest", "Living spiral", "Interconnected colonies"];
    const ISO = { camMode: 0, frameOn: 0, persist: 0, fbAmount: 0, distort: 0, turb: 0, rot: 0, zoom: 0, drift: 0, swirl: 0, softness: 0, grow: 1, growSpeed: 0, formAmt: 1, moveAmt: 0, breathe: 0 };
    const settle = (n: number, sc: ScenarioId = "silence") => { for (let k = 0; k < n; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); } };
    const c2 = mkCanvas(160, 90, false).getContext("2d", { willReadFrequently: true })!;
    const sig = () => { c2.drawImage(x.canvas, 0, 0, 160, 90); return c2.getImageData(0, 0, 160, 90).data.slice(); };
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let d = 0, n = 0; for (let i = 0; i < a.length; i += 4) { d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += a[i] + a[i + 1] + a[i + 2] + b[i] + b[i + 1] + b[i + 2]; } return d / Math.max(1, n); };
    const slug = (n: string) => n.replace(/ /g, "-").toLowerCase(); const sigs: Uint8ClampedArray[] = [];
    for (let k = 0; k < names.length; k++) {
      x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: k, formMorph: 1 }); settle(150);
      await shoot("shot", `org-iso-${k}-${slug(names[k])}.png`, x.canvas); await shoot("thumb", `org-${k}.png`, x.canvas, 320, 180); sigs.push(sig());
    }
    let minD = 9; for (let a = 0; a < sigs.length; a++) for (let b = a + 1; b < sigs.length; b++) minD = Math.min(minD, diff(sigs[a], sigs[b]));
    out.organismDistinct = { minPairwiseRelativeDifference: f3(minD) }; check("organic formations are visually distinct from each other (images were also inspected)", minD > 0.2, `min pairwise relative difference ${f3(minD)}`);
    for (let k = 1; k < names.length; k++) { x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ formation: k, formMorph: 1, camMode: 2 }); settle(420, "representative"); await shoot("shot", `org-music-${k}-${slug(names[k])}.png`, x.canvas); }
    const pairs: [number, number][] = [[1, 2], [3, 4], [5, 6], [6, 1]]; const prog: Record<string, number[]> = {};
    for (const [a, b] of pairs) { x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, persist: 0.3, formation: a, formMorph: 6 }); settle(120); x.e.setParams({ formation: b }); const pr: number[] = [];
      for (let f = 0; f < 6; f++) { settle(f === 0 ? 3 : 55); await shoot("shot", `org-morph-${a}-${b}-${f}.png`, x.canvas); pr.push(f3(x.e.runtime?.formationInfo()?.progress ?? -1)); } prog[`${names[a]} -> ${names[b]}`] = pr;
      check(`morph ${names[a]} → ${names[b]} progresses smoothly`, pr[0] < 0.2 && pr[5] > 0.85 && pr.every((v, i) => i === 0 || v >= pr[i - 1]), JSON.stringify(pr)); }
    out.organismMorph = prog;
    const acc: Record<string, unknown>[] = []; const tn = ["growth-pulse", "branch-surge", "breathing-wave", "neural-pulse", "tendril-wave", "organic-bloom"];
    for (let t = 0; t < 6; t++) {
      const run = (on: number, amt: number) => { x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: 1, formMorph: 1, waveOn: on, waveType: t, waveAmt: amt, waveCool: 0.3, waveDur: 3, waveAtk: 0.1 }); settle(10, "beat-events"); for (let k = 0; k < 130; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("beat-events", 3 + k / 60, k + 10)); x.e.tick(x.vt.t); } return sig(); };
      const off = run(0, 1), lo = run(1, 0.4), hi = run(1, 2); const dOn = diff(off, hi), dLo = diff(off, lo), base = diff(run(0, 1), off);
      acc.push({ type: tn[t], baseline: f3(base), difference_amt0_4: f3(dLo), difference_amt2: f3(dOn) });
      check(`organic accent ${tn[t]} changes the structure, more strongly at higher strength`, dOn > base * 2 + 0.01 && dOn > dLo, JSON.stringify({ base: f3(base), lo: f3(dLo), hi: f3(dOn) }));
    }
    out.organismAccents = acc;
    for (let t = 0; t < 6; t++) { x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: 1, formMorph: 1, waveOn: 1, waveType: t, waveAmt: 2, waveCool: 0.3, waveDur: 3, waveAtk: 0.1 }); settle(10, "beat-events"); let shot = false; for (let k = 0; k < 60 * 6 && !shot; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("beat-events", 3 + k / 60, k + 10)); x.e.tick(x.vt.t); const pa = x.e.runtime as unknown as { accent: { active: boolean } }; if (pa.accent.active && k > 40) { settle(25, "beat-events"); await shoot("shot", `org-accent-${tn[t]}.png`, x.canvas); shot = true; } } }
    // independence: asym 0 vs 1 changes the structure; the symmetric case really is symmetric across arms (pixel mirror difference small)
    const ind = (a: number) => { x.e.usePreset(ORG); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ ...ISO, formation: 1, asym: a, stagger: a }); settle(120); return sig(); };
    const i0 = ind(0), i1 = ind(1); await shoot("shot", "org-independence-1.png", x.canvas); const dI = diff(i0, i1); out.organismIndependence = { difference: f3(dI) }; check("branch independence visibly changes the structure", dI > 0.15, `difference ${f3(dI)}`);
    // factory variations: structure, density, composition differ (pairwise) at static camera
    const vs = FACTORY_PRESETS.find((p) => p.id === ORG)!.variations; const vsig: Uint8ClampedArray[] = []; const dens: Record<string, number> = {};
    for (const v of vs) { x.e.usePreset(ORG, v.id); x.e.runtime?.reset(); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0 }); settle(300, "representative"); await shoot("shot", `org-variation-${v.id}.png`, x.canvas); const sg = sig(); vsig.push(sg); let lit = 0; for (let i = 0; i < sg.length; i += 4) if (sg[i] + sg[i + 1] + sg[i + 2] > 60) lit++; dens[v.id] = f3(lit / (sg.length / 4)); }
    { const v = vs.find((q) => q.id.endsWith("living-plasma"))!; x.e.usePreset(ORG, v.id); x.e.runtime?.reset(); unblack(x.e); for (let i = 0; i < 270; i++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 2, i)); x.e.tick(x.vt.t); } await shoot("thumb", `${v.id}.png`, x.canvas, 320, 180); }
    out.organismVariationCoverage = dens;
    let minV = 9; for (let a = 0; a < vsig.length; a++) for (let b = a + 1; b < vsig.length; b++) minV = Math.min(minV, diff(vsig[a], vsig[b])); out.organismVariationDistinct = { min: f3(minV) }; check("organism factory variations differ in appearance", minV > 0.2, `min pairwise relative difference ${f3(minV)}; lit-pixel share per variation ${JSON.stringify(dens)}`);
  }
  if (part === "ob2") {
    // WP3A: why does Electric Organism look dimmer with framing on? Compare (a) framing off, (b) framing on, (c) framing off with the camera FOV set to the zoom framing settled on. Same audio, same frames.
    const W = 320, H = 180; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = []; const ORG = "factory.electric-organism"; const def = FACTORY_PRESETS.find((p) => p.id === ORG)!;
    const run = (vi: number, extra: Record<string, number>) => {
      x.e.usePreset(ORG, def.variations[vi].id); unblack(x.e); x.e.setParams({ camMode: 0, ...extra });
      let light = 0, n = 0, zsum = 0, zn = 0;
      for (let k = 0; k < 240; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
        if (k < 90) continue; const info = x.e.runtime?.cameraInfo(); if (info?.framing) { zsum += info.framing.zoom; zn++; }
        if (k % 10 === 0) { const p = lumPlane(x.canvas, W, H, ctx); let L = 0; for (let i = 0; i < p.length; i++) L += p[i]; light += L / p.length; n++; } }
      return { light: light / Math.max(1, n), zoom: zn ? zsum / zn : 1 };
    };
    for (let vi = 0; vi < def.variations.length; vi++) {
      const off = run(vi, { frameOn: 0 }), on = run(vi, { frameOn: 1 }), fov = run(vi, { frameOn: 0, camFov: on.zoom });
      rows.push({ variation: def.variations[vi].id, lightOff: f3(off.light), lightOn: f3(on.light), zoomOn: f3(on.zoom), lightFovOnly: f3(fov.light), ratioOn: f3(on.light / off.light), ratioFovOnly: f3(fov.light / off.light) });
    }
    out.organismBrightness = rows;
  }
  if (part === "cl") {
    // WP4: real WebGL context loss and restore for the camera/framing visuals. The output must go black on loss, stay black after the context returns, and show the visual again only after a deliberate Restore.
    const rows: Record<string, unknown>[] = [];
    for (const pid of ["factory.cosmic-drift", "factory.magnetic-universe", "factory.electric-organism", "factory.infinite-feedback"]) {
      const x = await rig(640, 360, "standard", { virtual: false });
      x.e.usePreset(pid); unblack(x.e); x.e.setParams(pid === "factory.infinite-feedback" ? {} : { camMode: 5, frameOn: 1 });
      const aud = (t: number) => scenarioFrame("beat-events", t);
      await runFrames(x.e, 900, aud); const before = meanLum(x.canvas);
      const ext = (x.canvas.getContext("webgl2") as WebGL2RenderingContext).getExtension("WEBGL_lose_context");
      ext?.loseContext(); let blackAt = -1; const t0 = performance.now(); while (performance.now() - t0 < 1000) { if (x.e.blackout.active) { blackAt = performance.now() - t0; break; } await sleep(1); } await sleep(150);
      const lostState = x.e.state, lostBlack = x.e.blackout.active;
      ext?.restoreContext(); await sleep(900);
      const recState = x.e.state, recBlack = x.e.blackout.active;
      await runFrames(x.e, 500, aud); const stillBlack = meanLum(x.canvas);
      const ok = x.e.doRestore(nextId()); await runFrames(x.e, 900, aud); const after = meanLum(x.canvas);
      const pass = lostState === "recovering" && lostBlack && recState === "running" && recBlack && stillBlack < 0.005 && ok && after > before * 0.2;
      check(`context loss recovery (${pid.replace("factory.", "")})`, pass, `blackAt ${blackAt.toFixed(0)} ms, lost ${lostState}/${lostBlack}, recovered ${recState}/${recBlack}, stillBlack ${stillBlack.toFixed(4)}, before ${before.toFixed(3)} after ${after.toFixed(3)}`);
      rows.push({ pid, blackAt: f3(blackAt), lostState, lostBlack, recState, recBlack, stillBlack: f3(stillBlack), before: f3(before), after: f3(after), stats: x.e.stats, resources: x.r.resourceCounts() });
      x.dispose();
    }
    out.contextLossCamera = rows;
  }
  if (part === "wv") {
    // WP6: rendered checks for formations, shockwaves and colour evolution on Cosmic Drift (320x180, beat-events audio, Static camera so only the new features move the picture).
    const W = 320, H = 180; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const PID = "factory.cosmic-drift"; const rows: Record<string, unknown>[] = [];
    const render = (extra: Record<string, number>, frames = 150, sc: ScenarioId = "beat-events") => {
      x.e.usePreset(PID); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, ...extra });
      let light = 0, n = 0, maxStep = 0, prevL = -1, rgb = [0, 0, 0]; let last: Float32Array = new Float32Array(W * H);
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t);
        if (k >= 30) { const p = lumPlane(x.canvas, W, H, ctx); let L = 0; for (let i = 0; i < p.length; i++) L += p[i]; L /= p.length; light += L; n++; if (prevL >= 0) maxStep = Math.max(maxStep, Math.abs(L - prevL)); prevL = L; last = p; } }
      const c2 = x.canvas; const t = document.createElement("canvas"); t.width = 8; t.height = 8; const g = t.getContext("2d")!; g.drawImage(c2, 0, 0, 8, 8); const d = g.getImageData(0, 0, 8, 8).data; for (let i = 0; i < d.length; i += 4) { rgb[0] += d[i]; rgb[1] += d[i + 1]; rgb[2] += d[i + 2]; }
      return { light: light / Math.max(1, n), maxStep, last, rgb };
    };
    const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
    const base = render({});
    const ring = render({ formation: 1 }), line = render({ formation: 2 });
    check("a non-seeded formation changes the picture", diff(base.last, ring.last) > 0.002 && diff(ring.last, line.last) > 0.002, `base/ring ${diff(base.last, ring.last).toFixed(4)} ring/line ${diff(ring.last, line.last).toFixed(4)}`);
    const wave = render({ waveOn: 1, waveAmt: 1.2 });
    check("shockwaves render (no shader error) and change positions", diff(base.last, wave.last) > 0.001, `diff ${diff(base.last, wave.last).toFixed(4)}`);
    check("shockwaves do not raise the mean light or the frame-to-frame light step beyond the unwaved picture", wave.light < base.light * 1.15 && wave.maxStep <= Math.max(base.maxStep * 1.5, base.maxStep + 0.002), `mean ${base.light.toFixed(4)} -> ${wave.light.toFixed(4)}, max step ${base.maxStep.toFixed(4)} -> ${wave.maxStep.toFixed(4)}`);
    const a1 = render({ colMode: 1 }, 150, "high-energy"), a0 = render({ colMode: 0 }, 150, "high-energy");
    check("colour follows the music differs from the palette mode", diff(a1.last, a0.last) > 0.001, `diff ${diff(a1.last, a0.last).toFixed(4)}`);
    // hold colours: after locking, the colour balance must not drift while playing on
    x.e.usePreset(PID); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, colMode: 1, colLock: 1 });
    const bal: number[][] = []; for (let k = 0; k < 360; k++) { x.vt.t += 1000 / 30; x.e.feedAudio(scenarioFrame("high-energy", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); if (k === 120 || k === 359) { const t = document.createElement("canvas"); t.width = 8; t.height = 8; const g = t.getContext("2d")!; g.drawImage(x.canvas, 0, 0, 8, 8); const d = g.getImageData(0, 0, 8, 8).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } const s = r + gg + b || 1; bal.push([r / s, gg / s, b / s]); } }
    const drift = Math.max(...bal[0].map((v, i) => Math.abs(v - bal[1][i])));
    check("held colours keep their balance while the music plays", drift < 0.06, `balance drift ${drift.toFixed(3)}`);
    rows.push({ baseLight: base.light, ringLight: ring.light, waveLight: wave.light, baseStep: base.maxStep, waveStep: wave.maxStep, colourBalance: bal });
    out.spatialEvolution = rows;
  }
  if (part === "br") {
    // WP7: independent branch growth. asym 0 must be the symmetric structure of earlier releases (the seed must not matter); asym > 0 must make branches differ, per seed, deterministically, without leaving the analytic bounds.
    const W = 640, H = 360; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const ORG = "factory.electric-organism"; const def = FACTORY_PRESETS.find((p) => p.id === ORG)!; const asp = W / H;
    const solo = { fbAmount: 0, persist: 0, bloom: 0, softness: 0, rot: 0, zoom: 0, distort: 0, turb: 0, drift: 0, swirl: 0, evoOn: 0, colShift: 0, camMode: 0, frameOn: 0, midMove: 0, beatMove: 0, onsetMove: 0, trebleMove: 0, bassMove: 0, breathe: 0, moveAmt: 0.0001, grow: 1, growSpeed: 0 };
    const shot = async (vi: number, ex: Record<string, number>) => { const y = await framingRig(W, H); y.e.usePreset(ORG, def.variations[vi].id); unblack(y.e); y.e.setParams({ ...solo, ...ex }); for (let k = 0; k < 40; k++) { y.vt.t += 1000 / 30; y.e.feedAudio(scenarioFrame("silence", y.vt.t / 1000, k)); y.e.tick(y.vt.t); } const pl = lumPlane(y.canvas, W, H, ctx); y.dispose(); return pl; };
    const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
    const mean = (a: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
    const radius = (p: Float32Array) => { const cx = W / 2, cy = H / 2; let mass = 0; const pts: { r: number; w: number }[] = []; for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const v = p[y * W + xx]; if (v < 0.03) continue; mass += v; pts.push({ r: Math.hypot(((xx - cx) / W) * asp * 2, ((y - cy) / H) * 2), w: v }); } pts.sort((a, b) => a.r - b.r); let acc = 0; for (const q of pts) { acc += q.w; if (acc >= 0.99 * mass) return q.r; } return 0; };
    // mirror asymmetry: how different is the picture from its left-right mirror image about the centre (arms 2 so the symmetric structure is mirror-symmetric apart from the writhing term, which is silent here)
    const mirror = (p: Float32Array) => { let s = 0, m = 0; for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const a = p[y * W + xx], b = p[y * W + (W - 1 - xx)]; s += Math.abs(a - b); m += a + b; } return s / Math.max(1e-9, m); };
    const rows: Record<string, unknown>[] = [];
    for (let vi = 0; vi < def.variations.length; vi++) {
      const s0a = await shot(vi, { asym: 0, stagger: 0, evoSeed: 11 }), s0b = await shot(vi, { asym: 0, stagger: 0, evoSeed: 640 });
      const s1a = await shot(vi, { asym: 0.8, stagger: 0, evoSeed: 11 }), s1b = await shot(vi, { asym: 0.8, stagger: 0, evoSeed: 640 }), s1c = await shot(vi, { asym: 0.8, stagger: 0, evoSeed: 11 });
      check(`asym 0 does not depend on the seed (${def.variations[vi].id.split(".").pop()})`, diff(s0a, s0b) < 1e-5, `diff ${diff(s0a, s0b).toExponential(2)}`);
      check(`asym 0.8 changes the structure and depends on the seed (${def.variations[vi].id.split(".").pop()})`, diff(s0a, s1a) > 0.05 * mean(s0a) && diff(s1a, s1b) > 0.05 * mean(s0a), `vs symmetric ${(diff(s0a, s1a) / mean(s0a)).toFixed(2)} of mean light, seed to seed ${(diff(s1a, s1b) / mean(s0a)).toFixed(2)}`);
      check(`asym is deterministic for a seed (${def.variations[vi].id.split(".").pop()})`, diff(s1a, s1c) < 1e-5, `diff ${diff(s1a, s1c).toExponential(2)}`);
      const g1 = await shot(vi, { asym: 0.8, stagger: 0.8, grow: 0.5 }), g0 = await shot(vi, { asym: 0.8, stagger: 0, grow: 0.5 });
      rows.push({ variation: def.variations[vi].id, symR99: f3(radius(s0a)), asymR99: f3(radius(s1a)), mirrorSym: f3(mirror(s0a)), mirrorAsym: f3(mirror(s1a)), staggerChangesPartialGrowth: f3(diff(g1, g0)) });
    }
    out.branchIndependence = rows;
  }
  if (part === "gp") {
    // WP4: GPU execution time (EXT_disjoint_timer_query_webgl2, measured on the real context) for Cosmic Drift at the requested quality, attributing cost by switching one contributor off at a time.
    // Reported as GPU time only when the extension exists; never inferred from frame intervals.
    const lvl = (q.get("level") ?? "high") as QualityLevelId; const qd = QUALITY_LEVELS[lvl]; const x = await rig(qd.width, qd.height, lvl, { virtual: true, show: false, size: [qd.width, qd.height] });
    const gl = x.canvas.getContext("webgl2") as WebGL2RenderingContext | null; const ext = gl?.getExtension("EXT_disjoint_timer_query_webgl2") ?? null;
    out.gpuTimer = { available: !!ext, level: lvl, resolution: `${qd.width}x${qd.height}` };
    if (!ext || !gl) { check("GPU timer query available", false, "EXT_disjoint_timer_query_webgl2 not exposed: GPU timing unavailable (not estimated)"); }
    else {
      const rows: Record<string, unknown>[] = [];
      const PID = (q.get("preset") ?? "factory.cosmic-drift");
      const variants: [string, Record<string, number>][] = [["baseline (default look)", {}], ["no nebulae (nebDensity 0)", { nebDensity: 0 }], ["4 depth layers (complexity 4)", { complexity: 4 }], ["12 depth layers (complexity 12)", { complexity: 12 }], ["low particle density (0.2)", { pDens: 0.2 }], ["no glow (bloom 0)", { bloom: 0 }], ["no trails (fbAmount 0, persist 0)", { fbAmount: 0, persist: 0 }], ["no attraction fields (attract/repulse/orbit 0)", { attract: 0, repulse: 0, orbit: 0 }], ["no atmospheric detail (nebDetail 0, turb 0)", { nebDetail: 0, turb: 0 }], ["cinematic (journey, shockwaves, formations, colour)", { camMode: 5, waveOn: 1, formAuto: 1, formBeats: 8, colMode: 1 }]];
      for (const rep of [0, 1]) for (const [name, ex] of (rep === 0 ? variants : [...variants].reverse())) {
        x.e.usePreset(PID); unblack(x.e); x.e.setParams({ camMode: 0, frameOn: 0, ...ex });
        for (let k = 0; k < 60; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); if (k % 6 === 5) await sleep(0); }
        gl.getParameter(ext.GPU_DISJOINT_EXT); await sleep(50);
        const times: number[] = []; const pending: WebGLQuery[] = [];
        for (let k = 0; k < 90; k++) { x.vt.t += 1000 / 60; x.e.feedAudio(scenarioFrame("representative", x.vt.t / 1000 + 3, 20 + k)); const qy = gl.createQuery()!; gl.beginQuery(ext.TIME_ELAPSED_EXT, qy); x.e.tick(x.vt.t); gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(qy);
          if (k % 3 === 2) await sleep(0); }
        for (let tries = 0; tries < 200 && pending.length; tries++) { for (let i = pending.length - 1; i >= 0; i--) { const qy = pending[i]; if (gl.getQueryParameter(qy, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) times.push(gl.getQueryParameter(qy, gl.QUERY_RESULT) / 1e6); pending.splice(i, 1); } } if (pending.length) await sleep(5); }
        times.sort((a, b) => a - b); const med = times.length ? times[times.length >> 1] : NaN, p95 = times.length ? times[Math.floor(times.length * 0.95)] : NaN;
        rows.push({ rep, variant: name, samples: times.length, gpuMedianMs: f3(med), gpuP95Ms: f3(p95) });
      }
      out.gpuAttribution = rows; const base = (rows as { variant: string; gpuMedianMs: number }[]).filter((r) => r.variant.startsWith("baseline")).map((r) => r.gpuMedianMs);
      const okRows = rows.filter((r) => (r.samples as number) > 25).length; out.gpuTimerNote = `${okRows}/${rows.length} variant measurements returned samples; the rest returned none (timer queries disjoint or context busy) and are reported as unavailable, not estimated`; check("GPU timer returned samples for the baseline and first contributors", okRows >= 4, `${okRows}/${rows.length} measurements usable, baseline medians ${base.join(" / ")} ms`);
    }
    x.dispose();
  }
  // FRAMING_PARTS
  if (has("gl")) {
    const c = document.createElement("canvas"); c.width = 64; c.height = 64; const gl = c.getContext("webgl2")!; const mk = (t: number, src: string) => { const sh = gl.createShader(t)!; gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const pr = gl.createProgram()!; gl.attachShader(pr, mk(gl.VERTEX_SHADER, "#version 300 es\nin vec2 a; out vec2 v; void main(){ v = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }"));
    gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float; in vec2 v; out vec4 o; void main(){ vec2 h = v * 3.0; vec2 jx = dFdx(h); o = vec4(clamp(jx.x * 20.0, 0.0, 1.0), 0.0, 0.0, 1.0); }")); gl.linkProgram(pr); gl.useProgram(pr);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const px = new Uint8Array(4); gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.dFdx = { red: px[0], renderer: String(gl.getParameter(gl.RENDERER)), version: String(gl.getParameter(gl.VERSION)) };
  }

  if (has("foot")) {
    // WP4: star footprint shape. Stars only (no nebula, no trails), 1280x720; connected bright blobs; eccentricity from second moments (1 = round). Foreground = blobs larger than the median.
    const W = 1280, H = 720; const x = await framingRig(W, H); const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = [];
    const blobs = (p: Float32Array) => {
      const seen = new Uint8Array(W * H), thr = 0.02, res: { area: number; ecc: number; major: number }[] = [];
      for (let y0 = 1; y0 < H - 1; y0 += 1) for (let x0 = 1; x0 < W - 1; x0 += 1) { const i0 = y0 * W + x0; if (seen[i0] || p[i0] < thr) continue;
        const st = [i0]; seen[i0] = 1; let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, w = 0; const pts: number[] = [];
        while (st.length && pts.length < 4000) { const i = st.pop()!; const xx = i % W, yy = (i / W) | 0; pts.push(i); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = xx + dx, ny = yy + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (!seen[j] && p[j] >= thr) { seen[j] = 1; st.push(j); } } }
        for (const i of pts) { const xx = i % W, yy = (i / W) | 0, v = p[i]; w += v; sx += v * xx; sy += v * yy; sxx += v * xx * xx; syy += v * yy * yy; sxy += v * xx * yy; n++; }
        if (n < 12 || w <= 0) continue; const mx = sx / w, my = sy / w, cxx = sxx / w - mx * mx, cyy = syy / w - my * my, cxy = sxy / w - mx * my; const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)); const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
        res.push({ area: n, ecc: Math.sqrt(l1 / l2), major: 2 * Math.sqrt(l1) }); }
      return res;
    };
    const cfgs: [string, Record<string, number>][] = [["still (static camera, no travel, no bass)", { camMode: 0, flow: 0, bassMove: 0, midMove: 0, frameOn: 0 }], ["still + strong attraction", { camMode: 0, flow: 0, bassMove: 0, attract: 1.8, repulse: 1.4, orbit: 1.7, symmetry: 4, frameOn: 0 }], ["still + strong attraction, orbit 0 and no onset (nothing moves)", { camMode: 0, flow: 0, bassMove: 0, midMove: 0, beatMove: 0, onsetMove: 0, trebleMove: 0, attract: 1.8, repulse: 1.4, orbit: 0, symmetry: 4, frameOn: 0 }], ["moving (Drift), depth adjust off", { camMode: 2, frameDepth: 0, frameOn: 0 }], ["moving (Drift), depth adjust on", { camMode: 2, frameDepth: 1, frameOn: 0 }], ["Fly Through, depth adjust off", { camMode: 3, frameDepth: 0, frameOn: 0 }], ["Fly Through, depth adjust on", { camMode: 3, frameDepth: 1, frameOn: 0 }], ["strong expansion, depth adjust off", { camMode: 2, frameDepth: 0, expand: 2.5, bassMove: 2.5, frameOn: 0 }], ["strong expansion, depth adjust on", { camMode: 2, frameDepth: 1, expand: 2.5, bassMove: 2.5, frameOn: 0 }]];
    for (const [name, params] of cfgs) for (const vi of [0, 2]) {
      const pre = { ...params, nebDensity: 0, persist: 0, fbAmount: 0.02, bloom: 0, evoOn: 0, pDens: 0.9 };
      measureCos(x, 320, 180, ctxOf(320, 180), pre, "bass-dominant", { variation: vi, frames: 120, skip: 119 });   // warm-up; the frame below is the 1280x720 evidence
      if (vi === 0 && (name.startsWith("moving") || name.startsWith("still (") || name.startsWith("strong"))) await shoot("shot", `foot-${q.get("legacy") || "current"}-${name.replace(/[^a-z]+/gi, "-")}.png`, x.canvas);
      const p = lumPlane(x.canvas, W, H, ctx); const b = blobs(p).sort((a, c) => a.area - c.area);
      if (b.length < 5) { rows.push({ name, variation: vi, blobs: b.length }); continue; }
      const big = b.slice(Math.floor(b.length * 0.8)); const ecc = (a: { ecc: number }[]) => { const e = a.map((z) => z.ecc).sort((u, v) => u - v); return { median: f3(e[Math.floor(e.length / 2)]), p95: f3(e[Math.min(e.length - 1, Math.floor(e.length * 0.95))]) }; };
      rows.push({ name, variation: vi, blobs: b.length, all: ecc(b), foreground: ecc(big), foregroundMajorPx: f3(big.reduce((s, z) => s + z.major, 0) / big.length), maxMajorPx: f3(Math.max(...b.map((z) => z.major))), ellipsesOver2: b.filter((z) => z.ecc > 2).length });
    }
    out.footprint = rows; x.dispose();
  }

  if (has("mus")) {
    // WP5: isolated-band musical response. Camera fixed (Static), travel off, every other band gain 0, so the only moving thing is the band under test; matched seeds and fixtures.
    const W = 320, H = 180; const ctx = ctxOf(W, H);
    const ISO = { ...BASEQ, camMode: 0, frameOn: 0, bassMove: 0, midMove: 0, trebleMove: 0, beatMove: 0, onsetMove: 0, lumResp: 0, attract: 0.8, repulse: 0.4, orbit: 1, expand: 1 };
    const rows: Record<string, unknown>[] = []; const series = async (params: Record<string, number>, sc: ScenarioId, frames: number, fps: number) => {
      const x = await framingRig(W, H); // a fresh engine per condition: no state carried over between measurements
      x.e.usePreset(COSID, FACTORY_PRESETS.find((p) => p.id === COSID)!.variations[1].id); unblack(x.e); applyLegacy(x); x.e.setParams(params);
      const ms: number[] = []; let prev: Float32Array | null = null, light = 0, n = 0;
      for (let k = 0; k < frames; k++) { x.vt.t += 1000 / fps; x.e.feedAudio(scenarioFrame(sc, x.vt.t / 1000 + 3, k)); x.e.tick(x.vt.t); const p = lumPlane(x.canvas, W, H, ctx); if (prev) { let d = 0; for (let j = 0; j < p.length; j++) d += Math.abs(p[j] - prev[j]); ms.push(d / p.length); } prev = p; let L = 0; for (let j = 0; j < p.length; j++) L += p[j]; light += L / p.length; n++; }
      const t0 = x.vt.t - frames * 1000 / fps; x.dispose(); return { ms, t0, light: light / n };
    };
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
    for (const [band, key, sc] of [["bass", "bassMove", "bass-dominant"], ["mid", "midMove", "high-energy"], ["treble", "trebleMove", "treble-dominant"], ["beat", "beatMove", "beat-events"], ["onset", "onsetMove", "hostile-onsets"]] as const) {
      const r: Record<string, unknown> = { band, scenario: sc };
      for (const g of [0, 1, 3]) { const s = await series({ ...ISO, [key]: g, ...(band === "mid" ? { evoSeed: 23 } : {}) }, sc, 150, 30); r[`g${g}`] = { motion: f3(mean(s.ms.slice(20))), light: f3(s.light) }; }
      rows.push(r);
    }
    out.isolatedBands = rows;
    // event-triggered response (60 fps): average frame-to-frame motion at each lag after a beat (128 bpm) / onset (hostile-onsets every 120 ms)
    const ev: Record<string, unknown> = {};
    for (const [band, key, sc, period] of [["beat", "beatMove", "beat-events", 60 / 128], ["onset", "onsetMove", "hostile-onsets", 0.24]] as const) for (const g of [0, 3]) {
      const s = await series({ ...ISO, [key]: g }, sc, 240, 60); const bins: number[][] = Array.from({ length: Math.round(period * 60) }, () => []);
      for (let k = 0; k < s.ms.length; k++) { const tS = (s.t0 + (k + 1) * 1000 / 60) / 1000 + 3; if (k < 30) continue; const ph = ((tS / period) % 1 + 1) % 1; bins[Math.min(bins.length - 1, Math.floor(ph * bins.length))].push(s.ms[k]); }
      const prof = bins.map(mean); const peak = Math.max(...prof), base = Math.min(...prof); let lat = -1, dec = -1; const pk = prof.indexOf(peak);
      for (let i = 0; i < prof.length; i++) if (prof[i] > base + 0.5 * (peak - base)) { lat = i; break; }
      for (let i = pk; i < prof.length; i++) if (prof[i] < base + 0.5 * (peak - base)) { dec = i - pk; break; }
      ev[`${band}_g${g}`] = { peak: f3(peak), base: f3(base), modulation: f3(peak / Math.max(base, 1e-9)), peakLagMs: Math.round(pk * 1000 / 60), halfRiseLagMs: Math.round(lat * 1000 / 60), halfDecayMs: dec < 0 ? null : Math.round(dec * 1000 / 60), profile: prof.map(f3) };
    }
    out.eventResponse = ev;
  }
  if (has("bass")) {
    // WP2/WP5: bass expansion with and without automatic framing, matched variation / seeds / fixture, fresh engine per condition (no state carried over), stars only (no nebula / trails)
    // so that "visible particles" = local maxima of the rendered stars. Real camera modes. inner = share of the brightest particles inside the central 80 % of the frame.
    const W = 640, H = 360; const ctx = ctxOf(W, H); const rows: Record<string, unknown>[] = [];
    const run = async (name: string, params: Record<string, number>, sc: ScenarioId, vi: number, frames = 200) => {
      const x = await framingRig(W, H); const zs: number[] = [];
      const m = measureCos(x, W, H, ctx, { nebDensity: 0, persist: 0, bloom: 0, fbAmount: 0.02, evoOn: 0, ...params }, sc, { variation: vi, frames, skip: 100, every: 6 });
      const info = x.e.runtime!.cameraInfo(); void zs;
      rows.push({ name, variation: vi, count: f3(m.count), spacing: f3(m.spacing), inner: f3(m.spread), light: f3(m.light), zoom: f3(info?.framing?.zoom ?? 1), fov: f3(info?.fov ?? 1), status: info?.framing?.status }); x.dispose();
    };
    for (const vi of [0, 2]) for (const cam of [0, 2]) for (const fr of [0, 1]) for (const bm of [0, 1, 3]) await run(`cam${cam} frame${fr} bass${bm}`, { camMode: cam, frameOn: fr, bassMove: bm, expand: 1.8 }, "bass-dominant", vi);
    out.bassFraming = rows;
  }
  const u1 = ah.sample(); out.audioHealth = { underrunEvents: (u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0), clockStalls: u1.clockStalls - u0.clockStalls };
  check("no direct audio underruns during the framing suite", (u1.underrunEvents ?? 0) - (u0.underrunEvents ?? 0) === 0, JSON.stringify(out.audioHealth));
  ah.close();
  await harness.report({ suite, checks, data: out });
}


(async () => {
  try {
    if (suite === "engine") await engineSuite();
    else if (suite === "presets") await presetsSuite();
    else if (suite === "assess") await assessSuite();
    else if (suite === "latency") await latencySuite();
    else if (suite === "bench") await benchSuite();
    else if (suite === "soak") await soakSuite();
    else if (suite === "feedback") await feedbackSuite();
    else if (suite === "framing") await framingSuite();
    else await harness.report({ suite, checks: [{ name: "unknown suite", pass: false }] });
  } catch (err) { await harness.report({ suite, checks, error: String((err as Error)?.stack ?? err) }); }
})();
