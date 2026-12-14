/** AI Review Centre (field-by-field accept / edit / reject, bulk review, undo) and the Family Review queue. */
import { useMemo, useRef, useState } from "react";
import { GENRES, TRACK_VERSIONS, type TagCategory } from "../../library/TrackIntelligenceStore";
import { FIELD_LABEL, STRENGTH_RANK, type EvidenceSource, type Strength, type SuggestionItem } from "../../library/assistant/types";
import { filterTracks } from "../../library/query/evaluate";
import { emptyQuery } from "../../library/query/model";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { ArtTile } from "../ArtTile";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { useAssistantRevision, useAssistantService, type AssistantTab } from "./assistantHooks";
import { StrengthBadge } from "./AssistantCommon";
import { useQueryContext } from "./smartHooks";

const SOURCE_LABEL: Record<EvidenceSource, string> = { embedded: "File metadata", analysis: "Audio analysis", heuristic: "Simple heuristic", ai: "AI provider", enrichment: "External metadata", preference: "Your preferences" };
const CATEGORIES = [["all", "All fields"], ["core", "Core (genre, year, energy, version)"], ["performance", "Performance ratings"], ["tags", "Tags"], ["content", "Content"]] as const;
const catOf = (f: string) => (["genre", "year", "energy", "trackVersion"].includes(f) ? "core" : ["danceability", "familiarity", "singalong"].includes(f) ? "performance" : f.startsWith("tag:") ? "tags" : "content");
const key = (ref: string, id: string) => `${ref}\u0000${id}`;
const ROW = 34;

interface Filters { category: string; strength: "all" | Strength | "weak"; source: "all" | EvidenceSource; conflictsOnly: boolean; missingOnly: boolean; job: string; scope: string; when: "all" | "today" | "week" }
const NO_FILTER: Filters = { category: "all", strength: "all", source: "all", conflictsOnly: false, missingOnly: false, job: "all", scope: "all", when: "all" };

