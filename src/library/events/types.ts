/**
 * Event Sets (Phase 5). An Event Set is a *plan*: profile + restrictions + ordered stages + candidate-pool references.
 * It never owns tracks, crates or playlists (it references stable ids), never plays anything and never touches Auto DJ.
 * Stored as JSON documents (`setstudio_docs`, kind "event"); see docs/architecture/INTELLIGENT_MUSIC_LIBRARY_ARCHITECTURE.md.
 */
import type { Query } from "../query/model";

export const EVENT_SCHEMA = 3;
export type EventStatus = "draft" | "preparing" | "prepared" | "active" | "completed" | "archived";
export const EVENT_STATUSES: { id: EventStatus; label: string }[] = [
  { id: "draft", label: "Draft" }, { id: "preparing", label: "In Preparation" }, { id: "prepared", label: "Prepared" },
  { id: "active", label: "Active" }, { id: "completed", label: "Completed" }, { id: "archived", label: "Archived" },
];
export const EVENT_TYPES = ["Kids Disco", "School Disco", "Scouts Disco", "Teenage Party", "Birthday Party", "Wedding Reception", "Christmas Party", "New Year's Eve", "Family Party", "Corporate Event", "Dinner / Background", "Club Night", "Festival Set", "Outdoor Party", "Mixed-Age Party", "Other"] as const;

export type StageKind = "music" | "announcement" | "game" | "break";
export const STAGE_KINDS: { id: StageKind; label: string }[] = [{ id: "music", label: "Music" }, { id: "announcement", label: "Announcement" }, { id: "game", label: "Party game" }, { id: "break", label: "Break" }];

export type PoolRole = "candidate" | "backup" | "special";
export type PoolSource =
  | { kind: "collection"; id: string }       // manual crate or Smart Crate (Smart Crate overrides are honoured by the collection itself)
  | { kind: "playlist"; id: string }
  | { kind: "query"; query: Query }          // validated Phase 3 query (e.g. a saved search or an assistant proposal)
  | { kind: "tracks"; refs: string[] };      // individually chosen tracks
export interface Pool {
  id: string; label: string; role: PoolRole; source: PoolSource;
  /** dynamic = re-resolved against current data; snapshot = stable list until explicitly refreshed. */
  mode: "dynamic" | "snapshot";
  snapshot?: { refs: string[]; at: number };
}

export interface Preferences {
  /** Preferences rank and warn; they never decide eligibility. */
  genres: string[]; decades: string[]; minFamiliarity: number | null; minDanceability: number | null; minSingalong: number | null;
  query: Query | null;
}
export const emptyPrefs = (): Preferences => ({ genres: [], decades: [], minFamiliarity: null, minDanceability: null, minSingalong: null, query: null });

export type StageEnergyMode = "inherited" | "override";
export type StageTimingMode = "flexible" | "fixed";
export interface EventEnergyPoint { id: string; /** Fraction of event duration, 0..1. */ x: number; /** Canonical DJ energy, 1..10. */ energy: number }
export interface EventEnergyPlan { points: EventEnergyPoint[]; updatedAt: number }
export interface StageRestrictions {
  /** Stage rules can tighten event rules, never weaken them. */
  excludedArtists: string[];
  excludedGenres: string[];
  requireBpm: boolean;
  requireKey: boolean;
}
export const emptyStageRestrictions = (): StageRestrictions => ({ excludedArtists: [], excludedGenres: [], requireBpm: false, requireKey: false });
export interface RepeatException { ref: string; reason: string; stageIds: string[]; createdAt: number }
export interface TrackReservation { ref: string; stageId: string; reason: string; locked: boolean; createdAt: number }
export interface PreparationImpact { revision: number; at: number; stageIds: string[]; reasons: string[] }

export interface Stage {
  id: string; name: string; description: string; kind: StageKind; color: string; icon: string; optional: boolean;
  minutes: number; minMinutes: number | null; maxMinutes: number | null;
  energy: { min: number; target: number; max: number };
  /** Inherited values follow the event curve; overrides retain this stage's explicit values. */
  energyMode: StageEnergyMode;
  /** null = starts after the preceding stage; a value can intentionally create a gap or overlap. */
  startOffsetMin: number | null;
  timingMode: StageTimingMode;
  mood: string; audience: string; characteristics: string;
  prefs: Preferences;
  /** When set, this stage additionally requires family-approved tracks (it can only tighten the event rule). */
  familyOnly: boolean;
  restrictions: StageRestrictions;
  pools: Pool[];
  selected: string[]; locked: string[]; excluded: string[];
  /** Optional ordered list, kept as a normal playlist the user owns. */
  playlistId: string | null;
  /** An existing AI Set Studio project associated with this stage (reference only). */
  setProjectId: string | null;
  notes: string; instructions: string;
  /** Target candidate count suggested by a template (advice only). */
  suggestedCount: number | null;
  /** Protect allocation or complete order from event-wide optimisation. */
  planningLocked: boolean; sequenceLocked: boolean;
}

