/**
 * Lighting Show Studio data model (Phase L4): shows, tracks, clips, patterns, automation, markers, launcher slots,
 * recordings and the studio settings. Stored inside the existing lighting configuration
 * (`LightingConfig.performance.shows`) — no new storage. Everything references existing resources (fixture and
 * group ids, scene / effect-preset / position-preset / palette / reactive-mapping / style ids) by STABLE id, never by
 * patch order, and never copies them.
 *
 * Time is measured in BEATS (4/4 assumed — the app has no time-signature data):
 *   standalone show → its own transport · track show → the track's beat grid (beat 0 = the grid's first downbeat)
 *   live show / live clips → the master deck's beats (accumulated, so seeks on a deck don't jump live clips).
 */
import type { EffectSettings, EffectType } from "../performance/effects";
import type { ParamId } from "../performance/parameters";
import type { DirectorMode, SectionLabel } from "../intelligence/types";

export const SHOW_SCHEMA = 1;
export const SHOW_EXPORT_FORMAT = "dbdj-lighting-show";
export const PATTERN_EXPORT_FORMAT = "dbdj-lighting-patterns";

// ───────────── limits (everything bounded) ─────────────
/** Phase L4D catalogue slots (src/core/actions.ts): shows in library order (templates excluded) and pattern pads. */
export const SHOW_ACTION_SLOTS = 16;

export const LIMITS = {
  shows: 200,
  tracks: 64,
  clipsPerTrack: 512,
  lanesPerTrack: 16,
  keyframesPerLane: 2000,
  markers: 256,
  patterns: 256,
  patternLanes: 8,
  chains: 64,
  chainEntries: 64,
  launcherRows: 64,
  recordings: 8,
  recordedActions: 5000,
  history: 100,
  retroActions: 512,
  retroSeconds: 600,
  durationBeats: 4 * 4 * 1024,
} as const;

/** 4/4 only (documented): bars are four beats everywhere in the app. */
export const BEATS_PER_BAR = 4;

// ───────────── targets ─────────────
/** Fixture groups ("all" = every fixture) and single fixtures, by stable id. */
export interface ShowTarget {
  groups: string[];
  fixtures: string[];
}
export const emptyTarget = (): ShowTarget => ({ groups: [], fixtures: [] });

// ───────────── automation ─────────────
export const INTERPOLATIONS = ["hold", "linear", "smooth", "easeIn", "easeOut", "easeInOut"] as const;
export type Interp = (typeof INTERPOLATIONS)[number];
export const INTERP_LABELS: Record<Interp, string> = { hold: "Hold (step)", linear: "Linear", smooth: "Smooth", easeIn: "Ease in", easeOut: "Ease out", easeInOut: "Ease in / out" };

/**
 * What a lane drives. Fixture parameters come from the L2 parameter registry (only offered where the target's
 * fixtures document them); the rest are effect / movement / reactive / Director settings the show already owns.
 * Never: output arming, blackout, safety settings, strobe, service or macro channels.
 */
export type AutoParam =
  | "dimmer"
  | "red"
  | "green"
  | "blue"
  | "white"
  | "amber"
  | "uv"
  | "colorTemp"
  | "zoom"
  | "focus"
  | "iris"
  | "frost"
  | "pan"
  | "tilt"
  | "movementSpeed"
  | "colour"
  | "colorWheel"
  | "gobo"
  | "goboRotation"
  | "prism"
  | "prismRotation"
  | "fx.intensity"
  | "fx.speed"
  | "fx.spread"
  | "fx.phase"
  | "move.size"
  | "rx.depth"
  | "rx.sensitivity"
  | "director.intensity";

export interface AutoParamMeta {
  id: AutoParam;
  label: string;
  short: string;
  /** continuous 0..1 · colour (#rrggbb, hold) · option (documented option NAME, hold only). */
  kind: "continuous" | "colour" | "option";
  /** Fixture parameter it writes (capability check), if any. */
  param?: ParamId;
  /** Parameter class (overrides: a manual change of that class wins). */
  cls: "dimmer" | "colour" | "param" | "position" | "effect" | "reactive" | "director";
}