export function AssistantReview({ onTab }: { onTab: (t: AssistantTab) => void }) {
  const a = useAssistantService(), { tracks } = useLibraryState(), ctx = useQueryContext(), { collections } = useCollections(), { playlists } = usePlaylists();
  useTrackIntelligenceState(); const rev = useAssistantRevision();
  const [f, setF] = useState<Filters>(NO_FILTER), [sel, setSel] = useState<string | null>(null), [checked, setChecked] = useState<Set<string>>(new Set()), [scrollTop, setScrollTop] = useState(0);
  const [confirm, setConfirm] = useState<null | { kind: "accept" | "reject"; entries: { ref: string; itemId: string }[]; tracks: number; fields: number }>(null);
  const [notice, setNotice] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const all = useMemo(() => a.suggestions.items("pending"), [a, rev]);
  const scopeRefs = useMemo(() => (f.scope === "all" ? null : ctx.members(f.scope) ?? new Set<string>()), [f.scope, ctx]);
  const jobs = a.jobs.list();
  const passes = (it: SuggestionItem, ref: string): boolean => {
    if (f.category !== "all" && catOf(it.field) !== f.category) return false;
    if (f.strength === "weak" ? STRENGTH_RANK[it.strength] > 2 : f.strength !== "all" && it.strength !== f.strength) return false;
    if (f.source !== "all" && it.source !== f.source) return false;
    if (f.conflictsOnly && !(it.conflict || it.strength === "conflicting")) return false;
    if (f.missingOnly && it.current !== null && it.kind === "scalar") return false;
    if (f.job !== "all" && it.jobId !== f.job) return false;
    if (scopeRefs && !scopeRefs.has(ref)) return false;
    if (f.when === "today" && it.createdAt < Date.now() - 86_400_000) return false;
    if (f.when === "week" && it.createdAt < Date.now() - 7 * 86_400_000) return false;
    return true;
  };
  const filtered = useMemo(() => all.filter(({ doc, item }) => passes(item, doc.ref)), [all, f, scopeRefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const byTrack = useMemo(() => { const m = new Map<string, SuggestionItem[]>(); for (const { doc, item } of filtered) (m.get(doc.ref) ?? m.set(doc.ref, []).get(doc.ref)!).push(item); return [...m.entries()]; }, [filtered]);
  const titles = useMemo(() => new Map(tracks.map((t) => [t.ref, t])), [tracks]);
  const ordered = useMemo(() => byTrack.sort((x, y) => (titles.get(x[0])?.artist ?? "").localeCompare(titles.get(y[0])?.artist ?? "") || (titles.get(x[0])?.title ?? "").localeCompare(titles.get(y[0])?.title ?? "")), [byTrack, titles]);
  const current = sel && ordered.find(([r]) => r === sel) ? sel : ordered[0]?.[0] ?? null;
  const idx = ordered.findIndex(([r]) => r === current);
  const items = current ? ordered[idx]?.[1] ?? [] : [];
  const first = Math.max(0, Math.floor(scrollTop / ROW) - 3), shown = ordered.slice(first, first + 28);

  const toggle = (k: string) => setChecked((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const entriesFor = (src: { ref: string; item: SuggestionItem }[]) => src.map(({ ref, item }) => ({ ref, itemId: item.id }));
  const chosen = filtered.filter(({ doc, item }) => checked.has(key(doc.ref, item.id))).map(({ doc, item }) => ({ ref: doc.ref, item }));
  const askBulk = (kind: "accept" | "reject", src: { ref: string; item: SuggestionItem }[]) => { if (!src.length) return; setConfirm({ kind, entries: entriesFor(src), tracks: new Set(src.map((s) => s.ref)).size, fields: src.length }); };
  const runBulk = async () => {
    if (!confirm) return;
    if (confirm.kind === "reject") { a.suggestions.rejectMany(confirm.entries); setNotice(`Rejected ${confirm.fields} suggestions on ${confirm.tracks} tracks. They will not come back unless the evidence changes.`); }
    else { const r = await a.suggestions.acceptMany(confirm.entries); setNotice(`Accepted ${r.accepted} on ${r.tracks} tracks.${r.protectedSkipped ? ` ${r.protectedSkipped} skipped because you set that value yourself.` : ""}${r.newTagSkipped ? ` ${r.newTagSkipped} new-tag suggestions skipped — approve those individually.` : ""}${r.invalid ? ` ${r.invalid} invalid.` : ""}`); }
    setChecked(new Set()); setConfirm(null);
  };

  const decided = useMemo(() => a.suggestions.items().filter((x) => (x.item.status === "accepted" || x.item.status === "edited") && x.item.undo).sort((p, q) => (q.item.decidedAt ?? 0) - (p.item.decidedAt ?? 0)).slice(0, 12), [a, rev]);
  const stats = { pending: all.length, tracks: new Set(all.map((x) => x.doc.ref)).size };
  const go = (d: number) => { const n = ordered[Math.max(0, Math.min(ordered.length - 1, idx + d))]; if (n) { setSel(n[0]); box.current?.scrollTo({ top: Math.max(0, (idx + d) * ROW - 100) }); } };

  if (!stats.pending) return <div className="ai-card ai-emptyreview"><h3>Nothing to review</h3><p className="hint">There are no waiting suggestions. Run an analysis to generate some — nothing changes in your library until you accept it.</p><button className="primary lib-tool" onClick={() => onTab("analyse")}>Analyse tracks…</button>{decided.length > 0 && <Decided decided={decided} />}</div>;

  return (
    <div className="ai-review">
      <section className="ai-card ai-filters" aria-label="Review filters">
        <div className="ai-filterrow">
          <label>Category<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Evidence<select value={f.strength} onChange={(e) => setF({ ...f, strength: e.target.value as Filters["strength"] })}><option value="all">Any</option><option value="strong">Strong</option><option value="moderate">Moderate</option><option value="weak">Limited or weaker</option><option value="conflicting">Conflicting</option></select></label>
          <label>Source<select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as Filters["source"] })}><option value="all">Any</option>{(Object.keys(SOURCE_LABEL) as EvidenceSource[]).filter((s) => s !== "enrichment").map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select></label>
          <label>In<select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="all">Whole library</option>{collections.filter((c) => c.kind === "crate" && c.smart?.placement !== "search").map((c) => <option key={c.id} value={c.id}>{c.smart ? "⚡ " : "▣ "}{c.name}</option>)}{playlists.map((p) => <option key={p.id} value={p.id}>▤ {p.name}</option>)}</select></label>
          <label>Job<select value={f.job} onChange={(e) => setF({ ...f, job: e.target.value })}><option value="all">Any</option>{jobs.map((j) => <option key={j.id} value={j.id}>{new Date(j.createdAt).toLocaleDateString()} · {j.config.scopeLabel || j.id.slice(-4)}</option>)}</select></label>
          <label>Generated<select value={f.when} onChange={(e) => setF({ ...f, when: e.target.value as Filters["when"] })}><option value="all">Any time</option><option value="today">Last 24 hours</option><option value="week">Last 7 days</option></select></label>
          <label className="ai-check"><input type="checkbox" checked={f.conflictsOnly} onChange={(e) => setF({ ...f, conflictsOnly: e.target.checked })} /> Conflicts only</label>
          <label className="ai-check"><input type="checkbox" checked={f.missingOnly} onChange={(e) => setF({ ...f, missingOnly: e.target.checked })} /> Missing fields only</label>
          <button className="lib-tool" onClick={() => setF(NO_FILTER)}>Clear</button>
        </div>
        <div className="ai-bulkbar" role="toolbar" aria-label="Bulk review">
          <span><b>{filtered.length.toLocaleString()}</b> suggestions on <b>{ordered.length.toLocaleString()}</b> tracks match{stats.pending !== filtered.length ? ` (of ${stats.pending.toLocaleString()})` : ""}</span>
          <button className="lib-tool" disabled={!chosen.length} onClick={() => askBulk("accept", chosen)}>Accept checked ({chosen.length})</button>
          <button className="lib-tool" disabled={!chosen.length} onClick={() => askBulk("reject", chosen)}>Reject checked</button>
          <button className="lib-tool" disabled={!filtered.length} onClick={() => askBulk("accept", filtered.map(({ doc, item }) => ({ ref: doc.ref, item })))}>Accept all matching…</button>
          <button className="lib-tool" disabled={!filtered.length} onClick={() => askBulk("reject", filtered.map(({ doc, item }) => ({ ref: doc.ref, item })))}>Reject all matching…</button>
        </div>
        {notice && <div className="ai-notice" role="status">{notice} <button className="lib-tool" onClick={() => setNotice("")}>OK</button></div>}
      </section>

      <div className="ai-split">
        <div className="ai-tracks" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} role="listbox" aria-label="Tracks with suggestions" tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); go(1); } else if (e.key === "ArrowUp") { e.preventDefault(); go(-1); } }}>
          <div style={{ height: ordered.length * ROW, position: "relative" }}>
            {shown.map(([ref, its], i) => { const t = titles.get(ref); return (
              <div key={ref} role="option" aria-selected={ref === current} className={`ai-trackrow${ref === current ? " on" : ""}`} style={{ position: "absolute", top: (first + i) * ROW, height: ROW, left: 0, right: 0 }} onClick={() => setSel(ref)}>
                {t && <ArtTile track={t} size={22} />}<span className="ai-ttl">{t?.title ?? "(track removed)"}<small>{t?.artist}</small></span><span className="ai-cnt">{its.length}</span></div>); })}
          </div>
        </div>

        <div className="ai-detail" aria-label="Suggestions for the selected track">
          {current && <TrackDetail ref0={current} items={items} onNav={go} pos={`${idx + 1} of ${ordered.length.toLocaleString()}`} checked={checked} onToggle={toggle} onDone={() => undefined} />}
        </div>
      </div>
      <Decided decided={decided} />

      {confirm && <div className="modal-backdrop"><section className="modal ai-consent" role="dialog" aria-modal="true" aria-label="Confirm bulk review">
        <h2>{confirm.kind === "accept" ? "Accept" : "Reject"} {confirm.fields.toLocaleString()} suggestions?</h2>
        <p>This affects <b>{confirm.tracks.toLocaleString()}</b> tracks and <b>{confirm.fields.toLocaleString()}</b> fields.</p>
        {confirm.kind === "accept" ? <ul><li>Values you set or verified yourself are never replaced in bulk.</li><li>Suggestions that would create a brand-new tag are skipped — approve those one at a time.</li><li>Family suitability is never changed.</li><li>You can undo accepted items from “Recently accepted” below.</li></ul>
          : <ul><li>Rejected suggestions are remembered and will not come back unless the track’s evidence changes or you ask for reanalysis.</li></ul>}
        <div className="modal-actions"><button className="primary" onClick={() => void runBulk()}>{confirm.kind === "accept" ? "Accept" : "Reject"}</button><button onClick={() => setConfirm(null)}>Cancel</button></div>
      </section></div>}
    </div>
  );
}

