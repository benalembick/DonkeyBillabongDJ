/**
 * Intelligent music-reactive lighting controller (Phase L3). One instance, shared by the Launchpad (physical and
 * virtual), catalogue actions (MIDI Learn, keyboard) and the Lighting → Live Performance screens.
 *
 *   MusicAnalysis (shared frame, bounded rate) ──► MappingEngine (one evaluation per mapping)
 *                     │                              └──► ReactiveLayer.apply  (per fixture, in LightingPerformance.resolve)
 *                     └──► Director (rules) ──► LightingPerformance.automate (live state, allowed fixtures, no overrides)
 *
 * It is NOT a second lighting engine: it plugs into the L2 performance layer through `ReactiveLayer`, inside the
 * existing 40 Hz lighting tick. Blackout, the output limit, UV limit, preview isolation, output arming, movement
 * calibration / envelopes / speed limits and the rapid-flashing guard all stay downstream and authoritative.
 *
 * Start-up: nothing runs by itself (Director = Manual, reactive mappings off) — see config.atStartup.
 */
import { Emitter } from "../../core/events";
import type { EventLog } from "../../core/log";
import { ALL_GROUP, DIRECTOR_OWNER, type LightingPerformance, type OverrideKind, type ReactiveLayer } from "../performance/LightingPerformance";
import type { FixtureInfo } from "../performance/registry";
import type { EffectInstance, FixtureLook } from "../performance/types";
import { BUILT_IN_PALETTES, assignPalette, findPalette } from "../performance/colours";
import { effectDef, type EffectType } from "../performance/effects";
import { MusicAnalysis, type MusicPorts } from "./MusicAnalysis";
import { BUILT_IN_MAPPING_PRESETS, DEFAULT_MAPPING, MappingEngine, RESPONSE_STEPS, SENSITIVITY_STEPS, STEM_PRESET, applyMappings, mappingLabel, newMappingId, resolveConflicts, sanitiseMapping, sanitisePreset, type FixtureCaps } from "./mapping";
import { alternativeLevels, decide, type DirectorLook } from "./director";
import { BUILT_IN_STYLES, DEFAULT_STYLE_ID, STYLES_SCHEMA, sanitiseStyle } from "./styles";
import { defaultIntelligence, sanitiseIntelligence, sanitiseSectionLook } from "./config";
import { trackSections } from "./structure";
import {
  AUDIO_SOURCE_LABELS,
  BAND_LABELS,
  DIRECTOR_MODES,
  PLAYBACK_LABELS,
  SECTION_LABELS,
  SECTION_NAMES,
  STEM_IDS,
  STEM_LABEL,
  TARGET_DRIVE,
  TARGET_LABELS,
  type AnalysisFrame,
  type AudioSourceId,
  type BandId,
  type DirectorMode,
  type DirectorSettings,
  type EnergyLevel,
  type IntelligenceConfig,
  type LightingStyle,
  type MappingPreset,
  type MappingTarget,
  type MusicEvent,
  type Permission,
  type ReactiveMapping,
  type SectionInfo,
  type SectionLabel,
  type SectionLook,
  type StemId,
  type TrackLightingMeta,
} from "./types";

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Reactive Mixer columns (page 1 and 2) and their eight fader positions (bottom → top). */
export const RX_FADERS = {
  sensitivity: [...SENSITIVITY_STEPS],
  depth: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  attackMs: [0, 5, 10, 20, 40, 80, 150, 300],
  releaseMs: [50, 100, 200, 350, 600, 1000, 2000, 4000],
  smoothing: [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.75, 0.9],
  threshold: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5],
  movement: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  master: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  outMin: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
  outMax: [0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
  inMin: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5],
  inMax: [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 1],
  priority: [-3, -2, -1, 0, 1, 2, 3, 4],
} as const;
export type RxFaderKey = keyof typeof RX_FADERS;
export const RX_FADER_LABELS: Record<RxFaderKey, string> = {
  sensitivity: "Sensitivity",
  depth: "Intensity (mapping depth)",
  attackMs: "Attack (ms)",
  releaseMs: "Release (ms)",
  smoothing: "Smoothing",
  threshold: "Threshold",
  movement: "Movement intensity (Director)",
  master: "Reactive master amount",
  outMin: "Output minimum",
  outMax: "Output maximum",
  inMin: "Input minimum",
  inMax: "Input maximum",
  priority: "Priority",
};
/** Energy bias pads (Intelligent Lighting row 3): calmer … hotter; pad 3 = as measured. */
export const ENERGY_BIAS_STEPS = [-1, -0.66, -0.33, 0, 0.25, 0.5, 0.75, 1] as const;
export const DIRECTOR_PALETTES = BUILT_IN_PALETTES.slice(0, 8).map((p) => p.id);

export interface DecisionLog {
  at: number;
  text: string;
  applied: boolean;
}

export interface IntelPorts extends MusicPorts {
  /** Save per-track lighting preferences / corrected sections (the track's preparation record). */
  saveTrackLighting?(deck: number, patch: TrackLightingMeta): string | null;
  /** Ask the existing stem service to prepare a deck (explicit user request only). */
  prepareStems?(deck: number): boolean;
}

interface Opts {
  lx: LightingPerformance;
  host: { getConfig(): { performance: { intelligence?: IntelligenceConfig } }; patchPerformance(p: { intelligence: IntelligenceConfig }): void; on(e: "config", fn: () => void): () => void };
  ports: IntelPorts;
  log?: EventLog | null;
  now?: () => number;
}

/**
 * Phase L4: what a running lighting show changes in the reactive layer and the Director FOR NOW — runtime only, never
 * saved. Mapping enable / depth / sensitivity per mapping id; Director style, mode and energy bias. When the show
 * clip ends (or the show stops) the overlay goes and the stored settings apply again — nothing to restore.
 */
export interface ShowOverlay {
  mappings: ReadonlyMap<string, { enabled?: boolean; depth?: number; sensitivity?: number }>;
  director: { style?: string; mode?: DirectorMode; energyBias?: number };
}

/** Phase L4C: a performer change to the intelligent layer, reported to the lighting recorder (recipe capture). */
export type IntelRecordEvent = { kind: "reactive"; mappingId: string; enabled: boolean; depth: number } | { kind: "director"; style?: string; mode?: DirectorMode; energyBias?: number };

