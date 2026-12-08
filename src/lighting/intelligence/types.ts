/**
 * Intelligent music-reactive lighting (Phase L3): shared types.
 *
 * Everything here is DATA: the shared analysis frame the lighting reads once per tick, reactive mappings, lighting
 * styles and the Director's configuration. Configuration is persisted inside the existing lighting configuration
 * (LightingPerformanceConfig.intelligence); runtime state (frames, follower states, suggestions, overrides) never is.
 *
 * Provenance is explicit on every musical fact (see `Provenance`): a live measurement, previously analysed track
 * metadata, something the user confirmed, an inference from live signals, or unavailable. The UI shows it.
 */
import type { EffectType } from "../performance/effects";
import type { ParamId } from "../performance/parameters";

/** Where a musical fact came from. */
export type Provenance = "live" | "analysed" | "user" | "inferred" | "estimated" | "unavailable";

// ───────────── audio sources ─────────────

/** What drives intelligent lighting. Decks are 0..3 (A..D). */
export type AudioSourceId = "master" | "deck0" | "deck1" | "deck2" | "deck3" | "masterDeck" | "dominant" | "combined" | "studio" | "looper" | "mic";
export const AUDIO_SOURCES: readonly AudioSourceId[] = ["master", "deck0", "deck1", "deck2", "deck3", "masterDeck", "dominant", "combined", "studio", "looper", "mic"];
export const AUDIO_SOURCE_LABELS: Record<AudioSourceId, string> = {
  master: "Master output (what the audience hears)",
  deck0: "Deck A",
  deck1: "Deck B",
  deck2: "Deck C",
  deck3: "Deck D",
  masterDeck: "Current master deck",
  dominant: "Dominant audible deck",
  combined: "Combined audible DJ decks",
  studio: "Sampler + Production Studio (one shared output)",
  looper: "Live Looper output",
  mic: "External audio input (microphone)",
};
export const AUDIO_SOURCE_SHORT: Record<AudioSourceId, string> = {
  master: "MASTER",
  deck0: "DECK A",
  deck1: "DECK B",
  deck2: "DECK C",
  deck3: "DECK D",
  masterDeck: "M.DECK",
  dominant: "DOMIN",
  combined: "MIX",
  studio: "STUDIO",
  looper: "LOOPER",
  mic: "MIC",
};
export const isAudioSource = (v: unknown): v is AudioSourceId => typeof v === "string" && (AUDIO_SOURCES as readonly string[]).includes(v);

// ───────────── frequency bands ─────────────

export type BandId = "sub" | "bass" | "lowMid" | "mid" | "upperMid" | "presence" | "high" | "air";
export const BAND_IDS: readonly BandId[] = ["sub", "bass", "lowMid", "mid", "upperMid", "presence", "high", "air"];
export const BAND_LABELS: Record<BandId, string> = { sub: "Sub-bass", bass: "Bass", lowMid: "Low mids", mid: "Mids", upperMid: "Upper mids", presence: "Presence", high: "Highs", air: "Air" };
export const BAND_SHORT: Record<BandId, string> = { sub: "SUB", bass: "BASS", lowMid: "LO-MID", mid: "MID", upperMid: "UP-MID", presence: "PRES", high: "HIGH", air: "AIR" };
/** Default band edges (Hz): band i spans edges[i]..edges[i+1]. Clamped to the analyser's Nyquist at run time. */
export const DEFAULT_BAND_EDGES = [20, 60, 250, 500, 2000, 4000, 6000, 12000, 20000] as const;
export const BAND_COLOURS: Record<BandId, string> = { sub: "#ff2050", bass: "#ff6020", lowMid: "#ffb000", mid: "#e0ff30", upperMid: "#30ff90", presence: "#20d0ff", high: "#4070ff", air: "#c060ff" };

