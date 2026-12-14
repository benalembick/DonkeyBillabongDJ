/** Query compiler and evaluator. One implementation serves every consumer; `trace` powers "Why is this track here?". */
import type { TrackInfo } from "../../core/engine/types";
import { compatibleKeys } from "../../autodj/transition";
import type { TrackIntelligence, TagCategory } from "../TrackIntelligenceStore";
import type { ResolvedTrackIntelligence } from "../ResolvedTrackIntelligence";
import { FIELD_BY_ID, type FieldDef, type Row, type Value } from "./fields";
import { isGroup, OPERATOR_LABEL, type Condition, type Group, type Operator, type Query, type SortSpec } from "./model";

export interface QueryContext {
  now: number;
  intel: (ref: string) => TrackIntelligence | undefined;
  resolved?: (ref: string) => ResolvedTrackIntelligence;
  tagCategory: (tagId: string) => TagCategory | undefined;
  /** Member refs of a manual crate, smart crate or playlist; undefined when the collection no longer exists. */
  members: (collectionId: string) => ReadonlySet<string> | undefined;
}
export interface TraceEntry { field: string; label: string; operator: Operator; expected: unknown; actual: Value | undefined; matched: boolean; negated: boolean; unknown: boolean }
export type Predicate = (row: Row) => boolean;

const DAY = 86_400_000;
const lc = (s: string) => s.toLocaleLowerCase();
const isUnknown = (v: Value | undefined) => v == null || (Array.isArray(v) && !v.length) || v === "";

export function tagValue(f: FieldDef, r: Row, ctx: QueryContext): string[] {
  const ids = r.rec?.tagIds ?? [];
  return f.tagCategory ? ids.filter((id) => ctx.tagCategory(id) === f.tagCategory) : ids;
}
export function readField(f: FieldDef, r: Row, ctx: QueryContext): Value {
  if (f.type === "tags") return tagValue(f, r, ctx);
  return f.get ? f.get(r) : null;
}

/** Compare one value. Unknown never satisfies a positive or negated claim except the explicit "is unknown/empty" operators. */
function test(op: Operator, v: Value, expected: unknown, f: FieldDef, ctx: QueryContext, ref: string): boolean {
  switch (op) {
    case "isUnknown": case "isEmpty": return isUnknown(v);
    case "isKnown": case "isNotEmpty": return !isUnknown(v);
    case "hasNone": { const a = (v as string[]) ?? [], x = new Set(expected as string[]); return !a.some((id) => x.has(id)); }
    case "hasAny": { const a = new Set((v as string[]) ?? []); return (expected as string[]).some((id) => a.has(id)); }
    case "hasAll": { const a = new Set((v as string[]) ?? []); return (expected as string[]).every((id) => a.has(id)); }
    case "memberOf": return !!ctx.members(String(expected))?.has(ref);
    case "notMemberOf": { const m = ctx.members(String(expected)); return !!m && !m.has(ref); }
  }
  if (isUnknown(v)) return false;
  switch (op) {
    case "equals": return f.type === "enum" ? v === expected : f.type === "key" ? keyEq(String(v), String(expected)) : lc(String(v)) === lc(String(expected));
    case "notEquals": return f.type === "enum" ? v !== expected : lc(String(v)) !== lc(String(expected));
    case "contains": return lc(String(v)).includes(lc(String(expected)));
    case "notContains": return !lc(String(v)).includes(lc(String(expected)));
    case "startsWith": return lc(String(v)).startsWith(lc(String(expected)));
    case "endsWith": return lc(String(v)).endsWith(lc(String(expected)));
    case "oneOf": return (expected as string[]).includes(String(v));
    case "noneOf": return !(expected as string[]).includes(String(v));
    case "eq": return v === expected;
    case "neq": return v !== expected;
    case "gt": return (v as number) > (expected as number);
    case "gte": return (v as number) >= (expected as number);
    case "lt": return (v as number) < (expected as number);
    case "lte": return (v as number) <= (expected as number);
    case "between": { const [a, b] = expected as [number, number]; return (v as number) >= a && (v as number) <= b; }
    case "withinDays": return ctx.now - (v as number) <= (expected as number) * DAY && (v as number) <= ctx.now + DAY;
    case "olderThanDays": return ctx.now - (v as number) > (expected as number) * DAY;
    case "after": return (v as number) > (expected as number);
    case "before": return (v as number) < (expected as number);
    case "nearBpm": return bpmNear(v as number, expected as TempoSpec);
    case "compatibleWith": return compatibleKeys(String(v), String(expected)) === true;
    default: return false;
  }
}
const keyEq = (a: string, b: string) => { const x = camel(a), y = camel(b); return !!x && x === y; };
const camel = (k: string) => { const m = /^(\d{1,2})([ab])$/i.exec(k.trim()); return m ? `${Number(m[1])}${m[2].toUpperCase()}` : lc(k.trim()); };