function Decided({ decided }: { decided: { doc: { ref: string }; item: SuggestionItem }[] }) {
  const a = useAssistantService(), app = useApp();
  if (!decided.length) return null;
  return <details className="ai-card ai-decided"><summary>Recently accepted ({decided.length}) — undo restores the earlier value</summary>
    {decided.map(({ doc, item }) => <div className="ai-oldjob" key={doc.ref + item.id}><span>{app.library.getByRef(doc.ref)?.title ?? "Track"} · {FIELD_LABEL[item.field] ?? item.field} → <b>{String(item.appliedValue ?? item.suggested)}</b></span><button className="lib-tool" onClick={() => void a.suggestions.undo(doc.ref, item.id)}>Undo</button></div>)}</details>;
}

function TrackDetail({ ref0: ref, items, onNav, pos, checked, onToggle, onDone }: { ref0: string; items: SuggestionItem[]; onNav: (d: number) => void; pos: string; checked: Set<string>; onToggle: (k: string) => void; onDone: () => void }) {
  const app = useApp(), a = useAssistantService(), t = app.library.getByRef(ref), [msg, setMsg] = useState("");
  const [previewErr, setPreviewErr] = useState("");
  if (!t) return <p className="hint">This track is no longer in the library.</p>;
  return (
    <div className="ai-track">
      <header className="ai-trackhead"><ArtTile track={t} size={64} />
        <div><h3>{t.title}</h3><p>{t.artist}{t.album ? ` · ${t.album}` : ""}</p><p className="hint">{[t.year, t.genre, t.bpm ? `${Math.round(t.bpm)} BPM` : null, t.camelot ?? t.key].filter(Boolean).join(" · ") || "No file metadata"}</p></div>
        <div className="ai-navbtns"><button className="lib-tool" onClick={() => { setPreviewErr(""); void app.preview.toggle(t).catch((e: unknown) => setPreviewErr(e instanceof Error ? e.message : String(e))); }} title="Audition in the headphones (needs a 4-output controller)">🎧 Preview</button>
          <button className="lib-tool" onClick={() => onNav(-1)}>‹ Previous</button><span className="hint">{pos}</span><button className="lib-tool" onClick={() => onNav(1)}>Next ›</button></div>
      </header>
      {previewErr && <p className="hint warn">{previewErr}</p>}{msg && <p className="ai-notice" role="status">{msg}</p>}
      <div className="ai-items">
        {items.map((it) => <ItemRow key={it.id} refId={ref} it={it} checked={checked.has(key(ref, it.id))} onToggle={() => onToggle(key(ref, it.id))} say={setMsg} onDone={onDone} />)}
        {!items.length && <p className="hint">No suggestions on this track match the filters.</p>}
      </div>
      <div className="ai-btnrow"><button className="lib-tool" onClick={() => { for (const it of items) a.suggestions.skip(ref, it.id); onNav(1); }}>Skip this track</button><button className="lib-tool" onClick={() => { for (const it of items) a.suggestions.reject(ref, it.id); onNav(1); }}>Reject all for this track</button></div>
    </div>
  );
}

