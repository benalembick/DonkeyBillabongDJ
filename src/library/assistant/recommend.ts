/** Library organisation recommendations. Every item is computed from real library data and shows its evidence; nothing is applied automatically. */
import type { TrackInfo } from "../../core/engine/types";
import type { Collection } from "../CollectionStore";
import type { IntelligenceState } from "../TrackIntelligenceStore";
import { filterTracks, type QueryContext } from "../query/evaluate";
import { emptyQuery, type Query } from "../query/model";
import { tagKey } from "./tagMatch";
import type { HealthReport } from "./health";

export type RecAction = { kind: "analyse"; item: string } | { kind: "open-tags" } | { kind: "open-crate"; id: string } | { kind: "new-smart"; query: Query; name: string } | { kind: "open-list"; item: string };
export interface Recommendation { id: string; title: string; why: string; count: number; action: RecAction; actionLabel: string; preview?: string[] }

export function computeRecommendations(tracks: readonly TrackInfo[], ctx: QueryContext, intel: IntelligenceState, collections: readonly Collection[], health: HealthReport): Recommendation[] {
  const out: Recommendation[] = [], total = tracks.length;
  const gap = (id: string) => health.items.find((i) => i.id === id)?.count ?? 0;
  if (total >= 10 && gap("no-energy") / total >= 0.2) out.push({ id: "rec-energy", title: "Many tracks have no energy rating", why: `${gap("no-energy").toLocaleString()} of ${total.toLocaleString()} tracks (${Math.round((gap("no-energy") / total) * 100)}%) have neither your rating nor an audio estimate. Energy drives most Smart Crates.`, count: gap("no-energy"), action: { kind: "analyse", item: "no-energy" }, actionLabel: "Classify these" });
  if (total >= 10 && health.complete / total < 0.5) out.push({ id: "rec-incomplete", title: "Most of the library has incomplete core metadata", why: `Only ${health.complete.toLocaleString()} of ${total.toLocaleString()} tracks have genre, year and energy.`, count: total - health.complete, action: { kind: "open-list", item: "complete" }, actionLabel: "See the list" });
  // Tags that look like duplicates (same name once case, punctuation and filler words are ignored, or off by one letter) within a category
  const groups = new Map<string, string[]>(), dupes: string[] = [];
  for (const t of intel.tags) { const k = `${t.category}:${tagKey(t.name)}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(t.name); }
  for (const g of groups.values()) if (g.length > 1) dupes.push(g.join(" / "));
  const byCat = new Map<string, { name: string; key: string }[]>();
  for (const t of intel.tags) (byCat.get(t.category) ?? byCat.set(t.category, []).get(t.category)!).push({ name: t.name, key: tagKey(t.name) });
  for (const list of byCat.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].key !== list[j].key && list[i].key.length > 4 && Math.abs(list[i].key.length - list[j].key.length) <= 1 && (list[i].key.startsWith(list[j].key) || list[j].key.startsWith(list[i].key))) dupes.push(`${list[i].name} / ${list[j].name}`);
  if (dupes.length) out.push({ id: "rec-dupe-tags", title: "Some tags look like the same idea", why: "These tag pairs differ only in spelling, punctuation or a filler word. Merging them keeps the taxonomy small; Smart Crates that use them are updated for you.", count: dupes.length, action: { kind: "open-tags" }, actionLabel: "Open Tag Manager", preview: dupes.slice(0, 5) });
  // Genre spelling variants
  const genres = new Map<string, Set<string>>();
  for (const t of tracks) { const g = (intel.records[t.ref]?.genre ?? t.genre)?.trim(); if (g) (genres.get(tagKey(g)) ?? genres.set(tagKey(g), new Set()).get(tagKey(g))!).add(g); }
  const variants = [...genres.values()].filter((s) => s.size > 1).map((s) => [...s].join(" / "));
  if (variants.length) out.push({ id: "rec-genre-variants", title: "Genre spelling is inconsistent", why: "The same genre is written in more than one way, so filters on genre may miss tracks.", count: variants.length, action: { kind: "open-list", item: "no-genre" }, actionLabel: "Review genres", preview: variants.slice(0, 5) });
  // Smart Crates with very few matches
  for (const c of collections) if (c.smart && c.smart.placement === "crate" && !c.smartIssues?.length) {
    const n = filterTracks(c.smart.query, tracks, ctx).length + c.smart.includes.length;
    if (total >= 50 && n <= 2) out.push({ id: `rec-small-${c.id}`, title: `Smart Crate “${c.name}” has very few tracks`, why: `Only ${n} track${n === 1 ? "" : "s"} match its rules out of ${total.toLocaleString()}. The rules may be too narrow, or the tracks need classifying.`, count: n, action: { kind: "open-crate", id: c.id }, actionLabel: "Open crate" });
  }
  // Crates that sound like family events but contain unreviewed tracks
  const fam = /famil|kid|child|school|scout/i, unrev = new Set(filterTracks({ ...emptyQuery(), conditions: [{ field: "familySuitability", operator: "equals", value: "unreviewed" }] }, tracks, ctx).map((t) => t.ref));
  for (const c of collections) if (c.kind === "crate" && !c.smart && fam.test(c.name)) { const n = c.refs.filter((r) => unrev.has(r)).length; if (n) out.push({ id: `rec-fam-${c.id}`, title: `“${c.name}” contains ${n} track${n === 1 ? "" : "s"} not yet reviewed for family use`, why: "Family suitability is never assumed. Review these before using the crate at a children's event.", count: n, action: { kind: "open-crate", id: c.id }, actionLabel: "Open crate" }); }
  // Popular tags with no crate
  const used = new Set<string>(); for (const c of collections) if (c.smart) used.add(JSON.stringify(c.smart.query));
  const top = [...intel.tags].filter((t) => t.count >= 10 && ["mood", "occasion", "set", "audience"].includes(t.category)).sort((a, b) => b.count - a.count).slice(0, 3);
  for (const t of top) {
    const field = { mood: "mood", occasion: "occasion", set: "setSuitability", audience: "audience" }[t.category as "mood"]!;
    const query: Query = { ...emptyQuery(), conditions: [{ field, operator: "hasAny", value: [t.id] }] };
    if (![...used].some((u) => u.includes(t.id))) out.push({ id: `rec-tag-${t.id}`, title: `Make a Smart Crate from the “${t.name}” tag`, why: `${t.count} tracks carry this tag and no Smart Crate uses it yet. A Smart Crate stays up to date as you tag more tracks.`, count: t.count, action: { kind: "new-smart", query, name: t.name }, actionLabel: "Preview & create" });
  }
  return out;
}

const KEY = "dbdj.assistant.dismissed.v1";
export function dismissed(): Record<string, number> { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } }
export function dismiss(id: string, count: number) { const d = dismissed(); d[id] = count; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* ignore */ } }
export function undismissAll() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
export const visibleRecs = (recs: Recommendation[]) => { const d = dismissed(); return recs.filter((r) => d[r.id] !== r.count); };
