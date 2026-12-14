/**
 * Visual rule builder over the shared query model. Used by the Smart Crate editor and the advanced-search
 * panel; both edit the same `Query`, so nothing is converted or lost when moving between them.
 */
import { useEffect, useMemo, useState } from "react";
import type { Collection } from "../../library/CollectionStore";
import type { IntelligenceTag } from "../../library/TrackIntelligenceStore";
import { FIELD_BY_ID, SORT_FIELDS, SUPPORTED_FIELDS, type FieldDef } from "../../library/query/fields";
import { isGroup, MAX_DEPTH, OPERATOR_LABEL, TYPE_OPERATORS, type Condition, type Group, type Operator, type Query, type SortSpec } from "../../library/query/model";
import { validateQuery } from "../../library/query/validate";

export interface RuleNames { tags: readonly IntelligenceTag[]; collections: readonly Collection[]; playlists: readonly { id: string; name: string }[]; excludeCollectionId?: string }

const DAY = 86_400_000;
const GROUPS = [...new Set(SUPPORTED_FIELDS.map((f) => f.group))];

export function defaultValue(f: FieldDef, op: Operator): unknown {
  switch (op) {
    case "between": return [f.min ?? 0, f.max ?? 10];
    case "gte": case "gt": case "eq": case "neq": return f.min != null ? Math.min(f.max ?? 10, Math.max(f.min, f.id === "bpm" ? 120 : 7)) : 0;
    case "lte": case "lt": return f.max != null ? Math.min(f.max, f.id === "bpm" ? 130 : 5) : 0;
    case "withinDays": case "olderThanDays": return 30;
    case "after": case "before": return Date.now() - 30 * DAY;
    case "oneOf": case "noneOf": case "hasAny": case "hasAll": case "hasNone": return [];
    case "nearBpm": return { bpm: 124, tolerance: 4 };
    case "equals": case "notEquals": return f.choices?.[0]?.value ?? "";
    default: return "";
  }
}
export function newCondition(fieldId = "energy"): Condition {
  const f = FIELD_BY_ID.get(fieldId)!, op = TYPE_OPERATORS[f.type][0];
  return { field: fieldId, operator: op, value: defaultValue(f, op) };
}
const NO_VALUE = new Set<Operator>(["isEmpty", "isNotEmpty", "isKnown", "isUnknown"]);