export interface BandSettings {
  /** 9 ascending edges in Hz. */
  edges: number[];
  /** Below this (dBFS) a band reads 0. */
  noiseFloorDb: number;
  /** Dynamic range shown as 0..1 below the adaptive peak (dB). */
  rangeDb: number;
  /** Automatic gain: how fast the per-band peak reference decays (s). 0 = fixed reference at 0 dBFS. */
  adaptS: number;
  /** Envelope follower defaults (ms). */
  attackMs: number;
  releaseMs: number;
  /** 0..1 extra smoothing on the band level. */
  smoothing: number;
  /** 0..1 (0.5 = neutral): higher = livelier response. */
  sensitivity: number;
  /**
   * Phase L5: silence gate (dBFS RMS). Below it the source counts as silent: automatic gain and the long-term
   * references freeze (silence never "re-normalises" noise into apparent music). Optional for older configs.
   */
  silenceDb?: number;
  /** Phase L5: automatic gain may lift a band at most this far (dB) below its long-term reference. */
  maxGainDb?: number;
  /** Phase L5: a band reads "present" within this many dB of its long-term reference (and above its noise floor). */
  presenceRangeDb?: number;
}
export const DEFAULT_BAND_SETTINGS: BandSettings = { edges: [...DEFAULT_BAND_EDGES], noiseFloorDb: -80, rangeDb: 36, adaptS: 8, attackMs: 10, releaseMs: 220, smoothing: 0.2, sensitivity: 0.5, silenceDb: -60, maxGainDb: 24, presenceRangeDb: 14 };

export interface BandFrame {
  /** 0..1 smoothed, normalised level. */
  level: number;
  /** 0..1 instantaneous (normalised, unsmoothed). */
  raw: number;
  /** 0..1 decaying peak. */
  peak: number;
  /** Band energy in dBFS (−∞ → −120). */
  db: number;
  /**
   * Phase L5 — ABSOLUTE evidence, separate from the normalised `level`: 0..1 how close the band is to its own
   * long-term level (its reference while the track plays), 0 at/below its tracked noise floor. Not changed by the
   * fast automatic gain, so a band that stops playing reads low even after the gain has adapted.
   */
  presence?: number;
  /** Phase L5: the band is genuinely present (presence with hysteresis and attack / release times). */
  present?: boolean;
  /** Phase L5: tracked background noise floor (dBFS) and long-term reference (dBFS). */
  noiseDb?: number;
  refDb?: number;
}

// ───────────── stems ─────────────

export type StemId = "vocals" | "drums" | "bass" | "instruments";
export const STEM_IDS: readonly StemId[] = ["vocals", "drums", "bass", "instruments"];
export const STEM_LABEL: Record<StemId, string> = { vocals: "Vocals", drums: "Drums", bass: "Bass", instruments: "Instruments" };
export type StemAvailability = "ready" | "partial" | "preparing" | "not-prepared" | "unsupported" | "failed" | "no-track";

export interface StemFrame {
  /** 0..1 normalised level (audible or raw, per settings); null = no separated data at the playhead. */
  level: number | null;
  /** Peak 0..1. */
  peak: number;
  /** Onsets per second (smoothed). */
  onsetRate: number;
  /** Fraction (0..1) of the stem reaching the master (gain × channel × crossfader × master); 0 = muted / routed away. */
  audibility: number;
  muted: boolean;
  soloed: boolean;
  /** Stem volume (linear). */
  gain: number;
  availability: StemAvailability;
  /** Decks contributing (0..3). */
  decks: number[];
}

// ───────────── timing / structure / energy ─────────────

export interface TimingFrame {
  bpm: number | null;
  beat: number | null;
  /** 0..1 within the beat. */
  phase: number;
  beatInBar: number;
  bar: number | null;
  /** A beat / downbeat / phrase boundary was crossed since the last frame. */
  beatCrossed: boolean;
  downbeatCrossed: boolean;
  phraseCrossed: boolean;
  /** Bars per phrase and position (0..1) within it. */
  phraseBars: number;
  phrasePos: number;
  /** Phrase number since the anchor. */
  phrase: number | null;
  phraseSource: Provenance;
  masterDeck: number | null;
  /** 0..1. */
  confidence: number;
  /** A jump / loop / seek / grid edit broke continuity on this frame. */
  discontinuity: boolean;
  discontinuities: number;
  playing: boolean;
}

export const SECTION_LABELS = ["intro", "verse", "preChorus", "chorus", "build", "drop", "breakdown", "bridge", "instrumental", "outro", "unknown"] as const;
export type SectionLabel = (typeof SECTION_LABELS)[number];
export const SECTION_NAMES: Record<SectionLabel, string> = { intro: "Intro", verse: "Verse", preChorus: "Pre-chorus", chorus: "Chorus", build: "Build", drop: "Drop", breakdown: "Breakdown", bridge: "Bridge", instrumental: "Instrumental", outro: "Outro", unknown: "Unknown" };
export const SECTION_SHORT: Record<SectionLabel, string> = { intro: "INTRO", verse: "VERSE", preChorus: "PRE-CH", chorus: "CHORUS", build: "BUILD", drop: "DROP", breakdown: "BRKDN", bridge: "BRIDGE", instrumental: "INSTR", outro: "OUTRO", unknown: "?" };
export const isSectionLabel = (v: unknown): v is SectionLabel => typeof v === "string" && (SECTION_LABELS as readonly string[]).includes(v);

