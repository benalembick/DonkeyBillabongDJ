/**
 * VDJ Studio operator controller (VD1D WP2/WP3). The ONLY object the UI talks to. It owns the lifecycle of the real visual engine and
 * renderer for the Live Visuals workspace:
 *
 *   closed ──attach(canvas)──▶ starting ──▶ running ⇄ paused / frozen ──▶ stopped ──▶ (attach again) …   detach() ⇒ closed
 *
 * Nothing heavy exists while the workspace is closed: no renderer, no engine, no animation frame, no audio-analysis lease. The audio source
 * is the app's existing VisualAudioAdapter (SharedAnalysis); this class never creates an analyser, FFT or timer of its own for audio.
 * It never starts, stops, seeks or routes a deck, so opening/closing the workspace cannot interrupt playback.
 *
 * Safety: every configuration passes configGuard (clamp to the combined envelope, availability per profile, fingerprint freshness); the
 * engine enforces the same guard at runtime. Blackout is authoritative and latched: it is applied through the engine's BlackoutState,
 * is unaffected by preset/variation/palette/parameter changes and clears only through restore() (an explicit operator command). A new
 * session always starts blacked out. Persistence is the single VDJ settings document; no output/blackout state is ever stored.
 */
import { RESPONSE_PARAM_SPECS, RESPONSE_WEIGHT_IDS, RESPONSE_CUSTOM, readResponse, styleValues, type ResponseWeights } from "../presets/response";
import { OutputController, type OutputBridge } from "../output/outputController";
import type { CalibrationStatus } from "../audio/sensitivity";
import { SOURCE_LABELS, type VisualAudioFrame, type VisualAudioSource } from "../contracts/audioFrame";
import { VisualEngine, type SceneRenderer, type EngineState } from "../engine/engine";
import { AudioHealthProbe, DEFAULT_QUALITY_CONFIG, LEVEL_ORDER, QUALITY_LEVELS, QualityController, type AudioHealthSample } from "../engine/quality";
import type { QualityLevelId } from "../contracts/render";
import { factoryPalette, FACTORY_PALETTES, type Palette } from "../palette/palette";
import { BOOSTABLE_PARAM_IDS, ALL_GLOBAL_SPECS, FACTORY_PRESETS, effectiveMax, presetById, variationById } from "../presets/registry";
import { CLASSIC_DEMOS, DEMO_CONFIGS } from "../presets/creative";
import { deleteVariant, factoryLook, renameVariant, saveAsNew, type UserVariant } from "../presets/library";
import type { Mapping, TimingMode, ParamSpec, ParamValues, PresetDef } from "../presets/types";
import { allowedBoost, boostLimits, describeAdjustment, firstAvailableVariation, setAllowFlashRestricted, validateConfig, variationAvailability, variationForVariant, type Adjustment, type Availability } from "../safety/configGuard";
import { cameraCapabilities, CAMERA_MODES, CAMERA_MODE_LABELS, type CameraCapabilities } from "../camera/cameraService";
import { FRAMING_PARAM_IDS, FRAMING_STYLES, FRAMING_STYLE_FIELDS } from "../camera/framing";
import { SAFETY_PROFILE_IDS, type SafetyProfileId } from "../safety/policy";
import { DEFAULT_VDJ_SETTINGS, MAX_SETTINGS_BYTES, VDJ_SETTINGS_KEY, parseVdjSettings, serialiseChecked, utf8Bytes, type VdjSettings } from "../settings/settings";

export type StudioLifecycle = "closed" | "starting" | "running" | "paused" | "frozen" | "stopped" | "recovering" | "failed";
export type QualityChoice = QualityLevelId | "auto";

export interface AudioMonitor {
  source: VisualAudioSource;
  sourceLabel: string;
  /** "live" = measured from the app's audio; "simulated" = demonstration signal (never music); "none" = no frame / silent / not playing. */
  status: "live" | "simulated" | "none";
  statusText: string;
  bass: number | null;
  mid: number | null;
  treble: number | null;
  level: number | null;
  bpm: number | null;
  beat: number | null;
  beatConfidence: number | null;
  onset: boolean;
  silent: boolean;
  /** Frames per second the adapter is publishing (measured). */
  updateHz: number;
  /** CV2B.5 calibration monitor; null when there is no measured/simulated frame yet. Raw = fixed reference, calibrated = per-band normalised. */
  cal: {
    status: "Listening" | "Calibrating" | "Calibrated" | "Adapting" | "Quiet Passage" | "Silence" | "Manual";
    /** True when this visual uses the calibrated stream (Automatic sensitivity on). */
    applied: boolean;
    raw: { bass: number; mid: number; treble: number };
    calibrated: { bass: number; mid: number; treble: number };
    energy: number; rangeDb: number | null; gainDb: number;
    /** What the visual actually receives: the calibrated stream, or the legacy stream x manual gain. */
    manualGain: number;
    onset: boolean; onsetSens: number;
  } | null;
}

export interface StudioState {
  lifecycle: StudioLifecycle;
  /** IHA-01: the engine keeps rendering into a detached canvas while the workspace is closed (true) and who is keeping it alive. */
  background: boolean;
  retainedBy: string[];
  engineState: EngineState | "none";
  rendererLabel: string;
  blackout: boolean;
  blackoutReason: string | null;
  restricted: string | null;
  presetId: string | null;
  presetName: string | null;
  variationId: string | null;
  variationName: string | null;
  paletteId: string;
  paletteName: string;
  profile: SafetyProfileId;
  qualityRequested: QualityChoice;
  qualityEffective: QualityLevelId;
  /** Adaptive controller diagnostics: state, the level this workload can sustain, and why the level last changed (null before any change). */
  qualityState: { state: string; sustainable: QualityLevelId; lastReason: string | null; changes: number };
  fps: number;
  frameMs: number;
  particleCount: number;
  /** Measured by the renderer while a feedback visual is drawn; null otherwise. */
  /** Shared camera (CV2B.3B.1): capabilities of the current visual, the effective mode text and whether a temporary manual override is active. */
  /** Cosmic Drift: formation currently shown (after Next / automatic changes) and whether it is morphing; null for other visuals. */
  formation: { effective: number; morphing: boolean; next: number; progress: number; untilChange: number | null; fallback?: boolean } | null;
  /** Requested versus effective creative values where quality or a formation reduces them (node density, ring count, complexity, trail scale, warp factor). */
  effective: Record<string, number>;
  camera: { capabilities: CameraCapabilities; label: string; override: boolean; framing: { status: "off" | "stable" | "adjusting" | "override" | "limited"; zoom: number } | null } | null;
  feedback: { width: number; height: number; renderTargets: number; bloomWidth: number; bloomHeight: number; float: boolean; passesPerFrame: number } | null;
  /** Effective parameter values (after envelope) and what was adjusted. */
  params: ParamValues;
  adjustments: Adjustment[];
  adjustmentText: string[];
  /** What the safety policy actually applies right now (after profile caps). */
  appliedBrightness: number;
  appliedIntensity: number;
  requestedBrightness: number;
  requestedIntensity: number;
  audio: AudioMonitor;
  /** The operator's saved custom response style (null = none). */
  responseCustom: ResponseWeights | null;
  favourites: string[];
  userVariants: UserVariant[];
  /** Saved-settings storage: actual UTF-8 bytes of the stored document, the limit, and whether the last write was refused/failed or saved settings are protected read-only. */
  storage: { usedBytes: number; limitBytes: number; blocked: string | null };
  customPalettes: Palette[];
  /** True while the opt-in unassessed range is on (Performance profile only; session-only). */
  extendedRange: boolean;
  /** Persisted: flash-check-failed looks are selectable under Performance. */
  allowLockedLooks: boolean;
  notice: string | null;
  timingFallback: boolean;
  timing: "free" | "beat" | "bar";
  /** Increments on every state change (cheap change detection for useSyncExternalStore). */
  rev: number;
}

