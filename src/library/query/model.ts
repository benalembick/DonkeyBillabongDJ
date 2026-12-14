/**
 * Shared library query model (Phase 3). One versioned, serialisable structure drives Smart Crates, saved
 * searches, the advanced-search panel and the toolbar quick filters. Future phases (AI assistant, event
 * stages, live recommendations, Auto DJ candidates) emit this same structure — never executable SQL.
 *
 * Evaluation (./evaluate.ts) runs in-memory over the library and intelligence snapshots that both the SQLite
 * and the browser-fallback persistence adapters load, so both environments share one implementation and
 * therefore identical matching and ordering.
 */
export const QUERY_VERSION = 1;
export const MAX_DEPTH = 5;
export const MAX_CONDITIONS = 60;

export type FieldType = "text" | "number" | "enum" | "tags" | "date" | "collection" | "tempo" | "key";

export type Operator =
  | "equals" | "notEquals" | "contains" | "notContains" | "startsWith" | "endsWith" | "isEmpty" | "isNotEmpty"
  | "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "between" | "isKnown" | "isUnknown"
  | "oneOf" | "noneOf"
  | "hasAny" | "hasAll" | "hasNone"
  | "before" | "after" | "withinDays" | "olderThanDays"
  | "memberOf" | "notMemberOf"
  | "nearBpm" | "compatibleWith";

export const OPERATOR_LABEL: Record<Operator, string> = {
  equals: "is", notEquals: "is not", contains: "contains", notContains: "does not contain", startsWith: "starts with", endsWith: "ends with",
  isEmpty: "is empty", isNotEmpty: "is not empty", eq: "equals", neq: "does not equal", gt: "greater than", gte: "at least", lt: "less than", lte: "at most",
  between: "between", isKnown: "is known", isUnknown: "is unknown", oneOf: "is one of", noneOf: "is none of",
  hasAny: "has any of", hasAll: "has all of", hasNone: "has none of", before: "before", after: "after",
  withinDays: "within the last (days)", olderThanDays: "more than (days) ago", memberOf: "is a member of", notMemberOf: "is not a member of",
  nearBpm: "near BPM", compatibleWith: "compatible with key",
};

export const TYPE_OPERATORS: Record<FieldType, Operator[]> = {
  text: ["contains", "notContains", "equals", "notEquals", "startsWith", "endsWith", "isEmpty", "isNotEmpty"],
  number: ["gte", "lte", "between", "eq", "neq", "gt", "lt", "isKnown", "isUnknown"],
  enum: ["equals", "notEquals", "oneOf", "noneOf", "isKnown", "isUnknown"],
  tags: ["hasAny", "hasAll", "hasNone", "isEmpty", "isNotEmpty"],
  date: ["withinDays", "olderThanDays", "after", "before", "isKnown", "isUnknown"],
  collection: ["memberOf", "notMemberOf"],
  tempo: ["nearBpm"],
  key: ["compatibleWith", "equals", "isKnown", "isUnknown"],
};

export interface Condition { field: string; operator: Operator; value?: unknown; negate?: boolean }
export interface Group { operator: "AND" | "OR"; conditions: (Condition | Group)[]; negate?: boolean }
export interface SortSpec { field: string; dir: "asc" | "desc" }
export interface Query extends Group { version: number; sort?: SortSpec[]; limit?: number }

export const isGroup = (n: Condition | Group): n is Group => "conditions" in n;

export const emptyQuery = (): Query => ({ version: QUERY_VERSION, operator: "AND", conditions: [] });

export interface QueryIssue { path: string; message: string; kind: "invalid" | "unsupported" | "dangling" }

/** Count conditions (leaves) in a tree. */
export function countConditions(g: Group): number { return g.conditions.reduce((n, c) => n + (isGroup(c) ? countConditions(c) : 1), 0); }
