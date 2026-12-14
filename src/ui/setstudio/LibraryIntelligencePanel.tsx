/** Library Intelligence: Analyse Library job, per-track status, derived features and user overrides. */
import { useMemo, useState } from "react";
import { useApp } from "../context";
import { EnergyPill, fmtE, useIntel, useStudio } from "./shared";
import { MOOD_TAGS, type SetTrack } from "../../setstudio/types";
import { openStudio } from "./nav";
import type { IntelStatus } from "../../setstudio/LibraryIntelligence";

const STATUS_LABEL: Record<IntelStatus, string> = { queued: "Queued", analysing: "Analysing audio", deriving: "Deriving", done: "Done", cached: "Up to date", skipped: "Skipped", failed: "Failed", cancelled: "Cancelled" };

export function LibraryIntelligencePanel({ onBack }: { onBack: () => void }) {
  const app = useApp(), job = useIntel(), studio = useStudio(), intel = app.libraryIntel;
  const cov = useMemo(() => intel.coverage(), [intel, studio.revision, job]);
  const [tab, setTab] = useState<"tracks" | "job" | "legacy">(job.running || job.items.length ? "job" : "tracks");
  const [q, setQ] = useState(""), [statusFilter, setStatusFilter] = useState<IntelStatus | "">("");
  const [editing, setEditing] = useState<string | null>(null);
  const pool = useMemo(() => app.setStudio.pool(), [app.setStudio, studio.revision]);
  const tracks = useMemo(() => { const s = q.trim().toLowerCase(); return pool.filter((t) => !s || `${t.title} ${t.artist} ${t.genre ?? ""}`.toLowerCase().includes(s)).slice(0, 400); }, [pool, q]);
  const items = job.items.filter((i) => !statusFilter || i.status === statusFilter);
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  const failed = job.items.filter((i) => i.status === "failed").length;
  return (
    <div className="ss-intel">
      <button className="ss-back" onClick={onBack}>‹ Back</button>
      <header className="ss-title"><h2><span className="ss-bar" />LIBRARY INTELLIGENCE</h2><span className="hint">Analyse once, reuse everywhere: audio is analysed by the same engine the decks use; set features are derived from that cached analysis without decoding again.</span></header>
      <div className="ss-intel-stats">
        <div><b>{cov.local}</b><small>local tracks</small></div>
        <div><b>{cov.analysed}</b><small>audio analysed</small></div>
        <div><b>{cov.intel}</b><small>set features up to date</small></div>
        <div><b>{cov.stale}</b><small>need deriving</small></div>
        <div><b>{cov.overrides}</b><small>with your overrides</small></div>
        {cov.unavailable > 0 && <div className="warn"><b>{cov.unavailable}</b><small>files to reconnect</small></div>}
      </div>
      <div className="ss-intel-actions">
        {!job.running && <button className="ss-primary" onClick={() => { setTab("job"); void intel.analyse(); }} disabled={!cov.local}>✦ Analyse Library</button>}
        {job.running && <button onClick={() => intel.cancel()}>■ Cancel</button>}
        {!job.running && job.resumable > 0 && <button onClick={() => { setTab("job"); void intel.resume(); }}>▶ Resume ({job.resumable} left)</button>}
        {!job.running && failed > 0 && <button onClick={() => { setTab("job"); void intel.retryFailed(); }}>↻ Retry {failed} failed</button>}
        <span className="hint">Skips tracks whose analysis is already cached and current. Never changes your tags, cue points or beat grids. Playback keeps priority.</span>
      </div>
      {(job.running || job.total > 0) && <div className="ss-progress" aria-live="polite">
        <div className="ss-meter big"><i style={{ width: `${pct}%` }} /></div>
        <span>{job.running ? `${job.phase === "audio" ? "Phase A · audio analysis" : "Phase B · set features"} — ${job.current}` : job.lastRun ? `Last run: ${job.lastRun.done} derived · ${job.lastRun.cached} up to date · ${job.lastRun.failed} failed · ${job.lastRun.skipped} skipped${job.lastRun.cancelled ? " · cancelled" : ""}` : ""}</span>
        <b>{job.done}/{job.total}</b>
      </div>}
      <div className="ss-dock-tabs"><button className={tab === "tracks" ? "on" : ""} onClick={() => setTab("tracks")}>Tracks &amp; intelligence</button><button className={tab === "job" ? "on" : ""} onClick={() => setTab("job")}>Job status{job.items.length ? ` (${job.items.length})` : ""}</button><button className={tab === "legacy" ? "on" : ""} onClick={() => setTab("legacy")}>Legacy review</button></div>
      {tab === "job" && <>
        <div className="ss-dock-search"><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as IntelStatus | "")} aria-label="Filter by status"><option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="ss-intel-table" role="table">
          {items.slice(0, 500).map((i) => <div key={i.ref} className="ss-intel-row" role="row"><span className={`ss-st ${i.status}`}>{STATUS_LABEL[i.status]}</span><b>{i.title}</b><small>{i.artist}</small><small className="ss-msgtext">{i.message ?? ""}</small></div>)}
          {!items.length && <p className="ss-empty">No job yet — press Analyse Library.</p>}
        </div>
      </>}
      {tab === "tracks" && <>
        <div className="ss-dock-search"><input className="ss-search wide" placeholder="Search tracks…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tracks" /></div>
        <div className="ss-intel-table" role="table">
          <div className="ss-intel-row head" role="row"><span>Track</span><span>BPM</span><span>Key</span><span>Energy</span><span>Moods (estimated)</span><span>Genre</span><span>Bright · Bass · Vocals</span><span /></div>
          {tracks.map((t) => <TrackIntelRow key={t.ref} t={t} open={editing === t.ref} onToggle={() => setEditing(editing === t.ref ? null : t.ref)} />)}
        </div>
      </>}
      {tab === "legacy" && <LegacyReview revision={studio.revision} />}
    </div>
  );
}

