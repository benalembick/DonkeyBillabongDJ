/**
 * Pure track-list rules shared by the library sidebar (counts), the track browser (rows) and the
 * toolbar (filters). Keeping them here means a count in the sidebar can never disagree with the list.
 *
 * Phase 3 (Smart Crates / advanced search) will build its query engine next to this module; the
 * `LibraryFilters` shape is the interim, UI-level filter set and is not a persisted query language.
 */
import type { TrackInfo } from "../core/engine/types";
import type { TrackIntelligence } from "./TrackIntelligenceStore";

export type LocalCollection = "all" | "recent" | "rated" | "needs-review" | "missing-energy" | "missing-genre" | "missing-key" | "unverified-content" | "unreviewed-family" | "recently-reviewed";

const DAY_MS = 86_400_000;

/** Metadata review queues, in the order the sidebar lists them. */
export const REVIEW_QUEUES: { id: LocalCollection; label: string; icon: string; hint: string }[] = [
  { id: "needs-review", label: "Needs Review", icon: "!", hint: "Tracks you flagged for review" },
  { id: "missing-energy", label: "Missing Energy", icon: "?", hint: "No energy rating yet" },
  { id: "missing-genre", label: "Missing Genre", icon: "?", hint: "No genre from tags or your own metadata" },
  { id: "missing-key", label: "Missing Key", icon: "?", hint: "No musical key from tags or audio analysis, so no Camelot code" },
  { id: "unverified-content", label: "Content Unverified", icon: "✓", hint: "Clean/explicit status not confirmed" },
  { id: "unreviewed-family", label: "Family Unreviewed", icon: "⌂", hint: "Family suitability not yet decided" },
  { id: "recently-reviewed", label: "Recently Reviewed", icon: "◷", hint: "Reviewed in the last 30 days" },
];

export const COLLECTION_LABEL: Record<LocalCollection, string> = {
  all: "All Tracks",
  recent: "Recently Added",
  rated: "Top Rated",
  "needs-review": "Needs Review",
  "missing-energy": "Missing Energy",
  "missing-genre": "Missing Genre",
  "missing-key": "Missing Key",
  "unverified-content": "Content Unverified",
  "unreviewed-family": "Family Unreviewed",
  "recently-reviewed": "Recently Reviewed",
};

/** Membership of one built-in collection / review queue. `minRating` only applies to "rated". */
export function inCollection(key: LocalCollection, t: TrackInfo, rec: TrackIntelligence | undefined, now: number, minRating = 1): boolean {
  switch (key) {
    case "all": return true;
    case "recent": return !!t.addedAt && now - t.addedAt < 30 * DAY_MS;
    case "rated": return (t.rating ?? 0) >= minRating;
    case "needs-review": return rec?.reviewStatus === "needs-review";
    case "missing-energy": return rec?.energy == null;
    case "missing-genre": return !(rec?.genre ?? t.genre);
    case "missing-key": return !t.key?.trim() && !t.camelot;
    case "unverified-content": return (rec?.contentStatus ?? "unverified") === "unverified";
    case "unreviewed-family": return (rec?.familySuitability ?? "unreviewed") === "unreviewed";
    case "recently-reviewed": return (rec?.lastReviewed ?? 0) > now - 30 * DAY_MS;
  }
}

export interface LibraryFilters {
  minBpm: string; maxBpm: string; key: string; minEnergy: string; maxEnergy: string; genre: string; minMatch: string;
  /** Minimum star rating ("" = any). */
  minRating: string;
  /** A tag id from Track Intelligence ("" = any). */
  tag: string;
  /** "approved" | "unsuitable" | "unreviewed" ("" = any). */
  family: string;
  /** "clean" | "explicit" | "unverified" ("" = any). */
  content: string;
  /** "1990s" … ("" = any). Phase 3. */
  decade: string;
  /** Tag ids by category ("" = any). Phase 3. */
  mood: string; audience: string; occasion: string;
  /** Beat grid: "trusted" | "manual" | "unreliable" | "none" | "check" (the audit has a note) | "attention" (unreliable or check) ("" = any). */
  grid: string;
}

/** Sort order for the Grid column: tracks that need attention first. */
export function gridRank(t: Pick<TrackInfo, "gridStatus" | "gridWarning">): number {
  if (t.gridWarning) return 0;
  switch (t.gridStatus) { case "unreliable": return 1; case undefined: case "none": return 2; case "manual": return 3; default: return 4; }
}

