/**
 * Audience renderer (S01): runs inside the sandboxed audience window. It owns a SceneRenderer and a `StateReceiver`, and nothing else:
 * it never reads app state, files, devices or the network, and it never plays or analyses audio — the operator renderer owns the audio and
 * sends each frame's complete `RenderState` (which already carries the calibrated audio frame, camera/formation/response parameters,
 * palette, seed and resolved safety limits). The existing preset runtimes draw it, so every visualiser works unchanged.
 *
 * Blackout rules (kept identical to the operator engine):
 *  - starts black; only an operator `restore` command with a newer id clears the local blackout;
 *  - the operator's global blackout (state.blackout) always wins and needs no command: the next state shows black;
 *  - loss of the link (watchdog), context loss and renderer failure black out locally and are NOT cleared by traffic returning;
 *  - test patterns are static and are never shown while any blackout is active.
 */
import { type AudienceStats, type AudienceView, type ControlEnvelope, type FitMode, type OutputTarget, type RenderQuality, type RenderState, type TestPatternId } from "../contracts/render";
import { StateReceiver, realTimers, type PortLike, type Timers } from "../engine/transport";
import type { SceneRenderer } from "../engine/engine";
import { BlackoutState } from "../safety/blackout";
import { PresetRuntime } from "../presets/runtime";
import { presetById } from "../presets/registry";
import { SCENES, isSceneId, type Draw } from "../engine/scenes";
import { placePicture, type Placement } from "./displays";

export interface AudienceHost {
  /** Size/position the picture inside the window and set the drawing-buffer size. */
  layout(place: Placement, target: { width: number; height: number }): void;
  /** Show (or clear) a static test pattern instead of the picture. Only called with a pattern when no blackout is active. */
  pattern(p: { id: TestPatternId; label: string } | null): void;
  /** VML: called right after each drawn frame (same task, so the WebGL canvas is still readable). `black` = something is forcing black. */
  afterFrame?(state: RenderState, black: boolean): void;
}
export interface AudienceOptions {
  renderer: SceneRenderer;
  port: PortLike;
  session: string;
  now(): number;
  viewport(): { width: number; height: number };
  host: AudienceHost;
  timers?: Timers;
  failsafeMs?: number;
  /** ms timestamp at which the page started (for the first-frame measurement). */
  startedAt?: number;
  /** VML: a composition document arrived over the link. */
  onComposition?(rev: number, json: string, transitionMs: number, tr?: { kind: string; ms: number; at: number }): void;
  /** Creative Studio: shared visual transport update. */
  onClock?(state: unknown): void;
  onLyrics?(frame: unknown): void;
}

const BLACK: Draw = { background: [0, 0, 0], fill: 0, items: [], shaderLoops: 0, particleCount: 0 };
const DEFAULT_TARGET: OutputTarget = { width: 1280, height: 720, fps: 30, detail: 0.6 };
/** Black frames are drawn at a low rate: enough to clear the canvas and keep the context alive, cheap on the GPU. */
const BLACK_FPS = 10;
/** Link failsafe for the audience window. Longer than the 1.5 s VD0 default: a heavy visual can stall the operator for a second or two while shaders compile (measured in S01), which is not a lost link. */
export const AUDIENCE_FAILSAFE_MS = 4000;

export class AudienceRenderer {
  readonly blackout: BlackoutState;
  private receiver: StateReceiver;
  private cur: RenderState | null = null;
  private runtimes = new Map<string, PresetRuntime>();
  private fit: FitMode = "fit";
  private target: OutputTarget = { ...DEFAULT_TARGET };
  private pattern: { id: TestPatternId; label: string } | null = null;
  private lastDrawAt = -Infinity;
  private lastT: number | null = null;
  private lost = false;
  private stopped = false;
  private shown: string = "";
  // window statistics
  private winStart: number; private winFrames = 0; private winSlow = 0; private winDts: number[] = [];
  private lastReport = 0; fps = 0; p95 = 0; frames = 0; slow = 0; contextLosses = 0; rejected = 0;
  private firstFrameMs: number | null = null;
  private lastReject = "";
  private view: AudienceView = "waiting";
  /** Frame-time floor used for the "slow frame" count (2.2× the target interval, as in the operator quality controller). */
  private timers: Timers;

