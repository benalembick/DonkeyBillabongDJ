/** Mode filtering shared by local and AI classification: what is allowed to become a suggestion for this track. */
import type { TrackIntelligence } from "../TrackIntelligenceStore";
import { isUserValue } from "./classify";
import type { ClassifyMode, SuggestionItem } from "./types";

/** Provenance says this value came from a measurement/guess rather than the user, and was low-confidence or unverified. */
export function isWeakValue(rec: TrackIntelligence | undefined, field: string): boolean {
  const p = rec?.provenance?.[field];
  return !!p && !p.verified && p.source !== "user-assigned" && p.source !== "user-verified" && (p.confidence ?? 0) < 0.6;
}

/** Keep only the items the chosen mode permits. Never removes a rejection check — see SuggestionStore.fresh. */
export function applyMode(items: SuggestionItem[], rec: TrackIntelligence | undefined, mode: ClassifyMode): SuggestionItem[] {
  return items.filter((it) => {
    if (it.kind === "advice") return true;
    if (it.kind === "scalar" && it.current !== null && String(it.current) === String(it.suggested)) return false;
    if (it.kind === "tag") {
      if (it.tagId && rec?.tagIds.includes(it.tagId)) return false;
    }
    if (mode === "improve" || mode === "selected") return true;
    if (it.kind === "scalar") {
      if (mode === "fill-missing") return it.current === null;
      return it.current === null || (!isUserValue(rec, it.field, it.current) && isWeakValue(rec, it.field));
    }
    return true;
  });
}

/** For fill-missing / low-confidence modes a tag suggestion is only offered when the track has nothing in that category yet. */
export function dropOccupiedTagCategories(items: SuggestionItem[], rec: TrackIntelligence | undefined, categoryOf: (tagId: string) => string | undefined, mode: ClassifyMode): SuggestionItem[] {
  if (mode === "improve" || mode === "selected" || !rec) return items;
  const occupied = new Set(rec.tagIds.map(categoryOf).filter(Boolean));
  return items.filter((it) => it.kind !== "tag" || !it.tagCategory || !occupied.has(it.tagCategory));
}
