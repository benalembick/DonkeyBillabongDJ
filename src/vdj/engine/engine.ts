/**
 * VDJ Studio visual engine core (V1.2A/B/C). Lifecycle state machine, render scheduler and resource tracking.
 * Renderer-agnostic: a `SceneRenderer` does the drawing (Three.js adapter in ThreeRenderer.ts; a recording fake in tests).
 *
 * Lifecycle: uninitialised → initialising → ready → running ⇄ paused; any → blackedOut overlay; failure → recovering → ready/failed;
 * disposed is terminal. Every transition is explicit, illegal ones are rejected, and `dispose()` is idempotent and releases
 * everything. The engine never touches audio, lighting or lasers.
 */
import { RENDER_CONTRACT_VERSION, type RenderLook, type RenderState } from "../contracts/render";
import { factoryPalette, type Palette } from "../palette/palette";
import { FACTORY_REACTIVITY } from "../presets/mappings";
import { PresetRuntime } from "../presets/runtime";
import { presetById, resolveParams, variationById } from "../presets/registry";
import type { Mapping, PresetDef, TimingMode } from "../presets/types";
import { BlackoutState } from "../safety/blackout";
import { resolveSafety, type SafetyProfileId, type SafetyRequest } from "../safety/policy";
import { validateConfig, variationAvailability, variationForVariant } from "../safety/configGuard";
import { QUALITY_LEVELS } from "./quality";
import { SCENES, isSceneId, type Draw, type SceneId } from "./scenes";
import type { VisualAudioFrame } from "../contracts/audioFrame";
import type { QualityLevelId } from "../contracts/render";

export type EngineState = "uninitialised" | "initialising" | "ready" | "running" | "paused" | "recovering" | "failed" | "disposed";
const LEGAL: Record<EngineState, EngineState[]> = {
  uninitialised: ["initialising", "disposed"],
  initialising: ["ready", "failed", "disposed"],
  ready: ["running", "paused", "recovering", "disposed"],
  running: ["paused", "ready", "recovering", "failed", "disposed"],
  paused: ["running", "ready", "recovering", "disposed"],
  recovering: ["ready", "failed", "disposed"],
  failed: ["initialising", "disposed"],
  disposed: [],
};

export interface SceneRenderer {
  init(): Promise<void> | void;
  resize(width: number, height: number): void;
  render(draw: Draw, state: RenderState, dtS: number): void;
  /** Release GPU resources; must be safe to call twice. */
  dispose(keepContext?: boolean): void;
  /** Counts for the leak check (geometries, textures, programs, render targets...). */
  resourceCounts?(): Record<string, number>;
  /** Measured feedback-pipeline facts (null while no feedback visual is drawn). */
  feedbackInfo?(): { width: number; height: number; renderTargets: number; bloomWidth: number; bloomHeight: number; float: boolean; passesPerFrame: number } | null;
  onContextLost?: (cb: () => void) => void;
  onContextRestored?: (cb: () => void) => void;
}

/** Tracks disposables so cleanup can be verified, not assumed. */
export class ResourceManager {
  private items = new Map<number, { label: string; dispose: () => void }>();
  private n = 0;
  created = 0;
  disposed = 0;
  add(label: string, dispose: () => void): () => void {
    const id = ++this.n;
    this.items.set(id, { label, dispose });
    this.created++;
    return () => this.release(id);
  }
  private release(id: number): void {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    this.disposed++;
    try { it.dispose(); } catch { /* disposal must not throw into the engine */ }
  }
  get live(): number { return this.items.size; }
  labels(): string[] { return [...this.items.values()].map((i) => i.label); }
  disposeAll(): void { for (const id of [...this.items.keys()]) this.release(id); }
}

export const MAX_DT_S = 0.1;
export const DISCONTINUITY_S = 0.5;

export interface EngineOptions {
  session: string;
  renderer: SceneRenderer;
  profile?: SafetyProfileId;
  custom?: unknown;
  nowMs: () => number;
  sceneId?: SceneId;
  seed?: number;
  level?: QualityLevelId;
  /** Production mode: refuse restricted/unassessed variations (usePreset/applyLook) and render black if the profile changes under one. Tests and the assessment harness leave this off. */
  enforceGuard?: boolean;
}