function LegacyReview({ revision }: { revision: number }) {
  const app = useApp(), [message, setMessage] = useState(""), [reviewRevision, setReviewRevision] = useState(0);
  const inventory = useMemo(() => app.legacyIntelligence.inventory(), [app.legacyIntelligence, revision, reviewRevision]);
  const shown = inventory.items;
  const adopt = async (item: (typeof inventory.items)[number]) => {
    if (item.status === "conflicting-manual" && !window.confirm(`Replace the approved Library ${item.field} value with the preserved legacy Set Studio value? The legacy record will remain unchanged.`)) return;
    const ok = await app.legacyIntelligence.adopt(item); setReviewRevision((x)=>x+1); setMessage(ok ? `Adopted legacy ${item.field} through Track Intelligence. The original legacy value was preserved.` : "This item cannot be adopted until its identity or value is resolved.");
  };
  const bulk = inventory.items.filter((x) => x.decision === "pending" && (x.status === "legacy-only" || x.status === "equivalent"));
  return <div className="ss-intel-table">
    <p className="hint">Read-only inventory of old Set Studio overrides. Adoption is explicit and writes only to Track Intelligence; preparation records are never removed or rewritten.</p>
    <div className="ss-intel-stats"><div><b>{inventory.affectedTracks}</b><small>affected tracks</small></div><div><b>{inventory.legacyOnly}</b><small>legacy-only</small></div><div><b>{inventory.conflicting}</b><small>conflicts</small></div><div><b>{inventory.unmapped}</b><small>unmapped</small></div><div><b>{inventory.invalid + inventory.unresolvedIdentity}</b><small>needs identity/value repair</small></div></div>
    <div className="ss-intel-actions"><button disabled={!bulk.length} onClick={() => { if (window.confirm(`Preview: adopt ${bulk.length} equivalent or legacy-only field value(s) in one transaction. Approved conflicting values will not be changed. Cancel now to make no changes.`)) void app.legacyIntelligence.adoptMany(bulk).then((n) => {setReviewRevision((x)=>x+1);setMessage(n?`Adopted ${n} reviewed value(s) transactionally.`:"Nothing was committed; review values and storage status.");}); }}>Preview &amp; adopt safe values…</button><button onClick={() => void app.legacyIntelligence.undoLast().then((ok) => {setReviewRevision((x)=>x+1);setMessage(ok ? "Undid the last adoption transaction." : "Nothing to undo.");})}>Undo last adoption</button>{message && <span className="hint">{message}</span>}</div>
    <div className="ss-intel-row head"><span>Track</span><span>Field</span><span>Library</span><span>Legacy</span><span>Audio</span><span>Status</span><span /></div>
    {shown.slice(0, 500).map((item) => <div className="ss-intel-row" key={item.id}><span className="ss-intel-title"><b>{item.track?.title ?? "Unresolved identity"}</b><small>{item.ref ?? item.refs.join(", ")}</small></span><span>{item.field}</span><span>{item.canonicalValue == null ? "—" : String(Array.isArray(item.canonicalValue) ? item.canonicalValue.join(", ") : item.canonicalValue)}</span><span>{String(Array.isArray(item.legacyValue) ? item.legacyValue.join(", ") : item.legacyValue)}</span><span>{item.audioValue == null ? "—" : String(Array.isArray(item.audioValue) ? item.audioValue.join(", ") : item.audioValue)}</span><span className={item.status.includes("conflict") || item.status.includes("invalid") || item.status.includes("unresolved") ? "warn" : "hint"}>{item.status}<small>{item.decisionStale ? " · previous decision stale" : item.decision !== "pending" ? ` · ${item.decision}` : ""}</small></span><span><button className="tiny primary" disabled={!item.ref || item.status === "invalid-legacy" || item.status === "unresolved-identity"} onClick={() => void adopt(item)}>Adopt</button>{item.canonicalValue != null && <button className="tiny" onClick={() => void app.legacyIntelligence.decide(item,"canonical-retained").then(()=>setReviewRevision(x=>x+1))}>Keep Library</button>}<button className="tiny" onClick={() => void app.legacyIntelligence.decide(item,"deferred").then(()=>setReviewRevision(x=>x+1))}>Review later</button></span></div>)}
    {!shown.length && <p className="ss-empty">No legacy overrides need review.</p>}
  </div>;
}

