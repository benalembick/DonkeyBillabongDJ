/**
 * DJ Engine: owns deck/mixer state and DJ behaviour (cue logic, jog modes,
 * tempo, hot cues, mixer curves). It receives Commands from the CommandBus and
 * drives an AudioEngine. It knows nothing about React, MIDI or files.
 */
import { actionCatalog, MOTION_KINDS, PITCH_SHIFT_STEPS, type MotionKind, BEATJUMP_SIZES, BEATLOOP_SIZES, DECK_FX_TYPES, HOTCUE_COUNT, STEM_SEND_FX as STEM_SEND_FX_IDS, deckLetter, STEM_NAMES, STEM_LABELS, type StemName } from "../actions";
import type { CommandBus } from "../commands";
import { Emitter } from "../events";
import type { EventLog } from "../log";
import { DEFAULT_JOG_SETTINGS, jogIntent, type JogSettings } from "./jog";
import {
  clamp,
  crossfaderGains,
  dbToGain,
  EQ_KILL_DB,
  eqKnobToDb,
  faderToGain,
  filterKnobToParams,
  gainKnobToDb,
  headMixGains,
  panGains,
  stepPan,
  stepVolume,
  type CrossfaderCurve,
} from "./mixerMath";
import { deckLoadVerdict, type DeckLoadContext, type DeckLoadVerdict, type LoadSource } from "./deckLoadGuard";
import type { AudioEngine, FxType, StemMixPoint, TrackInfo } from "./types";
import type { PreparedCue, SavedLoop } from "../../preparation/types";
import type { ManualMashupSetup } from "../../mashup/types";
import { gridStatus } from "../../preparation/beatGrid";

export const TEMPO_RANGES = [0.06, 0.1, 0.16, 1.0] as const;
export const FX_TYPES: FxType[] = [...DECK_FX_TYPES];
export const FX_BEATS = [0.125, 0.25, 0.5, 0.75, 1, 2, 4] as const;
export const FX_SLOTS = 3;
/** Default FX1 / FX2 / FX3 assignment for each unit. */
export const DEFAULT_FX_ASSIGN: FxType[] = ["echo", "reverb", "flanger"];

export interface BeatGrid {
  offset?: number;
  manuallyAdjusted?: boolean;
  beatPositions?: number[];
  /** Hand-marked start of an 8-bar phrase (s); phrases repeat every 8 bars from it. */
  phraseAnchor?: number | null;
  bpm: number;
  firstBeat: number;
  confidence: number;
  source: "analysis" | "metadata" | "none";
}

export type StemStatus = "off" | "waiting" | "loading" | "analysing" | "ready" | "error" | "unavailable";

export interface DeckStems {
  /** STEMS mode switched on for this deck (persists across track loads). */
  enabled: boolean;
  /** Per-stem volume 0..1 [vocals, drums, bass, instruments] (linear, the user's level). */
  volume: number[];
  muted: boolean[];
  /** Solo flags: when any stem is soloed, only soloed (and unmuted) stems play. */
  soloed: boolean[];
  /** Stems held in momentary isolation (a layer over mute/solo: releasing never overwrites newer changes). */
  held: number[];
  /** Blend gain protection per stem (stem swap "both": −3 dB), separate from the user's volume. */
  trim: number[];
  status: StemStatus;
  /** Fraction of the track separated so far. */
  progress: number;
  message?: string;
}

/** A stem change: array entries left null/undefined keep their current value (only the stems it sets). */
export interface StemPatch {
  enabled?: boolean;
  muted?: readonly (boolean | null | undefined)[];
  soloed?: readonly (boolean | null | undefined)[];
  volume?: readonly (number | null | undefined)[];
  trim?: readonly (number | null | undefined)[];
  /** Release every momentary isolation hold (restore). */
  clearHolds?: boolean;
}

const overlay = <T,>(base: readonly T[] | undefined, patch: readonly (T | null | undefined)[] | undefined, fill: T): T[] => {
  const out = base ? base.slice() : [fill, fill, fill, fill];
  if (patch) for (let k = 0; k < 4; k++) if (patch[k] !== null && patch[k] !== undefined) out[k] = patch[k] as T;
  return out;
};

/** Apply a sparse stem patch. */
export function mergeStems(st: DeckStems, p: StemPatch): DeckStems {
  return {
    ...st,
    enabled: p.enabled ?? st.enabled,
    muted: overlay(st.muted, p.muted, false),
    soloed: overlay(st.soloed, p.soloed, false),
    volume: overlay(st.volume, p.volume, 1),
    trim: overlay(st.trim, p.trim, 1),
    held: p.clearHolds ? [] : st.held ?? [],
  };
}

/** The gains a deck worklet plays: volume × trim, silenced by mute, solo and momentary holds. */
export function stemGainsOf(st: DeckStems): number[] {
  const soloed = st.soloed ?? [false, false, false, false];
  const anySolo = soloed.some(Boolean);
  const held = st.held ?? [];
  return st.volume.map((v, k) => {
    const audible = !st.muted[k] && (!anySolo || soloed[k]) && (held.length === 0 || held.includes(k));
    return audible ? v * (st.trim?.[k] ?? 1) : 0;
  });
}

export type FxTarget = "deck" | StemName;
export const FX_TARGETS: FxTarget[] = ["deck", ...STEM_NAMES];

export interface FxSlotState {
  type: FxType;
  on: boolean;
  param: number;
}

/** One FX unit (DDJ-SB: left unit = deck A, right unit = deck B) with three effect slots. */
export interface FxUnitState {
  target: FxTarget;
  slots: FxSlotState[];
  /** Unit dry/wet level (FX knob). */
  mix: number;
  beats: number;
  decks: boolean[];
}
const AT_CUE_TOLERANCE_S = 0.02;

export interface LoopState {
  start: number;
  end: number;
  /** Length in beats when created from the beat grid (null = free-length manual loop). */
  beats: number | null;
  active: boolean;
}

/** Auto-loop sizes offered in the UI (beats). */
export const LOOP_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32] as const;
/** Sync corrects phase with at most this much extra speed (inaudible), and ignores tiny errors. */
const PHASE_MAX_CORRECTION = 0.03;
const PHASE_DEADBAND_BEATS = 0.004;
const NUDGE_HOLDOFF_MS = 1500;

export interface DeckState {
  index: number;
  track: TrackInfo | null;
  status: "empty" | "loading" | "ready" | "error";
  error?: string;
  /** While loading/buffering a streamed track: 0..1 (null = unknown size). */
  loadProgress?: number | null;
  /** Network status for the deck (e.g. retrying after a dropped connection). */
  loadMessage?: string;
  duration: number;
  playing: boolean;
  cuePoint: number;
  /** True while CUE or a hot cue is held for preview on a paused deck. */
  previewing: boolean;
  /** Tempo slider, bipolar -1..1 (positive = faster). */
  tempo: number;
  tempoRange: number;
  rate: number;
  keylock: boolean;
  /** Live pitch shift in semitones (Launchpad Live Performance FX); 0 = off. Never persisted. */
  pitchShift: number;
  vinyl: boolean;
  sync: boolean;
  jogTouched: boolean;
  scratching: boolean;
  hotcues: (number | null)[];
  cueDetails: (PreparedCue | null)[];
  savedLoops: SavedLoop[];
  /** Estimated beat grid from analysis (null until analysed). */
  beatGrid: BeatGrid | null;
  stems: DeckStems;
  loop: LoopState | null;
  /** Pending LOOP IN point (manual loop), until LOOP OUT. */
  loopIn: number | null;
  /**
   * While true, the jog wheel moves this deck's active loop's end point (fine, relative
   * adjustment) instead of scratching, pitch-bending or seeking. Entered/left with LOOP OUT
   * pressed again while a manual loop is active (see `loopOut`/`toggleLoopOutAdjust`).
   */
  loopOutAdjust: boolean;
  /** SLIP mode on: temporary loops, hot cue jumps, scratches (and, if configured, beat jumps) return to where the track would have been. */
  slip: boolean;
  /** A slip "shadow" playhead is running (a temporary action is in progress). Read it with getSlipPosition(). */
  slipping: boolean;
  /** Beats of the beat roll being held, or null. */
  roll: number | null;
  /** QUANTIZE: beat rolls and auto loops start on the beat grid (on, default) or exactly at the playhead (off). */
  quantize: boolean;
  /** Beat jump size (beats) for the size-based beat jump actions and the deck's ◀ ▶ buttons. */
  beatJumpSize: number;
}

/** Beat jump sizes (beats) offered as fixed actions: deckN.beatjump.forward.<n> / .back.<n>. */
export const BEAT_JUMP_SIZES = BEATJUMP_SIZES;
/** Effects that can take a single stem (send effects: the stem feeds the effect, the dry mix is untouched). */
export const STEM_SEND_FX: FxType[] = [...STEM_SEND_FX_IDS];
/** What started a slip shadow (decides which release ends it). */
export type SlipCause = "loop" | "hotcue" | "beatjump" | "roll" | "scratch" | "motion";

export interface ChannelState {
  gain: number;
  eqHigh: number;
  eqMid: number;
  eqLow: number;
  killHigh: boolean;
  killMid: boolean;
  killLow: boolean;
  filter: number;
  volume: number;
  pfl: boolean;
  mute: boolean;
  /** Stereo balance 0..1 (0.5 = centre). Post-fader, master path only — the PFL cue is unaffected. */
  pan: number;
}

export interface MixerState {
  channels: ChannelState[];
  crossfader: number;
  masterLevel: number;
  headMix: number;
  headLevel: number;
}

/**
 * Temporary Auto DJ EQ automation for one deck (see autodj/autoEq.ts). Deliberately separate
 * from ChannelState: it must never be captured by captureManualMashupSetup/restoreManualMashupSetup,
 * and it clears on every track load and transition boundary instead of persisting like a setting.
 */
export interface AutoEqState {
  /** Currently applied attenuation, dB, always <= 0 (cut only — see DJEngine.applyMixer). */
  lowDb: number;
  midDb: number;
  highDb: number;
  /** False once that band on this deck has been taken over by a manual EQ move this transition. */
  lowActive: boolean;
  midActive: boolean;
  highActive: boolean;
}

/** Which side of the crossfader a channel sits on ("thru" = not affected by the crossfader). */
export type CrossfaderAssign = "left" | "right" | "thru";
export const CROSSFADER_ASSIGNS: readonly CrossfaderAssign[] = ["left", "thru", "right"];

/**
 * Deck reservation: "automation" decks may be loaded and driven by unattended automation (Auto DJ);
 * "manual" decks never are — Auto DJ can't load onto them, and only the DJ operates them.
 * Default: decks A/B automation, decks C/D manual (docs/architecture/four-deck-performance-engine.md §16).
 */
export type DeckReservation = "automation" | "manual";

export interface EngineState {
  decks: DeckState[];
  mixer: MixerState;
  fx: FxUnitState[];
  /** Deck whose tempo/phase synced decks follow (null = none yet). */
  masterDeck: number | null;
  autoEq: AutoEqState[];
  /**
   * Auto DJ's pre-transition tempo lead-in (see autodj/transition.ts tempoLeadInTarget):
   * whether each deck is still eligible for it. Cleared the moment the DJ touches that
   * deck's tempo fader or tempo-range button, re-armed on the deck's next track load.
   */
  tempoLeadInActive: boolean[];
  /** Per deck: may unattended automation (Auto DJ) load and drive it? See DeckReservation. */
  reservations: DeckReservation[];
}

/** Where hot cue pads get their data from: this app's own analysis, or the track's own embedded tag. */
export type CueSource = "suggested" | "embedded";

export interface EngineSettings {
  jog: JogSettings;
  /** Pioneer/Technics convention: pulling the tempo slider towards you speeds up. */
  tempoDownIsFaster: boolean;
  crossfaderCurve: CrossfaderCurve;
  /** Refuse to load a new track into a deck that is currently playing. */
  lockPlayingDecks: boolean;
  /** Which decks sit on the left/right side of the crossfader (A | THRU | B per channel). */
  crossfaderAssign: CrossfaderAssign[];
  /** Effect assigned to FX1/FX2/FX3 of each unit (persisted). */
  fxAssign: FxType[][];
  /**
   * Per deck: "suggested" — hot cues come from (and save to) this app's preparation
   * database. "embedded" — they come from (and save to) the track's own file tag
   * (MP3/WAV). Decks choose independently.
   */
  cueSource: CueSource[];
  /** With SLIP on, beat jumps are momentary: release returns to where the track would have been. */
  slipBeatJump: boolean;
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  jog: DEFAULT_JOG_SETTINGS,
  tempoDownIsFaster: true,
  crossfaderCurve: "additive",
  lockPlayingDecks: true,
  crossfaderAssign: ["left", "right", "left", "right"],
  fxAssign: [DEFAULT_FX_ASSIGN, DEFAULT_FX_ASSIGN],
  cueSource: ["suggested", "suggested", "suggested", "suggested"],
  slipBeatJump: false,
};

/** `settings.cueSource[deck]` with a safe fallback for decks beyond the stored array's length. */
export function cueSourceFor(settings: EngineSettings, deck: number): CueSource {
  return settings.cueSource[deck] ?? "suggested";
}

/** A copy of `settings.cueSource` with one deck's entry replaced — for `saveEngineSettings({ cueSource: ... })`. */
export function withCueSource(settings: EngineSettings, deck: number, source: CueSource): CueSource[] {
  const next = settings.cueSource.slice();
  next[deck] = source;
  return next;
}

/**
 * Settings saved by older versions → this version's per-deck arrays: cueSource saved as a bare string
 * becomes one entry per deck, and per-deck arrays saved for two decks are padded to every deck with the
 * defaults (crossfader: decks A/C left, B/D right). Invalid entries fall back to the default.
 */
export function normaliseEngineSettings(s: EngineSettings, deckCount: number): EngineSettings {
  const n = Math.max(deckCount, DEFAULT_ENGINE_SETTINGS.crossfaderAssign.length);
  const rawCue = s.cueSource as unknown;
  const legacyCue: CueSource | null = Array.isArray(rawCue) ? null : rawCue === "embedded" ? "embedded" : "suggested";
  const cues = Array.isArray(rawCue) ? (rawCue as unknown[]) : [];
  const cueSource = Array.from({ length: n }, (_, i): CueSource => {
    const v = legacyCue ?? cues[i];
    return v === "embedded" || v === "suggested" ? v : (DEFAULT_ENGINE_SETTINGS.cueSource[i] ?? "suggested");
  });
  const xa = Array.isArray(s.crossfaderAssign) ? (s.crossfaderAssign as unknown[]) : [];
  const crossfaderAssign = Array.from({ length: n }, (_, i): CrossfaderAssign =>
    CROSSFADER_ASSIGNS.includes(xa[i] as CrossfaderAssign) ? (xa[i] as CrossfaderAssign) : (DEFAULT_ENGINE_SETTINGS.crossfaderAssign[i] ?? (i % 2 ? "right" : "left")),
  );
  return { ...s, cueSource, crossfaderAssign };
}

/** Browser/library port used by browser.* actions. Implemented by the library layer. */
export interface BrowserPort {
  moveSelection(delta: number): void;
  getSelected(): TrackInfo | null;
}

export interface LoadProgress {
  /** 0..1 when the total size is known. */
  fraction: number | null;
  /** Network status, e.g. "Audius connection interrupted — retrying (2/5)…". */
  message?: string;
}
export type TrackBytesLoader = (track: TrackInfo, opts: { onProgress: (p: LoadProgress) => void; signal: AbortSignal }) => Promise<ArrayBuffer>;
export type SourcePolicy = (track: TrackInfo) => { ok: boolean; reason?: string };
export interface PreparationPort {
  restore(track: TrackInfo, bytes: ArrayBuffer, duration: number, deck: number): Promise<Partial<DeckState>>;
  changed(previous: DeckState, next: DeckState, patch: Partial<DeckState>): void;
}

export type EngineEvent =
  | { type: "loadRequested"; deck: number; source: "manual" | "auto-dj" }
  | { type: "loadRefused"; deck: number; code: string; reason: string; overridable: boolean }
  | { type: "trackLoaded"; deck: number; track: TrackInfo; audioHandle: unknown; source: "manual" | "auto-dj" }
  | { type: "trackUnloaded"; deck: number }
  /** A setting changed from inside the engine (e.g. a crossfader assignment from a controller or key): persist it. */
  | { type: "settingsChanged" };