export interface StudioDeps {
  audio: {
    start(): void;
    stop(): void;
    setSource(s: VisualAudioSource): void;
    on(l: (f: VisualAudioFrame) => void): () => void;
    latest(): VisualAudioFrame | null;
    stats(): { updateHz: number };
    /** Forget learned sensitivity references (visual analysis only). */
    resetCalibration?(): void;
  };
  audioHealth(): AudioHealthSample | null;
  /** set returns false when the write failed (e.g. browser storage quota); undefined is treated as success. */
  store: { get(): string | null; set(v: string): boolean | void };
  /** May be asynchronous so the 3D library is only loaded when the workspace is first opened. */
  createRenderer(canvas: HTMLCanvasElement): SceneRenderer | Promise<SceneRenderer>;
  now(): number;
  raf(cb: () => void): number;
  caf(h: number): void;
  log(level: "info" | "warn" | "error", message: string): void;
  session?: string;
  /** Audience output bridge (S01). Absent in the browser and in tests that do not exercise output: the controller is then not created. */
  outputBridge?: OutputBridge;
}

const DEFAULT_PRESET_ID = "factory.spectrum-bars";

/** One visual as engine input, for drawers other than the Program (Projection Mapping shapes). */
export type ShapeLook =
  | { ok: true; presetId: string; look: { params: ParamValues; variant: number; reactivityId: string; mappings: Mapping[] | null; timing: TimingMode }; palette: Palette; profile: SafetyProfileId; custom: VdjSettings["custom"]; brightness: number; intensity: number; seed: number }
  | { ok: false; reason: string };
export interface VisualChoice { id: string; name: string }
export interface VisualChoices { saved: VisualChoice[]; factory: { name: string; items: VisualChoice[] }[] }

export class VdjStudio {
  private settings: VdjSettings;
  private canvas: HTMLCanvasElement | null = null;
  private engine: VisualEngine | null = null;
  private life: StudioLifecycle = "closed";
  private raf: number | null = null;
  private offAudio: (() => void) | null = null;
  private frame: VisualAudioFrame | null = null;
  private listeners = new Set<() => void>();
  private snap: StudioState;
  private rev = 0;
  private cmd = 0;
  private notice: string | null = null;
  private probe = new AudioHealthProbe();
  private qc: QualityController;
  private winStart = 0;
  private winFrames = 0;
  private winDts: number[] = [];
  private lastT = 0;
  private fps = 0;
  private frameMs = 0;
  private frozenAt: number | null = null;
  private needsFrame = false;
  private lastEmit = 0;
  private attachToken = 0;
  private adjustments: Adjustment[] = [];
  /** Last time the audio frame was not silent: the monitor only reports "silent" after a sustained second, so a quiet gap between beats does not flicker. */
  private lastLoudAt = 0;
  private startNotice: string | null = null;
  /** Audience output (S01); null when there is no bridge (browser mode). */
  readonly output: OutputController | null;
  private audioDegraded = false;
  /** Engine running without the preview canvas because the audience output is live (S01). */
  private headless = false;
  /** IHA-01: persistent Program. The workspace is mounted (a preview canvas is on screen). */
  private viewing = false;
  /** True while the engine renders into a canvas that is no longer on screen because something still needs the Program. */
  private background = false;
  private retainers = new Set<string>();
  /** Keep the Program engine alive (rendering to a detached canvas) after the workspace closes. Idempotent per id. */
  retain(id: string): () => void { if (!this.retainers.has(id)) { this.retainers.add(id); this.emit(); } return () => this.release(id); }
  release(id: string): void { if (this.retainers.delete(id)) { this.reconcile(); this.emit(); } }
  /** Release everything kept only for background use once nothing needs it. */
  private reconcile(): void {
    if (this.viewing || this.retainers.size > 0 || this.output?.isLive()) return;
    if (this.background || this.headless) { this.background = false; this.headless = false; this.teardown(); this.life = "closed"; this.notice = null; }
  }
  /** Start the Program engine without the workspace (detached canvas); only meaningful while something retains it. */
  async startBackground(): Promise<boolean> {
    if (this.engine) return true;
    if (typeof document === "undefined") return false;
    const ok = await this.attach(document.createElement("canvas"));
    if (ok) { this.background = true; this.viewing = false; this.emit(); }
    return ok;
  }

  constructor(private readonly d: StudioDeps) {
    this.settings = this.load();
    setAllowFlashRestricted(this.settings.allowLockedLooks);
    // Owner decision (S01 follow-up): a studio session opens in the Performance profile with the unassessed range on. A deliberate
    // choice of Standard or Custom is kept; the old "Family & Scouts" default (which nobody chose explicitly) is replaced. The flash /
    // luminance limits, blackout and the audio-protection ladder are not affected by either setting.
    if (this.settings.profile === "family") this.settings.profile = "performance";
    this.extendPending = this.settings.profile === "performance";
    this.qc = new QualityController(this.qualityConfig());
    this.output = d.outputBridge
      ? new OutputController({ bridge: d.outputBridge, load: () => this.settings.audience, save: (o) => { this.settings = { ...this.settings, audience: o }; this.persist(); }, now: () => d.now(), audioDegraded: () => this.audioDegraded, log: (l, m) => d.log(l, m) })
      : null;
    this.output?.subscribe(() => {
      this.applyPreviewCap();
      // The output ended while nobody is looking at the preview: release everything that was only kept for it.
      if (this.headless && !this.output?.isLive() && this.retainers.size === 0) { this.headless = false; this.teardown(); this.life = "closed"; this.notice = null; this.emit(); }
    });
    this.snap = this.build();
  }

  /** While the audience output is live the operator preview is reduced first (audience picture and audio keep priority). */
  private capApplied: QualityLevelId | null = null;
  private applyPreviewCap(): void {
    const cap = this.output?.previewCap() ?? null;
    if (cap === this.capApplied) return;
    this.capApplied = cap;
    const want = cap && LEVEL_ORDER.indexOf(cap) < LEVEL_ORDER.indexOf(this.settings.quality.level) ? cap : this.settings.quality.level;
    this.qc.setMaxLevel(want);
    if (this.engine && this.qc.level !== this.engine.level) this.engine.setLevel(this.qc.level);
  }

  // ───────────────────────── store ─────────────────────────
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getState = (): StudioState => this.snap;
  private emit(force = true): void {
    const now = this.d.now();
    if (!force && now - this.lastEmit < 120) return;
    this.lastEmit = now;
    this.snap = this.build();
    for (const l of [...this.listeners]) { try { l(); } catch { /* a listener must not break the controller */ } }
  }

