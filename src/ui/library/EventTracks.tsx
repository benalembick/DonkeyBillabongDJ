/**
 * Event Tracks: stages, candidate pools (dynamic / snapshot), candidates with eligibility, the shared library browser scoped to an event view,
 * must-play / do-not-play lists, and the explicit hand-offs (Preparation Queue, playlist, crate, AI Set Studio).
 * Hand-offs never play, load a deck or touch a running Auto DJ; the Preparation Queue is refused while Auto DJ runs from it.
 */
import { useMemo, useState } from "react";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { draggedRefs, TRACK_REFS, useAutoDJ, usePlaylists } from "../PlaylistPanel";
import { findPreparationQueue, PREPARATION_QUEUE_NAME, queueEditLocked } from "../../library/preparationQueue";
import { explainCandidate, effectiveEnergy, type Candidate, type StageResult } from "../../library/events/pools";
import { fmt } from "../../library/events/readiness";
import type { EventDoc, Pool, PoolRole, Stage } from "../../library/events/types";
import { setLibraryPrefs } from "./libraryPrefs";
import { TrackBrowser } from "./TrackBrowser";
import { useEvents, useStageResults } from "./eventHooks";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { useSets } from "../setstudio/shared";
import { openStudio } from "../setstudio/nav";

type View = "eligible" | "all" | "selected" | "locked" | "excluded" | "conflicts" | "must-play" | "backup" | "unknown-energy" | "family" | "review" | "missing" | "analysis" | "library";
const VIEWS: { id: View; label: string }[] = [
  { id: "eligible", label: "Eligible candidates" }, { id: "all", label: "All candidates (incl. ineligible)" }, { id: "selected", label: "Selected tracks" }, { id: "locked", label: "Locked tracks" },
  { id: "must-play", label: "Must-play" }, { id: "backup", label: "Backup music" }, { id: "conflicts", label: "Conflicts (ineligible but chosen)" }, { id: "excluded", label: "Excluded from this stage" },
  { id: "family", label: "Needs family review" }, { id: "review", label: "Needs metadata review" }, { id: "unknown-energy", label: "Unknown energy" }, { id: "analysis", label: "Needs analysis" }, { id: "missing", label: "Missing / unavailable" }, { id: "library", label: "Entire library" },
];

export function EventTracks({ event, stageId, view, onStage }: { event: EventDoc; stageId: string | null; view: string | null; onStage: (id: string | null) => void }) {
  const ev = useEvents(), results = useStageResults(event.id);
  const sel = event.stages.find((s) => s.id === stageId) ?? event.stages.find((s) => s.kind === "music") ?? event.stages[0] ?? null;
  const [msg, setMsg] = useState<string | null>(null);
  const res = results.find((r) => r.stage.id === sel?.id);
  const drop = (stage: Stage) => (e: React.DragEvent) => {
    e.preventDefault(); const refs = draggedRefs(e.dataTransfer); if (!refs.length) return;
    ev.setStageTracks(event.id, stage.id, "selected", refs, true);
    const bad = refs.map((r) => ({ r, w: ev.eligibility(event.id, r) })).filter((x) => x.w.length);
    setMsg(bad.length ? `Added ${refs.length} to “${stage.name}”, but ${bad.length} ${bad.length === 1 ? "is" : "are"} not eligible: ${bad[0]!.w[0]}. ${bad.length === 1 ? "It stays" : "They stay"} excluded until resolved.` : `Added ${refs.length} track${refs.length === 1 ? "" : "s"} to “${stage.name}”.`);
  };
  return <div className="ev-tracks">
    <nav className="ev-stagelist" aria-label="Stages">
      <button className={`ev-stagebtn${!sel ? " on" : ""}`} onClick={() => onStage(null)} disabled={!event.stages.length}>Whole event</button>
      {event.stages.map((s) => { const r = results.find((x) => x.stage.id === s.id);
        return <button key={s.id} className={`ev-stagebtn${sel?.id === s.id ? " on" : ""}`} style={{ borderLeftColor: s.color }} onClick={() => onStage(s.id)} onDragOver={(e) => { if (e.dataTransfer.types.includes(TRACK_REFS)) e.preventDefault(); }} onDrop={drop(s)} title="Drop tracks here to select them for this stage">
          <span>{s.icon} {s.name}</span><span className="hint">{s.kind === "music" ? `${r?.primary.length ?? 0}${s.suggestedCount ? ` / ${s.suggestedCount}` : ""} tracks` : s.kind} · E{s.energy.min}–{s.energy.max}</span></button>; })}
      {!event.stages.length && <p className="hint">No stages yet — add them in Energy Journey.</p>}
    </nav>
    <div className="ev-stagemain">
      {msg && <div className="ev-note" role="status">{msg} <button className="tiny" onClick={() => setMsg(null)}>×</button></div>}
      {sel && res ? <StageWorkspace key={sel.id} event={event} stage={sel} res={res} initialView={(view as View) || "eligible"} setMsg={setMsg} /> : <p className="ev-empty">Add a stage in the Energy Journey tab to start choosing music.</p>}
      <EventPools event={event} />
      <Lists event={event} setMsg={setMsg} />
    </div>
  </div>;
}