function initialDeck(index: number): DeckState {
  return {
    index,
    track: null,
    status: "empty",
    duration: 0,
    playing: false,
    cuePoint: 0,
    previewing: false,
    tempo: 0,
    tempoRange: 0.1,
    rate: 1,
    keylock: false,
    pitchShift: 0,
    vinyl: true,
    sync: false,
    jogTouched: false,
    scratching: false,
    hotcues: new Array(HOTCUE_COUNT).fill(null),
    cueDetails: new Array(HOTCUE_COUNT).fill(null),
    savedLoops: [],
    beatGrid: null,
    stems: { enabled: false, volume: [1, 1, 1, 1], muted: [false, false, false, false], soloed: [false, false, false, false], held: [], trim: [1, 1, 1, 1], status: "off", progress: 0 },
    loop: null,
    loopIn: null,
    loopOutAdjust: false,
    slip: false,
    slipping: false,
    roll: null,
    quantize: true,
    beatJumpSize: 4,
  };
}

function initialAutoEq(): AutoEqState {
  return { lowDb: 0, midDb: 0, highDb: 0, lowActive: true, midActive: true, highActive: true };
}

function initialChannel(): ChannelState {
  return {
    gain: 0.5,
    eqHigh: 0.5,
    eqMid: 0.5,
    eqLow: 0.5,
    killHigh: false,
    killMid: false,
    killLow: false,
    filter: 0.5,
    volume: 1,
    pfl: false,
    mute: false,
    pan: 0.5,
  };
}

export class DJEngine extends Emitter<{ state: EngineState; event: EngineEvent }> {
  readonly deckCount: number;
  private state: EngineState;
  private settings: EngineSettings;
  private loadTokens: number[];
  /** Per-deck: preview started from this point; play pressed during preview keeps playing. */
  private preview: { origin: number; latchPlay: boolean }[];
  private jogTicks: number[];
  private loadAborts: (AbortController | null)[] = [];
  private warnedUnimplemented = new Set<string>();
  private readonly now: () => number;
  /** Per-deck slip shadow: where the track would be without the temporary action. */
  /** Live motion effects running per deck (reverse / brake / tape on the worklet; spin / scratch driven from here). */
  private motions: ({ kind: MotionKind; timer: ReturnType<typeof setInterval> | null; t0: number; last: number } | null)[] = [];
  private noiseLevel = 0;
  private slipShadow: ({ pos: number; at: number; cause: SlipCause } | null)[] = [];
  /** Beat roll sizes currently held, oldest first (the newest one plays). */
  private rollStack: number[][] = [];
  /** Effects switched on from deckN.fx.* — what to undo when they go off. */
  private perfFx = new Map<string, { u: number; k: number; borrowed: { type: FxType; on: boolean } | null; assigned: boolean }>();
  private warnedGrid = new Set<string>();
  /** Last rate sent to the audio engine per deck. */
  private audioRate: number[] = [];
  /** Returns why time-moving performance actions are refused on a deck right now (e.g. Auto DJ mid-transition). */
  private performanceGuard: ((deck: number) => string | null) | null = null;
  private warnedGuard = new Map<number, number>();

  private readonly bus: CommandBus;
  private readonly audio: AudioEngine;
  private readonly loadBytes: TrackBytesLoader;
  private readonly browser: BrowserPort;
  private readonly log: EventLog;
  private readonly canLoad: SourcePolicy;
  private readonly onBrowserLoad: ((deck: number, track: TrackInfo) => void) | null;
  private preparation: PreparationPort | null = null;
  private restoringPreparation = false;
  setPreparationPort(port: PreparationPort): void { this.preparation = port; }

  /** Update both copies of a prepared track, without changing live playback or activating loops. */
  refreshPreparation(trackId: string, fields: Partial<DeckState>): void {
    this.restoringPreparation = true;
    try {
      for (const d of this.state.decks) {
        if (d.status !== "ready" || d.track?.trackId !== trackId) continue;
        const { loop: _loop, ...metadata } = fields;
        this.patchDeck(d.index, metadata);
        if (fields.beatGrid) this.setBeatGrid(d.index, fields.beatGrid);
      }
    } finally { this.restoringPreparation = false; }
  }

  /** A cue point for this session only (rehearsals): CUE returns to it, but it isn't saved to the track. */
  setSessionCue(deck: number, seconds: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    this.restoringPreparation = true;
    try {
      this.patchDeck(deck, { cuePoint: clamp(seconds, 0, d.duration) });
    } finally { this.restoringPreparation = false; }
  }