function ItemRow({ refId: ref, it, checked, onToggle, say, onDone }: { refId: string; it: SuggestionItem; checked: boolean; onToggle: () => void; say: (m: string) => void; onDone: () => void }) {
  const a = useAssistantService(), intel = useTrackIntelligenceState();
  const [editing, setEditing] = useState(false), [val, setVal] = useState(String(it.suggested ?? ""));
  const tagsInCat = intel.tags.filter((tg) => tg.category === (it.tagCategory as TagCategory));
  const accept = async (opts: { value?: string | number; tagName?: string; replaceProtected?: boolean } = {}) => {
    const r = await a.suggestions.accept(ref, it.id, opts);
    if (!r.ok) say(r.message); else { say(""); onDone(); setEditing(false); }
  };
  const isNew = it.kind === "tag" && !it.tagId;
  const numeric = ["energy", "danceability", "familiarity", "singalong", "year"].includes(it.field);
  return (
    <div className={`ai-item${it.conflict ? " conflict" : ""}${it.protectedValue ? " protected" : ""}`}>
      <label className="ai-itemhead"><input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${FIELD_LABEL[it.field] ?? it.field}`} /> <b>{FIELD_LABEL[it.field] ?? it.field}</b>
        <StrengthBadge strength={it.strength} /><span className="ai-src">{it.deterministic ? "Rule-based · " : ""}{SOURCE_LABEL[it.source]}</span>{it.protectedValue && <span className="ai-lock" title="You set this value yourself">🔒 yours</span>}</label>
      <div className="ai-values">
        <span className="ai-cur" title="Current value">{it.kind === "tag" ? "adds tag" : it.current === null ? "— empty —" : String(it.current)}</span><span aria-hidden>→</span>
        {editing ? (it.kind === "tag" ? <select value={val} onChange={(e) => setVal(e.target.value)}>{tagsInCat.map((tg) => <option key={tg.id}>{tg.name}</option>)}<option value="">New tag…</option></select>
          : it.field === "genre" ? <select value={val} onChange={(e) => setVal(e.target.value)}>{[...new Set([val, ...GENRES])].map((g) => <option key={g}>{g}</option>)}</select>
          : it.field === "trackVersion" ? <select value={val} onChange={(e) => setVal(e.target.value)}>{TRACK_VERSIONS.map((g) => <option key={g}>{g}</option>)}</select>
          : it.field === "contentStatus" ? <select value={val} onChange={(e) => setVal(e.target.value)}><option>clean</option><option>explicit</option></select>
          : <input autoFocus type={numeric ? "number" : "text"} min={it.field === "year" ? 1900 : 1} max={it.field === "year" ? 2100 : 10} value={val} onChange={(e) => setVal(e.target.value)} aria-label="Edited value" />)
          : <b className="ai-sug">{isNew ? `New tag “${it.newTagName}”` : String(it.suggested)}</b>}
      </div>
      <p className="ai-expl">{it.explanation}</p>
      <details><summary>Evidence</summary><ul>{it.evidence.map((e, i) => <li key={i}>{e}</li>)}<li className="hint">Produced by {it.model} on {new Date(it.createdAt).toLocaleString()}</li></ul></details>
      <div className="ai-itembtns">
        {editing ? <><button className="primary lib-tool" onClick={() => void accept(it.kind === "tag" ? { tagName: val || undefined } : { value: numeric ? Number(val) : val })}>Save and accept</button><button className="lib-tool" onClick={() => setEditing(false)}>Cancel</button></> : <>
          {it.kind === "advice" ? <button className="primary lib-tool" onClick={() => void accept()} title="Flags the track as needing review. Does not approve anything.">Flag for my review</button>
            : it.protectedValue ? <button className="lib-tool" onClick={() => { if (window.confirm(`Replace the value you set (${String(it.current)}) with ${String(it.suggested)}?`)) void accept({ replaceProtected: true }); }}>Replace my value</button>
            : <button className="primary lib-tool" onClick={() => void accept()}>{isNew ? "Create tag and accept" : "Accept"}</button>}
          {it.kind !== "advice" && <button className="lib-tool" onClick={() => { setVal(String(it.kind === "tag" ? (it.suggested ?? "") : it.suggested)); setEditing(true); }}>Edit…</button>}
          <button className="lib-tool" onClick={() => a.suggestions.reject(ref, it.id)}>Reject</button><button className="lib-tool" onClick={() => a.suggestions.skip(ref, it.id)}>Skip</button></>}
      </div>
    </div>
  );
}

/** Family review queue. Family suitability is only ever set here (or in the track editor) by an explicit click from you. */
export function AssistantFamily() {
  const a = useAssistantService(), app = useApp(), { tracks } = useLibraryState(), ctx = useQueryContext(), intel = useTrackIntelligenceState();
  useAssistantRevision();
  const [onlyFlagged, setOnlyFlagged] = useState(false), [page, setPage] = useState(0);
  const queue = useMemo(() => filterTracks({ ...emptyQuery(), conditions: [{ field: "familySuitability", operator: "equals", value: "unreviewed" }, { field: "contentStatus", operator: "notEquals", value: "explicit" }] }, tracks, ctx), [tracks, ctx, intel.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const unreviewedTotal = useMemo(() => filterTracks({ ...emptyQuery(), conditions: [{ field: "familySuitability", operator: "equals", value: "unreviewed" }] }, tracks, ctx).length, [tracks, ctx, intel.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const advice = useMemo(() => new Map(a.suggestions.items("pending").filter((x) => x.item.field === "familyAdvice").map((x) => [x.doc.ref, x.item])), [a, intel.revision, a.suggestions.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = onlyFlagged ? queue.filter((t) => advice.has(t.ref) || intel.records[t.ref]?.reviewStatus === "needs-review") : queue;
  const rows = list.slice(page * 25, page * 25 + 25);
  const decide = (ref: string, v: "approved" | "unsuitable") => void app.trackIntelligence.update(ref, { familySuitability: v, reviewStatus: "reviewed", verified: true });
  return (
    <div className="ai-family">
      <section className="ai-card"><h3>Family review</h3>
        <p className="hint">Family suitability is <b>never</b> assumed, inferred from a title, or approved by the assistant. A “clean edit” label does not prove the audio is clean, and versions of a song differ. Approve a track only once <i>you</i> have checked the version you will play. Tracks labelled explicit are left out of this queue.</p>
        <p><b>{queue.length.toLocaleString()}</b> tracks need a decision{unreviewedTotal !== queue.length ? ` (${(unreviewedTotal - queue.length).toLocaleString()} more are marked explicit)` : ""}.</p>
        <label className="ai-check"><input type="checkbox" checked={onlyFlagged} onChange={(e) => { setOnlyFlagged(e.target.checked); setPage(0); }} /> Only tracks flagged for review</label></section>
      <section className="ai-card">
        {rows.map((t) => { const r = intel.records[t.ref], adv = advice.get(t.ref); return (
          <div className="ai-famrow" key={t.ref}><ArtTile track={t} size={36} />
            <div className="ai-famtext"><b>{t.title}</b><span>{t.artist}</span><span className="hint">content: {r?.contentStatus ?? "unverified"}{t.genre ? ` · ${t.genre}` : ""}{adv ? ` · ⚑ ${String(adv.suggested)}` : ""}</span></div>
            <span className="ai-itembtns">
              <button className="lib-tool" onClick={() => { void app.preview.toggle(t).catch(() => undefined); }} title="Audition in the headphones">🎧</button>
              <button className="primary lib-tool" onClick={() => decide(t.ref, "approved")} title="I have checked this version and it is suitable for family events">Approve for family</button>
              <button className="lib-tool" onClick={() => decide(t.ref, "unsuitable")}>Not suitable</button></span></div>); })}
        {!rows.length && <p className="hint">{queue.length ? "No flagged tracks." : "Every non-explicit track has a family decision. Well done."}</p>}
        {list.length > 25 && <div className="ai-btnrow"><button className="lib-tool" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button><span className="hint">{page * 25 + 1}–{Math.min(list.length, page * 25 + 25)} of {list.length.toLocaleString()}</span><button className="lib-tool" disabled={(page + 1) * 25 >= list.length} onClick={() => setPage(page + 1)}>Next ›</button></div>}
      </section>
    </div>
  );
}
