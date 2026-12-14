/**
 * Library Health: how complete the classification is, computed with the Phase 3 query engine so a dashboard number and the
 * list it opens can never disagree.
 *
 * "Complete core classification" means: a genre, a release year (so a decade) and a DJ energy (your rating or the audio
 * estimate). Mood, audience, occasion, set suitability, familiarity, sing-along, content and family review are optional and are
 * reported as separate gaps, never required for completeness.
 */
import type { TrackInfo } from "../../core/engine/types";
import { filterTracks, type QueryContext } from "../query/evaluate";
import { emptyQuery, type Condition, type Query } from "../query/model";
import { isWeakValue } from "./pipeline";
import type { SuggestionStore } from "./SuggestionStore";
import type { AssistantField } from "./types";
import type { IntelligenceState } from "../TrackIntelligenceStore";

export type HealthKind = "core" | "gap" | "review" | "content";
export interface HealthItem { id: string; label: string; hint: string; kind: HealthKind; count: number; query?: Query; refs?: string[]; fields?: AssistantField[] }
export interface NextAction { id: string; title: string; detail: string; count: number; item: string; fields?: AssistantField[] }
export interface HealthReport { total: number; complete: number; items: HealthItem[]; actions: NextAction[]; computedAt: number }

const q = (...c: Condition[]): Query => ({ ...emptyQuery(), conditions: c });
const cond = (field: string, operator: Condition["operator"], value?: unknown): Condition => ({ field, operator, value });

export const CORE_QUERY: Query = q(cond("genre", "isNotEmpty"), cond("year", "isKnown"), cond("energy", "isKnown"));

const GAPS: { id: string; label: string; hint: string; cond: Condition; fields: AssistantField[] }[] = [
  { id: "no-genre", label: "Missing genre", hint: "No genre from your own metadata or the file's tags", cond: cond("genre", "isEmpty"), fields: ["genre"] },
  { id: "no-year", label: "Missing release year / decade", hint: "No release year, so no decade", cond: cond("year", "isUnknown"), fields: ["year"] },
  { id: "no-energy", label: "Missing energy rating", hint: "Neither your rating nor an audio estimate", cond: cond("energy", "isUnknown"), fields: ["energy"] },
  { id: "no-mood", label: "Missing mood tags", hint: "No mood tag", cond: cond("mood", "isEmpty"), fields: ["tag:mood"] },
  { id: "no-audience", label: "Missing audience tags", hint: "No audience tag", cond: cond("audience", "isEmpty"), fields: ["tag:audience"] },
  { id: "no-occasion", label: "Missing occasion tags", hint: "No occasion tag", cond: cond("occasion", "isEmpty"), fields: ["tag:occasion"] },
  { id: "no-set", label: "Missing set suitability", hint: "No set-suitability tag", cond: cond("setSuitability", "isEmpty"), fields: ["tag:set"] },
  { id: "no-familiarity", label: "Missing familiarity rating", hint: "Familiarity not rated", cond: cond("familiarity", "isUnknown"), fields: ["familiarity"] },
  { id: "no-singalong", label: "Missing sing-along rating", hint: "Sing-along potential not rated", cond: cond("singalong", "isUnknown"), fields: ["singalong"] },
];
const CONTENT: { id: string; label: string; hint: string; cond: Condition }[] = [
  { id: "unverified-content", label: "Content unverified", hint: "Clean/explicit status not confirmed", cond: cond("contentStatus", "equals", "unverified") },
  { id: "unreviewed-family", label: "Family suitability unreviewed", hint: "You have not yet decided this for family events", cond: cond("familySuitability", "equals", "unreviewed") },
  { id: "needs-analysis", label: "Requires audio analysis", hint: "No BPM/key analysis yet", cond: cond("analysisStatus", "equals", "unanalysed") },
];

