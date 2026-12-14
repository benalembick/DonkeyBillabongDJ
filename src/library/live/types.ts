/**
 * Live Performance Browser (Phase 6) — shared types.
 *
 * Three kinds of state are deliberately kept apart:
 *   1. PLAN       — the Event Set (`events/`), never rewritten by a live session unless the DJ explicitly saves timing back.
 *   2. SESSION    — what has happened in this performance so far (timers, played tracks, feedback). Temporary observations, NOT history (Phase 8).
 *   3. PLAYBACK   — deck/mixer/Auto DJ state. Read-only input here: nothing in `live/` loads, starts, stops or changes anything.
 * Recommendations are advisory data. Only an explicit user action elsewhere in the UI may act on one.
 */
import type { TrackInfo } from "../../core/engine/types";
import { ON_AIR_GAIN } from "../../core/engine/audibility";

/** 0-based deck index as used by the engine (0 = A … 3 = D). */
export type DeckIndex = number;
export type ReferenceMode = "auto" | DeckIndex;

/** What the live layer may read from the engine. `outputGain` is the engine's channel fader × crossfader × mute product (linear). */
export interface DeckSnapshot {
  deck: DeckIndex; ref: string | null; playing: boolean;
  /** Linear audible contribution 0..1 (channel fader × crossfader × mute). `null` = unknown (never treated as audible). */
  outputGain: number | null;
  /** Effective tempo of the loaded track after pitch, when known. */
  bpm: number | null; key: string | null; positionSec: number;
}

export type ReferenceBasis = "manual" | "auto-audible" | "auto-playing-silent" | "auto-loaded" | "none";
export interface Reference {
  deck: DeckIndex | null; ref: string | null; bpm: number | null; key: string | null;
  /** DJ-assigned (or analysed) energy of the reference track; never inferred from BPM. */
  energy: number | null; audible: boolean; basis: ReferenceBasis; note: string;
}

export type ScopeKind = "stage" | "event" | "backup" | "collection" | "playlist" | "folder" | "library";
export interface Scope { kind: ScopeKind; /** collection / playlist / folder id */ id?: string }
/** Widening order for “Expand search”. Mandatory restrictions are applied at every step. */
export const SCOPE_EXPANSION: ScopeKind[] = ["stage", "event", "backup", "library"];

export type ActionId = "raise" | "maintain" | "lower" | "floor" | "singalong" | "rescue" | "mixable" | "genre" | "decade" | "surprise" | "nextStage" | "lastSong" | "requests" | "mustPlay" | "notPlayed";

export type MixMode = "bpm" | "key" | "both";
export interface ActionParams {
  /** Energy points added/removed by Raise / Lower. */
  energyStep: number;
  /** ± band for Maintain. */
  energyBand: number;
  bpmTolerancePct: number; mixMode: MixMode; halfDouble: boolean;
  genre: string | null; decade: string | null;
  /** Dedicated emergency crate (a collection id) for Rescue Floor; null = use the current scope. */
  rescueCollectionId: string | null;
  /** User-chosen final-song candidates. */
  finalRefs: string[];
}
export const defaultActionParams = (): ActionParams => ({ energyStep: 1, energyBand: 1, bpmTolerancePct: 6, mixMode: "both", halfDouble: true, genre: null, decade: null, rescueCollectionId: null, finalRefs: [] });

export type PlayedPolicy = "show" | "hide" | "only" | "deprioritise";

// ── ranking ─────────────────────────────────────────────────────────────────────────────────
export const FACTORS = ["energy", "stage", "bpm", "key", "familiarity", "danceability", "singalong", "genre", "decade", "mood", "rating", "event", "request", "mustPlay", "unplayed", "family", "purpose"] as const;
export type FactorId = (typeof FACTORS)[number];
export const FACTOR_LABEL: Record<FactorId, string> = { energy: "Energy fit", stage: "Stage suitability", bpm: "BPM compatibility", key: "Harmonic compatibility", familiarity: "Familiarity", danceability: "Danceability", singalong: "Sing-along", genre: "Genre preference", decade: "Decade preference", mood: "Mood", rating: "Your rating", event: "Event relevance", request: "Request", mustPlay: "Must-play", unplayed: "Not yet played", family: "Family suitability (ranking only)", purpose: "Tagged purpose" };
export type Weights = Record<FactorId, number>;
export interface ProfileDef { id: string; name: string; description: string; weights: Weights }

