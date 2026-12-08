/**
 * Lighting Show Studio runtime (Phase L4). One object owns:
 *  - the studio data (shows, patterns, chains) stored in the existing lighting configuration
 *    (`performance.shows`), with undo / redo by structural sharing (edits never mutate, so history is cheap);
 *  - the show transport (standalone · track · live) — it READS deck timing and never starts, stops or seeks a deck;
 *  - live patterns / chains launched from the Launchpad or the UI (quantised through the shared scheduler);
 *  - the ShowLayer hook into LightingPerformance: a pure per-tick evaluation of the show position, composed under
 *    everything the performer launches, through the existing render → safety → output path. Nothing here writes
 *    DMX, arms outputs or touches blackout / safety settings.
 */
import { Emitter } from "../../core/events";
import type { EventLog } from "../../core/log";
import { quantizeBeats, type ActionScheduler, type Quantize } from "../../core/engine/scheduler";
import type { DeckTiming } from "../../core/engine/timing";
import { hexToRgb, type EffectType } from "../performance/effects";
import { ALL_GROUP, type LightingPerformance, type LxRecordContext, type LxRecordEvent, type OverrideKind, type ShowEffectSample, type ShowLayer } from "../performance/LightingPerformance";
import type { FixtureInfo } from "../performance/registry";
import { rgbToHex, type FixtureLook } from "../performance/types";
import type { ParamId } from "../performance/parameters";
import type { IntelligentLighting, IntelRecordEvent, ShowOverlay } from "../intelligence/IntelligentLighting";
import type { SectionLabel } from "../intelligence/types";
import { BUILT_IN_STYLES } from "../intelligence/styles";
import { ShowEvaluator, type FixtureShowLook, type LiveClip, type ShowEnv, type ShowFrame } from "./evaluator";
import { duplicateClip, duplicatePattern, duplicateShow, newAutoLane, newClip, newPattern, newShow, newShowId, newStep, newTrack, resizePattern, sanitiseShow, sanitiseStudio, splitClip, target as mkTarget } from "./model";
import { keyIndex, sampleLane, setKeyframe as setKf, simplifyKeyframes } from "./automation";
import { clearRegion, recordingToTracks, type ConvertOptions } from "./recording";
import { analyseImport, applyImport, buildExport, capabilityLabel, compatibility, missingResources, remapShow, trackCapabilities, type CapabilityEnv, type Compatibility, type ImportAnalysis, type ImportDecisions, type ResourceEnv, type ResourceRef } from "./library";
import { SHOW_TEMPLATES, showTemplate } from "./templates";
import { chainPosition, patternBeats, patternTemplate } from "./patterns";
import { AUTO_PARAMS, BEATS_PER_BAR, LIMITS, SHOW_ACTION_SLOTS, STEP_BEATS, autoParamMeta, defaultShowStudioConfig, type AutoParam, type AutomationLane, type Interp, type Keyframe, type LauncherSlot, type LightingClip, type LightingPattern, type LightingPerformanceRecording, type LightingShow, type LightingStep, type LightingTrack, type PatternChain, type PatternLane, type RecordMode, type RecordQuantise, type RecordedAction, type ShowCategory, type ShowMarker, type ShowStudioConfig, type ShowTarget } from "./types";
import { advanceBeat } from "../integration/latency";

export interface ClipRef {
  trackId: string;
  clipId: string;
}

export const SHOW_OWNER_PREFIX = "show:";

export interface ShowPorts {
  /** Beat timing of one deck (track-following shows). */
  deckTiming?(deck: number): DeckTiming | null;
  /** Slip-mode (underlying) beat of a deck, when slip is engaged; null otherwise. */
  slipBeat?(deck: number): number | null;
  /** Track identity on a deck. */
  deckTrack?(deck: number): { ref: string | null; title: string | null } | null;
  /** The deck currently audible as master, or null. */
  masterDeck?(): number | null;
  deckCount?(): number;
  /** Musical sections of the track on a deck, in BEATS of its grid (user-confirmed, analysed or estimated). */
  sections?(deck: number): { label: SectionLabel; start: number; end: number; provenance: "confirmed" | "analysed" | "estimated" }[];
  /** Length of the track on a deck in beats of its grid (null: no track / grid). */
  deckBeats?(deck: number): number | null;
}

interface Opts {
  lx: LightingPerformance;
  host: { getConfig(): { performance: { shows?: ShowStudioConfig } }; patchPerformance(p: { shows: ShowStudioConfig }): void; on(e: "config", fn: () => void): () => void };
  scheduler?: ActionScheduler | null;
  /** Music-reactive lighting / the Director: reactive and Director clips change it through a runtime overlay. */
  intel?: IntelligentLighting | null;
  log?: EventLog | null;
  now?: () => number;
  ports?: ShowPorts;
}

export type ShowClock = "standalone" | "track" | "live";

/**
 * Phase L5B: the DJ-lighting integration contributes to the show frame through this hook (one output path: its
 * looks go through the same applyLook — manual overrides win, documented options only — and its Director /
 * reactive changes through the same runtime overlay). Its fixture looks carry track tags starting with "dj:".
 */
export interface ShowIntegration {
  /**
   * Add the integration's contribution: to `frame` (live, composed with the shows) or — while rehearsing — ONLY to
   * `preview` (a separate, cleared frame heard in the lighting preview; never mixed into a live look).
   * True = it contributes something now.
   */
  contribute(frame: ShowFrame, now: number, preview: ShowFrame): boolean;
  /** Where integration-only looks in `frame` are heard. */
  target(): "live" | "preview";
  /** The contribution went to the preview-only frame (the live output is not driven by it). */
  rehearsing(): boolean;
}

export interface TransportState {
  showId: string | null;
  playing: boolean;
  /** Beats into the show. */
  position: number;
  /** Where the show is heard: the live output, or the isolated preview (rehearsal). */
  target: "live" | "preview";
  clock: ShowClock;
  /** Deck followed by a track show (null = standalone / live). */
  deck: number | null;
  /** Why the show isn't advancing, if it should be. */
  waiting: string | null;
  bpm: number;
}

interface LivePattern {
  /** Pattern or chain id. */
  id: string;
  chain: boolean;
  /** Live-clock beat it started at. */
  start: number;
  startedAt: number;
  intensity: number;
  /** Chain: entry index to hold on manual advance (null = follow the chain). */
  manualEntry: number | null;
  /** Held from a controller (released with the pad / a disconnect); null = latched. */
  owner: string | null;
}

/** Launch options for clips, sections and stops (Phase L4C). */
export interface LaunchOpts {
  source?: string;
  owner?: string | null;
  quantize?: Quantize;
  /** Launch even if that slot already plays (row launches restart it). */
  retrigger?: boolean;
}

interface LaunchedSlot {
  row: number;
  clipId: string;
  /** Live-clock beat it started at. */
  start: number;
  startedAt: number;
}

/** Launcher slot launch timing → scheduler quantise. */
export const SLOT_QUANTIZE: Record<LauncherSlot["quantize"], Quantize> = { immediate: "immediate", beat: "1", bar: "1bar", "2bar": "2bar", "4bar": "4bar" };

/** Which time a recorded action is placed at: when it executed (default), was asked for, or its quantise boundary. */
export type RecordTiming = "executed" | "requested" | "scheduled";

export interface RecorderState {
  armed: boolean;
  recording: boolean;
  mode: RecordMode;
  /** "show": the playing show's position · "free": beats since recording began (master tempo). */
  clock: "show" | "free";
  showId: string | null;
  from: number;
  position: number;
  count: number;
  /** Also capture the resolved brightness / colour of the fixtures (4 Hz, simplified). */
  resolved: boolean;
  /** Automation recording: the parameter recorded on armed tracks. */
  param: AutoParam | null;
  /** Replace: the explicit region (default: the show's loop region). */
  region: { start: number; end: number } | null;
  /** Stopped, not yet saved or discarded. */
  take: LightingPerformanceRecording | null;
  takeShowId: string | null;
  timing: RecordTiming;
  /** Rehearsal: record what's done in the lighting preview too (takes are named as rehearsals). */
  rehearsal: boolean;
}

export interface SequencerFocus {
  patternId: string | null;
  lane: number;
  page: number;
  /** What pads edit: on/off, intensity, probability, gate length. */
  edit: "toggle" | "intensity" | "probability" | "duration";
}

const OVERRIDE_OF: Record<"dimmer" | "colour" | "param" | "position" | "effect", OverrideKind> = { dimmer: "dimmer", colour: "colour", param: "param", position: "position", effect: "effect" };
const COLOUR_PARAMS = new Set<ParamId>(["white", "amber", "uv", "colorTemp", "colorWheel"]);
const POSITION_PARAMS = new Set<ParamId>(["pan", "tilt", "movementSpeed"]);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Automation profile colour rows (top → bottom). */
export const AUTO_COLOURS = ["#ff0000", "#ff8000", "#ffd000", "#00ff00", "#00e0ff", "#0040ff", "#a000ff", "#ffffff"] as const;

export class ShowStudio extends Emitter<{ change: void }> implements ShowLayer {
  private readonly lx: LightingPerformance;
  private readonly host: Opts["host"];
  private readonly scheduler: ActionScheduler | null;
  readonly intel: IntelligentLighting | null;
  private readonly log: EventLog | null;
  private readonly now: () => number;
  readonly ports: ShowPorts;
  private cfgCache: { raw: unknown; cfg: ShowStudioConfig } | null = null;
  private undoStack: { cfg: ShowStudioConfig; label: string }[] = [];
  private redoStack: { cfg: ShowStudioConfig; label: string }[] = [];
  private version = 0;
  private messages: string[] = [];
  // transport + evaluation
  readonly transport: TransportState = { showId: null, playing: false, position: 0, target: "live", clock: "standalone", deck: null, waiting: null, bpm: 120 };
  private readonly evaluator: ShowEvaluator;
  private frame: ShowFrame = { looks: new Map(), side: [], active: new Map() };
  private frameLive = false;
  /** Something changed that the next render must show (edits, stop → release). */
  private dirty = false;
  private renderNow = false;
  /** Paused or cued (seeked while stopped): the show holds its look at the position. */
  private holding = false;
  private liveBeat = 0;
  private lastMasterBeat: number | null = null;
  private bpm = 120;
  private live = new Map<string, LivePattern>();
  private liveShowCache: { key: string; show: LightingShow } | null = null;
  private targetCache: { fixtures: unknown; groups: unknown; map: Map<string, readonly string[]> } = { fixtures: null, groups: null, map: new Map() };
  readonly seq: SequencerFocus = { patternId: null, lane: 0, page: 0, edit: "toggle" };
  /** Pattern Performance: launching adds a layer instead of replacing (held modifier). */
  layerMode = false;
  /** Pattern Performance: quantise for pattern launches. */
  patternQuantize: Quantize = "1bar";

  constructor(o: Opts) {
    super();
    this.lx = o.lx;
    this.host = o.host;
    this.scheduler = o.scheduler ?? null;
    this.intel = o.intel ?? null;
    this.log = o.log ?? null;
    this.now = o.now ?? (() => performance.now());
    this.ports = o.ports ?? {};
    const env: ShowEnv = {
      resolve: (t) => this.resolveTarget(t),
      scene: (id) => this.lx.scenes().find((s) => s.id === id),
      effectPreset: (id) => this.lx.effectPresets().find((p) => p.id === id),
      positionPreset: (id) => this.lx.positionPresets().find((p) => p.id === id),
      pattern: (id) => this.pattern(id) ?? undefined,
      flashingDisabled: () => this.lx.flashingDisabled(),
    };
    this.evaluator = new ShowEvaluator(env);
    o.host.on("config", () => this.changed());
    this.lx.setShowLayer(this);
    // Phase L4C: the recorder hears semantic actions (and keeps the bounded recent-performance history).
    this.lx.setRecordTap((e, ctx) => this.onLx(e, ctx));
    this.intel?.setRecordTap((e) => this.onIntel(e));
  }

  // ───────────── data ─────────────

  get config(): ShowStudioConfig {
    const raw = this.host.getConfig().performance.shows;
    let c = this.cfgCache;
    if (!c || c.raw !== raw) c = this.cfgCache = { raw, cfg: raw ?? defaultShowStudioConfig() };
    return c.cfg;
  }

  getVersion(): number {
    return this.version;
  }

  getMessages(): readonly string[] {
    return this.messages;
  }

  say(msg: string): string {
    this.messages = [msg, ...this.messages].slice(0, 5);
    this.log?.warn("lighting", msg);
    this.changed();
    return msg;
  }

  private changed(): void {
    this.version++;
    this.emit("change", undefined);
  }

  /**
   * Replace the studio data (edits build new objects — history keeps references, not copies). `label` names the
   * step for the undo list; pass null for changes that shouldn't be undoable (e.g. remembered preferences).
   */
  private commit(next: ShowStudioConfig, label: string | null): void {
    const prev = this.config;
    if (next === prev) return;
    if (label !== null) {
      this.undoStack.push({ cfg: prev, label });
      if (this.undoStack.length > LIMITS.history) this.undoStack.shift();
      this.redoStack = [];
    }
    this.host.patchPerformance({ shows: next });
    this.dirty = true;
    this.changed();
  }

  canUndo(): string | null {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }

  canRedo(): string | null {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }

  undo(): string | null {
    const step = this.undoStack.pop();
    if (!step) return this.say("Nothing to undo");
    this.redoStack.push({ cfg: this.config, label: step.label });
    this.host.patchPerformance({ shows: step.cfg });
    this.dirty = true;
    this.changed();
    return null;
  }

  redo(): string | null {
    const step = this.redoStack.pop();
    if (!step) return this.say("Nothing to redo");
    this.undoStack.push({ cfg: this.config, label: step.label });
    this.host.patchPerformance({ shows: step.cfg });
    this.dirty = true;
    this.changed();
    return null;
  }

  /** Studio-wide settings (not undoable). */
  setStudio(patch: Partial<Pick<ShowStudioConfig, "autoTrackShows" | "recordQuantise" | "retroCapture">>): void {
    this.commit(sanitiseStudio({ ...this.config, ...patch }), null);
  }

  // ───────────── shows ─────────────

  shows(): readonly LightingShow[] {
    return this.config.shows;
  }

  show(id: string | null): LightingShow | null {
    if (!id) return null;
    // A clip / pattern preview plays a temporary show (never saved, preview target only).
    if (this.transient?.id === id) return this.transient;
    return this.config.shows.find((s) => s.id === id) ?? null;
  }

  createShow(over: Partial<LightingShow> = {}, tracks = 4): LightingShow | null {
    if (this.config.shows.length >= LIMITS.shows) {
      this.say(`At most ${LIMITS.shows} shows — delete one first`);
      return null;
    }
    const s = newShow(over, tracks);
    this.commit({ ...this.config, shows: [...this.config.shows, s] }, `Create show "${s.name}"`);
    return s;
  }

  /** L5C: add several (generated) shows in ONE undo step; nothing plays. Null = ok. */
  addShows(list: readonly LightingShow[], label = "Add shows"): string | null {
    if (this.config.shows.length + list.length > LIMITS.shows) return this.say(`At most ${LIMITS.shows} shows — ${list.length} won't fit; delete some first`);
    const clean = list.map((s) => sanitiseShow(s)).filter((s): s is LightingShow => !!s);
    if (!clean.length) return null;
    this.commit({ ...this.config, shows: [...this.config.shows, ...clean] }, label);
    return null;
  }

  /** Apply an immutable edit to a show. */
  editShow(id: string, fn: (s: LightingShow) => LightingShow, label: string): string | null {
    const i = this.config.shows.findIndex((s) => s.id === id);
    if (i < 0) return this.say("That show no longer exists");
    const next = fn(this.config.shows[i]);
    if (next === this.config.shows[i]) return null;
    const shows = this.config.shows.slice();
    shows[i] = { ...next, updatedAt: Date.now() };
    this.commit({ ...this.config, shows }, label);
    return null;
  }

  renameShow(id: string, name: string): string | null {
    const n = name.trim().slice(0, 80);
    if (!n) return this.say("A show needs a name");
    return this.editShow(id, (s) => ({ ...s, name: n }), "Rename show");
  }

  duplicateShow(id: string): LightingShow | null {
    const s = this.show(id);
    if (!s) return (this.say("That show no longer exists"), null);
    if (this.config.shows.length >= LIMITS.shows) return (this.say(`At most ${LIMITS.shows} shows — delete one first`), null);
    const d = duplicateShow(s);
    this.commit({ ...this.config, shows: [...this.config.shows, d] }, `Duplicate show "${s.name}"`);
    return d;
  }

  deleteShow(id: string): string | null {
    const s = this.show(id);
    if (!s) return this.say("That show no longer exists");
    if (this.transport.showId === id) this.stop();
    const preferred = Object.fromEntries(Object.entries(this.config.preferred).filter(([, v]) => v !== id));
    this.commit({ ...this.config, shows: this.config.shows.filter((x) => x.id !== id), preferred }, `Delete show "${s.name}"`);
    return null;
  }