/** A track section the user confirmed or corrected (stored on the track's preparation record). */
export interface UserSection {
  label: SectionLabel;
  start: number;
  end: number;
}

export interface SectionInfo {
  label: SectionLabel;
  start: number | null;
  end: number | null;
  /** 0..1. */
  confidence: number;
  source: Provenance;
}

export interface StructureFrame {
  deck: number | null;
  current: SectionInfo | null;
  next: SectionInfo | null;
  /** Bars until the next section (known structure only). */
  barsToNext: number | null;
  /** Progress through the current section 0..1 (known structure only). */
  progress: number | null;
}

export const ENERGY_STATES = ["ambient", "low", "medium", "high", "peak"] as const;
export type EnergyLevel = (typeof ENERGY_STATES)[number];
export type EnergyTrend = "building" | "steady" | "falling";

export interface EnergyFrame {
  /** 0..1 instantaneous (relative to the source's recent range — not absolute volume). */
  instant: number;
  smoothed: number;
  /** Change per 4 s (short) and per 16 s (long), −1..1. */
  trendShort: number;
  trendLong: number;
  level: EnergyLevel;
  trend: EnergyTrend;
  /** 0..1. */
  confidence: number;
  /** The track's analysed energy (1–10 → 0..1), when known. */
  track: number | null;
}

export type MusicEventType = "build" | "drop" | "breakdown" | "recovery" | "phrase";
/**
 * Phase L5: how much an event can be trusted, most trusted first.
 *   confirmed: a user-confirmed section · analysed: an analysed section ("at" it) · anticipated: announced ahead
 *   from known structure · inferred: detected live after it happened, above the confidence threshold ·
 *   candidate: a live guess BELOW the threshold — shown for information only; nothing automatic acts on it.
 */
export type EventTier = "confirmed" | "analysed" | "anticipated" | "inferred" | "candidate";
export const EVENT_TIER_LABELS: Record<EventTier, string> = { confirmed: "Confirmed", analysed: "Analysed", anticipated: "Anticipated", inferred: "Inferred (live)", candidate: "Low-confidence candidate" };

export interface MusicEvent {
  type: MusicEventType;
  /** Phase L5 (absent on events from older code paths = derive from timing / source). */
  tier?: EventTier;
  /** anticipated: from known structure, before it happens · detected: inferred after it happened. */
  timing: "anticipated" | "at" | "detected";
  source: Provenance;
  confidence: number;
  /** Controller clock (ms). */
  at: number;
  /** Bars until it happens (anticipated events). */
  inBars?: number;
  detail: string;
}

export type PlaybackState = "playing" | "silence" | "paused" | "stopped" | "loading" | "no-analysis" | "device-failure";
export const PLAYBACK_LABELS: Record<PlaybackState, string> = {
  playing: "Playing",
  silence: "Silence",
  paused: "Paused",
  stopped: "Stopped",
  loading: "Track loading",
  "no-analysis": "No audio analysis",
  "device-failure": "Audio device failure",
};

/** The shared analysis frame: produced at a bounded rate, consumed by every mapping and the Director. */
export interface AnalysisFrame {
  seq: number;
  at: number;
  source: AudioSourceId;
  /** Human-readable source actually used (e.g. "Deck B (dominant)"). */
  sourceDetail: string;
  /** Why the source has no signal path (null = fine). */
  sourceIssue: string | null;
  /** Any real signal on the source. */
  signal: boolean;
  /** Overall 0..1 (normalised RMS) and dBFS. */
  level: number;
  levelDb: number;
  bands: Record<BandId, BandFrame>;
  /** Onset (transient) activity, onsets per second. */
  onsetRate: number;
  /** 0..1: share of the spectrum above 2 kHz. */
  brightness: number;
  stems: Record<StemId, StemFrame>;
  /** Stems: audible (default) or raw separated levels. */
  audibility: "audible" | "raw";
  timing: TimingFrame;
  structure: StructureFrame;
  energy: EnergyFrame;
  /** Events raised on this frame (at or above the confidence threshold). */
  events: MusicEvent[];
  /** Phase L5: low-confidence candidates raised on this frame — information only, never acted on automatically. */
  candidates?: MusicEvent[];
  /** Phase L5: absolute evidence (not auto-gained): overall level vs the long-term level 0..1, bass presence 0..1, bass present, silence gate. */
  evidence?: { levelRel: number; bassPresence: number; bassPresent: boolean; silent: boolean; flux: number; levelDb: number; lowRiseDb: number; hfDb: number };
  playback: PlaybackState;
  /** Per deck: on-air weight 0..1 (channel × crossfader × master × playing). */
  deckWeights: number[];
}