export const AUTO_PARAMS: readonly AutoParamMeta[] = [
  { id: "dimmer", label: "Brightness", short: "DIM", kind: "continuous", param: "dimmer", cls: "dimmer" },
  { id: "colour", label: "Colour", short: "COL", kind: "colour", cls: "colour" },
  { id: "red", label: "Red", short: "RED", kind: "continuous", param: "red", cls: "colour" },
  { id: "green", label: "Green", short: "GRN", kind: "continuous", param: "green", cls: "colour" },
  { id: "blue", label: "Blue", short: "BLU", kind: "continuous", param: "blue", cls: "colour" },
  { id: "white", label: "White", short: "WHT", kind: "continuous", param: "white", cls: "colour" },
  { id: "amber", label: "Amber", short: "AMB", kind: "continuous", param: "amber", cls: "colour" },
  { id: "uv", label: "UV (within the UV limit)", short: "UV", kind: "continuous", param: "uv", cls: "colour" },
  { id: "colorTemp", label: "Colour temperature (CTO/CTB amount)", short: "CT", kind: "continuous", param: "colorTemp", cls: "colour" },
  { id: "zoom", label: "Zoom", short: "ZOOM", kind: "continuous", param: "zoom", cls: "param" },
  { id: "focus", label: "Focus", short: "FOC", kind: "continuous", param: "focus", cls: "param" },
  { id: "iris", label: "Iris", short: "IRIS", kind: "continuous", param: "iris", cls: "param" },
  { id: "frost", label: "Frost", short: "FRST", kind: "continuous", param: "frost", cls: "param" },
  { id: "pan", label: "Pan (inside the calibrated envelope)", short: "PAN", kind: "continuous", param: "pan", cls: "position" },
  { id: "tilt", label: "Tilt (inside the calibrated envelope)", short: "TILT", kind: "continuous", param: "tilt", cls: "position" },
  { id: "movementSpeed", label: "Movement speed (fixture channel)", short: "MSPD", kind: "continuous", param: "movementSpeed", cls: "position" },
  { id: "colorWheel", label: "Colour wheel slot", short: "CWHL", kind: "option", param: "colorWheel", cls: "colour" },
  { id: "gobo", label: "Gobo", short: "GOBO", kind: "option", param: "gobo", cls: "param" },
  { id: "goboRotation", label: "Gobo rotation", short: "GROT", kind: "option", param: "goboRotation", cls: "param" },
  { id: "prism", label: "Prism", short: "PRSM", kind: "option", param: "prism", cls: "param" },
  { id: "prismRotation", label: "Prism rotation", short: "PROT", kind: "option", param: "prismRotation", cls: "param" },
  { id: "fx.intensity", label: "Effect intensity", short: "FX INT", kind: "continuous", cls: "effect" },
  { id: "fx.speed", label: "Effect speed (never past the safe rate)", short: "FX SPD", kind: "continuous", cls: "effect" },
  { id: "fx.spread", label: "Effect spread", short: "FX SPR", kind: "continuous", cls: "effect" },
  { id: "fx.phase", label: "Effect phase", short: "FX PHS", kind: "continuous", cls: "effect" },
  { id: "move.size", label: "Movement amplitude", short: "MV SIZE", kind: "continuous", cls: "position" },
  { id: "rx.depth", label: "Reactive mapping depth", short: "RX DEP", kind: "continuous", cls: "reactive" },
  { id: "rx.sensitivity", label: "Reactive sensitivity", short: "RX SENS", kind: "continuous", cls: "reactive" },
  { id: "director.intensity", label: "Director intensity (energy target)", short: "DIR INT", kind: "continuous", cls: "director" },
];
export const autoParamMeta = (id: AutoParam): AutoParamMeta | undefined => AUTO_PARAMS.find((p) => p.id === id);
export const isAutoParam = (v: unknown): v is AutoParam => typeof v === "string" && AUTO_PARAMS.some((p) => p.id === v);

