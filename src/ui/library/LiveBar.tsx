/**
 * Live Performance Browser (Phase 6) — compact, collapsible toolbar for the embedded DJ Deck library.
 * Everything here is ADVISORY. Choosing a stage, reference deck or quick action only changes what is suggested; the only actions that
 * touch playback are the explicit per-row buttons (Preview, Load deck A–D), and those re-check the event's mandatory restrictions first.
 */
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { useTick } from "../hooks";
import { useAutoDJ } from "../PlaylistPanel";
import { useWorkspace } from "../workspaceHooks";
import { useActiveEvent, useEventRevision } from "./eventHooks";
import { clock, stageElapsedMs } from "../../library/live/session";
import { actionById, expandScope } from "../../library/live/recommend";
import { PROFILES } from "../../library/live/ranking";
import { RELATIONS, defaultRelatedOptions, type Relation } from "../../library/live/related";
import { commandForEvent, defaultToolbar, layoutToolbar, moveAction, toggleAction, toggleFavourite, SHORTCUT_COMMANDS } from "../../library/live/prefs";
import { interpretLive } from "../../library/live/liveNl";
import { FEEDBACK_LABEL, type ActionId, type Recommendation, type RecommendationSet, type ReferenceMode, type Scope } from "../../library/live/types";
import { GENRES } from "../../library/TrackIntelligenceStore";
import { PREPARATION_QUEUE_NAME, deckLockedByAutoDJ, findPreparationQueue, queueEditLocked } from "../../library/preparationQueue";
import { REQUEST_STATUSES, type RequestStatus } from "../../library/events/types";

const DECADES = ["1960s", "1970s", "1980s", "1990s", "2000s", "2010s", "2020s"];
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const encode = (s: Scope | null) => (s ? `${s.kind}${s.id ? `:${s.id}` : ""}` : "");
const decode = (v: string): Scope => { const [kind, ...rest] = v.split(":"); return { kind: kind as Scope["kind"], id: rest.length ? rest.join(":") : undefined }; };

