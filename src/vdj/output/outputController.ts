/**
 * Audience output controller (S01), operator side. Owns the link to the audience window and everything the operator sees about it:
 * status, the chosen display, requested vs effective quality, measured frame rate, and the blackout latch. It never touches audio.
 *
 * Rules (each is tested):
 *  - Never starts by itself: output begins only from `start()`. It never defaults to the primary display.
 *  - If the chosen display disappears the output is suspended and the window closed; the picture is NOT moved to another screen and does NOT
 *    resume when the display returns — the operator must press Resume/Start.
 *  - Audience blackout is a latch kept here and enforced by the audience renderer. Visualiser/preset/quality changes, reconnection and renderer
 *    recovery never clear it; only `restore()` does. The operator's global blackout (state.blackout) is independent and always wins.
 *  - Control (blackout, restore, output settings, test pattern) is reliable (acknowledged); render state is latest-wins.
 */
import { StateSender, type PortLike } from "../engine/transport";
import type { AudienceStats, QualityLevelId, RenderState, TestPatternId } from "../contracts/render";
import { AUDIENCE_PROFILES, describeDisplay, effectiveTarget, findPreferred, normaliseDisplays, parseOutputSettings, type AudienceProfileId, type DisplayInfo, type OutputMode, type OutputSettings, type RawDisplay } from "./displays";
import { AudienceQualityController, type AutoLevel } from "./autoQuality";
import type { AspectId, FitMode } from "../contracts/render";

/**
 * Scene-change stagger (S01, measured): a heavy visual compiles its shaders on the shared GPU. Switching the preview and the audience window to it at the same
 * instant produced multi-second stalls and audio underruns in the integrated run, so the audience hears about a new scene this long after the preview does.
 * The audience keeps drawing its previous picture meanwhile; nothing is queued.
 */
export const SCENE_STAGGER_MS = 1500;
export type OutputStatus = "stopped" | "starting" | "active" | "blackout" | "unavailable" | "suspended" | "recovering";
export interface OpenRequest { displayId: number; mode: OutputMode; session: string }
export type BridgeEvent =
  | { type: "displays"; displays: RawDisplay[]; primaryId: number | null }
  | { type: "closed"; session: string; reason: "operator" | "user" | "display-lost" | "renderer-gone" | "shutdown" }
  | { type: "ready"; session: string }
  | { type: "mode"; session: string; mode: OutputMode };
/** What the Electron main process offers (preload → ipc). A test double implements the same shape. */
export interface OutputBridge {
  displays(): Promise<{ displays: RawDisplay[]; primaryId: number | null }>;
  open(req: OpenRequest): Promise<{ ok: true } | { ok: false; error: string }>;
  close(): Promise<void>;
  setMode(mode: OutputMode): Promise<boolean>;
  identify(): Promise<void>;
  onEvent(cb: (e: BridgeEvent) => void): () => void;
}
export interface OutputSnapshot {
  status: OutputStatus;
  statusText: string;
  notice: string | null;
  displays: DisplayInfo[];
  displayLabels: string[];
  display: DisplayInfo | null;
  preferredAvailable: boolean;
  canResume: boolean;
  settings: OutputSettings;
  requested: { profile: AudienceProfileId; width: number; height: number; fps: number };
  effective: { profile: AudienceProfileId; width: number; height: number; fps: number };
  reduced: string | null;
  /** Measured (not estimated) delay of the audience picture behind the operator engine; null until enough live reports. */
  pictureDelay: { lastMs: number; p95Ms: number; samples: number } | null;
  measured: { fps: number; p95Ms: number; view: AudienceStats["view"]; slowFrames: number; firstFrameMs: number | null; stale: boolean; lastReject: string; rejected: number } | null;
  latched: boolean;
  globalBlackout: boolean;
  testPattern: TestPatternId | null;
  transport: { inFlight: number; replaced: number; sent: number; rttMs: number | null; retransmits: number; rejectedInbound: number } | null;
  startupMs: number | null;
  previewCap: QualityLevelId | null;
}

export interface OutputDeps {
  bridge: OutputBridge;
  load(): OutputSettings;
  save(s: OutputSettings): void;
  now(): number;
  /** Operator audio health: true when the audio probe reports degraded playback (visual workload must drop). */
  audioDegraded?(): boolean;
  log?(level: "info" | "warn" | "error", msg: string): void;
}