export interface EngineStats { frames: number; dropped: number; discontinuities: number; contextLosses: number; recoveries: number; lastDtS: number; renderErrors: number }

export class VisualEngine {
  state: EngineState = "uninitialised";
  readonly blackout: BlackoutState;
  readonly resources = new ResourceManager();
  stats: EngineStats = { frames: 0, dropped: 0, discontinuities: 0, contextLosses: 0, recoveries: 0, lastDtS: 0, renderErrors: 0 };
  readonly transitions: string[] = [];
  private seqN = 0;
  private revN = 0;
  private animT = 0;
  private lastTickMs: number | null = null;
  sceneId: SceneId;
  seed: number;
  level: QualityLevelId;
  params: Record<string, number> = {};
  palette = { hue: 210, saturation: 0.6, lightness: 0.5 };
  profile: SafetyProfileId;
  private audio: VisualAudioFrame | null = null;
  private audioAtMs = -Infinity;
  /** Audio older than this is treated as absent. */
  audioStaleMs = 500;
  private requestUser: Partial<SafetyRequest> = { brightness: 0.5, intensity: 1, motion: 0.5, beatPulse: 0.3, colourCyclesPerSec: 0.1, meanLuminance: 0.3 };
  private adaptive: { motionScale?: number; pulseScale?: number } = {};
  private lost = false;
  private resumeRunning = false;
  /** Production preset in use (null = an engineering scene is selected). */
  runtime: PresetRuntime | null = null;
  preset: PresetDef | null = null;
  variationId: string | null = null;
  lookPalette: Palette = factoryPalette("neon") as Palette;
  timing: TimingMode = "free";
  mappings: Mapping[] = [];
  reactivityId = "balanced";
  private variant = 0;
  /** Set while the active variation is restricted under the current profile (enforceGuard only). Forces black until cleared by selecting an available variation. */
  restrictedReason: string | null = null;
  private sizeOverride: { width: number; height: number } | null = null;
  /** Test/assessment hook: render at a fixed small size regardless of the quality level (never used by the production UI). */
  setSizeOverride(w: number, h: number): void { this.sizeOverride = { width: w, height: h }; if (this.state === "ready" || this.state === "running" || this.state === "paused") this.o.renderer.resize(w, h); this.revN++; }
  private qualityNow() { const q = QUALITY_LEVELS[this.level]; return this.sizeOverride ? { ...q, ...this.sizeOverride } : q; }

  constructor(private o: EngineOptions) {
    this.blackout = new BlackoutState(o.session, true);
    this.sceneId = o.sceneId ?? "eng.solid";
    this.seed = o.seed ?? 1;
    this.level = o.level ?? "standard";
    this.profile = o.profile ?? "standard";
    this.hookRenderer(o.renderer);
  }
  private releaseRenderer: (() => void) | null = null;
  private headless = false;
  private hookRenderer(r: SceneRenderer): void {
    this.releaseRenderer = this.resources.add("renderer", () => r.dispose(this.keepContext));
    r.onContextLost?.(() => this.onContextLost());
    r.onContextRestored?.(() => void this.onContextRestored());
  }
  /** S01: true while the engine runs without a renderer (the audience output keeps being fed; nothing is drawn locally). */
  get isHeadless(): boolean { return this.headless; }
  /** Release the preview renderer but keep ALL creative state running, so the audience output continues when the preview is closed. */
  detachRenderer(): void {
    if (this.headless || this.state === "disposed") return;
    this.headless = true;
    this.releaseRenderer?.(); this.releaseRenderer = null;
    this.lost = false;
    if (this.state === "recovering" || this.state === "failed") this.state = "running";
  }
  /** Re-attach a preview renderer (new canvas). Resolves false if it could not start; the engine then stays headless. */
  async attachRenderer(r: SceneRenderer): Promise<boolean> {
    if (!this.headless) return false;
    this.o = { ...this.o, renderer: r };
    try { await r.init(); } catch { try { r.dispose(false); } catch { /* best effort */ } return false; }
    const q = this.qualityNow(); r.resize(q.width, q.height);
    this.hookRenderer(r); this.headless = false; this.lost = false; this.lastTickMs = null; this.revN++;
    return true;
  }

