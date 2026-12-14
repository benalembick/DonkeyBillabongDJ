/**
 * Persisted Music Library layout preferences (shared by the embedded DJ Deck library and the dedicated
 * Music Library module — they are the same component instance, so they share these by construction).
 *
 * Presentation only: nothing here changes tracks, crates or playlists. The view mode and panel heights
 * live in `layout.ts` (`libraryViewMode`, `libraryHeight`); this module owns the library's own chrome.
 */
import { useSyncExternalStore } from "react";
import type { LocalCollection } from "../../library/collectionFilters";
import { validateQuery } from "../../library/query/validate";
import type { Query } from "../../library/query/model";

export type LibrarySection = "collection" | "crates" | "playlists" | "history" | "review" | "assistant" | "events";
export type RecentKind = "crate" | "playlist";
export interface RecentCollection { kind: RecentKind; id: string }

/** A recent search: free text and/or an advanced rule. Reopening it restores both. */
export interface SearchHistoryEntry { text: string; query: Query | null; at: number }
export const MAX_SEARCH_HISTORY = 12;
/** Quick filters offered in the filter bar. The user chooses which are visible. */
export const QUICK_FILTER_IDS = ["bpm", "key", "energy", "genre", "decade", "mood", "audience", "occasion", "rating", "content", "family", "tag", "grid"] as const;
export const DEFAULT_QUICK_FILTERS: string[] = ["bpm", "key", "energy", "genre", "rating", "family", "tag"];

export interface LibraryUiPrefs {
  searchHistory: SearchHistoryEntry[];
  quickFilters: string[];
  section: LibrarySection;
  /** Last built-in collection / review queue opened. */
  collection: LocalCollection;
  crateId: string | null;
  playlistId: string | null;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  queueWidth: number;
  queueCollapsed: boolean;
  /** Most-recent first, capped. */
  recents: RecentCollection[];
}

export const SIDEBAR_LIMITS = { min: 150, max: 420, default: 210 } as const;
export const QUEUE_LIMITS = { min: 200, max: 480, default: 270 } as const;
const MAX_RECENTS = 8;
const KEY = "dbdj.library.ui.v2";
const SECTIONS: LibrarySection[] = ["collection", "crates", "playlists", "history", "review", "assistant", "events"];
const COLLECTIONS: LocalCollection[] = ["all", "recent", "rated", "needs-review", "missing-energy", "missing-genre", "missing-key", "unverified-content", "unreviewed-family", "recently-reviewed"];

export const clampWidth = (value: unknown, limits: { min: number; max: number; default: number }): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(limits.max, Math.max(limits.min, value))) : limits.default;

export const DEFAULT_PREFS: LibraryUiPrefs = {
  section: "collection", collection: "all", crateId: null, playlistId: null,
  searchHistory: [], quickFilters: DEFAULT_QUICK_FILTERS, sidebarWidth: SIDEBAR_LIMITS.default, sidebarCollapsed: false, queueWidth: QUEUE_LIMITS.default, queueCollapsed: true, recents: [],
};

/** Validate anything read from storage; unknown or damaged fields fall back to defaults. */
export function normalizePrefs(raw: unknown): LibraryUiPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const recents = Array.isArray(r.recents)
    ? r.recents.filter((x): x is RecentCollection => !!x && typeof x === "object" && ((x as RecentCollection).kind === "crate" || (x as RecentCollection).kind === "playlist") && typeof (x as RecentCollection).id === "string").slice(0, MAX_RECENTS)
    : [];
  const history = Array.isArray(r.searchHistory)
    ? r.searchHistory.filter((h): h is SearchHistoryEntry => !!h && typeof h === "object" && typeof (h as SearchHistoryEntry).text === "string" && typeof (h as SearchHistoryEntry).at === "number" && ((h as SearchHistoryEntry).query == null || validateQuery((h as SearchHistoryEntry).query).length === 0)).slice(0, MAX_SEARCH_HISTORY)
    : [];
  const quick = Array.isArray(r.quickFilters) ? r.quickFilters.filter((x): x is string => (QUICK_FILTER_IDS as readonly string[]).includes(x as string)) : DEFAULT_QUICK_FILTERS;
  return {
    searchHistory: history, quickFilters: quick,
    section: SECTIONS.includes(r.section as LibrarySection) ? (r.section as LibrarySection) : DEFAULT_PREFS.section,
    collection: COLLECTIONS.includes(r.collection as LocalCollection) ? (r.collection as LocalCollection) : DEFAULT_PREFS.collection,
    crateId: typeof r.crateId === "string" ? r.crateId : null,
    playlistId: typeof r.playlistId === "string" ? r.playlistId : null,
    sidebarWidth: clampWidth(r.sidebarWidth, SIDEBAR_LIMITS),
    sidebarCollapsed: r.sidebarCollapsed === true,
    queueWidth: clampWidth(r.queueWidth, QUEUE_LIMITS),
    queueCollapsed: typeof r.queueCollapsed === "boolean" ? r.queueCollapsed : DEFAULT_PREFS.queueCollapsed,
    recents,
  };
}

/** Add a search to the history (newest first, de-duplicated, capped). Empty searches are never stored. */
export function pushSearch(list: SearchHistoryEntry[], entry: SearchHistoryEntry): SearchHistoryEntry[] {
  if (!entry.text.trim() && !entry.query?.conditions.length) return list;
  const key = JSON.stringify([entry.text.trim().toLowerCase(), entry.query]);
  return [entry, ...list.filter((h) => JSON.stringify([h.text.trim().toLowerCase(), h.query]) !== key)].slice(0, MAX_SEARCH_HISTORY);
}
export function clearSearchHistory(): void { setLibraryPrefs({ searchHistory: [] }); }
export function recordSearch(entry: SearchHistoryEntry): void { setLibraryPrefs({ searchHistory: pushSearch(getLibraryPrefs().searchHistory, entry) }); }

/** Move (or add) an entry to the front of the recents list. */
export function pushRecent(list: RecentCollection[], entry: RecentCollection): RecentCollection[] {
  return [entry, ...list.filter((r) => !(r.kind === entry.kind && r.id === entry.id))].slice(0, MAX_RECENTS);
}

function load(): LibraryUiPrefs {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored) return normalizePrefs(JSON.parse(stored));
    // First run of this layout: carry over the choices from the earlier Phase 2 scaffold and Phase 1.
    return normalizePrefs({
      crateId: localStorage.getItem("dbdj.ui.lastCrate"),
      sidebarCollapsed: localStorage.getItem("dbdj.ui.libraryNavCollapsed") === "1",
    });
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let prefs: LibraryUiPrefs | null = null;
const listeners = new Set<() => void>();

export function getLibraryPrefs(): LibraryUiPrefs {
  return (prefs ??= load());
}

export function setLibraryPrefs(patch: Partial<LibraryUiPrefs>): void {
  prefs = normalizePrefs({ ...getLibraryPrefs(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage unavailable: preferences just won't persist */ }
  for (const l of listeners) l();
}

export function recordRecent(entry: RecentCollection): void {
  setLibraryPrefs({ recents: pushRecent(getLibraryPrefs().recents, entry) });
}

/** Test hook: forget the in-memory copy so the next read goes back to storage. */
export function resetLibraryPrefsCache(): void {
  prefs = null;
  for (const l of listeners) l();
}

export function useLibraryPrefs(): LibraryUiPrefs {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getLibraryPrefs, getLibraryPrefs);
}