export function computeHealth(tracks: readonly TrackInfo[], ctx: QueryContext, intel: IntelligenceState, store: SuggestionStore | null, now = Date.now()): HealthReport {
  const count = (query: Query) => filterTracks(query, tracks, ctx).length;
  const items: HealthItem[] = [];
  const complete = count(CORE_QUERY);
  items.push({ id: "complete", label: "Complete core classification", hint: "Genre, release year and DJ energy are all known", kind: "core", count: complete, query: CORE_QUERY });
  for (const g of GAPS) { const query = q(g.cond); items.push({ id: g.id, label: g.label, hint: g.hint, kind: "gap", count: count(query), query, fields: g.fields }); }
  // Suggestion-driven items (not expressible as a query: the suggestions are not track metadata)
  const pending = store?.pendingRefs() ?? new Set<string>(), conflict = new Set<string>(), lowConf = new Set<string>();
  for (const { doc, item } of store?.items("pending") ?? []) {
    if (item.kind !== "advice" && (item.conflict || item.strength === "conflicting")) conflict.add(doc.ref);
    if (item.strength === "limited" || item.strength === "insufficient" || item.strength === "conflicting") lowConf.add(doc.ref);
  }
  for (const r of Object.values(intel.records)) if (Object.keys(r.provenance).some((k) => isWeakValue(r, k))) lowConf.add(r.ref);
  const live = new Set(tracks.map((t) => t.ref));
  const keep = (s: Set<string>) => [...s].filter((r) => live.has(r));
  items.push({ id: "awaiting", label: "Awaiting suggestion review", hint: "Suggestions waiting for your decision", kind: "review", count: keep(pending).length, refs: keep(pending) });
  items.push({ id: "conflicts", label: "Conflicting metadata", hint: "A suggestion disagrees with what the track already has", kind: "review", count: keep(conflict).length, refs: keep(conflict) });
  items.push({ id: "low-confidence", label: "Low-confidence classifications", hint: "Limited/conflicting evidence, or earlier values from analysis or AI that you have not verified", kind: "review", count: keep(lowConf).length, refs: keep(lowConf) });
  for (const c of CONTENT) { const query = q(c.cond); items.push({ id: c.id, label: c.label, hint: c.hint, kind: "content", count: count(query), query, fields: c.id === "unverified-content" ? ["contentStatus"] : undefined }); }

  const byId = new Map(items.map((i) => [i.id, i]));
  const actions: NextAction[] = [];
  const total = tracks.length, gap = (id: string) => byId.get(id)!.count;
  if (gap("needs-analysis") > 0) actions.push({ id: "analyse-audio", title: "Run audio analysis first", detail: `${gap("needs-analysis").toLocaleString()} tracks have no BPM/key/energy estimate, so local classification has little to work with. Use Analyse Library in AI Set Studio.`, count: gap("needs-analysis"), item: "needs-analysis" });
  for (const id of ["no-genre", "no-year", "no-energy"]) if (gap(id) > 0) actions.push({ id: `fill-${id}`, title: `${byId.get(id)!.label} on ${gap(id).toLocaleString()} tracks`, detail: "Run a local classification to fill what the file tags and audio analysis can support. Nothing is saved until you review it.", count: gap(id), item: id, fields: byId.get(id)!.fields });
  if (byId.get("awaiting")!.count > 0) actions.push({ id: "review", title: `Review ${byId.get("awaiting")!.count.toLocaleString()} waiting suggestions`, detail: "Accept, edit or reject each field. Your own values are never overwritten.", count: byId.get("awaiting")!.count, item: "awaiting" });
  if (gap("unreviewed-family") > 0 && total > 0) actions.push({ id: "family", title: `Family review: ${gap("unreviewed-family").toLocaleString()} tracks undecided`, detail: "Family suitability is only ever set by you. Open the family review queue to decide track by track.", count: gap("unreviewed-family"), item: "unreviewed-family" });
  for (const id of ["no-mood", "no-set", "no-audience", "no-occasion"]) if (gap(id) > 0 && gap(id) >= total * 0.5 && total >= 10) actions.push({ id: `ai-${id}`, title: `${byId.get(id)!.label}: ${gap(id).toLocaleString()} tracks`, detail: "Mood, audience and occasion cannot be read from the audio. An optional AI provider can suggest them from title, artist and genre — you approve each one.", count: gap(id), item: id, fields: byId.get(id)!.fields });
  return { total, complete, items, actions: actions.slice(0, 6), computedAt: now };
}
