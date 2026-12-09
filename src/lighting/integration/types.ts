/**
 * Lighting Phase L5B: Integrated DJ & lighting automation — configuration and shared types.
 *
 * Stored in the lighting configuration (`performance.integration`), next to the show studio, like every other
 * lighting setting. Everything is OFF by default: a fresh or upgraded setup behaves exactly as before until the
 * performer enables DJ lighting integration and picks an Auto DJ lighting mode.
 */
import type { Interp, Keyframe } from "../show/types";
import type { SectionLabel } from "../intelligence/types";
import type { SetLightingSettings } from "./setLighting";

// ───────────── Auto DJ lighting modes (§13) ─────────────

export const AUTO_DJ_LIGHTING_MODES = ["disabled", "trackPreferences", "trackShows", "intelligent", "setShow", "hybrid"] as const;
export type AutoDjLightingMode = (typeof AUTO_DJ_LIGHTING_MODES)[number];
export const AUTO_DJ_LIGHTING_MODE_LABELS: Record<AutoDjLightingMode, string> = {
  disabled: "Disabled",
  trackPreferences: "Track Preferences",
  trackShows: "Track Shows",
  intelligent: "Intelligent",
  setShow: "Set Show",
  hybrid: "Hybrid",
};
export const AUTO_DJ_LIGHTING_MODE_HELP: Record<AutoDjLightingMode, string> = {
  disabled: "Auto DJ does not control lighting.",
  trackPreferences: "Each track's saved lighting preferences (style, palette, movement, energy) — applied through the Director.",
  trackShows: "Each track's prepared lighting show follows its deck; transitions blend the outgoing and incoming shows.",
  intelligent: "The existing Lighting Director decides; transitions hand its style over between tracks.",
  setShow: "Follow the prepared set lighting arrangement (AI Set Studio).",
  hybrid: "Prepared shows first; where a track has none, its preferences and — only if allowed below — reactive / intelligent lighting fill in.",
};

/** What happens to integration lighting when Auto DJ stops. */
export const STOP_BEHAVIOURS = ["hold", "release"] as const;
export type StopBehaviour = (typeof STOP_BEHAVIOURS)[number];
/** What a track with no prepared lighting gets (§14: explicitly configured fallback). */
export const FALLBACKS = ["director", "hold", "none"] as const;
export type FallbackBehaviour = (typeof FALLBACKS)[number];
export const FALLBACK_LABELS: Record<FallbackBehaviour, string> = { director: "The Lighting Director", hold: "Keep the current look", none: "No automatic lighting" };

// ───────────── decks (§15–16) ─────────────

export const DECK_FOCUS = ["master", "dominant", "pair", "combined", "groups"] as const;
export type DeckFocus = (typeof DECK_FOCUS)[number];
export const DECK_FOCUS_LABELS: Record<DeckFocus, string> = {
  master: "Master deck",
  dominant: "Dominant audible deck",
  pair: "Selected deck pair",
  combined: "Combined audible decks",
  groups: "Deck-specific fixture groups",
};

export const BLEND_SOURCES = ["audible", "crossfader", "autodj"] as const;
export type BlendSource = (typeof BLEND_SOURCES)[number];
export const BLEND_SOURCE_LABELS: Record<BlendSource, string> = {
  audible: "Actual audible contribution (faders × crossfader × gain)",
  crossfader: "Crossfader position",
  autodj: "Auto DJ / saved transition progress",
};

export const BLEND_CURVES = ["linear", "equalPower", "sCurve", "early", "late"] as const;
export type BlendCurve = (typeof BLEND_CURVES)[number];

// ───────────── transition presets & lanes (§17–19) ─────────────

export const TRANSITION_LANE_PARAMS = ["brightness", "colourBlend", "groupIntensity", "fxIntensity", "fxSelect", "rxDepth", "directorStyle", "movement", "movementIntensity", "scene"] as const;
export type TransitionLaneParam = (typeof TRANSITION_LANE_PARAMS)[number];
export const TRANSITION_LANE_LABELS: Record<TransitionLaneParam, string> = {
  brightness: "Lighting brightness",
  colourBlend: "Colour palette blend (0 outgoing → 1 incoming)",
  groupIntensity: "Fixture group intensity",
  fxIntensity: "Effect intensity",
  fxSelect: "Effect selection",
  rxDepth: "Reactive mapping depth",
  directorStyle: "Director style",
  movement: "Calibrated movement pattern",
  movementIntensity: "Movement intensity",
  scene: "Scene recall",
};
/** Discrete lanes: switched (held), never interpolated. */
export const DISCRETE_LANES: ReadonlySet<TransitionLaneParam> = new Set(["fxSelect", "directorStyle", "movement", "scene"]);