export class OutputController {
  private settings: OutputSettings;
  private displays: DisplayInfo[] = [];
  private status: OutputStatus = "stopped";
  private notice: string | null = null;
  private sender: StateSender | null = null;
  private session = "";
  private sessionN = 0;
  private latched = false;
  private pattern: TestPatternId | null = null;
  private globalBlack = false;
  private listeners = new Set<() => void>();
  private snap: OutputSnapshot;
  private auto = new AudienceQualityController("standard");
  private openedAt = 0;
  private startupMs: number | null = null;
  private lastPeerAt = 0;
  private offBridge: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private shouldRun = false;
  private sentTarget = "";
  private lastAutoEval = 0;
  private reopenTried = 0;
  private lastScene = ""; private holdUntil = 0;

  constructor(private d: OutputDeps) {
    this.settings = parseOutputSettings(d.load());
    this.snap = this.build();
    this.offBridge = d.bridge.onEvent((e) => this.onBridge(e));
    void this.refreshDisplays();
  }

  // ───────────── store ─────────────
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getState = (): OutputSnapshot => this.snap;
  private emit(): void { this.snap = this.build(); for (const l of [...this.listeners]) { try { l(); } catch { /* listener errors must not break output */ } } }

  private effectiveProfile(): AudienceProfileId { return this.settings.profile === "automatic" ? this.auto.profile() : this.settings.profile; }
  private pref() { return findPreferred(this.settings, this.displays); }

  private build(): OutputSnapshot {
    const pref = this.pref();
    const disp = pref.state === "available" ? pref.display : null;
    const req = AUDIENCE_PROFILES[this.settings.profile];
    const effP = AUDIENCE_PROFILES[this.effectiveProfile()];
    const reqT = effectiveTarget(req, disp, this.settings.aspect);
    const effT = effectiveTarget(effP, disp, this.settings.aspect);
    const peer = this.sender?.peer ?? null;
    const live = this.status === "active" || this.status === "blackout";
    const stale = live && peer !== null && this.d.now() - this.lastPeerAt > 3000;
    const text: Record<OutputStatus, string> = {
      stopped: "Preview only — audience output is stopped", starting: "Starting audience output…", active: "Audience output active", blackout: "Audience output blacked out",
      unavailable: "Display unavailable — output suspended", suspended: "Output suspended — press Resume to continue", recovering: "Audience renderer recovering",
    };
    return {
      status: this.status, statusText: text[this.status], notice: this.notice,
      displays: this.displays, displayLabels: this.displays.map((x, i) => describeDisplay(x, i)), display: disp, preferredAvailable: pref.state === "available",
      canResume: (this.status === "unavailable" || this.status === "suspended") && pref.state === "available",
      settings: { ...this.settings },
      requested: { profile: this.settings.profile, width: reqT.width, height: reqT.height, fps: reqT.fps },
      effective: { profile: effP.id, width: peer && live ? peer.width : effT.width, height: peer && live ? peer.height : effT.height, fps: effT.fps },
      reduced: this.settings.profile === "automatic" ? this.auto.reason : null,
      pictureDelay: peer && live ? this.delayStat() : null,
      measured: peer && live ? { fps: peer.fps, p95Ms: peer.p95Ms, view: peer.view, slowFrames: peer.slowFrames, firstFrameMs: peer.firstFrameMs, stale, lastReject: peer.lastReject, rejected: peer.rejected } : null,
      latched: this.latched, globalBlackout: this.globalBlack, testPattern: this.pattern,
      transport: this.sender ? { inFlight: this.sender.stats.inFlight, replaced: this.sender.stats.replaced, sent: this.sender.stats.sent, rttMs: this.sender.stats.rttMs, retransmits: this.sender.stats.retransmits, rejectedInbound: this.sender.rejectedInbound } : null,
      startupMs: this.startupMs, previewCap: this.previewCap(),
    };
  }

  /** Is an audience window open or opening? (The Studio keeps its engine running without a preview while this is true.) */
  isLive(): boolean { return this.status === "active" || this.status === "blackout" || this.status === "starting" || this.status === "recovering"; }

  /** The highest preview quality allowed while the audience output is live (the preview is reduced before the audience picture is). */
  previewCap(): QualityLevelId | null {
    if (this.status !== "active" && this.status !== "blackout" && this.status !== "starting") return null;
    return this.settings.previewQuality === "auto" ? "low" : this.settings.previewQuality;
  }