function TrackIntelRow({ t, open, onToggle }: { t: SetTrack; open: boolean; onToggle: () => void }) {
  const app = useApp();
  const rec = t.trackId ? app.preparation.get(t.trackId) : undefined, intel = rec?.intel, ov = rec?.setOverrides, resolved = app.resolvedIntelligence.resolve(t.ref);
  const unsupported = intel ? Object.entries(intel.unsupported).map(([k, v]) => `${k}: ${v}`).join("\n") : "";
  const [energy, setEnergy] = useState(resolved.energy.manual.value?.toString() ?? ""), [moods, setMoods] = useState<string[]>(resolved.moods.origin === "user-approved" ? resolved.moods.value ?? [] : []), [genre, setGenre] = useState(resolved.genre.origin === "user-approved" ? resolved.genre.value ?? "" : ""), [sub, setSub] = useState(resolved.subgenres.origin === "user-approved" ? resolved.subgenres.value?.[0] ?? "" : "");
  const pct = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `${Math.round(x * 100)}`);
  const saveCanonical = async () => {
    const store = app.trackIntelligence, state = store.getState(), current = store.get(t.ref);
    const wanted = [
      ...moods.map((name) => ({ category: "mood" as const, name })),
      ...(sub.trim() ? [{ category: "subgenre" as const, name: sub.trim() }] : []),
    ];
    const ids: string[] = [];
    for (const item of wanted) {
      const found = state.tags.find((tag) => tag.category === item.category && tag.name.localeCompare(item.name, undefined, { sensitivity: "accent" }) === 0);
      ids.push((found ?? await store.createTag(item.category, item.name)).id);
    }
    const replace = [...current.tagIds.filter((id) => !state.tags.some((tag) => tag.id === id && (tag.category === "mood" || tag.category === "subgenre"))), ...ids];
    await store.update(t.ref, { energy: energy ? Math.max(1, Math.min(10, Math.round(Number(energy)))) : null, genre: genre.trim() || null, replaceTagIds: replace });
    onToggle();
  };
  return (
    <>
      <div className={`ss-intel-row${!t.analysed ? " dim" : ""}`} role="row">
        <span className="ss-intel-title"><b>{t.title}</b><small>{t.artist}</small></span>
        <span className="mono">{t.bpm?.toFixed(1) ?? "—"}</span>
        <span className="ss-key">{t.camelot ?? "—"}</span>
        <span title={intel ? `Set energy ${fmtE(intel.energy)} (confidence ${pct(intel.energyConfidence)}%) · audio estimate ${fmtE(rec?.energy)}${ov?.energy !== undefined ? ` · legacy Set Studio override ${ov.energy}` : ""}` : t.analysed ? "Set features not derived yet" : "Not analysed"}><EnergyPill value={t.energy} />{t.energySource === "manual" && <small className="ss-ov">Library</small>}{t.energySource === "legacy-override" && <small className="warn"> legacy</small>}{app.resolvedIntelligence.resolve(t.ref).energy.effective.conflict?.kind === "conflicting-manual" && <small className="warn"> conflict</small>}</span>
        <span className="ss-moods">{t.moods.map((m) => <i key={m}>{m}</i>)}{ov?.moods && <small className="ss-ov">yours</small>}</span>
        <span>{t.subgenre ? `${t.genre} / ${t.subgenre}` : t.genre ?? "—"}</span>
        <span className="mono" title={unsupported || undefined}>{pct(intel?.brightness)} · {pct(intel?.bassIntensity)} · {intel?.vocalPresence === null || !intel ? <span title="Needs STEMS separation">n/a</span> : pct(intel.vocalPresence)}</span>
        <span><button className="tiny" onClick={onToggle} disabled={!t.trackId} title={t.trackId ? "Edit energy, moods and genre" : "Analyse this track first"}>✎</button><button className="tiny" disabled={!t.analysed} onClick={() => openStudio({ tab: "autocue", ref: t.ref })} title="Auto Cue: suggested hot cues">✦</button></span>
      </div>
      {open && t.trackId && <div className="ss-override" role="row">
        <label>Energy <input type="number" min={1} max={10} step={0.1} value={energy} placeholder={fmtE(intel?.energy ?? rec?.energy)} onChange={(e) => setEnergy(e.target.value)} /></label>
        <label>Genre <input value={genre} placeholder={t.genre ?? ""} onChange={(e) => setGenre(e.target.value)} /></label>
        <label>Sub-genre <input value={sub} placeholder={t.subgenre ?? ""} onChange={(e) => setSub(e.target.value)} /></label>
        <span className="ss-mood-pick">{MOOD_TAGS.map((m) => <button key={m} className={`tiny${moods.includes(m) ? " on" : ""}`} onClick={() => setMoods(moods.includes(m) ? moods.filter((x) => x !== m) : [...moods, m])}>{m}</button>)}</span>
        <button className="primary" onClick={() => void saveCanonical()}>Save to Track Intelligence</button>
        {ov && <button onClick={() => { app.libraryIntel.setOverrides(t.trackId!, null); onToggle(); }}>Clear legacy override</button>}
        <span className="hint">New manual values are saved in Track Intelligence. Audio estimates and legacy Set Studio values stay separate.</span>
      </div>}
    </>
  );
}
