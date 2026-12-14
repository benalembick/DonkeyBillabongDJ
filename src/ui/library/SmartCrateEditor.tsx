/**
 * Smart Crate editor (also used to save/convert advanced searches) and the template gallery.
 * The rule model is the shared `Query`; membership is always derived, never stored.
 */
import { useMemo, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import { FIELD_BY_ID } from "../../library/query/fields";
import { readField } from "../../library/query/evaluate";
import { emptyQuery, isGroup, type Condition, type Group, type Query } from "../../library/query/model";
import { danglingIssues, newSmart, smartMembers, wouldCycle, type SmartDefinition } from "../../library/query/smart";
import { buildTemplate, SMART_TEMPLATES, TEMPLATE_GROUPS, WITHHELD_TEMPLATES } from "../../library/query/templates";
import { validateQuery } from "../../library/query/validate";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { formatDuration as fmtDuration } from "./PreparationQueue";
import { RuleBuilder, isSimpleQuery, useDebounced, type RuleNames } from "./RuleBuilder";
import { useQueryContext } from "./smartHooks";

const ICONS = ["⚡", "★", "♫", "♥", "◆", "▣", "❄", "☀"];
const leaves = (g: Group, out: Condition[] = []): Condition[] => { for (const c of g.conditions) isGroup(c) ? leaves(c, out) : out.push(c); return out; };

export function useRuleNames(excludeCollectionId?: string): RuleNames {
  const { collections } = useCollections(), { playlists } = usePlaylists(), intel = useTrackIntelligenceState();
  return useMemo(() => ({ tags: intel.tags, collections, playlists, excludeCollectionId }), [intel.tags, collections, playlists, excludeCollectionId]);
}

/** Live count, duration, warnings and the first rows of the result. Debounced; stale results are dropped by construction (derived from the debounced value). */
export function RulePreview({ def, rows = 8 }: { def: SmartDefinition; rows?: number }) {
  const { tracks } = useLibraryState();
  const ctx = useQueryContext();
  const intel = useTrackIntelligenceState(), { collections } = useCollections();
  const query = useDebounced(def.query, 200), settled = query === def.query;
  const debounced = useMemo(() => ({ ...def, query }), [def.includes, def.excludes, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = useMemo(() => (validateQuery(debounced.query).length ? null : smartMembers(debounced, tracks, ctx)), [debounced, tracks, ctx]);
  const dangling = useMemo(() => danglingIssues(debounced, (id) => intel.tags.some((t) => t.id === id), (id) => collections.some((c) => c.id === id)), [debounced, intel.tags, collections]);
  const unknowns = useMemo(() => {
    if (!result) return [] as { label: string; n: number }[];
    const seen = new Map<string, number>();
    for (const c of leaves(debounced.query)) {
      const f = FIELD_BY_ID.get(c.field);
      if (!f || seen.has(f.id) || f.type === "collection" || f.type === "tags" || (f.type === "enum" && f.id !== "decade") || ["isUnknown", "isEmpty", "isKnown", "isNotEmpty"].includes(c.operator)) continue;
      let n = 0; for (const t of tracks) { const v = readField(f, { t, rec: ctx.intel(t.ref) }, ctx); if (v == null || v === "") n++; }
      if (n) seen.set(f.id, n);
    }
    return [...seen].map(([id, n]) => ({ label: FIELD_BY_ID.get(id)!.label, n }));
  }, [result, debounced.query, tracks, ctx]);
  if (!result) return <div className="sc-preview"><b>Preview</b><div className="sc-hint">Fix the highlighted problems to see matching tracks.</div></div>;
  const ms = result.tracks.reduce((n, t) => n + (t.durationMs ?? 0), 0), unavailable = result.tracks.filter((t) => t.unavailableReason).length, unique = new Set(result.tracks.map((t) => t.ref)).size;
  return (
    <div className={`sc-preview${settled ? "" : " busy"}`} aria-live="polite">
      <div className="sc-preview-head"><b>{result.tracks.length.toLocaleString()} matching track{result.tracks.length === 1 ? "" : "s"}</b>{unique !== result.tracks.length && <span>{unique} unique</span>}<span>{fmtDuration(ms)}</span>{unavailable > 0 && <span className="warn">{unavailable} need reconnecting</span>}{result.included.size > 0 && <span>{result.included.size} always included</span>}{result.excluded.size > 0 && <span>{result.excluded.size} always excluded</span>}</div>
      {dangling.map((d, i) => <div key={i} className="sc-warn">⚠ {d.message}. That condition now matches nothing — edit or remove it.</div>)}
      {unknowns.map((u) => <div key={u.label} className="sc-hint">{u.n.toLocaleString()} track{u.n === 1 ? " has" : "s have"} no {u.label.toLowerCase()} yet, so rules on it can’t include them.</div>)}
      {result.tracks.length === 0 ? <div className="sc-hint">Nothing matches yet.</div> : <ol className="sc-preview-list">{result.tracks.slice(0, rows).map((t: TrackInfo) => <li key={t.ref}><b>{t.title}</b><span>{t.artist}</span><i>{t.bpm ? Math.round(t.bpm) : "—"} · {t.camelot ?? t.key ?? "—"}</i></li>)}{result.tracks.length > rows && <li className="sc-more">+ {(result.tracks.length - rows).toLocaleString()} more</li>}</ol>}
    </div>
  );
}

export interface EditorSeed { name?: string; description?: string; query?: Query; templateId?: string; parentId?: string | null; color?: string | null; icon?: string | null }

export function SmartCrateEditor({ crateId, seed, placement = "crate", onClose, onSaved }: { crateId?: string; seed?: EditorSeed; placement?: "crate" | "search"; onClose: () => void; onSaved?: (id: string) => void }) {
  const app = useApp(), state = useCollections();
  const existing = crateId ? state.collections.find((c) => c.id === crateId) : undefined;
  const names = useRuleNames(crateId);
  const [name, setName] = useState(existing?.name ?? seed?.name ?? (placement === "search" ? "New search" : "New Smart Crate"));
  const [description, setDescription] = useState(existing?.description ?? seed?.description ?? "");
  const [color, setColor] = useState<string | null>(existing?.color ?? seed?.color ?? null);
  const [icon, setIcon] = useState<string | null>(existing?.icon ?? seed?.icon ?? "⚡");
  const [parentId, setParentId] = useState<string | null>(existing?.parentId ?? seed?.parentId ?? null);
  const [query, setQuery] = useState<Query>(() => structuredClone(existing?.smart?.query ?? seed?.query ?? emptyQuery()));
  const [includes, setIncludes] = useState<string[]>(existing?.smart?.includes ?? []);
  const [excludes, setExcludes] = useState<string[]>(existing?.smart?.excludes ?? []);
  const [mode, setMode] = useState<"simple" | "advanced">(() => (isSimpleQuery(existing?.smart?.query ?? seed?.query ?? emptyQuery()) && !(existing?.smart?.query ?? seed?.query)?.conditions.some(isGroup) ? "simple" : "advanced"));
  const [error, setError] = useState("");
  const def = useMemo(() => ({ ...newSmart(query, existing?.smart?.placement ?? placement, { simple: mode === "simple", templateId: existing?.smart?.templateId ?? seed?.templateId }), includes, excludes }), [query, includes, excludes, mode, existing, placement, seed?.templateId]);
  const label = (ref: string) => app.library.getByRef(ref)?.title ?? ref;
  const issues = validateQuery(query), isSearch = def.placement === "search";

  const save = (asNew: boolean) => {
    const clean = name.trim();
    if (!clean) return setError("Give it a name.");
    if (issues.length) return setError("Fix the highlighted problems before saving.");
    if (!asNew && existing && wouldCycle(existing.id, def, (id) => app.collections.get(id)?.smart)) return setError("This rule refers to itself, directly or through another Smart Crate. Remove that collection condition.");
    let id: string;
    if (existing && !asNew) { app.collections.updateSmart(existing.id, def); app.collections.rename(existing.id, clean); app.collections.describe(existing.id, description); app.collections.style(existing.id, color, icon); if (!isSearch && parentId !== existing.parentId) app.collections.move(existing.id, parentId); id = existing.id; }
    else { const made = app.collections.createSmart(clean, def, parentId); app.collections.describe(made.id, description); app.collections.style(made.id, color, icon); id = made.id; }
    onSaved?.(id); onClose();
  };
  return (
    <div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="modal smart-editor" role="dialog" aria-modal="true" aria-label={isSearch ? "Saved search" : "Smart Crate"}>
        <h2>{existing ? `Edit ${isSearch ? "saved search" : "Smart Crate"}` : isSearch ? "Save search" : "New Smart Crate"}</h2>
        <div className="sc-meta">
          <label>Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Description<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></label>
          {!isSearch && <>
            <label>Folder<select value={parentId ?? ""} onChange={(e) => setParentId(e.target.value || null)}><option value="">Top level</option>{state.collections.filter((c) => c.kind === "folder").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="sc-color">Colour<input type="color" value={color ?? "#527dff"} onChange={(e) => setColor(e.target.value)} /></label>
            <label>Icon<select value={icon ?? "⚡"} onChange={(e) => setIcon(e.target.value)}>{ICONS.map((i) => <option key={i}>{i}</option>)}</select></label>
          </>}
        </div>
        <div className="sc-body">
          <RuleBuilder query={query} onChange={setQuery} names={names} mode={mode} onMode={setMode} />
          <div className="sc-side">
            <RulePreview def={def} />
            {!isSearch && (includes.length > 0 || excludes.length > 0) && <div className="sc-overrides"><b>Membership overrides</b>
              {includes.map((r) => <div key={"i" + r}><span>＋ {label(r)}</span><button type="button" onClick={() => setIncludes(includes.filter((x) => x !== r))}>Remove</button></div>)}
              {excludes.map((r) => <div key={"e" + r}><span>⊘ {label(r)}</span><button type="button" onClick={() => setExcludes(excludes.filter((x) => x !== r))}>Remove</button></div>)}
              <div className="sc-hint">Exclusion wins if a track is somehow in both lists.</div></div>}
          </div>
        </div>
        {error && <div className="sc-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button className="primary" onClick={() => save(false)}>{existing ? "Save" : isSearch ? "Save search" : "Create Smart Crate"}</button>
          {existing && <button onClick={() => save(true)} title="Create a new one from these rules; the original is left as it was">Save as new</button>}
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export function TemplateGallery({ onPick, onClose }: { onPick: (seed: EditorSeed) => void; onClose: () => void }) {
  const intel = useTrackIntelligenceState();
  const [sel, setSel] = useState(SMART_TEMPLATES[0].id), [filter, setFilter] = useState("");
  const lookup = useMemo(() => (category: string, wanted: string[]) => intel.tags.filter((t) => t.category === category && wanted.some((w) => w.toLowerCase() === t.name.toLowerCase())).map((t) => t.id), [intel.tags]);
  const tpl = SMART_TEMPLATES.find((t) => t.id === sel)!, built = useMemo(() => buildTemplate(tpl, lookup as never), [tpl, lookup]);
  const shown = SMART_TEMPLATES.filter((t) => !filter.trim() || `${t.name} ${t.description}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="modal smart-editor templates" role="dialog" aria-modal="true" aria-label="Smart Crate templates">
        <h2>Smart Crate templates</h2>
        <div className="sc-hint">Templates are editable starting points. Nothing is created until you press Customise &amp; create.</div>
        <div className="tpl-body">
          <div className="tpl-list"><input placeholder="Filter templates…" aria-label="Filter templates" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {TEMPLATE_GROUPS.map((g) => { const items = shown.filter((t) => t.group === g); return items.length ? <div key={g}><div className="tpl-group">{g}</div>{items.map((t) => <button key={t.id} className={`tpl-item${t.id === sel ? " active" : ""}`} onClick={() => setSel(t.id)}><span style={{ color: t.color }}>{t.icon}</span>{t.name}</button>)}</div> : null; })}
            <div className="tpl-group">Not available yet</div>{WITHHELD_TEMPLATES.map((w) => <div key={w.name} className="tpl-withheld" title={w.reason}>{w.name} — {w.reason}</div>)}
          </div>
          <div className="tpl-detail"><h3><span style={{ color: tpl.color }}>{tpl.icon}</span> {tpl.name}</h3><p>{tpl.description}</p>
            {built.missing.map((m, i) => <div key={i} className="sc-warn">⚠ Needs {m.category} tag{m.names.length > 1 ? "s" : ""} “{m.names.join("” or “")}”. Create or import them in the Tag Manager — until then this condition is left out, so edit the rules before relying on it.</div>)}
            <RulePreview def={newSmart(built.query)} rows={6} />
          </div>
        </div>
        <div className="modal-actions"><button className="primary" onClick={() => onPick({ name: tpl.name, description: tpl.description, query: built.query, templateId: tpl.id, color: tpl.color, icon: "⚡" })}>Customise &amp; create…</button><button onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}