export class IntelligentLighting extends Emitter<{ change: void }> implements ReactiveLayer {
  private recordTap: ((e: IntelRecordEvent) => void) | null = null;
  readonly analysis: MusicAnalysis;
  private readonly lx: LightingPerformance;
  private readonly host: Opts["host"];
  private readonly ports: IntelPorts;
  private readonly log: EventLog | null;
  private readonly now: () => number;
  private readonly engine = new MappingEngine();
  private cfgCache: { raw: unknown; cfg: IntelligenceConfig } | null = null;
  private version = 0;
  private watchers = 0;
  private sinceFrame = 0;
  private lastActive = false;
  /** Runtime-only mappings (momentary, held by a pad owner). */
  private momentary: ReactiveMapping[] = [];
  private winners: { key: unknown[]; live: Map<string, Map<MappingTarget, ReactiveMapping>>; preview: Map<string, Map<MappingTarget, ReactiveMapping>> } | null = null;
  private capsCache = new Map<string, FixtureCaps>();
  private capsKey: unknown = null;
  private extraBands = new Map<AudioSourceId, AnalysisFrame["bands"]>();
  private overlay: ShowOverlay | null = null;
  private overlayKey = "";
  private overlaid: { base: ReactiveMapping[]; key: string; list: ReactiveMapping[] } | null = null;
  private dirCache: { base: DirectorSettings; key: string; d: DirectorSettings } | null = null;
  // Launchpad / UI working state (runtime)
  focusedMapping: string | null = null;
  draft: { band: BandId; target: MappingTarget; stemTarget: MappingTarget | null } = { band: "bass", target: "dimmer", stemTarget: null };
  selectedSection: SectionLabel = "chorus";
  /** Freeze automation (Director holds, mappings keep their last values). */
  private held = false;
  // Director runtime
  private recent: MusicEvent[] = [];
  private appliedKey: string | null = null;
  private lastChangeAt = -Infinity;
  private pendingSince: number | null = null;
  private suggestionLook: DirectorLook | null = null;
  private rejectedKey: string | null = null;
  private altIndex = -1;
  private lastLook: DirectorLook | null = null;
  private decisions: DecisionLog[] = [];
  private tunedIntensity: number | null = null;
  private forceApply = false;
  private lastOverrideVersion = 0;
  private lastStructureKey: string | null = null;
  // Stopped-playback runtime
  private stoppedFor = 0;
  private playingFor = 0;
  private stoppedActive = false;
  private stopDim = 1;
  private reactiveRamp = 1;
  private engagedBlackout = false;

  constructor(o: Opts) {
    super();
    this.lx = o.lx;
    this.host = o.host;
    this.ports = o.ports;
    this.log = o.log ?? null;
    this.now = o.now ?? (() => performance.now());
    this.analysis = new MusicAnalysis(o.ports);
    o.host.on("config", () => this.changed());
    this.lx.setReactiveLayer(this);
  }

  // ───────────── configuration ─────────────

  get config(): IntelligenceConfig {
    const raw = this.host.getConfig().performance.intelligence;
    let c = this.cfgCache;
    if (!c || c.raw !== raw) c = this.cfgCache = { raw, cfg: raw ? raw : defaultIntelligence() };
    return c.cfg;
  }

  /** Change the configuration (persisted with the lighting setup). */
  update(patch: Partial<IntelligenceConfig>): void {
    const next = sanitiseIntelligence({ ...this.config, ...patch });
    this.host.patchPerformance({ intelligence: next });
    this.winners = null;
    this.changed();
  }

  updateDirector(patch: Partial<DirectorSettings>): void {
    this.update({ director: { ...this.config.director, ...patch } });
    if (patch.style !== undefined || patch.mode !== undefined || patch.energyBias !== undefined) {
      const e: IntelRecordEvent = { kind: "director" };
      if (patch.style !== undefined) e.style = patch.style;
      if (patch.mode !== undefined) e.mode = patch.mode;
      if (patch.energyBias !== undefined) e.energyBias = patch.energyBias;
      this.record(e);
    }
  }

  /** Phase L4C: report mapping / Director changes to the lighting recorder (null = stop). */
  setRecordTap(fn: ((e: IntelRecordEvent) => void) | null): void {
    this.recordTap = fn;
  }

  private record(e: IntelRecordEvent): void {
    try {
      this.recordTap?.(e);
    } catch {
      /* the recorder never breaks a change */
    }
  }

  getVersion(): number {
    return this.version;
  }

  private changed(): void {
    this.version++;
    this.winners = null;
    this.emit("change", undefined);
  }