function ValueEditor({ f, c, names, onChange }: { f: FieldDef; c: Condition; names: RuleNames; onChange: (v: unknown) => void }) {
  const op = c.operator, v = c.value;
  if (NO_VALUE.has(op)) return null;
  const num = (x: unknown, set: (n: number) => void, label: string) => <input type="number" className="sc-num" aria-label={label} min={f.min} max={f.max} step={f.max && f.max <= 1 ? 0.05 : 1} value={typeof x === "number" ? x : ""} onChange={(e) => e.target.value !== "" && set(Number(e.target.value))} />;
  if (op === "between") { const [a, b] = (Array.isArray(v) ? v : [f.min ?? 0, f.max ?? 10]) as number[]; return <span className="sc-pair">{num(a, (n) => onChange([n, b]), `${f.label} from`)}<i>and</i>{num(b, (n) => onChange([a, n]), `${f.label} to`)}</span>; }
  if (op === "withinDays" || op === "olderThanDays") return <span className="sc-pair"><input type="number" className="sc-num" min={0} aria-label="Days" value={typeof v === "number" ? v : 30} onChange={(e) => onChange(Math.max(0, Number(e.target.value)))} /><i>days</i></span>;
  if (op === "after" || op === "before") return <input type="date" aria-label={f.label} value={typeof v === "number" ? new Date(v).toISOString().slice(0, 10) : ""} onChange={(e) => e.target.value && onChange(new Date(e.target.value).getTime())} />;
  if (f.type === "number") return num(v, onChange, f.label);
  if (op === "nearBpm") { const s = (v ?? { bpm: 124, tolerance: 4 }) as { bpm: number; tolerance: number; percent?: boolean; halfDouble?: boolean }; const set = (p: Partial<typeof s>) => onChange({ ...s, ...p });
    return <span className="sc-pair"><input type="number" className="sc-num" aria-label="BPM" min={40} max={220} value={s.bpm} onChange={(e) => set({ bpm: Number(e.target.value) })} /><i>±</i><input type="number" className="sc-num" aria-label="Tolerance" min={0} max={50} value={s.tolerance} onChange={(e) => set({ tolerance: Number(e.target.value) })} />
      <label className="sc-check" title="Tolerance as a percentage of the BPM"><input type="checkbox" checked={!!s.percent} onChange={(e) => set({ percent: e.target.checked })} />%</label>
      <label className="sc-check" title="Also match half-time and double-time tempos. Not every mathematically compatible tempo mixes well."><input type="checkbox" checked={!!s.halfDouble} onChange={(e) => set({ halfDouble: e.target.checked })} />½× / 2×</label></span>; }
  if (op === "oneOf" || op === "noneOf") { const sel = new Set((Array.isArray(v) ? v : []) as string[]);
    return <span className="sc-chips">{f.choices!.map((ch) => <button key={ch.value} type="button" className={`sc-chip${sel.has(ch.value) ? " on" : ""}`} aria-pressed={sel.has(ch.value)} onClick={() => { const n = new Set(sel); n.has(ch.value) ? n.delete(ch.value) : n.add(ch.value); onChange([...n]); }}>{ch.label}</button>)}</span>; }
  if (f.type === "enum") return <select aria-label={f.label} value={String(v ?? "")} onChange={(e) => onChange(e.target.value)}>{f.choices!.map((ch) => <option key={ch.value} value={ch.value}>{ch.label}</option>)}</select>;
  if (f.type === "tags") {
    const ids = (Array.isArray(v) ? v : []) as string[], pool = names.tags.filter((t) => !f.tagCategory || t.category === f.tagCategory), byId = new Map(names.tags.map((t) => [t.id, t]));
    return <span className="sc-chips">{ids.map((id) => <button key={id} type="button" className="sc-chip on" title="Remove" onClick={() => onChange(ids.filter((x) => x !== id))}>{byId.get(id)?.name ?? "⚠ deleted tag"} ×</button>)}
      <select aria-label="Add tag" value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])}><option value="">{pool.length ? "+ tag" : "No tags yet"}</option>{pool.filter((t) => !ids.includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></span>;
  }
  if (f.type === "collection") {
    const crates = names.collections.filter((x) => x.kind === "crate" && x.id !== names.excludeCollectionId && x.smart?.placement !== "search");
    return <select aria-label="Collection" value={typeof v === "string" ? v : ""} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>
      <optgroup label="Crates">{crates.filter((x) => !x.smart).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
      <optgroup label="Smart Crates">{crates.filter((x) => x.smart).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
      <optgroup label="Playlists">{names.playlists.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup></select>;
  }
  const missing = typeof v === "string" && !v.trim();
  return <input className={`sc-text${missing ? " invalid" : ""}`} aria-label={f.label} placeholder={f.type === "key" ? "e.g. 8A or A minor" : "text"} value={typeof v === "string" ? v : ""} onChange={(e) => onChange(e.target.value)} />;
}

function ConditionRow({ c, names, onChange, onRemove, onDuplicate }: { c: Condition; names: RuleNames; onChange: (c: Condition) => void; onRemove: () => void; onDuplicate: () => void }) {
  const f = FIELD_BY_ID.get(c.field);
  if (!f) return <div className="sc-row invalid"><span>Unknown field “{c.field}”</span><button type="button" onClick={onRemove}>Remove</button></div>;
  const setField = (id: string) => { const nf = FIELD_BY_ID.get(id)!, op = TYPE_OPERATORS[nf.type].includes(c.operator) && nf.type === f.type ? c.operator : TYPE_OPERATORS[nf.type][0]; onChange({ field: id, operator: op, value: nf.type === f.type && op === c.operator ? c.value : defaultValue(nf, op), ...(c.negate ? { negate: true } : {}) }); };
  const setOp = (op: Operator) => onChange({ ...c, operator: op, value: defaultValue(f, op) });
  return (
    <div className="sc-row" role="group" aria-label={`Condition: ${f.label}`}>
      <select className="sc-field" aria-label="Field" value={c.field} onChange={(e) => setField(e.target.value)}>
        {GROUPS.map((g) => <optgroup key={g} label={g}>{SUPPORTED_FIELDS.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}
      </select>
      <select className="sc-op" aria-label="Operator" value={c.operator} onChange={(e) => setOp(e.target.value as Operator)}>{TYPE_OPERATORS[f.type].map((o) => <option key={o} value={o}>{OPERATOR_LABEL[o]}</option>)}</select>
      <span className="sc-value"><ValueEditor f={f} c={c} names={names} onChange={(value) => onChange({ ...c, value })} /></span>
      <span className="sc-tail">
        <label className="sc-check sc-not" title="Exclude: match tracks that do NOT satisfy this condition"><input type="checkbox" checked={!!c.negate} onChange={(e) => onChange({ ...c, negate: e.target.checked || undefined })} />Not</label>
        <button type="button" className="sc-icon" title="Duplicate condition" aria-label="Duplicate condition" onClick={onDuplicate}>⧉</button>
        <button type="button" className="sc-icon" title="Remove condition" aria-label="Remove condition" onClick={onRemove}>×</button>
      </span>
    </div>
  );
}

function GroupEditor({ g, depth, names, onChange, onRemove }: { g: Group; depth: number; names: RuleNames; onChange: (g: Group) => void; onRemove?: () => void }) {
  const set = (i: number, n: Condition | Group) => onChange({ ...g, conditions: g.conditions.map((c, j) => (j === i ? n : c)) });
  const del = (i: number) => onChange({ ...g, conditions: g.conditions.filter((_, j) => j !== i) });
  const dup = (i: number) => onChange({ ...g, conditions: [...g.conditions.slice(0, i + 1), structuredClone(g.conditions[i]), ...g.conditions.slice(i + 1)] });
  return (
    <div className={`sc-group depth-${Math.min(depth, 3)}${g.negate ? " negated" : ""}`}>
      <div className="sc-group-head">
        <span>Match</span>
        <select aria-label="Match all or any" value={g.operator} onChange={(e) => onChange({ ...g, operator: e.target.value as "AND" | "OR" })}><option value="AND">ALL of these (AND)</option><option value="OR">ANY of these (OR)</option></select>
        {depth > 0 && <label className="sc-check sc-not" title="Exclude everything this group matches"><input type="checkbox" checked={!!g.negate} onChange={(e) => onChange({ ...g, negate: e.target.checked || undefined })} />Not</label>}
        <span className="sc-spacer" />
        {onRemove && <button type="button" className="sc-icon" title="Remove this group" aria-label="Remove group" onClick={onRemove}>×</button>}
      </div>
      {g.conditions.length === 0 && <div className="sc-empty">No conditions yet — every track matches. Add a condition to narrow it down.</div>}
      {g.conditions.map((c, i) => isGroup(c)
        ? <GroupEditor key={i} g={c} depth={depth + 1} names={names} onChange={(n) => set(i, n)} onRemove={() => del(i)} />
        : <ConditionRow key={i} c={c} names={names} onChange={(n) => set(i, n)} onRemove={() => del(i)} onDuplicate={() => dup(i)} />)}
      <div className="sc-add">
        <button type="button" onClick={() => onChange({ ...g, conditions: [...g.conditions, newCondition()] })}>+ Condition</button>
        {depth < MAX_DEPTH - 1 && <button type="button" onClick={() => onChange({ ...g, conditions: [...g.conditions, { operator: g.operator === "AND" ? "OR" : "AND", conditions: [newCondition()] }] })}>+ Group</button>}
      </div>
    </div>
  );
}

/** Simple mode: one row per common filter. Only offered when the rule can be shown this way without losing anything. */
const SIMPLE: { id: string; label: string; ops: Operator[] }[] = [
  { id: "genre", label: "Genre", ops: ["contains"] }, { id: "decade", label: "Decade", ops: ["oneOf"] }, { id: "energy", label: "Energy", ops: ["between"] },
  { id: "bpm", label: "BPM", ops: ["between"] }, { id: "rating", label: "Rating (stars)", ops: ["gte"] }, { id: "tags", label: "Any of these tags", ops: ["hasAny"] }, { id: "familySuitability", label: "Family suitability", ops: ["equals"] },
];
export function isSimpleQuery(q: Query): boolean {
  if (q.operator !== "AND" || q.negate || q.limit) return false;
  const seen = new Set<string>();
  return q.conditions.every((c) => { if (isGroup(c) || c.negate) return false; const s = SIMPLE.find((x) => x.id === c.field); if (!s || !s.ops.includes(c.operator) || seen.has(c.field)) return false; seen.add(c.field); return true; });
}
function SimpleEditor({ q, names, onChange }: { q: Query; names: RuleNames; onChange: (q: Query) => void }) {
  const get = (id: string) => q.conditions.find((c): c is Condition => !isGroup(c) && c.field === id);
  const put = (id: string, c: Condition | null) => onChange({ ...q, conditions: [...q.conditions.filter((x) => isGroup(x) || x.field !== id), ...(c ? [c] : [])] });
  return (
    <div className="sc-simple">
      {SIMPLE.map((s) => { const f = FIELD_BY_ID.get(s.id)!, c = get(s.id), on = !!c;
        return <div key={s.id} className="sc-simple-row"><label className="sc-check"><input type="checkbox" checked={on} onChange={(e) => put(s.id, e.target.checked ? { field: s.id, operator: s.ops[0], value: defaultValue(f, s.ops[0]) } : null)} />{s.label}</label>
          {c && <ValueEditor f={f} c={c} names={names} onChange={(value) => put(s.id, { ...c, value })} />}</div>; })}
    </div>
  );
}

export function SortEditor({ sort, onChange }: { sort: SortSpec[] | undefined; onChange: (s: SortSpec[] | undefined) => void }) {
  const list = sort ?? [];
  const set = (i: number, p: Partial<SortSpec>) => onChange(list.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <div className="sc-sort">
      {list.map((s, i) => <span key={i} className="sc-sort-row">{i === 0 ? "Sort by" : "then"}
        <select aria-label={`Sort field ${i + 1}`} value={s.field} onChange={(e) => set(i, { field: e.target.value })}>{SORT_FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
        <select aria-label={`Sort direction ${i + 1}`} value={s.dir} onChange={(e) => set(i, { dir: e.target.value as "asc" | "desc" })}><option value="asc">ascending</option><option value="desc">descending</option></select>
        <button type="button" className="sc-icon" aria-label="Remove sort level" onClick={() => onChange(list.filter((_, j) => j !== i).length ? list.filter((_, j) => j !== i) : undefined)}>×</button></span>)}
      {list.length < 3 && <button type="button" onClick={() => onChange([...list, { field: list.length ? "artist" : "energy", dir: list.length ? "asc" : "desc" }])}>{list.length ? "+ Then by" : "+ Sort order"}</button>}
      {!list.length && <span className="sc-hint">Unsorted: library order. Unknown values always sort last.</span>}
    </div>
  );
}

export function RuleBuilder({ query, onChange, names, mode, onMode }: { query: Query; onChange: (q: Query) => void; names: RuleNames; mode: "simple" | "advanced"; onMode: (m: "simple" | "advanced") => void }) {
  const simpleOk = useMemo(() => isSimpleQuery(query), [query]);
  const issues = useMemo(() => validateQuery(query), [query]);
  return (
    <div className="sc-builder">
      <div className="sc-modes" role="tablist" aria-label="Editing mode">
        <button type="button" role="tab" aria-selected={mode === "simple"} className={mode === "simple" ? "active" : ""} disabled={!simpleOk} title={simpleOk ? "Common filters" : "This rule uses nested groups, exclusions or advanced conditions — edit it in Advanced mode. Nothing is discarded."} onClick={() => onMode("simple")}>Simple</button>
        <button type="button" role="tab" aria-selected={mode === "advanced"} className={mode === "advanced" ? "active" : ""} onClick={() => onMode("advanced")}>Advanced</button>
      </div>
      {mode === "simple" && simpleOk ? <SimpleEditor q={query} names={names} onChange={onChange} /> : <GroupEditor g={query} depth={0} names={names} onChange={(g) => onChange({ ...g, version: query.version, sort: query.sort, limit: query.limit })} />}
      <SortEditor sort={query.sort} onChange={(sort) => onChange({ ...query, sort })} />
      {mode === "advanced" && <label className="sc-check sc-limit"><input type="checkbox" checked={!!query.limit} onChange={(e) => onChange({ ...query, limit: e.target.checked ? 50 : undefined })} />Limit to the first <input type="number" className="sc-num" min={1} max={100000} disabled={!query.limit} value={query.limit ?? 50} onChange={(e) => onChange({ ...query, limit: Math.max(1, Number(e.target.value) || 1) })} /> tracks</label>}
      {issues.length > 0 && <ul className="sc-issues" role="alert">{issues.slice(0, 4).map((i, n) => <li key={n}>{i.message}</li>)}</ul>}
    </div>
  );
}

/** Debounced value (stale-result protection for live previews). */
export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