  private to(next: EngineState): boolean {
    if (!LEGAL[this.state].includes(next)) return false;
    this.transitions.push(`${this.state}>${next}`);
    this.state = next;
    return true;
  }

  async init(): Promise<boolean> {
    if (!this.to("initialising")) return false;
    try {
      await this.o.renderer.init();
      const q = this.qualityNow();
      this.o.renderer.resize(q.width, q.height);
      this.revN++;
      return this.to("ready");
    } catch {
      this.to("failed");
      this.blackout.failsafe("recovery");
      return false;
    }
  }
  start(): boolean { return this.state === "ready" || this.state === "paused" ? this.to("running") : false; }
  pause(): boolean { return this.state === "running" ? this.to("paused") : false; }

  /** Select a production factory preset (and optionally one of its variations). Unknown ids are refused. */
  usePreset(presetId: string, variationId?: string): boolean {
    const def = presetById(presetId);
    if (!def) return false;
    const v = variationId ? variationById(variationId) : undefined;
    if (variationId && (!v || v.parent !== presetId)) return false;
    if (this.o.enforceGuard && !this.guardAllows(def, v?.variant ?? 0)) return false;
    this.activate(def, v);
    return true;
  }
  /** Install a preset (guard already satisfied by the caller). */
  private activate(def: PresetDef, v: ReturnType<typeof variationById>): void {
    this.restrictedReason = null;
    this.preset = def;
    // Keep the runtime (animation phase, envelopes, evolution clock, feedback history token) while the same preset is re-applied, e.g. when a slider moves;
    // a different preset gets a fresh one.
    if (!this.runtime || this.runtime.def.id !== def.id) this.runtime = new PresetRuntime(def);
    this.variationId = v?.id ?? null;
    this.variant = v?.variant ?? 0;
    this.sceneId = "eng.solid" as SceneId; // engineering selection is cleared; the state's sceneId is the preset id (see buildState)
    this.params = resolveParams(def, v?.params ?? {}, this.extendedOn());
    if (this.runtime) this.runtime.extendedRange = this.extendedOn();
    this.lookPalette = factoryPalette(v?.paletteId ?? def.defaultPaletteId) ?? this.lookPalette;
    this.reactivityId = v?.reactivityId ?? def.defaultReactivityId;
    this.mappings = FACTORY_REACTIVITY[this.reactivityId]?.mappings.map((m) => ({ ...m })) ?? [];
    this.requestUser = { brightness: 0.8, intensity: 1, motion: 1, beatPulse: 1, colourCyclesPerSec: 0.1, meanLuminance: 0.5 };
    this.revN++;
  }
  /** Apply a complete user look (saved variant / customised factory preset). Palette must already be resolved by the caller. */
  applyLook(presetId: string, look: { params: Record<string, number>; variant: number; reactivityId: string; mappings: Mapping[] | null; timing: TimingMode }, palette: Palette): boolean {
    const want = presetById(presetId);
    if (want && this.o.enforceGuard && !this.guardAllows(want, Number.isInteger(look.variant) ? look.variant : 0)) return false;
    const target = presetById(presetId);
    if (!target) return false;
    this.activate(target, undefined); // the guard above checked this exact variant; usePreset(id) alone would test variant 0
    const def = this.preset as PresetDef;
    this.params = resolveParams(def, look.params, this.extendedOn());
    this.variant = Number.isInteger(look.variant) && look.variant >= 0 && look.variant <= 15 ? look.variant : 0;
    this.lookPalette = palette;
    this.reactivityId = look.reactivityId;
    this.mappings = (look.reactivityId === "custom" ? look.mappings : FACTORY_REACTIVITY[look.reactivityId]?.mappings)?.map((m) => ({ ...m })) ?? [];
    this.timing = def.supportedTimingModes.includes(look.timing) ? look.timing : "free";
    this.revN++;
    return true;
  }
  /** Central guard (configGuard): may this variant of this preset be shown under the current profile? */
  private guardAllows(def: PresetDef, variant: number): boolean {
    const verdict = validateConfig({ presetId: def.id, variant, params: {}, profile: this.profile });
    return verdict.ok;
  }
  /** Opt-in unassessed range: effective only under the Performance profile; never persisted by the engine. */
  private extended = false;
  private extendedOn(): boolean { return this.extended && this.profile === "performance"; }
  setExtendedRange(on: boolean): void { this.extended = on; if (this.runtime) this.runtime.extendedRange = this.extendedOn(); this.revN++; }
  /** Measured renderer facts for diagnostics (what the renderer reports; nothing is estimated). */
  rendererFacts(): { resources: Record<string, number>; feedback: ReturnType<NonNullable<SceneRenderer["feedbackInfo"]>> } { return { resources: this.o.renderer.resourceCounts?.() ?? {}, feedback: this.o.renderer.feedbackInfo?.() ?? null }; }
  setPalette(p: Palette): void { this.lookPalette = p; this.revN++; }
  setTiming(m: TimingMode): void { this.timing = m; this.revN++; }
  setMappings(m: Mapping[]): void { this.mappings = m; this.revN++; }