export interface Restrictions {
  familyApprovedOnly: boolean;
  cleanOnly: boolean;          // content must be verified Clean (Unverified fails)
  excludeExplicit: boolean;
  excludeUnavailable: boolean;
  excludedArtists: string[]; excludedGenres: string[];
  /** A user-defined rule every track must additionally satisfy. */
  custom: Query | null;
}
export const defaultRestrictions = (): Restrictions => ({ familyApprovedOnly: false, cleanOnly: false, excludeExplicit: true, excludeUnavailable: true, excludedArtists: [], excludedGenres: [], custom: null });

export interface MustPlay { id: string; ref: string; priority: 1 | 2 | 3; stageId: string | null; time: string; reason: string; notes: string; prepared: boolean }
export interface DoNotPlay { id: string; kind: "track" | "artist" | "genre"; value: string; reason: string; notes: string }

export type RequestStatus = "pending" | "matched" | "accepted" | "prepared" | "declined" | "unavailable" | "completed";
export const REQUEST_STATUSES: { id: RequestStatus; label: string }[] = [
  { id: "pending", label: "Pending" }, { id: "matched", label: "Matched" }, { id: "accepted", label: "Accepted" }, { id: "prepared", label: "Prepared" },
  { id: "declined", label: "Declined" }, { id: "unavailable", label: "Unavailable" }, { id: "completed", label: "Completed manually" },
];
export interface EventRequest { id: string; song: string; artist: string; requester: string; notes: string; receivedAt: number; priority: 1 | 2 | 3; ref: string | null; stageId: string | null; status: RequestStatus }

export interface EventProfile {
  type: string; description: string; date: string; startTime: string; endTime: string; venue: string; organiser: string; notes: string;
  audienceType: string; audienceSize: number | null; minAge: number | null; maxAge: number | null; ageGroups: string; mixedAge: boolean;
  musicalPreferences: string; preferredGenres: string[]; preferredDecades: string[]; familiarity: string; audienceNotes: string;
  preferredStyles: string; avoidGenres: string[]; preferredVersions: string; specialSongs: string; closingSong: string; djInstructions: string;
}
export const emptyProfile = (): EventProfile => ({ type: "Other", description: "", date: "", startTime: "", endTime: "", venue: "", organiser: "", notes: "", audienceType: "", audienceSize: null, minAge: null, maxAge: null, ageGroups: "", mixedAge: false, musicalPreferences: "", preferredGenres: [], preferredDecades: [], familiarity: "", audienceNotes: "", preferredStyles: "", avoidGenres: [], preferredVersions: "", specialSongs: "", closingSong: "", djInstructions: "" });

export interface EventDoc {
  id: string; schemaVersion: number; name: string; status: EventStatus; favorite: boolean; createdAt: number; updatedAt: number; lastOpened: number;
  templateId: string | null; profile: EventProfile; restrictions: Restrictions;
  /** Target performance length (minutes). The journey's total is compared against it; neither silently overrides the other. */
  targetMinutes: number;
  /** Increments only when planning inputs change; descriptive edits do not invalidate preparation. */
  planningRevision: number;
  energyPlan: EventEnergyPlan;
  repeatExceptions: RepeatException[];
  trackReservations: TrackReservation[];
  preparationImpact: PreparationImpact | null;
  /** Desired candidate music as a multiple of the planned duration (a preparation preference, not a readiness guarantee). */
  coverageMultiplier: number;
  /** Event-wide pools (candidates for every stage whose energy range they fit, plus backup and special pools). */
  pools: Pool[];
  stages: Stage[]; mustPlay: MustPlay[]; doNotPlay: DoNotPlay[]; requests: EventRequest[];
  /** Tracks sent to the Preparation Queue from this event (origin information only). */
  staged: { ref: string; stageId: string; at: number }[];
  prepNotes: string;
}

export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