export interface Keyframe {
  /** Beats (track lanes: show time; clip lanes: from the clip start). */
  t: number;
  /** 0..1, #rrggbb (colour) or an option name (discrete). */
  v: number | string;
  /** Shape of the segment from this keyframe to the next (discrete lanes always hold; colours blend in RGB). */
  interp: Interp;
}

export interface AutomationLane {
  id: string;
  param: AutoParam;
  enabled: boolean;
  keyframes: Keyframe[];
  /** reactive lanes: the mapping they tune. */
  mappingId?: string | null;
}

// ───────────── patterns ─────────────
/** Step resolution → beats per step (1/16 note = ¼ beat … whole note = 4 beats). */
export const STEP_RESOLUTIONS = ["1/16", "1/8", "1/4", "1/2", "1"] as const;
export type StepResolution = (typeof STEP_RESOLUTIONS)[number];
export const STEP_BEATS: Record<StepResolution, number> = { "1/16": 0.25, "1/8": 0.5, "1/4": 1, "1/2": 2, "1": 4 };
export const STEP_RES_LABELS: Record<StepResolution, string> = { "1/16": "1/16 (¼ beat)", "1/8": "1/8 (½ beat)", "1/4": "1/4 (1 beat)", "1/2": "1/2 (2 beats)", "1": "1/1 (a bar)" };
export const PATTERN_LENGTHS = [4, 8, 12, 16, 24, 32, 48, 64] as const;
export const DIRECTIONS = ["forward", "reverse", "pingpong", "random"] as const;
export type PatternDirection = (typeof DIRECTIONS)[number];

export interface LightingStep {
  on: boolean;
  /** 0..1 brightness of the step. */
  intensity: number;
  /** Gate: fraction of the step the light stays on, 0.05..1. */
  duration: number;
  /** 0..1 chance the step plays (seeded: the same loop always plays the same steps). */
  probability: number;
  /** #rrggbb, or null = the lane's colour. */
  colour: string | null;
  /** L2 effect run for the step's gate on the lane's fixtures. */
  effect: EffectType | null;
  /** Scene whose looks (on the lane's fixtures) the step shows. */
  scene: string | null;
  /** A fixture parameter: continuous 0..1 or an option name. */
  param: { id: ParamId; value: number | string } | null;
  /** Fade in / out at the gate edges, ms. */
  fadeMs: number;
}

export interface PatternLane {
  id: string;
  name: string;
  /** Display colour and the default light colour of its steps (null = leave the colour). */
  colour: string;
  lightColour: string | null;
  target: ShowTarget;
  mute: boolean;
  /** Between steps: "dark" (the lane owns its fixtures' brightness while the pattern runs) or "underlying". */
  rest: "dark" | "underlying";
  steps: LightingStep[];
}

export interface LightingPattern {
  id: string;
  name: string;
  colour: string;
  /** Number of steps (each lane has exactly this many). */
  length: number;
  resolution: StepResolution;
  direction: PatternDirection;
  /** Seed for probability and the random direction. */
  seed: number;
  lanes: PatternLane[];
  /** Pattern Performance pad 1..32 (null = not on a pad). */
  slot: number | null;
  tags: string[];
  updatedAt: number;
}

export interface ChainEntry {
  patternId: string;
  repeats: number;
  /** When a manual / queued change to this entry happens. */
  launch: "immediate" | "beat" | "bar" | "pattern";
  intensity: number;
  /** Crossfade from the previous entry, ms. */
  transitionMs: number;
  /** After its repeats: continue to the next entry, stop, or keep looping until NEXT. */
  next: "continue" | "stop" | "manual";
}

export interface PatternChain {
  id: string;
  name: string;
  entries: ChainEntry[];
  loop: boolean;
}