  addTrack(showId: string, over: Parameters<typeof newTrack>[1] = {}): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    if (s.tracks.length >= LIMITS.tracks) return this.say(`At most ${LIMITS.tracks} tracks per show`);
    return this.editShow(showId, (x) => ({ ...x, tracks: [...x.tracks, newTrack(x.tracks.length, over)] }), "Add track");
  }

  // ───────────── patterns ─────────────

  patterns(): readonly LightingPattern[] {
    return this.config.patterns;
  }

  pattern(id: string | null): LightingPattern | null {
    return id ? (this.config.patterns.find((p) => p.id === id) ?? null) : null;
  }

  patternBySlot(slot: number): LightingPattern | null {
    return this.config.patterns.find((p) => p.slot === slot) ?? null;
  }

  /** First free Pattern Performance pad (1..32), or null. */
  private freeSlot(): number | null {
    const used = new Set(this.config.patterns.map((p) => p.slot));
    for (let i = 1; i <= 32; i++) if (!used.has(i)) return i;
    return null;
  }

  createPattern(templateId: string | null = null, over: Partial<LightingPattern> = {}): LightingPattern | null {
    if (this.config.patterns.length >= LIMITS.patterns) return (this.say(`At most ${LIMITS.patterns} patterns — delete one first`), null);
    const t = templateId ? patternTemplate(templateId) : undefined;
    if (templateId && !t) return (this.say("That pattern template doesn't exist"), null);
    const base = t ? t.build() : newPattern();
    const p: LightingPattern = { ...base, slot: this.freeSlot(), ...over };
    this.commit({ ...this.config, patterns: [...this.config.patterns, p] }, `Create pattern "${p.name}"`);
    if (!this.seq.patternId) this.focusPattern(p.id);
    return p;
  }

  editPattern(id: string, fn: (p: LightingPattern) => LightingPattern, label: string): string | null {
    const i = this.config.patterns.findIndex((p) => p.id === id);
    if (i < 0) return this.say("That pattern no longer exists");
    const next = fn(this.config.patterns[i]);
    if (next === this.config.patterns[i]) return null;
    const patterns = this.config.patterns.slice();
    patterns[i] = { ...next, updatedAt: Date.now() };
    this.commit({ ...this.config, patterns }, label);
    return null;
  }

  setPattern(id: string, patch: Partial<Pick<LightingPattern, "name" | "colour" | "resolution" | "direction" | "seed" | "tags" | "slot">>): string | null {
    if (patch.slot !== undefined && patch.slot !== null) {
      const other = this.patternBySlot(patch.slot);
      if (other && other.id !== id) return this.say(`Pad ${patch.slot} already holds "${other.name}"`);
    }
    return this.editPattern(id, (p) => ({ ...p, ...patch }), "Edit pattern");
  }

  resizePattern(id: string, length: number): string | null {
    if (!(length >= 1 && length <= 64)) return this.say("Patterns are 1 to 64 steps long");
    return this.editPattern(id, (p) => resizePattern(p, length), `Pattern length ${length}`);
  }

  duplicatePattern(id: string): LightingPattern | null {
    const p = this.pattern(id);
    if (!p) return (this.say("That pattern no longer exists"), null);
    if (this.config.patterns.length >= LIMITS.patterns) return (this.say(`At most ${LIMITS.patterns} patterns — delete one first`), null);
    const d = { ...duplicatePattern(p), slot: this.freeSlot() };
    this.commit({ ...this.config, patterns: [...this.config.patterns, d] }, `Duplicate pattern "${p.name}"`);
    return d;
  }

  deletePattern(id: string): string | null {
    const p = this.pattern(id);
    if (!p) return this.say("That pattern no longer exists");
    this.live.delete(id);
    const chains = this.config.chains.map((c) => (c.entries.some((e) => e.patternId === id) ? { ...c, entries: c.entries.filter((e) => e.patternId !== id) } : c));
    this.commit({ ...this.config, patterns: this.config.patterns.filter((x) => x.id !== id), chains }, `Delete pattern "${p.name}"`);
    if (this.seq.patternId === id) this.seq.patternId = this.config.patterns[0]?.id ?? null;
    return null;
  }

  private editLane(id: string, lane: number, fn: (l: PatternLane, p: LightingPattern) => PatternLane, label: string): string | null {
    const p = this.pattern(id);
    if (!p) return this.say("That pattern no longer exists");
    if (!p.lanes[lane]) return this.say(`Lane ${lane + 1} doesn't exist in "${p.name}"`);
    return this.editPattern(id, (q) => ({ ...q, lanes: q.lanes.map((l, i) => (i === lane ? fn(l, q) : l)) }), label);
  }

  /** Change one step (out-of-range steps are refused, never grown silently). */
  setStep(id: string, lane: number, step: number, patch: Partial<LightingStep>): string | null {
    const p = this.pattern(id);
    if (p && !(step >= 0 && step < p.length)) return this.say(`Step ${step + 1} is past the pattern's ${p.length} steps`);
    return this.editLane(id, lane, (l) => ({ ...l, steps: l.steps.map((s, i) => (i === step ? sanitisedStep({ ...s, ...patch }) : s)) }), `Step ${step + 1}`);
  }

  toggleStep(id: string, lane: number, step: number): string | null {
    const s = this.pattern(id)?.lanes[lane]?.steps[step];
    return this.setStep(id, lane, step, { on: !(s?.on ?? false) });
  }

  setLane(id: string, lane: number, patch: Partial<Pick<PatternLane, "name" | "colour" | "lightColour" | "target" | "mute" | "rest">>): string | null {
    return this.editLane(id, lane, (l) => ({ ...l, ...patch, ...(patch.target ? { target: mkTarget(patch.target.groups, patch.target.fixtures) } : {}) }), "Edit lane");
  }

  clearLane(id: string, lane: number): string | null {
    return this.editLane(id, lane, (l) => ({ ...l, steps: l.steps.map(() => newStep()) }), `Clear lane ${lane + 1}`);
  }

  /** Rotate a lane's steps by `by` (positive = later). */
  shiftLane(id: string, lane: number, by: number): string | null {
    return this.editLane(id, lane, (l) => {
      const n = l.steps.length;
      const k = ((Math.round(by) % n) + n) % n;
      return k ? { ...l, steps: l.steps.map((_, i) => l.steps[(i - k + n) % n]) } : l;
    }, "Shift lane");
  }

  /** Copy one page (8 steps) onto another in every lane. */
  copyPage(id: string, from: number, to: number): string | null {
    const p = this.pattern(id);
    if (!p) return this.say("That pattern no longer exists");
    if (from * 8 >= p.length || to * 8 >= p.length) return this.say("That page is past the pattern's end");
    return this.editPattern(id, (q) => ({ ...q, lanes: q.lanes.map((l) => ({ ...l, steps: l.steps.map((s, i) => (i >= to * 8 && i < to * 8 + 8 && l.steps[from * 8 + (i - to * 8)] ? { ...l.steps[from * 8 + (i - to * 8)] } : s)) })) }), `Copy page ${from + 1} → ${to + 1}`);
  }

  // ───────────── sequencer focus (Launchpad / UI working state) ─────────────

  focusPattern(id: string | null): void {
    this.seq.patternId = id;
    this.seq.page = 0;
    this.seq.lane = 0;
    this.changed();
  }

  focused(): LightingPattern | null {
    const p = this.pattern(this.seq.patternId);
    if (p) return p;
    return this.config.patterns[0] ?? null;
  }

  pageCount(): number {
    const p = this.focused();
    return p ? Math.max(1, Math.ceil(p.length / 8)) : 1;
  }

  stepPage(d: 1 | -1): boolean {
    const next = this.seq.page + d;
    if (next < 0 || next >= this.pageCount()) return false;
    this.seq.page = next;
    this.changed();
    return true;
  }

  setEditMode(m: SequencerFocus["edit"]): void {
    this.seq.edit = m;
    this.changed();
  }

  /** The step playing right now for the focused pattern (live or in the show), or -1. */
  playingStep(patternId: string): number {
    const lp = this.live.get(patternId);
    if (!lp) return -1;
    const p = this.pattern(patternId);
    if (!p) return -1;
    const beat = this.liveBeat - lp.start;
    if (beat < 0) return -1;
    const sb = patternBeats(p) / p.length;
    const k = Math.floor(beat / sb + 1e-9);
    const n = p.length;
    if (p.direction === "reverse") return n - 1 - (k % n);
    if (p.direction === "pingpong") {
      const period = Math.max(1, 2 * n - 2);
      const q = k % period;
      return n === 1 ? 0 : q < n ? q : period - q;
    }
    return p.direction === "random" ? -1 : k % n;
  }

  // ───────────── chains ─────────────

  chains(): readonly PatternChain[] {
    return this.config.chains;
  }

  saveChain(c: PatternChain): string | null {
    const known = new Set(this.config.patterns.map((p) => p.id));
    if (!c.entries.length) return this.say("A chain needs at least one pattern");
    if (c.entries.some((e) => !known.has(e.patternId))) return this.say("A chain can only use existing patterns");
    if (c.entries.length > LIMITS.chainEntries) return this.say(`At most ${LIMITS.chainEntries} entries per chain`);
    const i = this.config.chains.findIndex((x) => x.id === c.id);
    if (i < 0 && this.config.chains.length >= LIMITS.chains) return this.say(`At most ${LIMITS.chains} chains`);
    const chains = this.config.chains.slice();
    if (i < 0) chains.push(c);
    else chains[i] = c;
    this.commit({ ...this.config, chains }, `Save chain "${c.name}"`);
    return null;
  }

  deleteChain(id: string): string | null {
    if (!this.config.chains.some((c) => c.id === id)) return this.say("That chain no longer exists");
    this.live.delete(id);
    this.commit({ ...this.config, chains: this.config.chains.filter((c) => c.id !== id) }, "Delete chain");
    return null;
  }

  // ───────────── live patterns (Pattern Performance) ─────────────

  livePatterns(): { id: string; chain: boolean; intensity: number }[] {
    return [...this.live.values()].map((l) => ({ id: l.id, chain: l.chain, intensity: l.intensity }));
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  queuedLaunch(id: string): boolean {
    return !!this.scheduler?.queued(`lighting:pattern:${id}`);
  }

  /**
   * Launch (or stop, if running) a pattern or chain live, quantised through the shared scheduler on the master
   * deck. Replaces the running patterns unless layering. Pressing again while queued cancels.
   */
  launchPattern(id: string, o: { quantize?: Quantize; layer?: boolean; intensity?: number; source?: string; owner?: string | null; hold?: boolean } = {}): string | null {
    const isChain = this.config.chains.some((c) => c.id === id);
    const p = isChain ? null : this.pattern(id);
    if (!isChain && !p) return this.say("That pattern no longer exists");
    if (this.live.has(id)) {
      this.live.delete(id);
      this.dirty = true;
      this.changed();
      return null;
    }
    const key = `lighting:pattern:${id}`;
    const q = o.quantize ?? this.patternQuantize;
    const run = () => {
      if (isChain ? !this.config.chains.some((c) => c.id === id) : !this.pattern(id)) return this.say("That pattern was deleted before it launched");
      if (!(o.layer ?? this.layerMode)) this.live.clear();
      if (this.live.size >= 8) return this.say("At most 8 live patterns at once");
      this.live.set(id, { id, chain: isChain, start: this.liveBeat, startedAt: this.now(), intensity: clamp01(o.intensity ?? this.liveIntensity), manualEntry: null, owner: o.hold ? (o.owner ?? null) : null });
      this.dirty = true;
      this.changed();
      return null;
    };
    if (q === "immediate" || !this.scheduler) return run();
    const queued = this.scheduler.queued(key);
    if (queued) {
      this.scheduler.cancel(queued.id, "Cancelled (pressed again)");
      return null;
    }
    const a = this.scheduler.request({
      type: "lighting",
      key,
      label: `Pattern ${p?.name ?? "chain"}`,
      source: o.source ?? "ui",
      owner: o.owner ?? null,
      decks: [],
      quantize: q,
      clock: "master",
      conflictGroup: null,
      fallbackImmediate: true,
      validate: () => (isChain ? (this.config.chains.some((c) => c.id === id) ? null : "Chain deleted") : this.pattern(id) ? null : "Pattern deleted"),
      run: () => run(),
    });
    if (a.status === "rejected") return this.say(`Pattern: ${a.reason}`);
    this.changed();
    return null;
  }

  stopPatterns(): void {
    if (!this.live.size) return;
    this.live.clear();
    this.dirty = true;
    this.changed();
  }

  /** Chains on "manual": move to the next entry now. */
  advanceChain(id: string): string | null {
    const lp = this.live.get(id);
    const c = this.config.chains.find((x) => x.id === id);
    if (!lp || !c) return this.say("That chain isn't running");
    const pos = this.chainAt(c, lp);
    const next = (pos.entry + 1) % Math.max(1, c.entries.length);
    lp.manualEntry = next;
    lp.start = this.liveBeat;
    this.dirty = true;
    this.changed();
    return null;
  }

  private chainAt(c: PatternChain, lp: LivePattern) {
    const byId = new Map(this.config.patterns.map((p) => [p.id, p] as const));
    if (lp.manualEntry !== null) {
      const e = c.entries[lp.manualEntry];
      const p = e ? byId.get(e.patternId) : undefined;
      if (!e || !p) return { entry: -1, local: 0, repeat: 0, done: true };
      const sub: PatternChain = { ...c, entries: c.entries.slice(lp.manualEntry) };
      const r = chainPosition(sub, byId, this.liveBeat - lp.start);
      return { ...r, entry: r.entry < 0 ? -1 : r.entry + lp.manualEntry };
    }
    return chainPosition(c, byId, this.liveBeat - lp.start);
  }

  // ───────────── transport ─────────────

  /** Load a show into the transport (stopped at its start). Nothing is armed and no deck is touched. */
  load(showId: string, o: { target?: "live" | "preview"; deck?: number | null } = {}): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    this.holding = false;
    Object.assign(this.transport, { showId, playing: false, position: s.loop.enabled ? s.loop.start : 0, target: o.target ?? "live", clock: s.mode === "track" ? "track" : s.mode === "live" ? "live" : "standalone", deck: o.deck ?? null, waiting: null });
    this.dirty = true;
    this.changed();
    return null;
  }

  play(showId?: string): string | null {
    if (showId && showId !== this.transport.showId) {
      const why = this.load(showId, { target: this.transport.target });
      if (why) return why;
    }
    if (!this.show(this.transport.showId)) return this.say("Load a show first");
    this.transport.playing = true;
    this.holding = false;
    this.liveOrigin = this.liveBeat - this.transport.position;
    this.dirty = true;
    this.changed();
    return null;
  }

  /** Pause: the show holds its look where it is. */
  pause(): void {
    if (!this.transport.playing) return;
    this.transport.playing = false;
    this.holding = true;
    this.changed();
  }

  /** Stop: the show's contribution is released (the underlying looks return). */
  stop(): void {
    const s = this.show(this.transport.showId);
    this.transport.playing = false;
    this.holding = false;
    this.transport.position = s?.loop.enabled ? s.loop.start : 0;
    this.dirty = true;
    this.changed();
  }

  /** Jump to a show position: the look there is reconstructed directly (no replay, nothing in between is sent). */
  seek(beat: number): void {
    const s = this.show(this.transport.showId);
    if (!s) return;
    // Track shows follow their deck: their position is the deck's, never set from here (the deck is never seeked).
    if (this.transport.clock === "track" && this.transport.playing) return;
    this.transport.position = Math.max(0, Math.min(s.duration, beat));
    this.liveOrigin = this.liveBeat - this.transport.position;
    if (!this.transport.playing) this.holding = true;
    this.dirty = true;
    this.changed();
  }

  setTarget(target: "live" | "preview"): void {
    this.transport.target = target;
    this.dirty = true;
    this.changed();
  }

  // ───────────── ShowLayer ─────────────

  active(): boolean {
    return ((this.transport.playing || this.holding) && this.transport.target === "live" && !!this.show(this.transport.showId)) || this.live.size > 0 || (this.launched.size > 0 && this.launcherTarget === "live") || (this.integrationLive && this.integration?.target() === "live");
  }

  // ───────────── Phase L5B: DJ-lighting integration seam ─────────────

  private integration: ShowIntegration | null = null;
  private integrationLive = false;
  private deckFrame: ShowFrame = { looks: new Map(), side: [], active: new Map() };
  /** Integration rehearsal looks (Transition Lab preview / rehearsal mode): lighting preview only. */
  private integrationPreview: ShowFrame = { looks: new Map(), side: [], active: new Map() };

  setIntegration(i: ShowIntegration | null): void {
    this.integration = i;
    this.dirty = true;
  }

  /** Is the integration contributing to the frame right now? */
  integrationActive(): boolean {
    return this.integrationLive;
  }

  /**
   * What a track show contributes at a deck's CURRENT position (deck authoritative, exactly as a track-clock show
   * follows it) — evaluated into `into` (a caller-owned frame). Null when the show can't follow that deck (other
   * track, no grid). Used to blend the outgoing and incoming decks' shows during a transition.
   */
  evaluateDeckShow(showId: string, deck: number, into: ShowFrame = this.deckFrame): ShowFrame | null {
    const s = this.show(showId);
    if (!s) return null;
    const track = this.ports.deckTrack?.(deck) ?? null;
    if (s.trackRef && track?.ref !== s.trackRef) return null;
    const tm = this.ports.deckTiming?.(deck) ?? null;
    if (!tm) return null;
    const slip = s.follow === "slip" ? (this.ports.slipBeat?.(deck) ?? null) : null;
    const pos = Math.max(0, Math.min(s.duration, slip ?? advanceBeat(tm.beat, tm.bpm, this.lookaheadMs, tm.playing)));
    return this.evaluator.evaluate(s, pos, s.tempo.source === "fixed" ? s.tempo.bpm : tm.bpm, undefined, into);
  }

  /** L5E: output latency compensation (ms) — deck-followed show positions are evaluated this far ahead while playing. */
  private lookaheadMs = 0;
  setLookahead(ms: number): void {
    this.lookaheadMs = Math.max(0, Math.min(250, Number.isFinite(ms) ? ms : 0));
  }
  lookahead(): number {
    return this.lookaheadMs;
  }

  /** Load (or keep) a deck's track show so it follows that deck — used by Auto DJ lighting in Track Shows mode. */
  followDeckShow(showId: string, deck: number): void {
    const cur = this.transport;
    if (cur.showId === showId && cur.playing && cur.deck === deck) return;
    if (this.show(cur.showId) && cur.playing && this.show(cur.showId)!.mode !== "track") return; // a performer's non-track show is never replaced
    this.load(showId, { target: "live", deck });
    this.play();
  }

  /** Playing / holding / live patterns, or one last render after they stopped (releases the show's look). */
  wantsRender(): boolean {
    return this.renderNow;
  }

  tick(now: number, dtS: number): void {
    this.advanceLive(dtS);
    this.advanceLauncher();
    this.autoSelect();
    this.advanceTransport(dtS);
    this.advanceRecorder(now);
    this.evaluateNow(now);
    this.applySide();
  }

  private advanceLive(dtS: number): void {
    const t = this.scheduler?.masterTiming() ?? null;
    if (t && t.bpm > 0) this.bpm = t.bpm;
    let d = dtS * (this.bpm / 60);
    if (t && t.playing) {
      if (this.lastMasterBeat !== null) {
        const real = t.beat - this.lastMasterBeat;
        // A seek / beat jump on the deck doesn't jump live patterns: they keep their phase.
        if (real >= 0 && real <= d * 3 + 0.25) d = real;
      }
      this.lastMasterBeat = t.beat;
    } else this.lastMasterBeat = t ? t.beat : null;
    this.liveBeat += d;
  }

  private advanceTransport(dtS: number): void {
    const tr = this.transport;
    const s = this.show(tr.showId);
    if (!s) {
      tr.playing = false;
      return;
    }
    tr.bpm = s.tempo.source === "fixed" ? s.tempo.bpm : this.bpm;
    if (!tr.playing) return;
    if (tr.clock === "track") {
      this.followDeck(s);
      return;
    }
    tr.waiting = null;
    this.followOk = true;
    // Live shows run on the master deck's accumulated beats (a deck seek doesn't jump them); standalone on their own.
    const next = tr.clock === "live" ? this.liveBeat - this.liveOrigin : tr.position + dtS * (tr.bpm / 60);
    if (tr.clock === "live") tr.bpm = this.bpm;
    if (s.loop.enabled && next >= s.loop.end && tr.position < s.loop.end + 1e-6) {
      tr.position = s.loop.start + ((next - s.loop.start) % Math.max(0.25, s.loop.end - s.loop.start));
      this.liveOrigin = this.liveBeat - tr.position;
    } else if (next >= s.duration) {
      tr.position = s.duration;
      tr.playing = false;
      this.dirty = true;
      this.changed();
    } else tr.position = next;
  }

  /** Track shows: the deck is authoritative — position from its playhead (or slip position), never the reverse. */
  private followDeck(s: LightingShow): void {
    const tr = this.transport;
    const deck = tr.deck ?? this.ports.masterDeck?.() ?? null;
    // Not following (no deck / grid / the wrong track): the show contributes nothing — it never holds a stale look.
    this.followOk = false;
    if (deck === null) {
      tr.waiting = "No deck to follow";
      return;
    }
    const track = this.ports.deckTrack?.(deck) ?? null;
    if (s.trackRef && track?.ref !== s.trackRef) {
      tr.waiting = track ? "A different track is on the followed deck" : "No track on the followed deck";
      return;
    }
    const tm = this.ports.deckTiming?.(deck) ?? null;
    if (!tm) {
      tr.waiting = "The followed deck has no beat grid";
      return;
    }
    this.followOk = true;
    // Paused deck: the show holds the look at the deck's position (seeks, hot cues, loops, beat jumps and grid
    // corrections all arrive as a new deck position — reconstructed, never replayed).
    tr.waiting = tm.playing ? null : "Deck paused";
    tr.bpm = tm.bpm;
    const slip = s.follow === "slip" ? (this.ports.slipBeat?.(deck) ?? null) : null;
    tr.position = Math.max(0, Math.min(s.duration, slip ?? advanceBeat(tm.beat, tm.bpm, this.lookaheadMs, tm.playing)));
  }

  private liveShow(): LightingShow | null {
    if (!this.live.size) return null;
    const key = [...this.live.values()].map((l) => `${l.id}:${l.intensity}:${l.manualEntry}`).join("|") + `#${this.version}`;
    if (this.liveShowCache?.key === key) return this.liveShowCache.show;
    const tracks = [...this.live.values()].map((l, i) => newTrack(i, { id: `live:${l.id}`, name: "Live pattern", priority: 1000 + i, target: mkTarget([ALL_GROUP]) }));
    const show = newShow({ id: "live", name: "Live", tracks, duration: LIMITS.durationBeats }, 0);
    this.liveShowCache = { key, show };
    return show;
  }

  private evaluateNow(now = this.now()): void {
    const tr = this.transport;
    const s = this.show(tr.showId);
    const frame = this.frame;
    frame.looks.clear();
    frame.side.length = 0;
    frame.active.clear();
    let live = false;
    let arranged = false;
    if (s && (tr.playing || this.holding) && (tr.clock !== "track" || this.followOk || !tr.playing)) {
      // Launched clips of the playing show replace its arrangement on their tracks.
      this.evaluator.evaluate(s, tr.position, tr.bpm, this.launchedShow === s.id ? this.launcherClips(now) : undefined, frame);
      live = true;
      arranged = this.launchedShow === s.id;
    }
    if (this.launched.size && !arranged) {
      // Otherwise launched clips play on their own (live output, the live clock).
      const view = this.launcherView();
      if (view) {
        this.evaluator.evaluate(view, this.liveBeat, this.bpm, this.launcherClips(now, "live:clip:"), frame, true);
        live = true;
      }
    }
    const ls = this.liveShow();
    if (ls) {
      const clips = new Map<string, LiveClip>();
      for (const lp of this.live.values()) {
        const tid = `live:${lp.id}`;
        let patternId = lp.id;
        let local = this.liveBeat - lp.start;
        let intensity = lp.intensity;
        if (lp.chain) {
          const c = this.config.chains.find((x) => x.id === lp.id);
          const pos = c ? this.chainAt(c, lp) : null;
          if (!c || !pos || pos.entry < 0) continue;
          patternId = c.entries[pos.entry].patternId;
          local = pos.local;
          intensity *= c.entries[pos.entry].intensity;
        }
        const clip = newClip("pattern", 0, LIMITS.durationBeats, { id: tid, data: { kind: "pattern", patternId, intensity, speed: 1 } });
        clips.set(tid, { clip, local: Math.max(0, local), ageMs: now - lp.startedAt });
      }
      this.evaluator.evaluate(ls, this.liveBeat, this.bpm, clips, frame, true);
      live = true;
    }
    // Phase L5B: DJ-lighting integration (Auto DJ transitions, cross-deck blends, DJ-triggered accents) — composed
    // last, so it sits over shows and patterns; manual overrides still win in applyLook.
    this.integrationPreview.looks.clear();
    this.integrationPreview.side.length = 0;
    const dj = this.integration ? this.integration.contribute(frame, now, this.integrationPreview) : false;
    this.integrationLive = dj && !this.integration!.rehearsing();
    if (dj) live = true;
    // Render while anything plays, and once more after it stops (that render releases what the show held).
    this.renderNow = live || this.frameLive || this.dirty;
    this.frameLive = live;
    this.dirty = false;
  }

  /** Ownership badges: tracks driving a fixture now (empty = none). */
  ownersOf(fixtureId: string): readonly string[] {
    return this.frame.looks.get(fixtureId)?.tracks ?? [];
  }

  apply(f: FixtureInfo, look: FixtureLook | null, which: "live" | "preview", compose: (look: FixtureLook | null, fx: ShowEffectSample) => FixtureLook | null): FixtureLook | null {
    let out = look;
    const sl = this.frame.looks.get(f.id);
    if (sl) {
      // A show heard in the preview never reaches the live output (and the reverse); live patterns are live only;
      // launched clips follow the launcher's target (live, or rehearsed in the preview).
      const route = sl.tracks.every((t) => t.startsWith("dj:")) ? (this.integration?.target() ?? "live") : sl.tracks.every((t) => t.startsWith("live:clip:")) ? this.launcherTarget : sl.tracks.every((t) => t.startsWith("live:")) ? "live" : this.transport.target;
      if (which === route) out = this.applyLook(f, out, sl, which, compose);
    }
    // L5: integration rehearsal (Lab preview / rehearsal mode) — composed over the preview look only.
    if (which === "preview") {
      const pl = this.integrationPreview.looks.get(f.id);
      if (pl) out = this.applyLook(f, out, pl, "preview", compose);
    }
    return out;
  }

  private applyLook(f: FixtureInfo, base: FixtureLook | null, sl: FixtureShowLook, which: "live" | "preview", compose: (look: FixtureLook | null, fx: ShowEffectSample) => FixtureLook | null): FixtureLook | null {
    const held = (k: keyof typeof OVERRIDE_OF) => which === "live" && this.lx.hasOverride(f.id, OVERRIDE_OF[k]);
    let look: FixtureLook = base ? { ...base } : {};
    let touched = false;
    if (sl.dimmer && f.canDim && !held("dimmer")) {
      const from = look.dimmer ?? 0;
      look.dimmer = clamp01(from + (sl.dimmer.v - from) * sl.dimmer.w);
      touched = true;
    }
    // L5B transition envelope: scales whatever brightness the fixture has (shows, Director, manual base) — never up.
    if (sl.scale !== undefined && sl.scale < 1 && f.canDim && !held("dimmer") && look.dimmer !== undefined) {
      look.dimmer = clamp01(look.dimmer * Math.max(0, sl.scale));
      touched = true;
    }
    if (!held("colour")) {
      if (sl.colour) {
        if (f.canColour) {
          const to = hexToRgb(sl.colour.v);
          const from = look.colour ?? to;
          const k = sl.colour.w;
          look.colour = { r: from.r + (to.r - from.r) * k, g: from.g + (to.g - from.g) * k, b: from.b + (to.b - from.b) * k };
          touched = true;
        } else if (sl.colour.w >= 0.5) {
          const wl = this.lx.colourLook(look, f, sl.colour.v);
          if (wl) {
            look = wl;
            touched = true;
          }
        }
      }
      if (sl.rgb && f.canColour) {
        const c = { ...(look.colour ?? { r: 0, g: 0, b: 0 }) };
        for (const k of ["r", "g", "b"] as const) {
          const x = sl.rgb[k];
          if (x) c[k] = clamp01(c[k] + (x.v - c[k]) * x.w);
        }
        look.colour = c;
        touched = true;
      }
    }
    if (sl.params) {
      for (const [id, x] of Object.entries(sl.params) as [ParamId, { v: number; w: number }][]) {
        if (!x || !this.lx.paramOf(f, id)) continue;
        if (held(POSITION_PARAMS.has(id) ? "position" : COLOUR_PARAMS.has(id) ? "colour" : "param")) continue;
        const from = look.params?.[id] ?? x.v;
        look.params = { ...look.params, [id]: clamp01(from + (x.v - from) * x.w) };
        touched = true;
      }
    }
    if (sl.options) {
      for (const [id, x] of Object.entries(sl.options) as [ParamId, { v: string; w: number }][]) {
        if (!x || x.w < 0.5) continue;
        const p = this.lx.paramOf(f, id);
        // Only documented options: an unknown name (another rig's wheel) is skipped, never guessed.
        if (!p || !p.options.some((o) => o.name === x.v)) continue;
        if (held(COLOUR_PARAMS.has(id) ? "colour" : "param")) continue;
        look.options = { ...look.options, [id]: x.v };
        touched = true;
      }
    }
    if (touched && look.dimmer !== undefined && !f.hasDimmer && !look.colour && f.canColour) look.colour = { r: 1, g: 1, b: 1 };
    let out: FixtureLook | null = touched || base ? look : null;
    if (sl.fx.length && !held("effect")) for (const fx of sl.fx) out = compose(out, fx);
    return out;
  }

  // ───────────── Phase L4B: arrangement ─────────────

  private liveOrigin = 0;
  private followOk = true;
  /** Reactive / Director side clips: what the stored settings were when each began (user takeover detection). */
  private sideBase = new Map<string, { mappings: Map<string, { enabled: boolean; sensitivity: number }>; director: { style: string; mode: string; energyBias: number }; taken: Set<string> }>();
  private sideActive = false;
  private clipboard: { track: number; clip: LightingClip }[] = [];
  private keyClipboard: Keyframe[] = [];
  private lastAutoKey: string | null = null;
  /** Arrangement snap (beats; 0 = off). */
  snapBeats = 1;

  /** Snap a beat position to the arrangement grid. */
  snap(t: number, grid = this.snapBeats): number {
    return grid > 0 ? Math.round(t / grid) * grid : t;
  }

  editTrack(showId: string, trackId: string, fn: (t: LightingTrack) => LightingTrack, label: string): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    if (!s.tracks.some((t) => t.id === trackId)) return this.say("That lighting track no longer exists");
    return this.editShow(showId, (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === trackId ? fn(t) : t)) }), label);
  }

  setTrack(showId: string, trackId: string, patch: Partial<Pick<LightingTrack, "name" | "colour" | "kind" | "target" | "role" | "enabled" | "mute" | "solo" | "armed" | "priority" | "intensity" | "height">>): string | null {
    const p = { ...patch };
    if (p.intensity !== undefined) p.intensity = clamp01(p.intensity);
    if (p.priority !== undefined) p.priority = Math.round(Math.max(-100, Math.min(100, p.priority)));
    if (p.height !== undefined) p.height = Math.round(Math.max(32, Math.min(240, p.height)));
    if (p.target) p.target = mkTarget(p.target.groups, p.target.fixtures);
    const label = p.mute !== undefined ? "Mute track" : p.solo !== undefined ? "Solo track" : p.armed !== undefined ? "Record-arm track" : "Edit track";
    // Mute / solo / arm / height are performance state: not worth an undo step each.
    const undoable = !(Object.keys(p).length === 1 && (p.mute !== undefined || p.solo !== undefined || p.armed !== undefined || p.height !== undefined));
    const s = this.show(showId);
    if (!s?.tracks.some((t) => t.id === trackId)) return this.say("That lighting track no longer exists");
    const shows = this.config.shows.map((x) => (x.id === showId ? { ...x, tracks: x.tracks.map((t) => (t.id === trackId ? { ...t, ...p } : t)), updatedAt: Date.now() } : x));
    this.commit({ ...this.config, shows }, undoable ? label : null);
    return null;
  }

  removeTrack(showId: string, trackId: string): string | null {
    return this.editShow(showId, (x) => ({ ...x, tracks: x.tracks.filter((t) => t.id !== trackId), slots: x.slots.filter((sl) => sl.trackId !== trackId) }), "Delete track");
  }

  moveTrack(showId: string, trackId: string, to: number): string | null {
    return this.editShow(
      showId,
      (x) => {
        const i = x.tracks.findIndex((t) => t.id === trackId);
        if (i < 0) return x;
        const tracks = x.tracks.slice();
        const [t] = tracks.splice(i, 1);
        tracks.splice(Math.max(0, Math.min(tracks.length, to)), 0, t);
        return { ...x, tracks };
      },
      "Move track",
    );
  }

  /**
   * Put a clip on a track. Overlap rule (deterministic): the placed clip wins its range — clips it covers are
   * removed, clips it partly covers are trimmed, a clip it lands inside is split around it.
   */
  static place(clips: readonly LightingClip[], c: LightingClip): LightingClip[] {
    const s = c.start;
    const e = c.start + c.length;
    const out: LightingClip[] = [];
    for (const x of clips) {
      if (x.id === c.id) continue;
      const xs = x.start;
      const xe = x.start + x.length;
      if (xe <= s + 1e-9 || xs >= e - 1e-9) out.push(x);
      else if (xs >= s - 1e-9 && xe <= e + 1e-9) continue;
      else if (xs < s && xe > e) {
        const parts = splitClip(x, s);
        const right = parts ? splitClip(parts[1], e) : null;
        if (parts) out.push(parts[0]);
        if (right) out.push(right[1]);
      } else if (xs < s) out.push({ ...x, length: s - xs });
      else out.push({ ...x, start: e, length: xe - e, offset: x.offset + (e - xs) });
    }
    out.push(c);
    return out.sort((a, b) => a.start - b.start);
  }

  addClip(showId: string, trackId: string, clip: LightingClip): string | null {
    const s = this.show(showId);
    const tr = s?.tracks.find((t) => t.id === trackId);
    if (!s || !tr) return this.say("That lighting track no longer exists");
    if (tr.clips.length >= LIMITS.clipsPerTrack) return this.say(`At most ${LIMITS.clipsPerTrack} clips per track`);
    const c = { ...clip, start: Math.max(0, clip.start), length: Math.max(1 / 64, clip.length) };
    if (c.start + c.length > s.duration + 1e-9) return this.say("The clip would end after the show — make the show longer first");
    return this.editTrack(showId, trackId, (t) => ({ ...t, clips: ShowStudio.place(t.clips, c) }), `Add ${c.data.kind} clip`);
  }

  setClip(showId: string, trackId: string, clipId: string, patch: Partial<Omit<LightingClip, "id" | "start" | "length">>): string | null {
    return this.editTrack(showId, trackId, (t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)) }), "Edit clip");
  }

  clipOf(showId: string, ref: ClipRef): LightingClip | null {
    return this.show(showId)?.tracks.find((t) => t.id === ref.trackId)?.clips.find((c) => c.id === ref.clipId) ?? null;
  }

  /** Move clips by `delta` beats (snapped), optionally `trackDelta` tracks down / up. Refused if any would leave the show. */
  moveClips(showId: string, refs: readonly ClipRef[], delta: number, trackDelta = 0): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    const items = refs.map((r) => ({ r, c: this.clipOf(showId, r), ti: s.tracks.findIndex((t) => t.id === r.trackId) })).filter((x): x is { r: ClipRef; c: LightingClip; ti: number } => !!x.c && x.ti >= 0);
    if (!items.length) return this.say("Select clips first");
    const d = this.snap(delta);
    for (const { c, ti } of items) {
      if (c.start + d < -1e-9 || c.start + d + c.length > s.duration + 1e-9) return this.say("That would move a clip outside the show");
      if (ti + trackDelta < 0 || ti + trackDelta >= s.tracks.length) return this.say("No track there");
    }
    return this.editShow(
      showId,
      (x) => {
        const ids = new Set(items.map((i) => i.c.id));
        let tracks = x.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !ids.has(c.id)) }));
        for (const { c, ti } of items) {
          const to = ti + trackDelta;
          tracks = tracks.map((t, i) => (i === to ? { ...t, clips: ShowStudio.place(t.clips, { ...c, start: c.start + d }) } : t));
        }
        return { ...x, tracks };
      },
      items.length > 1 ? `Move ${items.length} clips` : "Move clip",
    );
  }

  /** Trim / resize: a new start trims the content (offset follows); a new length extends or shortens the end. */
  resizeClip(showId: string, ref: ClipRef, o: { start?: number; length?: number }): string | null {
    const c = this.clipOf(showId, ref);
    const s = this.show(showId);
    if (!c || !s) return this.say("That clip no longer exists");
    let start = c.start;
    let length = c.length;
    let offset = c.offset;
    if (o.start !== undefined) {
      const ns = Math.max(0, Math.min(c.start + c.length - 1 / 16, this.snap(o.start)));
      offset = Math.max(0, c.offset + (ns - c.start));
      length = c.start + c.length - ns;
      start = ns;
    }
    if (o.length !== undefined) length = Math.max(1 / 16, this.snap(o.length) || o.length);
    if (start + length > s.duration + 1e-9) return this.say("The clip would end after the show");
    return this.editTrack(showId, ref.trackId, (t) => ({ ...t, clips: ShowStudio.place(t.clips, { ...c, start, length, offset }) }), "Resize clip");
  }

  splitClipAt(showId: string, ref: ClipRef, t: number): string | null {
    const c = this.clipOf(showId, ref);
    if (!c) return this.say("That clip no longer exists");
    const parts = splitClip(c, this.snap(t));
    if (!parts) return this.say("Split inside the clip");
    return this.editTrack(showId, ref.trackId, (tr) => ({ ...tr, clips: tr.clips.flatMap((x) => (x.id === c.id ? parts : [x])) }), "Split clip");
  }

  /** Duplicate the selected clips right after the selection's end (same tracks). */
  duplicateClips(showId: string, refs: readonly ClipRef[]): string | null {
    const s = this.show(showId);
    const items = refs.map((r) => ({ r, c: this.clipOf(showId, r) })).filter((x): x is { r: ClipRef; c: LightingClip } => !!x.c);
    if (!s || !items.length) return this.say("Select clips first");
    const from = Math.min(...items.map((i) => i.c.start));
    const to = Math.max(...items.map((i) => i.c.start + i.c.length));
    const span = to - from;
    if (to + span > s.duration + 1e-9) return this.say("No room after the selection — make the show longer first");
    return this.editShow(
      showId,
      (x) => ({
        ...x,
        tracks: x.tracks.map((t) => {
          let clips = t.clips;
          for (const { r, c } of items) if (r.trackId === t.id) clips = ShowStudio.place(clips, duplicateClip(c, c.start + span));
          return clips === t.clips ? t : { ...t, clips };
        }),
      }),
      items.length > 1 ? `Duplicate ${items.length} clips` : "Duplicate clip",
    );
  }

  deleteClips(showId: string, refs: readonly ClipRef[]): string | null {
    const ids = new Set(refs.map((r) => r.clipId));
    return this.editShow(showId, (x) => ({ ...x, tracks: x.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t)) }), refs.length > 1 ? `Delete ${refs.length} clips` : "Delete clip");
  }

  copyClips(showId: string, refs: readonly ClipRef[]): number {
    const s = this.show(showId);
    if (!s) return 0;
    const items = refs.map((r) => ({ ti: s.tracks.findIndex((t) => t.id === r.trackId), c: this.clipOf(showId, r) })).filter((x): x is { ti: number; c: LightingClip } => x.ti >= 0 && !!x.c);
    if (!items.length) return 0;
    const first = Math.min(...items.map((i) => i.ti));
    const from = Math.min(...items.map((i) => i.c.start));
    this.clipboard = items.map((i) => ({ track: i.ti - first, clip: { ...structuredClone(i.c), start: i.c.start - from } }));
    this.changed();
    return items.length;
  }

  canPaste(): boolean {
    return this.clipboard.length > 0;
  }

  /** Paste at `at` beats, the top clip row on `trackId` (others keep their relative tracks). */
  pasteClips(showId: string, trackId: string, at: number): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    if (!this.clipboard.length) return this.say("Nothing copied");
    const base = s.tracks.findIndex((t) => t.id === trackId);
    if (base < 0) return this.say("That lighting track no longer exists");
    const start = this.snap(at);
    const end = start + Math.max(...this.clipboard.map((c) => c.clip.start + c.clip.length));
    if (end > s.duration + 1e-9) return this.say("The pasted clips would end after the show");
    if (base + Math.max(...this.clipboard.map((c) => c.track)) >= s.tracks.length) return this.say("Not enough tracks below for the copied clips");
    return this.editShow(
      showId,
      (x) => ({
        ...x,
        tracks: x.tracks.map((t, i) => {
          let clips = t.clips;
          for (const cb of this.clipboard) if (base + cb.track === i) clips = ShowStudio.place(clips, duplicateClip(cb.clip, start + cb.clip.start));
          return clips === t.clips ? t : { ...t, clips };
        }),
      }),
      "Paste clips",
    );
  }

  setLoopRegion(showId: string, loop: Partial<LightingShow["loop"]>): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    const start = Math.max(0, Math.min(s.duration - 0.25, loop.start ?? s.loop.start));
    const end = Math.max(start + 0.25, Math.min(s.duration, loop.end ?? s.loop.end));
    return this.editShow(showId, (x) => ({ ...x, loop: { enabled: loop.enabled ?? x.loop.enabled, start, end } }), "Loop region");
  }

  setShowProps(showId: string, patch: Partial<Pick<LightingShow, "description" | "tags" | "category" | "mode" | "tempo" | "duration" | "follow" | "intensity">>): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    if (patch.duration !== undefined) {
      const last = Math.max(0, ...s.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)));
      if (patch.duration < last - 1e-9) return this.say("Clips run past that length — shorten or move them first");
    }
    const next = sanitiseShow({ ...s, ...patch });
    if (!next) return this.say("Those show settings aren't valid");
    if (this.transport.showId === showId && patch.mode) this.transport.clock = next.mode === "track" ? "track" : next.mode === "live" ? "live" : "standalone";
    return this.editShow(showId, () => ({ ...next, id: s.id, createdAt: s.createdAt }), "Show settings");
  }

  // ───────────── Phase L4B: automation lanes and keyframes ─────────────

  /**
   * Parameters a lane may drive on a target: fixture parameters only where at least one of the target's fixtures
   * documents them (the L2 registry), colour where they mix or have a documented wheel, movement only on calibrated
   * heads, effect parameters always, reactive / Director parameters only with music-reactive lighting available.
   * Never: arming, blackout, strobe, service or macro channels.
   */
  availableParams(t: ShowTarget): AutoParam[] {
    const fixtures = this.resolveTarget(t).map((id) => this.lx.fixture(id)).filter((f): f is FixtureInfo => !!f);
    const out: AutoParam[] = [];
    for (const m of AUTO_PARAMS) {
      if (m.cls === "effect") out.push(m.id);
      else if (m.cls === "reactive" || m.cls === "director") {
        if (this.intel) out.push(m.id);
      } else if (m.id === "colour") {
        if (fixtures.some((f) => f.canColour || this.lx.wheelColours(f))) out.push(m.id);
      } else if (m.id === "dimmer") {
        if (fixtures.some((f) => f.canDim)) out.push(m.id);
      } else if (m.id === "move.size" || m.id === "pan" || m.id === "tilt") {
        if (fixtures.some((f) => this.lx.moveReason(f) === null)) out.push(m.id);
      } else if (m.id === "red" || m.id === "green" || m.id === "blue") {
        if (fixtures.some((f) => f.canColour)) out.push(m.id);
      } else if (m.param && fixtures.some((f) => this.lx.paramOf(f, m.param!))) out.push(m.id);
    }
    return out;
  }

  /** Documented option names for a discrete lane on a target (union over its fixtures). */
  optionsFor(t: ShowTarget, param: AutoParam): string[] {
    const meta = autoParamMeta(param);
    if (meta?.kind !== "option" || !meta.param) return [];
    const names = new Set<string>();
    for (const id of this.resolveTarget(t)) {
      const f = this.lx.fixture(id);
      const p = f ? this.lx.paramOf(f, meta.param) : null;
      for (const o of p?.options ?? []) names.add(o.name);
    }
    return [...names];
  }

  private laneHost(showId: string, trackId: string, clipId: string | null): { track: LightingTrack; lanes: AutomationLane[] } | null {
    const t = this.show(showId)?.tracks.find((x) => x.id === trackId);
    if (!t) return null;
    if (!clipId) return { track: t, lanes: t.lanes };
    const c = t.clips.find((x) => x.id === clipId);
    return c ? { track: t, lanes: c.lanes } : null;
  }

  private editLanes(showId: string, trackId: string, clipId: string | null, fn: (lanes: AutomationLane[]) => AutomationLane[], label: string): string | null {
    return this.editTrack(showId, trackId, (t) => (clipId ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, lanes: fn(c.lanes) } : c)) } : { ...t, lanes: fn(t.lanes) }), label);
  }

  addLane(showId: string, trackId: string, param: AutoParam, o: { clipId?: string | null; mappingId?: string | null } = {}): AutomationLane | null {
    const host = this.laneHost(showId, trackId, o.clipId ?? null);
    if (!host) return (this.say("That track or clip no longer exists"), null);
    if (!this.availableParams(host.track.target).includes(param)) return (this.say(`${autoParamMeta(param)?.label ?? param}: not supported by this track's fixtures`), null);
    if (host.lanes.length >= LIMITS.lanesPerTrack) return (this.say(`At most ${LIMITS.lanesPerTrack} lanes`), null);
    if (host.lanes.some((l) => l.param === param && (l.mappingId ?? null) === (o.mappingId ?? null))) return (this.say("That lane already exists"), null);
    const lane: AutomationLane = { ...newAutoLane(param), ...(o.mappingId ? { mappingId: o.mappingId } : {}) };
    this.editLanes(showId, trackId, o.clipId ?? null, (ls) => [...ls, lane], `Add ${autoParamMeta(param)?.short ?? param} lane`);
    return lane;
  }

  removeLane(showId: string, trackId: string, laneId: string, clipId: string | null = null): string | null {
    return this.editLanes(showId, trackId, clipId, (ls) => ls.filter((l) => l.id !== laneId), "Remove lane");
  }

  private validKeyValue(showId: string, trackId: string, lane: AutomationLane, v: number | string): string | number | null {
    const meta = autoParamMeta(lane.param);
    if (!meta) return null;
    if (meta.kind === "continuous") return typeof v === "number" && Number.isFinite(v) ? clamp01(v) : null;
    if (meta.kind === "colour") return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
    const t = this.show(showId)?.tracks.find((x) => x.id === trackId);
    // Discrete: only an option the target's fixtures document — never a raw DMX value.
    return typeof v === "string" && t && this.optionsFor(t.target, lane.param).includes(v) ? v : null;
  }

  /** Add or replace a keyframe (at the same time, within a 1/64 beat). */
  setKeyframe(showId: string, trackId: string, laneId: string, kf: { t: number; v: number | string; interp?: Interp }, clipId: string | null = null): string | null {
    const host = this.laneHost(showId, trackId, clipId);
    const lane = host?.lanes.find((l) => l.id === laneId);
    if (!lane) return this.say("That automation lane no longer exists");
    const v = this.validKeyValue(showId, trackId, lane, kf.v);
    if (v === null) return this.say(autoParamMeta(lane.param)?.kind === "option" ? "Only the fixtures' documented options can be used" : "That value isn't valid for this lane");
    if (lane.keyframes.length >= LIMITS.keyframesPerLane && !lane.keyframes.some((k) => Math.abs(k.t - kf.t) < 1 / 64)) return this.say(`At most ${LIMITS.keyframesPerLane} keyframes per lane`);
    const interp: Interp = autoParamMeta(lane.param)?.kind === "option" ? "hold" : (kf.interp ?? lane.keyframes[keyIndex(lane.keyframes, kf.t)]?.interp ?? "linear");
    const t = Math.max(0, kf.t);
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? setKf(l, { t, v, interp }, LIMITS.keyframesPerLane, 1 / 64) : l)), "Keyframe");
  }

  deleteKeyframe(showId: string, trackId: string, laneId: string, t: number, clipId: string | null = null): string | null {
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? { ...l, keyframes: l.keyframes.filter((k) => Math.abs(k.t - t) >= 1 / 64) } : l)), "Delete keyframe");
  }

  moveKeyframe(showId: string, trackId: string, laneId: string, from: number, to: number, clipId: string | null = null): string | null {
    const lane = this.laneHost(showId, trackId, clipId)?.lanes.find((l) => l.id === laneId);
    const k = lane?.keyframes.find((x) => Math.abs(x.t - from) < 1 / 64);
    if (!lane || !k) return this.say("That keyframe no longer exists");
    const nt = Math.max(0, this.snap(to));
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? setKf({ ...l, keyframes: l.keyframes.filter((x) => x !== k) }, { ...k, t: nt }, LIMITS.keyframesPerLane, 1 / 64) : l)), "Move keyframe");
  }

  setKeyframeInterp(showId: string, trackId: string, laneId: string, t: number, interp: Interp, clipId: string | null = null): string | null {
    const lane = this.laneHost(showId, trackId, clipId)?.lanes.find((l) => l.id === laneId);
    if (!lane) return this.say("That automation lane no longer exists");
    if (autoParamMeta(lane.param)?.kind === "option" && interp !== "hold") return this.say("Discrete parameters only switch (hold) — they never sweep through other options");
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? { ...l, keyframes: l.keyframes.map((k) => (Math.abs(k.t - t) < 1 / 64 ? { ...k, interp } : k)) } : l)), "Interpolation");
  }

  /** Clear a lane (`confirm` must be true — a deliberate step; undo still restores it). */
  clearLaneKeys(showId: string, trackId: string, laneId: string, confirm: boolean, clipId: string | null = null): string | null {
    if (!confirm) return this.say("Clearing automation needs confirmation");
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? { ...l, keyframes: [] } : l)), "Clear automation");
  }

  copyKeyframes(showId: string, trackId: string, laneId: string, from: number, to: number, clipId: string | null = null): number {
    const lane = this.laneHost(showId, trackId, clipId)?.lanes.find((l) => l.id === laneId);
    const ks = lane?.keyframes.filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9) ?? [];
    this.keyClipboard = ks.map((k) => ({ ...k, t: k.t - from }));
    return ks.length;
  }

  pasteKeyframes(showId: string, trackId: string, laneId: string, at: number, clipId: string | null = null): string | null {
    if (!this.keyClipboard.length) return this.say("No keyframes copied");
    const lane = this.laneHost(showId, trackId, clipId)?.lanes.find((l) => l.id === laneId);
    if (!lane) return this.say("That automation lane no longer exists");
    const kfs = this.keyClipboard.map((k) => ({ ...k, t: at + k.t })).filter((k) => this.validKeyValue(showId, trackId, lane, k.v) !== null);
    if (!kfs.length) return this.say("The copied values don't fit this lane");
    return this.editLanes(showId, trackId, clipId, (ls) => ls.map((l) => (l.id === laneId ? kfs.reduce((acc, k) => setKf(acc, k, LIMITS.keyframesPerLane, 1 / 64), l) : l)), "Paste keyframes");
  }

  /** A lane's value at show time t (UI / Launchpad feedback). */
  laneValue(showId: string, trackId: string, laneId: string, t: number, clipId: string | null = null): number | string | null {
    const lane = this.laneHost(showId, trackId, clipId)?.lanes.find((l) => l.id === laneId);
    return lane ? sampleLane(lane, t) : null;
  }

  // ───────────── Phase L4B: markers and musical sections ─────────────

  addMarker(showId: string, t: number, label = "Marker", section: SectionLabel | null = null): ShowMarker | null {
    const s = this.show(showId);
    if (!s) return (this.say("That show no longer exists"), null);
    if (s.markers.length >= LIMITS.markers) return (this.say(`At most ${LIMITS.markers} markers`), null);
    const m: ShowMarker = { id: newShowId("mk"), t: Math.max(0, Math.min(s.duration, this.snap(t))), label: label.slice(0, 60), section, source: "show" };
    this.editShow(showId, (x) => ({ ...x, markers: [...x.markers, m].sort((a, b) => a.t - b.t) }), "Add marker");
    return m;
  }

  setMarker(showId: string, markerId: string, patch: Partial<Pick<ShowMarker, "t" | "label" | "section">>): string | null {
    return this.editShow(showId, (x) => ({ ...x, markers: x.markers.map((m) => (m.id === markerId ? { ...m, ...patch, ...(patch.t !== undefined ? { t: Math.max(0, Math.min(x.duration, patch.t)) } : {}) } : m)).sort((a, b) => a.t - b.t) }), "Edit marker");
  }

  removeMarker(showId: string, markerId: string): string | null {
    return this.editShow(showId, (x) => ({ ...x, markers: x.markers.filter((m) => m.id !== markerId) }), "Delete marker");
  }

  /**
   * The followed track's musical sections (Phase L3 structure: user-confirmed, analysed, estimated), in beats.
   * Read-only: editing lighting markers never changes the track's preparation data.
   */
  trackSections(deck: number | null = this.transport.deck ?? this.ports.masterDeck?.() ?? null): { label: SectionLabel; start: number; end: number; provenance: "confirmed" | "analysed" | "estimated" }[] {
    return deck === null ? [] : (this.ports.sections?.(deck) ?? []);
  }

  /** Copy the track's sections into the show as lighting-only markers (the track's own data is untouched). */
  importSections(showId: string, deck: number | null = null): string | null {
    const secs = deck === null ? this.trackSections() : this.trackSections(deck);
    if (!secs.length) return this.say("No musical sections known for that deck's track — analyse it first");
    return this.editShow(
      showId,
      (x) => {
        const kept = x.markers.filter((m) => m.source !== "track");
        const add: ShowMarker[] = secs.filter((sec) => sec.start >= 0 && sec.start <= x.duration).map((sec) => ({ id: newShowId("mk"), t: sec.start, label: sec.label, section: sec.label, source: "track", provenance: sec.provenance }));
        return { ...x, markers: [...kept, ...add].slice(0, LIMITS.markers).sort((a, b) => a.t - b.t) };
      },
      "Import sections",
    );
  }

  /** The section a marker starts: [marker, next marker) (or the show's end). */
  sectionRange(showId: string, markerId: string): { start: number; end: number } | null {
    const s = this.show(showId);
    const i = s?.markers.findIndex((m) => m.id === markerId) ?? -1;
    if (!s || i < 0) return null;
    return { start: s.markers[i].t, end: s.markers[i + 1]?.t ?? s.duration };
  }

  jumpToMarker(showId: string, markerId: string): string | null {
    const r = this.sectionRange(showId, markerId);
    if (!r) return this.say("That marker no longer exists");
    if (this.transport.showId !== showId) this.load(showId, { target: this.transport.target });
    if (this.transport.clock === "track" && this.transport.playing) return this.say("A track show follows its deck — jump on the deck instead");
    this.seek(r.start);
    return null;
  }

  loopSection(showId: string, markerId: string): string | null {
    const r = this.sectionRange(showId, markerId);
    if (!r) return this.say("That marker no longer exists");
    return this.setLoopRegion(showId, { enabled: true, start: r.start, end: r.end });
  }

  /** Copy every clip of one section into another (aligned to its start; clips are cut at the target's end). */
  copySection(showId: string, fromMarker: string, toMarker: string): string | null {
    const a = this.sectionRange(showId, fromMarker);
    const b = this.sectionRange(showId, toMarker);
    if (!a || !b) return this.say("That marker no longer exists");
    const room = b.end - b.start;
    return this.editShow(
      showId,
      (x) => ({
        ...x,
        tracks: x.tracks.map((t) => {
          let clips = t.clips;
          for (const c of t.clips) {
            if (c.start < a.start - 1e-9 || c.start >= a.end - 1e-9) continue;
            const rel = c.start - a.start;
            if (rel >= room) continue;
            const d = duplicateClip(c, b.start + rel);
            d.length = Math.min(d.length, room - rel);
            clips = ShowStudio.place(clips, d);
          }
          return clips === t.clips ? t : { ...t, clips };
        }),
      }),
      "Copy section",
    );
  }

  /** Save a section's arrangement as a reusable section template (a template show starting at beat 0). */
  saveSectionTemplate(showId: string, markerId: string, name?: string): LightingShow | null {
    const s = this.show(showId);
    const r = this.sectionRange(showId, markerId);
    if (!s || !r) return (this.say("That marker no longer exists"), null);
    const m = s.markers.find((x) => x.id === markerId)!;
    const tracks = s.tracks.map((t) => ({ ...t, id: newShowId("trk"), armed: false, clips: t.clips.filter((c) => c.start >= r.start - 1e-9 && c.start < r.end - 1e-9).map((c) => ({ ...duplicateClip(c, c.start - r.start), length: Math.min(c.length, r.end - c.start) })), lanes: [] }));
    return this.createShow({ name: (name ?? `${m.label} section`).slice(0, 80), category: "template", mode: "standalone", duration: Math.max(4, r.end - r.start), tracks, tags: ["section", ...(m.section ? [m.section] : [])], markers: [] }, 0);
  }

  // ───────────── Phase L4B: track-specific shows ─────────────

  showsForTrack(ref: string): LightingShow[] {
    return this.config.shows.filter((s) => s.trackRef === ref);
  }

  preferredFor(ref: string): LightingShow | null {
    const id = this.config.preferred[ref];
    return (id ? this.show(id) : null) ?? null;
  }

  setPreferred(ref: string, showId: string | null): string | null {
    if (showId && this.show(showId)?.trackRef !== ref) return this.say("Only a show made for this track can be its preferred show");
    const preferred = { ...this.config.preferred };
    if (showId) preferred[ref] = showId;
    else delete preferred[ref];
    this.commit({ ...this.config, preferred }, "Preferred show");
    return null;
  }

  /** A new show for the track on a deck: follows the deck's audible playback; length = the track's. */
  createTrackShow(deck: number, tracks = 4): LightingShow | null {
    const t = this.ports.deckTrack?.(deck);
    if (!t?.ref) return (this.say("Load a track on that deck first"), null);
    const beats = this.ports.deckBeats?.(deck) ?? null;
    const duration = Math.max(16, Math.min(LIMITS.durationBeats, Math.ceil((beats ?? 256) / BEATS_PER_BAR) * BEATS_PER_BAR));
    const s = this.createShow({ name: `${t.title ?? "Track"} lights`.slice(0, 80), category: "track", mode: "track", trackRef: t.ref, trackTitle: t.title, duration, follow: "audible" }, tracks);
    if (s && !this.preferredFor(t.ref)) this.setPreferred(t.ref, s.id);
    return s;
  }

  /** Copy a show to the track on another deck (clips keep their beat positions; markers from the old track are dropped). */
  duplicateToTrack(showId: string, deck: number): LightingShow | null {
    const t = this.ports.deckTrack?.(deck);
    const s = this.show(showId);
    if (!s) return (this.say("That show no longer exists"), null);
    if (!t?.ref) return (this.say("Load a track on that deck first"), null);
    if (this.config.shows.length >= LIMITS.shows) return (this.say(`At most ${LIMITS.shows} shows — delete one first`), null);
    const d: LightingShow = { ...duplicateShow(s, `${t.title ?? "Track"} lights`), category: "track", mode: "track", trackRef: t.ref, trackTitle: t.title, markers: s.markers.filter((m) => m.source !== "track") };
    this.commit({ ...this.config, shows: [...this.config.shows, d] }, "Duplicate show to track");
    return d;
  }

  /** Open (load and follow) the track show for a deck: the preferred one, else the only one. Never arms output. */
  openTrackShow(deck: number, target: "live" | "preview" = "live"): string | null {
    const ref = this.ports.deckTrack?.(deck)?.ref;
    if (!ref) return this.say("No track on that deck");
    const mine = this.showsForTrack(ref);
    const s = this.preferredFor(ref) ?? (mine.length === 1 ? mine[0] : null);
    if (!s) return this.say(mine.length ? "Choose the preferred show for this track first" : "This track has no lighting show");
    this.load(s.id, { target, deck });
    return this.play();
  }

  /**
   * Automatic show selection (off by default): when the master deck's track changes and it has a preferred
   * show, that show is loaded and follows the deck. A non-track show the performer started is never replaced.
   */
  private autoSelect(): void {
    if (!this.config.autoTrackShows) {
      this.lastAutoKey = null;
      return;
    }
    const deck = this.ports.masterDeck?.() ?? null;
    const ref = deck !== null ? (this.ports.deckTrack?.(deck)?.ref ?? null) : null;
    const key = `${deck}:${ref}`;
    if (key === this.lastAutoKey) return;
    this.lastAutoKey = key;
    if (deck === null || !ref) return;
    const cur = this.show(this.transport.showId);
    if (cur && this.transport.playing && cur.mode !== "track") return;
    const s = this.preferredFor(ref);
    if (!s || (cur?.id === s.id && this.transport.playing)) return;
    this.load(s.id, { target: "live", deck });
    this.play();
    this.log?.info("lighting", `Lighting show "${s.name}" follows deck ${String.fromCharCode(65 + deck)} (automatic show selection)`);
  }

  // ───────────── Phase L4B: reactive and Director clips (runtime overlay) ─────────────

  /**
   * Reactive / Director clips and lanes change the intelligent layer through a runtime overlay (never saved). A
   * performer's own change to the same setting while the clip runs wins: that field is dropped for the rest of
   * the clip. Rehearsals in the preview don't touch it (documented).
   */
  private applySide(): void {
    const intel = this.intel;
    if (!intel) return;
    const side = this.transport.target === "live" || this.live.size || this.integrationLive ? this.frame.side : [];
    if (!side.length) {
      if (this.sideActive) {
        intel.setShowOverlay(null);
        this.sideActive = false;
      }
      this.sideBase.clear();
      return;
    }
    const cfg = intel.config;
    const mappings = new Map<string, { enabled?: boolean; depth?: number; sensitivity?: number }>();
    const director: ShowOverlay["director"] = {};
    const keys = new Set<string>();
    for (const s of side) {
      const key = `${s.trackId}:${s.clip?.id ?? "lanes"}`;
      keys.add(key);
      let base = this.sideBase.get(key);
      if (!base) {
        base = { mappings: new Map(cfg.mappings.map((m) => [m.id, { enabled: m.enabled, sensitivity: m.sensitivity }])), director: { style: cfg.director.style, mode: cfg.director.mode, energyBias: cfg.director.energyBias }, taken: new Set() };
        this.sideBase.set(key, base);
      }
      const b = base;
      // The performer changed it since the clip began: theirs wins for the rest of the clip.
      const mine = (field: string, stored: unknown, was: unknown) => {
        if (stored !== was) b.taken.add(field);
        return !b.taken.has(field);
      };
      const mapping = (id: string) => {
        let e = mappings.get(id);
        if (!e) mappings.set(id, (e = {}));
        return e;
      };
      const d = s.clip?.data;
      if (d?.kind === "reactive" && d.mappingId) {
        const m = cfg.mappings.find((x) => x.id === d.mappingId);
        if (m && mine(`en:${m.id}`, m.enabled, b.mappings.get(m.id)?.enabled)) {
          mapping(m.id).enabled = d.enable;
          mapping(m.id).depth = d.depth;
        }
      }
      if (d?.kind === "director") {
        if (d.style && intel.styles().some((x) => x.id === d.style) && mine("style", cfg.director.style, b.director.style)) director.style = d.style;
        if (d.mode && mine("mode", cfg.director.mode, b.director.mode)) director.mode = d.mode;
        if (d.energyBias !== null && mine("bias", cfg.director.energyBias, b.director.energyBias)) director.energyBias = d.energyBias;
      }
      for (const v of s.values) {
        if (v.param === "director.intensity") {
          if (mine("bias", cfg.director.energyBias, b.director.energyBias)) director.energyBias = v.v * 2 - 1;
        } else if (v.mappingId && cfg.mappings.some((m) => m.id === v.mappingId)) {
          if (v.param === "rx.depth") mapping(v.mappingId).depth = clamp01(v.v);
          else if (v.param === "rx.sensitivity" && mine(`sens:${v.mappingId}`, cfg.mappings.find((m) => m.id === v.mappingId)!.sensitivity, b.mappings.get(v.mappingId)?.sensitivity)) mapping(v.mappingId).sensitivity = clamp01(v.v);
        }
      }
    }
    for (const k of [...this.sideBase.keys()]) if (!keys.has(k)) this.sideBase.delete(k);
    intel.setShowOverlay({ mappings, director });
    this.sideActive = true;
  }

  // ───────────── Phase L4C: clip launcher ─────────────

  /** The launcher grid: which show (default: the transport's, else the first) and the bank (8 rows × 8 tracks per bank). */
  readonly launcher: { showId: string | null; rowBank: number; colBank: number } = { showId: null, rowBank: 0, colBank: 0 };
  /** trackId → the slot playing on it (all in `launchedShow`). */
  private launched = new Map<string, LaunchedSlot>();
  private launchedShow: string | null = null;
  /** Slots stopped since they last played (dim on the grid). */
  private stoppedSlots = new Set<string>();
  private followSeed = 1;
  private launcherViewCache: { show: LightingShow; view: LightingShow } | null = null;
  private loopClipCache = new WeakMap<LightingClip, LightingClip>();

  launcherShow(): LightingShow | null {
    return this.show(this.launcher.showId) ?? this.show(this.transport.showId) ?? this.config.shows[0] ?? null;
  }

  focusLauncher(patch: Partial<ShowStudio["launcher"]>): void {
    if (patch.showId !== undefined && patch.showId !== this.launcher.showId) Object.assign(this.launcher, { rowBank: 0, colBank: 0 });
    Object.assign(this.launcher, patch);
    this.launcher.rowBank = Math.max(0, Math.min(this.launcher.rowBank, this.rowBanks() - 1));
    this.launcher.colBank = Math.max(0, Math.min(this.launcher.colBank, this.colBanks() - 1));
    this.changed();
  }

  rowBanks(): number {
    return Math.ceil(LIMITS.launcherRows / 8);
  }

  colBanks(): number {
    return Math.max(1, Math.ceil((this.launcherShow()?.tracks.length ?? 0) / 8));
  }

  stepLauncherBank(axis: "row" | "col", dir: 1 | -1): string | null {
    const key = axis === "row" ? "rowBank" : "colBank";
    const max = axis === "row" ? this.rowBanks() : this.colBanks();
    const next = this.launcher[key] + dir;
    if (next < 0 || next >= max) return this.say(axis === "row" ? "No more clip rows that way" : "No more tracks that way");
    this.focusLauncher({ [key]: next });
    return null;
  }

  slotOf(showId: string, trackId: string, row: number): LauncherSlot | null {
    return this.show(showId)?.slots.find((x) => x.trackId === trackId && x.row === row) ?? null;
  }

  /** Grid cell → slot address (null: no track in that column). Rows / columns are inside the current bank. */
  launcherCell(row: number, col: number): { show: LightingShow; track: LightingTrack; row: number; slot: LauncherSlot | null } | null {
    const show = this.launcherShow();
    const track = show?.tracks[this.launcher.colBank * 8 + col];
    if (!show || !track) return null;
    const r = this.launcher.rowBank * 8 + row;
    return { show, track, row: r, slot: show.slots.find((x) => x.trackId === track.id && x.row === r) ?? null };
  }

  /** Why a slot's clip can't play now (a deleted scene / pattern / preset / mapping / style, or no fixtures), or null. */
  slotProblem(show: LightingShow, slot: LauncherSlot): string | null {
    const track = show.tracks.find((t) => t.id === slot.trackId);
    if (!track) return "its track was deleted";
    const d = slot.clip.data;
    switch (d.kind) {
      case "scene":
        if (!this.lx.scenes().some((s) => s.id === d.sceneId)) return "its scene was deleted";
        break;
      case "pattern":
        if (!this.pattern(d.patternId)) return "its pattern was deleted";
        break;
      case "effect":
        if (d.presetId && !this.lx.effectPresets().some((p) => p.id === d.presetId)) return "its effect preset was deleted";
        if (!d.presetId && !d.type) return "no effect chosen";
        break;
      case "movement":
        if (d.positionPresetId && !this.lx.positionPresets().some((p) => p.id === d.positionPresetId)) return "its position preset was deleted";
        break;
      case "reactive":
        if (!this.intel || !d.mappingId || !this.intel.mapping(d.mappingId)) return "its reactive mapping no longer exists";
        break;
      case "director":
        if (!this.intel) return "intelligent lighting isn't available";
        if (d.style && !this.intel.styles().some((s) => s.id === d.style)) return "its lighting style no longer exists";
        break;
      default:
        break;
    }
    if (d.kind !== "reactive" && d.kind !== "director" && d.kind !== "pattern" && d.kind !== "scene" && !this.resolveTarget(track.target).length) return "its track has no fixtures";
    return null;
  }

  private clipKey(showId: string, trackId: string, row: number): string {
    return `lighting:clip:${showId}:${trackId}:${row}`;
  }

  private slotKey(showId: string, trackId: string, row: number): string {
    return `${showId}:${trackId}:${row}`;
  }

  /** LED state of a grid cell. */
  slotState(row: number, col: number): "empty" | "available" | "queued" | "playing" | "recording" | "stopped" | "unavailable" {
    const c = this.launcherCell(row, col);
    if (!c?.slot) return "empty";
    if (this.slotProblem(c.show, c.slot)) return "unavailable";
    if (this.scheduler?.queued(this.clipKey(c.show.id, c.track.id, c.row))) return "queued";
    if (this.isSlotPlaying(c.show.id, c.track.id, c.row)) return this.recorder.recording && c.track.armed ? "recording" : "playing";
    return this.stoppedSlots.has(this.slotKey(c.show.id, c.track.id, c.row)) ? "stopped" : "available";
  }

  isSlotPlaying(showId: string, trackId: string, row: number): boolean {
    return this.launchedShow === showId && this.launched.get(trackId)?.row === row;
  }

  /** A playing slot whose fixtures you've manually overridden (the existing ownership indication). */
  slotOverridden(row: number, col: number): boolean {
    const c = this.launcherCell(row, col);
    if (!c || !this.isSlotPlaying(c.show.id, c.track.id, c.row)) return false;
    const held = new Set(this.lx.overriddenFixtures());
    return held.size > 0 && this.resolveTarget(c.track.target).some((id) => held.has(id));
  }

  /** A launcher row: any clip queued / playing in it (scene-launch LEDs). */
  rowState(row: number): "empty" | "available" | "queued" | "playing" {
    const show = this.launcherShow();
    if (!show) return "empty";
    const r = this.launcher.rowBank * 8 + row;
    const slots = show.slots.filter((x) => x.row === r);
    if (!slots.length) return "empty";
    if (slots.some((x) => this.scheduler?.queued(this.clipKey(show.id, x.trackId, r)))) return "queued";
    if (slots.some((x) => this.isSlotPlaying(show.id, x.trackId, r))) return "playing";
    return "available";
  }

  playingSlots(): { trackId: string; row: number }[] {
    return [...this.launched].map(([trackId, l]) => ({ trackId, row: l.row }));
  }

  /** Put a clip in a launcher slot (copied; replaces what was there). */
  assignSlot(showId: string, trackId: string, row: number, clip: LightingClip, o: Partial<Pick<LauncherSlot, "quantize" | "mode" | "follow">> = {}): string | null {
    const s = this.show(showId);
    if (!s) return this.say("That show no longer exists");
    if (!s.tracks.some((t) => t.id === trackId)) return this.say("That track no longer exists");
    if (!Number.isInteger(row) || row < 0 || row >= LIMITS.launcherRows) return this.say(`Clip rows are 1–${LIMITS.launcherRows}`);
    const slot: LauncherSlot = { row, trackId, clip: { ...structuredClone(clip), id: newShowId("clip"), start: 0 }, quantize: o.quantize ?? "bar", mode: o.mode ?? "loop", follow: o.follow ?? null };
    return this.editShow(showId, (x) => ({ ...x, slots: [...x.slots.filter((z) => !(z.trackId === trackId && z.row === row)), slot] }), "Assign clip to slot");
  }

  /** Copy an arrangement clip into a launcher slot. */
  assignFromArrangement(showId: string, ref: ClipRef, row: number): string | null {
    const c = this.clipOf(showId, ref);
    if (!c) return this.say("That clip no longer exists");
    return this.assignSlot(showId, ref.trackId, row, c);
  }

  setSlot(showId: string, trackId: string, row: number, patch: Partial<Pick<LauncherSlot, "quantize" | "mode" | "follow">> & { clip?: Partial<Pick<LightingClip, "name" | "colour" | "length" | "loop" | "fadeInMs" | "fadeOutMs" | "data">> }): string | null {
    if (!this.slotOf(showId, trackId, row)) return this.say("Empty clip slot");
    const { clip, ...rest } = patch;
    return this.editShow(showId, (x) => ({ ...x, slots: x.slots.map((z) => (z.trackId === trackId && z.row === row ? { ...z, ...rest, clip: clip ? { ...z.clip, ...clip, length: Math.max(1 / 16, clip.length ?? z.clip.length) } : z.clip } : z)) }), "Edit clip slot");
  }

  clearSlot(showId: string, trackId: string, row: number): string | null {
    if (!this.slotOf(showId, trackId, row)) return this.say("Empty clip slot");
    this.scheduler?.cancelWhere((a) => a.key === this.clipKey(showId, trackId, row), "Slot cleared");
    if (this.isSlotPlaying(showId, trackId, row)) this.endSlot(trackId);
    return this.editShow(showId, (x) => ({ ...x, slots: x.slots.filter((z) => !(z.trackId === trackId && z.row === row)) }), "Clear clip slot");
  }

  /** Copy a slot to another row of the same track (default: the next empty row below). */
  duplicateSlot(showId: string, trackId: string, row: number, toRow?: number): string | null {
    const s = this.show(showId);
    const slot = this.slotOf(showId, trackId, row);
    if (!s || !slot) return this.say("Empty clip slot");
    let to = toRow ?? -1;
    if (toRow === undefined) for (let r = row + 1; r < LIMITS.launcherRows && to < 0; r++) if (!s.slots.some((z) => z.trackId === trackId && z.row === r)) to = r;
    if (to < 0) return this.say("No empty row below on that track");
    return this.assignSlot(showId, trackId, to, slot.clip, { quantize: slot.quantize, mode: slot.mode, follow: slot.follow });
  }

  /** Launch the clip in a grid cell (bank-relative). Pressing a playing clip stops it; pressing a queued one cancels. */
  launchSlot(row: number, col: number, o: LaunchOpts = {}): string | null {
    const c = this.launcherCell(row, col);
    if (!c) return this.say("No track in that column");
    if (!c.slot) return this.say("Empty clip slot — assign a clip in Lighting → Show Studio");
    return this.launchClip(c.show.id, c.track.id, c.row, o);
  }

  /**
   * Launch a slot through the shared scheduler at its launch timing (quantised replacement: the track's queued
   * launch / stop is replaced). Validated again when it runs: a slot cleared, re-assigned or whose resources were
   * deleted meanwhile isn't launched.
   */
  launchClip(showId: string, trackId: string, row: number, o: LaunchOpts = {}): string | null {
    const s = this.show(showId);
    const slot = s ? this.slotOf(showId, trackId, row) : null;
    if (!s || !slot) return this.say("Empty clip slot");
    const why = this.slotProblem(s, slot);
    if (why) return this.say(`Clip "${slot.clip.name}" can't play: ${why}`);
    const key = this.clipKey(showId, trackId, row);
    const queued = this.scheduler?.queued(key);
    if (queued) {
      this.scheduler!.cancel(queued.id, "Cancelled (pressed again)");
      this.changed();
      return null;
    }
    if (this.isSlotPlaying(showId, trackId, row) && !o.retrigger) return this.stopTrack(showId, trackId, o);
    const clipId = slot.clip.id;
    const validate = () => {
      const sh = this.show(showId);
      const sl = sh ? this.slotOf(showId, trackId, row) : null;
      if (!sh || !sl) return "the clip slot was cleared";
      if (sl.clip.id !== clipId) return "the slot's clip changed";
      return this.slotProblem(sh, sl);
    };
    const run = () => {
      const bad = validate();
      if (bad) return this.say(`Clip not launched: ${bad}`);
      this.startSlot(showId, trackId, row, clipId, this.liveBeat);
      return null;
    };
    // The stale check runs at the boundary inside run() (not as the scheduler's silent validate) so the performer
    // is told why a queued clip didn't launch.
    return this.schedule(key, `lighting:clip:${showId}:${trackId}`, `Clip ${slot.clip.name}`, o.quantize ?? SLOT_QUANTIZE[slot.quantize], o, () => null, run);
  }

  /** Launch every clip in a row (bank-relative row for the Launchpad, `absolute` for the UI). */
  launchRow(row: number, o: LaunchOpts & { absolute?: boolean } = {}): string | null {
    const show = this.launcherShow();
    if (!show) return this.say("No show for the clip launcher — create one in Lighting → Show Studio");
    const r = o.absolute ? row : this.launcher.rowBank * 8 + row;
    const slots = show.slots.filter((x) => x.row === r);
    if (!slots.length) return this.say(`No clips on row ${r + 1}`);
    let last: string | null = null;
    for (const x of slots) last = this.launchClip(show.id, x.trackId, r, { ...o, retrigger: true }) ?? last;
    return last;
  }

  /** Stop a track's clip at its launch timing (or now). Queued launches on the track are replaced by the stop. */
  stopTrack(showId: string, trackId: string, o: LaunchOpts = {}): string | null {
    const l = this.launchedShow === showId ? this.launched.get(trackId) : undefined;
    if (!l) {
      this.scheduler?.cancelWhere((a) => a.key.startsWith(`lighting:clip:${showId}:${trackId}:`), "Track stopped");
      this.changed();
      return null;
    }
    const slot = this.slotOf(showId, trackId, l.row);
    const q = o.quantize ?? (slot ? SLOT_QUANTIZE[slot.quantize] : "immediate");
    return this.schedule(`lighting:clipstop:${showId}:${trackId}`, `lighting:clip:${showId}:${trackId}`, "Stop clip", q, o, () => null, () => {
      this.endSlot(trackId);
      return null;
    });
  }

  /** Stop every launched clip now and cancel queued launches. */
  stopAllClips(): void {
    this.scheduler?.cancelWhere((a) => a.key.startsWith("lighting:clip"), "All clips stopped");
    for (const id of [...this.launched.keys()]) this.endSlot(id);
    this.changed();
  }

  private schedule(key: string, group: string, label: string, q: Quantize, o: LaunchOpts, validate: () => string | null, run: () => string | null): string | null {
    if (q === "immediate" || !this.scheduler) return run();
    const a = this.scheduler.request({ type: "lighting", key, label, source: o.source ?? "ui", owner: o.owner ?? null, decks: [], quantize: q, clock: "master", conflictGroup: group, fallbackImmediate: true, validate, run: () => run() });
    if (a.status === "rejected") return this.say(`${label}: ${a.reason}`);
    this.changed();
    return null;
  }

  private startSlot(showId: string, trackId: string, row: number, clipId: string, start: number): void {
    if (this.launchedShow !== showId) {
      for (const id of [...this.launched.keys()]) this.endSlot(id);
      this.launchedShow = showId;
    }
    // The clip it replaces on the track shows as stopped.
    const was = this.launched.get(trackId);
    if (was && was.row !== row) this.stoppedSlots.add(this.slotKey(showId, trackId, was.row));
    this.launched.set(trackId, { row, clipId, start, startedAt: this.now() });
    this.stoppedSlots.delete(this.slotKey(showId, trackId, row));
    if (this.stoppedSlots.size > 512) this.stoppedSlots.clear();
    this.dirty = true;
    this.changed();
  }

  private endSlot(trackId: string): void {
    const l = this.launched.get(trackId);
    if (!l) return;
    this.launched.delete(trackId);
    if (this.launchedShow) this.stoppedSlots.add(this.slotKey(this.launchedShow, trackId, l.row));
    if (!this.launched.size) this.launchedShow = null;
    this.dirty = true;
    this.changed();
  }

  /** One-shot ends, follow actions, and stale slots (cleared / re-assigned / resources deleted → stopped). */
  private advanceLauncher(): void {
    if (!this.launched.size) return;
    const show = this.show(this.launchedShow);
    if (!show) {
      for (const id of [...this.launched.keys()]) this.endSlot(id);
      return;
    }
    for (const [trackId, l] of [...this.launched]) {
      const slot = this.slotOf(show.id, trackId, l.row);
      if (!slot || slot.clip.id !== l.clipId || this.slotProblem(show, slot)) {
        this.endSlot(trackId);
        continue;
      }
      const local = this.liveBeat - l.start;
      const len = Math.max(1 / 16, slot.clip.length);
      if (slot.follow && local >= slot.follow.after) {
        this.follow(show, trackId, slot, l.start + slot.follow.after);
        continue;
      }
      if (slot.mode === "oneShot" && local >= len) this.endSlot(trackId);
    }
  }

  /** Follow action at `at` (live beats): next / previous / first / random slot of the track, again, or stop. */
  private follow(show: LightingShow, trackId: string, slot: LauncherSlot, at: number): void {
    const rows = show.slots
      .filter((x) => x.trackId === trackId && !this.slotProblem(show, x))
      .map((x) => x.row)
      .sort((a, b) => a - b);
    const i = rows.indexOf(slot.row);
    let target: number | null = null;
    switch (slot.follow!.action) {
      case "next":
        target = rows.length ? rows[(i + 1) % rows.length] : null;
        break;
      case "previous":
        target = rows.length ? rows[(i - 1 + rows.length) % rows.length] : null;
        break;
      case "first":
        target = rows[0] ?? null;
        break;
      case "random": {
        // Deterministic (seeded) so a rehearsal and the performance choose alike; never the same slot twice when others exist.
        this.followSeed = (this.followSeed * 48271) % 2147483647;
        const others = rows.length > 1 ? rows.filter((r) => r !== slot.row) : rows;
        target = others.length ? others[this.followSeed % others.length] : null;
        break;
      }
      case "again":
        target = slot.row;
        break;
      case "stop":
        target = null;
        break;
    }
    if (target === null) return this.endSlot(trackId);
    const next = this.slotOf(show.id, trackId, target)!;
    this.startSlot(show.id, trackId, target, next.clip.id, at);
  }

  /** Launched clips (evaluated over the arranged show when it's the playing show, else on their own, live). */
  private launcherClips(now: number, prefix = ""): ReadonlyMap<string, LiveClip> | undefined {
    if (!this.launched.size) return undefined;
    const show = this.show(this.launchedShow);
    if (!show) return undefined;
    const m = new Map<string, LiveClip>();
    for (const [trackId, l] of this.launched) {
      const slot = this.slotOf(show.id, trackId, l.row);
      if (!slot) continue;
      // Loop clips repeat their length (or their own loop); one-shots play once.
      let clip = slot.clip;
      if (slot.mode === "loop" && !clip.loop) {
        let c = this.loopClipCache.get(clip);
        if (!c) this.loopClipCache.set(clip, (c = { ...clip, loop: Math.max(1 / 16, clip.length) }));
        clip = c;
      }
      m.set(prefix + trackId, { clip, local: Math.max(0, this.liveBeat - l.start), ageMs: now - l.startedAt });
    }
    return m;
  }

  /** The launched show's tracks without their arrangement (launched clips heard while its transport isn't playing). */
  private launcherView(): LightingShow | null {
    const show = this.show(this.launchedShow);
    if (!show) return null;
    const c = this.launcherViewCache;
    if (c?.show === show) return c.view;
    const view: LightingShow = { ...show, tracks: show.tracks.map((t) => ({ ...t, id: `live:clip:${t.id}`, clips: [], lanes: [] })) };
    this.launcherViewCache = { show, view };
    return view;
  }

  // ───────────── Phase L4C: live lighting recorder ─────────────

  /**
   * Recording state (runtime only). Records SEMANTIC actions from every control path (Launchpad hardware and
   * virtual, the lighting UI, MIDI and keyboard mappings — they all reach the same lighting actions) with
   * musical timestamps. Never DMX, output arming, blackout release or safety settings. Independent of DJ audio
   * recording, and never arms output.
   */
  readonly recorder: RecorderState = { armed: false, recording: false, mode: "capture", clock: "free", showId: null, from: 0, position: 0, count: 0, resolved: false, param: null, region: null, take: null, takeShowId: null, timing: "executed", rehearsal: false };
  private recStartLive = 0;
  private recActions: RecordedAction[] = [];
  private recFull = false;
  private recResolved = new Map<string, { dimmer: Keyframe[]; colour: Keyframe[]; d: number | null; c: string | null; prevT: number }>();
  private recParams: { trackId: string; mappingId: string | null; keys: Keyframe[]; last: number | string | null; prevT: number }[] = [];
  private lastSampleAt = -Infinity;
  private retro: { beat: number; at: number; action: RecordedAction }[] = [];
  private replaceArmedAt = -Infinity;
  private discardArmedAt = -Infinity;

  /** Where the recording is now (beats on its clock). */
  private recPosition(): number {
    return this.recorder.clock === "show" ? this.transport.position : this.liveBeat - this.recStartLive;
  }

  private onLx(e: LxRecordEvent, ctx: LxRecordContext): void {
    const hex = (l: FixtureLook | undefined) => {
      if (!l) return {};
      const o: Record<string, unknown> = {};
      if (l.colour) o.colour = rgbToHex(l.colour);
      if (typeof l.dimmer === "number") o.dimmer = l.dimmer;
      if (l.params && Object.keys(l.params).length) o.params = { ...l.params };
      if (l.options && Object.keys(l.options).length) o.options = { ...l.options };
      return o;
    };
    switch (e.kind) {
      case "look":
        return this.note("look", Object.keys(e.looks), { looks: Object.fromEntries(Object.entries(e.looks).map(([id, l]) => [id, hex(l)])), fadeMs: e.fadeMs }, ctx);
      case "scene":
        return this.note("scene", e.fixtures, { sceneId: e.sceneId, fadeMs: e.fadeMs }, ctx);
      case "effectStart":
        return this.note("effectStart", e.fixtures, { effectId: e.effectId, type: e.type, settings: structuredClone(e.settings), mode: e.mode, presetId: e.presetId }, ctx);
      case "effectStop":
        return this.note("effectStop", [], { effectIds: [...e.effectIds] }, ctx);
      case "fx":
        return this.note("fx", [], { effectId: e.effectId, settings: structuredClone(e.settings) }, ctx);
      case "release":
        return this.note("override", e.fixtures ?? [], { release: true }, ctx);
    }
  }

  private onIntel(e: IntelRecordEvent): void {
    if (e.kind === "reactive") this.note("reactive", [], { mappingId: e.mappingId, enabled: e.enabled, depth: e.depth }, null);
    else this.note("director", [], { ...(e.style !== undefined ? { style: e.style } : {}), ...(e.mode !== undefined ? { mode: e.mode } : {}), ...(e.energyBias !== undefined ? { energyBias: e.energyBias } : {}) }, null);
  }

  /** Beats from now to the quantise boundary the action was scheduled for (its logical execution time). */
  private scheduledOffset(q: Quantize | null): number {
    if (!q || q === "immediate") return 0;
    const t = this.scheduler?.masterTiming() ?? null;
    const qb = quantizeBeats(q);
    if (!t || qb <= 0) return 0;
    return Math.round(t.beat / qb) * qb - t.beat;
  }

  private note(kind: RecordedAction["kind"], fixtures: string[], data: Record<string, unknown>, ctx: LxRecordContext | null): void {
    const now = this.now();
    const bpm = this.recorder.clock === "show" ? this.transport.bpm : this.bpm;
    const ago = ctx?.requestedAt !== null && ctx?.requestedAt !== undefined ? ((now - ctx.requestedAt) / 60000) * bpm : 0;
    const sched = this.scheduledOffset(ctx?.quantize ?? null);
    const source = ctx?.source ?? "ui";
    // Preview changes are only ever recorded in a rehearsal (never into the recent-performance history).
    if (ctx?.preview) {
      if (!(this.recorder.recording && this.recorder.rehearsal)) return;
    } else if (this.recorder.recording && this.recorder.rehearsal) return;
    // Bounded retrospective history (count and age), on the live clock.
    if (this.config.retroCapture && kind !== "marker" && !ctx?.preview) {
      this.retro.push({ beat: this.liveBeat, at: now, action: { at: 0, requested: -ago, scheduled: sched, kind, fixtures, data, source } });
      const cutoff = now - LIMITS.retroSeconds * 1000;
      let drop = 0;
      while (drop < this.retro.length && (this.retro.length - drop > LIMITS.retroActions || this.retro[drop].at < cutoff)) drop++;
      if (drop) this.retro.splice(0, drop);
    }
    const r = this.recorder;
    if (!r.recording || (r.mode === "automation" && kind !== "marker")) return;
    if (this.recActions.length >= LIMITS.recordedActions) {
      if (!this.recFull) {
        this.recFull = true;
        this.say(`Recording is full (${LIMITS.recordedActions} actions) — stop and save it`);
      }
      return;
    }
    const at = this.recPosition();
    this.recActions.push({ at, requested: at - ago, scheduled: at + sched, kind, fixtures, data, source });
    r.count = this.recActions.length;
    this.changed();
  }

  /** Record arm: recording starts when the show transport starts playing (press again to disarm). */
  armRecord(mode: RecordMode = this.recorder.mode): string | null {
    const r = this.recorder;
    if (r.recording) return this.say("Already recording");
    if (r.armed) {
      r.armed = false;
      this.changed();
      return null;
    }
    const why = this.checkRecord(mode, false);
    if (why) return why;
    r.armed = true;
    r.mode = mode;
    this.changed();
    return this.say("Record armed — recording starts when the show plays (output is never armed by this)");
  }

  setRecordMode(mode: RecordMode): void {
    if (this.recorder.recording) return void this.say("Stop recording before changing the mode");
    this.recorder.mode = mode;
    this.changed();
  }

  setRecordOptions(patch: Partial<Pick<RecorderState, "resolved" | "param" | "region" | "timing">>): void {
    Object.assign(this.recorder, patch);
    this.changed();
  }

  /** Validates a recording mode; `confirmReplace` = the second press for Replace. */
  private checkRecord(mode: RecordMode, confirmReplace: boolean, region?: { start: number; end: number }): string | null {
    const r = this.recorder;
    if (r.take) return this.say("Save or discard the last recording first");
    const s = this.show(this.transport.showId);
    if (mode !== "capture" && !s) return this.say("Load a show to overdub, replace or record automation (Live capture makes a new show)");
    if (mode === "replace") {
      const reg = region ?? r.region ?? (s!.loop.enabled ? { start: s!.loop.start, end: s!.loop.end } : null);
      if (!reg || reg.end <= reg.start) return this.say("Replace needs a region: set the show's loop region (or a replace region) first");
      if (!confirmReplace) {
        const now = this.now();
        if (now - this.replaceArmedAt > 3000) {
          this.replaceArmedAt = now;
          return this.say(`Replace overwrites recorded content between beats ${+reg.start.toFixed(2)} and ${+reg.end.toFixed(2)} — press again within 3 s to confirm`);
        }
      }
      this.replaceArmedAt = -Infinity;
      r.region = reg;
    }
    if (mode === "automation") {
      if (!r.param) return this.say("Choose the parameter to record first");
      const armed = s!.tracks.filter((t) => t.armed);
      if (!armed.length) return this.say("Arm a track for recording first (track record arm)");
      if (!armed.some((t) => this.availableParams(t.target).includes(r.param!))) return this.say("None of the armed tracks' fixtures support that parameter");
    }
    return null;
  }

  /**
   * Start recording. Capture works on its own clock when no show plays (or on the playing show's clock);
   * overdub / replace / automation need the loaded show playing (if it isn't, this arms recording instead).
   * Replace asks for a second press (or `confirm`) before it can overwrite anything.
   */
  startRecording(mode: RecordMode = this.recorder.mode, o: { confirm?: boolean; region?: { start: number; end: number } } = {}): string | null {
    const r = this.recorder;
    if (r.recording) return this.say("Already recording");
    const why = this.checkRecord(mode, !!o.confirm, o.region);
    if (why) return why;
    r.mode = mode;
    const tr = this.transport;
    if (mode !== "capture" && !tr.playing) {
      r.armed = true;
      this.changed();
      return this.say("Record armed — recording starts when the show plays");
    }
    this.beginRecording();
    return null;
  }

  private beginRecording(): void {
    const r = this.recorder;
    const tr = this.transport;
    const s = this.show(tr.showId);
    r.armed = false;
    r.recording = true;
    r.clock = s && tr.playing ? "show" : "free";
    r.showId = r.clock === "show" ? s!.id : null;
    this.recStartLive = this.liveBeat;
    r.from = this.recPosition();
    r.position = r.from;
    r.count = 0;
    this.recActions = [];
    this.recFull = false;
    this.recResolved.clear();
    this.recParams = [];
    this.lastSampleAt = -Infinity;
    if (r.mode === "automation" && s && r.param) {
      const p = r.param;
      const rx = autoParamMeta(p)?.cls === "reactive" ? (this.intel?.focused()?.id ?? null) : null;
      this.recParams = s.tracks.filter((t) => t.armed && this.availableParams(t.target).includes(p)).map((t) => ({ trackId: t.id, mappingId: rx, keys: [], last: null, prevT: r.from }));
    }
    this.log?.info("lighting", `Lighting recording started (${r.mode}${r.resolved ? ", resolved" : ""})`);
    this.changed();
  }

  /** Stop: the take waits to be saved (SAVE) or discarded (DISCARD, confirmed). */
  stopRecording(): string | null {
    const r = this.recorder;
    if (!r.recording) {
      if (r.armed) {
        r.armed = false;
        this.changed();
      }
      return null;
    }
    r.recording = false;
    const to = Math.max(r.from, this.recPosition());
    const resolved: Record<string, AutomationLane[]> = {};
    if (r.mode === "automation" && r.param) {
      for (const p of this.recParams) {
        if (!p.keys.length) continue;
        const lane = newAutoLane(r.param, simplifyKeyframes(p.keys).slice(0, LIMITS.keyframesPerLane));
        if (p.mappingId) lane.mappingId = p.mappingId;
        resolved[`track:${p.trackId}`] = [lane];
      }
    } else if (r.resolved) {
      for (const [fid, x] of this.recResolved) {
        const lanes: AutomationLane[] = [];
        if (x.dimmer.length) lanes.push(newAutoLane("dimmer", simplifyKeyframes(x.dimmer).slice(0, LIMITS.keyframesPerLane)));
        if (x.colour.length) lanes.push(newAutoLane("colour", x.colour.slice(0, LIMITS.keyframesPerLane)));
        if (lanes.length) resolved[`fixture:${fid}`] = lanes;
      }
    }
    const take: LightingPerformanceRecording = {
      id: newShowId("rec"),
      name: `${r.rehearsal ? "Rehearsal" : "Recording"} ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      mode: r.mode,
      createdAt: Date.now(),
      from: r.from,
      to,
      bpm: r.clock === "show" ? this.transport.bpm : this.bpm,
      actions: this.recActions,
      ...(Object.keys(resolved).length ? { resolved } : {}),
    };
    this.recActions = [];
    this.recResolved.clear();
    this.recParams = [];
    r.take = take;
    r.takeShowId = r.showId;
    r.position = to;
    const n = take.actions.length + Object.keys(resolved).length;
    this.log?.info("lighting", `Lighting recording stopped (${take.actions.length} actions)`);
    return this.say(n ? `Recorded ${take.actions.length} action(s)${take.resolved ? " + resolved lanes" : ""} — SAVE keeps it, DISCARD drops it` : "Nothing was recorded — DISCARD to clear");
  }

  /** Recording / sampling each tick: resolved capture (4 Hz) and automation recording (8 Hz); stops with the show. */
  private advanceRecorder(now: number): void {
    const r = this.recorder;
    const tr = this.transport;
    if (r.armed && !r.recording && tr.playing && this.show(tr.showId)) this.beginRecording();
    if (!r.recording) return;
    if (r.clock === "show" && (!tr.playing || tr.showId !== r.showId)) {
      // The show stopped or changed (or reached its end): the recording ends with it.
      if (!(this.holding && tr.showId === r.showId)) {
        this.stopRecording();
        return;
      }
    }
    r.position = this.recPosition();
    const every = r.mode === "automation" ? 125 : 250;
    if (now - this.lastSampleAt < every) return;
    this.lastSampleAt = now;
    const t = r.position;
    if (r.mode === "automation") this.sampleParams(t);
    else if (r.resolved) this.sampleResolved(t);
  }

  private sampleResolved(t: number): void {
    const fixtures = this.lx.fixtures().filter((f) => !f.excluded).slice(0, LIMITS.tracks);
    for (const f of fixtures) {
      const look = this.lx.lookOf(f.id, "live");
      const d = typeof look?.dimmer === "number" ? look.dimmer : null;
      const c = look?.colour ? rgbToHex(look.colour) : null;
      let x = this.recResolved.get(f.id);
      if (!x) {
        if (d === null && c === null) continue;
        this.recResolved.set(f.id, (x = { dimmer: [], colour: [], d: null, c: null, prevT: t }));
      }
      if (d !== null && (x.d === null || Math.abs(d - x.d) > 1 / 255) && x.dimmer.length < LIMITS.keyframesPerLane) {
        // Hold the old value up to the previous sample, so a step change isn't smeared across the gap.
        if (x.d !== null && x.prevT > (x.dimmer[x.dimmer.length - 1]?.t ?? -Infinity) + 1e-6) x.dimmer.push({ t: x.prevT, v: x.d, interp: "linear" });
        x.dimmer.push({ t, v: d, interp: "linear" });
        x.d = d;
      }
      if (c !== null && c !== x.c && x.colour.length < LIMITS.keyframesPerLane) {
        if (x.c !== null && x.prevT > (x.colour[x.colour.length - 1]?.t ?? -Infinity) + 1e-6) x.colour.push({ t: x.prevT, v: x.c, interp: "linear" });
        x.colour.push({ t, v: c, interp: "linear" });
        x.c = c;
      }
      x.prevT = t;
    }
  }

  private sampleParams(t: number): void {
    const s = this.show(this.recorder.showId);
    const p = this.recorder.param;
    if (!s || !p) return;
    for (const rp of this.recParams) {
      const track = s.tracks.find((x) => x.id === rp.trackId);
      if (!track) continue;
      const v = this.sampleParam(p, this.resolveTarget(track.target), rp.mappingId);
      if (v === null) continue;
      const changed = typeof v === "number" && typeof rp.last === "number" ? Math.abs(v - rp.last) > 1 / 512 : v !== rp.last;
      if (changed && rp.keys.length < LIMITS.keyframesPerLane) {
        const interp: Interp = autoParamMeta(p)?.kind === "option" ? "hold" : "linear";
        if (rp.last !== null && rp.prevT > (rp.keys[rp.keys.length - 1]?.t ?? -Infinity) + 1e-6) rp.keys.push({ t: rp.prevT, v: rp.last, interp });
        rp.keys.push({ t, v, interp });
        rp.last = v;
      }
      rp.prevT = t;
    }
  }

  /** The current value of an automatable parameter on fixtures (the performance layer's look, not raw DMX). */
  private sampleParam(p: AutoParam, ids: readonly string[], mappingId: string | null): number | string | null {
    const meta = autoParamMeta(p);
    if (!meta) return null;
    if (meta.cls === "effect" || p === "move.size") {
      if (!this.lx.focusedFx()) return null;
      if (p === "fx.intensity") return this.lx.fxValue("intensity");
      if (p === "fx.spread") return this.lx.fxValue("spread");
      if (p === "fx.phase") return this.lx.fxValue("phase");
      if (p === "move.size") return this.lx.fxValue("size");
      return null;
    }
    if (meta.cls === "director") return this.intel ? (this.intel.config.director.energyBias + 1) / 2 : null;
    if (meta.cls === "reactive") {
      const m = mappingId ? this.intel?.mapping(mappingId) : null;
      if (!m) return null;
      return p === "rx.depth" ? m.depth : m.sensitivity;
    }
    let sum = 0;
    let n = 0;
    for (const id of ids) {
      const look = this.lx.lookOf(id, "live");
      if (!look) continue;
      if (p === "dimmer") {
        if (typeof look.dimmer === "number") (sum += look.dimmer), n++;
      } else if (p === "colour") {
        if (look.colour) return rgbToHex(look.colour);
      } else if (meta.kind === "option" && meta.param) {
        const o = look.options?.[meta.param];
        if (o) return o;
      } else if (meta.param) {
        const v = look.params?.[meta.param];
        if (typeof v === "number") (sum += v), n++;
      }
    }
    return n ? sum / n : null;
  }

  /** Steps for "step" quantise: the focused pattern's resolution, else 1/16. */
  private recordStepBeats(): number {
    const p = this.focused();
    return p ? STEP_BEATS[p.resolution] : 0.25;
  }

  /**
   * Keep the take: Live capture → a new "Recorded performances" show; Overdub → new tracks in the show;
   * Replace → the region is cleared on the recorded (or armed) tracks first; Automation → the armed tracks' lane.
   * The original recording is stored with the show, so re-quantising later never loses it.
   */
  saveTake(o: { name?: string; quantise?: RecordQuantise; timing?: RecordTiming; resolved?: boolean } = {}): string | null {
    const r = this.recorder;
    const take = r.take;
    if (!take) return this.say("No recording to save");
    const named = { ...take, name: (o.name ?? take.name).slice(0, 80) };
    const opts = { quantise: o.quantise ?? this.config.recordQuantise, stepBeats: this.recordStepBeats(), timing: o.timing ?? r.timing, resolved: o.resolved ?? !!named.resolved };
    let why: string | null = null;
    if (take.mode === "automation") why = this.saveAutomationTake(named);
    else if (take.mode === "capture") why = this.saveCaptureTake(named, opts);
    else why = this.saveIntoShow(named, opts);
    if (why) return why;
    r.take = null;
    r.takeShowId = null;
    this.changed();
    return null;
  }

  private saveCaptureTake(take: LightingPerformanceRecording, opts: Omit<ConvertOptions, "maxTracks">): string | null {
    if (this.config.shows.length >= LIMITS.shows) return this.say(`At most ${LIMITS.shows} shows — delete one first`);
    const src = this.show(this.recorder.takeShowId);
    const conv = recordingToTracks(take, { ...opts, maxTracks: LIMITS.tracks });
    const duration = Math.min(LIMITS.durationBeats, Math.max(16, Math.ceil((take.to + 1e-6) / BEATS_PER_BAR) * BEATS_PER_BAR));
    const base: Partial<LightingShow> = src
      ? { mode: src.mode, tempo: { ...src.tempo }, trackRef: src.trackRef, trackTitle: src.trackTitle, follow: src.follow }
      : { mode: "standalone", tempo: { source: "fixed", bpm: Math.round(take.bpm * 100) / 100 } };
    const show = newShow({ ...base, name: `${take.name.startsWith("Rehearsal") ? "Rehearsal" : "Recorded performance"} ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, category: "recorded", duration: Math.max(duration, src?.duration ?? 0), tracks: conv.tracks, markers: conv.markers.sort((a, b) => a.t - b.t), recordings: [take] }, 0);
    this.commit({ ...this.config, shows: [...this.config.shows, show] }, "Save recording");
    if (conv.dropped) this.say(`${conv.dropped} recorded clip(s) / track(s) didn't fit the show's limits and were left out`);
    this.say(`Saved as "${show.name}" (${conv.tracks.length} track(s)) in Recorded performances`);
    return null;
  }

  private saveIntoShow(take: LightingPerformanceRecording, opts: Omit<ConvertOptions, "maxTracks">): string | null {
    const s = this.show(this.recorder.takeShowId);
    if (!s) return this.say("The show this was recorded into no longer exists — discard it, or Live capture again");
    let rec = take;
    const region = take.mode === "replace" ? this.recorder.region : null;
    if (region) {
      // Only what was played inside the region replaces it.
      rec = { ...take, from: Math.max(take.from, region.start), to: Math.min(take.to, region.end), actions: take.actions.filter((a) => a.at >= region.start - 1e-6 && a.at < region.end) };
    }
    const conv = recordingToTracks(rec, { ...opts, maxTracks: LIMITS.tracks - s.tracks.length, colourIndex: s.tracks.length });
    const top = s.tracks.reduce((m, t) => Math.max(m, t.priority), 0);
    conv.tracks.forEach((t, i) => (t.priority = top + 1 + i));
    this.editShow(
      s.id,
      (x) => {
        let tracks = x.tracks;
        if (region) {
          const armed = x.tracks.some((t) => t.armed);
          tracks = tracks.map((t) => (armed ? t.armed : t.clips.length > 0 && t.clips.every((c) => c.fromRecording)) ? clearRegion(t, region.start, region.end) : t);
        }
        const recordings = [...x.recordings, rec].slice(-LIMITS.recordings);
        return { ...x, tracks: [...tracks, ...conv.tracks], markers: [...x.markers, ...conv.markers].slice(0, LIMITS.markers).sort((a, b) => a.t - b.t), recordings, duration: Math.max(x.duration, Math.min(LIMITS.durationBeats, Math.ceil(rec.to / BEATS_PER_BAR) * BEATS_PER_BAR)) };
      },
      take.mode === "replace" ? "Replace recording" : "Overdub recording",
    );
    if (conv.dropped) this.say(`${conv.dropped} recorded clip(s) / track(s) didn't fit the show's ${LIMITS.tracks}-track limit and were left out`);
    return null;
  }

  private saveAutomationTake(take: LightingPerformanceRecording): string | null {
    const s = this.show(this.recorder.takeShowId);
    if (!s) return this.say("The show this was recorded into no longer exists");
    const entries = Object.entries(take.resolved ?? {});
    if (!entries.length) return this.say("No parameter changes were recorded — DISCARD to clear");
    this.editShow(
      s.id,
      (x) => ({
        ...x,
        tracks: x.tracks.map((t) => {
          const lanes = take.resolved?.[`track:${t.id}`];
          if (!lanes?.length) return t;
          let next = t.lanes;
          for (const rec of lanes) {
            const i = next.findIndex((l) => l.param === rec.param && (l.mappingId ?? null) === (rec.mappingId ?? null));
            // Keyframes inside the recorded span are replaced; the rest of the lane stays.
            const kept = i >= 0 ? next[i].keyframes.filter((k) => k.t < take.from - 1e-6 || k.t > take.to + 1e-6) : [];
            const merged = [...kept, ...rec.keyframes].sort((a, b) => a.t - b.t).slice(0, LIMITS.keyframesPerLane);
            if (i >= 0) next = next.map((l, j) => (j === i ? { ...l, keyframes: merged } : l));
            else if (next.length < LIMITS.lanesPerTrack) next = [...next, { ...rec, keyframes: merged }];
          }
          return { ...t, lanes: next };
        }),
        recordings: [...x.recordings, take].slice(-LIMITS.recordings),
      }),
      "Record automation",
    );
    return null;
  }

  /** Drop the take: the first press arms (3 s), the second confirms. */
  discardTake(confirm = false): string | null {
    if (!this.recorder.take) return this.say("No recording to discard");
    const now = this.now();
    if (!confirm && now - this.discardArmedAt > 3000) {
      this.discardArmedAt = now;
      return this.say("Press DISCARD again within 3 s to drop this recording");
    }
    this.discardArmedAt = -Infinity;
    this.recorder.take = null;
    this.recorder.takeShowId = null;
    this.changed();
    return this.say("Recording discarded");
  }

  discardArmed(): boolean {
    return this.now() - this.discardArmedAt <= 3000;
  }

  replaceArmed(): boolean {
    return this.now() - this.replaceArmedAt <= 3000;
  }

  /** Rebuild the tracks made from a stored recording with another quantise / timing (the recording is untouched). */
  requantiseRecording(showId: string, recordingId: string, quantise: RecordQuantise, timing: RecordTiming = "executed"): string | null {
    const s = this.show(showId);
    const rec = s?.recordings.find((x) => x.id === recordingId);
    if (!s || !rec) return this.say("That recording no longer exists");
    if (rec.mode === "automation") return this.say("Automation recordings are keyframes already — edit the lane instead");
    const generated = (t: LightingTrack) => t.clips.length > 0 && t.clips.every((c) => c.fromRecording === recordingId);
    const keep = s.tracks.filter((t) => !generated(t));
    const conv = recordingToTracks(rec, { quantise, stepBeats: this.recordStepBeats(), timing, resolved: !!rec.resolved, maxTracks: LIMITS.tracks - keep.length, colourIndex: keep.length });
    const top = keep.reduce((m, t) => Math.max(m, t.priority), 0);
    conv.tracks.forEach((t, i) => (t.priority = top + 1 + i));
    return this.editShow(showId, (x) => ({ ...x, tracks: [...x.tracks.filter((t) => !generated(t)), ...conv.tracks] }), `Re-quantise recording (${quantise})`);
  }

  /** "Capture recent performance": the last `seconds` of the bounded history become a take (save / discard it). */
  captureRecent(seconds = 60): string | null {
    const r = this.recorder;
    if (r.recording) return this.say("Stop recording first");
    if (r.take) return this.say("Save or discard the last recording first");
    if (!this.config.retroCapture) return this.say("Recent-performance history is off (Show Studio settings)");
    const cutoff = this.now() - Math.min(LIMITS.retroSeconds, Math.max(1, seconds)) * 1000;
    const items = this.retro.filter((x) => x.at >= cutoff);
    if (!items.length) return this.say("Nothing played recently to capture");
    const first = items[0].beat;
    const actions: RecordedAction[] = items.map((x) => {
      const at = x.beat - first;
      return { ...x.action, at, requested: at + x.action.requested, scheduled: at + (x.action.scheduled ?? 0) };
    });
    const to = Math.max(this.liveBeat - first, actions[actions.length - 1].at + 1);
    r.take = { id: newShowId("rec"), name: `Recent performance ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, mode: "capture", createdAt: Date.now(), from: 0, to, bpm: this.bpm, actions };
    r.takeShowId = null;
    this.changed();
    return this.say(`Captured ${actions.length} recent action(s) — SAVE keeps them as a new show, DISCARD drops them`);
  }

  retroCount(): number {
    return this.retro.length;
  }

  /** Insert a marker: into the recording while recording, else into the loaded show at its position. */
  insertMarker(label = "Marker"): string | null {
    if (this.recorder.recording) {
      const at = this.recPosition();
      this.recActions.push({ at, requested: at, scheduled: at, kind: "marker", fixtures: [], data: { label }, source: "ui" });
      this.recorder.count = this.recActions.length;
      this.changed();
      return null;
    }
    const s = this.show(this.transport.showId);
    if (!s) return this.say("Load a show first");
    return this.addMarker(s.id, this.transport.position, label) ? null : "Couldn't add the marker";
  }

  /** Track record arm (runtime only — never saved, never arms output). */
  toggleTrackArm(showId: string, trackId: string): string | null {
    const t = this.show(showId)?.tracks.find((x) => x.id === trackId);
    if (!t) return this.say("That track no longer exists");
    return this.setTrack(showId, trackId, { armed: !t.armed });
  }

  // ───────────── Phase L4C: Show Performance ─────────────

  /** Shows in library order for the Show Performance pads. */
  performanceShows(): readonly LightingShow[] {
    return this.config.shows.filter((s) => s.category !== "template");
  }

  /** Markers of the loaded show around the position: current section (index) and the queued jump. */
  currentSection(): { show: LightingShow; index: number } | null {
    const s = this.show(this.transport.showId);
    if (!s || !s.markers.length) return null;
    let index = -1;
    for (let i = 0; i < s.markers.length; i++) if (s.markers[i].t <= this.transport.position + 1e-6) index = i;
    return { show: s, index };
  }

  queuedSection(): string | null {
    const a = this.scheduler?.queued("lighting:showjump:", true);
    return a ? a.key.slice("lighting:showjump:".length) : null;
  }

  /** Next / previous section (marker), at the next bar of the master deck (cancellable; immediate with no timing). */
  stepSection(dir: 1 | -1, o: LaunchOpts = {}): string | null {
    const cur = this.currentSection();
    if (!cur) return this.say("This show has no markers or sections — add some (or import the track's sections)");
    if (this.transport.clock === "track" && this.transport.playing) return this.say("A track show follows its deck — move on the deck instead");
    const i = dir > 0 ? cur.index + 1 : Math.max(0, cur.index - (this.transport.position - (cur.show.markers[cur.index]?.t ?? 0) > 1 ? 0 : 1));
    const m = cur.show.markers[i];
    if (!m) return this.say(dir > 0 ? "Already in the last section" : "Already at the first section");
    return this.queueJump(cur.show.id, m.id, o);
  }

  /** Jump to a marker at the launch timing (bar by default). Pressing again while queued cancels. */
  queueJump(showId: string, markerId: string, o: LaunchOpts = {}): string | null {
    const key = `lighting:showjump:${markerId}`;
    const queued = this.scheduler?.queued(key);
    if (queued) {
      this.scheduler!.cancel(queued.id, "Cancelled (pressed again)");
      this.changed();
      return null;
    }
    const validate = () => (this.show(showId)?.markers.some((m) => m.id === markerId) ? null : "that marker was deleted");
    return this.schedule(key, "lighting:showjump", "Show section", o.quantize ?? (this.transport.playing ? "1bar" : "immediate"), o, () => null, () => {
      const bad = validate();
      return bad ? this.say(`Section jump: ${bad}`) : this.jumpToMarker(showId, markerId);
    });
  }

  /** Loop the current section (or release the loop). */
  loopCurrentSection(on: boolean): string | null {
    const s = this.show(this.transport.showId);
    if (!s) return this.say("Load a show first");
    if (!on) return s.loop.enabled ? this.setLoopRegion(s.id, { enabled: false }) : null;
    const cur = this.currentSection();
    if (!cur || cur.index < 0) return this.say("No section here — add markers first");
    return this.loopSection(s.id, cur.show.markers[cur.index].id);
  }

  restartShow(): string | null {
    const s = this.show(this.transport.showId);
    if (!s) return this.say("Load a show first");
    if (this.transport.clock === "track" && this.transport.playing) return this.say("A track show follows its deck — it restarts with the track");
    this.seek(s.loop.enabled ? s.loop.start : 0);
    return this.play();
  }

  // ───────────── Phase L4D: catalogue actions (MIDI Learn, keyboard, custom controller mappings) ─────────────

  /**
   * Show Studio actions on the shared bus (src/core/actions.ts "Lighting shows" … "Lighting recorder"). The show
   * transport here is the lighting show's own — it never starts, stops or seeks a DJ deck — and nothing here arms
   * output, releases blackout or changes safety settings.
   */
  registerBusActions(bus: { handle(action: string, fn: (v: number) => void): void }): void {
    const press = (fn: () => unknown) => (v: number) => {
      if (v <= 0) return;
      fn(); // ShowStudio methods already report why a press can't run
    };
    const loaded = () => this.show(this.transport.showId);
    // Shows
    bus.handle("lighting.show.play", press(() => (this.transport.playing ? (this.pause(), null) : this.play())));
    bus.handle("lighting.show.stop", press(() => this.stop()));
    bus.handle("lighting.show.restart", press(() => this.restartShow()));
    bus.handle("lighting.show.section.next", press(() => this.stepSection(1, { source: "midi" })));
    bus.handle("lighting.show.section.prev", press(() => this.stepSection(-1, { source: "midi" })));
    bus.handle("lighting.show.loop", press(() => this.loopCurrentSection(!loaded()?.loop.enabled)));
    bus.handle("lighting.show.preview", press(() => this.setTarget(this.transport.target === "preview" ? "live" : "preview")));
    bus.handle("lighting.show.golive", press(() => this.goLive()));
    for (let n = 1; n <= SHOW_ACTION_SLOTS; n++)
      bus.handle(`lighting.show${n}`, press(() => {
        const s = this.performanceShows()[n - 1];
        if (!s) return this.say(`No show in slot ${n} — create shows in Lighting → Show Studio`);
        if (this.transport.showId !== s.id) this.load(s.id, { target: this.transport.target });
        this.focusLauncher({ showId: s.id });
        return null;
      }));
    // Patterns
    for (let n = 1; n <= SHOW_ACTION_SLOTS; n++)
      bus.handle(`lighting.pattern${n}`, press(() => {
        const p = this.patternBySlot(n);
        return p ? this.launchPattern(p.id, { source: "midi" }) : this.say(`Empty pattern pad ${n}`);
      }));
    bus.handle("lighting.pattern.stop.all", press(() => this.stopPatterns()));
    bus.handle("lighting.pattern.intensity", (v) => this.setLiveIntensity(Math.max(0.05, Math.min(1, v))));
    // Step sequencer (the focused pattern)
    bus.handle("lighting.sequencer.page.next", press(() => this.stepPage(1)));
    bus.handle("lighting.sequencer.page.prev", press(() => this.stepPage(-1)));
    bus.handle("lighting.sequencer.play", press(() => (this.seq.patternId ? this.launchPattern(this.seq.patternId, { source: "midi" }) : this.say("Focus a pattern first (Show Studio → Sequencer)"))));
    bus.handle("lighting.sequencer.undo", press(() => this.undo()));
    bus.handle("lighting.sequencer.redo", press(() => this.redo()));
    // Clip launcher
    for (let n = 1; n <= 8; n++) bus.handle(`lighting.clip.row${n}`, press(() => this.launchRow(n - 1, { source: "midi" })));
    bus.handle("lighting.clip.stop.all", press(() => this.stopAllClips()));
    bus.handle("lighting.clip.rows.up", press(() => this.stepLauncherBank("row", -1)));
    bus.handle("lighting.clip.rows.down", press(() => this.stepLauncherBank("row", 1)));
    bus.handle("lighting.clip.tracks.left", press(() => this.stepLauncherBank("col", -1)));
    bus.handle("lighting.clip.tracks.right", press(() => this.stepLauncherBank("col", 1)));
    bus.handle("lighting.clip.rehearse", press(() => this.setLauncherTarget(this.launcherTarget === "preview" ? "live" : "preview")));
    // Automation (the focused lane)
    bus.handle("lighting.automation.page.next", press(() => this.focusAuto({ page: this.autoFocus.page + 1 })));
    bus.handle("lighting.automation.page.prev", press(() => this.focusAuto({ page: Math.max(0, this.autoFocus.page - 1) })));
    bus.handle("lighting.automation.clear", press(() => this.autoClear()));
    // Recorder (semantic lighting actions only; independent of DJ audio recording)
    bus.handle("lighting.recording.arm", press(() => this.armRecord()));
    for (const m of ["capture", "overdub", "replace", "automation"] as const) bus.handle(`lighting.recording.${m}`, press(() => (this.recorder.recording ? this.stopRecording() : this.startRecording(m))));
    bus.handle("lighting.recording.stop", press(() => this.stopRecording()));
    bus.handle("lighting.recording.recent", press(() => this.captureRecent(60)));
    bus.handle("lighting.recording.marker", press(() => this.insertMarker()));
    bus.handle("lighting.recording.save", press(() => this.saveTake()));
    bus.handle("lighting.recording.discard", press(() => this.discardTake()));
  }

  // ───────────── Phase L4D: show library ─────────────

  /** What exists on this rig, by id → name (missing-resource checks, export names, import suggestions). */
  resourceEnv(): ResourceEnv {
    const lx = this.lx;
    const intel = this.intel;
    return {
      scenes: new Map(lx.scenes().map((s) => [s.id, s.name])),
      effectPresets: new Map(lx.effectPresets().map((p) => [p.id, p.name])),
      positionPresets: new Map(lx.positionPresets().map((p) => [p.id, p.name])),
      patterns: new Map(this.config.patterns.map((p) => [p.id, p.name])),
      mappings: new Map((intel?.mappings() ?? []).map((m) => [m.id, m.name])),
      styles: new Map((intel?.styles() ?? BUILT_IN_STYLES).map((s) => [s.id, s.name])),
      groups: new Map([[ALL_GROUP, "All fixtures"] as const, ...lx.groups().map((g) => [g.id, g.name] as const)]),
      fixtures: new Map(lx.fixtures().map((f) => [f.id, f.name])),
    };
  }

  /** Fixture support as documented by the patched definitions (never guessed). */
  capabilityEnv(): CapabilityEnv {
    const lx = this.lx;
    return {
      supports: (id, cap) => {
        const f = lx.fixture(id);
        if (!f || f.excluded) return false;
        if (cap === "dimmer") return f.canDim;
        if (cap === "colour") return f.canColour || !!lx.wheelColours(f);
        if (cap === "position") return !!lx.paramOf(f, "pan") && lx.moveReason(f) === null;
        return !!lx.paramOf(f, cap.slice(6) as ParamId);
      },
    };
  }

  /** References a show has that don't exist here — clips are kept and flagged, never removed silently. */
  missingResources(showId: string): ResourceRef[] {
    const s = this.show(showId);
    return s ? missingResources(s, this.resourceEnv(), this.config.patterns) : [];
  }

  /** L5B: does a Director style exist (built-in or the user's)? */
  styleExists(id: string): boolean {
    return this.intel ? this.intel.styles().some((s) => s.id === id) : BUILT_IN_STYLES.some((s) => s.id === id);
  }

  /** L5B: reactive mappings currently switched on (a transition may scale their depth, never switch one on). */
  enabledMappingIds(): string[] {
    return this.intel ? this.intel.config.mappings.filter((m) => m.enabled).map((m) => m.id) : [];
  }

  /** A track's needs against its current fixtures: ok / partial (named) / none. */
  trackCompatibility(showId: string, trackId: string): Compatibility[] {
    const s = this.show(showId);
    const t = s?.tracks.find((x) => x.id === trackId);
    if (!s || !t) return [];
    return compatibility(this.resolveTarget(t.target), trackCapabilities(t, s.slots.filter((x) => x.trackId === t.id).map((x) => x.clip)), this.capabilityEnv());
  }

  /** Library search: name / description / tags / associated track title, optionally by category and tag. */
  findShows(q: { text?: string; category?: ShowCategory | null; tag?: string | null } = {}): LightingShow[] {
    const text = (q.text ?? "").trim().toLowerCase();
    return this.config.shows.filter((s) => {
      if (q.category && s.category !== q.category) return false;
      if (q.tag && !s.tags.includes(q.tag)) return false;
      if (!text) return true;
      return [s.name, s.description, s.trackTitle ?? "", ...s.tags].some((x) => x.toLowerCase().includes(text));
    });
  }

  allTags(): string[] {
    return [...new Set(this.config.shows.flatMap((s) => s.tags))].sort();
  }

  setTags(showId: string, tags: string[]): string | null {
    const clean = [...new Set(tags.map((t) => t.trim().slice(0, 32)).filter(Boolean))].slice(0, 16);
    return this.setShowProps(showId, { tags: clean });
  }

  /** Save as: a copy under a new name (the original is unchanged). */
  saveShowAs(showId: string, name: string): LightingShow | null {
    const d = this.duplicateShow(showId);
    if (d) this.renameShow(d.id, name);
    return d ? this.show(d.id) : null;
  }

  /** Associate a show with a library track (it becomes a track-synchronised show for it). */
  associateTrack(showId: string, track: { ref: string; title: string | null } | null): string | null {
    return this.editShow(showId, (s) => ({ ...s, trackRef: track?.ref ?? null, trackTitle: track?.title ?? null, ...(track ? { mode: "track" as const, category: s.category === "standalone" ? ("track" as const) : s.category } : {}) }), track ? "Associate with track" : "Remove track association");
  }

  /** Built-in templates plus your own (shows saved as templates). */
  templates(): { id: string; name: string; description: string; builtIn: boolean; shows: string[] }[] {
    return [...SHOW_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, builtIn: true, shows: t.shows })), ...this.config.shows.filter((s) => s.category === "template").map((s) => ({ id: s.id, name: s.name, description: s.description, builtIn: false, shows: [] }))];
  }

  /** A new show from a template (built-in or yours). Built-in templates drive nothing until their roles are remapped. */
  createFromTemplate(templateId: string, name?: string): LightingShow | null {
    if (this.config.shows.length >= LIMITS.shows) return (this.say(`At most ${LIMITS.shows} shows — delete one first`), null);
    const built = showTemplate(templateId);
    if (built) {
      const { show, patterns } = built.build();
      if (this.config.patterns.length + patterns.length > LIMITS.patterns) return (this.say(`At most ${LIMITS.patterns} patterns — delete some first`), null);
      const s = { ...show, name: (name ?? show.name).slice(0, 80) };
      this.commit({ ...this.config, shows: [...this.config.shows, s], patterns: [...this.config.patterns, ...patterns] }, `New show from template "${built.name}"`);
      this.say(`"${s.name}" created — map its roles to your fixture groups (Remap) to make it drive your rig`);
      return s;
    }
    const own = this.show(templateId);
    if (!own || own.category !== "template") return (this.say("That template no longer exists"), null);
    const d = duplicateShow(own);
    const s = { ...d, name: (name ?? own.name).slice(0, 80), category: (own.mode === "track" ? "track" : own.mode === "live" ? "live" : "standalone") as ShowCategory };
    this.commit({ ...this.config, shows: [...this.config.shows, s] }, `New show from template "${own.name}"`);
    return s;
  }

  /** Save a copy of a show as a template (recordings aren't copied). */
  saveAsTemplate(showId: string, name?: string): LightingShow | null {
    const s = this.show(showId);
    if (!s) return (this.say("That show no longer exists"), null);
    if (this.config.shows.length >= LIMITS.shows) return (this.say(`At most ${LIMITS.shows} shows — delete one first`), null);
    const d = { ...duplicateShow(s), name: (name ?? `${s.name} template`).slice(0, 80), category: "template" as const, recordings: [], trackRef: null, trackTitle: null };
    this.commit({ ...this.config, shows: [...this.config.shows, d] }, "Save as template");
    return d;
  }

  /**
   * Re-target a show for this rig: groups by id or tracks by logical role. Reports partial / incompatible tracks
   * (e.g. movement mapped to static PARs) — nothing is invented, and incompatible clips simply drive nothing.
   */
  remapShow(showId: string, map: { groups?: Record<string, string[]>; roles?: Record<string, string[]> }): { error: string | null; issues: string[] } {
    const s = this.show(showId);
    if (!s) return { error: this.say("That show no longer exists"), issues: [] };
    const known = new Set([ALL_GROUP, ...this.lx.groups().map((g) => g.id)]);
    const bad = [...Object.values(map.groups ?? {}), ...Object.values(map.roles ?? {})].flat().filter((g) => !known.has(g));
    if (bad.length) return { error: this.say("Remap to existing fixture groups only"), issues: [] };
    const next = remapShow(s, map);
    if (next !== s) this.editShow(showId, () => next, "Remap fixture groups");
    // Template patterns arrive with lanes that drive nothing: on a role that was just mapped, spread a pattern's
    // EMPTY lanes over the role's fixtures in patch order (lane 1 → 1st fixture, cycling). Lanes you've targeted
    // are never touched; edit any lane in the Sequencer.
    for (const t of next.tracks) {
      if (!t.role || !map.roles?.[t.role]?.length) continue;
      const fixtures = this.resolveTarget(t.target);
      if (!fixtures.length) continue;
      const ids = new Set([...t.clips, ...next.slots.filter((x) => x.trackId === t.id).map((x) => x.clip)].flatMap((c) => (c.data.kind === "pattern" ? [c.data.patternId] : [])));
      for (const pid of ids) {
        const p = this.pattern(pid);
        if (!p || !p.lanes.some((l) => !l.target.groups.length && !l.target.fixtures.length)) continue;
        this.editPattern(pid, (q) => ({ ...q, lanes: q.lanes.map((l, i) => (l.target.groups.length || l.target.fixtures.length ? l : { ...l, target: { groups: [], fixtures: [fixtures[i % fixtures.length]] } })) }), "Map pattern lanes to fixtures");
      }
    }
    const issues: string[] = [];
    for (const t of next.tracks) {
      for (const c of this.trackCompatibility(showId, t.id)) {
        if (c.status === "none") issues.push(`${t.name}: none of its ${c.total} fixture(s) support ${capabilityLabel(c.cap)}`);
        else if (c.status === "partial") issues.push(`${t.name}: only ${c.supported} of ${c.total} fixtures support ${capabilityLabel(c.cap)}`);
      }
    }
    return { error: null, issues };
  }

  /** Portable export (versioned JSON). Optional copies of the scenes and effect presets the shows use. */
  exportShows(showIds: readonly string[], o: { includeResources?: boolean } = {}): string | null {
    const shows = showIds.map((id) => this.show(id)).filter((s): s is LightingShow => !!s && !s.id.startsWith("preview:"));
    if (!shows.length) return (this.say("Choose at least one show to export"), null);
    const env = { ...this.resourceEnv(), sceneData: this.lx.scenes(), presetData: this.lx.effectPresets() };
    return JSON.stringify(buildExport(shows, this.config.patterns, env, { includeResources: o.includeResources }), null, 1);
  }

  /** Validate an export before importing (schema, references, conflicts, groups, capabilities). Changes nothing. */
  analyseImport(text: string): ImportAnalysis {
    return analyseImport(text, this.resourceEnv(), { shows: this.config.shows, patterns: this.config.patterns });
  }

  /**
   * Import with the user's decisions. Existing shows, patterns, scenes and presets are never overwritten; included
   * scenes / presets missing here are added on free pads. Imported shows are not loaded, played, preferred for a
   * track or record-armed — and nothing here arms output or changes fixture patch addresses.
   */
  importShows(a: ImportAnalysis, d: ImportDecisions, o: { includeResources?: boolean } = {}): { error: string | null; imported: string[]; skipped: string[] } {
    if (!a.pkg || a.errors.length) return { error: this.say(a.errors[0] ?? "Nothing to import"), imported: [], skipped: [] };
    const known = new Set([ALL_GROUP, ...this.lx.groups().map((g) => g.id)]);
    if (Object.values(d.groupMap).flat().some((g) => !known.has(g))) return { error: this.say("Map imported groups to existing fixture groups only"), imported: [], skipped: [] };
    const res = applyImport(a.pkg, a, d);
    if (this.config.shows.length + res.shows.length > LIMITS.shows) return { error: this.say(`That would pass the ${LIMITS.shows}-show limit — delete some shows first`), imported: [], skipped: [] };
    if (this.config.patterns.length + res.patterns.length > LIMITS.patterns) return { error: this.say(`That would pass the ${LIMITS.patterns}-pattern limit`), imported: [], skipped: [] };
    const skipped = [...res.skipped];
    if (o.includeResources) {
      // Only copies that don't exist here, on free pads; never replacing anything of yours.
      const usedScene = new Set(this.lx.scenes().map((s) => s.slot));
      for (const sc of a.pkg.resources.scenes) {
        if (this.lx.scenes().some((x) => x.id === sc.id)) continue;
        let slot = 1;
        while (usedScene.has(slot) && slot <= 128) slot++;
        if (slot > 128) {
          skipped.push(`Scene "${sc.name}" (no free scene pad)`);
          continue;
        }
        usedScene.add(slot);
        const why = this.lx.saveScene({ ...structuredClone(sc), slot });
        if (why) skipped.push(`Scene "${sc.name}" (${why})`);
      }
      const usedPreset = new Set(this.lx.effectPresets().map((p) => p.slot));
      for (const p of a.pkg.resources.effectPresets) {
        if (this.lx.effectPresets().some((x) => x.id === p.id)) continue;
        let slot = 1;
        while (usedPreset.has(slot) && slot <= 64) slot++;
        if (slot > 64) {
          skipped.push(`Effect preset "${p.name}" (no free preset pad)`);
          continue;
        }
        usedPreset.add(slot);
        const why = this.lx.saveEffectPreset({ ...structuredClone(p), slot });
        if (why) skipped.push(`Effect preset "${p.name}" (${why})`);
      }
    }
    const shows = res.shows.map((s) => sanitiseShow(s)).filter((s): s is LightingShow => !!s);
    this.commit({ ...this.config, shows: [...this.config.shows, ...shows], patterns: [...this.config.patterns, ...res.patterns] }, `Import ${shows.length} show(s)`);
    const missing = shows.reduce((n, s) => n + this.missingResources(s.id).filter((r) => r.kind !== "group" && r.kind !== "fixture").length, 0);
    this.say(`Imported ${shows.length} show(s)${missing ? ` — ${missing} missing resource(s) are flagged in the library` : ""}. Nothing plays until you play it.`);
    return { error: null, imported: shows.map((s) => s.id), skipped };
  }

  // ───────────── Phase L4D: preview and rehearsal ─────────────

  /** A temporary show for previewing one clip / pattern (never saved; only ever on the preview target). */
  private transient: LightingShow | null = null;
  /** Where launched clips are heard: live, or rehearsed in the isolated preview. */
  launcherTarget: "live" | "preview" = "live";

  /** Hear a single clip in the isolated preview (looped over its length, on its track's fixtures). */
  previewClip(showId: string, ref: ClipRef): string | null {
    const s = this.show(showId);
    const t = s?.tracks.find((x) => x.id === ref.trackId);
    const c = s ? this.clipOf(showId, ref) : null;
    if (!s || !t || !c) return this.say("That clip no longer exists");
    const len = Math.max(1, c.length);
    const clip = { ...structuredClone(c), start: 0, end: "release" as const };
    this.lx.setPreview(true);
    this.transient = { ...newShow({ id: `preview:${c.id}`, name: `Preview: ${c.name}`, tempo: { ...s.tempo }, duration: len, tracks: [{ ...structuredClone(t), clips: [clip], lanes: [] }], loop: { enabled: true, start: 0, end: len } }, 0) };
    this.load(this.transient.id, { target: "preview" });
    return this.play();
  }

  /** Hear a step pattern in the isolated preview (its lanes drive their own fixtures). */
  previewPattern(patternId: string): string | null {
    const p = this.pattern(patternId);
    if (!p) return this.say("That pattern no longer exists");
    const len = Math.max(1, patternBeats(p));
    const track = newTrack(0, { id: "preview-pattern", name: p.name, target: mkTarget([ALL_GROUP]), clips: [newClip("pattern", 0, len, { data: { kind: "pattern", patternId, intensity: 1, speed: 1 } })] });
    this.lx.setPreview(true);
    this.transient = newShow({ id: `preview:${patternId}`, name: `Preview: ${p.name}`, duration: len, tracks: [track], loop: { enabled: true, start: 0, end: len } }, 0);
    this.load(this.transient.id, { target: "preview" });
    return this.play();
  }

  /** Rehearse a musical section of a show in the isolated preview (from its marker). */
  previewSection(showId: string, markerId: string): string | null {
    const r = this.sectionRange(showId, markerId);
    if (!r) return this.say("That marker no longer exists");
    this.lx.setPreview(true);
    const why = this.load(showId, { target: "preview" });
    if (why) return why;
    this.seek(r.start);
    return this.play();
  }

  /** Rehearse clip launching in the preview (or back to live). Launched clips move with it. */
  setLauncherTarget(target: "live" | "preview"): void {
    if (target === "preview") this.lx.setPreview(true);
    this.launcherTarget = target;
    this.dirty = true;
    this.changed();
  }

  /** The explicit go-live step: the transport (and the launcher) switch from preview to the live output. */
  goLive(): void {
    if (this.transport.showId?.startsWith("preview:")) return void this.say("A clip / pattern preview can't go live — play the show itself");
    this.transport.target = "live";
    this.launcherTarget = "live";
    this.dirty = true;
    this.changed();
    this.log?.info("lighting", "Lighting show: preview → live (explicit go-live)");
  }

  /** Rehearsal: record what you do in the lighting preview (takes are named as rehearsals). */
  setRehearsal(on: boolean): void {
    if (this.recorder.recording) return void this.say("Stop recording before switching rehearsal");
    this.recorder.rehearsal = on;
    this.changed();
  }

  // ───────────── Phase L4B: Lighting Automation profile focus ─────────────

  /** What the Automation profile edits: show (default: the transport's), track, lane, column resolution and page. */
  readonly autoFocus: { showId: string | null; trackId: string | null; laneId: string | null; res: number; page: number; removeMode: boolean; clearArmedAt: number } = { showId: null, trackId: null, laneId: null, res: 1, page: 0, removeMode: false, clearArmedAt: -Infinity };

  /** The focused show / track / lane (falls back to the loaded show, its first track, that track's first lane). */
  autoTarget(): { show: LightingShow; track: LightingTrack | null; lane: AutomationLane | null } | null {
    const f = this.autoFocus;
    const show = this.show(f.showId) ?? this.show(this.transport.showId) ?? this.config.shows[0] ?? null;
    if (!show) return null;
    const track = show.tracks.find((t) => t.id === f.trackId) ?? show.tracks[0] ?? null;
    const lane = track?.lanes.find((l) => l.id === f.laneId) ?? track?.lanes[0] ?? null;
    return { show, track, lane };
  }

  focusAuto(patch: Partial<Pick<ShowStudio["autoFocus"], "showId" | "trackId" | "laneId" | "res" | "page" | "removeMode">>): void {
    Object.assign(this.autoFocus, patch);
    if (patch.trackId !== undefined && patch.laneId === undefined) this.autoFocus.laneId = null;
    this.changed();
  }

  /** Show time of a grid column (columns are `res` beats apart; 8 per page). */
  autoColumnTime(col: number): number {
    return (this.autoFocus.page * 8 + col) * this.autoFocus.res;
  }

  /** The value a grid row stands for on the focused lane (row 0 = top). Colour lanes: 8 colours; option lanes: documented options. */
  autoRowValue(row: number): number | string | null {
    const t = this.autoTarget();
    const lane = t?.lane;
    if (!t?.track || !lane) return null;
    const meta = autoParamMeta(lane.param);
    if (meta?.kind === "colour") return AUTO_COLOURS[row] ?? null;
    if (meta?.kind === "option") return this.optionsFor(t.track.target, lane.param)[row] ?? null;
    return (7 - row) / 7;
  }

  /** Row nearest the lane's value at a column (for the LEDs), or -1. */
  autoValueRow(col: number): number {
    const t = this.autoTarget();
    if (!t?.track || !t.lane) return -1;
    const v = sampleLane(t.lane, this.autoColumnTime(col));
    if (v === null) return -1;
    if (typeof v === "number") return 7 - Math.round(clamp01(v) * 7);
    for (let r = 0; r < 8; r++) if (this.autoRowValue(r) === v) return r;
    return -1;
  }

  /** A keyframe exactly on a column? */
  autoHasKey(col: number): boolean {
    const lane = this.autoTarget()?.lane;
    const t = this.autoColumnTime(col);
    return !!lane?.keyframes.some((k) => Math.abs(k.t - t) < 1 / 64);
  }

  /**
   * Press on the automation grid: set a keyframe at the column to the row's value (remove mode: delete the
   * column's keyframe). `fine`: move the existing value one small step towards the row instead.
   */
  autoCell(col: number, row: number, fine = false): string | null {
    const t = this.autoTarget();
    if (!t) return this.say("Create a show first (Lighting → Show Studio)");
    if (!t.track) return this.say("This show has no tracks");
    if (!t.lane) return this.say("Add an automation lane first (page 2, parameter row)");
    const time = this.autoColumnTime(col);
    if (time > t.show.duration + 1e-9) return this.say("Past the show's end");
    if (this.autoFocus.removeMode) return this.deleteKeyframe(t.show.id, t.track.id, t.lane.id, time);
    let v = this.autoRowValue(row);
    if (v === null) return this.say("No value on that row for this lane");
    if (fine && typeof v === "number") {
      const cur = sampleLane(t.lane, time);
      const from = typeof cur === "number" ? cur : v;
      v = clamp01(from + Math.sign(v - from) * (1 / 32));
    }
    return this.setKeyframe(t.show.id, t.track.id, t.lane.id, { t: time, v });
  }

  /** Clear the focused lane: the first press arms (3 s), the second confirms. */
  autoClear(): string | null {
    const t = this.autoTarget();
    if (!t?.track || !t.lane) return this.say("No automation lane focused");
    const now = this.now();
    if (now - this.autoFocus.clearArmedAt > 3000) {
      this.autoFocus.clearArmedAt = now;
      return this.say("Press CLEAR again within 3 s to clear this lane (undo restores it)");
    }
    this.autoFocus.clearArmedAt = -Infinity;
    return this.clearLaneKeys(t.show.id, t.track.id, t.lane.id, true);
  }

  clearArmed(): boolean {
    return this.now() - this.autoFocus.clearArmedAt <= 3000;
  }

  // ───────────── helpers for actions / UI ─────────────

  /** Fixture ids for a target (groups resolve through current membership; missing ids are skipped). */
  resolveTarget(t: ShowTarget): readonly string[] {
    const fixtures = this.lx.fixtures();
    const groups = this.lx.config.groups;
    const c = this.targetCache;
    if (c.fixtures !== fixtures || c.groups !== groups) {
      c.fixtures = fixtures;
      c.groups = groups;
      c.map.clear();
    }
    const key = t.groups.join(",") + "|" + t.fixtures.join(",");
    let ids = c.map.get(key);
    if (!ids) {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const g of t.groups) for (const f of this.lx.membersOf(g)) if (!seen.has(f.id)) (seen.add(f.id), out.push(f.id));
      for (const id of t.fixtures) {
        const f = this.lx.fixture(id);
        if (f && !f.excluded && !seen.has(id)) (seen.add(id), out.push(id));
      }
      ids = out;
      if (c.map.size > 512) c.map.clear();
      c.map.set(key, ids);
    }
    return ids;
  }

  /** Live clock (beats): what live patterns are timed against. */
  liveClock(): { beat: number; bpm: number } {
    return { beat: this.liveBeat, bpm: this.bpm };
  }

  /** A controller disappeared: cancel what it queued and release what it holds. */
  releaseOwner(owner: string): void {
    this.scheduler?.cancelOwner(owner, "Controller disconnected");
    this.releaseHolds(owner);
  }

  /** Release momentary holds by an owner (profile change). Nothing held yet in L4A — clip / pattern holds use it. */
  releaseHolds(owner: string): void {
    let changed = false;
    for (const [id, lp] of this.live) {
      if (lp.owner === owner) {
        this.live.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.dirty = true;
      this.changed();
    }
  }

  /** Scale every live pattern (Pattern Performance intensity row). */
  setLiveIntensity(v: number): void {
    for (const lp of this.live.values()) lp.intensity = clamp01(v);
    this.liveIntensity = clamp01(v);
    this.dirty = true;
    this.changed();
  }

  liveIntensity = 1;

  /** Release everything the studio drives right now (stop the transport and live patterns). */
  releaseAll(): void {
    this.stopPatterns();
    this.stopAllClips();
    this.stop();
  }

  static readonly BARS = BEATS_PER_BAR;
}

function sanitisedStep(s: LightingStep): LightingStep {
  return { ...s, intensity: clamp01(s.intensity), probability: clamp01(s.probability), duration: Math.max(0.05, Math.min(1, s.duration)), fadeMs: Math.max(0, Math.min(10000, s.fadeMs)) };
}

export type { EffectType };