// ── a single stage ──────────────────────────────────────────────────────────
function StageWorkspace({ event, stage, res, initialView, setMsg }: { event: EventDoc; stage: Stage; res: StageResult; initialView: View; setMsg: (m: string | null) => void }) {
  const app = useApp(), ev = useEvents(), { tracks } = useLibraryState(), intel = useTrackIntelligenceState(), auto = useAutoDJ(), playlists = usePlaylists(), sets = useSets();
  const [view, setView] = useState<View>(initialView), [browse, setBrowse] = useState(false), [picked, setPicked] = useState<string[]>([]), [why, setWhy] = useState<string | null>(null), [q, setQ] = useState("");
  const byRef = useMemo(() => new Map(tracks.map((t) => [t.ref, t])), [tracks]);
  const rows = useMemo<Candidate[]>(() => {
    const c = res.candidates;
    switch (view) {
      case "eligible": return res.eligible;
      case "all": return c;
      case "selected": return c.filter((x) => x.selected);
      case "locked": return c.filter((x) => x.locked);
      case "must-play": return c.filter((x) => x.mustPlay);
      case "backup": return res.backup;
      case "conflicts": return c.filter((x) => x.conflict);
      case "family": return c.filter((x) => x.reasons.some((r) => r.code === "family-unreviewed") || (intel.records[x.ref]?.familySuitability ?? "unreviewed") === "unreviewed");
      case "review": return c.filter((x) => intel.records[x.ref]?.reviewStatus === "needs-review");
      case "unknown-energy": return c.filter((x) => x.energyFit === "unknown");
      case "analysis": return c.filter((x) => x.track && (x.track.bpm == null || x.track.key == null));
      case "missing": return c.filter((x) => !x.track || x.track.unavailableReason);
      case "excluded": return res.excludedRefs.map((ref) => ({ ref, track: byRef.get(ref) ?? null, reasons: [], eligible: true, sources: [], locked: false, selected: false, mustPlay: false, energy: effectiveEnergy(byRef.get(ref) ?? null, intel.records[ref]), energyFit: "unknown" as const, score: 0, warnings: [], conflict: false }));
      default: return [];
    }
  }, [view, res, byRef, intel]);
  const refs = browse ? (view === "library" ? tracks.map((t) => t.ref) : rows.map((r) => r.ref)) : [];
  const scope = useMemo(() => ({ kind: "refs" as const, key: `${event.id}:${stage.id}:${view}:${refs.length}:${res.eligible.length}`, label: stage.name, refs }), [event.id, stage.id, view, refs.length, res.eligible.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const flag = (list: "selected" | "locked" | "excluded", on: boolean, which = picked) => { ev.setStageTracks(event.id, stage.id, list, which, on); };
  const ok = (r: string) => res.candidates.find((c) => c.ref === r)?.eligible;
  const cov = fmt(res.primary.reduce((n, c) => n + (c.track?.durationMs ?? 0) / 1000, 0));

  // hand-offs
  const choose = () => { const chosen = res.eligible.filter((c) => c.selected || c.locked); const pool = chosen.length ? chosen : res.primary; const cap = chosen.length ? pool.length : Math.max(stage.suggestedCount ?? 0, Math.ceil(stage.minutes / 3.5)); return pool.slice(0, cap).map((c) => c.ref); };
  const stageToQueue = (which: string[]) => {
    const refs = which.filter((r) => ok(r)); const skipped = which.length - refs.length;
    if (!refs.length) { setMsg("Nothing eligible to stage."); return; }
    const q = findPreparationQueue(playlists.playlists);
    if (queueEditLocked(auto, q?.id)) { setMsg("Auto DJ is running from the Preparation Queue, so it is locked. Nothing was staged. Stop Auto DJ first, or build a playlist instead."); return; }
    const queue = q ?? app.playlists.create(PREPARATION_QUEUE_NAME);
    app.playlists.addTracks(queue.id, refs); ev.recordStaged(event.id, stage.id, refs); setLibraryPrefs({ queueCollapsed: false });
    setMsg(`Staged ${refs.length} eligible track${refs.length === 1 ? "" : "s"} from “${stage.name}” in the Preparation Queue${skipped ? ` (${skipped} ineligible skipped)` : ""}. Nothing was loaded or played, and Auto DJ was not changed.`);
  };
  const ensurePlaylist = (): string | null => {
    const refs = choose(); if (!refs.length) { setMsg("This stage has no eligible tracks to put in a playlist."); return null; }
    const existing = stage.playlistId ? app.playlists.get(stage.playlistId) : undefined;
    if (existing) { app.playlists.replaceTracks(existing.id, refs); return existing.id; }
    const p = app.playlists.create(`${event.name} — ${stage.name}`, refs); ev.patchStage(event.id, stage.id, { playlistId: p.id }); return p.id;
  };
  const project = stage.setProjectId ? sets.sets.find((s) => s.id === stage.setProjectId) : undefined;
  const buildStage = () => {
    const previous = project?.eventLink?.snapshots.find((s) => s.id === project.eventLink?.currentSnapshotId);
    const snapshot = ev.createStageSnapshot(event.id, stage.id, previous);
    if (!snapshot) { setMsg("This stage could not be resolved. Check its candidate sources."); return; }
    const set = app.setStudio.openEventStage(snapshot, { event: event.name, stage: stage.name }, stage.setProjectId);
    if (stage.setProjectId !== set.id) ev.patchStage(event.id, stage.id, { setProjectId: set.id });
    openStudio({ tab: "sets", setId: set.id });
    setMsg(`Opened “${set.name}” with an immutable snapshot of ${snapshot.candidates.filter((c) => c.eligible).length} eligible candidates. Nothing was played.`);
  };

  return <section className="ev-card ev-stage" style={{ borderTopColor: stage.color }}>
    <div className="ev-row"><h3>{stage.icon} {stage.name}</h3><span className="hint">{stage.kind === "music" ? `${stage.minutes} min · energy ${stage.energy.min}–${stage.energy.max} (target ${stage.energy.target})` : `${stage.kind} · ${stage.minutes} min · no music required`}</span><span className="ev-grow" />
      {stage.kind === "music" && <span className="ev-total">{res.primary.length} eligible · {cov} · {res.candidates.length - res.eligible.length} ineligible{stage.suggestedCount ? ` · template suggests ${stage.suggestedCount}` : ""}</span>}</div>
    {res.invalidPools.map((p) => <div key={p.pool.id} className="ev-bad" role="alert">⚠ Pool “{p.pool.label}”: {p.why}. It contributes nothing.</div>)}
    <StagePools event={event} stage={stage} />
    <div className="ev-row ev-find"><label className="ev-field"><span>Find a library track to select</span><input aria-label="Find a track" value={q} placeholder="title or artist" onChange={(e) => setQ(e.target.value)} /></label>
      {q.trim().length > 1 && <ul className="ev-find-list">{tracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6).map((t) => { const w = ev.eligibility(event.id, t.ref); return <li key={t.ref}><span>{t.title} <span className="hint">— {t.artist}</span></span>{w.length ? <span className="ev-bad small" title={w.join("; ")}>✕ {w[0]}</span> : <span className="ev-ok small">✓</span>}
        <button className="tiny" onClick={() => { ev.setStageTracks(event.id, stage.id, "selected", [t.ref], true); setMsg(w.length ? `“${t.title}” was added to “${stage.name}” but is not eligible: ${w[0]}.` : `Selected “${t.title}”.`); }}>Select</button>
        <button className="tiny" onClick={() => ev.addMustPlay(event.id, t.ref, { stageId: stage.id })}>Must-play</button><button className="tiny" onClick={() => ev.addDoNotPlay(event.id, { kind: "track", value: t.ref })}>Do-not-play</button></li>; })}</ul>}</div>

    <div className="ev-row ev-viewbar"><label className="ev-field"><span>Show</span><select aria-label="Candidate view" value={view} onChange={(e) => { setView(e.target.value as View); setPicked([]); }}>{VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
      <span className="ev-total">{view === "library" ? `${tracks.length} tracks` : `${rows.length} track${rows.length === 1 ? "" : "s"}`}</span><span className="ev-grow" />
      <button className={`lib-tool${browse ? " on" : ""}`} aria-pressed={browse} onClick={() => setBrowse((b) => !b)} title="Use the shared library browser (search, filters, columns) on this list">{browse ? "Table view" : "Library browser view"}</button></div>
    {browse ? <div className="ev-browser"><div className="ev-restrictions" role="note"><b>{event.name}</b> › <b>{stage.name}</b> · {VIEWS.find((v) => v.id === view)?.label} · {refs.length} tracks · restrictions: {restrictionText(event)}</div>
      <TrackBrowser scope={scope} heading={<>♪ {stage.name}</>} sidebarOpen={false} queueOpen={false} onToggleSidebar={() => undefined} onToggleQueue={() => undefined} onManageTags={() => undefined} /></div>
      : <CandidateTable event={event} stage={stage} rows={rows} view={view} picked={picked} setPicked={setPicked} why={why} setWhy={setWhy} />}
    {!browse && picked.length > 0 && <div className="ev-row ev-bulk"><b>{picked.length} selected</b>
      <button className="lib-tool" onClick={() => flag("selected", true)}>Select for stage</button><button className="lib-tool" onClick={() => flag("selected", false)}>Unselect</button>
      <button className="lib-tool" onClick={() => flag("locked", true)}>Lock</button><button className="lib-tool" onClick={() => flag("locked", false)}>Unlock</button>
      <button className="lib-tool" onClick={() => { flag("excluded", true); setPicked([]); }}>Exclude from stage</button>{view === "excluded" && <button className="lib-tool" onClick={() => { flag("excluded", false); setPicked([]); }}>Include again</button>}
      <select aria-label="Copy or move to stage" value="" onChange={(e) => { const [mode, to] = e.target.value.split(":"); if (to) { ev.transferTracks(event.id, picked, stage.id, to, mode === "move"); setPicked([]); } }}><option value="">Copy / move to stage…</option>{event.stages.filter((s) => s.id !== stage.id).flatMap((s) => [<option key={`c${s.id}`} value={`copy:${s.id}`}>Copy → {s.name}</option>, <option key={`m${s.id}`} value={`move:${s.id}`}>Move → {s.name}</option>])}</select>
      <button className="lib-tool" onClick={() => stageToQueue(picked)}>Stage in Preparation Queue</button></div>}
    {stage.kind === "music" && <div className="ev-row ev-handoff"><b>Prepare:</b>
      <button className="lib-tool" onClick={() => stageToQueue(choose())} title="Selected and locked tracks, or the top-ranked eligible candidates">Stage in Preparation Queue</button>
      <button className="lib-tool" onClick={() => { const id = ensurePlaylist(); if (id) setMsg(`Saved an ordered playlist for “${stage.name}”.`); }}>Save as playlist</button>
      <button className="lib-tool" onClick={() => { const refs = choose(); if (refs.length) { app.collections.createCrate(`${event.name} — ${stage.name}`, refs); setMsg(`Created a manual crate with ${refs.length} track${refs.length === 1 ? "" : "s"}.`); } }}>Save as crate</button>
      <button className="lib-tool" onClick={buildStage} title="Create or reopen the linked project with an immutable candidate snapshot, duration and energy targets. Nothing is played.">{project ? "Open linked Set Studio project" : "Build Stage in AI Set Studio"}</button>
      <label className="ev-field inline"><span>AI Set Studio project</span><select aria-label="Associated AI Set Studio project" value={stage.setProjectId ?? ""} onChange={(e) => ev.patchStage(event.id, stage.id, { setProjectId: e.target.value || null })}><option value="">None</option>{sets.sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      {project && <><span className="hint">Prepared sequence: {project.slots.filter((x) => x.track).length} tracks · saved set “{project.name}”</span><button className="tiny" onClick={() => { ev.patchStage(event.id, stage.id, { setProjectId: null }); setMsg("Project unlinked. The saved Set Studio project was not deleted."); }}>Unlink</button></>}</div>}
  </section>;
}
const restrictionText = (e: EventDoc) => [e.restrictions.familyApprovedOnly && "family-approved only", e.restrictions.cleanOnly && "verified clean", e.restrictions.excludeExplicit && "no explicit", e.restrictions.excludeUnavailable && "available files", e.restrictions.excludedArtists.length && `${e.restrictions.excludedArtists.length} excluded artist(s)`, e.restrictions.excludedGenres.length && `${e.restrictions.excludedGenres.length} excluded genre(s)`, e.doNotPlay.length && `${e.doNotPlay.length} do-not-play`].filter(Boolean).join(", ") || "none";

function CandidateTable({ event, stage, rows, view, picked, setPicked, why, setWhy }: { event: EventDoc; stage: Stage; rows: Candidate[]; view: View; picked: string[]; setPicked: (r: string[]) => void; why: string | null; setWhy: (r: string | null) => void }) {
  const ev = useEvents(); const cap = 300, shown = rows.slice(0, cap), all = shown.length > 0 && shown.every((r) => picked.includes(r.ref));
  if (view === "library") return <p className="ev-empty">Use <b>Library browser view</b> to browse the entire library with this event’s stage in context.</p>;
  if (!rows.length) return <p className="ev-empty">{view === "eligible" ? <>No eligible tracks yet. Add a pool (a crate, Smart Crate, playlist or saved search) or select tracks. Tracks must meet this event’s restrictions: <b>{restrictionText(event)}</b>.</> : "Nothing in this view."}</p>;
  return <div className="ev-tablewrap"><table className="ev-table ev-cands"><thead><tr><th><input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => setPicked(e.target.checked ? shown.map((r) => r.ref) : [])} /></th><th>Track</th><th>Artist</th><th title="Effective DJ energy">E</th><th>Status</th><th>From</th><th /></tr></thead>
    <tbody>{shown.map((c) => <>
      <tr key={c.ref} className={`${c.eligible ? "" : "inelig"}${c.conflict ? " conflict" : ""}`}>
        <td><input type="checkbox" aria-label={`Pick ${c.track?.title ?? c.ref}`} checked={picked.includes(c.ref)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.ref] : picked.filter((x) => x !== c.ref))} /></td>
        <td>{c.track?.title ?? <i>Missing track</i>}{c.locked && <span title="Locked" className="ev-pill">🔒</span>}{c.selected && <span title="Selected" className="ev-pill">★</span>}{c.mustPlay && <span title="Must-play" className="ev-pill">!</span>}</td>
        <td>{c.track?.artist}</td>
        <td className={c.energyFit === "outside" ? "ev-warn" : ""}>{c.energy ?? "?"}</td>
        <td>{c.eligible ? (c.warnings.length ? <span className="ev-warn" title={c.warnings.join("; ")}>✓ {c.warnings[0]}</span> : <span className="ev-ok">✓ Eligible</span>) : <span className="ev-bad" title={c.reasons.map((r) => r.text).join("; ")}>✕ {c.reasons[0]?.text}</span>}</td>
        <td className="hint">{[...new Set(c.sources.map((s) => s.label))].slice(0, 2).join(", ")}</td>
        <td className="ev-rowbtns"><button className="tiny" onClick={() => setWhy(why === c.ref ? null : c.ref)} aria-expanded={why === c.ref}>Why?</button>
          <button className="tiny" title={c.locked ? "Unlock" : "Lock to this stage"} aria-pressed={c.locked} onClick={() => ev.setStageTracks(event.id, stage.id, "locked", [c.ref], !c.locked)}>🔒</button>
          <button className="tiny" title="Exclude from this stage" onClick={() => ev.setStageTracks(event.id, stage.id, "excluded", [c.ref], view !== "excluded")}>{view === "excluded" ? "↩" : "⊘"}</button></td></tr>
      {why === c.ref && <tr key={c.ref + "w"} className="ev-why"><td /><td colSpan={6}><b>Why is this here?</b><ul>{explainCandidate(c).map((l, i) => <li key={i}>{l}</li>)}</ul></td></tr>}
    </>)}</tbody></table>{rows.length > cap && <p className="hint">Showing the first {cap} of {rows.length}. Use Library browser view to see them all.</p>}</div>;
}