  private load(): VdjSettings {
    let raw: string | null = null;
    try { raw = this.d.store.get(); } catch { raw = null; }
    const parsed = parseVdjSettings(raw);
    // Saved settings that exist but cannot be read (corrupt, too large, newer schema): do NOT overwrite them with defaults. They are left untouched until the operator deliberately starts fresh.
    if (raw && parsed.warnings.some((w) => /unreadable|too large|unsupported|not an object/.test(w))) this.protectedStore = "The saved settings on this computer could not be read, so changes are not being saved (your stored presets are left untouched).";
    this.storedBytes = raw ? utf8Bytes(raw) : 0;
    return parsed.settings;
  }
  private protectedStore: string | null = null;
  private storedBytes = 0;
  private storageBlock: string | null = null;
  /** Write the settings document. Returns false (and writes NOTHING) when the document would exceed the limit, the stored settings are protected, or the write failed. Never sheds or truncates presets. */
  private persist(): boolean {
    if (this.protectedStore) { this.storageBlock = this.protectedStore; return false; }
    try {
      const r = serialiseChecked(this.settings);
      if (!r.ok) { this.storageBlock = `The saved settings would be ${(r.bytes / 1024).toFixed(1)} of ${(r.limit / 1024).toFixed(0)} KiB, over the limit, so the change was not stored.`; return false; }
      if (this.d.store.set(r.json) === false) { this.storageBlock = "The browser refused the write (storage may be full), so the change was not stored."; return false; }
      this.storedBytes = r.bytes; this.storageBlock = null; return true;
    } catch { this.storageBlock = "Saved settings could not be written."; return false; }
  }
  /** Deliberate recovery for unreadable stored settings: starts fresh and allows saving again (the unreadable document is replaced on the next save). */
  discardUnreadableSettings(): void { this.protectedStore = null; this.settings = parseVdjSettings(null).settings; this.persist(); this.notice = "Saved settings were reset."; this.commit(); }
  /** What storing this exact settings document would take, without writing anything. */
  private fit(next: VdjSettings): { ok: true } | { ok: false; reason: string } {
    if (this.protectedStore) return { ok: false, reason: this.protectedStore };
    const r = serialiseChecked(next);
    if (r.ok) return { ok: true };
    return { ok: false, reason: `Not saved: this would make your saved settings ${(r.bytes / 1024).toFixed(1)} of ${(r.limit / 1024).toFixed(0)} KiB (currently ${(this.storedBytes / 1024).toFixed(1)} KiB). Nothing was changed and all existing presets are kept. Delete or replace a saved visual under "My saved visuals", then save again. Your current settings are still on screen.` };
  }
  private qualityConfig() {
    const q = this.settings.quality;
    return { ...DEFAULT_QUALITY_CONFIG, startLevel: q.level, maxLevel: q.level, adaptive: q.adaptive };
  }

  // ───────────────────────── derived ─────────────────────────
  private get vis() { return this.settings.visuals; }
  private currentPreset(): PresetDef | null { return this.vis.presetId ? presetById(this.vis.presetId) ?? null : null; }
  private allPalettes(): Palette[] { return [...FACTORY_PALETTES, ...this.vis.customPalettes]; }
  private paletteById(id: string): Palette { return this.allPalettes().find((p) => p.id === id) ?? (factoryPalette("neon") as Palette); }
  /** Parameter overrides in effect: the factory variation's values, then the operator's changes. */
  private overrides(): ParamValues {
    const p = this.currentPreset();
    const v = p ? variationForVariant(p, this.vis.variant) : undefined;
    return { ...(v?.params ?? {}), ...this.vis.params };
  }

  private build(): StudioState {
    const p = this.currentPreset();
    const v = p ? variationForVariant(p, this.vis.variant) : undefined;
    const e = this.engine;
    const cfg = p ? validateConfig({ presetId: p.id, variant: this.vis.variant, params: this.overrides(), profile: this.settings.profile, extendedRange: this.extended }) : null;
    const labelOf = (id: string) => [...(p?.params ?? []), ...ALL_GLOBAL_SPECS].find((s) => s.id === id)?.label ?? id;
    let appliedB = 0, appliedI = 0;
    if (e) { const st = e.buildState(this.d.now()); appliedB = st.safety.brightness; appliedI = st.safety.intensity; }
    const pal = this.paletteById(this.vis.paletteId);
    const rt = e?.runtime ?? null;
    return {
      lifecycle: this.life, background: this.background, retainedBy: [...this.retainers].sort(), engineState: e ? e.state : "none", rendererLabel: this.rendererLabel(),
      blackout: e ? e.blackout.active || e.restrictedReason !== null : true, blackoutReason: e ? (e.restrictedReason ? "restricted configuration" : e.blackout.snapshot().reason) : null,
      restricted: e?.restrictedReason ?? null,
      presetId: p?.id ?? null, presetName: p?.name ?? null, variationId: v?.id ?? null, variationName: v?.name ?? null,
      paletteId: pal.id, paletteName: pal.name, profile: this.settings.profile,
      qualityRequested: this.settings.quality.adaptive ? "auto" : this.settings.quality.level, qualityEffective: this.qc.level, qualityState: { state: this.qc.state, sustainable: this.qc.sustainable(this.d.now()), lastReason: this.qc.history.length ? this.qc.history[this.qc.history.length - 1].reason : null, changes: this.qc.history.length },
      effective: rt?.requestedVsEffective ? { ...rt.requestedVsEffective } : {},
      formation: p?.id === "factory.cosmic-drift" || p?.id === "factory.magnetic-universe" || p?.id === "factory.electric-organism" ? rt?.formationInfo() ?? null : null,
      camera: p && cameraCapabilities(p.id).modes.length ? { capabilities: cameraCapabilities(p.id), override: rt?.camera.override ?? false, framing: rt?.cameraInfo()?.framing ? { status: rt.cameraInfo()!.framing!.status, zoom: rt.cameraInfo()!.framing!.zoom } : null, label: rt?.cameraInfo()?.label ?? CAMERA_MODE_LABELS[CAMERA_MODES[Math.max(0, Math.min(5, Math.round(Number(cfg?.params.camMode ?? 2))))]] } : null,
      fps: this.fps, frameMs: this.frameMs, particleCount: rt?.status.particleCount ?? 0, feedback: e ? e.rendererFacts().feedback : null,
      params: cfg?.params ?? {}, adjustments: cfg?.adjustments ?? this.adjustments, adjustmentText: (cfg?.adjustments ?? []).map((a) => describeAdjustment(a, labelOf(a.param))),
      appliedBrightness: appliedB, appliedIntensity: appliedI, requestedBrightness: this.vis.brightness, requestedIntensity: this.vis.intensity,
      audio: this.monitor(cfg?.params ?? {}), responseCustom: this.settings.responseCustom, favourites: this.vis.favourites, userVariants: this.vis.userVariants, storage: { usedBytes: this.storedBytes, limitBytes: MAX_SETTINGS_BYTES, blocked: this.protectedStore ?? this.storageBlock }, customPalettes: this.vis.customPalettes,
      extendedRange: this.extendedRange(), allowLockedLooks: this.settings.allowLockedLooks, notice: this.notice, timingFallback: rt?.status.timingFallback ?? false, timing: this.vis.timing, rev: ++this.rev,
    };
  }
  private rendererLabel(): string {
    const c = this.canvas; if (!c || !this.engine) return "not running";
    try { const gl = c.getContext("webgl2") ?? c.getContext("webgl"); return gl ? "WebGL (hardware or software, as reported by the browser)" : "WebGL"; } catch { return "WebGL"; }
  }
  private monitor(params: ParamValues = {}): AudioMonitor {
    const f = this.frame ?? this.d.audio.latest();
    const src = this.settings.audioSource;
    const base = { source: src, sourceLabel: SOURCE_LABELS[src], updateHz: this.d.audio.stats().updateHz };
    if (!f) return { ...base, cal: null, status: "none", statusText: "No audio analysis yet", bass: null, mid: null, treble: null, level: null, bpm: null, beat: null, beatConfidence: null, onset: false, silent: true };
    const sim = !f.live;
    const silent = f.silent && this.d.now() - this.lastLoudAt > 1000;
    const status: AudioMonitor["status"] = sim ? "simulated" : silent || f.playback === "paused" || f.playback === "stopped" ? "none" : "live";
    const statusText = sim ? "SIMULATED — demonstration signal, not your music" : f.issue ? `No live audio: ${f.issue}` : silent ? "Live source is silent" : f.playback === "paused" || f.playback === "stopped" ? "Source is not playing" : "Live (measured from the app's audio)";
    const auto = (params.sensAuto ?? 1) > 0.5;
    const LABEL: Record<CalibrationStatus, NonNullable<AudioMonitor["cal"]>["status"]> = { listening: "Listening", calibrating: "Calibrating", calibrated: "Calibrated", adapting: "Adapting", quiet: "Quiet Passage", silence: "Silence" };
    const c = f.cal ?? null;
    const calInfo: AudioMonitor["cal"] = c ? { status: !auto ? "Manual" : silent ? "Silence" : LABEL[c.status], applied: auto, raw: { bass: c.rawBass, mid: c.rawMid, treble: c.rawTreble }, calibrated: { bass: c.bass, mid: c.mid, treble: c.treble }, energy: c.energy, rangeDb: c.rangeDb, gainDb: c.gainDb, manualGain: auto ? 1 : Math.pow(2, ((params.sensManual ?? 0.5) - 0.5) * 3), onset: c.onset, onsetSens: c.onsetSens } : null;
    return { ...base, cal: calInfo, status, statusText, bass: f.bass.v, mid: f.mid.v, treble: f.treble.v, level: f.level.v, bpm: f.bpm.v, beat: f.beatPulse.v, beatConfidence: f.bpm.v === null ? null : f.beatConfidence, onset: f.onset, silent };
  }