// ───────────── reactive mappings ─────────────

export type SignalKind = "band" | "stem" | "level" | "energy" | "beat" | "downbeat" | "onsets" | "brightness";
export const SIGNAL_LABELS: Record<SignalKind, string> = { band: "Frequency band", stem: "Stem", level: "Overall level", energy: "Energy", beat: "Beat pulse", downbeat: "Downbeat pulse", onsets: "Onset activity", brightness: "Spectral brightness" };

export interface MappingSource {
  kind: SignalKind;
  /** BandId for "band", StemId for "stem". */
  id?: string;
  /** null = the global source (Music Reactive settings). */
  audio: AudioSourceId | null;
}

/** What a mapping drives. "scale" targets multiply (brightness); the others set a value. */
export type MappingTarget =
  | "dimmer"
  | "colourIntensity"
  | "hue"
  | "palette"
  | "white"
  | "amber"
  | "uv"
  | "zoom"
  | "focus"
  | "iris"
  | "frost"
  | "fxIntensity"
  | "fxSpeed"
  | "movement";
export const MAPPING_TARGETS: readonly MappingTarget[] = ["dimmer", "colourIntensity", "hue", "palette", "white", "amber", "uv", "zoom", "focus", "iris", "frost", "fxIntensity", "fxSpeed", "movement"];
export const TARGET_LABELS: Record<MappingTarget, string> = {
  dimmer: "Brightness",
  colourIntensity: "Colour intensity",
  hue: "Hue shift",
  palette: "Palette position",
  white: "White",
  amber: "Amber",
  uv: "UV (capped by the UV limit)",
  zoom: "Zoom",
  focus: "Focus",
  iris: "Iris",
  frost: "Frost",
  fxIntensity: "Effect intensity",
  fxSpeed: "Effect speed",
  movement: "Movement size",
};
export const TARGET_SHORT: Record<MappingTarget, string> = { dimmer: "BRIGHT", colourIntensity: "COL INT", hue: "HUE", palette: "PALET", white: "WHITE", amber: "AMBER", uv: "UV", zoom: "ZOOM", focus: "FOCUS", iris: "IRIS", frost: "FROST", fxIntensity: "FX INT", fxSpeed: "FX SPD", movement: "MOVE" };
/** The drive class a target belongs to (manual overrides block mappings of the same class). */
export const TARGET_DRIVE: Record<MappingTarget, "colour" | "dimmer" | "param" | "effect" | "position"> = {
  dimmer: "dimmer",
  colourIntensity: "colour",
  hue: "colour",
  palette: "colour",
  white: "colour",
  amber: "colour",
  uv: "colour",
  zoom: "param",
  focus: "param",
  iris: "param",
  frost: "param",
  fxIntensity: "effect",
  fxSpeed: "effect",
  movement: "position",
};
/** Fixture parameter behind a target (null = composite target). */
export const TARGET_PARAM: Partial<Record<MappingTarget, ParamId>> = { white: "white", amber: "amber", uv: "uv", zoom: "zoom", focus: "focus", iris: "iris", frost: "frost" };

export type ResponseCurve = "linear" | "exponential" | "logarithmic" | "sCurve" | "step";
export const RESPONSE_CURVES: readonly ResponseCurve[] = ["linear", "exponential", "logarithmic", "sCurve", "step"];
export const CURVE_LABELS: Record<ResponseCurve, string> = { linear: "Linear", exponential: "Exponential (punchy)", logarithmic: "Logarithmic (gentle)", sCurve: "S-curve", step: "Steps (4)" };

/** When the source is unavailable (e.g. stems not prepared). */
export type MappingFallback = "neutral" | "hold" | "minimum" | "band";
export const FALLBACK_LABELS: Record<MappingFallback, string> = {
  neutral: "No reactive change",
  hold: "Hold the last value",
  minimum: "Output minimum",
  band: "Use a frequency band instead (labelled — not a separated stem)",
};

