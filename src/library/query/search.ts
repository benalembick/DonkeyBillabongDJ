/** Text search (accent/case/punctuation-insensitive, multi-term, typo tolerant) and LibraryFilters → Query bridge. */
import type { TrackInfo } from "../../core/engine/types";
import type { LibraryFilters } from "../collectionFilters";
import { emptyQuery, type Condition, type Query } from "./model";

export const normText = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase().replace(/[’'`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const cache = new WeakMap<TrackInfo, { text: string; words: string[] }>();
function indexOf(t: TrackInfo) {
  let e = cache.get(t);
  if (!e) { const text = normText(`${t.title} ${t.artist} ${t.album} ${t.genre ?? ""} ${t.key ?? ""} ${t.camelot ?? ""}`); e = { text, words: [...new Set(text.split(" "))] }; cache.set(t, e); }
  return e;
}

/** Bounded Levenshtein: true when the edit distance is ≤ max. */
export function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); cur.push(v); if (v < best) best = v; }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

export interface TextQuery { tokens: string[] }
export const parseText = (q: string): TextQuery => ({ tokens: normText(q).split(" ").filter(Boolean) });

/**
 * Every term must match. A term matches exactly (substring) first; only a term with no exact hit may match a word
 * within 1 edit (4–7 letters) or 2 (8+), so typos still find tracks but never replace or outrank exact matches.
 */
export function textMatchesTokens(t: TrackInfo, q: TextQuery): boolean {
  if (!q.tokens.length) return true;
  const e = indexOf(t);
  return q.tokens.every((tok) => e.text.includes(tok) || (tok.length >= 4 && e.words.some((w) => withinEdits(tok, w, tok.length >= 8 ? 2 : 1))));
}
export const matchesText = (t: TrackInfo, query: string) => textMatchesTokens(t, parseText(query));
/** True when the term hit exactly (used to list exact matches before typo matches). */
export const exactTextMatch = (t: TrackInfo, q: TextQuery) => q.tokens.every((tok) => indexOf(t).text.includes(tok));

/** The quick-filter set expressed in the shared query model (used by "Save search" and "Create Smart Crate from search"). */
export function filtersToQuery(f: LibraryFilters, text = ""): Query {
  const q = emptyQuery(), add = (c: Condition) => q.conditions.push(c);
  if (text.trim()) q.conditions.push({ operator: "OR", conditions: [{ field: "title", operator: "contains", value: text.trim() }, { field: "artist", operator: "contains", value: text.trim() }, { field: "album", operator: "contains", value: text.trim() }, { field: "genre", operator: "contains", value: text.trim() }] });
  if (f.minBpm) add({ field: "bpm", operator: "gte", value: Number(f.minBpm) });
  if (f.maxBpm) add({ field: "bpm", operator: "lte", value: Number(f.maxBpm) });
  if (f.key) add({ field: "key", operator: "equals", value: f.key });
  if (f.minEnergy) add({ field: "energy", operator: "gte", value: Number(f.minEnergy) });
  if (f.maxEnergy) add({ field: "energy", operator: "lte", value: Number(f.maxEnergy) });
  if (f.genre) add({ field: "genre", operator: "contains", value: f.genre });
  if (f.minRating) add({ field: "rating", operator: "gte", value: Number(f.minRating) });
  if (f.tag) add({ field: "tags", operator: "hasAny", value: [f.tag] });
  if (f.family) add({ field: "familySuitability", operator: "equals", value: f.family });
  if (f.content) add({ field: "contentStatus", operator: "equals", value: f.content });
  if (f.decade) add({ field: "decade", operator: "equals", value: f.decade });
  if (f.mood) add({ field: "mood", operator: "hasAny", value: [f.mood] });
  if (f.audience) add({ field: "audience", operator: "hasAny", value: [f.audience] });
  if (f.occasion) add({ field: "occasion", operator: "hasAny", value: [f.occasion] });
  return q;
}

/** Short human description of one condition (chips, previews). `tagName`/`collectionName` resolve ids. */
export function describeCondition(c: Condition, names: { tag: (id: string) => string; collection: (id: string) => string; field: (id: string) => string }): string {
  const v = c.value, lbl = names.field(c.field);
  const fmt = (x: unknown): string => Array.isArray(x) ? x.map((y) => c.field === "collection" ? names.collection(String(y)) : names.tag(String(y))).join(", ") : String(x);
  const pre = c.negate ? "NOT " : "";
  switch (c.operator) {
    case "between": return `${pre}${lbl} ${(v as number[])[0]}–${(v as number[])[1]}`;
    case "gte": return `${pre}${lbl} ≥ ${String(v)}`; case "lte": return `${pre}${lbl} ≤ ${String(v)}`; case "gt": return `${pre}${lbl} > ${String(v)}`; case "lt": return `${pre}${lbl} < ${String(v)}`;
    case "eq": case "equals": return `${pre}${lbl}: ${String(v)}`; case "neq": case "notEquals": return `${pre}${lbl} ≠ ${String(v)}`;
    case "contains": return `${pre}${lbl} contains “${String(v)}”`; case "notContains": return `${pre}${lbl} lacks “${String(v)}”`;
    case "oneOf": return `${pre}${lbl}: ${(v as string[]).join(" / ")}`; case "noneOf": return `${pre}${lbl} not ${(v as string[]).join(" / ")}`;
    case "hasAny": return `${pre}${lbl}: ${fmt(v)}`; case "hasAll": return `${pre}${lbl}: all of ${fmt(v)}`; case "hasNone": return `${pre}${lbl} without ${fmt(v)}`;
    case "withinDays": return `${pre}${lbl} within ${String(v)}d`; case "olderThanDays": return `${pre}${lbl} older than ${String(v)}d`;
    case "memberOf": return `${pre}in ${names.collection(String(v))}`; case "notMemberOf": return `${pre}not in ${names.collection(String(v))}`;
    case "nearBpm": { const s = v as { bpm: number; tolerance: number; percent?: boolean; halfDouble?: boolean }; return `${pre}BPM ${s.bpm} ±${s.tolerance}${s.percent ? "%" : ""}${s.halfDouble ? " (½×/2×)" : ""}`; }
    case "compatibleWith": return `${pre}key compatible with ${String(v)}`;
    case "isKnown": case "isNotEmpty": return `${pre}${lbl} set`; case "isUnknown": case "isEmpty": return `${pre}${lbl} missing`;
    default: return `${pre}${lbl} ${c.operator} ${String(v ?? "")}`;
  }
}
