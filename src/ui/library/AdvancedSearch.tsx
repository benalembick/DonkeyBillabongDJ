/** Advanced-search building blocks used by the track browser: active-filter chips, the rule panel, deck-match filter, saved searches and "Why is this track here?". */
import { useMemo, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import type { LibraryFilters } from "../../library/collectionFilters";
import { explainTrack } from "../../library/query/evaluate";
import { FIELD_BY_ID } from "../../library/query/fields";
import { isGroup, type Condition, type Group, type Query } from "../../library/query/model";
import { describeCondition } from "../../library/query/search";
import { newSmart, type SmartDefinition } from "../../library/query/smart";
import { useApp, useEngineState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { useWorkspace } from "../workspaceHooks";
import { clearSearchHistory, recordSearch, useLibraryPrefs } from "./libraryPrefs";
import { RuleBuilder, type RuleNames } from "./RuleBuilder";
import { useQueryContext } from "./smartHooks";

export interface DeckMatch { deck: number; title: string; bpm: number | null; key: string | null; useBpm: boolean; useKey: boolean; tolerance: number; halfDouble: boolean }

/** Conditions a deck-match snapshot contributes (a stable snapshot — it does not follow tempo nudges). */
export function deckMatchConditions(m: DeckMatch | null): Condition[] {
  if (!m) return [];
  const out: Condition[] = [];
  if (m.useBpm && m.bpm) out.push({ field: "tempo", operator: "nearBpm", value: { bpm: Math.round(m.bpm * 10) / 10, tolerance: m.tolerance, percent: true, halfDouble: m.halfDouble } });
  if (m.useKey && m.key) out.push({ field: "key", operator: "compatibleWith", value: m.key });
  return out;
}

export function useNames(): { tag: (id: string) => string; collection: (id: string) => string; field: (id: string) => string } {
  const { collections } = useCollections(), { playlists } = usePlaylists(), intel = useTrackIntelligenceState();
  return useMemo(() => ({
    tag: (id: string) => intel.tags.find((t) => t.id === id)?.name ?? "deleted tag",
    collection: (id: string) => collections.find((c) => c.id === id)?.name ?? playlists.find((p) => p.id === id)?.name ?? "deleted collection",
    field: (id: string) => FIELD_BY_ID.get(id)?.label.replace(/ \(.*\)$/, "") ?? id,
  }), [collections, playlists, intel.tags]);
}

export interface Chip { id: string; label: string; title: string; remove: () => void; edit?: () => void }

export function filterChips(f: LibraryFilters, set: (p: Partial<LibraryFilters>) => void, tag: (id: string) => string): Chip[] {
  const c: Chip[] = [], add = (id: string, label: string, clear: Partial<LibraryFilters>) => c.push({ id, label, title: `Remove “${label}”`, remove: () => set(clear) });
  if (f.decade) add("decade", f.decade, { decade: "" });
  if (f.genre) add("genre", f.genre, { genre: "" });
  if (f.minBpm || f.maxBpm) add("bpm", `BPM ${f.minBpm || "…"}–${f.maxBpm || "…"}`, { minBpm: "", maxBpm: "" });
  if (f.key) add("key", `Key ${f.key}`, { key: "" });
  if (f.minEnergy || f.maxEnergy) add("energy", `Energy ${f.minEnergy || "1"}–${f.maxEnergy || "10"}`, { minEnergy: "", maxEnergy: "" });
  if (f.mood) add("mood", tag(f.mood), { mood: "" });
  if (f.audience) add("audience", tag(f.audience), { audience: "" });
  if (f.occasion) add("occasion", tag(f.occasion), { occasion: "" });
  if (f.tag) add("tag", tag(f.tag), { tag: "" });
  if (f.minRating) add("rating", `${f.minRating}★+`, { minRating: "" });
  if (f.family) add("family", `Family ${f.family}`, { family: "" });
  if (f.content) add("content", `Content ${f.content}`, { content: "" });
  if (f.minMatch) add("match", `Match ≥ ${f.minMatch}%`, { minMatch: "" });
  return c;
}

export function queryChips(q: Query, onChange: (q: Query) => void, names: ReturnType<typeof useNames>, open: () => void): Chip[] {
  const drop = (i: number) => onChange({ ...q, conditions: q.conditions.filter((_, j) => j !== i) });
  const count = (g: Group): number => g.conditions.reduce((n, x) => n + (isGroup(x) ? count(x) : 1), 0);
  return q.conditions.map((c, i) => { const label = isGroup(c) ? `${c.negate ? "NOT " : ""}${c.operator === "OR" ? "Any" : "All"} of ${count(c)} conditions` : describeCondition(c, names); return { id: `q${i}`, label, title: "Click to edit · × to remove", remove: () => drop(i), edit: open }; });
}

export function ActiveChips({ chips, onClearAll }: { chips: Chip[]; onClearAll: () => void }) {
  if (!chips.length) return null;
  return (
    <div className="lib-active-chips" role="list" aria-label="Active filters">
      {chips.map((c) => <span key={c.id} role="listitem" className="lib-active-chip" title={c.title}>
        <button type="button" className="chip-label" onClick={c.edit} disabled={!c.edit} aria-label={`${c.label}${c.edit ? " — edit" : ""}`}>{c.label}</button>
        <button type="button" className="chip-x" aria-label={`Remove ${c.label}`} onClick={c.remove}>×</button></span>)}
      <button type="button" className="lib-chip clear-all" onClick={onClearAll}>Clear all</button>
    </div>
  );
}

export function AdvancedPanel({ query, onChange, names, count, onClose, onSave, onMakeSmart }: { query: Query; onChange: (q: Query) => void; names: RuleNames; count: number; onClose: () => void; onSave: () => void; onMakeSmart: () => void }) {
  const [mode, setMode] = useState<"simple" | "advanced">("advanced");
  return (
    <div className="lib-advanced" role="region" aria-label="Advanced search">
      <div className="lib-advanced-head"><b>Advanced search</b><span aria-live="polite">{count.toLocaleString()} result{count === 1 ? "" : "s"}</span><span className="sc-spacer" />
        <button onClick={onSave} disabled={!query.conditions.length} title="Save these rules as a reusable search">Save search…</button>
        <button onClick={onMakeSmart} disabled={!query.conditions.length} title="Turn these rules into a Smart Crate that keeps itself up to date">Create Smart Crate…</button>
        <button onClick={() => onChange({ ...query, conditions: [], sort: undefined })} disabled={!query.conditions.length && !query.sort}>Clear</button>
        <button className="lib-tool" aria-label="Close advanced search" onClick={onClose}>▴</button></div>
      <RuleBuilder query={query} onChange={onChange} names={names} mode={mode} onMode={setMode} />
    </div>
  );
}

export function DeckMatchPanel({ value, onApply, onClear }: { value: DeckMatch | null; onApply: (m: DeckMatch) => void; onClear: () => void }) {
  const state = useEngineState(), { deckMode } = useWorkspace();
  const [deck, setDeck] = useState(value?.deck ?? 0), [useBpm, setUseBpm] = useState(value?.useBpm ?? true), [useKey, setUseKey] = useState(value?.useKey ?? true);
  const [tolerance, setTolerance] = useState(value?.tolerance ?? 6), [halfDouble, setHalfDouble] = useState(value?.halfDouble ?? false);
  const decks = state.decks.slice(0, deckMode), d = decks[deck]?.track ?? null;
  const key = d?.camelot ?? d?.key ?? null;
  const problem = !d ? `Deck ${String.fromCharCode(65 + deck)} is empty — load a track to match against it.` : useBpm && !d.bpm && useKey && !key ? "This track hasn’t been analysed for BPM or key yet." : useBpm && !d.bpm && !useKey ? "No BPM analysed for this track yet." : useKey && !key && !useBpm ? "No key analysed for this track yet." : "";
  return (
    <div className="lib-deckmatch">
      <div className="sc-hint">Find tracks that mix with a deck. This takes a snapshot of the deck’s track — it never loads anything or changes playback, and it doesn’t move when you nudge the tempo.</div>
      <label>Reference deck<select aria-label="Reference deck" value={deck} onChange={(e) => setDeck(Number(e.target.value))}>{decks.map((_, i) => <option key={i} value={i}>Deck {String.fromCharCode(65 + i)}{decks[i].track ? ` — ${decks[i].track!.title}` : " (empty)"}</option>)}</select></label>
      {d && <div className="sc-hint">Reference: <b>{d.title}</b> · {d.bpm ? `${d.bpm.toFixed(1)} BPM` : "BPM unknown"} · {key ?? "key unknown"}</div>}
      <label className="sc-check"><input type="checkbox" checked={useBpm} onChange={(e) => setUseBpm(e.target.checked)} />Compatible BPM within <input type="number" className="sc-num" min={1} max={30} value={tolerance} onChange={(e) => setTolerance(Math.max(1, Number(e.target.value) || 1))} />%</label>
      <label className="sc-check" title="Also include half-time and double-time tempos. Not every compatible tempo suits the music."><input type="checkbox" checked={halfDouble} disabled={!useBpm} onChange={(e) => setHalfDouble(e.target.checked)} />Include half-time / double-time (½× / 2×)</label>
      <label className="sc-check"><input type="checkbox" checked={useKey} onChange={(e) => setUseKey(e.target.checked)} />Harmonically compatible key</label>
      {problem && <div className="sc-warn">{problem}</div>}
      <div className="modal-actions"><button className="primary" disabled={!!problem || (!useBpm && !useKey)} onClick={() => onApply({ deck, title: d!.title, bpm: d!.bpm ?? null, key, useBpm, useKey, tolerance, halfDouble })}>Apply</button>{value && <button onClick={onClear}>Remove filter</button>}</div>
    </div>
  );
}

/** Saved searches (hidden smart collections), favourites and recent search history. */
export function SavedSearchesPanel({ onLoadSaved, onLoadHistory, onEdit, close }: { onLoadSaved: (c: { id: string; name: string; def: SmartDefinition }) => void; onLoadHistory: (h: { text: string; query: Query | null }) => void; onEdit: (id: string) => void; close: () => void }) {
  const app = useApp(), state = useCollections(), prefs = useLibraryPrefs();
  const saved = state.collections.filter((c) => c.smart?.placement === "search").sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt);
  const names = useNames();
  return (
    <div className="lib-saved">
      <b>Saved searches</b>
      {saved.length === 0 && <div className="sc-hint">None yet. Build an advanced search and choose “Save search…”.</div>}
      {saved.map((c) => <div key={c.id} className="lib-saved-row">
        <button className="lib-saved-name" title="Load this search" onClick={() => { onLoadSaved({ id: c.id, name: c.name, def: c.smart! }); close(); }}>{c.favorite ? "★ " : ""}{c.name}</button>
        <button title={c.favorite ? "Unfavourite" : "Favourite"} aria-label="Favourite" onClick={() => app.collections.favorite(c.id, !c.favorite)}>{c.favorite ? "★" : "☆"}</button>
        <button title="Edit rules" onClick={() => { onEdit(c.id); close(); }}>Edit</button>
        <button title="Duplicate" onClick={() => app.collections.duplicate(c.id)}>⧉</button>
        <button title="Show in the collection tree as a Smart Crate" onClick={() => app.collections.setPlacement(c.id, "crate")}>→ Smart Crate</button>
        <button title="Delete" className="danger" onClick={() => { if (window.confirm(`Delete saved search “${c.name}”?`)) void app.collections.remove(c.id); }}>×</button></div>)}
      <div className="lib-saved-history"><b>Recent searches</b>{prefs.searchHistory.length > 0 && <button onClick={clearSearchHistory}>Clear history</button>}</div>
      {prefs.searchHistory.length === 0 && <div className="sc-hint">Searches you run appear here.</div>}
      {prefs.searchHistory.map((h, i) => <button key={i} className="lib-history-row" onClick={() => { onLoadHistory(h); close(); }}>{[h.text && `“${h.text}”`, h.query?.conditions.map((c) => (isGroup(c) ? "(group)" : describeCondition(c, names))).join(" · ")].filter(Boolean).join("  +  ")}</button>)}
    </div>
  );
}

export function WhyDialog({ crateName, def, track, onClose }: { crateName: string; def: SmartDefinition; track: TrackInfo; onClose: () => void }) {
  const ctx = useQueryContext(), names = useNames();
  const { matched, entries } = useMemo(() => explainTrack(def.query, track, ctx), [def, track, ctx]);
  const included = def.includes.includes(track.ref), excluded = def.excludes.includes(track.ref);
  const fmt = (v: unknown): string => v == null || (Array.isArray(v) && !v.length) ? "unknown" : Array.isArray(v) ? v.map((x) => names.tag(String(x))).join(", ") : typeof v === "number" && v > 1e11 ? new Date(v).toLocaleDateString() : String(v);
  return (
    <div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="modal smart-editor why" role="dialog" aria-modal="true" aria-label="Why is this track here?">
        <h2>Why is “{track.title}” {excluded || (!matched && !included) ? "not " : ""}in “{crateName}”?</h2>
        {excluded && <div className="sc-warn">Always excluded by you — this overrides the rules.</div>}
        {included && !excluded && <div className="sc-hint">Always included by you{matched ? " (it also matches the rules)" : " — it does not match the rules"}.</div>}
        <ul className="why-list">
          {entries.map((e, i) => <li key={i} className={e.matched ? "ok" : "no"}><span>{e.matched ? "✓" : "✗"}</span><b>{names.field(e.field)}</b> {e.negated ? "NOT " : ""}{describeCondition({ field: e.field, operator: e.operator, value: e.expected }, names).replace(names.field(e.field), "").trim()}<i>this track: {fmt(e.actual)}{e.unknown ? " — unknown metadata" : ""}</i></li>)}
          {!entries.length && <li className="ok">The rules have no conditions, so every track matches.</li>}
        </ul>
        <div className="sc-hint">Shown from the rules exactly as they were just evaluated. Unknown values never satisfy a condition.</div>
        <div className="modal-actions"><button className="primary" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

export { newSmart, recordSearch };