// ───────────── clips ─────────────
export const CLIP_KINDS = ["scene", "effect", "pattern", "colour", "brightness", "movement", "parameter", "reactive", "director", "automation"] as const;
export type ClipKind = (typeof CLIP_KINDS)[number];
export const CLIP_KIND_LABELS: Record<ClipKind, string> = {
  scene: "Scene",
  effect: "Effect",
  pattern: "Pattern",
  colour: "Colour / palette",
  brightness: "Brightness",
  movement: "Movement",
  parameter: "Parameter",
  reactive: "Reactive mapping",
  director: "Director",
  automation: "Automation",
};
export const END_BEHAVIOURS = ["restore", "hold", "fadeOut", "release", "continue"] as const;
export type EndBehaviour = (typeof END_BEHAVIOURS)[number];
export const END_LABELS: Record<EndBehaviour, string> = {
  restore: "Restore what was underneath",
  hold: "Hold the final value (until the track's next clip or the show stops)",
  fadeOut: "Fade out",
  release: "Release ownership",
  continue: "Continue until replaced (the track's next clip or the show stops)",
};

export type ClipData =
  | { kind: "scene"; sceneId: string }
  | { kind: "effect"; type: EffectType | null; presetId: string | null; settings: Partial<EffectSettings> }
  | { kind: "pattern"; patternId: string; intensity: number; speed: number }
  | { kind: "colour"; colour: string | null; paletteId: string | null }
  | { kind: "brightness"; from: number; to: number; curve: Interp }
  | { kind: "movement"; positionPresetId: string | null; effect: EffectType | null; size: number }
  | { kind: "parameter"; param: ParamId; value: number | string }
  | { kind: "reactive"; mappingId: string | null; enable: boolean; depth: number }
  | { kind: "director"; style: string | null; energyBias: number | null; mode: DirectorMode | null }
  | { kind: "automation" };

export interface LightingClip {
  id: string;
  name: string;
  colour: string;
  /** Beats (arrangement: show time; launcher: ignored). */
  start: number;
  /** Beats. */
  length: number;
  /** Content offset (trimmed start), beats. */
  offset: number;
  /** Content repeats every `loop` beats (null = plays once across the clip). */
  loop: number | null;
  muted: boolean;
  end: EndBehaviour;
  fadeInMs: number;
  fadeOutMs: number;
  data: ClipData;
  /** Clip automation (times from the clip start). */
  lanes: AutomationLane[];
  /** Made from recording `id` (re-quantising regenerates these). */
  fromRecording?: string;
}

// ───────────── tracks, markers, launcher ─────────────
export const TRACK_KINDS = ["group", "fixture", "colour", "brightness", "movement", "parameter", "scene", "effect", "pattern", "reactive", "director"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];
export const TRACK_KIND_LABELS: Record<TrackKind, string> = {
  group: "Fixture group",
  fixture: "Single fixture",
  colour: "Colour",
  brightness: "Brightness",
  movement: "Movement",
  parameter: "Fixture parameter",
  scene: "Scene",
  effect: "Effect",
  pattern: "Pattern",
  reactive: "Reactive mapping",
  director: "Lighting Director",
};

export interface LightingTrack {
  id: string;
  name: string;
  colour: string;
  kind: TrackKind;
  target: ShowTarget;
  /** Logical rig role ("Front wash", "Left moving heads"…) — used when remapping to another rig. */
  role: string | null;
  enabled: boolean;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  /** Higher wins where two tracks drive the same thing on the same fixture. */
  priority: number;
  /** 0..1 scales this track's brightness contributions. */
  intensity: number;
  clips: LightingClip[];
  lanes: AutomationLane[];
  /** Arrange view height (px). */
  height: number;
}

export interface ShowMarker {
  id: string;
  t: number;
  label: string;
  section: SectionLabel | null;
  /** A lighting-only marker, or tied to the track's section at that time ("track" — never written back). */
  source: "show" | "track";
  /** Imported track sections: user-confirmed, analysed or estimated (shown differently on the timeline). */
  provenance?: "confirmed" | "analysed" | "estimated";
}

export interface LauncherSlot {
  row: number;
  trackId: string;
  clip: LightingClip;
  quantize: "immediate" | "beat" | "bar" | "2bar" | "4bar";
  mode: "loop" | "oneShot";
  follow: { after: number; action: "next" | "previous" | "first" | "random" | "again" | "stop" } | null;
}

// ───────────── recordings ─────────────
export type RecordedKind = "look" | "scene" | "effectStart" | "effectStop" | "fx" | "reactive" | "director" | "override" | "marker";