/** Whether a track matches a Grid filter value (see `LibraryFilters.grid`). */
export function gridMatches(t: Pick<TrackInfo, "gridStatus" | "gridWarning">, value: string): boolean {
  switch (value) {
    case "": return true;
    case "trusted": return t.gridStatus === "analysed";
    case "manual": return t.gridStatus === "manual";
    case "unreliable": return t.gridStatus === "unreliable";
    case "none": return !t.gridStatus || t.gridStatus === "none";
    case "check": return !!t.gridWarning;
    case "attention": return !!t.gridWarning || t.gridStatus === "unreliable";
    default: return true;
  }
}

export const EMPTY_FILTERS: LibraryFilters = { minBpm: "", maxBpm: "", key: "", minEnergy: "", maxEnergy: "", genre: "", minMatch: "", minRating: "", tag: "", family: "", content: "", decade: "", mood: "", audience: "", occasion: "", grid: "" };

export function activeFilterCount(f: LibraryFilters): number {
  return (Object.keys(EMPTY_FILTERS) as (keyof LibraryFilters)[]).filter((k) => f[k] !== "").length;
}

/** Quick filter chips: each is a set of filter fields; a chip is "on" when all of its fields are currently set exactly so. */
export const QUICK_CHIPS: { id: string; label: string; title: string; set: Partial<LibraryFilters> }[] = [
  { id: "warm", label: "Warm Up", title: "Energy 4–6", set: { minEnergy: "4", maxEnergy: "6" } },
  { id: "peak", label: "Peak Hour", title: "Energy 7–10", set: { minEnergy: "7", maxEnergy: "10" } },
  { id: "family", label: "Family OK", title: "Family suitability approved", set: { family: "approved" } },
  { id: "clean", label: "Clean", title: "Content marked clean", set: { content: "clean" } },
  { id: "top", label: "4★+", title: "Rated four stars or more", set: { minRating: "4" } },
  { id: "gridcheck", label: "Grid ⚠", title: "Beat grid needs a look: not trusted, or the grid check has a note", set: { grid: "attention" } },
];

export function chipActive(f: LibraryFilters, chip: (typeof QUICK_CHIPS)[number]): boolean {
  return (Object.entries(chip.set) as [keyof LibraryFilters, string][]).every(([k, v]) => f[k] === v);
}

export function toggleChip(f: LibraryFilters, chip: (typeof QUICK_CHIPS)[number]): LibraryFilters {
  if (chipActive(f, chip)) {
    const next = { ...f };
    for (const k of Object.keys(chip.set) as (keyof LibraryFilters)[]) next[k] = "";
    return next;
  }
  return { ...f, ...chip.set };
}

/** Every filter except Min match % (which needs the reference track and is applied by the browser). */
export function passesFilters(t: TrackInfo, rec: TrackIntelligence | undefined, f: LibraryFilters): boolean {
  if (f.minBpm && !((t.bpm ?? -Infinity) >= Number(f.minBpm))) return false;
  if (f.maxBpm && !((t.bpm ?? Infinity) <= Number(f.maxBpm))) return false;
  if (f.key && ![t.key, t.camelot].some((x) => x?.toLowerCase().includes(f.key.toLowerCase()))) return false;
  const energy = rec?.energy ?? t.energy;
  if (f.minEnergy && !((energy ?? -Infinity) >= Number(f.minEnergy))) return false;
  if (f.maxEnergy && !((energy ?? Infinity) <= Number(f.maxEnergy))) return false;
  if (f.genre && !(rec?.genre ?? t.genre)?.toLowerCase().includes(f.genre.toLowerCase())) return false;
  if (f.grid && !gridMatches(t, f.grid)) return false;
  if (f.minRating && !((t.rating ?? 0) >= Number(f.minRating))) return false;
  if (f.tag && !rec?.tagIds.includes(f.tag)) return false;
  if (f.family && (rec?.familySuitability ?? "unreviewed") !== f.family) return false;
  if (f.content && (rec?.contentStatus ?? "unverified") !== f.content) return false;
  if (f.decade) { const y = rec?.year ?? t.year; if (!y || `${Math.floor(y / 10) * 10}s` !== f.decade) return false; }
  for (const id of [f.mood, f.audience, f.occasion]) if (id && !rec?.tagIds.includes(id)) return false;
  return true;
}

export function textMatches(t: TrackInfo, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || `${t.title} ${t.artist} ${t.album} ${t.genre ?? ""} ${t.key ?? ""}`.toLowerCase().includes(q);
}