  /** The UI shows live analysis: keep it running while something watches. Returns the release function. */
  watch(): () => void {
    this.watchers++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.watchers = Math.max(0, this.watchers - 1);
    };
  }

  // ───────────── ReactiveLayer ─────────────

  private allMappings(): ReactiveMapping[] {
    const base = this.storedMappings();
    return this.momentary.length ? [...base, ...this.momentary] : base;
  }

  /** Stored mappings with the show overlay's enable / sensitivity (depth is applied at use, so it never rebuilds). */
  private storedMappings(): ReactiveMapping[] {
    const base = this.config.mappings;
    const o = this.overlay;
    if (!o || !o.mappings.size) return base;
    const c = this.overlaid;
    if (c && c.base === base && c.key === this.overlayKey) return c.list;
    const list = base.map((m) => {
      const x = o.mappings.get(m.id);
      if (!x || (x.enabled === undefined && x.sensitivity === undefined)) return m;
      return { ...m, ...(x.enabled !== undefined ? { enabled: x.enabled } : {}), ...(x.sensitivity !== undefined ? { sensitivity: x.sensitivity } : {}) };
    });
    this.overlaid = { base, key: this.overlayKey, list };
    return list;
  }

  /** The Director settings in effect: stored, with a running show's overlay on top. */
  private dir(): DirectorSettings {
    const base = this.config.director;
    const o = this.overlay?.director;
    if (!o || (o.style === undefined && o.mode === undefined && o.energyBias === undefined)) return base;
    const key = `${o.style}|${o.mode}|${o.energyBias}`;
    if (this.dirCache && this.dirCache.base === base && this.dirCache.key === key) return this.dirCache.d;
    const d = { ...base, ...(o.style !== undefined ? { style: o.style } : {}), ...(o.mode !== undefined ? { mode: o.mode } : {}), ...(o.energyBias !== undefined ? { energyBias: Math.max(-1, Math.min(1, o.energyBias)) } : {}) };
    this.dirCache = { base, key, d };
    return d;
  }

  /**
   * Phase L4: set (or clear) the show overlay. Only a change in what is enabled, the sensitivity steps or the
   * Director part counts as a change; depth moves every tick without rebuilding anything.
   */
  setShowOverlay(o: ShowOverlay | null): void {
    const key = o ? [...o.mappings].map(([id, x]) => `${id}:${x.enabled ?? ""}:${x.sensitivity === undefined ? "" : Math.round(x.sensitivity * 64)}`).join(",") + `|${o.director.style ?? ""}|${o.director.mode ?? ""}|${o.director.energyBias === undefined ? "" : Math.round(o.director.energyBias * 64)}` : "";
    const wasMode = this.dir().mode;
    this.overlay = o;
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    if (this.dir().mode !== wasMode) {
      this.appliedKey = null;
      this.forceApply = this.dir().mode === "assisted" || this.dir().mode === "automatic";
    }
    this.changed();
  }

  /** The Director mode in effect (a running show may set it for a while — never saved). */
  effectiveMode(): DirectorMode {
    return this.dir().mode;
  }

  private overlayDepth(id: string): number | undefined {
    return this.overlay?.mappings.get(id)?.depth;
  }

  private mappingsRunning(): boolean {
    return this.config.reactiveOn && this.allMappings().some((m) => m.enabled);
  }

  /** Automation (mappings or a Director mode other than Manual) is active. */
  active(): boolean {
    return this.mappingsRunning() || this.dir().mode !== "manual";
  }

  wantsRender(): boolean {
    return this.mappingsRunning() || this.stopDim < 1 || this.reactiveRamp < 1;
  }

  private needsAnalysis(): boolean {
    return this.watchers > 0 || this.active() || this.now() < this.keepAliveUntil;
  }

  private keepAliveUntil = -Infinity;

  /** A controller page or action that shows / uses live analysis: keep analysing for a few seconds. */
  touch(): void {
    this.keepAliveUntil = this.now() + 5000;
  }

  /** The latest frame, analysing once now if it's missing or stale (on-demand actions while nothing else runs). */
  freshFrame(): AnalysisFrame {
    this.touch();
    const f = this.analysis.frame;
    if (f && this.now() - f.at < 500) return f;
    return this.analysis.update(this.now(), 0.025, this.config);
  }

  tick(now: number, dtS: number): void {
    const cfg = this.config;
    if (!this.needsAnalysis()) {
      if (this.lastActive) {
        this.analysis.reset();
        this.engine.clear();
        this.resetStopped();
        this.lastActive = false;
      }
      return;
    }
    this.lastActive = true;
    this.sinceFrame += dtS;
    let frame = this.analysis.frame;
    const period = 1 / Math.max(10, Math.min(40, cfg.analysisHz));
    if (!frame || this.sinceFrame >= period - 0.002) {
      const dt = this.sinceFrame;
      this.sinceFrame = 0;
      frame = this.analysis.update(now, dt, cfg);
      // Mappings with their own audio source: one more FFT read per distinct source.
      const extra = new Set<AudioSourceId>();
      for (const m of this.allMappings()) if (m.enabled && m.source.audio && m.source.audio !== cfg.source && m.source.kind === "band") extra.add(m.source.audio);
      this.extraBands.clear();
      for (const s of extra) {
        const b = this.analysis.extraBands(s, cfg, dt);
        if (b) this.extraBands.set(s, b);
      }
      this.analysis.keepExtra(extra);
      for (const e of frame.events) this.recent.push(e);
      if (this.recent.length > 24) this.recent.splice(0, this.recent.length - 24);
      if (frame.events.length) this.version++;
      this.stoppedStep(frame, dt);
      this.directorStep(frame, now);
    }
    // Ramps (stopped behaviour "low" / "stopReactive").
    const fade = Math.max(50, cfg.stopped.fadeMs) / 1000;
    const dimTarget = this.stoppedActive && cfg.stopped.behaviour === "low" ? cfg.stopped.lowLevel : 1;
    this.stopDim += Math.sign(dimTarget - this.stopDim) * Math.min(Math.abs(dimTarget - this.stopDim), dtS / fade);
    const rxTarget = this.stoppedActive && cfg.stopped.behaviour === "stopReactive" ? 0 : 1;
    this.reactiveRamp += Math.sign(rxTarget - this.reactiveRamp) * Math.min(Math.abs(rxTarget - this.reactiveRamp), dtS / fade);
    // Mappings (every tick, on the latest frame; frozen while held or while "hold" applies to a stop).
    const frozen = this.held || (this.stoppedActive && cfg.stopped.behaviour === "hold");
    if (this.mappingsRunning() && !frozen) this.engine.evaluate(this.allMappings(), frame, { dtS, flashSafe: this.lx.flashingDisabled(), bandsFor: (m) => (m.source.audio && m.source.audio !== cfg.source ? this.extraBands.get(m.source.audio) : undefined) });
  }

  private fixturesOf(m: ReactiveMapping): string[] {
    const ids = new Set<string>(m.fixtures.filter((id) => this.lx.fixture(id)));
    for (const g of m.groups) for (const f of this.lx.membersOf(g)) ids.add(f.id);
    return [...ids];
  }

  private winnersFor(which: "live" | "preview"): Map<string, Map<MappingTarget, ReactiveMapping>> {
    const all = this.allMappings();
    const key = [all, this.lx.config.groups, this.lx.fixtures()];
    if (!this.winners || this.winners.key.some((k, i) => k !== key[i])) {
      const enabled = all.filter((m) => m.enabled);
      this.winners = {
        key,
        live: resolveConflicts(enabled.filter((m) => !m.previewOnly), (m) => this.fixturesOf(m)),
        preview: resolveConflicts(enabled, (m) => this.fixturesOf(m)),
      };
    }
    return which === "preview" ? this.winners.preview : this.winners.live;
  }

  private caps(f: FixtureInfo): FixtureCaps {
    const key = this.lx.fixtures();
    if (this.capsKey !== key) {
      this.capsCache.clear();
      this.capsKey = key;
    }
    let c = this.capsCache.get(f.id);
    if (!c) {
      const lx = this.lx;
      const params = new Set(f.params.map((p) => p.id));
      c = {
        canColour: f.canColour,
        canDim: f.canDim,
        hasDimmer: f.hasDimmer,
        has: (p) => params.has(p),
        moveCentre: null,
      };
      Object.defineProperty(c, "moveCentre", { get: () => (lx.moveReason(f) === null ? lx.calibration(f.id).centre : null) });
      this.capsCache.set(f.id, c);
    }
    return c;
  }

  private paletteColours(m: ReactiveMapping): readonly string[] {
    const id = m.palette ?? this.lx.lastPaletteId() ?? "cool";
    return findPalette(id, this.lx.config.palettes)?.colours ?? [];
  }

  private overrideKind(t: MappingTarget): OverrideKind {
    const d = TARGET_DRIVE[t];
    return d === "position" ? "position" : d;
  }

  apply(f: FixtureInfo, look: FixtureLook | null, which: "live" | "preview"): FixtureLook | null {
    let out = look;
    if (this.mappingsRunning() && this.reactiveRamp > 0) {
      const w = this.winnersFor(which).get(f.id);
      if (w) {
        const amount = this.config.masterAmount * this.reactiveRamp;
        out = applyMappings(out, this.caps(f), w, (m) => this.engine.value(m.id), (m) => (this.overlayDepth(m.id) ?? m.depth) * amount, (m) => this.paletteColours(m), (t) => this.lx.hasOverride(f.id, this.overrideKind(t)));
      }
    }
    if (this.stopDim < 1 && which === "live" && out && (out.dimmer !== undefined || out.colour)) out = { ...out, dimmer: (out.dimmer ?? 1) * this.stopDim };
    return out;
  }

  private fxWinner(fixtureId: string, t: "fxIntensity" | "fxSpeed"): { m: ReactiveMapping; v: number } | null {
    if (!this.mappingsRunning()) return null;
    const m = this.winnersFor("live").get(fixtureId)?.get(t);
    if (!m || this.lx.hasOverride(fixtureId, "effect")) return null;
    const v = this.engine.value(m.id);
    return v === null ? null : { m, v };
  }

  effectDepth(_e: EffectInstance, fixtureId: string): number {
    const w = this.fxWinner(fixtureId, "fxIntensity");
    if (!w) return 1;
    const d = clamp01((this.overlayDepth(w.m.id) ?? w.m.depth) * this.config.masterAmount * this.reactiveRamp);
    return 1 - d + d * w.v;
  }

  effectRate(e: EffectInstance): number {
    for (const id of e.targets) {
      const w = this.fxWinner(id, "fxSpeed");
      if (!w) continue;
      const d = clamp01((this.overlayDepth(w.m.id) ?? w.m.depth) * this.config.masterAmount * this.reactiveRamp);
      return Math.pow(2, (w.v - 0.5) * 2 * d);
    }
    return 1;
  }

  clock(): { mode: "normal" | "hold" | "free"; bpm: number } {
    if (!this.stoppedActive || !this.active()) return { mode: "normal", bpm: 120 };
    const b = this.config.stopped.behaviour;
    if (b === "hold") return { mode: "hold", bpm: 120 };
    if (b === "freeRun") return { mode: "free", bpm: this.style().tempo };
    return { mode: "normal", bpm: 120 };
  }

  // ───────────── stopped playback / silence ─────────────

  private resetStopped(): void {
    this.stoppedFor = this.playingFor = 0;
    if (this.stoppedActive) this.exitStopped();
  }

  private stoppedStep(f: AnalysisFrame, dt: number): void {
    const cfg = this.config.stopped;
    if (!this.active()) {
      if (this.stoppedActive) this.exitStopped();
      return;
    }
    // Brief silence, loading, missing analysis and device failures never trigger the stop behaviour.
    const stopped = f.playback === "stopped" || f.playback === "paused" || (cfg.silenceActs && f.playback === "silence");
    this.stoppedFor = stopped ? this.stoppedFor + dt : 0;
    this.playingFor = f.playback === "playing" ? this.playingFor + dt : 0;
    if (!this.stoppedActive && stopped && this.stoppedFor >= cfg.graceS) this.enterStopped(f);
    else if (this.stoppedActive && this.playingFor >= 0.5) this.exitStopped();
  }

  private enterStopped(f: AnalysisFrame): void {
    this.stoppedActive = true;
    const c = this.config.stopped;
    this.note(`Music ${PLAYBACK_LABELS[f.playback].toLowerCase()} → ${c.behaviour}`, true);
    if (c.behaviour === "ambient" && c.ambientScene) this.lx.automate({ fixtureIds: this.directorFixtures(), scene: c.ambientScene, fadeMs: c.fadeMs });
    if (c.behaviour === "blackout" && !this.lx.isBlackout()) {
      this.lx.control("blackout.on", { source: "intelligent-lighting" });
      this.engagedBlackout = true;
    }
    this.version++;
  }

  private exitStopped(): void {
    this.stoppedActive = false;
    if (this.engagedBlackout && this.lx.isBlackout()) this.lx.control("blackout.off", { source: "intelligent-lighting" });
    this.engagedBlackout = false;
    this.forceApply = true;
    this.note("Music playing again → automation resumes", true);
    this.version++;
  }

  isStopped(): boolean {
    return this.stoppedActive;
  }

  // ───────────── Director ─────────────

  styles(): LightingStyle[] {
    return [...BUILT_IN_STYLES, ...this.config.styles];
  }

  style(id: string | null = null): LightingStyle {
    // A running show's Director clip beats the track's saved style; the track's style beats the global one.
    const want = id ?? this.overlay?.director.style ?? this.trackMeta()?.style ?? this.config.director.style;
    return this.styles().find((s) => s.id === want) ?? BUILT_IN_STYLES.find((s) => s.id === DEFAULT_STYLE_ID)!;
  }

  /** The playing track's lighting preferences (structure deck). */
  trackMeta(): TrackLightingMeta | null {
    const d = this.analysis.frame?.structure.deck ?? null;
    return d === null ? null : this.ports.trackLighting(d);
  }

  private directorFixtures(style = this.style()): string[] {
    if (!style.groups.length) return this.lx.fixtures().filter((f) => !f.excluded).map((f) => f.id);
    const ids = new Set<string>();
    for (const g of style.groups) for (const f of this.lx.membersOf(g)) ids.add(f.id);
    return [...ids];
  }

  private permissions(mode: DirectorMode = this.dir().mode): Record<Permission, boolean> {
    const d = this.config.director;
    if (mode === "assisted") return d.assisted;
    if (mode === "automatic") return d.automatic;
    return { colour: true, dimmer: true, effects: true, scenes: true, movement: d.automatic.movement };
  }

  private note(text: string, applied: boolean): void {
    this.decisions.unshift({ at: this.now(), text, applied });
    if (this.decisions.length > 30) this.decisions.length = 30;
  }

  decisionLog(): readonly DecisionLog[] {
    return this.decisions;
  }

  currentLook(): DirectorLook | null {
    return this.lastLook;
  }

  suggestion(): DirectorLook | null {
    return this.suggestionLook;
  }

  isHeld(): boolean {
    return this.held;
  }

  private sectionLooks(): Partial<Record<string, SectionLook>> {
    return { ...this.config.sectionLooks, ...(this.trackMeta()?.sectionLooks ?? {}) };
  }

  private canMove(ids: readonly string[]): boolean {
    return ids.some((id) => {
      const f = this.lx.fixture(id);
      return !!f && this.lx.moveReason(f) === null;
    });
  }

  private lookFor(f: AnalysisFrame, levelOverride: EnergyLevel | null = null): DirectorLook {
    const style = this.style();
    return decide({ frame: f, style, settings: this.dir(), sectionLooks: this.sectionLooks(), track: this.trackMeta(), canMove: this.canMove(this.directorFixtures(style)), recent: this.recent, now: this.now(), levelOverride });
  }

  private boundaryOk(f: AnalysisFrame, when: "immediate" | "beat" | "bar" | "phrase"): boolean {
    if (when === "immediate" || !f.timing.playing || f.timing.beat === null) return true;
    if (when === "beat") return f.timing.beatCrossed;
    if (when === "bar") return f.timing.downbeatCrossed;
    return f.timing.phraseCrossed;
  }

  private directorStep(f: AnalysisFrame, now: number): void {
    const d = this.dir();
    if (this.lx.getOverrideVersion() !== this.lastOverrideVersion) {
      // Released overrides go back to automation promptly (fresh values, never stale ones).
      this.lastOverrideVersion = this.lx.getOverrideVersion();
      this.forceApply = true;
    }
    if (d.mode === "manual" || this.held || this.stoppedActive) return;
    if (this.trackMeta()?.automation === false) {
      this.lastLook = null;
      return;
    }
    const look = this.lookFor(f);
    this.lastLook = look;
    const sec = f.structure.current;
    const structKey = sec ? `${f.structure.deck}:${sec.label}:${sec.start}` : null;
    const sectionChanged = structKey !== this.lastStructureKey;
    this.lastStructureKey = structKey;
    if (d.mode === "suggest") {
      if (look.key !== this.appliedKey && look.key !== this.rejectedKey && (!this.suggestionLook || this.suggestionLook.key !== look.key) && this.altIndex < 0) {
        this.suggestionLook = look;
        this.note(`Suggestion: ${look.label} — ${look.reasons[0] ?? ""}`, false);
        this.version++;
      }
      return;
    }
    const perms = this.permissions();
    if (look.key !== this.appliedKey || this.forceApply) {
      const style = this.style();
      const sl = sec && d.followSections ? this.sectionLooks()[sec.label] : undefined;
      const timing = sl && look.label === SECTION_NAMES[sec!.label] ? sl.timing : style.changeOn;
      const dwellOk = now - this.lastChangeAt >= style.minLookS * 1000 || (sectionChanged && !!sl);
      this.pendingSince ??= now;
      // Waited too long for a boundary (no grid, odd phrasing): apply on the next bar anyway after 2 phrases' time.
      const barMs = f.timing.bpm ? (4 * 60000) / f.timing.bpm : 2000;
      const overdue = now - this.pendingSince > barMs * f.timing.phraseBars * 2;
      if (look.urgent || this.forceApply || (dwellOk && (this.boundaryOk(f, timing) || (overdue && this.boundaryOk(f, "bar"))))) {
        this.applyLook(look, perms);
        this.forceApply = false;
      }
    } else this.pendingSince = null;
    // Continuous tuning: the Director's effect intensity follows the look (smoothly).
    if (perms.effects) {
      const target = look.intensity;
      this.tunedIntensity = this.tunedIntensity === null ? target : this.tunedIntensity + (target - this.tunedIntensity) * 0.08;
      this.lx.tuneDirectorEffects({ intensity: this.tunedIntensity });
    }
  }

  private applyLook(look: DirectorLook, perms: Record<Permission, boolean>, why = "Applied"): void {
    const ids = this.directorFixtures();
    const paletteId = look.palette;
    const palette = paletteId ? findPalette(paletteId, this.lx.config.palettes) : null;
    let colours: Record<string, string> | null = null;
    if (perms.colour && palette?.colours.length) {
      const targets = ids.map((id) => this.lx.fixture(id)).filter((f): f is FixtureInfo => !!f && (f.canColour || !!this.lx.wheelColours(f)));
      colours = Object.fromEntries(assignPalette(targets, palette.colours));
    }
    // An effect needs the permission for everything it drives: a brightness effect also needs "brightness", a colour
    // effect "colour", movement "movement" — Assisted's defaults (colour + effects) never take your levels.
    const allowedFx = (type: string) => {
      const def = effectDef(type as EffectType);
      if (!def) return false;
      if ((def.family === "movement" || def.drives.position) && !perms.movement) return false;
      if (def.drives.dimmer && !perms.dimmer) return false;
      if (def.drives.colour && !perms.colour) return false;
      return true;
    };
    const fx = perms.effects
      ? look.effects
          .filter((e) => allowedFx(e.type))
          .map((e) => ({ type: e.type, settings: effectDef(e.type)?.drives.colour && palette?.colours.length ? { ...e.settings, palette: [...palette.colours] } : e.settings }))
      : null;
    const why2 = this.lx.automate({
      fixtureIds: ids,
      colours,
      dimmer: perms.dimmer ? look.brightness : null,
      effects: fx,
      scene: perms.scenes ? look.scene : null,
      effectPreset: perms.effects && look.effectPreset && allowedFx(this.lx.config.effectPresets.find((p) => p.id === look.effectPreset)?.type ?? "") ? look.effectPreset : null,
      fadeMs: look.fadeMs,
    });
    this.appliedKey = look.key;
    this.lastChangeAt = this.now();
    this.pendingSince = null;
    this.tunedIntensity = look.intensity;
    this.note(`${why}: ${look.label} — ${look.reasons.join("; ")}${why2 ? ` (${why2})` : ""}`, !why2);
    this.version++;
    this.emit("change", undefined);
  }

  setMode(mode: DirectorMode): void {
    if (!DIRECTOR_MODES.includes(mode)) return;
    const was = this.config.director.mode;
    if (was === mode) return;
    this.updateDirector({ mode });
    this.suggestionLook = null;
    this.rejectedKey = null;
    this.altIndex = -1;
    this.appliedKey = null;
    this.forceApply = mode === "assisted" || mode === "automatic";
    this.note(`Mode: ${mode}`, true);
    // Changing mode never arms output, never leaves preview, never clears blackout.
  }

  setStyle(id: string): string | null {
    if (!this.styles().some((s) => s.id === id)) return "That lighting style no longer exists";
    this.updateDirector({ style: id });
    this.forceApply = true;
    this.note(`Style: ${this.style(id).name}`, true);
    return null;
  }

  styleBySlot(slot: number): LightingStyle | null {
    return this.styles()[slot - 1] ?? null;
  }

  acceptSuggestion(): string | null {
    const s = this.suggestionLook ?? this.lookFor(this.freshFrame());
    if (!s) return "No suggestion yet — play some music";
    this.applyLook(s, this.permissions("suggest"), "Accepted");
    this.suggestionLook = null;
    this.altIndex = -1;
    return null;
  }

  rejectSuggestion(): string | null {
    if (!this.suggestionLook) return "No suggestion to reject";
    this.rejectedKey = this.suggestionLook.key;
    this.note(`Rejected: ${this.suggestionLook.label}`, false);
    this.suggestionLook = null;
    this.altIndex = -1;
    this.version++;
    return null;
  }

  /** Next suggested look: the other energy levels' looks in turn. */
  nextSuggestion(): string | null {
    const f = this.freshFrame();
    const alts = alternativeLevels(f.energy.level);
    this.altIndex = (this.altIndex + 1) % alts.length;
    this.suggestionLook = this.lookFor(f, alts[this.altIndex]);
    this.version++;
    return null;
  }

  /** Hold the current look: the Director makes no changes and mappings keep their last values, until released. */
  setHold(on: boolean): void {
    this.held = on;
    this.note(on ? "Hold: automation frozen on the current look" : "Hold released", true);
    if (!on) this.forceApply = true;
    this.version++;
    this.emit("change", undefined);
  }

  /** Release automation: the Director's effects stop and the looks it set go back (your overrides stay). */
  releaseAutomation(): void {
    this.lx.releaseAutomation(this.style().fadeMs);
    this.appliedKey = null;
    this.note("Automation released", true);
    this.version++;
  }

  // ───────────── mappings ─────────────

  mappings(): readonly ReactiveMapping[] {
    return this.allMappings();
  }

  mapping(id: string): ReactiveMapping | null {
    return this.allMappings().find((m) => m.id === id) ?? null;
  }

  focused(): ReactiveMapping | null {
    return (this.focusedMapping && this.mapping(this.focusedMapping)) || null;
  }

  value(id: string): number | null {
    return this.engine.value(id);
  }

  input(id: string): number | null {
    return this.engine.input(id);
  }

  onFallback(id: string): boolean {
    return this.engine.onFallback(id);
  }

  /** Fixtures a mapping reaches. */
  targetsOf(m: ReactiveMapping): string[] {
    return this.fixturesOf(m);
  }

  saveMapping(m: ReactiveMapping): string | null {
    const clean = sanitiseMapping(m);
    if (!clean) return "That mapping isn't valid";
    if (this.momentary.some((x) => x.id === clean.id)) {
      this.momentary = this.momentary.map((x) => (x.id === clean.id ? { ...clean, momentary: true } : x));
      this.changed();
      this.record({ kind: "reactive", mappingId: clean.id, enabled: clean.enabled, depth: clean.depth });
      return null;
    }
    const list = this.config.mappings;
    const i = list.findIndex((x) => x.id === clean.id);
    this.update({ mappings: i >= 0 ? list.map((x) => (x.id === clean.id ? clean : x)) : [...list, clean] });
    this.record({ kind: "reactive", mappingId: clean.id, enabled: clean.enabled, depth: clean.depth });
    return null;
  }

  createMapping(over: Partial<ReactiveMapping> = {}): ReactiveMapping {
    const m = sanitiseMapping({ ...DEFAULT_MAPPING, ...over, id: newMappingId() })!;
    if (!over.name) m.name = mappingLabel(m);
    this.saveMapping(m);
    this.focusedMapping = m.id;
    return m;
  }

  removeMapping(id: string): void {
    this.momentary = this.momentary.filter((m) => m.id !== id);
    if (this.config.mappings.some((m) => m.id === id)) this.update({ mappings: this.config.mappings.filter((m) => m.id !== id) });
    else this.changed();
    if (this.focusedMapping === id) this.focusedMapping = null;
  }

  duplicateMapping(id: string): string | null {
    const m = this.mapping(id);
    if (!m) return "No mapping selected";
    const copy = this.createMapping({ ...m, momentary: undefined, owner: "user", name: `${m.name} (copy)` });
    this.focusedMapping = copy.id;
    return null;
  }

  resetMapping(id: string): string | null {
    const m = this.mapping(id);
    if (!m) return "No mapping selected";
    const { source, groups, fixtures, target, name, enabled, owner, momentary } = m;
    return this.saveMapping({ ...DEFAULT_MAPPING, id: m.id, name, source, groups, fixtures, target, enabled, owner, ...(momentary ? { momentary } : {}) });
  }

  setMappingEnabled(id: string, on: boolean): void {
    const m = this.mapping(id);
    if (m && m.enabled !== on) this.saveMapping({ ...m, enabled: on });
  }

  patchFocused(patch: Partial<ReactiveMapping>): string | null {
    const m = this.focused();
    if (!m) return "No mapping selected — add one first";
    return this.saveMapping({ ...m, ...patch });
  }

  stepFocus(dir: 1 | -1): string | null {
    const list = this.allMappings();
    if (!list.length) return "No reactive mappings yet";
    const i = list.findIndex((m) => m.id === this.focusedMapping);
    this.focusedMapping = list[(i + dir + list.length) % list.length].id;
    this.changed();
    return null;
  }

  setReactive(on: boolean): void {
    this.update({ reactiveOn: on });
    this.note(on ? "Reactive mappings on" : "Reactive mappings off", true);
  }

  setSource(source: AudioSourceId): void {
    this.update({ source });
  }

  setMasterAmount(v: number): void {
    this.update({ masterAmount: clamp01(v) });
  }

  /** The selection's groups and fixtures as mapping targets. */
  private selectionTargets(): { groups: string[]; fixtures: string[] } {
    const s = this.lx.selection();
    return { groups: [...s.groups], fixtures: [...s.fixtures] };
  }

  private sameTargets(m: ReactiveMapping, t: { groups: string[]; fixtures: string[] }): boolean {
    const eq = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
    return eq(m.groups, t.groups) && eq(m.fixtures, t.fixtures);
  }

  /** Spectrum Reactive ADD: the draft band → draft target on the selection (toggles an identical mapping). */
  addFromDraft(): string | null {
    if (!this.lx.fixtures().length) return "No fixtures patched — add them in Lighting → Fixtures & Patch";
    const t = this.selectionTargets();
    if (!t.groups.length && !t.fixtures.length) return "Select fixtures or a group first";
    const same = this.config.mappings.find((m) => m.source.kind === "band" && m.source.id === this.draft.band && m.target === this.draft.target && this.sameTargets(m, t));
    if (same) {
      this.setMappingEnabled(same.id, !same.enabled);
      this.focusedMapping = same.id;
    } else this.createMapping({ source: { kind: "band", id: this.draft.band, audio: null }, target: this.draft.target, ...t });
    if (!this.config.reactiveOn) this.setReactive(true);
    return null;
  }

  /** Mapping for a band → target on the selection (for LEDs). */
  bandMapping(band: BandId): ReactiveMapping | null {
    return this.config.mappings.find((m) => m.source.kind === "band" && m.source.id === band && m.enabled) ?? null;
  }

  /** Stem Reactive pad: stem → group (slot, 0 = all fixtures). Latched toggles a saved mapping; held = momentary. */
  stemPad(stem: StemId, groupId: string, o: { hold?: boolean; owner?: string | null; release?: boolean } = {}): string | null {
    if (!this.lx.fixtures().length) return "No fixtures patched — add them in Lighting → Fixtures & Patch";
    const owner = o.owner ?? "launchpad:virtual";
    if (o.release) {
      this.momentary = this.momentary.filter((m) => !(m.owner === owner && m.source.kind === "stem" && m.source.id === stem && m.groups.includes(groupId)));
      this.changed();
      return null;
    }
    const preset = BUILT_IN_MAPPING_PRESETS.find((p) => p.id === STEM_PRESET[stem])!.mappings[0];
    const target = this.draft.stemTarget ?? preset.target;
    if (o.hold) {
      const m = sanitiseMapping({ ...preset, target, id: newMappingId(), groups: [groupId], fixtures: [], owner, momentary: true, name: `${STEM_LABEL[stem]} (held)` })!;
      m.momentary = true;
      this.momentary.push(m);
      this.focusedMapping = m.id;
      this.changed();
      return this.config.reactiveOn ? null : "Reactive mappings are off — the held mapping runs once you switch them on";
    }
    const same = this.config.mappings.find((m) => m.source.kind === "stem" && m.source.id === stem && m.groups.length === 1 && m.groups[0] === groupId && !m.fixtures.length);
    if (same) {
      this.setMappingEnabled(same.id, !same.enabled);
      this.focusedMapping = same.id;
    } else this.createMapping({ ...preset, target, source: { kind: "stem", id: stem, audio: null }, groups: [groupId], fixtures: [], name: `${STEM_LABEL[stem]} → ${TARGET_LABELS[target]}` });
    if (!this.config.reactiveOn) this.setReactive(true);
    return null;
  }

  stemMappingFor(stem: StemId, groupId: string): ReactiveMapping | null {
    return this.allMappings().find((m) => m.source.kind === "stem" && m.source.id === stem && m.groups.length === 1 && m.groups[0] === groupId) ?? null;
  }

  /** A controller let go / disconnected / changed profile: its momentary mappings stop. */
  releaseOwner(owner: string): void {
    const before = this.momentary.length;
    this.momentary = this.momentary.filter((m) => m.owner !== owner);
    if (this.momentary.length !== before) this.changed();
  }

  /** Reactive Mixer: a fader value for the focused mapping (or the global master / Director movement). */
  faderValue(key: RxFaderKey): number | null {
    if (key === "master") return this.config.masterAmount;
    if (key === "movement") return this.config.director.movement;
    const m = this.focused();
    return m ? (m[key as keyof ReactiveMapping] as number) : null;
  }

  setFader(key: RxFaderKey, v: number): string | null {
    if (key === "master") {
      this.setMasterAmount(v);
      return null;
    }
    if (key === "movement") {
      this.updateDirector({ movement: clamp01(v) });
      return null;
    }
    return this.patchFocused({ [key]: v } as Partial<ReactiveMapping>);
  }

  applyResponse(step: number): string | null {
    const r = RESPONSE_STEPS[Math.max(0, Math.min(RESPONSE_STEPS.length - 1, step))];
    return this.patchFocused({ attackMs: r.attackMs, releaseMs: r.releaseMs, smoothing: r.smoothing });
  }

  // ───────────── presets ─────────────

  presets(): MappingPreset[] {
    return [...BUILT_IN_MAPPING_PRESETS, ...this.config.presets];
  }

  /** Apply a mapping preset to the selection (or groups). Adds mappings; never activates output. */
  applyPreset(id: string, targets = this.selectionTargets()): string | null {
    const p = this.presets().find((x) => x.id === id);
    if (!p) return "That mapping preset no longer exists";
    if (!targets.groups.length && !targets.fixtures.length) return "Select fixtures or a group first";
    const added = p.mappings.map((m) => sanitiseMapping({ ...m, id: newMappingId(), ...targets, owner: p.builtIn ? "user" : `preset:${p.id}` })!);
    this.update({ mappings: [...this.config.mappings, ...added] });
    this.focusedMapping = added[added.length - 1]?.id ?? this.focusedMapping;
    this.note(`Preset applied: ${p.name}`, true);
    return null;
  }

  saveFocusedAsPreset(name?: string): string | null {
    const m = this.focused();
    if (!m) return "No mapping selected";
    const { id: _i, groups: _g, fixtures: _f, owner: _o, momentary: _m, ...rest } = m;
    const p = sanitisePreset({ name: name ?? m.name, mappings: [rest] });
    if (!p) return "Couldn't save that preset";
    this.update({ presets: [...this.config.presets, p] });
    return null;
  }

  deletePreset(id: string): void {
    this.update({ presets: this.config.presets.filter((p) => p.id !== id) });
  }

  exportPresets(): string {
    return JSON.stringify({ schema: "dbdj.lighting-reactive-presets/1", presets: this.config.presets }, null, 2);
  }

  /** Import presets (added alongside yours; nothing is applied or activated). */
  importPresets(text: string): { added: number; errors: string[] } {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { added: 0, errors: ["That file isn't valid JSON"] };
    }
    const list = Array.isArray((data as { presets?: unknown[] })?.presets) ? (data as { presets: unknown[] }).presets : [];
    const added = list.map((p) => sanitisePreset(p)).filter((p): p is MappingPreset => !!p);
    if (added.length) this.update({ presets: [...this.config.presets, ...added.map((p) => ({ ...p, id: `rxp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` }))] });
    return { added: added.length, errors: list.length > added.length ? [`${list.length - added.length} preset(s) skipped (invalid)`] : [] };
  }

  // ───────────── styles ─────────────

  saveStyle(s: LightingStyle): string | null {
    if (s.builtIn || s.id.startsWith("builtin:")) return "Built-in styles can't be changed — duplicate it first";
    const clean = sanitiseStyle(s, this.style(s.id));
    if (!clean) return "That style isn't valid";
    const list = this.config.styles;
    const i = list.findIndex((x) => x.id === s.id);
    this.update({ styles: i >= 0 ? list.map((x) => (x.id === s.id ? { ...clean, id: s.id } : x)) : [...list, { ...clean, id: s.id }] });
    return null;
  }

  duplicateStyle(id: string, name?: string): LightingStyle | string {
    const base = this.style(id);
    const copy = sanitiseStyle({ ...base, id: undefined, name: name ?? `${base.name} (copy)` }, base);
    if (!copy) return "Couldn't copy that style";
    this.update({ styles: [...this.config.styles, copy] });
    return copy;
  }

  renameStyle(id: string, name: string): string | null {
    const s = this.config.styles.find((x) => x.id === id);
    if (!s) return "Built-in styles can't be renamed — duplicate it first";
    return this.saveStyle({ ...s, name });
  }

  deleteStyle(id: string): void {
    this.update({ styles: this.config.styles.filter((s) => s.id !== id), ...(this.config.director.style === id ? { director: { ...this.config.director, style: DEFAULT_STYLE_ID } } : {}) });
  }

  exportStyles(): string {
    return JSON.stringify({ schema: STYLES_SCHEMA, styles: this.config.styles }, null, 2);
  }

  /** Import styles (added as new styles; never applied or activated). */
  importStyles(text: string): { added: number; errors: string[] } {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { added: 0, errors: ["That file isn't valid JSON"] };
    }
    const list = Array.isArray((data as { styles?: unknown[] })?.styles) ? (data as { styles: unknown[] }).styles : [];
    const added = list.map((s) => sanitiseStyle({ ...(s as object), id: undefined })).filter((s): s is LightingStyle => !!s);
    if (added.length) this.update({ styles: [...this.config.styles, ...added] });
    return { added: added.length, errors: list.length > added.length ? [`${list.length - added.length} style(s) skipped (invalid)`] : [] };
  }

  // ───────────── musical structure ─────────────

  /** Section look (the track's own, else the global one). */
  sectionLook(label: SectionLabel): SectionLook | null {
    return (this.sectionLooks()[label] as SectionLook | undefined) ?? null;
  }

  /** Assign part of a section look (global). Passing the same value again clears it. */
  assignSection(label: SectionLabel, patch: Partial<SectionLook>): void {
    const cur = this.config.sectionLooks[label] ?? { timing: "bar" as const, fadeMs: 1500 };
    const next: Record<string, unknown> = { ...cur };
    for (const [k, v] of Object.entries(patch)) next[k] = (cur as unknown as Record<string, unknown>)[k] === v && (k === "scene" || k === "effectPreset" || k === "palette") ? null : v;
    const clean = sanitiseSectionLook(next);
    const looks = { ...this.config.sectionLooks };
    if (clean) looks[label] = clean;
    else delete looks[label];
    this.update({ sectionLooks: looks });
  }

  /** Apply a section's look now (user request: through the automation path, all classes allowed). */
  applySectionLook(label: SectionLabel): string | null {
    const sl = this.sectionLook(label);
    if (!sl) return `${SECTION_NAMES[label]} has no look assigned yet`;
    const palette = sl.palette ? findPalette(sl.palette, this.lx.config.palettes) : null;
    const ids = this.directorFixtures();
    const targets = ids.map((id) => this.lx.fixture(id)).filter((f): f is FixtureInfo => !!f && (f.canColour || !!this.lx.wheelColours(f)));
    const why = this.lx.automate({ fixtureIds: ids, scene: sl.scene ?? null, effectPreset: sl.effectPreset ?? null, colours: palette ? Object.fromEntries(assignPalette(targets, palette.colours)) : null, fadeMs: sl.fadeMs });
    this.note(`Section look applied: ${SECTION_NAMES[label]}`, !why);
    return why;
  }

  stepSection(dir: 1 | -1): void {
    const i = SECTION_LABELS.indexOf(this.selectedSection);
    this.selectedSection = SECTION_LABELS[(i + dir + SECTION_LABELS.length - 1) % (SECTION_LABELS.length - 1)]; // "unknown" isn't selectable
    this.changed();
  }

  /** Correct the section at the playhead to the selected label (stored on the track's preparation record). */
  confirmSection(label: SectionLabel = this.selectedSection): string | null {
    const deck = this.freshFrame().structure.deck;
    if (deck === null) return "No playing track with a structure";
    if (!this.ports.saveTrackLighting) return "Track preferences can't be saved here";
    const meta = this.ports.trackLighting(deck) ?? {};
    const all = trackSections(meta.sections, this.ports.analysedSections(deck));
    if (!all.length) return "This track has no analysed sections to correct — analyse it first";
    const pos = this.ports.decks()[deck]?.position ?? 0;
    const sections = all.map((s) => ({ label: s.start !== null && s.end !== null && pos >= s.start && pos < s.end ? label : s.label, start: s.start ?? 0, end: s.end ?? 0 }));
    const why = this.ports.saveTrackLighting(deck, { ...meta, sections, updatedAt: Date.now() });
    if (!why) this.note(`Section confirmed: ${SECTION_NAMES[label]} (saved with the track)`, true);
    return why;
  }

  /** A deck's track sections (user-confirmed first, then analysed / estimated), in track seconds — read-only. */
  sectionsFor(deck: number): SectionInfo[] {
    return trackSections(this.ports.trackLighting(deck)?.sections, this.ports.analysedSections(deck));
  }

  setStructureDeck(deck: number | null): void {
    this.analysis.structureDeckOverride = deck;
    this.changed();
  }

  structureDeck(): number | null {
    return this.analysis.structureDeckOverride;
  }

  saveTrackPrefs(patch: TrackLightingMeta): string | null {
    const deck = this.freshFrame().structure.deck;
    if (deck === null) return "No playing track";
    if (!this.ports.saveTrackLighting) return "Track preferences can't be saved here";
    return this.ports.saveTrackLighting(deck, { ...(this.ports.trackLighting(deck) ?? {}), ...patch, updatedAt: Date.now() });
  }

  prepareStems(deck: number | null = this.freshFrame().timing.masterDeck): string | null {
    if (deck === null) return "No master deck — load and play a track first";
    if (!this.ports.prepareStems) return "Stem preparation isn't available here";
    return this.ports.prepareStems(deck) ? null : "Stems can't be prepared for that deck (see the STEMS panel)";
  }

  // ───────────── ownership (UI) ─────────────

  /** Who is acting on a fixture, highest priority first (plain language). */
  ownership(fixtureId: string): string[] {
    const out: string[] = [];
    if (this.lx.isBlackout()) out.push("Blackout");
    for (const o of this.lx.overridesOf(fixtureId)) out.push(`Manual override: ${o.kind}${o.owner ? " (held)" : ""}`);
    if (this.mappingsRunning()) {
      const w = this.winnersFor("live").get(fixtureId);
      if (w) for (const m of w.values()) out.push(`Reactive: ${m.name}`);
    }
    if (this.lx.directorEffects().some((e) => e.targets.includes(fixtureId))) out.push("Director effect");
    if (this.lx.isAutomated(fixtureId)) out.push("Director look");
    const owned = this.lx.ownedBy(fixtureId);
    if (owned) out.push(owned);
    return out;
  }

  /** Short status line for chips and the Launchpad panel. */
  summary(): string {
    const c = this.config;
    const f = this.analysis.frame;
    return [
      `Director ${c.director.mode}${this.held ? " (HOLD)" : ""}`,
      `style ${this.style().name}`,
      `reactive ${c.reactiveOn ? "on" : "off"} (${this.allMappings().filter((m) => m.enabled).length} mapping(s))`,
      `source ${AUDIO_SOURCE_LABELS[c.source]}`,
      f ? `${f.energy.level} energy` : "no analysis",
      f?.structure.current ? `${SECTION_NAMES[f.structure.current.label]} (${f.structure.current.source})` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  // ───────────── catalogue actions (MIDI Learn, keyboard, DDJ-SB custom mappings) ─────────────

  registerBusActions(bus: { handle(action: string, fn: (v: number) => void): void }): void {
    // A press that can't run reports why (once), like the Launchpad pads.
    const press = (fn: () => unknown) => (v: number) => {
      if (v <= 0) return;
      const why = fn();
      if (typeof why === "string") this.say(why);
    };
    bus.handle("lighting.reactive.toggle", press(() => this.setReactive(!this.config.reactiveOn)));
    bus.handle("lighting.reactive.enable", press(() => this.setReactive(true)));
    bus.handle("lighting.reactive.disable", press(() => this.setReactive(false)));
    bus.handle("lighting.reactive.mapping.next", press(() => this.stepFocus(1)));
    bus.handle("lighting.reactive.mapping.prev", press(() => this.stepFocus(-1)));
    bus.handle("lighting.reactive.mapping.toggle", press(() => {
      const m = this.focused();
      if (!m) return "No mapping focused";
      this.setMappingEnabled(m.id, !m.enabled);
      return null;
    }));
    bus.handle("lighting.reactive.add", press(() => this.addFromDraft()));
    for (const s of ["master", "deck0", "deck1", "deck2", "deck3", "masterDeck", "dominant", "combined", "studio", "looper", "mic"] as AudioSourceId[]) bus.handle(`lighting.reactive.source.${s}`, press(() => this.setSource(s)));
    for (const b of Object.keys(BAND_LABELS) as BandId[]) bus.handle(`lighting.reactive.band.${b}`, press(() => (this.draft = { ...this.draft, band: b })));
    for (const s of STEM_IDS) bus.handle(`lighting.reactive.stem.${s}`, press(() => this.stemPad(s, ALL_GROUP)));
    for (const k of ["sensitivity", "depth", "attackMs", "releaseMs", "smoothing", "threshold", "master"] as RxFaderKey[]) {
      const steps = RX_FADERS[k] as readonly number[];
      bus.handle(`lighting.reactive.set.${k}`, (v) => this.setFader(k, steps[0] + (steps[steps.length - 1] - steps[0]) * clamp01(v)));
    }
    for (let n = 1; n <= 16; n++)
      bus.handle(`lighting.reactive.preset${n}`, press(() => {
        const p = this.presets()[n - 1];
        return p ? this.applyPreset(p.id) : `No mapping preset in slot ${n}`;
      }));
    for (const m of DIRECTOR_MODES) bus.handle(`lighting.director.mode.${m}`, press(() => this.setMode(m)));
    for (let n = 1; n <= 16; n++)
      bus.handle(`lighting.director.style${n}`, press(() => {
        const s = this.styleBySlot(n);
        return s ? this.setStyle(s.id) : `No lighting style in slot ${n}`;
      }));
    bus.handle("lighting.director.accept", press(() => this.acceptSuggestion()));
    bus.handle("lighting.director.reject", press(() => this.rejectSuggestion()));
    bus.handle("lighting.director.next", press(() => this.nextSuggestion()));
    bus.handle("lighting.director.hold", press(() => this.setHold(!this.held)));
    bus.handle("lighting.director.release", press(() => this.releaseAutomation()));
    bus.handle("lighting.director.energy", (v) => this.updateDirector({ energyBias: clamp01(v) * 2 - 1 }));
    for (const l of SECTION_LABELS) if (l !== "unknown") {
      bus.handle(`lighting.structure.section.${l}`, press(() => {
        this.selectedSection = l;
        this.changed();
      }));
      bus.handle(`lighting.structure.apply.${l}`, press(() => this.applySectionLook(l)));
    }
    bus.handle("lighting.structure.confirm", press(() => this.confirmSection()));
    bus.handle("lighting.override.release", press(() => this.lx.releaseOverrides(this.lx.targets().map((f) => f.id))));
    bus.handle("lighting.override.release.all", press(() => this.lx.releaseOverrides(null)));
    bus.handle("lighting.override.hold", press(() => this.lx.holdOverride(["colour", "dimmer", "param", "effect", "position"])));
    bus.handle("lighting.reactive.stems.prepare", press(() => this.prepareStems()));
  }

  /** For "Who owns this?" logging (rarely). */
  describeDirector(): string {
    const s = this.style();
    return `${this.dir().mode} · ${s.name}${this.lastLook ? ` · ${this.lastLook.label}` : ""}`;
  }

  static readonly OWNER = DIRECTOR_OWNER;

  private messages: string[] = [];

  /** Report a problem (controller presses that can't run). Returns the message; null passes through. */
  say(msg: string | null | undefined): string | null {
    if (!msg) return null;
    this.messages = [msg, ...this.messages].slice(0, 5);
    this.log?.warn("lighting", msg);
    this.version++;
    this.emit("change", undefined);
    return msg;
  }

  recentMessages(): readonly string[] {
    return this.messages;
  }
}