  constructor(private o: AudienceOptions) {
    this.timers = o.timers ?? realTimers;
    this.blackout = new BlackoutState(o.session, true);
    this.winStart = o.now(); this.lastReport = o.now();
    this.receiver = new StateReceiver(o.port, o.session, {
      onState: (s) => { this.cur = s; },
      onCommand: (env) => this.command(env),
      onComposition: (rev, json, t, tr) => this.o.onComposition?.(rev, json, t, tr),
      onClock: (s) => this.o.onClock?.(s),
      onLyrics: (f) => this.o.onLyrics?.(f),
      onFailsafe: () => { this.blackout.failsafe("failsafe"); },
      onReject: (r) => { this.rejected++; this.lastReject = r; },
    }, this.timers, o.failsafeMs ?? AUDIENCE_FAILSAFE_MS);
    o.renderer.onContextLost?.(() => this.onLost());
    o.renderer.onContextRestored?.(() => void this.onRestored());
    this.applyLayout();
  }

  // ── commands (reliable, idempotent by id; the receiver already rejects other sessions and stale ids) ──
  private command(env: ControlEnvelope): { ok: boolean; error?: string } {
    const c = env.cmd;
    switch (c.type) {
      case "blackout": this.blackout.blackout(env.id, env.session, "operator"); this.syncPattern(); return { ok: true };
      case "restore": {
        if (this.lost) return { ok: false, error: "renderer recovering" };
        const r = this.blackout.restore(env.id, env.session, "operator");
        if (r.ok) this.receiver.acknowledgeFailsafe();
        this.syncPattern();
        return r.ok ? { ok: true } : { ok: false, error: r.error };
      }
      case "setOutput": this.fit = c.fit; this.target = { ...c.target }; this.applyLayout(); return { ok: true };
      case "testPattern": this.pattern = c.pattern ? { id: c.pattern, label: c.label } : null; this.syncPattern(); return { ok: true };
      case "setScene": case "setQuality": return { ok: true }; // the audience follows the operator's states; these are accepted for protocol compatibility
      case "shutdown": this.stopped = true; this.blackout.failsafe("recovery"); this.o.host.pattern(null); return { ok: true };
    }
  }

  /** Is anything forcing black right now (local blackout, operator-global blackout, link failsafe, context loss)? */
  isBlack(): boolean { return this.blackout.active || this.lost || this.receiver.inFailsafe || !!this.cur?.blackout; }
  private syncPattern(): void {
    const show = this.pattern && !this.isBlack() ? this.pattern : null;
    const key = show ? `${show.id}:${show.label}` : "";
    if (key !== this.shown) { this.shown = key; this.o.host.pattern(show); }
  }
  private applyLayout(): void {
    const vp = this.o.viewport();
    this.o.host.layout(placePicture(vp.width, vp.height, this.target.width, this.target.height, this.fit), { width: this.target.width, height: this.target.height });
  }
  /** Call when the window was resized or its display metrics changed. */
  onViewportChanged(): void { this.applyLayout(); }

  private onLost(): void { this.lost = true; this.contextLosses++; this.blackout.failsafe("recovery"); this.syncPattern(); }
  private async onRestored(): Promise<void> {
    try { await this.o.renderer.init(); this.o.renderer.resize(this.target.width, this.target.height); this.lost = false; this.lastT = null; } catch { /* stays black; the operator sees "recovering" */ }
  }

  private qualityFor(): RenderQuality {
    const t = this.target;
    const level = t.height >= 1000 ? "high" : t.height >= 700 ? "standard" : t.height >= 450 ? "low" : "minimal";
    return { level, width: t.width, height: t.height, fps: t.fps, detail: t.detail };
  }
  private draw(st: RenderState, dt: number): Draw {
    if (isSceneId(st.sceneId)) return SCENES[st.sceneId].frame(st);
    let rt = this.runtimes.get(st.sceneId);
    if (!rt) {
      const def = presetById(st.sceneId);
      if (!def) return BLACK;
      rt = new PresetRuntime(def);
      this.runtimes.set(st.sceneId, rt);
    }
    rt.camera.setManualTarget(st.cam ?? null); // the operator's manual camera move (never saved; the audience follows it through its own smoothing)
    return rt.frame(st, dt);
  }