// ── pools ───────────────────────────────────────────────────────────────────
function StagePools({ event, stage }: { event: EventDoc; stage: Stage }) { return <PoolEditor event={event} owner={stage} title="Candidate pools for this stage" />; }
function EventPools({ event }: { event: EventDoc }) { return <details className="ev-card"><summary><b>Event-wide pools</b> <span className="hint">({event.pools.length}) candidates for every stage whose energy range they fit, plus backup and special music</span></summary><PoolEditor event={event} owner={null} title="" /></details>; }

function PoolEditor({ event, owner, title }: { event: EventDoc; owner: Stage | null; title: string }) {
  const ev = useEvents(), cols = useCollections(), playlists = usePlaylists();
  const pools = owner ? owner.pools : event.pools;
  const [kind, setKind] = useState<"collection" | "playlist">("collection"), [target, setTarget] = useState(""), [role, setRole] = useState<PoolRole>("candidate"), [mode, setMode] = useState<"dynamic" | "snapshot">("dynamic");
  const env = ev.env();
  const nameOf = (p: Pool) => p.source.kind === "collection" ? (cols.collections.find((c) => c.id === (p.source as { id: string }).id)?.name ?? "(deleted crate)") : p.source.kind === "playlist" ? (playlists.playlists.find((x) => x.id === (p.source as { id: string }).id)?.name ?? "(deleted playlist)") : p.source.kind === "query" ? "Rule" : `${(p.source as { refs: string[] }).refs.length} tracks`;
  const add = () => {
    if (!target) return;
    const label = kind === "collection" ? cols.collections.find((c) => c.id === target)?.name ?? "Crate" : playlists.playlists.find((p) => p.id === target)?.name ?? "Playlist";
    const base = { label, role, mode: "dynamic" as const, source: { kind, id: target } as Pool["source"] };
    if (mode === "snapshot") { const id = `pool_${Date.now().toString(36)}`; ev.addPool(event.id, owner?.id ?? null, { ...base, id }); ev.snapshotPool(event.id, id); } else ev.addPool(event.id, owner?.id ?? null, base);
    setTarget("");
  };
  const diffFor = (p: Pool) => (p.mode === "snapshot" ? ev.poolDiff(event.id, p.id) : null);
  return <div className="ev-pools">{title && <h4>{title}</h4>}
    {pools.length === 0 ? <p className="hint">No pools. Add a crate, Smart Crate, saved search or playlist; the event’s restrictions are applied to everything it supplies.</p> :
      <ul className="ev-poollist">{pools.map((p) => { const r = ev.preview(p), d = diffFor(p), invalid = ev.poolInvalid(p);
        return <li key={p.id} className={invalid ? "invalid" : ""}><b>{p.label}</b> <span className="hint">{p.source.kind === "collection" ? (cols.collections.find((c) => c.id === (p.source as { id: string }).id)?.smart ? "⚡ Smart Crate / search" : "crate") : p.source.kind} “{nameOf(p)}”</span>
          <span className={`ev-badge ${p.mode === "snapshot" ? "snap" : "dyn"}`} title={p.mode === "snapshot" ? "A fixed list captured at a point in time. Restrictions are still evaluated against current metadata." : "Re-evaluated whenever the crate, tags or metadata change."}>{p.mode === "snapshot" ? `Snapshot ${new Date(p.snapshot?.at ?? 0).toLocaleDateString()}` : "Dynamic"}</span>
          <span className="ev-badge">{p.role}</span><span className="hint">{p.mode === "snapshot" ? p.snapshot?.refs.length ?? 0 : r.length} tracks</span>
          {invalid && <span className="ev-bad small">⚠ {invalid}</span>}
          {d && (d.added.length || d.removed.length) ? <span className="ev-warn small" title="Changes a refresh would make">Refresh would add {d.added.length}, remove {d.removed.length}</span> : null}
          <span className="ev-rowbtns">{p.mode === "dynamic" ? <button className="tiny" onClick={() => ev.snapshotPool(event.id, p.id)} title="Capture the current matching tracks as a fixed list">Make snapshot</button> : <><button className="tiny" onClick={() => ev.refreshSnapshot(event.id, p.id)}>Refresh</button><button className="tiny" onClick={() => ev.dynamicPool(event.id, p.id)}>Make dynamic</button></>}
            <button className="tiny" aria-label={`Remove pool ${p.label}`} onClick={() => ev.removePool(event.id, p.id)}>×</button></span></li>; })}</ul>}
    <div className="ev-row"><select aria-label="Pool source type" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setTarget(""); }}><option value="collection">Crate / Smart Crate / saved search</option><option value="playlist">Playlist</option></select>
      <select aria-label="Pool source" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose…</option>{kind === "collection" ? cols.collections.filter((c) => c.kind === "crate").map((c) => <option key={c.id} value={c.id}>{c.smart ? "⚡ " : ""}{c.name}</option>) : playlists.playlists.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.refs.length})</option>)}</select>
      <select aria-label="Pool role" value={role} onChange={(e) => setRole(e.target.value as PoolRole)}><option value="candidate">Candidates</option><option value="backup">Backup</option><option value="special">Special</option></select>
      <select aria-label="Pool mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="dynamic">Dynamic (follows changes)</option><option value="snapshot">Snapshot (fixed list)</option></select>
      <button className="lib-tool" disabled={!target} onClick={add}>Add pool</button></div>
    {env.tracks.length === 0 && <p className="hint">The library is empty.</p>}</div>;
}

