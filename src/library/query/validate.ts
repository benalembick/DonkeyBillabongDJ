import { FIELD_BY_ID } from "./fields";
import { isGroup, MAX_CONDITIONS, MAX_DEPTH, OPERATOR_LABEL, QUERY_VERSION, TYPE_OPERATORS, type Condition, type Group, type Operator, type Query, type QueryIssue } from "./model";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function valueProblem(op: Operator, v: unknown, choices?: string[]): string | null {
  switch (op) {
    case "isEmpty": case "isNotEmpty": case "isKnown": case "isUnknown": return null;
    case "equals": case "notEquals":
      if (!isStr(v) || !v.trim()) return "needs a value";
      return choices && !choices.includes(v) ? `"${v}" is not one of the choices` : null;
    case "contains": case "notContains": case "startsWith": case "endsWith": return isStr(v) && v.trim() ? null : "needs text";
    case "eq": case "neq": case "gt": case "gte": case "lt": case "lte": return isNum(v) ? null : "needs a number";
    case "between": return Array.isArray(v) && v.length === 2 && v.every(isNum) && (v[0] as number) <= (v[1] as number) ? null : "needs a low and a high number (low ≤ high)";
    case "oneOf": case "noneOf": return isStrArr(v) && v.length && (!choices || v.every((x) => choices.includes(x))) ? null : "needs one or more valid choices";
    case "hasAny": case "hasAll": case "hasNone": return isStrArr(v) && v.length ? null : "needs one or more tags";
    case "withinDays": case "olderThanDays": return isNum(v) && v >= 0 ? null : "needs a number of days";
    case "before": case "after": return isNum(v) ? null : "needs a date";
    case "memberOf": case "notMemberOf": return isStr(v) && v ? null : "needs a collection";
    case "nearBpm": { const o = v as { bpm?: unknown; tolerance?: unknown } | null; return o && isNum(o.bpm) && o.bpm > 0 && isNum(o.tolerance) && o.tolerance >= 0 ? null : "needs a BPM and a tolerance"; }
    case "compatibleWith": return isStr(v) && v.trim() ? null : "needs a key";
  }
}

/** Validate a query without throwing. Every problem is reported with the path to the offending node. */
export function validateQuery(input: unknown): QueryIssue[] {
  const issues: QueryIssue[] = [];
  if (!input || typeof input !== "object") return [{ path: "", kind: "invalid", message: "Query is not an object" }];
  const q = input as Partial<Query>;
  if (q.version !== QUERY_VERSION) issues.push({ path: "version", kind: "unsupported", message: `Unsupported query version ${String(q.version)} (this app understands version ${QUERY_VERSION})` });
  let leaves = 0;
  const walk = (n: unknown, path: string, depth: number) => {
    if (!n || typeof n !== "object") { issues.push({ path, kind: "invalid", message: "Not a condition or group" }); return; }
    if (depth > MAX_DEPTH) { issues.push({ path, kind: "invalid", message: `Groups are nested more than ${MAX_DEPTH} levels deep` }); return; }
    if (isGroup(n as Condition | Group)) {
      const g = n as Group;
      if (g.operator !== "AND" && g.operator !== "OR") issues.push({ path, kind: "invalid", message: "Group must be AND or OR" });
      if (!Array.isArray(g.conditions)) { issues.push({ path, kind: "invalid", message: "Group has no condition list" }); return; }
      g.conditions.forEach((c, i) => walk(c, `${path}.conditions[${i}]`, depth + 1));
      return;
    }
    const c = n as Condition;
    if (++leaves > MAX_CONDITIONS) { if (leaves === MAX_CONDITIONS + 1) issues.push({ path, kind: "invalid", message: `More than ${MAX_CONDITIONS} conditions` }); return; }
    const f = FIELD_BY_ID.get(c.field);
    if (!f) { issues.push({ path, kind: "invalid", message: `Unknown field "${String(c.field)}"` }); return; }
    if (f.unsupported) { issues.push({ path, kind: "unsupported", message: `${f.label}: ${f.unsupported}` }); return; }
    if (!TYPE_OPERATORS[f.type].includes(c.operator)) { issues.push({ path, kind: "invalid", message: `${f.label} cannot use "${OPERATOR_LABEL[c.operator] ?? String(c.operator)}"` }); return; }
    const problem = valueProblem(c.operator, c.value, f.choices?.map((x) => x.value));
    if (problem) issues.push({ path, kind: "invalid", message: `${f.label} ${OPERATOR_LABEL[c.operator]} ${problem}` });
  };
  walk(input, "", 0);
  if (q.sort !== undefined && (!Array.isArray(q.sort) || q.sort.length > 4 || q.sort.some((s) => !FIELD_BY_ID.get(s?.field)?.sortable || (s.dir !== "asc" && s.dir !== "desc")))) issues.push({ path: "sort", kind: "invalid", message: "Sorting uses an unsupported field or direction" });
  if (q.limit !== undefined && !(isNum(q.limit) && q.limit >= 1 && q.limit <= 100_000)) issues.push({ path: "limit", kind: "invalid", message: "Result limit must be between 1 and 100000" });
  return issues;
}

/** Parse stored JSON into a validated query, or report why it can't be used. Never throws. */
export function parseQuery(json: unknown): { query: Query | null; issues: QueryIssue[] } {
  let value = json;
  if (isStr(json)) { try { value = JSON.parse(json); } catch { return { query: null, issues: [{ path: "", kind: "invalid", message: "Saved rule is not valid JSON" }] }; } }
  const issues = validateQuery(value);
  return { query: issues.some((i) => i.kind !== "dangling") ? null : (value as Query), issues };
}