  // ───────────────────────── lifecycle ─────────────────────────
  /** Open the workspace: create the renderer and engine for this canvas (lazily) and start. Always starts blacked out. */
  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    this.viewing = true;
    if (this.engine && this.background && this.canvas !== canvas) {
      // The Program kept running off-screen: move it onto the new preview canvas, keeping every piece of state (no restart).
      this.engine.detachRenderer(); this.headless = true; this.background = false;
    } else if (this.engine && this.background) { this.background = false; this.emit(); return true; }
    if (this.engine && this.headless) {
      // The preview was closed while the audience output kept running: give the engine a renderer for the new canvas, keeping all state.
      this.canvas = canvas;
      try {
        const renderer = await this.d.createRenderer(canvas);
        if (!(await this.engine.attachRenderer(renderer))) { this.notice = "The preview could not restart; the audience output is unaffected."; this.emit(); return false; }
        this.headless = false; this.life = "running"; this.lastT = this.d.now(); this.winStart = this.lastT; this.applyPreviewCap(); this.emit(); return true;
      } catch { this.notice = "The preview could not restart; the audience output is unaffected."; this.emit(); return false; }
    }
    if (this.engine && this.canvas === canvas) return true;
    if (this.engine) this.teardown();
    const token = ++this.attachToken;
    this.canvas = canvas;
    this.life = "starting"; this.notice = this.startNotice; this.startNotice = null; this.emit();
    try {
      const renderer = await this.d.createRenderer(canvas);
      const level = this.qc.level;
      const engine = new VisualEngine({ session: this.d.session ?? `vdj-${this.d.now().toFixed(0)}`, renderer, profile: this.settings.profile, custom: this.settings.custom, nowMs: () => this.clock(), level, enforceGuard: true, seed: this.settings.seed });
      const ok = await engine.init();
      if (token !== this.attachToken) { engine.dispose(); return false; } // closed while starting
      if (!ok) { engine.dispose(); this.fail("The renderer could not start (WebGL unavailable)."); return false; }
      this.engine = engine;
      if (this.extendPending) { this.extendPending = false; if (this.settings.profile === "performance") { this.extended = true; engine.setExtendedRange(true); } }
      engine.start();
      this.applyConfig(true);
      this.applyRequests();
      this.d.audio.setSource(this.settings.audioSource);
      this.d.audio.start();
      this.offAudio = this.d.audio.on((f) => { this.frame = f; if (!f.silent) this.lastLoudAt = this.d.now(); this.engine?.feedAudio(f); });
      this.frame = this.d.audio.latest();
      this.life = "running"; this.lastT = this.d.now(); this.winStart = this.lastT;
      this.loop();
      this.emit();
      return true;
    } catch (err) {
      this.fail(`The renderer could not start: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
  private fail(msg: string): void { this.teardown(); this.life = "failed"; this.notice = msg; this.d.log("error", `VDJ Studio: ${msg}`); this.emit(); }

  /** Close the workspace: stop everything that was started and release the renderer. Safe to call repeatedly. */
  detach(): void {
    this.attachToken++; this.viewing = false;
    // IHA-01: something still needs the Program (colour sync, Virtual Stage, an operator "keep running"): keep rendering to the detached canvas.
    if (this.engine && !this.headless && this.retainers.size > 0) { this.background = true; this.emit(); return; }
    // S01: while the audience output is live the engine keeps running without the preview, so leaving this page does not blank the audience.
    if (this.engine && this.output?.isLive() && !this.headless) { this.engine.detachRenderer(); this.headless = true; this.canvas = null; this.fps = 0; this.frameMs = 0; this.emit(); return; }
    this.teardown();
    this.life = "closed"; this.notice = null; this.emit();
  }
  private teardown(keepContext = false): void {
    if (this.raf !== null) { this.d.caf(this.raf); this.raf = null; }
    this.offAudio?.(); this.offAudio = null;
    try { this.d.audio.stop(); } catch { /* releasing a lease must not throw into the UI */ }
    try { this.engine?.dispose(keepContext); } catch { /* disposal is best effort */ }
    this.extended = false; this.background = false; this.engine = null; this.canvas = null; this.frame = null; this.frozenAt = null; this.fps = 0; this.frameMs = 0;
  }

  private clock(): number { return this.frozenAt ?? this.d.now(); }

  /** VML: called once per drawn frame, in the same task as the render (so the WebGL canvas is still readable). */
  frameHook: ((st: import("../contracts/render").RenderState) => void) | null = null;
  /** VML: the preview canvas currently attached (the layer compositor reads the visualiser from it). */
  previewCanvas(): HTMLCanvasElement | null { return this.canvas; }
  private loop = (): void => {
    this.raf = this.d.raf(this.loop);
    const e = this.engine; if (!e) return;
    const now = this.d.now();
    if (this.life === "running" || this.life === "frozen" || this.life === "recovering" || e.state === "running") {
      if (e.state === "paused" && this.life !== "paused") e.start();
      if (this.life !== "paused" && this.life !== "stopped") {
        const dt = now - this.lastT;
        this.lastT = now;
        if (this.life === "running") { this.winFrames++; this.winDts.push(dt); }
        const st = e.tick(this.clock());
        if (st && this.output) this.output.offer(st);
        if (st && this.frameHook) { try { this.frameHook(st); } catch { /* a layer failure never stops the visualiser or the audio */ } }
      }
    }
    if (this.life === "paused" && this.needsFrame) { this.needsFrame = false; e.start(); e.tick(now); e.pause(); }
    if (e.state === "recovering" && this.life === "running") { this.life = "recovering"; this.emit(); }
    else if (e.state === "running" && this.life === "recovering") { this.life = "running"; this.emit(); }
    else if (e.state === "failed" && this.life !== "failed") { this.fail("The renderer failed and was stopped. Output is black."); return; }
    if (now - this.winStart >= 1000) this.window(now);
    this.emit(false);
  };

  private window(now: number): void {
    const secs = (now - this.winStart) / 1000;
    const dts = [...this.winDts].sort((a, b) => a - b);
    this.fps = this.life === "running" ? Math.round((this.winFrames / secs) * 10) / 10 : 0;
    this.frameMs = dts.length ? Math.round(dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))] * 10) / 10 : 0;
    if (this.headless) this.audioDegraded = this.probe.sample(this.d.audioHealth()).state === "degraded";
    if (this.life === "running" && this.engine && !this.headless) {
      const rep = this.probe.sample(this.d.audioHealth());
      this.audioDegraded = rep.state === "degraded";
      this.qc.notifyWorkload(now, this.engine.preset?.id ?? "scene");   // a different visual is a different workload: its grace period and remembered limit apply
      if (this.qc.level !== this.engine.level) this.engine.setLevel(this.qc.level);
      const dec = this.qc.evaluate(now, { fpsAchieved: this.winFrames / secs, p95FrameMs: this.frameMs, droppedFrames: 0 }, rep);
      if (dec.changed) { this.engine.setLevel(dec.level); this.notice = `Quality adapted to ${dec.level}${dec.reason === "audio-health" ? " to protect audio" : ""}.`; }
      if (dec.holdBlack && !this.engine.blackout.active) { this.engine.blackout.failsafe("failsafe"); this.notice = "Visuals were held black to protect audio. Restore them deliberately when ready."; }
    }
    this.winStart = now; this.winFrames = 0; this.winDts = [];
  }

  // ───────────────────────── transport ─────────────────────────
  start(): void {
    if (this.life === "stopped") { const c = this.canvas; if (c) { this.canvas = null; void this.attach(c); } return; }
    if (this.life === "paused" || this.life === "frozen") this.resume();
  }
  pause(): void {
    const e = this.engine; if (!e || this.life !== "running") return;
    e.pause(); this.life = "paused"; this.needsFrame = false; this.emit();
  }
  resume(): void {
    const e = this.engine; if (!e) return;
    if (this.life === "paused") { e.start(); e.resumeClock(); this.life = "running"; this.lastT = this.d.now(); }
    else if (this.life === "frozen") { this.frozenAt = null; e.resumeClock(); this.life = "running"; this.lastT = this.d.now(); }
    this.emit();
  }
  /** Freeze: keep rendering (so blackout is instant) but hold animation time and audio, so the picture stops evolving. */
  freeze(): void {
    const e = this.engine; if (!e || this.life !== "running") return;
    this.frozenAt = this.d.now(); this.life = "frozen"; this.emit();
  }
  stop(): void {
    if (!this.engine) return;
    const c = this.canvas;
    this.teardown(true); this.canvas = c; this.life = "stopped"; this.notice = "Stopped. Rendering resources are released; press Start to begin again (output starts blacked out)."; this.emit();
  }
  /** Restart: new engine, same configuration, blacked out until the operator restores. */
  async restart(): Promise<void> {
    const c = this.canvas; if (!c) return;
    this.teardown(true); await this.attach(c);
  }

  /** The page became visible again after being hidden: forget the gap rather than catching up. */
  notifyVisible(): void { this.engine?.resumeClock(); this.lastT = this.d.now(); }

  // ───────────────────────── blackout ─────────────────────────
  blackout(): void {
    const e = this.engine; if (!e) return;
    e.doBlackout(++this.cmd);
    this.needsFrame = true;
    if (this.life === "paused") this.needsFrame = true;
    this.emit();
  }
  /** Deliberate operator restore. Refused while the active configuration is restricted or while recovering/failed. */
  restore(): { ok: boolean; reason: string | null } {
    const e = this.engine; if (!e) return { ok: false, reason: "Visuals are not running." };
    if (e.restrictedReason) return { ok: false, reason: e.restrictedReason };
    const ok = e.doRestore(++this.cmd);
    this.needsFrame = true; this.emit();
    return ok ? { ok: true, reason: null } : { ok: false, reason: e.blackout.active ? "The renderer is recovering; try again in a moment." : "Output is already visible." };
  }

  // ───────────────────────── selection / configuration ─────────────────────────
  availability(variationId: string): Availability { return variationAvailability(variationId, this.settings.profile); }

  selectPreset(presetId: string): { ok: boolean; reason: string | null } {
    const p = presetById(presetId); if (!p) return { ok: false, reason: "Unknown preset." };
    const keep = variationForVariant(p, this.vis.presetId === p.id ? this.vis.variant : 0);
    const v = keep && this.availability(keep.id).state !== "restricted" ? keep : firstAvailableVariation(p, this.settings.profile);
    if (!v) return { ok: false, reason: `Every variation of ${p.name} is restricted under the current safety profile.` };
    return this.selectVariation(v.id);
  }
  selectVariation(variationId: string): { ok: boolean; reason: string | null } {
    const v = variationById(variationId); if (!v) return { ok: false, reason: "Unknown variation." };
    const a = this.availability(v.id);
    if (a.state === "restricted") { this.notice = a.reason; this.emit(); return { ok: false, reason: a.reason }; }
    const vis = this.settings.visuals;
    vis.presetId = v.parent; vis.variationId = v.id; vis.variant = v.variant; vis.params = {}; vis.paletteId = v.paletteId; vis.reactivityId = v.reactivityId; vis.mappings = null;
    this.notice = a.state === "caution" ? a.reason : null;
    return this.commit();
  }
  /** Activate a saved user variant (validated through the guard; its parent variation must not be restricted). */
  /** Apply a bundled demonstration configuration as the current working settings (not stored as a saved preset; no storage is consumed). Values are clamped to each parameter's range and then pass the normal safety envelope. */
  applyDemo(id: string): { ok: boolean; reason: string | null } {
    const d = [...DEMO_CONFIGS, ...CLASSIC_DEMOS].find((x) => x.id === id); if (!d) return { ok: false, reason: "Unknown demonstration." };
    const p = presetById(d.presetId); if (!p) return { ok: false, reason: "Unknown preset." };
    const first = (d.variation ? p.variations.find((v) => v.id === `${p.id}.${d.variation}`) : undefined) ?? firstAvailableVariation(p, this.settings.profile) ?? p.variations[0];
    const r = this.selectVariation(first.id); if (!r.ok) return r;
    const clamped: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.params)) { const spec = p.params.find((s) => s.id === k); if (spec) clamped[k] = Math.max(spec.min, Math.min(spec.max, v)); }
    this.settings.visuals.params = clamped; this.notice = `Applied: ${d.name}`;
    return this.commit();
  }
  loadVariant(id: string): { ok: boolean; reason: string | null } {
    const u = this.vis.userVariants.find((x) => x.id === id); if (!u) return { ok: false, reason: "Saved preset not found." };
    const p = presetById(u.parent); if (!p) return { ok: false, reason: "Its preset no longer exists." };
    const verdict = validateConfig({ presetId: u.parent, variant: u.variant, params: u.params, profile: this.settings.profile, extendedRange: this.extended });
    if (!verdict.ok) { this.notice = verdict.reason; this.emit(); return { ok: false, reason: verdict.reason }; }
    const vis = this.settings.visuals;
    vis.presetId = u.parent; vis.variationId = u.basedOn; vis.variant = u.variant; vis.params = { ...u.params }; vis.paletteId = u.paletteId; vis.reactivityId = u.reactivityId; vis.mappings = u.mappings; vis.timing = u.timing;
    this.notice = verdict.adjustments.length ? `Loaded "${u.name}"; ${verdict.adjustments.length} value(s) were limited to the operating envelope.` : null;
    return this.commit();
  }
  /** Saved presets and the factory looks the current safety profile allows. */
  visualChoices(): VisualChoices {
    return {
      saved: this.vis.userVariants.map((u) => ({ id: u.id, name: u.name })),
      factory: FACTORY_PRESETS.map((p) => ({ name: p.name, items: p.variations.filter((v) => this.availability(v.id).state !== "restricted").map((v) => ({ id: v.id, name: v.name })) })).filter((g) => g.items.length),
    };
  }
  /** Resolve a saved preset or factory variation through the same guard as loading it. Changes nothing here. */
  lookFor(id: string): ShapeLook {
    const u = this.vis.userVariants.find((x) => x.id === id);
    const f = u ? undefined : variationById(id);
    const presetId = u?.parent ?? f?.parent, p = presetId ? presetById(presetId) : undefined;
    if (!p) return { ok: false, reason: "That saved visual no longer exists." };
    const variant = u ? u.variant : f!.variant;
    const params = { ...(u ? variationForVariant(p, variant)?.params : f!.params), ...u?.params };
    const verdict = validateConfig({ presetId: p.id, variant, params, profile: this.settings.profile });
    if (!verdict.ok) return { ok: false, reason: verdict.reason ?? "Restricted under the current safety profile." };
    return {
      ok: true, presetId: p.id, palette: this.paletteById(u?.paletteId ?? f!.paletteId),
      look: { params: verdict.params, variant, reactivityId: u?.reactivityId ?? f!.reactivityId, mappings: u?.mappings ?? null, timing: u?.timing ?? "free" },
      profile: this.settings.profile, custom: this.settings.custom, brightness: this.vis.brightness, intensity: this.vis.intensity, seed: this.settings.seed,
    };
  }
  setPalette(id: string): void {
    if (!this.allPalettes().some((p) => p.id === id)) return;
    this.settings.visuals.paletteId = id; this.commit();
  }
  /** Set one parameter (preset-specific or global). The effective value (after the envelope) is reported in state.adjustments. */
  setParam(id: string, value: number): void {
    const p = this.currentPreset(); if (!p || !Number.isFinite(value)) return;
    const spec: ParamSpec | undefined = [...p.params, ...ALL_GLOBAL_SPECS].find((s) => s.id === id); if (!spec) return;
    const patch: Record<string, number> = { [id]: Math.max(spec.min, Math.min(spec.max, value)) };
    if ((FRAMING_STYLE_FIELDS as readonly string[]).includes(id) && Math.round(Number(this.overrides().frameStyle ?? 1)) !== 3) patch.frameStyle = 3;   // editing a single framing setting means Custom
    if ((RESPONSE_WEIGHT_IDS as readonly string[]).includes(id) && Math.round(Number(this.overrides().rsStyle ?? 1)) !== RESPONSE_CUSTOM) patch.rsStyle = RESPONSE_CUSTOM;   // editing one response weight means Custom
    this.settings.visuals.params = { ...this.vis.params, ...patch };
    this.commit();
  }
  // ── shared camera (CV2B.3B.1) ──
  private cameraOk(): boolean { const p = this.currentPreset(); return !!p && cameraCapabilities(p.id).modes.length > 0; }
  /**
   * Manual camera input (preview drag / wheel / keys). az/el are radians-ish orbit offsets, px/py pan, zoom is a log distance factor.
   * Static mode edits the SAVED manual settings; every automatic mode gets a temporary runtime override that is never saved and fights nothing: the path keeps running underneath.
   */
  cameraNudge(d: { az?: number; el?: number; px?: number; py?: number; zoom?: number }): void {
    if (!this.cameraOk()) return;
    const cur = this.overrides(), num = (k: string, dflt: number) => Number.isFinite(Number(cur[k])) ? Number(cur[k]) : dflt;
    if (Math.round(num("camMode", 2)) === 0) {
      const set = (id: string, v: number) => { const spec = this.currentPreset()!.params.find((x) => x.id === id); if (spec) this.settings.visuals.params = { ...this.vis.params, [id]: Math.max(spec.min, Math.min(spec.max, v)) }; };
      if (d.az) set("camAz", num("camAz", 0) + d.az);
      if (d.el) set("camElev", num("camElev", 0) + d.el);
      if (d.px) set("camPanX", num("camPanX", 0) + d.px);
      if (d.py) set("camPanY", num("camPanY", 0) + d.py);
      if (d.zoom) set("camDist", num("camDist", 1) * Math.exp(-d.zoom));
      this.commit();
    } else { this.engine?.runtime?.camera.nudge(d); this.emit(); }
  }
  /** Framing style: Tight / Balanced / Wide write the same five framing settings (the controller is one algorithm); Custom only marks the style. Unrelated visual settings are untouched. */
  setFramingStyle(index: number): void {
    const p = this.currentPreset(); if (!p || !this.cameraOk()) return;
    const ix = Math.max(0, Math.min(3, Math.round(index))); const patch: Record<string, number> = { frameStyle: ix };
    if (ix < 3) { const f = FRAMING_STYLES[(["Tight", "Balanced", "Wide"] as const)[ix]]; Object.assign(patch, { frameMargin: f.margin, frameResp: f.resp, framePreserve: f.preserve, frameMinD: f.minD, frameMaxD: f.maxD }); }
    this.settings.visuals.params = { ...this.vis.params, ...patch }; this.commit();
  }
  /** Reset framing: only the framing settings return to the variation's values; camera mode, path, seeds and every visual control are untouched. */
  resetFraming(): void {
    const p = this.currentPreset(); if (!p || !this.cameraOk()) return;
    const params = { ...this.vis.params }; for (const id of FRAMING_PARAM_IDS) delete params[id];
    this.settings.visuals.params = params; this.commit();
  }
  /** Deliberate return to the automatic path (smooth). */
  cameraResume(): void { this.engine?.runtime?.camera.resumeAuto(); this.emit(); }
  /** Reset Camera: every camera setting back to the current variation's own defaults, manual override cleared (the transition is smooth, history is not reset). */
  cameraReset(): void {
    const p = this.currentPreset(); if (!p || !this.cameraOk()) return;
    const params = { ...this.vis.params };
    for (const sp of p.params) if (sp.group === "Camera" && sp.id !== "camSeed" && sp.id !== "camRun" && !(FRAMING_PARAM_IDS as readonly string[]).includes(sp.id)) delete params[sp.id];
    this.settings.visuals.params = params; this.engine?.runtime?.camera.resumeAuto(); this.commit();
  }
  // ── musical response (CV2B.5): automatic sensitivity, response styles, custom style ──
  private responseIds(): string[] { return RESPONSE_PARAM_SPECS.map((q) => q.id); }
  /** Choose one of the six response styles. A fixed style writes its twelve weights as ordinary (saved) settings; Custom keeps whatever is set now. */
  setResponseStyle(index: number): void {
    const ix = Math.max(0, Math.min(RESPONSE_CUSTOM, Math.round(index)));
    const patch: Record<string, number> = { rsStyle: ix };
    const v = styleValues(ix);
    if (v) Object.assign(patch, v);
    this.settings.visuals.params = { ...this.vis.params, ...patch }; this.commit();
  }
  /** Automatic sensitivity on/off for this visual (saved with its presets). */
  setAutoSensitivity(on: boolean): void { this.settings.visuals.params = { ...this.vis.params, sensAuto: on ? 1 : 0 }; this.commit(); }
  /** Reset response settings: style, weights, speed, smoothing, curve, automatic sensitivity and manual sensitivity return to their defaults (Balanced, automatic). Nothing else changes. */
  resetResponse(): void {
    const params = { ...this.vis.params }; for (const id of this.responseIds()) delete params[id];
    this.settings.visuals.params = params; this.notice = "Response settings reset."; this.commit();
  }
  /** Reset calibration: forget what has been learned about the music (reference levels and dynamic range). Does not touch audio or any setting. */
  resetCalibration(): void { try { this.d.audio.resetCalibration?.(); } catch { /* visual analysis only */ } this.notice = "Calibration reset; listening again."; this.emit(); }
  /** Save the current twelve response weights as the operator's own style (kept in the settings document; usable on every visual). */
  saveCustomResponse(): { ok: boolean; reason: string | null } {
    const p = this.currentPreset(); if (!p) return { ok: false, reason: "Select a visual first." };
    const cfg = validateConfig({ presetId: p.id, variant: this.vis.variant, params: this.overrides(), profile: this.settings.profile, extendedRange: this.extended });
    const w = readResponse(cfg.params);
    const next: VdjSettings = { ...this.settings, responseCustom: w };
    const f = this.fit(next); if (!f.ok) { this.notice = f.reason; this.emit(); return { ok: false, reason: f.reason }; }
    const before = this.settings.responseCustom; this.settings.responseCustom = w;
    if (!this.persist()) { this.settings.responseCustom = before; const reason = this.storageBlock ?? "Could not store the style."; this.notice = reason; this.emit(); return { ok: false, reason }; }
    this.notice = "Saved your custom response style."; this.emit(); return { ok: true, reason: null };
  }
  /** Apply the saved custom style to the current visual (style becomes Custom). */
  applyCustomResponse(): { ok: boolean; reason: string | null } {
    const w = this.settings.responseCustom; if (!w) return { ok: false, reason: "No custom response style has been saved yet." };
    this.settings.visuals.params = { ...this.vis.params, ...w, rsStyle: RESPONSE_CUSTOM }; this.notice = "Applied your custom response style."; this.commit();
    return { ok: true, reason: null };
  }
  setBrightness(v: number): void { this.settings.visuals.brightness = clamp01(v); this.applyRequests(); this.persist(); this.emit(); }
  setIntensity(v: number): void { this.settings.visuals.intensity = clamp01(v); this.applyRequests(); this.persist(); this.emit(); }
  setTiming(m: "free" | "beat" | "bar"): void { this.settings.visuals.timing = m; this.commit(); }

  /** Parameter maxima in force (for slider ranges). */
  paramLimit(spec: ParamSpec): number {
    const p = this.currentPreset(); if (!p) return spec.max;
    const v = variationForVariant(p, this.vis.variant);
    const o = this.overrides();
    const b = Math.max(Number(o.gReactivity ?? 1) || 1, Number(o.gBeat ?? 1) || 1, Number(o.gMove ?? 1) || 1), sp = Number(o.gSpeed ?? 1) || 1;
    if (BOOSTABLE_PARAM_IDS.has(spec.id)) { if (this.extended && this.settings.profile === "performance") return spec.max; if (!v) return 1; const l = boostLimits(v.id, this.settings.profile, b, sp); return Math.min(spec.max, spec.id === "gSpeed" ? l.maxS : l.maxB); }
    const a = v ? allowedBoost(v.id, this.settings.profile, b, sp) : { b: 1, s: 1 };
    return effectiveMax(spec, p.id, this.settings.profile, Math.max(a.b, a.s), this.extended && this.settings.profile === "performance");
  }

  /** Highest (reactivity/beat/movement, speed) boost this variation supports under the current profile, as assessed. */
  boostAvailable(variationId: string): { maxB: number; maxS: number } { return boostLimits(variationId, this.settings.profile, 1, 1); }

  /** Opt-in "unassessed range" for every visual. Session-only: never persisted, never restored, cleared when the profile changes. */
  private extended = false;
  /** Switch the unassessed range on once, at the first engine start of a session (owner default). */
  private extendPending = false;
  extendedRange(): boolean { return this.extended && this.settings.profile === "performance"; }
  setExtendedRange(on: boolean): void {
    const next = on && this.settings.profile === "performance";
    if (next === this.extended) return;
    this.extended = next;
    this.engine?.setExtendedRange(next);
    this.applyConfig(false); this.emit();
  }

  flashRestrictedAllowed(): boolean { return this.settings.allowLockedLooks; }
  /** Persisted opt-in: let Performance-profile looks that failed the flash-rate checks be selected. Runtime protection is unchanged. */
  setAllowLockedLooks(on: boolean): void {
    if (typeof on !== "boolean" || on === this.settings.allowLockedLooks) return;
    this.settings.allowLockedLooks = on; setAllowFlashRestricted(on);
    this.applyConfig(false); this.persist(); this.emit();
  }

  setProfile(profile: SafetyProfileId): void {
    if (profile !== "performance" && this.extended) { this.extended = false; this.engine?.setExtendedRange(false); }
    if (!SAFETY_PROFILE_IDS.includes(profile)) return;
    this.settings.profile = profile;
    if (profile !== "custom") this.settings.custom = null;
    this.engine?.setProfile(profile, this.settings.custom);
    // If the current variation is restricted under the new profile, move to a permitted one (or stay black with the reason shown).
    const p = this.currentPreset();
    if (p) {
      const v = variationForVariant(p, this.vis.variant);
      if (!v || this.availability(v.id).state === "restricted") {
        const alt = firstAvailableVariation(p, profile);
        if (alt) { this.notice = `${v?.name ?? "The current variation"} is not permitted under this profile; switched to ${alt.name}.`; this.selectVariation(alt.id); return; }
        this.notice = `${p.name} has no permitted variation under this profile; output is held black.`;
      }
    }
    this.applyConfig(false); this.persist(); this.emit();
  }
  setQuality(choice: QualityChoice): void {
    const adaptive = choice === "auto";
    const level: QualityLevelId = adaptive ? this.settings.quality.maxLevel : choice;
    this.settings.quality = { level: adaptive ? "high" : level, adaptive, maxLevel: "high" };
    this.qc = new QualityController({ ...DEFAULT_QUALITY_CONFIG, startLevel: adaptive ? "standard" : level, maxLevel: adaptive ? "high" : level, adaptive });
    this.capApplied = null; this.applyPreviewCap(); // a new controller was built: reapply the live-output cap
    this.engine?.setLevel(this.qc.level);
    this.persist(); this.emit();
  }
  setAudioSource(src: VisualAudioSource): void {
    this.settings.audioSource = src;
    this.d.audio.setSource(src);
    this.frame = null;
    this.persist(); this.emit();
  }

  // ───────────────────────── library: favourites & user variants ─────────────────────────
  toggleFavourite(id: string): void {
    const f = this.vis.favourites;
    this.settings.visuals.favourites = f.includes(id) ? f.filter((x) => x !== id) : [...f, id].slice(0, 64);
    this.persist(); this.emit();
  }
  saveCurrentAsVariant(name: string): { ok: boolean; reason: string | null } {
    const p = this.currentPreset(); if (!p) return { ok: false, reason: "Select a visual first." };
    const cfg = validateConfig({ presetId: p.id, variant: this.vis.variant, params: this.overrides(), profile: this.settings.profile, extendedRange: this.extended });
    if (!cfg.ok) return { ok: false, reason: cfg.reason };
    const r = saveAsNew(this.vis.userVariants, { name, parent: p.id, basedOn: this.vis.variationId, variant: this.vis.variant, params: cfg.params, paletteId: this.vis.paletteId, reactivityId: this.vis.reactivityId, mappings: this.vis.mappings, timing: this.vis.timing });
    if (!r.ok) return { ok: false, reason: r.error };
    const next: VdjSettings = { ...this.settings, visuals: { ...this.settings.visuals, userVariants: r.value.list } };
    const f = this.fit(next);
    if (!f.ok) { this.notice = f.reason; this.emit(); return { ok: false, reason: f.reason };}   // the unsaved configuration stays exactly as it is
    this.settings.visuals.userVariants = r.value.list;
    if (!this.persist()) { this.settings.visuals.userVariants = this.vis.userVariants.filter((u) => u.id !== r.value.added.id); const reason = this.storageBlock ?? "Could not store the preset."; this.notice = reason; this.emit(); return { ok: false, reason }; }
    this.emit();
    return { ok: true, reason: null };
  }
  /** Replace an EXPLICITLY chosen saved preset with the current configuration (same name and id). Refused, with everything kept, if it would not fit. */
  replaceVariant(id: string): { ok: boolean; reason: string | null } {
    const old = this.vis.userVariants.find((x) => x.id === id); if (!old) return { ok: false, reason: "Saved preset not found." };
    const p = this.currentPreset(); if (!p) return { ok: false, reason: "Select a visual first." };
    const cfg = validateConfig({ presetId: p.id, variant: this.vis.variant, params: this.overrides(), profile: this.settings.profile, extendedRange: this.extended });
    if (!cfg.ok) return { ok: false, reason: cfg.reason };
    const draft = saveAsNew([], { name: old.name, parent: p.id, basedOn: this.vis.variationId, variant: this.vis.variant, params: cfg.params, paletteId: this.vis.paletteId, reactivityId: this.vis.reactivityId, mappings: this.vis.mappings, timing: this.vis.timing });
    if (!draft.ok) return { ok: false, reason: draft.error };
    const replaced = { ...draft.value.added, id: old.id };
    const list = this.vis.userVariants.map((u) => (u.id === id ? replaced : u));
    const f = this.fit({ ...this.settings, visuals: { ...this.settings.visuals, userVariants: list } });
    if (!f.ok) { this.notice = f.reason; this.emit(); return { ok: false, reason: f.reason }; }
    const before = this.vis.userVariants; this.settings.visuals.userVariants = list;
    if (!this.persist()) { this.settings.visuals.userVariants = before; const reason = this.storageBlock ?? "Could not store the preset."; this.notice = reason; this.emit(); return { ok: false, reason }; }
    this.notice = `Replaced "${old.name}" with the current settings.`; this.emit();
    return { ok: true, reason: null };
  }
  renameVariant(id: string, name: string): void {
    const list = renameVariant(this.vis.userVariants, id, name);
    const f = this.fit({ ...this.settings, visuals: { ...this.settings.visuals, userVariants: list } });
    if (!f.ok) { this.notice = f.reason; this.emit(); return; }
    this.settings.visuals.userVariants = list; this.persist(); this.emit();
  }
  deleteVariant(id: string): void {
    this.settings.visuals.userVariants = deleteVariant(this.vis.userVariants, id);
    this.settings.visuals.favourites = this.vis.favourites.filter((f) => f !== id);
    this.persist(); this.emit();
  }
  /** Reset the active visual to its factory defaults (parameters, palette, reactivity, timing). Brightness/intensity requests are left alone. */
  resetToFactory(): void {
    const p = this.currentPreset(); if (!p) return;
    const look = factoryLook(p.id, this.vis.variationId ?? variationForVariant(p, this.vis.variant)?.id ?? null);
    if (!look) return;
    const vis = this.settings.visuals;
    vis.params = {}; vis.paletteId = look.paletteId; vis.reactivityId = look.reactivityId; vis.mappings = null; vis.timing = "free"; vis.variant = look.variant;
    this.notice = "Reset to factory defaults."; this.commit();
  }

  // ───────────────────────── apply ─────────────────────────
  private commit(): { ok: boolean; reason: string | null } {
    this.applyConfig(false); this.persist(); this.emit();
    return { ok: true, reason: null };
  }

  /** Push the validated configuration into the engine. Blackout is never touched here. */
  private applyConfig(initial: boolean): void {
    const e = this.engine;
    if (!this.vis.presetId) {
      const first = presetById(DEFAULT_PRESET_ID) as PresetDef;
      const v = firstAvailableVariation(first, this.settings.profile) ?? first.variations[0];
      this.settings.visuals.presetId = first.id; this.settings.visuals.variationId = v.id; this.settings.visuals.variant = v.variant; this.settings.visuals.paletteId = v.paletteId; this.settings.visuals.reactivityId = v.reactivityId;
    }
    const p = this.currentPreset() as PresetDef;
    const verdict = validateConfig({ presetId: p.id, variant: this.vis.variant, params: this.overrides(), profile: this.settings.profile, extendedRange: this.extended });
    if (!verdict.ok) {
      // A restored or selected configuration that is no longer permitted never reaches the engine: fall back to a permitted variation.
      const alt = firstAvailableVariation(p, this.settings.profile) ?? FACTORY_PRESETS.map((x) => firstAvailableVariation(x, this.settings.profile)).find((x) => x !== null) ?? null;
      if (alt) {
        this.notice = `${verdict.reason} Switched to ${alt.name}.`;
        const vis = this.settings.visuals;
        vis.presetId = alt.parent; vis.variationId = alt.id; vis.variant = alt.variant; vis.params = {}; vis.paletteId = alt.paletteId; vis.reactivityId = alt.reactivityId;
        return this.applyConfig(initial);
      }
      this.notice = `${verdict.reason} Output is held black.`;
      if (e) e.restrictedReason = verdict.reason;
      return;
    }
    this.adjustments = verdict.adjustments;
    if (!e) return;
    const palette = this.paletteById(this.vis.paletteId);
    const ok = e.applyLook(p.id, { params: verdict.params, variant: this.vis.variant, reactivityId: this.vis.reactivityId, mappings: this.vis.mappings, timing: this.vis.timing }, palette);
    if (ok) { e.restrictedReason = null; this.applyRequests(); }
    else { e.restrictedReason = "The engine refused this configuration; output is held black."; this.notice = e.restrictedReason; }
    if (!initial) this.needsFrame = true;
  }
  /** Operator brightness/intensity are REQUESTS; the safety policy decides what is applied. */
  private applyRequests(): void {
    this.engine?.setUserRequest({ brightness: this.vis.brightness, intensity: this.vis.intensity, motion: 1, beatPulse: 1 });
  }
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
export { VDJ_SETTINGS_KEY, DEFAULT_VDJ_SETTINGS, LEVEL_ORDER, QUALITY_LEVELS };