export interface FactorScore { id: FactorId; /** 0..1, or null when the evidence is missing (never treated as 0) */ score: number | null; weight: number; note: string }
export interface Flags { played: boolean; request: string | null; mustPlay: boolean; backup: boolean; pinned: boolean; locked: boolean }
export interface Recommendation {
  ref: string; track: TrackInfo;
  /** RELATIVE suitability 0–100 among the candidates shown. Not a probability of audience enjoyment. */
  fit: number;
  /** Share (0..1) of the weighted ranking factors that had real data. */
  evidence: number;
  factors: FactorScore[];
  /** Short, evidence-based explanation lines. */
  reasons: string[];
  /** Plain statements of missing evidence (“Energy is unclassified”). */
  limited: string[];
  flags: Flags;
  stageFit: "in" | "outside" | "unknown";
}
export interface ExcludedTrack { ref: string; track: TrackInfo | null; reasons: string[] }
export interface RecommendationSet {
  actionId: ActionId; scope: Scope; scopeLabel: string; profileId: string;
  items: Recommendation[];
  /** Tracks that were in scope but refused by a mandatory restriction (first `maxExcluded` kept). */
  excluded: ExcludedTrack[]; excludedCount: number;
  considered: number;
  notes: string[];
  /** The action could not run until the user supplies something (a reference track, an energy…). */
  needsInput: string | null;
  /** Sequence number: a result older than the newest request is discarded by the caller (stale-result protection). */
  seq: number;
  tookMs: number;
}

// ── session ─────────────────────────────────────────────────────────────────────────────────
export interface StageClock { enteredClock: number | null; accruedMs: number }
export interface Notice { key: string; kind: "stage-due" | "stage-overrun" | "event-ending" | "must-play-stage-ending" | "must-play-time" | "must-play-unplayed" | "must-play-conflict" | "must-play-unavailable"; text: string; severity: "info" | "warn" }
export interface Feedback { id: string; ref: string; stageId: string | null; rating: 1 | 2 | 3 | 4 | 5; at: number }
export const FEEDBACK_LABEL: Record<number, string> = { 1: "Flat", 2: "Average", 3: "Good", 4: "Great", 5: "Amazing" };
export interface PlayObservation {
  ref: string; deck: DeckIndex; startedAt: number; playingMs: number; audibleMs: number;
  /** false once a tick reported an unknown audible contribution — the play then needs the playing-time fallback and is labelled unconfirmed */
  audibilityKnown: boolean; stageId: string | null; eventId: string | null; mode: "manual" | "auto-dj";
  counted: boolean; countedAt: number | null;
}
export interface PlayedState {
  /** Observations in start order (bounded). */
  obs: PlayObservation[];
  /** Counted automatically. */
  counted: string[];
  /** Explicit DJ decisions override the automatic result. */
  manualPlayed: string[]; manualUnplayed: string[];
}
export const emptyPlayed = (): PlayedState => ({ obs: [], counted: [], manualPlayed: [], manualUnplayed: [] });

export interface Session {
  version: 1; id: string; eventId: string | null; startedAt: number; endedAt: number | null;
  paused: boolean; pausedAt: number | null; pausedMs: number;
  stageId: string | null;
  clocks: Record<string, StageClock>;
  /** Minutes added (+) or removed (−) from a stage's planned length during THIS session. The event plan itself is untouched. */
  adjustments: Record<string, number>;
  skipped: string[]; finished: string[];
  /** Notice key → dismissed, or postponed until a session-clock time (ms). */
  notices: Record<string, { dismissed?: boolean; until?: number }>;
  feedback: Feedback[];
  played: PlayedState;
  /** Tracks previously suggested (for Surprise Me variety). */
  shown: string[];
  /** Per-session record of auto-completed requests, for undo. */
  requestLog: { requestId: string; from: string; to: string; at: number }[];
  dismissedRecs: string[]; pinned: string[];
}

// ── preferences ────────────────────────────────────────────────────────────────────────────
export interface MeaningfulPlay { minAudibleSec: number; fractionOfTrack: number; minAudibleGain: number }
/** minAudibleGain matches the engine's own ON-AIR threshold (-40 dB), so a quietly-monitored but live deck still counts; a muted / faded-out / crossfaded-away one does not. */
export const defaultMeaningfulPlay = (): MeaningfulPlay => ({ minAudibleSec: 60, fractionOfTrack: 0.25, minAudibleGain: ON_AIR_GAIN });

export interface ToolbarPrefs { order: ActionId[]; hidden: ActionId[]; favourites: ActionId[]; mode: "icons" | "text"; collapsed: boolean; /** how many appear before the overflow menu */ inlineCount: number }
export interface LivePrefs {
  version: 1; profileId: string; customWeights: Weights; scope: Scope | null; referenceMode: ReferenceMode; playedPolicy: PlayedPolicy;
  params: ActionParams; meaningful: MeaningfulPlay; toolbar: ToolbarPrefs; autoRefresh: boolean;
  /** Keyboard shortcut overrides: action → "Ctrl+Alt+KeyR" style combo, or null for none. */
  shortcuts: Record<string, string | null>;
}