/** A lighting lane inside a saved DJ transition. Times are 0..1 of the transition (the Lab's own timing model). */
export interface TransitionLightingLane {
  id: string;
  param: TransitionLaneParam;
  /** Target fixture group (null = the integration's fixtures / all). */
  groupId: string | null;
  keyframes: Keyframe[];
  enabled: boolean;
}

export const END_BEHAVIOURS = ["incoming", "hold", "release"] as const;
export type EndBehaviour = (typeof END_BEHAVIOURS)[number];

/** Optional lighting component of a saved Transition Lab transition / blend group (absent = none: old files unchanged). */
export interface TransitionLighting {
  enabled: boolean;
  presetId: string;
  lanes: TransitionLightingLane[];
  /** Fixture groups this transition's lighting may touch (empty = the integration's default). */
  groups: string[];
  endBehaviour: EndBehaviour;
  /** Overrides the preset's movement behaviour (absent = the preset's). */
  movement?: "handover" | "hold";
  /** DJ-triggered accents are held back during this transition (Blend Steering Group setting). */
  suppressTriggers?: boolean;
}

export interface LightingTransitionPreset {
  id: string;
  name: string;
  description: string;
  /** Blend curve applied to the progress. */
  curve: BlendCurve;
  /** Brightness envelope over the transition (multiplier, 1 = unchanged). Never below 0.35: no blackout dips. */
  brightness: Keyframe[];
  /** When discrete parameters (gobo, wheel slot, effect, scene, Director style) switch, 0..1 of the transition. */
  switchAt: number;
  /** Effect-intensity envelope (multiplier). */
  fx: Keyframe[];
  /** Reactive-mapping depth envelope (multiplier). */
  rx: Keyframe[];
  /** Movement: a handover (outgoing pattern fades out, incoming fades in — never two patterns mixed) or held. */
  movement: "handover" | "hold";
  /** Colour: blended continuously, exchanged at switchAt, or held on the outgoing look. */
  colour: "blend" | "exchange" | "hold";
  /** Musical quantisation for discrete switches (beats; 0 = exact). */
  quantiseBeats: number;
  endBehaviour: EndBehaviour;
  builtIn: boolean;
}

// ───────────── triggers (§21–25) ─────────────

export const TRIGGER_EVENTS = [
  "hotcue",
  "loop.on",
  "loop.off",
  "roll.on",
  "roll.off",
  "beatjump",
  "slip.on",
  "slip.off",
  "fx.on",
  "fx.off",
  "stem.mute",
  "stem.restore",
  "stem.swap",
  "track.loaded",
  "track.started",
  "track.stopped",
  "crossfader",
  "autodj.started",
  "autodj.completed",
  "section",
  "sampler",
] as const;
export type TriggerEvent = (typeof TRIGGER_EVENTS)[number];
export const TRIGGER_EVENT_LABELS: Record<TriggerEvent, string> = {
  hotcue: "Hot cue triggered",
  "loop.on": "Loop activated",
  "loop.off": "Loop released",
  "roll.on": "Beat roll started",
  "roll.off": "Beat roll released",
  beatjump: "Beat jump",
  "slip.on": "Slip started",
  "slip.off": "Slip ended",
  "fx.on": "Audio effect activated",
  "fx.off": "Audio effect released",
  "stem.mute": "Stem muted / isolated",
  "stem.restore": "Stem restored",
  "stem.swap": "Stem swap executed",
  "track.loaded": "Track loaded",
  "track.started": "Track started",
  "track.stopped": "Track stopped",
  crossfader: "Crossfader transition (crossed the centre)",
  "autodj.started": "Auto DJ transition started",
  "autodj.completed": "Auto DJ transition completed",
  section: "Musical section entered",
  sampler: "Sampler triggered",
};
/** Events that END something another event started: their triggers' momentary actions release. */
export const RELEASE_OF: Partial<Record<TriggerEvent, TriggerEvent>> = { "loop.off": "loop.on", "roll.off": "roll.on", "slip.off": "slip.on", "fx.off": "fx.on", "stem.restore": "stem.mute" };

export const TRIGGER_ACTIONS = ["look", "dim", "scene", "directorStyle", "reactiveDepth", "fxIntensity", "release"] as const;
export type TriggerActionKind = (typeof TRIGGER_ACTIONS)[number];
export const TRIGGER_ACTION_LABELS: Record<TriggerActionKind, string> = {
  look: "Colour / brightness look",
  dim: "Brightness change",
  scene: "Recall a scene",
  directorStyle: "Director style",
  reactiveDepth: "Reactive mapping depth",
  fxIntensity: "Effect intensity",
  release: "Release DJ-triggered lighting",
};

