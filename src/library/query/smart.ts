/**
 * Smart Crate definition: a saved query plus explicit overrides. Membership is always derived — the only
 * stored track identifiers are the user's own "always include" / "always exclude" choices.
 * A saved search is the same definition with placement "search": it lives in the Saved Searches list rather than the tree.
 */
import type { TrackInfo } from "../../core/engine/types";
import { filterTracks, sortTracks, type QueryContext } from "./evaluate";
import { isGroup, type Condition, type Group, type Query, type QueryIssue } from "./model";
import { parseQuery } from "./validate";

export interface SmartDefinition {
  v: 1;
  query: Query;
  includes: string[];
  excludes: string[];
  placement: "crate" | "search";
  /** Simple editor was used to build this (UI hint only — both editors share `query`). */
  simple?: boolean;
  templateId?: string;
}

export const newSmart = (query: Query, placement: SmartDefinition["placement"] = "crate", extra: Partial<SmartDefinition> = {}): SmartDefinition => ({ v: 1, query, includes: [], excludes: [], placement, ...extra });

export function parseSmart(json: unknown): { def: SmartDefinition | null; issues: QueryIssue[] } {
  let value: unknown = json;
  if (typeof json === "string") { try { value = JSON.parse(json); } catch { return { def: null, issues: [{ path: "", kind: "invalid", message: "Saved Smart Crate is not valid JSON" }] }; } }
  if (!value || typeof value !== "object") return { def: null, issues: [{ path: "", kind: "invalid", message: "Saved Smart Crate is empty" }] };
  const o = value as Partial<SmartDefinition>;
  if (o.v !== 1) return { def: null, issues: [{ path: "v", kind: "unsupported", message: `Unsupported Smart Crate format ${String(o.v)}` }] };
  const { query, issues } = parseQuery(o.query);
  if (!query) return { def: null, issues };
  const strs = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
  return { def: { v: 1, query, includes: strs(o.includes), excludes: strs(o.excludes), placement: o.placement === "search" ? "search" : "crate", simple: !!o.simple, templateId: typeof o.templateId === "string" ? o.templateId : undefined }, issues };
}

export interface SmartResult { tracks: TrackInfo[]; byRule: number; included: Set<string>; excluded: Set<string> }

/** Rule matches − excludes + includes (exclusion wins), sorted and limited by the saved sort. */
export function smartMembers(def: SmartDefinition, tracks: readonly TrackInfo[], ctx: QueryContext, byRef?: ReadonlyMap<string, TrackInfo>): SmartResult {
  const excluded = new Set(def.excludes), matched = filterTracks(def.query, tracks, ctx);
  const have = new Set(matched.map((t) => t.ref));
  const included = new Set<string>();
  const out = matched.filter((t) => !excluded.has(t.ref));
  for (const ref of def.includes) {
    if (excluded.has(ref) || have.has(ref)) continue;
    const t = byRef?.get(ref) ?? tracks.find((x) => x.ref === ref);
    if (t) { out.push(t); included.add(ref); }
  }
  let sorted = sortTracks(out, def.query.sort, ctx);
  if (def.query.limit) sorted = sorted.slice(0, def.query.limit);
  return { tracks: sorted, byRule: matched.length, included, excluded: new Set([...excluded].filter((r) => have.has(r))) };
}

const leaves = (g: Group, f: (c: Condition) => void) => { for (const c of g.conditions) isGroup(c) ? leaves(c, f) : f(c); };
export const referencedCollections = (q: Group): string[] => { const out = new Set<string>(); leaves(q, (c) => { if (c.field === "collection" && typeof c.value === "string") out.add(c.value); }); return [...out]; };
export const referencedTags = (q: Group): string[] => { const out = new Set<string>(); leaves(q, (c) => { if (Array.isArray(c.value) && ["tags", "mood", "audience", "occasion", "setSuitability", "characteristic", "subgenre", "customTag"].includes(c.field)) for (const id of c.value) if (typeof id === "string") out.add(id); }); return [...out]; };

/** Replace tag ids inside a query (used when tags merge). Returns a new tree; the input is untouched. */
export function rewriteTags(q: Query, from: string, to: string): Query {
  const walk = (g: Group): Group => ({ ...g, conditions: g.conditions.map((c) => isGroup(c) ? walk(c) : Array.isArray(c.value) && c.value.includes(from) ? { ...c, value: [...new Set((c.value as string[]).map((x) => (x === from ? to : x)))] } : c) });
  return { ...walk(q), version: q.version, sort: q.sort, limit: q.limit };
}

/** Warnings for references that no longer exist. Smart Crates with dangling references never silently broaden: the UI shows these and the missing condition matches nothing. */
export function danglingIssues(def: SmartDefinition, tagExists: (id: string) => boolean, collectionExists: (id: string) => boolean): QueryIssue[] {
  const out: QueryIssue[] = [];
  for (const id of referencedTags(def.query)) if (!tagExists(id)) out.push({ path: "tag:" + id, kind: "dangling", message: "A tag used by this rule was deleted" });
  for (const id of referencedCollections(def.query)) if (!collectionExists(id)) out.push({ path: "collection:" + id, kind: "dangling", message: "A collection used by this rule was deleted" });
  return out;
}

/** Would giving `id` this definition create a reference cycle (direct or indirect)? */
export function wouldCycle(id: string, def: SmartDefinition, defOf: (collectionId: string) => SmartDefinition | null | undefined): boolean {
  const seen = new Set<string>();
  const visit = (refs: string[]): boolean => {
    for (const r of refs) {
      if (r === id) return true;
      if (seen.has(r)) continue;
      seen.add(r);
      const d = defOf(r);
      if (d && visit(referencedCollections(d.query))) return true;
    }
    return false;
  };
  return visit(referencedCollections(def.query));
}