  // ───────────── displays ─────────────
  async refreshDisplays(): Promise<void> {
    try { const r = await this.d.bridge.displays(); this.applyDisplays(r.displays, r.primaryId); } catch { this.d.log?.("warn", "Display list unavailable"); }
  }
  private applyDisplays(raw: RawDisplay[], primaryId: number | null): void {
    this.displays = normaliseDisplays(raw, primaryId);
    const pref = this.pref();
    if (this.shouldRun && (this.status === "active" || this.status === "blackout" || this.status === "starting" || this.status === "recovering")) {
      if (pref.state === "unavailable") { void this.suspendForDisplay(); }
      else { this.sendOutput(true); } // resolution or scaling changed: re-send the effective target
    } else if ((this.status === "unavailable") && pref.state === "available") {
      this.notice = "The audience display is connected again. Output stays off until you press Resume."; this.status = "suspended";
    } else if (this.status === "suspended" && pref.state === "unavailable") { this.status = "unavailable"; }
    this.emit();
  }
  private async suspendForDisplay(): Promise<void> {
    this.latched = true; this.shouldRun = false;
    this.teardownLink(); await this.d.bridge.close().catch(() => undefined);
    this.status = "unavailable"; this.notice = "The audience display was disconnected. Output is suspended and the picture has not been moved to another screen. DJ audio is unaffected.";
    this.d.log?.("warn", "Audience display unavailable; output suspended");
    this.emit();
  }

  // ───────────── settings ─────────────
  private persist(): void { try { this.d.save(this.settings); } catch { /* storage failure must not stop output */ } }
  selectDisplay(id: number): void {
    const d = this.displays.find((x) => x.id === id); if (!d) return;
    const moving = this.shouldRun;
    this.settings = { ...this.settings, displayId: d.id, displayLabel: d.label, displayWidth: d.pixelWidth, displayHeight: d.pixelHeight };
    this.persist();
    if (moving) { this.latched = true; void this.restart(); } else this.emit();
  }
  setMode(mode: OutputMode): void {
    this.settings = { ...this.settings, mode }; this.persist();
    if (this.shouldRun) void this.d.bridge.setMode(mode); this.emit();
  }
  setFit(fit: FitMode): void { this.settings = { ...this.settings, fit }; this.persist(); this.sendOutput(); this.emit(); }
  setAspect(aspect: AspectId): void { this.settings = { ...this.settings, aspect }; this.persist(); this.sendOutput(); this.emit(); }
  setProfile(profile: AudienceProfileId): void { this.settings = { ...this.settings, profile }; this.auto = new AudienceQualityController("standard"); this.persist(); this.sendOutput(); this.emit(); }
  setPreviewQuality(q: OutputSettings["previewQuality"]): void { this.settings = { ...this.settings, previewQuality: q }; this.persist(); this.emit(); }

  // ───────────── lifecycle ─────────────
  /** Start (or resume after suspension). Never runs without an explicit call, and never targets a display the operator did not choose. */
  async start(): Promise<boolean> {
    if (this.status === "starting") return false;
    await this.refreshDisplays();
    const pref = this.pref();
    if (pref.state === "unavailable") { this.status = this.status === "active" || this.status === "blackout" ? this.status : "unavailable"; this.notice = pref.reason + " Choose a display to start the audience output."; this.emit(); return false; }
    if (this.status === "active" || this.status === "blackout") return true;
    if (pref.display.primary && this.displays.length > 1) { /* allowed: the operator chose it explicitly; the UI warns */ }
    return this.open(pref.display, false);
  }
  private async open(display: DisplayInfo, recovery: boolean): Promise<boolean> {
    this.shouldRun = true; this.notice = null; this.status = recovery ? "recovering" : "starting"; this.emit();
    this.session = `aud-${++this.sessionN}-${Math.floor(this.d.now())}`;
    this.openedAt = this.d.now(); this.startupMs = null; this.sentTarget = "";
    const r = await this.d.bridge.open({ displayId: display.id, mode: this.settings.mode, session: this.session });
    if (!r.ok) { this.shouldRun = false; this.status = "stopped"; this.notice = `Audience output could not start: ${r.error}`; this.emit(); return false; }
    return true; // the status becomes active/blackout when the port arrives (attachPort)
  }
  /** The renderer glue calls this with the MessagePort the main process sent for this session. */
  attachPort(port: PortLike, session: string): boolean {
    if (session !== this.session || !this.shouldRun) { port.close?.(); return false; }
    this.teardownLink(false); this.lastScene = ""; this.holdUntil = 0; this.delaySamples = []; this.sentAt.clear();
    this.sender = new StateSender(port, session);
    this.sender.onPeer = () => { this.lastPeerAt = this.d.now(); if (this.sender?.peer) this.noteDelay(this.sender.peer); if (this.startupMs === null && this.sender?.peer?.firstFrameMs != null) { this.startupMs = Math.round(this.d.now() - this.openedAt); } };
    this.lastPeerAt = this.d.now();
    this.timer = setInterval(() => this.tick(), 1000);
    this.sendOutput(true);
    // A deliberate Start from "stopped" shows the picture; recovery, reconnection and a latched blackout keep it black until restore().
    if (!this.latched) { void this.sender.command({ type: "restore" }); this.status = "active"; } else { this.status = "blackout"; this.notice = "Audience output is blacked out. Press Restore to show the picture."; }
    this.reopenTried = 0;
    this.emit();
    return true;
  }
  private teardownLink(clearTimer = true): void {
    if (clearTimer && this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.sender) { this.sender.close(); this.sender = null; }
  }
  async stop(): Promise<void> {
    this.shouldRun = false; this.teardownLink(); await this.d.bridge.close().catch(() => undefined);
    this.status = "stopped"; this.notice = null; this.pattern = null; this.emit();
  }
  private async restart(): Promise<void> {
    this.teardownLink(); await this.d.bridge.close().catch(() => undefined);
    const pref = this.pref(); if (pref.state === "available") await this.open(pref.display, true); else await this.suspendForDisplay();
  }