export interface LightingTrigger {
  id: string;
  name: string;
  enabled: boolean;
  event: TriggerEvent;
  /** Deck scope (null = any deck). */
  deck: number | null;
  /** Track scope: library ref (null = any track). */
  trackRef: string | null;
  /** Set scope: set id (null = any). */
  setId: string | null;
  /** Hot cue slot (0-based) for hotcue triggers; stem index for stem triggers; section label for section triggers. */
  cue: number | null;
  stem: number | null;
  section: SectionLabel | null;
  /** Target fixture group (null = all fixtures). */
  groupId: string | null;
  action: TriggerActionKind;
  /** Colour (#rrggbb) or palette id for looks; scene id; Director style id; reactive mapping id. */
  value: string | null;
  /** Brightness (looks / dim) or depth / intensity multiplier 0..1. */
  intensity: number;
  /** Quantisation in beats (0 = immediate). */
  quantiseBeats: number;
  /** Beats; 0 = while the source is active (momentary: loop / roll / fx / stem / held cue). */
  durationBeats: number;
  /** Attack / release (ms). Never shorter than the safety minimum: no flashing from rapid DJ actions. */
  fadeInMs: number;
  fadeOutMs: number;
  cooldownMs: number;
  /** Higher wins where two triggers touch the same fixture parameter. */
  priority: number;
  /** Minimum confidence of a detected event (section triggers). */
  minConfidence: number;
  /** "release": fade back to what was underneath; "hold": keep the look until another trigger / stop. */
  release: "release" | "hold";
}

export interface TriggerHistoryEntry {
  at: number;
  triggerId: string;
  name: string;
  event: TriggerEvent;
  deck: number | null;
  result: "fired" | "cooldown" | "suppressed" | "released" | "rejected";
  detail: string;
}

// ───────────── readiness (§14) ─────────────

export const READINESS = ["ready", "partial", "preparing", "missing", "unsupported", "none", "disabled"] as const;
export type Readiness = (typeof READINESS)[number];
export const READINESS_LABELS: Record<Readiness, string> = {
  ready: "Ready",
  partial: "Partial",
  preparing: "Preparing",
  missing: "Missing resources",
  unsupported: "Unsupported fixture capabilities",
  none: "No prepared lighting",
  disabled: "Disabled",
};
export interface TrackReadiness {
  ref: string | null;
  state: Readiness;
  /** What the track's lighting resolves to. */
  resources: { show: string | null; style: string | null; palette: string | null; sectionLooks: number; mappingPreset: string | null; movement: string | null; energyAdjust: number };
  problems: string[];
  /** What will actually happen for this track under the current mode. */
  plan: string;
}

// ───────────── transition lifecycle (§20) ─────────────

export const LIFECYCLE = ["idle", "armed", "queued", "preparing", "started", "progressing", "held", "resumed", "cancelled", "completed", "failed", "takeover"] as const;
export type LifecycleState = (typeof LIFECYCLE)[number];

export interface IntegrationTransition {
  state: LifecycleState;
  outDeck: number;
  inDeck: number;
  outRef: string | null;
  inRef: string | null;
  /** 0..1 progress of the ACTUAL audio transition (Auto DJ's own clock). */
  progress: number;
  presetId: string;
  /** From the saved Transition Lab transition, when one is used. */
  lighting: TransitionLighting | null;
  startedAt: number | null;
  message: string;
  /** Length of the audio transition (s) when known (latency compensation of the lighting). */
  seconds?: number | null;
}

// ───────────── Blend Steering Group lighting (L5C §31) ─────────────

/** Optional lighting behaviour for transitions between tracks of one Blend Steering Group (absent = none). */
export interface BlendGroupLighting {
  enabled: boolean;
  presetId: string;
  colour: "preset" | "blend" | "exchange" | "hold";
  brightness: "preset" | "steady" | "dip" | "lift";
  effects: "preset" | "keep" | "ease";
  reactive: "preset" | "keep" | "ease";
  movement: "preset" | "handover" | "hold";
  /** Director style the group's transitions hand over to (null = the tracks' own). */
  directorStyle: string | null;
  /** DJ performance triggers during the group's transitions. */
  triggers: "normal" | "suppressed";
}

// ───────────── set lighting (L5C) ─────────────

/** A DJ set's generated lighting: which show each track uses and the transition lighting per pair (stable refs). */
export interface SetLightingRecord {
  setId: string;
  setName: string;
  generatedAt: number;
  settings: SetLightingSettings;
  /** Track library ref → show id. */
  shows: Record<string, string>;
  /** "outRef>inRef" → transition lighting. */
  transitions: Record<string, TransitionLighting>;
  summary: string[];
}

// ───────────── configuration ─────────────