  editHotcue(deck: number, slot: number, patch: Partial<Pick<PreparedCue, "timestamp" | "name" | "colour">>): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready" || slot < 0 || slot >= HOTCUE_COUNT || d.hotcues[slot] === null) return;
    const timestamp = patch.timestamp ?? d.hotcues[slot]!;
    if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp > d.duration) return;
    const hotcues = d.hotcues.slice(), cueDetails = d.cueDetails.slice();
    hotcues[slot] = timestamp;
    cueDetails[slot] = { slot, type: "hotcue", name: String.fromCharCode(65 + slot), colour: "#ff5f57", ...cueDetails[slot], ...patch, timestamp };
    this.patchDeck(deck, { hotcues, cueDetails });
  }

  keepLoop(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready" || !d.loop || d.savedLoops.length >= 32) return;
    let slot = 1; while (d.savedLoops.some((l) => l.slot === slot)) slot++;
    const loop: SavedLoop = { id: `loop-${slot}`, slot, name: `Loop ${slot}`, colour: "#32ade6", start: d.loop.start, end: d.loop.end, beats: d.loop.beats };
    this.patchDeck(deck, { savedLoops: [...d.savedLoops, loop] });
  }
  editSavedLoop(deck: number, id: string, patch: Partial<Pick<SavedLoop, "name" | "colour" | "start" | "end">>): void {
    const d = this.state.decks[deck], old = d.savedLoops.find((l) => l.id === id);
    if (!old || d.status !== "ready") return;
    const loop = { ...old, ...patch };
    if (![loop.start, loop.end].every(Number.isFinite) || loop.start < 0 || loop.end > d.duration || loop.end - loop.start < 0.01) return;
    if (patch.start !== undefined || patch.end !== undefined) loop.beats = this.beatLength(deck) ? (loop.end - loop.start) / this.beatLength(deck)! : null;
    this.patchDeck(deck, { savedLoops: d.savedLoops.map((l) => l.id === id ? loop : l) });
    if (loop.slot === 0) this.setLoop(deck, { start: loop.start, end: loop.end, beats: loop.beats, active: d.loop?.active ?? false });
  }
  recallSavedLoop(deck: number, id: string): void {
    const d = this.state.decks[deck], loop = d.savedLoops.find((l) => l.id === id);
    if (!loop || d.status !== "ready") return;
    this.setLoop(deck, { start: loop.start, end: loop.end, beats: loop.beats, active: true });
    this.seekTo(deck, loop.start);
  }
  deleteSavedLoop(deck: number, id: string): void {
    const d = this.state.decks[deck], loop = d.savedLoops.find((l) => l.id === id);
    if (!loop || d.status !== "ready") return;
    if (loop.slot === 0) this.setLoop(deck, null);
    this.patchDeck(deck, { savedLoops: this.state.decks[deck].savedLoops.filter((l) => l.id !== id) });
  }

  constructor(opts: {
    bus: CommandBus;
    audio: AudioEngine;
    loadBytes: TrackBytesLoader;
    browser: BrowserPort;
    log: EventLog;
    deckCount?: number;
    settings?: Partial<EngineSettings>;
    /** Decides whether a track's source permits loading it into the mixer (default: local files only). */
    canLoad?: SourcePolicy;
    /** Handles controller/keyboard "load selected" (e.g. routes streaming tracks through Smart Match). */
    onBrowserLoad?: (deck: number, track: TrackInfo) => void;
    /** Wall clock in ms (tests inject one); drives slip shadows and loop rolls. */
    now?: () => number;
  }) {
    super();
    this.now = opts.now ?? (() => performance.now());
    this.onBrowserLoad = opts.onBrowserLoad ?? null;
    this.canLoad = opts.canLoad ?? ((t) => (t.source === "local" ? { ok: true } : { ok: false, reason: `${t.source} audio cannot be mixed` }));
    this.bus = opts.bus;
    this.audio = opts.audio;
    this.loadBytes = opts.loadBytes;
    this.browser = opts.browser;
    this.log = opts.log;
    this.deckCount = opts.deckCount ?? 2;
    this.settings = { ...DEFAULT_ENGINE_SETTINGS, ...opts.settings };
    // Older saved settings: cueSource as a bare string, per-deck arrays saved for two decks.
    this.settings = normaliseEngineSettings(this.settings, this.deckCount);
    this.state = {
      decks: Array.from({ length: this.deckCount }, (_, i) => initialDeck(i)),
      mixer: {
        channels: Array.from({ length: this.deckCount }, initialChannel),
        crossfader: 0.5,
        masterLevel: 0.8,
        headMix: 0.3,
        headLevel: 0.8,
      },
      fx: [0, 1].map((u) => ({
        target: "deck" as FxTarget,
        slots: Array.from({ length: FX_SLOTS }, (_, k) => ({
          type: (this.settings.fxAssign[u]?.[k] && FX_TYPES.includes(this.settings.fxAssign[u][k]) ? this.settings.fxAssign[u][k] : DEFAULT_FX_ASSIGN[k]) as FxType,
          on: false,
          param: 0.5,
        })),
        mix: 0.5,
        beats: 0.75,
        decks: Array.from({ length: this.deckCount }, (_, i) => i === u),
      })),
      masterDeck: null,
      autoEq: Array.from({ length: this.deckCount }, initialAutoEq),
      tempoLeadInActive: Array.from({ length: this.deckCount }, () => true),
      reservations: Array.from({ length: this.deckCount }, (_, i): DeckReservation => (i < 2 ? "automation" : "manual")),
    };
    this.loadTokens = new Array(this.deckCount).fill(0);
    this.preview = Array.from({ length: this.deckCount }, () => ({ origin: 0, latchPlay: false }));
    this.jogTicks = new Array(this.deckCount).fill(0);

    this.audio.on((e) => {
      if (e.type === "ended") this.patchDeck(e.deck, { playing: false, previewing: false });
    });

    this.registerHandlers();
    this.applyMixer();
    this.applyAllFx();
  }

  // ───────────────────────────── public API ─────────────────────────────

  getState(): EngineState {
    return this.state;
  }

  /** Serializable snapshot of all controls which shape a two-deck performance. */
  captureManualMashupSetup(): ManualMashupSetup {
    const s = this.state;
    return {
      decks: s.decks.slice(0, 2).map((d) => ({ rate: d.rate, tempoRange: d.tempoRange, keylock: d.keylock, vinyl: d.vinyl, sync: d.sync, stems: { enabled: d.stems.enabled, muted: d.stems.muted.slice(), volume: d.stems.volume.slice() } })),
      channels: s.mixer.channels.slice(0, 2).map((c) => ({ ...c })),
      mixer: { crossfader: s.mixer.crossfader, masterLevel: s.mixer.masterLevel, headMix: s.mixer.headMix, headLevel: s.mixer.headLevel },
      fx: s.fx.map((f) => ({ ...f, slots: f.slots.map((slot) => ({ ...slot })), decks: f.decks.slice() })),
      masterDeck: s.masterDeck,
    };
  }

  /** Restore a manual mashup after its source tracks have been loaded. */
  restoreManualMashupSetup(setup: ManualMashupSetup): void {
    setup.decks.slice(0, this.deckCount).forEach((saved, deck) => {
      this.setRateDirect(deck, saved.rate);
      this.patchDeck(deck, { tempoRange: saved.tempoRange, vinyl: saved.vinyl, sync: saved.sync });
      this.setKeylock(deck, saved.keylock);
      this.patchStems(deck, { enabled: saved.stems.enabled, muted: saved.stems.muted.slice(), volume: saved.stems.volume.slice() });
    });
    // Setups saved before channel pan existed restore centred.
    setup.channels.slice(0, this.deckCount).forEach((channel, i) => this.patchChannel(i, { pan: 0.5, ...channel }));
    this.patchMixer({ ...setup.mixer });
    setup.fx.slice(0, this.state.fx.length).forEach((fx, i) => this.patchFx(i, { ...fx, slots: fx.slots.map((slot) => ({ ...slot })), decks: fx.decks.slice() }));
    this.patchState({ masterDeck: setup.masterDeck });
  }

  refreshTrackMetadata(tracks: TrackInfo[]): void {
    for (const d of this.state.decks) {
      const track = d.track && tracks.find((t) => t.ref === d.track!.ref);
      if (track && track !== d.track) this.patchDeck(d.index, { track: d.track?.resolvedFrom ? { ...track, resolvedFrom: d.track.resolvedFrom } : track });
    }
  }

  getSettings(): EngineSettings {
    return this.settings;
  }

  updateSettings(patch: Partial<EngineSettings>): void {
    this.settings = { ...this.settings, ...patch, jog: { ...this.settings.jog, ...patch.jog } };
    this.applyMixer();
    for (let d = 0; d < this.deckCount; d++) this.applyTempo(d, this.state.decks[d].tempo);
  }

  // ───────────────────────────── four-deck mixer / ownership ─────────────────────────────

  /** A | THRU | B for one channel. Persisted by the app via the "settingsChanged" event. */
  setCrossfaderAssign(deck: number, assign: CrossfaderAssign): void {
    if (!this.state.decks[deck] || !CROSSFADER_ASSIGNS.includes(assign) || this.settings.crossfaderAssign[deck] === assign) return;
    const crossfaderAssign = this.settings.crossfaderAssign.slice();
    crossfaderAssign[deck] = assign;
    this.settings = { ...this.settings, crossfaderAssign };
    this.applyMixer();
    // Settings aren't part of EngineState: publish a fresh snapshot so views re-render.
    this.state = { ...this.state };
    this.emit("state", this.state);
    this.emit("event", { type: "settingsChanged" });
  }

  getCrossfaderAssign(deck: number): CrossfaderAssign {
    return this.settings.crossfaderAssign[deck] ?? "thru";
  }

  private cycleCrossfaderAssign(deck: number): void {
    const order: CrossfaderAssign[] = ["left", "thru", "right"];
    this.setCrossfaderAssign(deck, order[(order.indexOf(this.getCrossfaderAssign(deck)) + 1) % order.length]);
  }

  /**
   * How a channel reaches the master right now: its crossfader side, the crossfader's gain on it, and its
   * linear output gain (trim × fader × crossfader, 0 when muted). Pure state — used for ON AIR.
   */
  channelRouting(deck: number): { assign: CrossfaderAssign; crossfaderGain: number; outputGain: number } {
    const mx = this.state.mixer;
    const c = mx.channels[deck];
    const [xl, xr] = crossfaderGains(mx.crossfader, this.settings.crossfaderCurve);
    const assign = this.getCrossfaderAssign(deck);
    const crossfaderGain = assign === "left" ? xl : assign === "right" ? xr : 1;
    const outputGain = !c || c.mute ? 0 : faderToGain(c.volume) * crossfaderGain * dbToGain(gainKnobToDb(c.gain));
    return { assign, crossfaderGain, outputGain };
  }

  /** Reserve a deck for unattended automation or for manual control only (see DeckReservation). */
  setDeckReservation(deck: number, reservation: DeckReservation): void {
    if (!this.state.decks[deck] || this.state.reservations[deck] === reservation) return;
    const reservations = this.state.reservations.slice();
    reservations[deck] = reservation;
    this.state = { ...this.state, reservations };
    this.emit("state", this.state);
  }

  /**
   * The software value (0..1, the same scale a controller sends) behind an absolute action, or null when
   * the action isn't an absolute control the engine stores. Used by controller soft takeover.
   */
  getActionValue(action: string): number | null {
    const ch = /^mixer\.channel(\d+)\.(gain|eq\.high|eq\.mid|eq\.low|filter|volume|pan)$/.exec(action);
    if (ch) {
      const c = this.state.mixer.channels[Number(ch[1]) - 1];
      if (!c) return null;
      const byKey: Record<string, number> = { gain: c.gain, "eq.high": c.eqHigh, "eq.mid": c.eqMid, "eq.low": c.eqLow, filter: c.filter, volume: c.volume, pan: c.pan ?? 0.5 };
      return byKey[ch[2]];
    }
    const tempo = /^deck(\d+)\.tempo$/.exec(action);
    if (tempo) {
      const d = this.state.decks[Number(tempo[1]) - 1];
      if (!d) return null;
      const bipolar = this.settings.tempoDownIsFaster ? d.tempo : -d.tempo;
      return clamp(bipolar / 2 + 0.5, 0, 1);
    }
    const stem = /^deck(\d+)\.stem\.(\w+)\.volume$/.exec(action);
    if (stem) {
      const d = this.state.decks[Number(stem[1]) - 1];
      const k = STEM_NAMES.indexOf(stem[2] as StemName);
      return d && k >= 0 ? d.stems.volume[k] : null;
    }
    const mx = this.state.mixer;
    switch (action) {
      case "mixer.crossfader": return mx.crossfader;
      case "mixer.master.level": return mx.masterLevel;
      case "mixer.headphone.mix": return mx.headMix;
      case "mixer.headphone.level": return mx.headLevel;
    }
    const fx = /^fx\.unit(\d+)\.(knob|mix|knob\.shift|param|slot(\d)\.param)$/.exec(action);
    if (fx) {
      const u = this.state.fx[Number(fx[1]) - 1];
      if (!u) return null;
      if (fx[2] === "knob" || fx[2] === "mix") return u.mix;
      if (fx[3]) return u.slots[Number(fx[3]) - 1]?.param ?? null;
      return u.slots[0]?.param ?? null;
    }
    return null;
  }

  /** Track load timings (request → ready), newest last; for diagnostics. */
  getLoadStats(): readonly { deck: number; ms: number; at: number; title: string }[] {
    return this.loadStats;
  }
  private loadStats: { deck: number; ms: number; at: number; title: string }[] = [];

  // ───────────────────────────── STEMS ─────────────────────────────

  private stemsSupport: { ok: boolean; reason?: string } = { ok: false, reason: "STEM separation is starting up…" };

  /** Set by the stem service: whether separation is possible here (desktop app, model installed, mode not Off). */
  setStemsSupport(ok: boolean, reason?: string): void {
    this.stemsSupport = { ok, reason };
    for (let d = 0; d < this.deckCount; d++) {
      const st = this.state.decks[d].stems;
      if (!ok && st.status !== "unavailable") this.patchStems(d, { enabled: false, status: "unavailable", progress: 0, message: reason });
      if (ok && st.status === "unavailable") this.patchStems(d, { status: this.state.decks[d].status === "ready" ? "waiting" : "off", message: undefined });
    }
  }

  getStemsSupport(): { ok: boolean; reason?: string } {
    return this.stemsSupport;
  }

  /** Progress/status updates from the stem service. */
  setStemStatus(deck: number, patch: Partial<Pick<DeckStems, "status" | "progress" | "message">>): void {
    if (!this.state.decks[deck]) return;
    this.patchStems(deck, patch);
  }

  setStemsEnabled(deck: number, enabled: boolean): void {
    if (enabled && !this.stemsSupport.ok) {
      this.log.warn("engine", `STEMS unavailable: ${this.stemsSupport.reason ?? "not supported here"}`);
      return;
    }
    this.settleStems(deck);
    this.patchStems(deck, { enabled });
  }

  /** Atomic STEM routing for Live Mashup and automation. */
  setStemMix(deck: number, selected: boolean[], levels: number[]): void {
    if (!this.state.decks[deck] || selected.length !== 4 || levels.length !== 4) return;
    if (!this.stemsSupport.ok) {
      this.log.warn("engine", `STEMS unavailable: ${this.stemsSupport.reason ?? "not supported here"}`); return;
    }
    this.settleStems(deck);
    this.stemHolds[deck] = new Map();
    this.patchStems(deck, { enabled: true, muted: selected.map((v) => !v), volume: levels.map((v) => clamp(v, 0, 1)), soloed: [false, false, false, false], held: [], trim: [1, 1, 1, 1] });
  }

  // ───────────── stem performance primitives (Phase 2B; scheduling lives in core/engine/scheduler.ts) ─────────────

  /** Momentary isolation holds per deck: owner key → stem. */
  private stemHolds: Map<string, number>[] = [];

  /**
   * Scheduled stem changes (Phase 2C fix of the Phase 2B early-execution defect).
   *
   * Two layers per deck: `state.decks[d].stems` is what is HEARD now (UI, LEDs, immediate actions), and
   * `stemQueue[d]` holds changes committed for an audio-clock time. A queued change is a sparse patch — only
   * the stems its action sets — so immediate changes to other stems (or the same stem through another
   * action) compose with it instead of being overwritten, and it is never folded into the heard state early.
   * Every audio message carries the heard state AND the whole timeline (see AudioEngine.stemsMix), so an
   * immediate message cannot consume a pending change. A change leaves the queue when the audio clock passes
   * its time (settleStems), when its scheduler action is revoked (cancelStemChanges), or on a track load.
   */
  private stemQueue: { at: number; tag: string | null; seq: number; patch: StemPatch }[][] = [];
  private stemSeq = 0;

  /**
   * Set stem state atomically. Array entries left null/undefined keep their value (sparse patch). Without
   * `at` it applies now; with `at` (audible audio-context seconds, still in the future) the change is queued
   * for that moment — several decks with the same `at` change in the same render quantum — and the heard
   * state (UI, LEDs) updates when the audio gets there. `tag` lets the scheduler revoke it before then.
   * Switches STEMS on when it changes anything audible. Returns false when STEMS can't run here.
   */
  setStemState(deck: number, patch: StemPatch, at?: number, tag?: string): boolean {
    const d = this.state.decks[deck];
    if (!d) return false;
    if (!this.stemsSupport.ok) {
      this.log.warn("engine", `STEMS unavailable: ${this.stemsSupport.reason ?? "not supported here"}`);
      return false;
    }
    this.settleStems(deck);
    const next: StemPatch = { ...patch };
    if (patch.volume) next.volume = patch.volume.map((v) => (v === null || v === undefined ? v : clamp(v, 0, 1)));
    if (patch.trim) next.trim = patch.trim.map((v) => (v === null || v === undefined ? v : clamp(v, 0, 1)));
    const clock = this.audio.contextNow?.() ?? null;
    if (at !== undefined && clock !== null && at > clock) {
      if (next.enabled === undefined && !this.stemsAt(deck, at).enabled) next.enabled = true;
      (this.stemQueue[deck] ??= []).push({ at, tag: tag ?? null, seq: this.stemSeq++, patch: next });
      this.stemQueue[deck].sort((a, b) => a.at - b.at || a.seq - b.seq);
      this.applyStems(deck);
      this.stemSettleIdle = 0;
      this.armStemSettle();
      return true;
    }
    if (next.enabled === undefined && !d.stems.enabled) next.enabled = true;
    if (next.clearHolds) this.stemHolds[deck] = new Map();
    this.patchStems(deck, mergeStems(d.stems, next));
    return true;
  }

  /** The deck's stem state at audio-clock time `at` (heard state plus queued changes due by then). */
  stemsAt(deck: number, at?: number): DeckStems {
    let st = this.state.decks[deck].stems;
    if (at === undefined) return st;
    for (const q of this.stemQueue[deck] ?? []) if (q.at <= at) st = mergeStems(st, q.patch);
    return st;
  }

  /** Queued (committed, not yet heard) stem changes per deck — for diagnostics and tests. */
  scheduledStemChanges(deck: number): readonly { at: number; tag: string | null }[] {
    return (this.stemQueue[deck] ?? []).map((q) => ({ at: q.at, tag: q.tag }));
  }

  /** Revoke queued stem changes with this tag (a cancelled/replaced scheduler action). Returns how many. */
  cancelStemChanges(tag: string): number {
    let n = 0;
    for (let deck = 0; deck < this.deckCount; deck++) {
      const q = this.stemQueue[deck];
      if (!q?.length) continue;
      const keep = q.filter((x) => x.tag !== tag);
      if (keep.length === q.length) continue;
      n += q.length - keep.length;
      this.stemQueue[deck] = keep;
      this.applyStems(deck);
    }
    return n;
  }

  /** Fold queued changes the audio clock has reached into the heard state (idempotent; cheap when empty). */
  settleStems(deck?: number): void {
    const clock = this.audio.contextNow?.() ?? null;
    for (let d = deck ?? 0; d < (deck === undefined ? this.deckCount : deck + 1); d++) {
      const q = this.stemQueue[d];
      if (!q?.length) continue;
      const due = clock === null ? q.length : q.findIndex((x) => x.at > clock) < 0 ? q.length : q.findIndex((x) => x.at > clock);
      if (!due) continue;
      let st = this.state.decks[d].stems;
      for (const x of q.slice(0, due)) {
        if (x.patch.clearHolds) this.stemHolds[d] = new Map();
        st = mergeStems(st, x.patch);
      }
      this.stemQueue[d] = q.slice(due);
      // The audio already has these (they were in its timeline): update state only.
      this.patchDeck(d, { stems: st });
    }
  }

  private stemSettleTimer: ReturnType<typeof setTimeout> | null = null;

  /** Wake up when the next queued stem change is heard, so state/LEDs follow the audio. */
  private armStemSettle(): void {
    if (this.stemSettleTimer) clearTimeout(this.stemSettleTimer);
    this.stemSettleTimer = null;
    const clock = this.audio.contextNow?.() ?? null;
    let next = Infinity;
    for (const q of this.stemQueue) if (q?.length) next = Math.min(next, q[0].at);
    if (clock === null || next === Infinity) return;
    // A stalled clock (suspended context, test fakes) must not spin: give up after a few idle wake-ups —
    // the next stem action or the scheduler's completion settles it anyway.
    if (this.stemSettleIdle > 20) return;
    this.stemSettleTimer = setTimeout(() => {
      this.stemSettleTimer = null;
      const before = this.stemQueue.reduce((n, q) => n + (q?.length ?? 0), 0);
      this.settleStems();
      const after = this.stemQueue.reduce((n, q) => n + (q?.length ?? 0), 0);
      this.stemSettleIdle = after < before ? 0 : this.stemSettleIdle + 1;
      this.armStemSettle();
    }, Math.max(1, (next - clock) * 1000 + 2));
  }
  private stemSettleIdle = 0;

  /** Momentary isolation: while any hold is active only held stems play. Release removes just that hold. */
  holdStem(deck: number, k: number, on: boolean, owner = "ui"): void {
    const d = this.state.decks[deck];
    if (!d || k < 0 || k > 3) return;
    this.settleStems(deck);
    const holds = (this.stemHolds[deck] ??= new Map());
    const key = `${owner}|${k}`;
    if (on) {
      if (!this.stemsSupport.ok) return;
      holds.set(key, k);
    } else if (!holds.delete(key)) return;
    const held = [...new Set(holds.values())].sort();
    this.patchStems(deck, { held, ...(on && !d.stems.enabled ? { enabled: true } : null) });
  }

  /** Release every momentary hold an owner has (controller disconnect) — or all of them. */
  releaseStemHolds(owner?: string): void {
    for (let deck = 0; deck < this.deckCount; deck++) {
      const holds = this.stemHolds[deck];
      if (!holds?.size) continue;
      this.settleStems(deck);
      for (const key of [...holds.keys()]) if (!owner || key.startsWith(`${owner}|`)) holds.delete(key);
      this.patchStems(deck, { held: [...new Set(holds.values())].sort() });
    }
  }

  /** Every stem back: unmuted, unsoloed, unity volume and trim, holds cleared. */
  restoreStems(deck: number, at?: number, tag?: string): void {
    if (!this.state.decks[deck]) return;
    const all: StemPatch = { muted: [false, false, false, false], soloed: [false, false, false, false], volume: [1, 1, 1, 1], trim: [1, 1, 1, 1], clearHolds: true };
    const clock = this.audio.contextNow?.() ?? null;
    if (at !== undefined && clock !== null && at > clock && this.stemsSupport.ok) {
      this.setStemState(deck, { ...all, enabled: this.stemsAt(deck, at).enabled }, at, tag);
      return;
    }
    this.settleStems(deck);
    this.stemHolds[deck] = new Map();
    this.patchStems(deck, mergeStems(this.state.decks[deck].stems, all));
  }

  /** What a deck's stems can do right now (see docs: stem readiness). */
  stemReadiness(deck: number): "unsupported" | "failed" | "not-prepared" | "preparing" | "partial" | "ready" {
    const d = this.state.decks[deck];
    if (!d || d.status !== "ready") return "not-prepared";
    const st = d.stems;
    if (!this.stemsSupport.ok || st.status === "unavailable") return "unsupported";
    if (st.status === "error") return "failed";
    if (st.status === "ready") return "ready";
    if (st.status === "loading" || st.status === "analysing") return this.audio.stemsReadyAtPlayhead(deck) ? "partial" : "preparing";
    return "not-prepared";
  }

  /** The gains the deck worklet plays: volume × trim, silenced by mute, solo and momentary holds. */
  stemGains(deck: number): number[] {
    return stemGainsOf(this.state.decks[deck].stems);
  }

  private toggleStem(deck: number, k: number): void {
    this.settleStems(deck);
    const st = this.state.decks[deck].stems;
    if (!st.enabled) this.setStemsEnabled(deck, true);
    const muted = st.muted.slice();
    muted[k] = !muted[k];
    this.patchStems(deck, { muted });
  }

  /** Solo a stem; pressing solo on an already-solo'd stem brings every stem back. */
  private isolateStem(deck: number, k: number): void {
    this.settleStems(deck);
    const st = this.state.decks[deck].stems;
    if (!st.enabled) this.setStemsEnabled(deck, true);
    const soloed = st.muted.every((m, j) => (j === k ? !m : m));
    this.patchStems(deck, { muted: soloed ? [false, false, false, false] : st.muted.map((_, j) => j !== k) });
  }

  private setStemVolume(deck: number, k: number, v: number): void {
    this.settleStems(deck);
    const volume = this.state.decks[deck].stems.volume.slice();
    volume[k] = clamp(v, 0, 1);
    this.patchStems(deck, { volume });
  }

  /** Change the HEARD stem state now (immediate). Queued changes stay queued and are re-sent with it. */
  private patchStems(deck: number, patch: Partial<DeckStems>): void {
    const d = this.state.decks[deck];
    this.patchDeck(deck, { stems: { ...d.stems, ...patch } });
    if ("enabled" in patch || "muted" in patch || "volume" in patch || "soloed" in patch || "held" in patch || "trim" in patch) this.applyStems(deck);
  }

  /** Send the heard stem mix and the deck's whole scheduled timeline (one point per distinct time). */
  private applyStems(deck: number): void {
    const st = this.state.decks[deck].stems;
    const q = this.stemQueue[deck] ?? [];
    const schedule: StemMixPoint[] = [];
    let cur = st;
    for (let i = 0; i < q.length; i++) {
      cur = mergeStems(cur, q[i].patch);
      if (i + 1 < q.length && q[i + 1].at === q[i].at) continue;
      schedule.push({ at: q[i].at, enabled: cur.enabled, gains: stemGainsOf(cur) });
    }
    this.audio.stemsMix(deck, st.enabled, stemGainsOf(st), schedule);
  }

  /** Human label for a stem index (for logs/UI). */
  static stemLabel(k: number): string {
    return STEM_LABELS[STEM_NAMES[k]];
  }

  /** Called by the analysis service when a deck's beat grid is known. */
  setBeatGrid(deck: number, grid: BeatGrid): void {
    if (!this.state.decks[deck] || this.state.decks[deck].status !== "ready") return;
    this.patchDeck(deck, { beatGrid: grid });
    this.applyAllFx();
    if (this.state.decks[deck].sync || this.state.masterDeck === deck) this.syncFollowers();
  }

  // ───────────────────────────── SYNC ─────────────────────────────

  private lastNudge: number[] = [];

  /** Track BPM before pitch (analysed grid, else tag/service BPM). */
  baseBpm(deck: number): number | null {
    const d = this.state.decks[deck];
    return d ? (d.beatGrid?.bpm ?? d.track?.bpm ?? null) : null;
  }

  /** Beat length in track seconds, or null without a BPM. */
  beatLength(deck: number): number | null {
    const b = this.baseBpm(deck);
    return b ? 60 / b : null;
  }

  /**
   * Called ~25×/s by the app: keeps synced decks phase-locked to the master
   * with tiny, inaudible speed corrections (never jumps).
   */
  tick(): void {
    this.decayAutoEq();
    this.handOverStoppedMaster();
    const m = this.state.masterDeck;
    if (m === null) return;
    for (let f = 0; f < this.deckCount; f++) {
      const fd = this.state.decks[f];
      if (f === m || !fd.sync || fd.status !== "ready") continue;
      const base = this.followRate(f, m);
      if (!base) continue;
      const err = this.phaseError(f, m);
      let rate = base.rate;
      const recentlyNudged = Date.now() - (this.lastNudge[f] ?? 0) < NUDGE_HOLDOFF_MS;
      if (err !== null && !recentlyNudged && Math.abs(err) > PHASE_DEADBAND_BEATS) {
        // Remove the error over about one second: Δrate = error (track seconds) per second.
        const bl = this.beatLength(f)!;
        rate += clamp(-err * bl, -PHASE_MAX_CORRECTION * base.rate, PHASE_MAX_CORRECTION * base.rate);
      }
      this.setAudioRate(f, rate);
    }
  }

  /** Follower rate that matches the master's BPM (half/double tempo allowed), or null. */
  private followRate(f: number, m: number): { rate: number; multiple: number } | null {
    const bf = this.baseBpm(f);
    const bm = this.baseBpm(m);
    if (!bf || !bm) return null;
    const target = bm * this.state.decks[m].rate;
    let best = { rate: target / bf, multiple: 1 };
    for (const k of [0.5, 2]) {
      const r = (target * k) / bf;
      if (Math.abs(r - 1) < Math.abs(best.rate - 1)) best = { rate: r, multiple: k };
    }
    return best;
  }

  /**
   * Beat-phase difference follower − master in follower beats, wrapped to half a beat of the faster
   * deck; null when phase can't be compared. Half/double-time pairs lock too: a double-time follower
   * puts two beats on every master beat, a half-time follower's beats land on every other master beat.
   * Phase always comes from each deck's own beat grid (a hand-corrected grid is what's used).
   */
  phaseError(f: number, m: number): number | null {
    const fd = this.state.decks[f];
    const md = this.state.decks[m];
    if (!fd || !md) return null;
    const fr = this.followRate(f, m);
    if (!fd.beatGrid || !md.beatGrid || !fr) return null;
    if (!fd.playing || !md.playing || fd.scratching || md.scratching || fd.jogTouched || md.jogTouched) return null;
    const bf = (this.audio.getPosition(f) - fd.beatGrid.firstBeat) / (60 / fd.beatGrid.bpm);
    const bm = (this.audio.getPosition(m) - md.beatGrid.firstBeat) / (60 / md.beatGrid.bpm);
    const k = fr.multiple; // follower beats per master beat at the matched tempo (0.5, 1 or 2)
    if (k >= 1) {
      const e = bf - k * bm;
      return e - Math.round(e);
    }
    const em = bf / k - bm; // in master beats
    return (em - Math.round(em)) * k;
  }

  /** Follower beats per master beat at the matched tempo (1, or 0.5 / 2 for half/double time), or null. */
  syncMultiple(f: number, m: number): number | null {
    return this.followRate(f, m)?.multiple ?? null;
  }

  /**
   * Master handover policy (docs/architecture/four-deck-performance-engine.md §11): while the master deck
   * isn't playing (paused, ended, ejected, being reloaded) and another synced deck is, that deck becomes the
   * master — an audible one first, then the lowest deck number. Its tempo is already matched, so nothing
   * jumps. With no synced deck playing, the master stays where it is.
   */
  private handOverStoppedMaster(): void {
    const m = this.state.masterDeck;
    const md = m === null ? null : this.state.decks[m];
    if (md && md.status === "ready" && md.playing) return;
    const next = this.syncedSuccessor(m ?? -1);
    if (next !== null) this.becomeMaster(next);
  }

  private syncedSuccessor(except: number): number | null {
    let best: number | null = null;
    let bestAudible = false;
    for (let i = 0; i < this.deckCount; i++) {
      const d = this.state.decks[i];
      if (i === except || !d.sync || !d.playing || d.status !== "ready" || !this.baseBpm(i)) continue;
      const audible = this.channelRouting(i).outputGain > 0.001;
      if (best === null || (audible && !bestAudible)) {
        best = i;
        bestAudible = audible;
      }
    }
    return best;
  }

  private becomeMaster(deck: number): void {
    this.patchState({ masterDeck: deck });
    // Drop whatever small phase correction the follower loop had applied: its matched rate is exact.
    this.setAudioRate(deck, this.state.decks[deck].rate);
    this.log.info("engine", `Deck ${deckLetter(deck)} is now the tempo master`);
  }

  /** Loading a new track onto the master deck must not retempo the synced decks: hand the master on first. */
  private releaseMasterForLoad(deck: number): void {
    if (this.state.masterDeck !== deck) return;
    const next = this.syncedSuccessor(deck);
    if (next !== null) this.becomeMaster(next);
    else this.patchState({ masterDeck: null });
  }

  /** Training: while locked, SYNC can't be switched on (from any input) and is switched off now. */
  private syncLock: string | null = null;
  lockSync(reason: string | null): void {
    this.syncLock = reason;
    if (reason) for (const d of this.state.decks) if (d.sync) this.patchDeck(d.index, { sync: false });
  }
  isSyncLocked(): boolean {
    return this.syncLock !== null;
  }

  private toggleSync(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    if (!d.sync && this.syncLock) {
      this.log.info("engine", this.syncLock);
      return;
    }
    if (d.sync) {
      this.patchDeck(deck, { sync: false });
      return;
    }
    if (!this.baseBpm(deck)) {
      this.log.warn("engine", `Deck ${deckLetter(deck)}: can't SYNC yet — no BPM (analysis still running?)`);
      return;
    }
    let m = this.state.masterDeck;
    if (m === null || m === deck || !this.baseBpm(m) || this.state.decks[m].status !== "ready") {
      m = this.pickMaster(deck);
      if (m === null) {
        // Nothing to follow: this deck leads.
        this.patchState({ masterDeck: deck });
        this.patchDeck(deck, { sync: true });
        return;
      }
      this.patchState({ masterDeck: m });
    }
    this.patchDeck(deck, { sync: true });
    this.matchTempo(deck, m);
    // Both playing: snap onto the beat once (short de-clicked jump), then the phase lock keeps it there.
    const err = this.phaseError(deck, m);
    const bl = this.beatLength(deck);
    if (err !== null && bl && Math.abs(err) > 0.02) this.moveTo(deck, this.audio.getPosition(deck) - err * bl);
  }

  /** Another loaded deck with a BPM, preferring one that is playing. */
  private pickMaster(except: number): number | null {
    let best: number | null = null;
    for (let i = 0; i < this.deckCount; i++) {
      const d = this.state.decks[i];
      if (i === except || d.status !== "ready" || !this.baseBpm(i)) continue;
      if (best === null || (d.playing && !this.state.decks[best].playing)) best = i;
    }
    return best;
  }

  /** Make a deck the tempo master (synced decks follow it). */
  setMaster(deck: number): void {
    const d = this.state.decks[deck];
    if (!d || d.status !== "ready") return;
    this.patchState({ masterDeck: deck });
    this.syncFollowers();
  }

  private reassignMaster(leaving: number): void {
    const next = this.pickMaster(leaving);
    this.patchState({ masterDeck: next });
  }

  /** Re-match every synced follower's tempo (after the master's tempo or grid changed). */
  private syncFollowers(): void {
    const m = this.state.masterDeck;
    if (m === null) return;
    for (let f = 0; f < this.deckCount; f++) if (f !== m && this.state.decks[f].sync) this.matchTempo(f, m);
  }

  private matchTempo(f: number, m: number): void {
    const r = this.followRate(f, m);
    if (r) this.setRateDirect(f, r.rate);
  }

  /** Set an exact playback rate, widening the tempo range if needed so the slider stays truthful. */
  setRateDirect(deck: number, rate: number): void {
    const d = this.state.decks[deck];
    let range = d.tempoRange;
    if (Math.abs(rate - 1) > range + 1e-9) range = TEMPO_RANGES.find((r) => r >= Math.abs(rate - 1)) ?? 1;
    const tempo = clamp((rate - 1) / range, -1, 1);
    this.setAudioRate(deck, rate);
    this.patchDeck(deck, { tempo, rate, tempoRange: range });
    this.applyAllFx();
  }

  /**
   * Auto DJ's pre-transition tempo lead-in: nudges this deck's rate toward `targetRate` by at
   * most `maxStep`, recomputed fresh every call so it self-corrects as both decks move. A no-op
   * once the DJ has taken manual control of this deck's tempo since its track loaded. Returns
   * the deck's rate after the step (unchanged if not eligible).
   */
  stepTempoLeadIn(deck: number, targetRate: number, maxStep: number): number {
    if (!this.state.tempoLeadInActive[deck]) return this.state.decks[deck].rate;
    const current = this.state.decks[deck].rate;
    const delta = clamp(targetRate - current, -maxStep, maxStep);
    if (delta === 0) return current;
    const next = current + delta;
    this.setRateDirect(deck, next);
    return next;
  }

  // ───────────────────────────── LOOPS ─────────────────────────────

  private rolls: ({ origin: number; startedAt: number; rate: number; prev: LoopState | null } | null)[] = [];
  private warnedNoBpm = new Set<number>();

  /**
   * Seek (waveform click, CUE, jog search, saved loop recall…). An explicit seek ends any slip: the DJ chose
   * a new place, so there is nothing to return to. Leaving an active loop's range exits the loop.
   */
  seekTo(deck: number, seconds: number): void {
    this.cancelSlip(deck);
    this.moveTo(deck, seconds);
  }

  /** Seek without touching slip (internal: hot cue jumps, beat jumps, sync snap). */
  private moveTo(deck: number, seconds: number): void {
    const d = this.state.decks[deck];
    const t = clamp(seconds, 0, Math.max(0, d.duration));
    const lp = d.loop;
    if (lp?.active && (t < lp.start - 0.001 || t >= lp.end)) this.setLoop(deck, { ...lp, active: false });
    this.audio.seek(deck, t);
  }

  /** `keepAdjust`: used by the live jog drag itself, so it doesn't cancel the mode it's driving. */
  private setLoop(deck: number, loop: LoopState | null, keepAdjust = false): void {
    const before = this.state.decks[deck];
    const wasActive = !!before.loop?.active;
    const patch: Partial<DeckState> = { loop };
    if (!keepAdjust && before.loopOutAdjust) patch.loopOutAdjust = false;
    this.patchDeck(deck, patch);
    this.audio.setLoop(deck, loop?.active ? { start: loop.start, end: loop.end } : null);
    // SLIP: a loop started on a playing deck is temporary — leaving it returns to where the track would be.
    if (this.rolls[deck] || this.restoringPreparation) return;
    const d = this.state.decks[deck];
    if (!wasActive && loop?.active && d.slip && d.playing) this.beginSlip(deck, "loop");
    else if (wasActive && !loop?.active && this.slipShadow[deck]?.cause === "loop") this.endSlip(deck, true);
  }

  private beatLenOrDefault(deck: number): number {
    const bl = this.beatLength(deck);
    if (bl) return bl;
    if (!this.warnedNoBpm.has(deck)) {
      this.warnedNoBpm.add(deck);
      this.log.warn("engine", `Deck ${deckLetter(deck)}: no BPM yet — loops assume 120 BPM until the track is analysed.`);
    }
    return 0.5;
  }

  /** Nearest beat-grid position (quantize), or t itself without a grid. */
  private quantize(deck: number, t: number): number {
    const g = this.state.decks[deck].beatGrid;
    if (!g) return t;
    const bl = 60 / g.bpm;
    const q = g.firstBeat + Math.round((t - g.firstBeat) / bl) * bl;
    return Math.abs(q - t) < bl * 0.5 ? Math.max(0, q) : t;
  }

  /** Auto loop of `beats` starting on the beat (or sub-beat) the playhead is in; pressing the same size again exits. */
  beatLoop(deck: number, beats: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    if (d.loop?.active && d.loop.beats === beats) {
      this.setLoop(deck, { ...d.loop, active: false });
      return;
    }
    this.setLoop(deck, this.makeBeatLoop(deck, beats));
  }

  private makeBeatLoop(deck: number, beats: number): LoopState {
    const d = this.state.decks[deck];
    const bl = this.beatLenOrDefault(deck);
    const len = beats * bl;
    const pos = this.audio.getPosition(deck);
    let start = pos;
    if (d.beatGrid && d.quantize) {
      const unit = beats >= 1 ? bl : len;
      start = d.beatGrid.firstBeat + Math.floor((pos - d.beatGrid.firstBeat) / unit + 1e-6) * unit;
      if (start < 0 || start + len <= pos) start = pos;
    }
    return { start, end: Math.min(start + len, d.duration), beats, active: true };
  }

  /**
   * Beat roll: loops `beats` while held; on release playback continues where the track would have been
   * (always slip, whatever the SLIP setting). Holding several sizes plays the newest; releasing it falls
   * back to the next one still held; the roll ends when the last is released. Shares the slip shadow.
   */
  private loopRoll(deck: number, beats: number, down: boolean): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    const stack = (this.rollStack[deck] ??= []);
    if (down) {
      if (!this.rolls[deck] && this.blocked(deck, "Beat roll")) return;
      if (!this.rolls[deck]) {
        this.rolls[deck] = { origin: this.audio.getPosition(deck), startedAt: this.now(), rate: d.playing ? d.rate : 0, prev: d.loop };
        // A roll inside a slip loop keeps that shadow (it already knows where the track would be).
        if (this.slipShadow[deck]) this.slipShadow[deck]!.cause = "roll";
        else this.beginSlip(deck, "roll");
      }
      const i = stack.indexOf(beats);
      if (i >= 0) stack.splice(i, 1);
      stack.push(beats);
      this.setLoop(deck, this.makeBeatLoop(deck, beats));
      this.patchDeck(deck, { roll: beats });
      return;
    }
    const i = stack.indexOf(beats);
    if (i < 0) return;
    stack.splice(i, 1);
    if (stack.length) {
      const next = stack[stack.length - 1];
      if (next !== this.state.decks[deck].roll) {
        this.setLoop(deck, this.makeBeatLoop(deck, next));
        this.patchDeck(deck, { roll: next });
      }
      return;
    }
    this.finishRoll(deck);
  }

  private finishRoll(deck: number): void {
    const r = this.rolls[deck];
    this.rollStack[deck] = [];
    if (!r) return;
    this.rolls[deck] = null;
    this.setLoop(deck, r.prev ? { ...r.prev, active: false } : null);
    this.patchDeck(deck, { roll: null });
    this.endSlip(deck, true);
  }

  // ───────────────────────────── SLIP ─────────────────────────────

  /** Bring the shadow up to now (at the deck's rate while playing). Called before play/rate changes. */
  private advanceSlip(deck: number): void {
    const sh = this.slipShadow[deck];
    if (!sh) return;
    const d = this.state.decks[deck];
    const t = this.now();
    // The rate the audio engine is really playing at (SYNC's phase corrections included), not just the fader's.
    if (d.playing) sh.pos += ((t - sh.at) / 1000) * (this.audioRate[deck] ?? d.rate);
    sh.at = t;
  }

  /** Every playback-rate change goes through here, so slip shadows integrate the real rate. */
  private setAudioRate(deck: number, rate: number): void {
    if (this.slipShadow[deck]) this.advanceSlip(deck);
    this.audioRate[deck] = rate;
    this.audio.setRate(deck, rate);
  }

  private beginSlip(deck: number, cause: SlipCause): void {
    if (this.slipShadow[deck]) {
      this.slipShadow[deck]!.cause = cause;
      return;
    }
    this.slipShadow[deck] = { pos: this.audio.getPosition(deck), at: this.now(), cause };
    this.patchDeck(deck, { slipping: true });
  }

  /** End the temporary action; `back` = jump to where the track would be now. */
  private endSlip(deck: number, back: boolean): void {
    if (!this.slipShadow[deck]) return;
    this.advanceSlip(deck);
    const d = this.state.decks[deck];
    const pos = this.slipShadow[deck]!.pos;
    this.slipShadow[deck] = null;
    this.patchDeck(deck, { slipping: false });
    if (!back || d.status !== "ready") return;
    // Past the end: park just before it (the deck stops there) rather than seeking off the track.
    this.audio.seek(deck, clamp(pos, 0, Math.max(0, d.duration - 0.001)));
  }

  /** Forget the shadow without moving (explicit seek, track load, slip switched off). */
  private cancelSlip(deck: number): void {
    if (!this.slipShadow[deck]) return;
    this.slipShadow[deck] = null;
    this.patchDeck(deck, { slipping: false });
  }

  /** Where the track would be without the temporary action (null when not slipping). */
  getSlipPosition(deck: number): number | null {
    if (!this.slipShadow[deck]) return null;
    this.advanceSlip(deck);
    return this.slipShadow[deck]!.pos;
  }

  /** SLIP on/off. Switching it off mid-action keeps playing from here (the shadow is discarded). */
  setSlip(deck: number, on: boolean): void {
    const d = this.state.decks[deck];
    if (!d || d.slip === on) return;
    if (!on && this.slipShadow[deck] && this.slipShadow[deck]!.cause !== "roll") this.cancelSlip(deck);
    this.patchDeck(deck, { slip: on });
  }

  /**
   * End every temporary performance action on a deck: beat roll, slip (returning to the shadow) and an
   * active loop. Used by "performance exit" buttons and as the safety net when a controller disappears.
   */
  exitPerformance(deck: number): void {
    const d = this.state.decks[deck];
    if (!d || d.status !== "ready") return;
    this.endMotion(deck);
    if (this.rolls[deck]) this.finishRoll(deck);
    if (this.state.decks[deck].loop?.active) this.setLoop(deck, { ...this.state.decks[deck].loop!, active: false });
    this.endSlip(deck, true);
  }

  // ───────────────────────────── LIVE MOTION (Launchpad Live FX) ─────────────────────────────

  /**
   * Reverse / vinyl brake / tape-stop / backspin / automatic scratch on a playing deck. Always slips: when it ends the
   * track lands where it would have been. One motion per deck at a time. Returns false when it can't start.
   */
  startMotion(deck: number, kind: MotionKind): boolean {
    const d = this.state.decks[deck];
    if (!d || d.status !== "ready" || !d.playing || d.scratching || d.jogTouched) return false;
    if (this.blocked(deck, `${kind} effect`)) return false;
    if (this.motions[deck]) this.endMotion(deck);
    this.beginSlip(deck, "motion");
    const m = { kind, timer: null as ReturnType<typeof setInterval> | null, t0: this.now(), last: 0 };
    this.motions[deck] = m;
    if (kind === "reverse" || kind === "brake" || kind === "tape") this.audio.setMotion(deck, kind);
    else {
      this.beginScratch(deck);
      m.timer = setInterval(() => this.motionTick(deck), 25);
    }
    this.patchDeck(deck, {});
    return true;
  }

  /** Drives backspin and the automatic scratch (called by the interval; public so tests can step it on the manual clock). */
  motionTick(deck: number): void {
    const m = this.motions[deck];
    const d = this.state.decks[deck];
    if (!m) return;
    if (!d?.playing || d.status !== "ready") { this.endMotion(deck); return; }
    const e = (this.now() - m.t0) / 1000;
    if (m.kind === "spin") {
      const SPIN_S = 1;
      if (e >= SPIN_S) { this.endMotion(deck); return; }
      // The record is thrown backwards ~6x and slows to a stop; letting go eases the platter back up to speed.
      this.scratchBy(deck, -6 * (1 - e / SPIN_S) * (e - m.last));
    } else if (m.kind === "scratch") {
      // A baby scratch: ±90 ms of record, once per eighth note.
      const period = Math.max(0.2, 30 / (this.getBpm(deck) ?? 120));
      const x = (t: number) => 0.09 * Math.sin((2 * Math.PI * t) / period);
      this.scratchBy(deck, x(e) - x(m.last));
    }
    m.last = e;
  }

  endMotion(deck: number): void {
    const m = this.motions[deck];
    if (!m) return;
    this.motions[deck] = null;
    if (m.timer) clearInterval(m.timer);
    if (m.kind === "spin" || m.kind === "scratch") this.endScratch(deck);
    else this.audio.setMotion(deck, null);
    if (this.slipShadow[deck]?.cause === "motion") this.endSlip(deck, true);
    this.patchDeck(deck, {});
  }

  /** White-noise riser on the master bus: 0 = off … 1; the high-pass opens as the level rises. */
  setNoiseRise(level: number): void {
    const v = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    this.noiseLevel = v;
    this.audio.setNoise(v, 400 * Math.pow(22.5, v));
  }

  getNoiseRise(): number {
    return this.noiseLevel;
  }

  // ───────────────────────────── BEAT JUMP ─────────────────────────────

  /** Refuse a time-moving performance action while something else (Auto DJ) owns the deck's timing. */
  private blocked(deck: number, what: string): boolean {
    const why = this.performanceGuard?.(deck) ?? null;
    if (!why) return false;
    const last = this.warnedGuard.get(deck) ?? -Infinity;
    if (this.now() - last > 3000) {
      this.warnedGuard.set(deck, this.now());
      this.log.warn("engine", `${what} on deck ${deckLetter(deck)} ignored: ${why}`);
    }
    return true;
  }

  /** Install the ownership check (createApp: Auto DJ mid-transition owns decks A/B). */
  setPerformanceGuard(fn: ((deck: number) => string | null) | null): void {
    this.performanceGuard = fn;
  }

  performanceBlocked(deck: number): string | null {
    return this.performanceGuard?.(deck) ?? null;
  }

  /**
   * Jump `beats` (negative = back) on the beat grid, keeping the beat phase (always a whole number of beats).
   *  - No BPM at all → refused with a message. Unreliable/estimated grid → jumps, with a one-time warning
   *    per track (and controllers show it as such) — never presented as exact.
   *  - Active loop → the loop moves with the playhead (stays looping); refused if it would leave the track.
   *  - Before the start → lands on the earliest same-phase beat; past the end → refused (no accidental stop).
   *  - Rate, key lock and SYNC are untouched: it is a seek of an exact number of beats.
   *  - With SLIP on and "slip beat jumps" enabled, the jump is temporary: release returns.
   */
  beatJump(deck: number, beats: number, down = true): void {
    const d = this.state.decks[deck];
    if (!down) {
      if (this.slipShadow[deck]?.cause === "beatjump") this.endSlip(deck, true);
      return;
    }
    if (!d || d.status !== "ready" || !beats) return;
    const bl = this.beatLength(deck);
    if (!bl) {
      this.log.warn("engine", `Deck ${deckLetter(deck)}: no BPM yet — beat jump needs a beat grid (analysis still running?)`);
      return;
    }
    if (this.blocked(deck, "Beat jump")) return;
    const status = gridStatus(d.beatGrid);
    const key = `${deck}:${d.track?.ref ?? ""}`;
    if ((status === "unreliable" || status === "none") && !this.warnedGrid.has(key)) {
      this.warnedGrid.add(key);
      this.log.warn("engine", `Deck ${deckLetter(deck)}: beat jumps use ${status === "none" ? "the track's tagged BPM (no analysed grid)" : "an unreliable beat grid"} — check it in the Beat grid editor`);
    }
    const pos = this.audio.getPosition(deck);
    let delta = beats * bl;
    let target = pos + delta;
    if (target < 0) {
      target += Math.ceil(-target / bl - 1e-9) * bl;
      delta = target - pos;
    }
    if (target > d.duration - 0.05) {
      this.log.info("engine", `Deck ${deckLetter(deck)}: beat jump past the end of the track ignored`);
      return;
    }
    if (Math.abs(delta) < 1e-6) return;
    if (d.slip && d.playing && this.settings.slipBeatJump && !this.slipShadow[deck]) this.beginSlip(deck, "beatjump");
    const lp = d.loop;
    if (lp?.active) {
      if (lp.start + delta < 0 || lp.end + delta > d.duration) {
        this.log.info("engine", `Deck ${deckLetter(deck)}: beat jump would move the loop off the track — ignored`);
        return;
      }
      this.setLoop(deck, { ...lp, start: lp.start + delta, end: lp.end + delta }, true);
    }
    this.audio.seek(deck, target);
  }

  setBeatJumpSize(deck: number, beats: number): void {
    const d = this.state.decks[deck];
    if (!d || !(beats > 0)) return;
    this.patchDeck(deck, { beatJumpSize: clamp(beats, 0.125, 64) });
  }

  // ───────────────────────────── PERFORMANCE FX ─────────────────────────────

  /** The FX unit a deck's performance effects use: one already feeding the deck, else FX1 for A/C, FX2 for B/D. */
  private fxUnitFor(deck: number): number {
    const u = this.state.fx.findIndex((f) => f.decks[deck]);
    return u >= 0 ? u : deck % 2;
  }

  /** Is an effect of `type` running on a unit that feeds this deck? */
  deckFxActive(deck: number, type: FxType): boolean {
    return this.state.fx.some((f) => f.decks[deck] && f.slots.some((s) => s.on && s.type === type));
  }

  /**
   * Switch an effect on/off for one deck from a performance pad, using the existing FX units and DSP.
   * Uses a slot that already holds that effect; otherwise borrows a slot (the one that is off, or FX3)
   * and puts the original effect back afterwards — the saved FX assignments are never changed. Routes
   * the unit to the deck if needed, and undoes that too.
   */
  setDeckFx(deck: number, type: FxType, on: boolean): void {
    if (deck < 0 || deck >= this.deckCount || !FX_TYPES.includes(type)) return;
    const key = `${deck}:${type}`;
    if (on) {
      if (this.perfFx.has(key)) return;
      if (this.blocked(deck, "Effect")) return;
      const u = this.fxUnitFor(deck);
      const unit = this.state.fx[u];
      let k = unit.slots.findIndex((s) => s.type === type);
      let borrowed: { type: FxType; on: boolean } | null = null;
      if (k < 0) {
        const taken = new Set([...this.perfFx.values()].filter((r) => r.u === u).map((r) => r.k));
        const free = [2, 1, 0].filter((i) => !taken.has(i));
        k = free.find((i) => !unit.slots[i].on) ?? free[0] ?? 2;
        borrowed = { type: unit.slots[k].type, on: unit.slots[k].on };
      }
      const assigned = !unit.decks[deck];
      if (assigned) {
        const decks = unit.decks.slice();
        decks[deck] = true;
        this.patchFx(u, { decks });
      }
      this.patchSlot(u, k, { type, on: true });
      this.perfFx.set(key, { u, k, borrowed, assigned });
      return;
    }
    const r = this.perfFx.get(key);
    if (!r) {
      // Switched on elsewhere (FX bar, DDJ-SB): switch that slot off.
      const u = this.state.fx.findIndex((f) => f.decks[deck] && f.slots.some((s) => s.on && s.type === type));
      if (u >= 0) this.patchSlot(u, this.state.fx[u].slots.findIndex((s) => s.on && s.type === type), { on: false });
      return;
    }
    this.perfFx.delete(key);
    const slot = this.state.fx[r.u].slots[r.k];
    // Put a borrowed slot back — unless someone has changed its effect since.
    if (r.borrowed && slot.type === type) this.patchSlot(r.u, r.k, { type: r.borrowed.type, on: r.borrowed.on });
    else this.patchSlot(r.u, r.k, { on: false });
    if (r.assigned && ![...this.perfFx.values()].some((x) => x.u === r.u && x.assigned)) {
      const decks = this.state.fx[r.u].decks.slice();
      decks[deck] = false;
      this.patchFx(r.u, { decks });
    }
  }

  /**
   * A send effect (echo, delay, reverb) on ONE stem of a deck: the deck's FX unit is targeted at that stem,
   * so only that stem feeds the effect (the worklet's per-unit stem send) — a genuine stem effect. Insert
   * effects (filter, gate, roll, flanger…) process the whole channel and are refused here. One stem per FX
   * unit at a time: a new stem effect on the same unit retargets it. Needs separated stems at the playhead.
   */
  setStemFx(deck: number, k: number, type: FxType, on: boolean): boolean {
    if (!STEM_SEND_FX.includes(type) || k < 0 || k > 3 || !this.state.decks[deck]) return false;
    const stem = STEM_NAMES[k];
    const key = `${deck}:stem:${stem}:${type}`;
    if (!on) {
      const r = this.stemFx.get(key);
      if (!r) return false;
      this.stemFx.delete(key);
      this.setDeckFx(deck, type, false);
      if (![...this.stemFx.values()].some((x) => x.u === r.u)) this.patchFx(r.u, { target: r.prevTarget });
      return true;
    }
    if (this.stemFx.has(key)) return true;
    const ready = this.stemReadiness(deck);
    if (ready !== "ready" && ready !== "partial") {
      this.log.warn("engine", `Deck ${deckLetter(deck)}: stem effects need separated stems (STEMS ${ready})`);
      return false;
    }
    if (this.blocked(deck, "Stem effect")) return false;
    const u = this.fxUnitFor(deck);
    // The unit's target before ANY stem effect took it (restored when the last one goes off).
    const prevTarget = [...this.stemFx.values()].find((r) => r.u === u)?.prevTarget ?? this.state.fx[u].target;
    // Retargeting the unit ends any other stem effect on it.
    for (const [other, r] of [...this.stemFx]) if (r.u === u && !other.includes(`:stem:${stem}:`)) {
      this.stemFx.delete(other);
      const [od, , , ot] = other.split(":");
      this.setDeckFx(Number(od), ot as FxType, false);
    }
    this.patchFx(u, { target: stem });
    this.setDeckFx(deck, type, true);
    this.stemFx.set(key, { u, prevTarget });
    return true;
  }

  stemFxActive(deck: number, k: number, type: FxType): boolean {
    return this.stemFx.has(`${deck}:stem:${STEM_NAMES[k]}:${type}`) && this.deckFxActive(deck, type);
  }

  private stemFx = new Map<string, { u: number; prevTarget: FxTarget }>();

  /**
   * FX unit reset: performance effects on the unit are released first (so borrowed slots are put back as
   * Phase 2A promises, and stem effects give the unit's target back), then every slot goes off and the level
   * and parameters return to their defaults. Effect choices and deck assignment are kept.
   */
  resetFxUnit(u: number): void {
    if (!this.state.fx[u]) return;
    for (const [key, r] of [...this.stemFx]) if (r.u === u) {
      const [d, , stem, type] = key.split(":");
      this.setStemFx(Number(d), STEM_NAMES.indexOf(stem as StemName), type as FxType, false);
    }
    for (const [key, r] of [...this.perfFx]) if (r.u === u) {
      const [d, type] = key.split(":");
      this.setDeckFx(Number(d), type as FxType, false);
    }
    const f = this.state.fx[u];
    this.patchFx(u, { slots: f.slots.map((s) => ({ ...s, on: false, param: 0.5 })), mix: 0.5 });
  }

  /** Every effect on this deck off (performance effects undone, other slots on its units switched off). */
  deckFxOff(deck: number): void {
    for (const key of [...this.stemFx.keys()]) if (key.startsWith(`${deck}:stem:`)) {
      const [, , stem, type] = key.split(":");
      this.setStemFx(deck, STEM_NAMES.indexOf(stem as StemName), type as FxType, false);
    }
    for (const key of [...this.perfFx.keys()]) if (key.startsWith(`${deck}:`)) this.setDeckFx(deck, key.split(":")[1] as FxType, false);
    this.state.fx.forEach((f, u) => {
      if (f.decks[deck] && f.slots.some((s) => s.on)) this.patchFx(u, { slots: f.slots.map((s) => ({ ...s, on: false })) });
    });
  }

  private loopIn(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    this.patchDeck(deck, {
      loopIn: this.quantize(deck, this.audio.getPosition(deck)),
      ...(d.loopOutAdjust ? { loopOutAdjust: false } : null),
    });
  }

  /** LOOP OUT: create the manual loop, or — pressed again on an already-active one — toggle live Adjust Loop Out. */
  private loopOut(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    if (d.loopIn == null && d.loop?.active) {
      this.toggleLoopOutAdjust(deck);
      return;
    }
    const start = d.loopIn ?? d.loop?.start ?? null;
    if (start === null) return;
    const end = this.quantize(deck, this.audio.getPosition(deck));
    if (end - start < 0.01) return;
    const bl = this.beatLength(deck);
    const beats = bl ? Math.round(((end - start) / bl) * 100) / 100 : null;
    this.patchDeck(deck, { loopIn: null });
    this.setLoop(deck, { start, end, beats, active: true });
  }

  /** EXIT while looping; RELOOP (jump back into the last loop) otherwise. */
  private loopExit(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready" || !d.loop) return;
    if (d.loop.active) {
      this.setLoop(deck, { ...d.loop, active: false });
      return;
    }
    const pos = this.audio.getPosition(deck);
    this.setLoop(deck, { ...d.loop, active: true });
    if (pos < d.loop.start || pos >= d.loop.end) this.audio.seek(deck, d.loop.start);
  }

  private resizeLoop(deck: number, factor: number): void {
    const d = this.state.decks[deck];
    const lp = d.loop;
    if (!lp) return;
    const len = (lp.end - lp.start) * factor;
    if (len < 0.01 || lp.start + len > d.duration) return;
    const next: LoopState = { ...lp, end: lp.start + len, beats: lp.beats ? lp.beats * factor : null };
    this.setLoop(deck, next);
    const pos = this.audio.getPosition(deck);
    if (lp.active && pos >= next.end) this.audio.seek(deck, next.start + ((pos - next.start) % len));
  }

  private moveLoop(deck: number, dir: 1 | -1): void {
    const d = this.state.decks[deck];
    const lp = d.loop;
    if (!lp) return;
    const shift = (lp.end - lp.start) * dir;
    if (lp.start + shift < 0 || lp.end + shift > d.duration) return;
    this.setLoop(deck, { ...lp, start: lp.start + shift, end: lp.end + shift });
    if (lp.active) this.audio.seek(deck, clamp(this.audio.getPosition(deck) + shift, 0, d.duration));
  }

  /** LOOP OUT pressed again on an active manual loop: enter/leave live jog-driven Adjust Loop Out. */
  private toggleLoopOutAdjust(deck: number): void {
    const d = this.state.decks[deck];
    if (!d.loop?.active) return;
    if (d.loopOutAdjust) {
      this.setLoop(deck, d.loop); // finish: persist the edited end, hand the jog wheel back to normal behaviour
      return;
    }
    this.patchDeck(deck, { loopOutAdjust: true });
  }

  /**
   * Live-drag the active loop's end by `deltaSeconds` (IN stays fixed). Clamped to the track
   * and the engine's minimum loop length; if the new end falls behind the playhead, wraps it
   * back into the loop (the normal loop-wrap behaviour `resizeLoop`/`moveLoop` already use).
   */
  private adjustLoopOutBy(deck: number, deltaSeconds: number): void {
    const d = this.state.decks[deck];
    const lp = d.loop;
    if (!lp?.active) return;
    const MIN_LOOP_S = 0.01;
    const end = clamp(lp.end + deltaSeconds, lp.start + MIN_LOOP_S, d.duration);
    if (end === lp.end) return;
    this.setLoop(deck, { ...lp, end, beats: null }, true);
    const len = end - lp.start;
    const pos = this.audio.getPosition(deck);
    if (pos >= end) this.audio.seek(deck, lp.start + ((pos - lp.start) % len));
  }

  /** Leaves Adjust Loop Out on every deck that's in it — e.g. its controller disconnected. */
  exitAllLoopOutAdjust(): void {
    for (let i = 0; i < this.deckCount; i++) {
      const d = this.state.decks[i];
      if (d.loopOutAdjust) this.setLoop(i, d.loop);
    }
  }

  /** Current tempo of a deck in BPM (analysed or metadata BPM x pitch), or null. */
  getBpm(deck: number): number | null {
    const d = this.state.decks[deck];
    if (!d) return null;
    const base = d.beatGrid?.bpm ?? d.track?.bpm ?? null;
    return base ? base * d.rate : null;
  }

  getPosition(deck: number): number {
    return this.audio.getPosition(deck);
  }

  /** Cumulative jog ticks since start (for calibrating ticks-per-revolution). */
  getJogTicks(deck: number): number {
    return this.jogTicks[deck] ?? 0;
  }

  resetJogTicks(deck: number): void {
    this.jogTicks[deck] = 0;
  }

  /**
   * Controller feedback (LEDs). Returns 0..1 for a feedback key such as
   * "deck1.playing", "deck1.hotcue.3", "mixer.channel2.cue".
   */
  getFeedback(key: string): number {
    const deckMatch = /^deck(\d+)\.(.+)$/.exec(key);
    if (deckMatch) {
      const d = this.state.decks[Number(deckMatch[1]) - 1];
      if (!d) return 0;
      const f = deckMatch[2];
      switch (f) {
        case "playing":
          return d.playing ? 1 : 0;
        case "cue":
          return d.playing || d.previewing || (d.status === "ready" && this.isAtCue(d.index)) ? 1 : 0;
        case "sync":
          return d.sync ? 1 : 0;
        case "master":
          return this.state.masterDeck === d.index ? 1 : 0;
        case "loop":
          return d.loop?.active ? 1 : 0;
        case "keylock":
          return d.keylock ? 1 : 0;
        case "pitchshift":
          return d.pitchShift !== 0 ? 1 : 0;
        case "motion":
          return this.motions[d.index] ? 1 : 0;
        case "vinyl":
          return d.vinyl ? 1 : 0;
        case "loaded":
          return d.status === "ready" ? 1 : 0;
      }
      if (f === "stems") return d.stems.enabled ? 1 : 0;
      if (f === "slip") return d.slip ? 1 : 0;
      if (f === "slipping") return d.slipping ? 1 : 0;
      if (f === "quantize") return d.quantize ? 1 : 0;
      if (f === "roll") return d.roll !== null ? 1 : 0;
      if (f === "grid.reliable") {
        const g = gridStatus(d.beatGrid);
        return g === "manual" || g === "analysed" ? 1 : 0;
      }
      if (f === "performance.blocked") return this.performanceBlocked(d.index) ? 1 : 0;
      const mm = /^motion\.(\w+)$/.exec(f);
      if (mm) return this.motions[d.index]?.kind === mm[1] ? 1 : 0;
      const psm = /^pitchshift\.(up|down)\.(\d+)$/.exec(f);
      if (psm) return d.pitchShift === (psm[1] === "up" ? 1 : -1) * Number(psm[2]) ? 1 : 0;
      const fxm = /^fx\.(\w+)$/.exec(f);
      if (fxm) return this.deckFxActive(d.index, fxm[1] as FxType) ? 1 : 0;
      const sfx = /^stem\.(\w+)\.fx\.(\w+)$/.exec(f);
      if (sfx) return this.stemFxActive(d.index, STEM_NAMES.indexOf(sfx[1] as StemName), sfx[2] as FxType) ? 1 : 0;
      const ssolo = /^stem\.(\w+)\.solo$/.exec(f);
      if (ssolo) return d.stems.soloed?.[STEM_NAMES.indexOf(ssolo[1] as StemName)] ? 1 : 0;
      const sm = /^stem\.(\w+)$/.exec(f);
      if (sm) {
        const k = STEM_NAMES.indexOf(sm[1] as StemName);
        return k >= 0 && d.stems.enabled && this.stemGains(d.index)[k] > 0 ? 1 : 0;
      }
      const hc = /^hotcue\.(\d+)$/.exec(f);
      if (hc) return d.hotcues[Number(hc[1]) - 1] != null ? 1 : 0;
      return 0;
    }
    const fxMatch = /^fx\.unit(\d+)\.(on|assign\.deck(\d+)|slot(\d)\.on)$/.exec(key);
    if (fxMatch) {
      const u = this.state.fx[Number(fxMatch[1]) - 1];
      if (!u) return 0;
      if (fxMatch[2] === "on") return u.slots.some((s) => s.on) ? 1 : 0;
      if (fxMatch[4]) return u.slots[Number(fxMatch[4]) - 1]?.on ? 1 : 0;
      return u.decks[Number(fxMatch[3]) - 1] ? 1 : 0;
    }
    const chMatch = /^mixer\.channel(\d+)\.(.+)$/.exec(key);
    if (chMatch) {
      const c = this.state.mixer.channels[Number(chMatch[1]) - 1];
      if (!c) return 0;
      switch (chMatch[2]) {
        case "cue":
          return c.pfl ? 1 : 0;
        case "mute":
          return c.mute ? 1 : 0;
        case "eq.high.kill":
          return c.killHigh ? 1 : 0;
        case "eq.mid.kill":
          return c.killMid ? 1 : 0;
        case "eq.low.kill":
          return c.killLow ? 1 : 0;
      }
    }
    return 0;
  }

  cancelPendingLoad(deck: number): void {
    if (this.state.decks[deck]?.status !== "loading") return;
    ++this.loadTokens[deck];
    this.loadAborts[deck]?.abort();
    this.audio.setPlaying(deck, false);
    this.audio.unloadDeck(deck);
    this.patchDeck(deck, { status: "empty", track: null, playing: false, duration: 0, beatGrid: null });
    this.emit("event", { type: "trackUnloaded", deck });
  }

  /** Context provider for the shared deck-load guard (Auto DJ / event facts live outside the engine; createApp injects them). */
  private loadGuardCtx: (() => DeckLoadContext["autoDj"]) | null = null;
  setLoadGuardContext(f: (() => DeckLoadContext["autoDj"]) | null): void { this.loadGuardCtx = f; }
  /** Would a load onto this deck be allowed right now? (The same verdict loadTrack applies.) */
  deckLoadVerdict(deck: number, source: LoadSource = "manual"): DeckLoadVerdict {
    const d = this.state.decks[deck];
    if (!d) return { allow: false, code: "playing", reason: "No such deck.", overridable: false };
    let routedGain: number | null = null;
    try { routedGain = this.channelRouting(deck).outputGain * faderToGain(this.state.mixer.masterLevel); } catch { routedGain = null; }
    let autoDj: DeckLoadContext["autoDj"] = null;
    try { autoDj = this.loadGuardCtx?.() ?? null; } catch { autoDj = null; }
    return deckLoadVerdict(deck, source, { playing: d.playing, reservation: this.state.reservations[deck], routedGain, autoDj, lockPlayingDecks: this.settings.lockPlayingDecks });
  }
  async loadTrack(deck: number, track: TrackInfo, source: LoadSource = "manual", opts: { confirmed?: boolean } = {}): Promise<void> {
    this.emit("event", { type: "loadRequested", deck, source });
    const d = this.state.decks[deck];
    if (!d) return;
    if (source === "auto-dj" && this.state.reservations[deck] === "manual") {
      this.log.warn("engine", `Deck ${deckLetter(deck)} is reserved for manual control — Auto DJ can't load onto it.`);
      return;
    }
    const requestedAt = performance.now();
    const policy = this.canLoad(track);
    if (!policy.ok) {
      this.log.warn("engine", `Can't load "${track.title}" onto a deck: ${policy.reason ?? "not permitted by its source"}`);
      return;
    }
    if (this.settings.lockPlayingDecks && d.playing) {
      this.log.warn("engine", `Deck ${deckLetter(deck)} is playing — pause it before loading a new track.`);
      return;
    }
    const verdict = this.deckLoadVerdict(deck, source);
    if (!verdict.allow && !(verdict.overridable && opts.confirmed)) {
      this.log.warn("engine", `Load refused: ${verdict.reason}`);
      this.emit("event", { type: "loadRefused", deck, code: verdict.code, reason: verdict.reason, overridable: verdict.overridable });
      return;
    }
    if (track.unavailableReason) {
      this.log.warn("engine", `Can't load "${track.title}": ${track.unavailableReason}`);
      return;
    }
    const token = ++this.loadTokens[deck];
    this.loadAborts[deck]?.abort();
    const abort = new AbortController();
    this.loadAborts[deck] = abort;
    this.patchDeck(deck, { status: "loading", track, error: undefined, loadProgress: null, loadMessage: undefined });
    let lastPatch = 0;
    const onProgress = (p: LoadProgress) => {
      if (token !== this.loadTokens[deck]) return;
      const now = performance.now();
      if (!p.message && now - lastPatch < 100) return; // throttle UI updates
      lastPatch = now;
      this.patchDeck(deck, { loadProgress: p.fraction, loadMessage: p.message });
    };
    try {
      const bytes = await this.loadBytes(track, { onProgress, signal: abort.signal });
      if (token !== this.loadTokens[deck]) return;
      // decodeAudioData is allowed to detach its input ArrayBuffer. Preserve the
      // original bytes because preparation hashes them after decoding.
      const decoded = await this.audio.decode(bytes.slice(0));
      if (token !== this.loadTokens[deck]) return;
      const prepared = await this.preparation?.restore(track, bytes, decoded.duration, deck) ?? {};
      if (token !== this.loadTokens[deck]) return;
      track = prepared.track ?? track;
      this.releaseMasterForLoad(deck);
      this.audio.setPlaying(deck, false);
      this.audio.loadDeck(deck, decoded);
      // A newly loaded track must never inherit the previous track's in-flight Auto EQ cut
      // or a tempo lead-in takeover from whatever was loaded here before.
      this.resetAutoEq(deck);
      this.resetTempoLeadIn(deck);
      this.patchDeck(deck, {
        status: "ready",
        loadProgress: undefined,
        loadMessage: undefined,
        duration: decoded.duration,
        playing: false,
        previewing: false,
        cuePoint: 0,
        hotcues: new Array(HOTCUE_COUNT).fill(null),
        cueDetails: new Array(HOTCUE_COUNT).fill(null),
        savedLoops: [],
        beatGrid: null,
        // Auto DJ never asked for a stem mix on this track — carrying over "enabled" from
        // whatever played here before would both keep eagerly separating every auto-advanced
        // track for nothing, and silently inherit stale mute/solo choices nobody made for it.
        stems: { ...this.state.decks[deck].stems, enabled: source === "auto-dj" ? false : this.state.decks[deck].stems.enabled, muted: [false, false, false, false], soloed: [false, false, false, false], held: [], trim: [1, 1, 1, 1], status: this.stemsSupport.ok ? "waiting" : "unavailable", progress: 0, message: undefined },
        loop: null,
        loopIn: null,
        loopOutAdjust: false,
        slipping: false,
        roll: null,
        ...prepared,
      });
      this.rolls[deck] = null;
      this.rollStack[deck] = [];
      this.slipShadow[deck] = null;
      // New track: no queued stem change or held isolation carries over (the worklet drops its timeline too).
      this.stemQueue[deck] = [];
      this.stemHolds[deck] = new Map();
      this.applyStems(deck);
      this.applyTempo(deck, this.state.decks[deck].tempo);
      const ms = performance.now() - requestedAt;
      this.loadStats = [...this.loadStats.slice(-39), { deck, ms, at: Date.now(), title: track.title }];
      this.log.info("engine", `Loaded "${track.title}" into deck ${deckLetter(deck)} (${decoded.duration.toFixed(1)} s, ${Math.round(ms)} ms)`);
      this.emit("event", { type: "trackLoaded", deck, track, audioHandle: decoded.handle, source });
    } catch (err) {
      if (token !== this.loadTokens[deck]) return;
      const message = err instanceof Error ? err.message : String(err);
      this.patchDeck(deck, { status: "error", error: message, loadProgress: undefined, loadMessage: undefined });
      this.log.error("engine", `Failed to load "${track.title}" into deck ${deckLetter(deck)}: ${message}`);
    }
  }

  // ─────────────────────────── command handlers ───────────────────────────

  private registerHandlers(): void {
    const on = (action: string, fn: (v: number) => void) => this.bus.handle(action, fn);
    const pressed = (fn: () => void) => (v: number) => {
      if (v > 0) fn();
    };

    for (let i = 0; i < this.deckCount; i++) {
      const p = `deck${i + 1}`;
      const m = `mixer.channel${i + 1}`;
      on(`${p}.play`, pressed(() => this.onPlay(i)));
      on(`${p}.cue`, (v) => this.onCue(i, v > 0));
      on(`${p}.vinyl`, pressed(() => this.toggleVinyl(i)));
      on(`${p}.keylock`, pressed(() => this.setKeylock(i, !this.state.decks[i].keylock)));
      for (const n of PITCH_SHIFT_STEPS) {
        on(`${p}.pitchshift.up.${n}`, (v) => this.setPitchShift(i, v > 0 ? n : 0));
        on(`${p}.pitchshift.down.${n}`, (v) => this.setPitchShift(i, v > 0 ? -n : 0));
      }
      on(`${p}.pitchshift.reset`, pressed(() => this.setPitchShift(i, 0)));
      for (const k of MOTION_KINDS) {
        on(`${p}.motion.${k}`, (v) => {
          if (v > 0) this.startMotion(i, k);
          else if (k !== "spin" && this.motions[i]?.kind === k) this.endMotion(i); // a backspin always runs its course
        });
      }
      on(`${p}.motion.off`, pressed(() => this.endMotion(i)));
      if (i === 0) on("performance.noise", (v) => this.setNoiseRise(v));
      on(`${p}.eject`, pressed(() => this.eject(i)));
      on(`${p}.stems`, pressed(() => this.setStemsEnabled(i, !this.state.decks[i].stems.enabled)));
      STEM_NAMES.forEach((s, k) => {
        on(`${p}.stem.${s}.toggle`, pressed(() => this.toggleStem(i, k)));
        on(`${p}.stem.${s}.isolate`, pressed(() => this.isolateStem(i, k)));
        on(`${p}.stem.${s}.volume`, (v) => this.setStemVolume(i, k, v));
      });
      on(`${p}.seek`, (v) => {
        const d = this.state.decks[i];
        if (d.status === "ready") this.seekTo(i, clamp(v, 0, 1) * d.duration);
      });
      on(`${p}.sync`, pressed(() => this.toggleSync(i)));
      on(`${p}.slip`, pressed(() => this.setSlip(i, !this.state.decks[i].slip)));
      on(`${p}.quantize`, pressed(() => this.patchDeck(i, { quantize: !this.state.decks[i].quantize })));
      on(`${p}.performance.exit`, pressed(() => this.exitPerformance(i)));
      for (const n of BEAT_JUMP_SIZES) {
        on(`${p}.beatjump.forward.${n}`, (v) => this.beatJump(i, n, v > 0));
        on(`${p}.beatjump.back.${n}`, (v) => this.beatJump(i, -n, v > 0));
      }
      on(`${p}.beatjump.forward`, (v) => this.beatJump(i, this.state.decks[i].beatJumpSize, v > 0));
      on(`${p}.beatjump.back`, (v) => this.beatJump(i, -this.state.decks[i].beatJumpSize, v > 0));
      on(`${p}.beatjump.size.double`, pressed(() => this.setBeatJumpSize(i, Math.min(64, this.state.decks[i].beatJumpSize * 2))));
      on(`${p}.beatjump.size.halve`, pressed(() => this.setBeatJumpSize(i, Math.max(0.125, this.state.decks[i].beatJumpSize / 2))));
      for (const t of FX_TYPES) {
        on(`${p}.fx.${t}`, (v) => this.setDeckFx(i, t, v > 0));
        on(`${p}.fx.${t}.toggle`, pressed(() => this.setDeckFx(i, t, !this.perfFx.has(`${i}:${t}`) && !this.deckFxActive(i, t))));
      }
      on(`${p}.fx.off`, pressed(() => this.deckFxOff(i)));
      STEM_NAMES.forEach((s, k) => {
        on(`${p}.stem.${s}.hold`, (v) => this.holdStem(i, k, v > 0, "bus"));
        for (const t of STEM_SEND_FX) {
          on(`${p}.stem.${s}.fx.${t}`, (v) => void this.setStemFx(i, k, t, v > 0));
          on(`${p}.stem.${s}.fx.${t}.toggle`, pressed(() => void this.setStemFx(i, k, t, !this.stemFxActive(i, k, t))));
        }
      });
      on(`${p}.master`, pressed(() => this.setMaster(i)));
      on(`${p}.loop.in`, pressed(() => this.loopIn(i)));
      on(`${p}.loop.out`, pressed(() => this.loopOut(i)));
      on(`${p}.loop.exit`, pressed(() => this.loopExit(i)));
      on(`${p}.loop.halve`, pressed(() => this.resizeLoop(i, 0.5)));
      on(`${p}.loop.double`, pressed(() => this.resizeLoop(i, 2)));
      on(`${p}.loop.move.back`, pressed(() => this.moveLoop(i, -1)));
      on(`${p}.loop.move.forward`, pressed(() => this.moveLoop(i, 1)));
      for (const s of BEATLOOP_SIZES) {
        on(`${p}.beatloop.${s}`, pressed(() => this.beatLoop(i, Number(s))));
        on(`${p}.beatloop.roll.${s}`, (v) => this.loopRoll(i, Number(s), v > 0));
      }
      on(`${p}.tempo`, (v) => this.onTempoSlider(i, v));
      on(`${p}.tempo.range`, pressed(() => this.cycleTempoRange(i)));
      on(`${p}.tempo.reset`, pressed(() => this.applyTempo(i, 0)));
      on(`${p}.jog.touch`, (v) => this.onJogTouch(i, v > 0));
      on(`${p}.jog.platter`, (v) => this.onJog(i, "platter", v));
      on(`${p}.jog.ring`, (v) => this.onJog(i, "ring", v));
      on(`${p}.jog.search`, (v) => this.onJog(i, "search", v));
      for (let h = 0; h < HOTCUE_COUNT; h++) {
        on(`${p}.hotcue.${h + 1}`, (v) => this.onHotcue(i, h, v > 0));
        on(`${p}.hotcue.${h + 1}.clear`, pressed(() => this.clearHotcue(i, h)));
      }

      on(`${m}.gain`, (v) => this.patchChannel(i, { gain: v }));
      // Any of these is genuine manual input on that band — including the hardware re-sending the
      // same value while held — so it always takes the band back from Auto EQ for this transition.
      on(`${m}.eq.high`, (v) => { this.takeOverAutoEq(i, "high"); this.patchChannel(i, { eqHigh: v }); });
      on(`${m}.eq.mid`, (v) => { this.takeOverAutoEq(i, "mid"); this.patchChannel(i, { eqMid: v }); });
      on(`${m}.eq.low`, (v) => { this.takeOverAutoEq(i, "low"); this.patchChannel(i, { eqLow: v }); });
      on(`${m}.eq.high.kill`, pressed(() => { this.takeOverAutoEq(i, "high"); this.patchChannel(i, { killHigh: !this.state.mixer.channels[i].killHigh }); }));
      on(`${m}.eq.mid.kill`, pressed(() => { this.takeOverAutoEq(i, "mid"); this.patchChannel(i, { killMid: !this.state.mixer.channels[i].killMid }); }));
      on(`${m}.eq.low.kill`, pressed(() => { this.takeOverAutoEq(i, "low"); this.patchChannel(i, { killLow: !this.state.mixer.channels[i].killLow }); }));
      on(`${m}.filter`, (v) => this.patchChannel(i, { filter: v }));
      on(`${m}.volume`, (v) => this.patchChannel(i, { volume: v }));
      on(`${m}.cue`, pressed(() => this.patchChannel(i, { pfl: !this.state.mixer.channels[i].pfl })));
      on(`${m}.mute`, pressed(() => this.patchChannel(i, { mute: !this.state.mixer.channels[i].mute })));
      on(`${m}.xfader.a`, pressed(() => this.setCrossfaderAssign(i, "left")));
      on(`${m}.xfader.thru`, pressed(() => this.setCrossfaderAssign(i, "thru")));
      on(`${m}.xfader.b`, pressed(() => this.setCrossfaderAssign(i, "right")));
      on(`${m}.xfader.cycle`, pressed(() => this.cycleCrossfaderAssign(i)));
      // Phase 2C mixer actions: native pan, resets and stepped volume (Launchpad, MIDI Learn, keyboard).
      on(`${m}.pan`, (v) => this.patchChannel(i, { pan: clamp(v, 0, 1) }));
      on(`${m}.pan.reset`, pressed(() => this.patchChannel(i, { pan: 0.5 })));
      on(`${m}.pan.left`, pressed(() => this.patchChannel(i, { pan: stepPan(this.state.mixer.channels[i].pan ?? 0.5, -1) })));
      on(`${m}.pan.right`, pressed(() => this.patchChannel(i, { pan: stepPan(this.state.mixer.channels[i].pan ?? 0.5, 1) })));
      on(`${m}.eq.reset`, pressed(() => {
        for (const b of ["high", "mid", "low"] as const) this.takeOverAutoEq(i, b);
        this.patchChannel(i, { eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, killHigh: false, killMid: false, killLow: false });
      }));
      for (const [b, knob, kill] of [["high", "eqHigh", "killHigh"], ["mid", "eqMid", "killMid"], ["low", "eqLow", "killLow"]] as const) {
        on(`${m}.eq.${b}.reset`, pressed(() => { this.takeOverAutoEq(i, b); this.patchChannel(i, { [knob]: 0.5, [kill]: false }); }));
      }
      on(`${m}.filter.reset`, pressed(() => this.patchChannel(i, { filter: 0.5 })));
      on(`${m}.volume.up`, pressed(() => this.patchChannel(i, { volume: stepVolume(this.state.mixer.channels[i].volume, 1) })));
      on(`${m}.volume.down`, pressed(() => this.patchChannel(i, { volume: stepVolume(this.state.mixer.channels[i].volume, -1) })));

      on(`browser.load.deck${i + 1}`, pressed(() => {
        const t = this.browser.getSelected();
        if (t && this.onBrowserLoad) this.onBrowserLoad(i, t);
        else if (t) void this.loadTrack(i, t);
        else this.log.warn("engine", "Nothing selected in the browser to load.");
      }));
    }

    on("mixer.crossfader", (v) => this.patchMixer({ crossfader: clamp(v, 0, 1) }));
    on("mixer.crossfader.center", pressed(() => this.patchMixer({ crossfader: 0.5 })));
    on("mixer.master.level", (v) => this.patchMixer({ masterLevel: clamp(v, 0, 1) }));
    on("mixer.headphone.mix", (v) => this.patchMixer({ headMix: clamp(v, 0, 1) }));
    on("mixer.headphone.level", (v) => this.patchMixer({ headLevel: clamp(v, 0, 1) }));
    on("browser.scroll", (v) => this.browser.moveSelection(Math.sign(v) * Math.max(1, Math.round(Math.abs(v)))));

    for (let u = 0; u < this.state.fx.length; u++) {
      const f = `fx.unit${u + 1}`;
      for (let k = 0; k < FX_SLOTS; k++) {
        const s = `${f}.slot${k + 1}`;
        const toggle = pressed(() => this.patchSlot(u, k, { on: !this.state.fx[u].slots[k].on }));
        on(`${s}.toggle`, toggle);
        on(`${f}.button${k + 1}`, toggle); // DDJ-SB FX1/FX2/FX3 buttons
        on(`${s}.next`, pressed(() => this.cycleSlotType(u, k, 1)));
        on(`${s}.prev`, pressed(() => this.cycleSlotType(u, k, -1)));
        on(`${s}.param`, (v) => this.patchSlot(u, k, { param: clamp(v, 0, 1) }));
      }
      // Unit on/off: everything off, or FX1 on when nothing is running.
      on(
        `${f}.on`,
        pressed(() => {
          const any = this.state.fx[u].slots.some((s) => s.on);
          this.patchFx(u, { slots: this.state.fx[u].slots.map((s, k) => ({ ...s, on: any ? false : k === 0 })) });
        }),
      );
      on(`${f}.chain.next`, pressed(() => this.cycleSlotType(u, 0, 1)));
      on(`${f}.chain.prev`, pressed(() => this.cycleSlotType(u, 0, -1)));
      const nextBeats = (d: 1 | -1, wrap: boolean) =>
        pressed(() => {
          const i = FX_BEATS.indexOf(this.state.fx[u].beats as (typeof FX_BEATS)[number]);
          let j = i + d;
          if (wrap) j = (j + FX_BEATS.length) % FX_BEATS.length;
          this.patchFx(u, { beats: FX_BEATS[clamp(j, 0, FX_BEATS.length - 1)] });
        });
      on(`${f}.target.next`, pressed(() => {
        const t = FX_TARGETS[(FX_TARGETS.indexOf(this.state.fx[u].target) + 1) % FX_TARGETS.length];
        this.patchFx(u, { target: t });
      }));
      on(`${f}.beats.next`, nextBeats(1, false));
      on(`${f}.beats.prev`, nextBeats(-1, false));
      on(`${f}.knob`, (v) => this.patchFx(u, { mix: clamp(v, 0, 1) }));
      on(`${f}.reset`, pressed(() => this.resetFxUnit(u)));
      on(`${f}.mix`, (v) => this.patchFx(u, { mix: clamp(v, 0, 1) }));
      // SHIFT + FX knob: the parameter of every slot in the unit (depth / feedback / rate…).
      const allParams = (v: number) => this.patchFx(u, { slots: this.state.fx[u].slots.map((s) => ({ ...s, param: clamp(v, 0, 1) })) });
      on(`${f}.knob.shift`, allParams);
      on(`${f}.param`, allParams);
      for (let d = 0; d < this.deckCount; d++) {
        on(
          `${f}.assign.deck${d + 1}`,
          pressed(() => {
            const decks = this.state.fx[u].decks.slice();
            decks[d] = !decks[d];
            this.patchFx(u, { decks });
          }),
        );
      }
    }

    // Everything else in the catalogue is accepted (so mappings validate and the
    // MIDI monitor shows the resolved action) but reported as not yet implemented.
    for (const meta of actionCatalog().values()) {
      if (this.bus.has(meta.id) || meta.id === "modifier.shift") continue;
      const dm = /^deck(\d+)\./.exec(meta.id) ?? /^mixer\.channel(\d+)\./.exec(meta.id) ?? /^browser\.load\.deck(\d+)$/.exec(meta.id);
      if (dm && Number(dm[1]) > this.deckCount) continue;
      on(meta.id, (v) => {
        if (v !== 0) this.warnUnimplemented(meta.id, `"${meta.label}" is mapped but not implemented yet.`);
      });
    }
  }

  private warnUnimplemented(key: string, message: string): void {
    if (this.warnedUnimplemented.has(key)) return;
    this.warnedUnimplemented.add(key);
    this.log.info("engine", message);
  }

  // ───────────────────────────── deck logic ─────────────────────────────

  private isAtCue(deck: number): boolean {
    return Math.abs(this.audio.getPosition(deck) - this.state.decks[deck].cuePoint) < AT_CUE_TOLERANCE_S;
  }

  private onPlay(deck: number): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    if (d.previewing) {
      // Play pressed while holding CUE/hot cue: keep playing after release (CDJ behaviour).
      this.preview[deck].latchPlay = true;
      return;
    }
    const playing = !d.playing;
    // While scratching the platter owns the velocity; the audio engine applies
    // the play state when the hand is released.
    this.audio.setPlaying(deck, playing);
    this.patchDeck(deck, { playing });
  }

  /**
   * CDJ-style CUE:
   *  - playing → return to cue point and pause
   *  - paused away from cue point → set cue point here
   *  - paused at cue point → preview while held; release returns to cue (unless PLAY was pressed)
   */
  private onCue(deck: number, down: boolean): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    if (down) {
      if (d.playing && !d.previewing) {
        this.audio.setPlaying(deck, false);
        this.seekTo(deck, d.cuePoint);
        this.patchDeck(deck, { playing: false });
      } else if (!this.isAtCue(deck)) {
        const pos = this.audio.getPosition(deck);
        this.patchDeck(deck, { cuePoint: pos });
      } else {
        this.startPreview(deck, d.cuePoint);
      }
    } else if (d.previewing) {
      this.endPreview(deck);
    }
  }

  private startPreview(deck: number, origin: number): void {
    this.preview[deck] = { origin, latchPlay: false };
    this.audio.seek(deck, origin);
    this.audio.setPlaying(deck, true);
    this.patchDeck(deck, { previewing: true, playing: true });
  }

  private endPreview(deck: number): void {
    const pv = this.preview[deck];
    if (pv.latchPlay) {
      this.patchDeck(deck, { previewing: false, playing: true });
      return;
    }
    this.audio.setPlaying(deck, false);
    this.audio.seek(deck, pv.origin);
    this.patchDeck(deck, { previewing: false, playing: false });
  }

  private onHotcue(deck: number, idx: number, down: boolean): void {
    const d = this.state.decks[deck];
    if (d.status !== "ready") return;
    const point = d.hotcues[idx];
    if (down) {
      if (point == null) {
        const hotcues = d.hotcues.slice();
        hotcues[idx] = this.audio.getPosition(deck);
        this.patchDeck(deck, { hotcues });
      } else if (d.playing && !d.previewing) {
        // SLIP: the jump is temporary — releasing the pad returns to where the track would be.
        if (d.slip) this.beginSlip(deck, "hotcue");
        this.moveTo(deck, point);
      } else {
        this.startPreview(deck, point);
      }
    } else if (d.previewing && point != null && this.preview[deck].origin === point) {
      this.endPreview(deck);
    } else if (this.slipShadow[deck]?.cause === "hotcue") {
      this.endSlip(deck, true);
    }
  }

  private clearHotcue(deck: number, idx: number): void {
    const hotcues = this.state.decks[deck].hotcues.slice();
    hotcues[idx] = null;
    this.patchDeck(deck, { hotcues });
  }

  private eject(deck: number): void {
    const d = this.state.decks[deck];
    if (d.playing) {
      this.log.warn("engine", `Deck ${deckLetter(deck)} is playing — not ejecting.`);
      return;
    }
    this.loadTokens[deck]++;
    this.loadAborts[deck]?.abort();
    this.audio.unloadDeck(deck);
    if (this.state.decks[deck].pitchShift) this.audio.setPitchShift(deck, 0);
    this.slipShadow[deck] = null;
    this.rollStack[deck] = [];
    this.patchDeck(deck, { ...initialDeck(deck), tempo: d.tempo, tempoRange: d.tempoRange, rate: d.rate, vinyl: d.vinyl, keylock: d.keylock, slip: d.slip, quantize: d.quantize, beatJumpSize: d.beatJumpSize });
    this.rolls[deck] = null;
    if (this.state.masterDeck === deck) this.reassignMaster(deck);
    this.emit("event", { type: "trackUnloaded", deck });
  }

  private toggleVinyl(deck: number): void {
    const d = this.state.decks[deck];
    const vinyl = !d.vinyl;
    if (!vinyl && d.scratching) {
      this.audio.setScratching(deck, false);
      this.patchDeck(deck, { vinyl, scratching: false });
      return;
    }
    this.patchDeck(deck, { vinyl });
  }

  private onTempoSlider(deck: number, v: number): void {
    let bipolar = (clamp(v, 0, 1) - 0.5) * 2;
    if (Math.abs(bipolar) < 0.005) bipolar = 0; // centre detent
    if (!this.settings.tempoDownIsFaster) bipolar = -bipolar;
    const d = this.state.decks[deck];
    if (d.sync && this.state.masterDeck !== deck) {
      // Moving a synced deck's own tempo means the DJ wants manual control of it.
      this.patchDeck(deck, { sync: false });
      this.log.info("engine", `Deck ${deckLetter(deck)}: SYNC off (tempo moved by hand)`);
    }
    this.takeOverTempoLeadIn(deck);
    this.applyTempo(deck, bipolar);
  }

  /** The DJ touched this deck's tempo directly — Auto DJ's lead-in backs off for the rest of this track. */
  private takeOverTempoLeadIn(deck: number): void {
    this.patchTempoLeadInActive(deck, false);
  }

  /** A fresh track load re-arms the deck for Auto DJ's tempo lead-in. */
  private resetTempoLeadIn(deck: number): void {
    this.patchTempoLeadInActive(deck, true);
  }

  private patchTempoLeadInActive(deck: number, active: boolean): void {
    if (this.state.tempoLeadInActive[deck] === active) return;
    const tempoLeadInActive = this.state.tempoLeadInActive.slice();
    tempoLeadInActive[deck] = active;
    this.state = { ...this.state, tempoLeadInActive };
    this.emit("state", this.state);
  }

  private applyTempo(deck: number, tempo: number): void {
    const d = this.state.decks[deck];
    const rate = 1 + tempo * d.tempoRange;
    this.setAudioRate(deck, rate);
    this.patchDeck(deck, { tempo, rate });
    this.applyAllFx();
    if (this.state.masterDeck === deck) this.syncFollowers();
  }

  private cycleTempoRange(deck: number): void {
    const d = this.state.decks[deck];
    const i = TEMPO_RANGES.indexOf(d.tempoRange as (typeof TEMPO_RANGES)[number]);
    const tempoRange = TEMPO_RANGES[(i + 1) % TEMPO_RANGES.length];
    this.patchDeck(deck, { tempoRange });
    this.takeOverTempoLeadIn(deck);
    this.applyTempo(deck, d.tempo);
  }

  /** Live pitch shift in semitones without changing the tempo (time-stretched in the deck worklet); 0 switches it off. */
  setPitchShift(deck: number, semitones: number): void {
    const st = Math.max(-24, Math.min(24, Math.round(semitones)));
    if (!this.state.decks[deck] || this.state.decks[deck].pitchShift === st) return;
    this.audio.setPitchShift(deck, st);
    this.patchDeck(deck, { pitchShift: st });
  }

  /** Key lock: tempo changes keep the track's pitch (time-stretched in the deck worklet). */
  setKeylock(deck: number, on: boolean): void {
    this.audio.setKeylock(deck, on);
    this.patchDeck(deck, { keylock: on });
  }

  private onJogTouch(deck: number, touched: boolean): void {
    const d = this.state.decks[deck];
    // Adjusting a loop's end: touching/releasing the wheel must never start a scratch.
    if (d.loopOutAdjust) {
      this.patchDeck(deck, { jogTouched: touched });
      return;
    }
    if (d.vinyl && d.status === "ready") {
      this.audio.setScratching(deck, touched);
      this.patchDeck(deck, { jogTouched: touched, scratching: touched });
      // SLIP scratch: let go and the track carries on from where it would have been.
      if (touched && d.slip && d.playing) this.beginSlip(deck, "scratch");
      else if (!touched && this.slipShadow[deck]?.cause === "scratch") this.endSlip(deck, true);
    } else {
      this.patchDeck(deck, { jogTouched: touched });
    }
  }

  /**
   * On-screen scratching (dragging the scrolling waveform): like a hand on a vinyl-mode platter,
   * whatever the vinyl setting. Holding still stops the sound; letting go resumes playback,
   * or stays paused if the deck was paused.
   */
  beginScratch(deck: number): boolean {
    const d = this.state.decks[deck];
    if (!d || d.status !== "ready") return false;
    this.audio.setScratching(deck, true);
    this.patchDeck(deck, { scratching: true });
    return true;
  }
  /** Move the record by `seconds` of track time (negative = backwards). */
  scratchBy(deck: number, seconds: number): void {
    if (this.state.decks[deck]?.scratching && Number.isFinite(seconds)) this.audio.scratchMove(deck, seconds);
  }
  endScratch(deck: number): void {
    const d = this.state.decks[deck];
    if (!d?.scratching || d.jogTouched) return; // a hand still on the hardware platter keeps it
    this.audio.setScratching(deck, false);
    this.patchDeck(deck, { scratching: false });
  }

  private onJog(deck: number, surface: "platter" | "ring" | "search", ticks: number): void {
    if (surface !== "search") this.jogTicks[deck] += ticks;
    const d = this.state.decks[deck];
    // Adjusting a loop's end: platter/ring rotation moves it instead of scratching/nudging/seeking
    // (fine positioning, same feel as a paused seek). SHIFT+jog ("search") still fast-seeks normally.
    if (d.loopOutAdjust && surface !== "search") {
      const revolutions = ticks / this.settings.jog.ticksPerRevolution;
      this.adjustLoopOutBy(deck, revolutions * this.settings.jog.secondsPerRevolution * this.settings.jog.jogSensitivity);
      return;
    }
    const intent = jogIntent(
      surface,
      ticks,
      { playing: d.playing, vinylMode: d.vinyl, touched: d.jogTouched, loaded: d.status === "ready" },
      this.settings.jog,
    );
    switch (intent.kind) {
      case "scratch":
        this.audio.scratchMove(deck, intent.seconds);
        break;
      case "nudge":
        this.audio.nudge(deck, intent.rateOffset);
        this.lastNudge[deck] = Date.now();
        break;
      case "seek": {
        const pos = clamp(this.audio.getPosition(deck) + intent.seconds, 0, d.duration);
        this.seekTo(deck, pos);
        break;
      }
    }
  }

  // ───────────────────────────── mixer ─────────────────────────────

  private applyMixer(): void {
    const mx = this.state.mixer;
    const [xl, xr] = crossfaderGains(mx.crossfader, this.settings.crossfaderCurve);
    for (let i = 0; i < this.deckCount; i++) {
      const c = mx.channels[i];
      const a = this.state.autoEq[i];
      const assign = this.settings.crossfaderAssign[i] ?? "thru";
      const xg = assign === "left" ? xl : assign === "right" ? xr : 1;
      this.audio.setChannel(i, {
        trimGain: dbToGain(gainKnobToDb(c.gain)),
        // Auto EQ only ever cuts further from wherever the manual knob (or kill) already sits.
        eqHighDb: Math.max(EQ_KILL_DB, (c.killHigh ? EQ_KILL_DB : eqKnobToDb(c.eqHigh)) + a.highDb),
        eqMidDb: Math.max(EQ_KILL_DB, (c.killMid ? EQ_KILL_DB : eqKnobToDb(c.eqMid)) + a.midDb),
        eqLowDb: Math.max(EQ_KILL_DB, (c.killLow ? EQ_KILL_DB : eqKnobToDb(c.eqLow)) + a.lowDb),
        filter: filterKnobToParams(c.filter),
        outputGain: c.mute ? 0 : faderToGain(c.volume) * xg,
        pfl: c.pfl,
        ...(() => {
          const [panL, panR] = panGains(c.pan ?? 0.5);
          return { panL, panR };
        })(),
      });
    }
    const [cueG, mstG] = headMixGains(mx.headMix);
    this.audio.setMaster({
      masterGain: faderToGain(mx.masterLevel),
      headCueGain: cueG,
      headMasterGain: mstG,
      headphoneGain: faderToGain(mx.headLevel),
    });
  }

  // ───────────────────────────── Auto EQ ─────────────────────────────
  // Temporary per-band attenuation Auto DJ drives during a transition (autodj/autoEq.ts computes
  // the curves; this just applies and retires them). Never touches the stored manual EQ knobs.

  /** Auto DJ calls this every tick while a transition's automation is live, for whichever bands on this deck haven't been manually taken over. */
  setAutoEq(deck: number, db: { low: number; mid: number; high: number }): void {
    const a = this.state.autoEq[deck];
    if (!a) return;
    const next: AutoEqState = {
      ...a,
      lowDb: a.lowActive ? db.low : a.lowDb,
      midDb: a.midActive ? db.mid : a.midDb,
      highDb: a.highActive ? db.high : a.highDb,
    };
    this.patchAutoEq(deck, next);
  }

  /** Clears a deck's automation immediately (normal completion once inaudible, or a freshly loaded track) and re-arms all bands for the next transition. */
  resetAutoEq(deck: number): void {
    this.patchAutoEq(deck, initialAutoEq());
  }

  /** A transition ended early (skip/stop/pause/Auto EQ disabled) with the deck possibly still audible: hand every band back to manual and let the per-tick decay ramp its current cut out smoothly instead of snapping it to neutral. */
  cancelAutoEq(deck: number): void {
    const a = this.state.autoEq[deck];
    if (!a) return;
    this.patchAutoEq(deck, { ...a, lowActive: false, midActive: false, highActive: false });
  }

  /** The user moved this band's physical/on-screen knob: hand just that band back for the rest of the transition, leaving the others automated. Always counts as a takeover, even if the hardware re-sends the same value. */
  private takeOverAutoEq(deck: number, band: "low" | "mid" | "high"): void {
    const a = this.state.autoEq[deck];
    if (!a || !a[`${band}Active`]) return;
    this.patchAutoEq(deck, { [`${band}Active`]: false });
  }

  /** Every tick: bands no longer under automation decay their leftover cut toward 0 dB, smoothly and without clicks (the same AudioParam smoothing setChannel always uses). */
  private decayAutoEq(): void {
    const DECAY = 0.75; // ≈540ms to negligible at the engine's 40ms tick rate
    let changed = false;
    const next = this.state.autoEq.map((a) => {
      // `db === 0` isn't checked here: -0 === 0 is true in JS, which would return -0 unchanged
      // forever instead of letting it fall through and snap to a normal +0 below.
      const decay = (active: boolean, db: number) => (active ? db : Math.abs(db) < 0.02 ? 0 : db * DECAY);
      const lowDb = decay(a.lowActive, a.lowDb);
      const midDb = decay(a.midActive, a.midDb);
      const highDb = decay(a.highActive, a.highDb);
      if (lowDb !== a.lowDb || midDb !== a.midDb || highDb !== a.highDb) changed = true;
      return { ...a, lowDb, midDb, highDb };
    });
    if (changed) {
      this.state = { ...this.state, autoEq: next };
      this.applyMixer();
      this.emit("state", this.state);
    }
  }

  private patchAutoEq(deck: number, patch: Partial<AutoEqState>): void {
    const autoEq = this.state.autoEq.slice();
    autoEq[deck] = { ...autoEq[deck], ...patch };
    this.state = { ...this.state, autoEq };
    this.applyMixer();
    this.emit("state", this.state);
  }

  // ───────────────────────────── FX ─────────────────────────────

  private applyAllFx(): void {
    for (let u = 0; u < this.state.fx.length; u++) this.applyFx(u);
  }

  /** Beat-synced FX time from the first assigned deck's tempo (120 BPM if unknown). */
  private applyFx(u: number): void {
    const f = this.state.fx[u];
    const deck = f.decks.findIndex(Boolean);
    const bpm = (deck >= 0 ? this.getBpm(deck) : null) ?? 120;
    this.audio.setFx(u, {
      slots: f.slots.map((s) => ({ type: s.type, enabled: s.on, param: s.param })),
      mix: f.mix,
      timeSec: clamp((f.beats * 60) / bpm, 0.01, 3.9),
      decks: f.decks,
      stemMask: f.target === "deck" ? null : STEM_NAMES.map((s) => (s === f.target ? 1 : 0)),
    });
  }

  private patchSlot(u: number, k: number, patch: Partial<FxSlotState>): void {
    const slots = this.state.fx[u].slots.slice();
    slots[k] = { ...slots[k], ...patch };
    this.patchFx(u, { slots });
  }

  private cycleSlotType(u: number, k: number, dir: 1 | -1): void {
    const i = FX_TYPES.indexOf(this.state.fx[u].slots[k].type);
    this.setFxSlotType(u, k, FX_TYPES[(i + dir + FX_TYPES.length) % FX_TYPES.length]);
  }

  /** Assign an effect to FX1/FX2/FX3 of a unit (remembered in settings). */
  setFxSlotType(u: number, k: number, type: FxType): void {
    if (!this.state.fx[u]?.slots[k] || !FX_TYPES.includes(type)) return;
    this.patchSlot(u, k, { type });
    const fxAssign = this.state.fx.map((unit) => unit.slots.map((s) => s.type));
    this.settings = { ...this.settings, fxAssign };
  }

  /** Set a whole FX unit's state at once (AI Set Studio Echo Out: configure, then restore exactly what was there). */
  setFxUnit(u: number, patch: Partial<FxUnitState>): void {
    if (!this.state.fx[u]) return;
    this.patchFx(u, patch);
  }

  private patchFx(u: number, patch: Partial<FxUnitState>): void {
    const fx = this.state.fx.slice();
    fx[u] = { ...fx[u], ...patch };
    this.state = { ...this.state, fx };
    this.applyFx(u);
    this.emit("state", this.state);
  }

  // ───────────────────────────── state plumbing ─────────────────────────────

  private patchDeck(deck: number, patch: Partial<DeckState>): void {
    if (this.slipShadow[deck] && ("playing" in patch || "rate" in patch)) this.advanceSlip(deck);
    const previous = this.state.decks[deck];
    const decks = this.state.decks.slice();
    decks[deck] = { ...decks[deck], ...patch };
    this.state = { ...this.state, decks };
    this.emit("state", this.state);
    if (!this.restoringPreparation && previous.status === "ready" && decks[deck].status === "ready" && !("status" in patch)) {
      // A held loop roll, or a live jog Adjust Loop Out drag, must not push its in-progress loop
      // to persistence on every tick — only the settled result (release / adjust finished) does.
      const transientLoop = this.rolls[deck] || decks[deck].loopOutAdjust;
      const durablePatch = transientLoop && "loop" in patch ? { ...patch, loop: undefined } : patch;
      if (transientLoop) delete durablePatch.loop;
      this.preparation?.changed(previous, decks[deck], durablePatch);
    }
  }

  private patchChannel(ch: number, patch: Partial<ChannelState>): void {
    const channels = this.state.mixer.channels.slice();
    channels[ch] = { ...channels[ch], ...patch };
    this.state = { ...this.state, mixer: { ...this.state.mixer, channels } };
    this.applyMixer();
    this.emit("state", this.state);
  }

  private patchState(patch: Partial<Pick<EngineState, "masterDeck">>): void {
    this.state = { ...this.state, ...patch };
    this.emit("state", this.state);
  }

  private patchMixer(patch: Partial<Omit<MixerState, "channels">>): void {
    this.state = { ...this.state, mixer: { ...this.state.mixer, ...patch } };
    this.applyMixer();
    this.emit("state", this.state);
  }
}