export interface RecordedAction {
  /** Executed position (beats, the recording's clock). */
  at: number;
  /** Requested position (beats): when it was asked for (a quantised action is requested before it executes). */
  requested: number;
  /** Scheduled (logical) position: the quantise boundary it was queued for; = at for immediate actions. */
  scheduled?: number;
  kind: RecordedKind;
  /** Fixture ids it touched. */
  fixtures: string[];
  /** Kind-specific: look { colour?, dimmer?, params?, options?, fadeMs }, scene { sceneId }, effect { id, type, settings, mode, presetId }… */
  data: Record<string, unknown>;
  source: string;
}

export interface LightingPerformanceRecording {
  id: string;
  name: string;
  mode: RecordMode;
  createdAt: number;
  /** Beats at which recording started / stopped (show clock). */
  from: number;
  to: number;
  bpm: number;
  actions: RecordedAction[];
  /** Resolved capture keyframes per track id (already simplified). */
  resolved?: Record<string, AutomationLane[]>;
}

export const RECORD_MODES = ["capture", "overdub", "replace", "automation"] as const;
export type RecordMode = (typeof RECORD_MODES)[number];
export const RECORD_QUANTISE = ["off", "beat", "bar", "step"] as const;
export type RecordQuantise = (typeof RECORD_QUANTISE)[number];

// ───────────── shows ─────────────
export const SHOW_MODES = ["standalone", "track", "live"] as const;
export type ShowMode = (typeof SHOW_MODES)[number];
export const SHOW_MODE_LABELS: Record<ShowMode, string> = {
  standalone: "Standalone (own transport)",
  track: "Track-synchronised (follows the deck)",
  live: "Live performance (master timing)",
};
export const SHOW_CATEGORIES = ["track", "standalone", "live", "set", "template", "recorded"] as const;
export type ShowCategory = (typeof SHOW_CATEGORIES)[number];
export const SHOW_CATEGORY_LABELS: Record<ShowCategory, string> = { track: "Track shows", standalone: "Standalone shows", live: "Live performance shows", set: "Set show preparations", template: "Templates", recorded: "Recorded performances" };

export interface LightingShow {
  schema: number;
  id: string;
  name: string;
  description: string;
  tags: string[];
  category: ShowCategory;
  mode: ShowMode;
  /** Standalone tempo: the master deck's (falls back to `bpm`) or fixed. */
  tempo: { source: "master" | "fixed"; bpm: number };
  /** 4/4 (the only supported signature). */
  timeSignature: { beats: 4; unit: 4 };
  /** Beats. */
  duration: number;
  tracks: LightingTrack[];
  markers: ShowMarker[];
  slots: LauncherSlot[];
  recordings: LightingPerformanceRecording[];
  /** Associated library track (stable ref) for track shows. */
  trackRef: string | null;
  trackTitle: string | null;
  /** Associated set (AI Set Studio id) for set preparations. */
  setRef: string | null;
  /** Track shows: follow what is heard (default) or slip mode's underlying timeline. */
  follow: "audible" | "slip";
  loop: { enabled: boolean; start: number; end: number };
  /** 0..1 scales every brightness contribution of the show. */
  intensity: number;
  createdAt: number;
  updatedAt: number;
}

export interface ShowStudioConfig {
  version: number;
  shows: LightingShow[];
  patterns: LightingPattern[];
  chains: PatternChain[];
  /** Track shows: pick the preferred show automatically when its track plays on the master deck. */
  autoTrackShows: boolean;
  /** trackRef → preferred show id. */
  preferred: Record<string, string>;
  recordQuantise: RecordQuantise;
  /** Keep a short history of recent actions for "capture recent performance". */
  retroCapture: boolean;
}

export const defaultShowStudioConfig = (): ShowStudioConfig => ({ version: SHOW_SCHEMA, shows: [], patterns: [], chains: [], autoTrackShows: false, preferred: {}, recordQuantise: "off", retroCapture: true });

export const TRACK_COLOURS = ["#ff4060", "#ff9030", "#ffd040", "#40e070", "#30c0ff", "#6070ff", "#b060ff", "#ff60c0"] as const;