export interface ReactiveMapping {
  /** Stable id (never reused). */
  id: string;
  name: string;
  enabled: boolean;
  source: MappingSource;
  /** Fixture group ids ("all" = every fixture) and fixture ids. */
  groups: string[];
  fixtures: string[];
  target: MappingTarget;
  /** Input window (normalised signal) and output range (0..1 of the target). */
  inMin: number;
  inMax: number;
  outMin: number;
  outMax: number;
  curve: ResponseCurve;
  /** 0..1 (0.5 = unity gain). */
  sensitivity: number;
  /** 0..1: input below this reads as 0. */
  threshold: number;
  attackMs: number;
  releaseMs: number;
  /** 0..1 extra smoothing. */
  smoothing: number;
  invert: boolean;
  /** Sample-and-hold on the beat / bar (none = continuous). */
  quantise: "none" | "beat" | "bar";
  /** Higher wins when two mappings drive the same parameter on the same fixture (ties: earlier in the list). */
  priority: number;
  /** Who owns it: "user", a controller owner for momentary mappings ("launchpad:hardware"), "director", "preset:<id>". */
  owner: string;
  /** Released when its owner lets go (pad release, disconnect, profile change). */
  momentary?: boolean;
  fallback: MappingFallback;
  /** Band used for fallback "band". */
  fallbackBand?: BandId;
  /** 0..1: how much of the mapping is applied (the Reactive Mixer "intensity" column). */
  depth: number;
  /** Only affects the preview (testing a mapping never reaches the fixtures). */
  previewOnly?: boolean;
  /** Palette used by target "palette" (palette id; default: the last applied palette). */
  palette?: string;
}

/** A saved reusable mapping set (applied to the selection or given groups). */
export interface MappingPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  /** Mappings without targets (groups / fixtures are filled in when applied). */
  mappings: Omit<ReactiveMapping, "id" | "groups" | "fixtures" | "owner">[];
  description?: string;
}

// ───────────── Director ─────────────

export type DirectorMode = "manual" | "suggest" | "assisted" | "automatic";
export const DIRECTOR_MODES: readonly DirectorMode[] = ["manual", "suggest", "assisted", "automatic"];
export const DIRECTOR_MODE_LABELS: Record<DirectorMode, string> = {
  manual: "Manual — the Director changes nothing",
  suggest: "Suggest — proposes looks; you apply them",
  assisted: "Assisted — controls only the parameters you authorise",
  automatic: "Automatic — controls every enabled parameter within your limits",
};

export type Permission = "colour" | "dimmer" | "effects" | "scenes" | "movement";
export const PERMISSIONS: readonly Permission[] = ["colour", "dimmer", "effects", "scenes", "movement"];
export const PERMISSION_LABELS: Record<Permission, string> = { colour: "Colours & palettes", dimmer: "Brightness", effects: "Effects", scenes: "Scenes", movement: "Moving-head patterns (calibrated heads only)" };

/** What the Director does when the music stops (playback stopped / paused / silence). */
export type StoppedBehaviour = "hold" | "ambient" | "low" | "freeRun" | "lastTempo" | "stopReactive" | "blackout";
export const STOPPED_LABELS: Record<StoppedBehaviour, string> = {
  hold: "Hold the current look (effects pause)",
  ambient: "Fade to the ambient scene",
  low: "Fade to a low brightness",
  freeRun: "Keep effects free-running (style tempo)",
  lastTempo: "Keep effects running at the last tempo",
  stopReactive: "Stop reactive effects (hold the base look)",
  blackout: "Blackout (only if you choose it)",
};

export interface StoppedSettings {
  behaviour: StoppedBehaviour;
  /** Scene id for "ambient". */
  ambientScene: string | null;
  /** 0..1 for "low". */
  lowLevel: number;
  fadeMs: number;
  /** Seconds before acting on a stop / pause (brief stops are ignored). */
  graceS: number;
  /** Silence: below this level (dBFS) for `silenceGraceS` while playing. */
  silenceDb: number;
  silenceGraceS: number;
  /** Silence counts as stopped (otherwise only a real stop / pause does). */
  silenceActs: boolean;
}
export const DEFAULT_STOPPED: StoppedSettings = { behaviour: "lastTempo", ambientScene: null, lowLevel: 0.3, fadeMs: 2000, graceS: 2, silenceDb: -55, silenceGraceS: 3, silenceActs: false };