  private drawnSeq = 0; private drawnAt = 0; private lastNow = 0;
  /** One scheduler step (call from requestAnimationFrame). Returns true if a frame was drawn. */
  step(nowMs: number): boolean {
    if (this.stopped) return false;
    this.lastNow = nowMs;
    const black = this.isBlack();
    const pattern = !black && this.pattern;
    this.syncPattern();
    this.view = this.lost ? "recovering" : this.receiver.inFailsafe ? "failsafe" : pattern ? "pattern" : black ? "black" : !this.cur ? "waiting" : "live";
    const targetFps = black || pattern || !this.cur ? BLACK_FPS : this.target.fps;
    const interval = 1000 / targetFps;
    if (nowMs - this.lastDrawAt < interval - 2) { this.maybeReport(nowMs); return false; }
    const dtMs = this.lastDrawAt === -Infinity ? interval : nowMs - this.lastDrawAt;
    this.lastDrawAt = nowMs;
    let dt = this.lastT === null ? 0 : (nowMs - this.lastT) / 1000; this.lastT = nowMs;
    if (!Number.isFinite(dt) || dt < 0) dt = 0; dt = Math.min(dt, 0.1);
    if (this.lost) { this.maybeReport(nowMs); return false; }
    try {
      if (pattern) { /* the host shows the pattern; the picture canvas is hidden, nothing to draw */ }
      else if (black || !this.cur) {
        const bs = this.cur ? { ...this.cur, quality: this.qualityFor(), blackout: true } : this.fallbackState();
        this.o.renderer.render(BLACK, bs, dt);
        try { this.o.host.afterFrame?.(bs, true); } catch { /* contained */ }
      }
      else {
        const st: RenderState = { ...this.cur, quality: this.qualityFor(), blackout: false };
        this.o.renderer.render(this.draw(st, dt), st, dt);
        try { this.o.host.afterFrame?.(st, false); } catch { /* a layer failure never blanks the audience picture */ }
        this.drawnSeq = st.seq; this.drawnAt = nowMs;
        if (this.firstFrameMs === null) this.firstFrameMs = Math.max(0, nowMs - (this.o.startedAt ?? this.winStart));
      }
    } catch {
      this.blackout.failsafe("recovery");
    }
    if (this.view === "live") { this.frames++; this.winFrames++; this.winDts.push(dtMs); if (dtMs > interval * 2.2) { this.winSlow++; this.slow++; } }
    this.maybeReport(nowMs);
    return true;
  }
  private fallbackState(): RenderState {
    const q = this.qualityFor();
    return { version: 1, session: this.o.session, rev: 0, seq: 0, t: 0, sceneId: "eng.solid", seed: 1, animT: 0, audio: null, params: {}, palette: { hue: 0, saturation: 0, lightness: 0 }, quality: q, safety: { policyVersion: 0, mode: "blackout", brightness: 0, intensity: 0, motion: 0, beatPulse: 0, colourCyclesPerSec: 0, meanLuminance: 0, maxFlashesPerSecond: 0, minFlashSpacingMs: 1000, maxLuminanceSlewPerSec: 0 }, blackout: true };
  }

  private maybeReport(nowMs: number): void {
    if (nowMs - this.winStart >= 1000) {
      const secs = (nowMs - this.winStart) / 1000;
      const d = [...this.winDts].sort((a, b) => a - b);
      this.fps = this.view === "live" ? Math.round((this.winFrames / secs) * 10) / 10 : 0;
      this.p95 = d.length ? Math.round(d[Math.min(d.length - 1, Math.floor(d.length * 0.95))] * 10) / 10 : 0;
      this.winStart = nowMs; this.winFrames = 0; this.winSlow = 0; this.winDts = [];
    }
    if (nowMs - this.lastReport >= 1000) { this.lastReport = nowMs; this.report(); }
  }
  /** The measured status the operator displays. */
  stats(): AudienceStats {
    return { kind: "astat", session: this.o.session, view: this.view, fps: this.fps, p95Ms: this.p95, frames: this.frames, slowFrames: this.slow, width: this.target.width, height: this.target.height, targetFps: this.target.fps, contextLosses: this.contextLosses, rejected: this.rejected + this.receiver.stats.rejected, lastSeq: this.receiver.stats.lastSeq, globalBlackout: !!this.cur?.blackout, localBlackout: this.blackout.active, pattern: this.pattern && !this.isBlack() ? this.pattern.id : null, firstFrameMs: this.firstFrameMs, lastReject: this.lastReject, drawnSeq: this.drawnSeq, drawnAgeMs: this.drawnSeq ? Math.max(0, Math.round((this.lastNow - this.drawnAt) * 10) / 10) : 0 };
  }
  report(): void { try { this.o.port.postMessage(this.stats()); } catch { /* port closed */ } }
  get receiverStats() { return this.receiver.stats; }

  dispose(): void {
    this.stopped = true;
    this.receiver.close();
    this.runtimes.clear();
    try { this.o.renderer.dispose(); } catch { /* best effort */ }
  }
}