export interface TempoSpec { bpm: number; tolerance: number; percent?: boolean; halfDouble?: boolean }
export function bpmNear(v: number, s: TempoSpec): boolean {
  const within = (target: number) => Math.abs(v - target) <= (s.percent ? (target * s.tolerance) / 100 : s.tolerance);
  return within(s.bpm) || (!!s.halfDouble && (within(s.bpm / 2) || within(s.bpm * 2)));
}

export function compile(node: Condition | Group, ctx: QueryContext, trace?: TraceEntry[]): Predicate {
  if (isGroup(node)) {
    const subs = node.conditions.map((c) => compile(c, ctx, trace));
    const and = node.operator === "AND", neg = !!node.negate;
    // An empty group matches everything (an unconstrained crate) — except NOT(empty), which would match nothing.
    return (row) => { let hit: boolean; if (!subs.length) hit = true; else if (and) { hit = true; for (const s of subs) if (!s(row)) { hit = false; if (!trace) break; } } else { hit = false; for (const s of subs) if (s(row)) { hit = true; if (!trace) break; } } return neg ? !hit : hit; };
  }
  const f = FIELD_BY_ID.get(node.field);
  if (!f || f.unsupported) return () => false;
  const op = node.operator, expected = node.value, neg = !!node.negate;
  return (row) => {
    const actual = f.type === "collection" ? undefined : readField(f, row, ctx);
    const raw = test(op, f.type === "collection" ? null : actual!, expected, f, ctx, row.t.ref);
    const hit = neg ? !raw : raw;
    trace?.push({ field: f.id, label: f.label, operator: op, expected, actual, matched: hit, negated: neg, unknown: f.type !== "collection" && isUnknown(actual) });
    return hit;
  };
}

export interface Candidate { t: TrackInfo }
export const rowOf = (t: TrackInfo, ctx: QueryContext): Row => ({ t, rec: ctx.intel(t.ref), resolved: ctx.resolved?.(t.ref) });

/** Tracks satisfying the query (library order). Sorting/limit are applied by `runQuery`. */
export function filterTracks(q: Group, tracks: readonly TrackInfo[], ctx: QueryContext): TrackInfo[] {
  const p = compile(q, ctx);
  const out: TrackInfo[] = [];
  for (const t of tracks) if (p(rowOf(t, ctx))) out.push(t);
  return out;
}

/** Stable multi-level sort. Unknown values always sort last, in either direction. */
export function sortTracks(tracks: readonly TrackInfo[], specs: readonly SortSpec[] | undefined, ctx: QueryContext): TrackInfo[] {
  if (!specs?.length) return [...tracks];
  const defs = specs.map((s) => ({ f: FIELD_BY_ID.get(s.field)!, sign: s.dir === "desc" ? -1 : 1 })).filter((d) => d.f);
  const keyed = tracks.map((t, i) => { const row = rowOf(t, ctx); return { t, i, k: defs.map((d) => readField(d.f, row, ctx)) }; });
  keyed.sort((a, b) => {
    for (let n = 0; n < defs.length; n++) {
      const x = a.k[n], y = b.k[n], ux = isUnknown(x), uy = isUnknown(y);
      if (ux || uy) { if (ux && uy) continue; return ux ? 1 : -1; }
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: "base", numeric: true });
      if (c) return c * defs[n].sign;
    }
    return a.i - b.i;
  });
  return keyed.map((k) => k.t);
}

export function runQuery(q: Query, tracks: readonly TrackInfo[], ctx: QueryContext): TrackInfo[] {
  const sorted = sortTracks(filterTracks(q, tracks, ctx), q.sort, ctx);
  return q.limit ? sorted.slice(0, q.limit) : sorted;
}

/** Evaluate one track and report every condition that was actually tested. Derived from the same compiled predicate. */
export function explainTrack(q: Group, t: TrackInfo, ctx: QueryContext): { matched: boolean; entries: TraceEntry[] } {
  const trace: TraceEntry[] = [];
  const matched = compile(q, ctx, trace)(rowOf(t, ctx));
  return { matched, entries: trace };
}

export const describeOperator = (op: Operator) => OPERATOR_LABEL[op];
