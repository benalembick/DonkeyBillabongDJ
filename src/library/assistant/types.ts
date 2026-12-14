/**
 * AI Library Assistant (Phase 4) shared types.
 *
 * Suggestions are NON-authoritative: they live in their own document kind and only become metadata when the user
 * accepts them, through TrackIntelligenceStore (so provenance, Smart Crate refresh and persistence are reused).
 */
import type { TagCategory } from "../TrackIntelligenceStore";

export type ScalarField = "genre" | "year" | "energy" | "danceability" | "familiarity" | "singalong" | "trackVersion" | "contentStatus";
/** `tag:<category>` for tag suggestions; `familyAdvice` is advisory only and can never approve a track. */
export type AssistantField = ScalarField | `tag:${TagCategory}` | "familyAdvice";
export const SCALAR_FIELDS: ScalarField[] = ["genre", "year", "energy", "danceability", "familiarity", "singalong", "trackVersion", "contentStatus"];
export const TAG_FIELD_CATEGORIES: TagCategory[] = ["subgenre", "mood", "set", "audience", "occasion", "characteristic"];
export const ALL_FIELDS: AssistantField[] = [...SCALAR_FIELDS, ...TAG_FIELD_CATEGORIES.map((c) => `tag:${c}` as AssistantField), "familyAdvice"];
export const FIELD_LABEL: Record<string, string> = {
  genre: "Genre", year: "Release year", energy: "DJ energy", danceability: "Danceability", familiarity: "Familiarity", singalong: "Sing-along",
  trackVersion: "Track version", contentStatus: "Content status", "tag:subgenre": "Subgenre", "tag:mood": "Mood", "tag:set": "Set suitability",
  "tag:audience": "Audience", "tag:occasion": "Occasion", "tag:characteristic": "Musical characteristic", "tag:custom": "Custom tag", familyAdvice: "Family review advice",
};

/** Evidence strength — deliberately not a probability. A model's self-reported confidence is never shown as one. */
export type Strength = "strong" | "moderate" | "limited" | "conflicting" | "insufficient";
export const STRENGTH_RANK: Record<Strength, number> = { strong: 4, moderate: 3, limited: 2, conflicting: 1, insufficient: 0 };
export const STRENGTH_LABEL: Record<Strength, string> = { strong: "Strong evidence", moderate: "Moderate evidence", limited: "Limited evidence", conflicting: "Conflicting evidence", insufficient: "Insufficient evidence" };
/** Stored provenance confidence (0..1) for an accepted suggestion — a coarse mapping of the category, not a calibrated probability. */
export const STRENGTH_CONFIDENCE: Record<Strength, number> = { strong: 0.85, moderate: 0.65, limited: 0.4, conflicting: 0.25, insufficient: 0.1 };

export type EvidenceSource = "embedded" | "analysis" | "heuristic" | "ai" | "enrichment" | "preference";
export type SuggestionStatus = "pending" | "accepted" | "edited" | "rejected" | "skipped";

export interface SuggestionItem {
  /** Unique within its track document. */
  id: string;
  field: AssistantField;
  kind: "scalar" | "tag" | "advice";
  tagCategory?: TagCategory;
  /** Existing tag to attach (stable id) — or a new tag name that needs approval before it is created. */
  tagId?: string | null;
  newTagName?: string | null;
  current: string | number | null;
  suggested: string | number | null;
  strength: Strength;
  source: EvidenceSource;
  /** A rule-based transformation of verified inputs (e.g. embedded year) rather than a model or a heuristic judgement. */
  deterministic: boolean;
  explanation: string;
  evidence: string[];
  /** Algorithm or model id that produced this. */
  model: string;
  createdAt: number;
  jobId?: string;
  /** Identity of this exact suggestion: ref + field + value. Rejections are remembered by it. */
  fingerprint: string;
  /** Hash of the evidence the suggestion was derived from. A rejected suggestion returns only when this changes. */
  evidenceFp: string;
  status: SuggestionStatus;
  /** The track already has a different value for this field. */
  conflict: boolean;
  /** The existing value was set or verified by the user — accepting replaces it only with an explicit confirmation. */
  protectedValue: boolean;
  decidedAt?: number;
  /** Final value actually written (after edits). */
  appliedValue?: string | number | null;
  /** What the track had before acceptance — enough to undo. */
  undo?: UndoSnapshot;
}

export interface UndoSnapshot { value?: string | number | null; provenance?: { source: string; timestamp: number; confidence: number | null; verified: boolean } | null; addedTagIds?: string[]; createdTagId?: string | null }

export interface SuggestionDoc { id: string; ref: string; updatedAt: number; items: SuggestionItem[]; /** Evidence fingerprints already analysed (newest last, capped) so unchanged tracks are not processed twice. */ seen?: string[] }

export type ClassifyMode = "fill-missing" | "improve" | "low-confidence" | "selected";
export type Depth = "quick" | "enhanced" | "custom";
export type Approval = "review-all" | "auto-deterministic";

export interface JobConfig {
  mode: ClassifyMode;
  depth: Depth;
  fields: AssistantField[];
  /** Evidence sources enabled for this job. "ai" needs consent; "enrichment" is reserved (see docs) and is never sent anywhere. */
  sources: { embedded: boolean; analysis: boolean; ai: boolean; /** MusicBrainz text lookup — sends artist + title to musicbrainz.org. Off unless the user ticks it for the job. */ enrichment?: boolean };
  approval: Approval;
  /** Label for the scope, for display only. */
  scopeLabel: string;
  provider: string;
  model: string;
}
export const defaultJobConfig = (): JobConfig => ({ mode: "fill-missing", depth: "quick", fields: [...ALL_FIELDS], sources: { embedded: true, analysis: true, ai: false }, approval: "review-all", scopeLabel: "", provider: "local", model: "rules-1" });

export type JobStatus = "queued" | "running" | "paused" | "completed" | "cancelled" | "failed" | "interrupted";
export interface JobError { ref: string; message: string }
export interface JobDoc {
  id: string; updatedAt: number; createdAt: number; status: JobStatus; config: JobConfig;
  /** Refs not yet processed (capped copy; the full list is not persisted for huge jobs, see `truncated`). */
  remaining: string[];
  truncated: boolean;
  total: number; processed: number; suggestions: number; skippedCached: number; skippedUser: number; failed: number;
  errors: JobError[];
  providerCalls: number; providerTracksSent: number;
  /** MusicBrainz lookups made (each sends only an artist and a title). */
  lookups?: number;
  /** Why MusicBrainz lookups did or did not produce a suggestion (counts per track looked up). */
  mb?: { noResults: number; noConfidentMatch: number; matchedNoTags: number; tagsUnmapped: number; suggested: number; examples: string[] };
  startedAt: number | null; finishedAt: number | null; current: string;
}

export interface PreferenceDoc {
  id: string; updatedAt: number;
  enabled: boolean;
  /** Suggested tag name (normalised) → the existing tag id the user maps it to. */
  tagMap: Record<string, string>;
  /** Suggested genre (normalised) → the genre the user prefers. */
  genreMap: Record<string, string>;
  accepted: number; rejected: number; edited: number;
  rejectedByField: Record<string, number>;
}
export const emptyPrefs = (): PreferenceDoc => ({ id: "aipref_main", updatedAt: 0, enabled: true, tagMap: {}, genreMap: {}, accepted: 0, rejected: 0, edited: 0, rejectedByField: {} });

/** cyrb53 — small, fast, non-cryptographic; used for fingerprints and stable document ids only. */
export function hash53(s: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const docIdFor = (ref: string) => `sug_${hash53(ref)}`;