// ── must-play / do-not-play ────────────────────────────────────────────────
function Lists({ event, setMsg }: { event: EventDoc; setMsg: (m: string | null) => void }) {
  const ev = useEvents(), { tracks } = useLibraryState(); const byRef = useMemo(() => new Map(tracks.map((t) => [t.ref, t])), [tracks]);
  const [kind, setKind] = useState<"artist" | "genre">("artist"), [val, setVal] = useState("");
  const rep = ev.readiness(event.id); const conflicts = rep?.items.find((i) => i.id === "mp-dnp");
  return <div className="ev-cols">
    <section className="ev-card"><h3>Must-play</h3>
      <p className="hint">Songs you intend to play. A must-play track never bypasses this event’s restrictions: if it fails one, it is flagged for you to resolve and its metadata is never changed for you. Add tracks from the library’s “Find a library track” box above or a track’s context menu.</p>
      {event.mustPlay.length === 0 ? <p className="ev-empty">None yet.</p> : <table className="ev-table"><thead><tr><th>Track</th><th>Priority</th><th>Stage</th><th>Time</th><th>Reason</th><th>Status</th><th /></tr></thead><tbody>
        {event.mustPlay.map((m) => { const t = byRef.get(m.ref), w = ev.eligibility(event.id, m.ref); return <tr key={m.id}>
          <td>{t ? <>{t.title} <span className="hint">— {t.artist}</span></> : <i>Missing track</i>}</td>
          <td><select aria-label="Priority" value={m.priority} onChange={(e) => ev.patchMustPlay(event.id, m.id, { priority: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>High</option><option value={2}>Normal</option><option value={3}>Low</option></select></td>
          <td><select aria-label="Stage" value={m.stageId ?? ""} onChange={(e) => ev.patchMustPlay(event.id, m.id, { stageId: e.target.value || null })}><option value="">Unassigned</option>{event.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>
          <td><input aria-label="Requested time" className="ev-time" value={m.time} placeholder="e.g. 20:30" onChange={(e) => ev.patchMustPlay(event.id, m.id, { time: e.target.value })} /></td>
          <td><input aria-label="Reason" value={m.reason} placeholder="Why" onChange={(e) => ev.patchMustPlay(event.id, m.id, { reason: e.target.value })} /></td>
          <td>{w.length ? <span className="ev-bad" title={w.join("; ")}>✕ {w[0]}</span> : <span className="ev-ok">✓ Eligible</span>} <label className="ev-check"><input type="checkbox" checked={m.prepared} onChange={(e) => ev.patchMustPlay(event.id, m.id, { prepared: e.target.checked })} /> prepared</label></td>
          <td><button className="tiny" aria-label="Remove must-play" onClick={() => ev.removeMustPlay(event.id, m.id)}>×</button></td></tr>; })}</tbody></table>}
      {conflicts && <div className="ev-bad" role="alert">⚠ {conflicts.count} must-play track(s) also appear on the do-not-play list. Remove one of the two entries — nothing is resolved for you.</div>}
    </section>
    <section className="ev-card"><h3>Do-not-play</h3>
      <p className="hint">Tracks, artists or genres never to play at this event. They are enforced as a mandatory restriction everywhere.</p>
      {event.doNotPlay.length === 0 ? <p className="ev-empty">None yet.</p> : <ul className="ev-dnp">{event.doNotPlay.map((d) => <li key={d.id}><span className="ev-badge">{d.kind}</span> {d.kind === "track" ? (byRef.get(d.value)?.title ?? "Missing track") : d.value}
        <input aria-label="Reason" value={d.reason} placeholder="Reason" onChange={(e) => ev.update(event.id, (x) => ({ ...x, doNotPlay: x.doNotPlay.map((y) => (y.id === d.id ? { ...y, reason: e.target.value } : y)) }))} /><button className="tiny" aria-label="Remove do-not-play" onClick={() => ev.removeDoNotPlay(event.id, d.id)}>×</button></li>)}</ul>}
      <div className="ev-row"><select aria-label="Do-not-play type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="artist">Artist</option><option value="genre">Genre</option></select>
        <input aria-label="Do-not-play value" value={val} placeholder={kind === "artist" ? "Artist name" : "Genre"} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && val.trim()) { ev.addDoNotPlay(event.id, { kind, value: val.trim() }); setVal(""); setMsg(null); } }} />
        <button className="lib-tool" disabled={!val.trim()} onClick={() => { ev.addDoNotPlay(event.id, { kind, value: val.trim() }); setVal(""); }}>Add</button></div>
    </section>
  </div>;
}