  setScene(id: string): boolean {
    if (!isSceneId(id)) return false;
    this.runtime = null;
    this.preset = null;
    this.variationId = null;
    this.sceneId = id;
    this.params = {};
    this.revN++;
    return true;
  }
  setParams(p: Record<string, number>): void {
    for (const [k, v] of Object.entries(p)) if (Number.isFinite(v)) this.params[k] = v;
  }
  setLevel(l: QualityLevelId): void {
    if (l === this.level) return;
    this.level = l;
    const q = this.qualityNow();
    if (this.state !== "disposed" && this.state !== "failed") this.o.renderer.resize(q.width, q.height);
    this.revN++;
  }
  setAdaptive(a: { motionScale?: number; pulseScale?: number }): void { this.adaptive = a; this.revN++; }
  setUserRequest(r: Partial<SafetyRequest>): void { this.requestUser = { ...this.requestUser, ...r }; this.revN++; }
  setProfile(p: SafetyProfileId, custom?: unknown): void {
    this.profile = p; this.o = { ...this.o, custom }; this.revN++;
    if (this.runtime) this.runtime.extendedRange = this.extendedOn();
    // A profile change can make the active variation restricted: render black until a permitted variation is selected.
    if (this.o.enforceGuard && this.preset) {
      const v = variationForVariant(this.preset, this.variant);
      const a = v ? variationAvailability(v.id, p) : { state: "restricted" as const, reason: "Unknown variation." };
      this.restrictedReason = a.state === "restricted" ? a.reason : null;
    }
  }
  feedAudio(f: VisualAudioFrame | null): void { this.audio = f; this.audioAtMs = this.o.nowMs(); }

  /** Explicit operator controls. */
  doBlackout(id: number): boolean { return this.blackout.blackout(id, this.o.session, "operator"); }
  doRestore(id: number): boolean {
    if (this.state === "failed" || this.state === "disposed" || this.state === "recovering") return false;
    return this.blackout.restore(id, this.o.session, "operator").ok;
  }