  // ───────────── blackout / restore / patterns ─────────────
  async blackout(): Promise<boolean> {
    this.latched = true;
    if (this.sender) { const a = await this.sender.command({ type: "blackout" }); if (this.status === "active") this.status = "blackout"; this.emit(); return !!a?.ok; }
    this.emit(); return true;
  }
  /** The only way to clear the audience blackout. Refused while the link is down or the renderer is recovering. */
  async restore(): Promise<boolean> {
    if (!this.sender || (this.status !== "blackout" && this.status !== "active")) return false;
    const a = await this.sender.command({ type: "restore" });
    if (!a?.ok) { this.notice = "The audience renderer did not accept Restore" + (a?.error ? ` (${a.error})` : "") + "."; this.emit(); return false; }
    this.latched = false; this.status = "active"; this.notice = null; this.emit(); return true;
  }
  async showTestPattern(p: TestPatternId | null): Promise<void> {
    this.pattern = p; this.emit();
    if (!this.sender) return;
    const idx = this.displays.findIndex((x) => x.id === this.settings.displayId);
    await this.sender.command({ type: "testPattern", pattern: p, label: idx >= 0 ? `Display ${idx + 1}` : "Audience" });
  }
  identifyDisplays(): Promise<void> { return this.d.bridge.identify(); }