export interface EnergyLook {
  /** Palette id (built-in or user). */
  palette: string;
  /** Effects (by family preference) — the first that suits the fixtures is used. */
  effects: EffectType[];
  /** Beats per effect cycle. */
  speed: number;
  /** 0..1 effect intensity. */
  intensity: number;
  /** 0..1 brightness (within the style's brightness range). */
  brightness: number;
}

export interface LightingStyle {
  id: string;
  name: string;
  builtIn?: boolean;
  description: string;
  /** Looks per energy level. */
  looks: Record<EnergyLevel, EnergyLook>;
  /** Palette when vocals dominate (null = keep). */
  vocalPalette: string | null;
  /** Brightness range 0..1. */
  brightnessMin: number;
  brightnessMax: number;
  /** 0..1: movement intensity (0 = never moves heads). */
  movement: number;
  movementPatterns: EffectType[];
  /** 0..1: how strongly looks follow energy (0 = stays on the medium look). */
  energyResponse: number;
  /** When look changes happen. */
  changeOn: "immediate" | "beat" | "bar" | "phrase";
  dropBehaviour: "accent" | "scene" | "none";
  dropScene: string | null;
  breakdownBehaviour: "dim" | "ambient" | "hold";
  /** 0..1 brightness factor during breakdowns ("dim"). */
  breakdownLevel: number;
  /** 1 = colour only, 2 = + brightness effect, 3 = + movement. */
  complexity: 1 | 2 | 3;
  /** Minimum seconds between look changes (events excepted, which have their own cooldown). */
  minLookS: number;
  /** Fixture groups the Director may use (empty = all). */
  groups: string[];
  /** Crossfade for look changes (ms). */
  fadeMs: number;
  /** Free-running tempo when no deck plays (BPM). */
  tempo: number;
}

export interface SectionLook {
  /** Scene id, effect preset id, palette id (each optional). */
  scene?: string | null;
  effectPreset?: string | null;
  palette?: string | null;
  /** When to switch: immediately, next beat / bar / phrase. */
  timing: "immediate" | "beat" | "bar" | "phrase";
  /** 0..1 effect intensity for the section (null = the style decides). */
  intensity?: number | null;
  fadeMs: number;
}

/** Per-track lighting preferences (stored on the track's preparation record, never in the audio file). */
export interface TrackLightingMeta {
  style?: string | null;
  palette?: string | null;
  /** −0.3..0.3 added to the measured energy. */
  energyAdjust?: number;
  /** Section → look, for this track only. */
  sectionLooks?: Partial<Record<SectionLabel, SectionLook>>;
  mappingPreset?: string | null;
  movement?: "normal" | "reduced" | "off";
  /** false = no Director automation on this track. */
  automation?: boolean;
  /** User-confirmed / corrected sections (override analysed ones). */
  sections?: UserSection[];
  updatedAt?: number;
}

export interface DirectorSettings {
  mode: DirectorMode;
  style: string;
  /** Assisted: what the Director may touch. Automatic: what it may touch. */
  assisted: Record<Permission, boolean>;
  automatic: Record<Permission, boolean>;
  /** −1..1 bias on the measured energy (Intelligent Lighting row 3). */
  energyBias: number;
  /** Palette forced by the user (null = the style decides). */
  palette: string | null;
  /** Preferred effect family (null = the style decides). */
  family: "colour" | "brightness" | "combined" | "movement" | null;
  /** 0..1 multiplier on the style's movement intensity. */
  movement: number;
  /** Follow section looks (Musical Structure) when the section changes. */
  followSections: boolean;
  /** Event detection. */
  eventConfidence: number;
  eventCooldownS: number;
}

export interface IntelligenceConfig {
  version: 1;
  /** Global on/off for reactive mappings. */
  reactiveOn: boolean;
  source: AudioSourceId;
  audibility: "audible" | "raw";
  /** Analysis frames per second (10, 20 or 40). */
  analysisHz: number;
  bands: BandSettings;
  /** 0..1: reactive master amount (scales every mapping's depth, never edits them). */
  masterAmount: number;
  mappings: ReactiveMapping[];
  presets: MappingPreset[];
  director: DirectorSettings;
  styles: LightingStyle[];
  /** Global section looks (a track's own section looks win). */
  sectionLooks: Partial<Record<SectionLabel, SectionLook>>;
  stopped: StoppedSettings;
  /** Phrase length used when no phrase information exists (estimated grid), bars. */
  phraseBars: 4 | 8 | 16 | 32;
  /** Energy state hysteresis (0..0.1) and minimum dwell (s). */
  energyHysteresis: number;
  energyDwellS: number;
}