  /** Build the state a renderer would receive now (also the transport payload). */
  buildState(nowMs: number): RenderState {
    const staleAudio = nowMs - this.audioAtMs > this.audioStaleMs;
    const audio = staleAudio ? null : this.audio;
    const failed = this.state === "failed" || this.state === "recovering" || this.lost;
    const r = resolveSafety({ defaults: { brightness: 0.5, intensity: 1, motion: 0.5, beatPulse: 0.3, colourCyclesPerSec: 0.1, meanLuminance: 0.3 }, user: this.requestUser },
      { profile: this.profile, custom: this.o.custom, adaptive: this.adaptive, blackout: this.blackout.active || failed || this.restrictedReason !== null, stale: false });
    const q = this.qualityNow();
    const s = r.applied;
    const look: RenderLook | null = this.preset ? { variation: this.variationId ?? `${this.preset.id}.custom`, variant: this.variant, palette: { id: this.lookPalette.id, stops: this.lookPalette.stops, background: this.lookPalette.background }, timing: this.timing, reactivityId: this.reactivityId, mappings: this.mappings } : null;
    return {
      ...(look ? { look } : {}),
      ...(this.runtime?.camera.manualTarget() ? { cam: this.runtime.camera.manualTarget()! } : {}),
      version: RENDER_CONTRACT_VERSION, session: this.o.session, rev: this.revN, seq: ++this.seqN, t: nowMs,
      sceneId: this.preset ? this.preset.id : this.sceneId, seed: this.seed, animT: this.animT, audio, params: { ...this.params }, palette: { ...this.palette }, quality: { ...q },
      safety: { policyVersion: r.policyVersion, mode: r.mode, brightness: s.brightness, intensity: s.intensity, motion: s.motion, beatPulse: s.beatPulse, colourCyclesPerSec: s.colourCyclesPerSec, meanLuminance: s.meanLuminance, maxFlashesPerSecond: r.limits.maxFlashesPerSecond, minFlashSpacingMs: r.limits.minFlashSpacingMs, maxLuminanceSlewPerSec: r.limits.maxLuminanceSlewPerSec },
      blackout: this.blackout.active || failed || this.restrictedReason !== null,
    };
  }

  /** One scheduler step. dt is bounded; a long gap is a discontinuity: animation clock advances by the bound only (no catch-up burst). */
  tick(nowMs: number): RenderState | null {
    if (this.state !== "running") return null;
    let dt = this.lastTickMs === null ? 0 : (nowMs - this.lastTickMs) / 1000;
    this.lastTickMs = nowMs;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    if (dt > DISCONTINUITY_S) this.stats.discontinuities++;
    dt = Math.min(dt, MAX_DT_S);
    this.stats.lastDtS = dt;
    this.animT += dt;
    const st = this.buildState(nowMs);
    if (this.headless) return st; // no local drawing: the state is still built and offered (audience output)
    if (this.lost) {
      this.stats.dropped++;
      return st;
    }
    try {
      this.o.renderer.render(st.blackout ? { background: [0, 0, 0], fill: 0, items: [], shaderLoops: 0, particleCount: 0 } : this.runtime ? this.runtime.frame(st, dt) : SCENES[this.sceneId].frame(st), st, dt);
      this.stats.frames++;
    } catch {
      this.stats.renderErrors++;
      if (this.stats.renderErrors >= 3) this.fail();
    }
    return st;
  }

  /** Called when the scheduler resumes after being hidden/suspended: forget the gap rather than catching up. */
  resumeClock(): void { this.lastTickMs = null; }

  private fail(): void {
    if (this.state === "failed" || this.state === "disposed") return;
    this.to("failed");
    this.blackout.failsafe("recovery");
  }

  onContextLost(): void {
    if (this.state === "disposed") return;
    this.lost = true;
    this.stats.contextLosses++;
    this.blackout.failsafe("recovery"); // visual failsafe: black until the operator restores
    this.resumeRunning = this.state === "running";
    if (this.state === "running" || this.state === "ready" || this.state === "paused") this.to("recovering");
  }
  async onContextRestored(): Promise<void> {
    if (this.state !== "recovering") return;
    try {
      await this.o.renderer.init();
      const q = this.qualityNow();
      this.o.renderer.resize(q.width, q.height);
      this.lost = false;
      this.stats.recoveries++;
      this.revN++;
      this.lastTickMs = null;
      this.to("ready"); // stays blacked out: only an explicit operator restore shows output
      if (this.resumeRunning) this.to("running"); // keeps drawing (black) so the operator restore is immediate
    } catch {
      this.fail();
    }
  }

  private keepContext = false;
  /** keepContext: the canvas is reused afterwards (Stop/Restart), so the WebGL context is kept alive. */
  dispose(keepContext = false): void {
    if (this.state === "disposed") return;
    this.keepContext = keepContext;
    this.to("disposed");
    this.resources.disposeAll();
  }
}