  // ───────────── state flow ─────────────
  /** seq -> operator time it was offered (bounded); used to measure how old the audience's picture is. */
  private sentAt = new Map<number, number>();
  private delaySamples: number[] = [];
  /** Measured picture delay: operator state offered -> drawn on the audience (excludes the 1.5 s hold after a visual change, which is reported separately). */
  private noteDelay(p: AudienceStats): void {
    if (p.view !== "live" || !p.drawnSeq) return;
    const sent = this.sentAt.get(p.drawnSeq);
    if (sent === undefined) return;
    const rtt = this.sender?.stats.rttMs ?? 0;
    const lag = this.d.now() - rtt / 2 - p.drawnAgeMs - sent;
    if (!Number.isFinite(lag)) return;
    this.delaySamples.push(Math.max(0, lag)); if (this.delaySamples.length > 30) this.delaySamples.shift();
  }
  private delayStat(): { lastMs: number; p95Ms: number; samples: number } | null {
    if (!this.delaySamples.length) return null;
    const d = [...this.delaySamples].sort((a, b) => a - b);
    return { lastMs: Math.round(this.delaySamples[this.delaySamples.length - 1]), p95Ms: Math.round(d[Math.min(d.length - 1, Math.floor(d.length * 0.95))]), samples: d.length };
  }
  /** Offer the operator engine's latest render state (latest-wins; nothing is queued). */
  /** VML: forward the layer composition to the audience window (no-op while no window is connected). */
  sendComposition(rev: number, json: string, transitionMs = 0, tr?: { kind: string; ms: number; at: number }): void { if (this.sender && (this.status === "active" || this.status === "blackout")) this.sender.sendComposition(rev, json, transitionMs, tr); }
  /** Creative Studio: shared visual transport state for the audience window (no-op while no window is connected). */
  sendLyrics(frame: unknown): void { if (this.sender && (this.status === "active" || this.status === "blackout")) this.sender.sendLyrics(frame); }
  sendClock(state: unknown): void { if (this.sender && (this.status === "active" || this.status === "blackout")) this.sender.sendClock(state); }
  /** True once the audience window's port is attached (the layer system uses it to (re)send the current composition). */
  hasPeerPort(): boolean { return !!this.sender; }
  offer(state: RenderState): void {
    this.globalBlack = state.blackout;
    const now = this.d.now();
    this.sentAt.set(state.seq, now); if (this.sentAt.size > 512) { const k = this.sentAt.keys().next().value; if (k !== undefined) this.sentAt.delete(k); }
    if (state.sceneId !== this.lastScene) { if (this.lastScene !== "") this.holdUntil = now + SCENE_STAGGER_MS; this.lastScene = state.sceneId; }
    if (now < this.holdUntil) return;
    if (this.sender && (this.status === "active" || this.status === "blackout")) this.sender.offer(state.session === this.session ? state : { ...state, session: this.session }); // the link has its own session id (the engine's is operator-side)
  }
  private sendOutput(force = false): void {
    if (!this.sender) return;
    const pref = this.pref(); const disp = pref.state === "available" ? pref.display : null;
    const t = effectiveTarget(AUDIENCE_PROFILES[this.effectiveProfile()], disp, this.settings.aspect);
    const key = `${this.settings.fit}|${this.settings.aspect}|${t.width}x${t.height}@${t.fps}/${t.detail}`;
    if (!force && key === this.sentTarget) return;
    this.sentTarget = key;
    void this.sender.command({ type: "setOutput", fit: this.settings.fit, aspect: this.settings.aspect, target: t });
  }
  private tick(): void {
    const peer = this.sender?.peer;
    if (this.settings.profile === "automatic" && peer && (this.status === "active")) {
      const now = this.d.now();
      if (now - this.lastAutoEval >= 1000) {
        this.lastAutoEval = now;
        const changed = this.auto.evaluate(now, { fps: peer.fps, p95Ms: peer.p95Ms, targetFps: peer.targetFps, live: peer.view === "live" }, !!this.d.audioDegraded?.());
        if (changed) this.sendOutput();
      }
    } else if (this.settings.profile === "automatic" && this.d.audioDegraded?.()) { this.auto.evaluate(this.d.now(), { fps: 0, p95Ms: 0, targetFps: 30, live: false }, true); this.sendOutput(); }
    this.emit();
  }
  /** Current automatic level (diagnostics). */
  get autoLevel(): AutoLevel { return this.auto.level; }
  get autoHistory() { return this.auto.history; }

  // ───────────── bridge events ─────────────
  private onBridge(e: BridgeEvent): void {
    if (e.type === "displays") { this.applyDisplays(e.displays, e.primaryId); return; }
    if (e.type === "mode") { if (e.session === this.session) { this.settings = { ...this.settings, mode: e.mode }; this.persist(); this.emit(); } return; }
    if (e.session !== this.session) return;
    if (e.type === "ready") return;
    if (e.type === "closed") {
      if (e.reason === "operator" || e.reason === "shutdown") return;
      this.teardownLink();
      if (e.reason === "display-lost") { void this.suspendForDisplay(); return; }
      // The window closed or its renderer died while the operator expected output. Preserve everything; reopen once, black, and require Restore.
      this.latched = true;
      const pref = this.pref();
      if (e.reason === "renderer-gone" && pref.state === "available" && this.shouldRun && this.reopenTried < 2) {
        this.reopenTried++; this.status = "recovering"; this.notice = "The audience renderer stopped and is being restarted. It will stay black until you press Restore."; this.emit();
        void this.open(pref.display, true); return;
      }
      this.shouldRun = false; this.status = "stopped";
      this.notice = e.reason === "user" ? "The audience window was closed. Press Start to open it again." : "The audience renderer stopped. Press Start to open it again.";
      this.emit();
    }
  }

  dispose(): void { this.teardownLink(); this.offBridge?.(); this.offBridge = null; void this.d.bridge.close().catch(() => undefined); this.listeners.clear(); }
}