export function LiveBar({ onOpenQueue }: { onOpenQueue?: () => void }) {
  const app = useApp(), live = app.live, auto = useAutoDJ(), { deckMode } = useWorkspace();
  useEventRevision(); useTick(1000);
  useSyncExternalStore((cb) => live.on("change", cb), () => live.prefs, () => live.prefs);
  const { event } = useActiveEvent();
  const [, bump] = useState(0), refresh = () => bump((n) => n + 1);
  const prefs = live.prefs, tb = prefs.toolbar, session = live.session, now = Date.now();
  const [set, setSet] = useState<RecommendationSet | null>(null), [lastAction, setLastAction] = useState<ActionId | null>(null);
  const [msg, setMsg] = useState(""), [open, setOpen] = useState<string | null>(null), [nl, setNl] = useState(""), [chips, setChips] = useState<string[]>([]);
  const [relOpen, setRelOpen] = useState<{ ref: string; relations: Relation[] } | null>(null);
  const nlRef = useRef<HTMLInputElement>(null);

  const run = (a: ActionId) => {
    const r = live.run(a); if (!live.isCurrent(r.seq)) return;           // a newer request superseded this one (stale-result protection)
    setSet(r); setLastAction(a); setOpen(null); setRelOpen(null); setMsg("");
  };
  // Optional auto refresh: only when the reference TRACK (or a real tempo/key change) or the stage changes, debounced.
  const refKey = live.referenceKey(), stageKey = session?.stageId ?? "";
  useEffect(() => { if (!prefs.autoRefresh || !lastAction) return; const t = window.setTimeout(() => run(lastAction), 600); return () => window.clearTimeout(t); }, [refKey, stageKey, prefs.autoRefresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // keyboard shortcuts — never while typing; never touch playback
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = commandForEvent(e, prefs.shortcuts); if (!c) return; e.preventDefault();
      if (c.startsWith("live.action.")) run(c.slice(12) as ActionId);
      else if (c === "live.focusSearch") nlRef.current?.focus();
      else if (c === "live.refresh") { if (lastAction) run(lastAction); }
      else if (c === "live.toggleHidePlayed") live.setPrefs({ playedPolicy: prefs.playedPolicy === "hide" ? "show" : "hide" });
      else if (c === "live.stage.next") live.nextStage(); else if (c === "live.stage.previous") live.previousStage();
      else if (c === "live.openPreparationQueue") onOpenQueue?.();
      else if (c === "live.expandScope") expand();
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });

  const ref = live.reference(), timing = live.timing(), notices = live.notices(), stage = live.stage(), played = live.played();
  const expand = () => { const n = live.expandSearch(); setMsg(n ? `Search widened to ${n.kind === "backup" ? "event backup pools" : n.kind === "library" ? "the entire library" : "the entire event"}. Mandatory event restrictions still apply.` : "The search is already as wide as it can be."); if (n && lastAction) run(lastAction); };
  const scopes = useMemo(() => {
    const cols = app.collections.getState().collections, lists = app.playlists.getState().playlists;
    return { cols, lists };
  }, [app, set, event?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = layoutToolbar(tb), isEvent = !!event;

  const addToQueue = (recs: Recommendation[]) => {
    const refs = recs.map((r) => r.ref), chk = live.checkForStaging(refs);
    const q = findPreparationQueue(app.playlists.getState().playlists);
    if (queueEditLocked(auto, q?.id)) { setMsg("Auto DJ is running from the Preparation Queue, so it is locked. Nothing was staged and Auto DJ was not changed."); return; }
    if (!chk.allowed.length) { setMsg(`Not staged: ${chk.refused[0]?.reasons[0] ?? "not eligible"}.`); return; }
    const queue = q ?? app.playlists.create(PREPARATION_QUEUE_NAME);
    app.playlists.addTracks(queue.id, chk.allowed); live.recordStaging(chk.allowed); onOpenQueue?.();
    setMsg(`Staged ${chk.allowed.length} track${chk.allowed.length === 1 ? "" : "s"} in the Preparation Queue${chk.refused.length ? ` (${chk.refused.length} no longer eligible)` : ""}. Nothing was loaded or played.`);
  };
  const loadDeck = (r: Recommendation, deck: number) => {
    const chk = live.checkForStaging([r.ref]);
    if (chk.refused.length) { setMsg(`Not loaded: ${chk.refused[0]!.reasons[0]}. Restrictions are re-checked at load time.`); return; }
    void app.engine.loadTrack(deck, r.track); setMsg(`Loaded “${r.track.title}” on deck ${String.fromCharCode(65 + deck)}. It is not playing.`);
  };
  const decks = app.engine.getState().decks;
  const execution = auto.execution;
  const executionSet = execution ? app.sets.get(execution.plan.projectId) : undefined;
  const executionRemainingSec = execution ? [auto.current, ...auto.upcoming].filter((x): x is string => !!x).reduce((sum, ref) => sum + Math.max(0, (app.library.getByRef(ref)?.durationMs ?? 0) / 1000 - (executionSet?.overlapSec ?? 0)), 0) : 0;

  const ask = () => {
    const i = interpretLive(nl); setChips([...i.chips, ...(i.note ? [i.note] : []), ...i.unmatched.map((u) => `Not understood: “${u}”`)]);
    if (Object.keys(i.paramsPatch).length) live.setPrefs({ params: { ...prefs.params, ...i.paramsPatch } });
    if (i.action) run(i.action); else setMsg("I could not turn that into a quick action. Pick one from the toolbar; nothing was changed.");
  };

  const btn = (a: ActionId) => { const d = actionById(a), needs = (a === "requests" || a === "mustPlay" || a === "nextStage") && !isEvent;
    return <button key={a} className={`lv-act${lastAction === a ? " on" : ""}`} disabled={needs} onClick={() => run(a)} aria-label={d.label} title={`${d.label} — ${needs ? "needs an active event" : d.description}`}>
      <span aria-hidden>{d.icon}</span>{tb.mode === "text" && <span>{d.short}</span>}</button>; };

  if (tb.collapsed) return <div className="lv-bar lv-collapsed" role="region" aria-label="Live performance"><button className="lib-tool" onClick={() => live.setPrefs({ toolbar: { ...tb, collapsed: false } })} title="Show the live performance toolbar">▸ Live{session && !session.endedAt ? ` · ${mmss(clock(session, now))}` : ""}{notices.length ? ` · ${notices.length} reminder${notices.length === 1 ? "" : "s"}` : ""}</button></div>;

  return <div className="lv-bar" role="region" aria-label="Live performance">
    <div className="lv-row">
      <button className="lib-tool" onClick={() => live.setPrefs({ toolbar: { ...tb, collapsed: true } })} title="Collapse the live performance toolbar" aria-label="Collapse live toolbar">▾ Live</button>
      {!session || session.endedAt ? <button className="lib-tool" onClick={() => live.start()} title="Start a performance session: timers and played-track tracking begin. No audio is started.">{session?.endedAt ? "New session" : "Start session"}</button>
        : <>
          <span className="lv-clock" title="Session time (frozen while paused)">{mmss(clock(session, now))}</span>
          <button className="lib-tool" onClick={() => (session.paused ? live.resume() : live.pause())} title={session.paused ? "Resume the session timer" : "Pause the session timer (audio is not affected)"}>{session.paused ? "▶ Resume" : "⏸ Pause"}</button>
          <button className="lib-tool" onClick={() => { if (window.confirm("End this performance session? Played-track tracking stops. Audio is not affected.")) live.end(); }} title="End the session">■ End</button>
        </>}
      {event && session && !session.endedAt && stage && timing?.stage && <span className="lv-stage" role="group" aria-label="Event stage">
        <button className="lib-tool" onClick={() => live.previousStage()} aria-label="Previous stage" title="Previous stage (manual)">‹</button>
        <select aria-label="Select stage" value={stage.id} onChange={(e) => live.selectStage(e.target.value)}>{event.stages.map((s, i) => <option key={s.id} value={s.id}>{i + 1}/{event.stages.length} {s.name}{session.skipped.includes(s.id) ? " (skipped)" : ""}</option>)}</select>
        <button className="lib-tool" onClick={() => live.nextStage()} aria-label="Next stage" title="Next stage — you decide when; timers never move it">›</button>
        <span className="hint" title="This stage: elapsed / planned (adjusted for this session)">{mmss(stageElapsedMs(session, stage.id, now))} / {Math.round(timing.stage.adjustedMin)}m · E{stage.energy.min}–{stage.energy.max}</span>
        <button className="lib-tool" onClick={() => live.extendStage(5)} title="Extend this stage by 5 minutes (this session only)">+5</button>
        <button className="lib-tool" onClick={() => live.shortenStage(5)} title="Shorten this stage by 5 minutes (this session only)">−5</button>
        <button className="lib-tool" onClick={() => live.finishStageEarly()} title="Finish early: record the real length and move to the next stage">Finish</button>
        {stage.optional && <button className="lib-tool" onClick={() => live.skipStage()} title="Skip this optional stage">Skip</button>}
        <span className="hint" title="Adjusted event length versus the original plan">{timing.differenceMin ? `${timing.differenceMin > 0 ? "+" : ""}${Math.round(timing.differenceMin)}m vs plan · ` : ""}~{Math.round(timing.remainingMin)}m left</span>
        {(event.mustPlay.filter((m) => !played.has(m.ref)).length > 0 || event.requests.filter((r) => ["matched", "accepted", "prepared", "pending"].includes(r.status)).length > 0) && <span className="hint" title="Outstanding must-play tracks / requests">★{event.mustPlay.filter((m) => !played.has(m.ref)).length} ✉{event.requests.filter((r) => ["matched", "accepted", "prepared", "pending"].includes(r.status)).length}</span>}
      </span>}
      {execution && <span className="lv-stage lv-prepared-execution" role="status" title="Immutable Prepared Stage Set execution; live recommendations remain advisory">
        <b>Prepared · {execution.status}</b><span>{executionSet?.name ?? execution.plan.projectId}</span><span>{auto.played.length + 1}/{execution.plan.orderedRefs.length} · {auto.upcoming.length} left · ~{Math.round(executionRemainingSec / 60)}m</span>
        {executionSet && <span title="Prepared estimate / original stage target">prepared {Math.round(app.setStudio.view(executionSet).totalSec / 60)}m · target {Math.round(executionSet.durationTargetSec / 60)}m</span>}{execution.warning && <span className="warn">⚠ {execution.warning}</span>}
      </span>}
      <label className="lv-field" title="Which deck recommendations are measured against. Choosing it never changes playback.">Ref
        <select value={String(prefs.referenceMode)} onChange={(e) => live.setPrefs({ referenceMode: (e.target.value === "auto" ? "auto" : Number(e.target.value)) as ReferenceMode })}>
          <option value="auto">Auto</option>{decks.map((_, i) => (i < deckMode || decks[i]!.track) && <option key={i} value={i}>Deck {String.fromCharCode(65 + i)}</option>)}</select></label>
      <span className="hint lv-ref" title={ref.note}>{ref.ref ? `${app.library.getByRef(ref.ref)?.title ?? "?"} · ${ref.bpm ? ref.bpm.toFixed(0) : "—"} BPM · ${ref.key ?? "—"} · E${ref.energy ?? "?"}${ref.audible ? "" : " (not audible)"}` : ref.note}</span>
      <label className="lv-field">Scope
        <select value={encode(live.scope())} onChange={(e) => live.setPrefs({ scope: decode(e.target.value) })} title="Where recommendations come from. Event restrictions apply to every scope.">
          {isEvent && <><option value="stage">Current stage</option><option value="event">Entire event</option><option value="backup">Event backup pools</option></>}
          <option value="library">Entire library</option>
          {scopes.cols.length > 0 && <optgroup label="Crates / Smart Crates">{scopes.cols.filter((c) => c.kind === "crate").map((c) => <option key={c.id} value={`collection:${c.id}`}>{c.name}</option>)}</optgroup>}
          {scopes.cols.some((c) => c.kind === "folder") && <optgroup label="Folders">{scopes.cols.filter((c) => c.kind === "folder").map((c) => <option key={c.id} value={`folder:${c.id}`}>{c.name}</option>)}</optgroup>}
          {scopes.lists.length > 0 && <optgroup label="Playlists">{scopes.lists.map((p) => <option key={p.id} value={`playlist:${p.id}`}>{p.name}</option>)}</optgroup>}
        </select></label>
      <button className="lib-tool" disabled={!expandScope(live.scope(), isEvent)} onClick={expand} title="Widen the search: stage → event → backup pools → library. Mandatory restrictions are never relaxed.">Expand</button>
    </div>

    <div className="lv-row">
      <span className="lv-acts" role="toolbar" aria-label="Quick performance actions">{layout.inline.map(btn)}</span>
      {layout.overflow.length > 0 && <details className="lv-more"><summary title="More actions">⋯ More</summary><div className="lv-menu">{layout.overflow.map(btn)}</div></details>}
      <details className="lv-more"><summary title="Customise the toolbar, ranking profile and shortcuts">⚙</summary>
        <div className="lv-menu lv-config">
          <b>Toolbar</b>
          {tb.order.map((a) => <div key={a} className="lv-cfg-row"><label><input type="checkbox" checked={!tb.hidden.includes(a)} onChange={() => live.setPrefs({ toolbar: toggleAction(tb, a) })} /> {actionById(a).label}</label>
            <button className="tiny" onClick={() => live.setPrefs({ toolbar: moveAction(tb, a, -1) })} aria-label={`Move ${actionById(a).label} up`}>↑</button><button className="tiny" onClick={() => live.setPrefs({ toolbar: moveAction(tb, a, 1) })} aria-label={`Move ${actionById(a).label} down`}>↓</button>
            <button className={`tiny${tb.favourites.includes(a) ? " lit" : ""}`} onClick={() => live.setPrefs({ toolbar: toggleFavourite(tb, a) })} aria-label={`Favourite ${actionById(a).label}`} title="Favourites come first">★</button></div>)}
          <label>Display <select value={tb.mode} onChange={(e) => live.setPrefs({ toolbar: { ...tb, mode: e.target.value as "icons" | "text" } })}><option value="text">Icon + text</option><option value="icons">Icons only</option></select></label>
          <label>Shown before “More” <input type="number" min={1} max={15} value={tb.inlineCount} onChange={(e) => live.setPrefs({ toolbar: { ...tb, inlineCount: Number(e.target.value) } })} /></label>
          <button className="lib-tool" onClick={() => live.setPrefs({ toolbar: defaultToolbar() })}>Reset toolbar</button>
          <hr /><b>Recommendations</b>
          <label>Profile <select value={prefs.profileId} onChange={(e) => live.setPrefs({ profileId: e.target.value })}>{PROFILES.map((p) => <option key={p.id} value={p.id} title={p.description}>{p.name}</option>)}<option value="custom">Custom</option></select></label>
          <label>Raise/Lower by <select value={prefs.params.energyStep} onChange={(e) => live.setPrefs({ params: { ...prefs.params, energyStep: Number(e.target.value) } })}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
          <label>Maintain ± <select value={prefs.params.energyBand} onChange={(e) => live.setPrefs({ params: { ...prefs.params, energyBand: Number(e.target.value) } })}>{[0, 1, 2].map((n) => <option key={n}>{n}</option>)}</select></label>
          <label>Mixable by <select value={prefs.params.mixMode} onChange={(e) => live.setPrefs({ params: { ...prefs.params, mixMode: e.target.value as "bpm" | "key" | "both" } })}><option value="both">BPM + key</option><option value="bpm">BPM</option><option value="key">Key</option></select></label>
          <label>BPM tolerance % <input type="number" min={1} max={20} value={prefs.params.bpmTolerancePct} onChange={(e) => live.setPrefs({ params: { ...prefs.params, bpmTolerancePct: Number(e.target.value) } })} /></label>
          <label><input type="checkbox" checked={prefs.params.halfDouble} onChange={(e) => live.setPrefs({ params: { ...prefs.params, halfDouble: e.target.checked } })} /> Half / double time</label>
          <label><input type="checkbox" checked={prefs.autoRefresh} onChange={(e) => live.setPrefs({ autoRefresh: e.target.checked })} /> Auto-refresh when the reference track or stage changes</label>
          <label>Rescue Floor crate <select value={prefs.params.rescueCollectionId ?? ""} onChange={(e) => live.setPrefs({ params: { ...prefs.params, rescueCollectionId: e.target.value || null } })}><option value="">Use current scope</option>{scopes.cols.filter((c) => c.kind === "crate").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Counts as played after <input type="number" min={10} max={300} value={prefs.meaningful.minAudibleSec} onChange={(e) => live.setPrefs({ meaningful: { ...prefs.meaningful, minAudibleSec: Number(e.target.value) } })} /> s audible</label>
          <hr /><b>Shortcuts</b><small>Ctrl+Alt+… · never while typing · hardware mapping comes later</small>
          {SHORTCUT_COMMANDS.map((c) => <small key={c.id}>{c.label}: <code>{c.combo.replace("Ctrl+Alt+", "Ctrl+Alt+").replace("Key", "")}</code></small>)}
        </div></details>
      <label className="lv-field" title="Played tracks are tracked for this session only. Collections are never changed.">Played
        <select value={prefs.playedPolicy} onChange={(e) => live.setPrefs({ playedPolicy: e.target.value as never })}><option value="deprioritise">Deprioritise</option><option value="show">Show</option><option value="hide">Hide</option><option value="only">Only played</option></select></label>
      {(prefs.params.genre !== undefined) && lastAction === "genre" && <select aria-label="Genre" value={prefs.params.genre ?? ""} onChange={(e) => { live.setPrefs({ params: { ...prefs.params, genre: e.target.value || null } }); }}><option value="">Choose genre…</option>{GENRES.map((g) => <option key={g}>{g}</option>)}</select>}
      {lastAction === "decade" && <select aria-label="Decade" value={prefs.params.decade ?? ""} onChange={(e) => { live.setPrefs({ params: { ...prefs.params, decade: e.target.value || null } }); }}><option value="">Choose decade…</option>{DECADES.map((g) => <option key={g}>{g}</option>)}</select>}
      {(lastAction === "genre" || lastAction === "decade") && <button className="lib-tool" onClick={() => run(lastAction)}>Go</button>}
      <form className="lv-nl" onSubmit={(e) => { e.preventDefault(); if (nl.trim()) ask(); }}><input ref={nlRef} value={nl} onChange={(e) => setNl(e.target.value)} placeholder="Ask: “something more energetic”, “a 90s sing-along”…" aria-label="Live natural-language search (works offline)" /></form>
      {session && !session.endedAt && <span className="lv-fb" role="group" aria-label="Current track feedback" title="Optional: rate how this track went. Session-only; nothing is learned from it.">
        {[1, 2, 3, 4, 5].map((n) => <button key={n} className="tiny" disabled={!ref.ref} onClick={() => ref.ref && live.rate(ref.ref, n as 1 | 2 | 3 | 4 | 5)} title={`${n} – ${FEEDBACK_LABEL[n]}`}>{n}</button>)}
        {session.feedback.length > 0 && <button className="tiny" onClick={() => live.undoRating(session.feedback[session.feedback.length - 1]!.id)} title="Undo the last rating">↶</button>}</span>}
    </div>

    {chips.length > 0 && <div className="lv-row lv-chips" aria-label="Interpreted filters">{chips.map((c, i) => <span key={i} className="chip">{c}</span>)}<small>Event restrictions are never relaxed by a search.</small></div>}
    {live.recoveryNote && <div className="lv-notice" role="status">{live.recoveryNote} <button className="tiny" onClick={() => { live.recoveryNote = null; refresh(); }}>OK</button></div>}
    {notices.map((n) => <div key={n.key} className={`lv-notice ${n.severity}`} role="status">{n.text}
      <button className="tiny" onClick={() => live.postponeNotice(n.key, 5)}>Remind in 5 min</button><button className="tiny" onClick={() => live.dismissNotice(n.key)}>Dismiss</button></div>)}
    {msg && <div className="lv-notice" role="status">{msg} <button className="tiny" onClick={() => setMsg("")} aria-label="Dismiss message">×</button></div>}

    {isEvent && <details className="lv-req"><summary>Requests ({event!.requests.filter((r) => !["declined", "unavailable", "completed"].includes(r.status)).length} outstanding)</summary>
      <RequestPanel onRun={() => run("requests")} onMsg={setMsg} />
    </details>}

    {set && <div className="lv-results">
      <div className="lv-head"><b>{actionById(set.actionId).label}</b> <span className="hint">in {set.scopeLabel} · {set.items.length} shown of {set.considered} eligible · {set.excludedCount} refused by event restrictions · {set.tookMs} ms · fit = relative suitability, not audience prediction</span>
        <button className="tiny" onClick={() => setSet(null)} aria-label="Close results">×</button></div>
      {set.needsInput && <div className="lv-notice warn">{set.needsInput}</div>}
      {set.notes.map((n, i) => <div key={i} className="hint">{n}</div>)}
      {!set.items.length && !set.needsInput && <div className="hint">No tracks to suggest here. {expandScope(live.scope(), isEvent) ? <button className="lib-tool" onClick={expand}>Expand search</button> : null}</div>}
      <table className="lv-table"><thead><tr><th>Track</th><th>BPM</th><th>Key</th><th>E</th><th>Fam</th><th>Dance</th><th>Sing</th><th title="Relative suitability among these candidates">Fit</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{set.items.map((r) => { const rec = app.trackIntelligence.get(r.ref), st = live.playStatus(r.ref); return <Fragment key={r.ref}>
          <tr className={r.flags.pinned ? "pinned" : ""}>
            <td><b>{r.track.title}</b><small> {r.track.artist}</small><div className="lv-why">{r.reasons.slice(0, 2).join(" · ")}{r.limited[0] ? <i> · {r.limited[0]}</i> : null}</div></td>
            <td>{r.track.bpm ? Math.round(r.track.bpm) : "—"}</td><td>{r.track.camelot ?? r.track.key ?? "—"}</td><td>{rec.energy ?? r.track.energy ?? "?"}</td><td>{rec.familiarity ?? "?"}</td><td>{rec.danceability ?? "?"}</td><td>{rec.singalong ?? "?"}</td>
            <td title={`Relative fit ${r.fit}/100 using ${Math.round(r.evidence * 100)}% of the weighted evidence`}><span className="lv-fit" style={{ ["--fit" as string]: `${r.fit}%` }}>{r.fit}</span></td>
            <td>{st === "played" || st === "manual" ? <span className="chip" title={st === "manual" ? "Marked played by you" : "Audible long enough to count"}>played</span> : st === "unconfirmed" ? <span className="chip" title="Playing but audibility could not be confirmed">unconfirmed</span> : st === "playing" ? <span className="chip">playing</span> : null}{r.flags.request && <span className="chip" title="Matches an audience request">✉</span>}{r.flags.mustPlay && <span className="chip" title="Must-play">★</span>}{r.flags.backup && <span className="chip" title="Backup pool">B</span>}{r.stageFit === "outside" && <span className="chip" title="Outside the stage's energy range">≠stage</span>}</td>
            <td className="lv-rowact">
              <button className="tiny" onClick={() => { void app.preview.toggle(r.track).catch((e: unknown) => setMsg(e instanceof Error ? e.message : "Preview failed")); }} title="Audition in the headphones. Previewing never marks a track played.">🎧</button>
              <button className="tiny" onClick={() => addToQueue([r])} title="Add to the Preparation Queue (re-checks the event restrictions; never touches Auto DJ)">＋Prep</button>
              {[0, 1, 2, 3].filter((i) => i < deckMode || decks[i]?.track).map((i) => <button key={i} className="tiny" disabled={!!decks[i]?.playing || deckLockedByAutoDJ(auto, i)} onClick={() => loadDeck(r, i)} title={decks[i]?.playing ? `Deck ${String.fromCharCode(65 + i)} is playing` : deckLockedByAutoDJ(auto, i) ? "Auto DJ controls this deck" : `Load onto deck ${String.fromCharCode(65 + i)} (explicit; not played)`}>{String.fromCharCode(65 + i)}</button>)}
              <button className="tiny" onClick={() => setOpen(open === r.ref ? null : r.ref)} title="Why is this suggested?">ⓘ</button>
              <button className="tiny" onClick={() => setRelOpen(relOpen?.ref === r.ref ? null : { ref: r.ref, relations: ["energy", "bpm", "key"] })} title="Related tracks">≈</button>
              <button className={`tiny${r.flags.pinned ? " lit" : ""}`} onClick={() => { live.pin(r.ref, !r.flags.pinned); run(set.actionId); }} title="Pin to the top for this session">📌</button>
              <button className="tiny" onClick={() => { live.dismiss(r.ref); run(set.actionId); }} title="Hide this suggestion for this session">✕</button>
              {st === "played" || st === "manual" ? <button className="tiny" onClick={() => { live.undoPlayed(r.ref); refresh(); }} title="Undo played">↶</button> : <button className="tiny" onClick={() => { live.markPlayed(r.ref); refresh(); }} title="Mark as played (session only)">✓</button>}
            </td></tr>
          {open === r.ref && <tr><td colSpan={10}><ul className="lv-explain">{live.explain(r).map((l, i) => <li key={i}>{l}</li>)}</ul></td></tr>}
          {relOpen?.ref === r.ref && <tr><td colSpan={10}><Related seed={r.ref} state={relOpen} setState={setRelOpen} /></td></tr>}
        </Fragment>; })}</tbody></table>
      {set.excluded.length > 0 && <details className="lv-excl"><summary>{set.excludedCount} track{set.excludedCount === 1 ? "" : "s"} refused by this event’s restrictions</summary>{set.excluded.slice(0, 20).map((x) => <div key={x.ref} className="hint">{x.track?.title ?? x.ref} — {x.reasons.join("; ")}</div>)}</details>}
    </div>}
  </div>;
}

function Related({ seed, state, setState }: { seed: string; state: { ref: string; relations: Relation[] }; setState: (s: { ref: string; relations: Relation[] } | null) => void }) {
  const app = useApp(), t = app.library.getByRef(seed); if (!t) return null;
  const r = app.live.related(t, { ...defaultRelatedOptions(), relations: state.relations });
  return <div className="lv-related"><div className="lv-row">{RELATIONS.map((x) => <label key={x.id}><input type="checkbox" checked={state.relations.includes(x.id)} onChange={(e) => setState({ ref: seed, relations: e.target.checked ? [...state.relations, x.id] : state.relations.filter((q) => q !== x.id) })} /> {x.label}</label>)}</div>
    {r.unsupported.length > 0 && <div className="hint">This track has no data for: {r.unsupported.map((u) => RELATIONS.find((x) => x.id === u)?.label).join(", ")} — nothing is guessed.</div>}
    <div className="hint">{r.hits.length} related{r.hidden ? ` · ${r.hidden} refused by event restrictions` : ""}</div>
    {r.hits.slice(0, 12).map((h) => <div key={h.track.ref} className="lv-rel"><b>{h.track.title}</b> <small>{h.track.artist} · {h.notes.join(" · ")}</small> <button className="tiny" onClick={() => { void app.preview.toggle(h.track).catch(() => undefined); }}>🎧</button></div>)}</div>;
}

function RequestPanel({ onRun, onMsg }: { onRun: () => void; onMsg: (m: string) => void }) {
  const app = useApp(), live = app.live, { event } = useActiveEvent(); const [song, setSong] = useState(""), [artist, setArtist] = useState("");
  useEventRevision(); if (!event) return null;
  const add = () => { if (!song.trim()) return; const ev = live.addRequest(song.trim(), artist.trim()); void ev; setSong(""); setArtist(""); onMsg("Request added. Open “Event → Requests” to match it to a library track, or pick a match below."); };
  return <div className="lv-reqpanel">
    <form className="lv-row" onSubmit={(e) => { e.preventDefault(); add(); }}><input value={song} onChange={(e) => setSong(e.target.value)} placeholder="Song title" aria-label="Request: song title" /><input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" aria-label="Request: artist" /><button className="lib-tool" type="submit">Add request</button><button className="lib-tool" type="button" onClick={onRun}>Show matched</button><button className="lib-tool" type="button" onClick={() => onMsg(live.undoRequestChange() ? "Last request change undone." : "Nothing to undo.")}>↶ Undo</button></form>
    {event.requests.filter((r) => !["completed"].includes(r.status)).map((r) => { const guess = !r.ref ? app.library.getState().tracks.filter((t) => t.title.toLowerCase().includes(r.song.toLowerCase())).slice(0, 3) : []; const why = r.ref ? app.events.eligibility(event.id, r.ref) : []; return <div key={r.id} className="lv-reqrow">
      <b>{r.song}</b><small> {r.artist}</small>
      <select value={r.status} onChange={(e) => live.setRequestStatus(r.id, e.target.value as RequestStatus)} aria-label={`Status of ${r.song}`}>{REQUEST_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
      <select value={r.priority} onChange={(e) => app.events.patchRequest(event.id, r.id, { priority: Number(e.target.value) as 1 | 2 | 3 })} aria-label="Priority"><option value={1}>High</option><option value={2}>Normal</option><option value={3}>Low</option></select>
      <select value={r.stageId ?? ""} onChange={(e) => app.events.patchRequest(event.id, r.id, { stageId: e.target.value || null })} aria-label="Preferred stage"><option value="">Any stage</option>{event.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      {r.ref ? <span className="hint">{why.length ? `⚠ ${why[0]}` : "✓ eligible"}</span> : guess.map((t) => <button key={t.ref} className="tiny" onClick={() => app.events.patchRequest(event.id, r.id, { ref: t.ref })} title="Match this library track">Match: {t.title}</button>)}
    </div>; })}
  </div>;
}