export interface IntegrationConfig {
  version: 1;
  /** Master switch for every DJ → lighting link (Auto DJ lighting, blending, triggers). Off by default. */
  enabled: boolean;
  autoDj: {
    mode: AutoDjLightingMode;
    stopBehaviour: StopBehaviour;
    fallback: FallbackBehaviour;
    /** Hybrid: what may fill in where no prepared show exists. */
    allowReactive: boolean;
    allowIntelligent: boolean;
    /** Integration transitions may hand movement over (calibrated heads only, within their envelopes). */
    allowMovement: boolean;
    /** Lighting transition preset used when the transition carries none. */
    presetId: string;
  };
  decks: {
    focus: DeckFocus;
    pair: [number, number];
    /** groups focus: fixture groups per deck (index = deck). */
    deckGroups: string[][];
  };
  blend: { source: BlendSource; curve: BlendCurve };
  /** Fixture groups the integration may touch (empty = all fixtures). */
  groups: string[];
  triggersEnabled: boolean;
  triggers: LightingTrigger[];
  /** User transition presets (Custom Transition). */
  customPresets: LightingTransitionPreset[];
  /** L5C: generated set lighting per DJ set id (the DJ set documents are never modified). */
  sets: Record<string, SetLightingRecord>;
  /** Combined DJ + lighting performance recordings (L5D; newest first, at most MAX_SESSIONS). */
  sessions: CombinedSession[];
  /** Per-protocol / universe latency compensation (ms), applied only to events known in advance (L5E). */
  latency: { artnet: number; sacn: number; usb: number; universes: Record<string, number> };
}

export const DEFAULT_INTEGRATION: IntegrationConfig = {
  version: 1,
  enabled: false,
  autoDj: { mode: "disabled", stopBehaviour: "hold", fallback: "director", allowReactive: false, allowIntelligent: false, allowMovement: false, presetId: "smooth-colour" },
  decks: { focus: "master", pair: [0, 1], deckGroups: [[], [], [], []] },
  blend: { source: "audible", curve: "equalPower" },
  groups: [],
  triggersEnabled: false,
  triggers: [],
  customPresets: [],
  sets: {},
  sessions: [],
  latency: { artnet: 0, sacn: 0, usb: 0, universes: {} },
};

// ───────────── L5D: combined DJ + lighting performance recording ─────────────

export const MAX_SESSIONS = 8;
export const MAX_SESSION_EVENTS = 1500;
export const MAX_SESSION_SYNC = 1800;
/** Sync points are taken this often (ms) while recording — 1800 points = 2 hours. */
export const SYNC_EVERY_MS = 4000;

/** One DJ event on the shared timeline. */
export interface SessionEvent {
  /** ms since the session started (pauses included — see `pauses`). */
  at: number;
  /** Lighting logical time: beats on the lighting recorder's clock (null if the lighting take isn't running). */
  beat: number | null;
  /** DJ trigger event name, or an Auto DJ lifecycle state ("autodj.<state>"). */
  kind: string;
  deck: number | null;
  ref: string | null;
  detail?: string;
}

/** A time-reference sample: maps session time ↔ monotonic time ↔ lighting beat ↔ deck positions ↔ set position. */
export interface SessionSync {
  at: number;
  /** Monotonic application time (ms, performance.now clock). */
  mono: number;
  beat: number | null;
  master: number | null;
  bpm: number | null;
  /** [ref, seconds into the track, playing] per deck. */
  decks: [string | null, number | null, boolean][];
  /** Auto DJ status at the time (track transitions / takeovers are visible as changes). */
  autoDj: string;
  /** L6: exact captured-file sample position and corresponding AudioContext frame, when audio was recording. */
  audio?: { recordingId: string; fileFrame: number; contextFrame: number | null; sampleRate: number };
}

export interface CombinedSession {
  id: string;
  name: string;
  createdAt: number;
  durationMs: number;
  /**
   * The audio reference. The application has no DJ mix recorder (L5 blocker, documented): sessions carry
   * the DJ event timeline and the lighting take, and the audio reference stays "none" unless one exists.
   */
  audio: { kind: "none" } | { kind: "file"; name: string; path?: string; recordingId?: string; offsetMs: number };
  /** The saved lighting take (a "Recorded performances" show), if the lighting part was kept. */
  lightingShowId: string | null;
  events: SessionEvent[];
  sync: SessionSync[];
  pauses: { at: number; until: number | null }[];
  /** Events dropped after the cap. */
  truncated: boolean;
  /** Timing resolution of the event timestamps (ms): DJ state changes are observed on the lighting tick. */
  resolutionMs: number;
}

/** Safety minimums for DJ-triggered lighting (no flashing from rapid pad / roll actions). */
export const TRIGGER_MIN_FADE_MS = 120;
export const TRIGGER_MIN_COOLDOWN_MS = 250;
export const MAX_ACTIVE_ACCENTS = 12;
export const HISTORY_N = 60;

export type { Interp };
