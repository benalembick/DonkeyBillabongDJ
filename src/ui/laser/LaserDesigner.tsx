/**
 * Laser Studio → Designer (LS3A): song-based show timeline.
 * Every edit goes through ShowLibrary (versioned, undoable). Playback is the speakers-only rehearsal channel — never a deck.
 * Virtual only: the Virtual Stage and the on-screen preview are the only outputs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp, useLibraryState } from "../context";
import { PathsSvg } from "./LaserPatterns";
import { usePrompt } from "../library/PromptDialog";
import { EffectThumb, ExportBox, Num, RehearsalBar, showLasersOnStage, copyText, standInResolver, thumbScheduler, useRehearsal, useStudioChange } from "./LaserShared";
import { COMPAT_LABELS } from "../../laser/effects/compat";
import { PARAMS, PARAM_IDS, isDiscrete, type ParamId } from "../../laser/effects/model";
import { drawState } from "../../laser/effects/render";
import { StagePreviewDriver } from "../../laser/stagePreview";
import { evaluateShowFixtures, groupIndex, groupProblems, laneTargetOf } from "../../laser/show/fixtures";
import type { DeckChoice, SyncOutput } from "../../laser/deckSync";
import type { EvalState } from "../../laser/effects/evaluator";
import { VIRTUAL_DEFS } from "../../laser/patterns";
import { EMPTY_SHOW_QUERY, type ShowQuery } from "../../laser/show/ShowLibrary";
import { clipDurationSec, clipEndSec, clipStartSec, copyClips, duplicateClips, findOverlaps, makeClip, moveClip, pasteClips, removeClips, resizeClip, showTempo, snapSeconds, beatToSeconds, secondsToBeat } from "../../laser/show/timeline";
import { clipEffect, evaluateShow, showDuration, type ShowEval } from "../../laser/show/evaluator";
import { SHOW_LIMITS, type Clip, type FixtureGroup, type ShowDoc, type SnapMode } from "../../laser/show/model";
import type { ReportLevel } from "../../laser/show/compat";

let clipBuffer = ""; // in-app clip clipboard (the system clipboard may be denied)
const LBL = 120, RULER = 22, MARKROW = 20, LANE_H = 36, BLACKROW = 18;
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const LEVEL_ICON: Record<ReportLevel, string> = { ok: "✓", info: "ℹ", warn: "⚠", block: "⛔" };

type Drag =
  | { kind: "move"; id: string; startX: number; origStart: number; origLane: string; draft: ShowDoc; moved: boolean }
  | { kind: "resize"; id: string; draft: ShowDoc; moved: boolean }
  | { kind: "scrub" };

export function LaserDesigner({ openId, onOpened }: { openId?: string | null; onOpened?: () => void }) {
  const { laserShows: shows, laserEffects: effects, laserStudio: studio, virtualStage, laserDeckSync: deckSync } = useApp();
  const libState = useLibraryState();
  // LS4 deck sync: follow a deck as the show clock
  const [follow, setFollow] = useState<DeckChoice>("off");
  const [offsetMs, setOffsetMs] = useState(0);
  const [syncOut, setSyncOut] = useState<SyncOutput | null>(null);
  const syncRef = useRef<SyncOutput | null>(null);
  const posRef = useRef(0);
  const showRef = useRef<ShowDoc | null>(null);
  const { r: rehearsal, state: rs } = useRehearsal();
  const sub = useCallback((cb: () => void) => { const a = shows.on("change", cb), b = effects.on("change", cb); return () => { a(); b(); }; }, [shows, effects]);
  useStudioChange(sub);
  const resolve = useMemo(() => standInResolver(studio), [studio]);
  const [id, setId] = useState<string | null>(() => shows.views(EMPTY_SHOW_QUERY, "recent")[0]?.doc.id ?? null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pps, setPps] = useState(40);
  const [tab, setTab] = useState<"effects" | "patterns" | "templates">("effects");
  const [panels, setPanels] = useState({ left: true, right: true, report: false });
  const [msg, setMsg] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [scrub, setScrub] = useState(0);
  const [pos, setPos] = useState(0);
  const [stageOn, setStageOn] = useState(false);
  const [q, setQ] = useState("");
  const [ask, askDialog] = usePrompt();
  const wave = useRef<HTMLCanvasElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const driver = useRef<StagePreviewDriver | null>(null);
  const evalRef = useRef<ShowEval | null>(null);

  useEffect(() => { if (openId) { setId(openId); setSel(new Set()); onOpened?.(); } }, [openId, onOpened]);
  const stored = id ? shows.get(id) : null;
  const show: ShowDoc | null = drag && "draft" in drag ? drag.draft : stored;
  useEffect(() => { if (id && !stored) setId(null); }, [id, stored]);
  useEffect(() => { if (id) shows.markOpened(id); }, [id, shows]);
  useEffect(() => { thumbScheduler().setActive(true); return () => thumbScheduler().setActive(false); }, []);
  useEffect(() => { driver.current = new StagePreviewDriver(virtualStage, 66, (st) => drawState(st, resolve)); return () => { driver.current?.stop(); }; }, [virtualStage]);

  // playhead follows the rehearsal clock when it is running, else the manual scrub position
  const ready = rs.status === "ready";
  const following = follow !== "off";
  useEffect(() => {
    if (following) return;
    let h = 0;
    const loop = () => { setPos(ready ? rehearsal.position() : scrub); h = requestAnimationFrame(loop); };
    if (ready && rs.playing) h = requestAnimationFrame(loop); else setPos(ready ? rehearsal.position() : scrub);
    return () => cancelAnimationFrame(h);
  }, [ready, rs.playing, rehearsal, scrub, following]);
  useEffect(() => {
    if (!following) { setSyncOut(null); syncRef.current = null; return; }
    deckSync.configure({ deck: follow, offsetMs });
    deckSync.setShowTrack(stored?.track?.trackId ?? null);
    let h = 0; let lastKey = "";
    const loop = () => {
      const o = deckSync.update(); syncRef.current = o; setPos(o.seconds);
      const key = `${o.status}|${o.deck}|${o.message}|${o.warnings.join(",")}`; if (key !== lastKey) { lastKey = key; setSyncOut(o); }
      h = requestAnimationFrame(loop);
    };
    h = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(h);
  }, [following, follow, offsetMs, deckSync, stored?.track?.trackId]);
  posRef.current = pos;
  showRef.current = show;

  const ev = useMemo(() => (show ? evaluateShow(show, pos) : null), [show, pos]);
  evalRef.current = ev;
  const resolved = ev?.primary ?? null;
  const paths = resolved ? drawState(resolved, resolve) : [];
  const overlaps = useMemo(() => (show ? findOverlaps(show) : []), [show]);
  const compat = show && stored ? shows.compat(stored) : null;
  const problems = stored ? shows.problems(stored) : [];
  const total = Math.max(30, show ? showDuration(show) + 8 : 30, rs.duration);
  const width = LBL + total * pps;
  const lanesTop = RULER + MARKROW;
  const height = lanesTop + (show?.lanes.length ?? 0) * LANE_H + BLACKROW + 6;
  const tempo = show ? showTempo(show) : { bpm: 120, firstBeat: 0 };

  // mirror the show's loop region onto the rehearsal clock
  useEffect(() => { if (show && ready) rehearsal.setLoop(show.loop.enabled && show.loop.end > show.loop.start ? { enabled: true, start: show.loop.start, end: show.loop.end } : { enabled: false }); }, [show?.loop.enabled, show?.loop.start, show?.loop.end, ready, rehearsal]); // eslint-disable-line react-hooks/exhaustive-deps

  // waveform
  const wf = ready ? rehearsal.waveform() : null;
  useEffect(() => {
    const c = wave.current; if (!c) return;
    const g = c.getContext("2d"); if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    if (!wf) return;
    g.fillStyle = "rgba(120,180,255,0.35)";
    const cw = c.width, ch = c.height;
    for (let x = 0; x < cw; x++) { const sec = (x / cw) * total; const i = Math.floor(sec * wf.rate); const p = wf.peaks[i] ?? 0; const h = p * ch; g.fillRect(x, (ch - h) / 2, 1, Math.max(1, h)); }
  }, [wf, total, rs.duration]);

  // Physical lasers (operator-managed live DMX)
  const [liveOn, setLiveOn] = useState(false);
  useEffect(() => () => { studio.liveDriver().stop(); }, [studio]);
  useEffect(() => { if (liveOn && !show) { studio.liveDriver().stop(); setLiveOn(false); } }, [liveOn, show, studio]);
  const toggleLive = () => {
    const d = studio.liveDriver();
    if (liveOn) { d.stop(); setLiveOn(false); setMsg("Physical lasers set dark."); return; }
    if (d.fixtures().length === 0) { setMsg("No PES laser is patched. Patch one in Lighting → Fixtures & Patch."); return; }
    d.startMap(() => {
      const sh = showRef.current; const m = new Map<string, EvalState | null>();
      const gate = syncRef.current; const dark = !!gate && gate.status !== "off" && !gate.physicalOk; // deck sync: scrub / reverse / paused / wrong track → physical dark
      if (!sh) return m;
      const per = evaluateShowFixtures(sh, posRef.current, d.fixtures().map((f) => f.id));
      for (const [fid, fe] of per) m.set(fid, dark ? null : fe.state);
      return m;
    }); setLiveOn(true);
    setMsg(d.armed ? "Sending the show to the physical lasers (DMX)." : "Live is on, but lighting output is NOT armed — arm it in Lighting to transmit.");
  };
  // Virtual Stage preview
  const toggleStage = () => {
    const d = driver.current; if (!d) return;
    if (stageOn) { d.stop(); setStageOn(false); setMsg("Stage preview cleared."); return; }
    if (d.lasers().length === 0) { setMsg("The Virtual Stage has no laser fixture. Add one on the Virtual Stage tab."); return; }
    d.start(() => evalRef.current?.primary ?? null); setStageOn(true); setMsg("Show preview on the Virtual Stage — virtual only.");
  };
  useEffect(() => { if (stageOn && !show) { driver.current?.stop(); setStageOn(false); } }, [stageOn, show]);

  const update = (f: (s: ShowDoc) => void) => { if (!id) return; const e = shows.update(id, f); if (e) setMsg(e); };
  const secAt = (clientX: number) => { const r = svg.current!.getBoundingClientRect(); return Math.max(0, (clientX - r.left - LBL) / pps); };
  const laneAt = (clientY: number) => { const r = svg.current!.getBoundingClientRect(); const i = Math.floor((clientY - r.top - lanesTop) / LANE_H); return show?.lanes[Math.max(0, Math.min((show?.lanes.length ?? 1) - 1, i))]?.id ?? null; };
  const snapped = (sec: number) => (show ? snapSeconds(tempo, show.snap.mode, show.snap.timeStep, sec) : sec);
  const seek = (sec: number) => { setScrub(sec); if (ready) rehearsal.seek(sec); setPos(sec); };

  const addClip = (effectId: string, laneId?: string, atSec?: number) => {
    if (!show || !id) return;
    const e = effects.get(effectId); if (!e) { setMsg("That effect no longer exists."); return; }
    if (show.clips.length >= SHOW_LIMITS.clips) { setMsg(`A show holds at most ${SHOW_LIMITS.clips} clips.`); return; }
    const lane = laneId ?? show.lanes[0]?.id; if (!lane) { setMsg("Add a lane first."); return; }
    const c = makeClip(show, e, lane, snapped(atSec ?? pos));
    update((s) => { s.clips.push(c); });
    setSel(new Set([c.id])); effects.markUsed(effectId);
  };
  const addPattern = (patternRef: string, name: string) => {
    const e = effects.create(`${name} look`); effects.update(e.id, (d) => { d.basePattern = patternRef; d.category = "Mine"; d.timing = { mode: "bars", duration: 2, loop: "loop" }; });
    addClip(e.id);
  };
  const delSel = () => { if (!show || !sel.size) return; update((s) => { s.clips = removeClips(s, [...sel]).clips; }); setSel(new Set()); };
  const copySel = () => { if (show && sel.size) { const t = copyClips(show, [...sel]); clipBuffer = t; void copyText(t); setMsg(`Copied ${sel.size} clip(s).`); } };
  const pasteSel = async () => {
    if (!show) return;
    try {
      let text = clipBuffer; try { const sys = await navigator.clipboard.readText(); if (sys.includes("dbdj-laser-clips")) text = sys; } catch { /* use the in-app buffer */ }
      const r = pasteClips(show, text, snapped(pos), laneAt2(), Date.now());
      if (!r) { setMsg("The clipboard holds no laser clips."); return; }
      update((s) => { s.clips = r.show.clips; }); setSel(new Set(r.created));
    } catch { setMsg("Clipboard unavailable."); }
  };
  const laneAt2 = () => (show?.clips.find((c) => sel.has(c.id))?.laneId ?? show?.lanes[0]?.id ?? "");
  const dupSel = () => { if (!show || !sel.size) return; const r = duplicateClips(show, [...sel], 60 / tempo.bpm * 4); update((s) => { s.clips = r.show.clips; }); setSel(new Set(r.created)); };
  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName; if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === " ") { e.preventDefault(); if (ready) { if (rs.playing) rehearsal.pause(); else void rehearsal.play(); } }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); delSel(); }
    else if (ctrl && e.key.toLowerCase() === "c") { e.preventDefault(); copySel(); }
    else if (ctrl && e.key.toLowerCase() === "v") { e.preventDefault(); void pasteSel(); }
    else if (ctrl && e.key.toLowerCase() === "d") { e.preventDefault(); dupSel(); }
    else if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); shows.undo(); }
    else if (ctrl && e.key.toLowerCase() === "y") { e.preventDefault(); shows.redo(); }
    else if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); setSel(new Set(show?.clips.map((c) => c.id) ?? [])); }
    else if (e.key === "Escape") setSel(new Set());
  };

  // drag handling on the timeline svg
  const onMove = (e: React.PointerEvent) => {
    if (!drag || !show || !stored) return;
    if (drag.kind === "scrub") { seek(snapped(secAt(e.clientX))); return; }
    if (drag.kind === "move") {
      const dx = (e.clientX - drag.startX) / pps; const lane = laneAt(e.clientY) ?? drag.origLane;
      if (!drag.moved && Math.abs(e.clientX - drag.startX) < 3 && lane === drag.origLane) return;
      const st = snapped(Math.max(0, drag.origStart + dx));
      setDrag({ ...drag, moved: true, draft: moveClip(stored, drag.id, st, lane) });
    } else {
      const end = snapped(secAt(e.clientX));
      setDrag({ ...drag, moved: true, draft: resizeClip(stored, drag.id, end) });
    }
  };
  const onUp = () => {
    if (drag && drag.kind !== "scrub" && drag.moved && id) { const e = shows.replace(id, drag.draft); if (e) setMsg(e); }
    setDrag(null);
  };
  const clipDown = (e: React.PointerEvent, c: Clip, kind: "move" | "resize") => {
    e.stopPropagation(); svg.current?.setPointerCapture(e.pointerId); area.current?.focus();
    setSel((s) => { if (e.shiftKey) { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; } return s.has(c.id) && s.size > 1 ? s : new Set([c.id]); });
    if (!stored) return;
    setDrag(kind === "move" ? { kind, id: c.id, startX: e.clientX, origStart: clipStartSec(showTempo(stored), c), origLane: c.laneId, draft: stored, moved: false } : { kind, id: c.id, draft: stored, moved: false });
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const fx = e.dataTransfer.getData("text/dbdj-effect");
    if (fx && show) addClip(fx, laneAt(e.clientY) ?? undefined, secAt(e.clientX));
  };

  // ───────── track association ─────────
  const useRehearsalTrack = () => {
    const idn = rs.identity; if (!idn) { setMsg("Load a rehearsal track first."); return; }
    update((s) => {
      s.track = { ref: idn.ref, trackId: idn.hash, title: idn.title, artist: idn.artist, durationSec: idn.durationSec, bpm: idn.gridBpm, firstBeat: rs.grid?.firstBeat ?? 0, gridSource: idn.gridSource, analysisVersion: idn.analysisVersion };
      if (rs.grid) s.tempo = { bpm: rs.grid.bpm, firstBeat: rs.grid.firstBeat, source: rs.grid.source };
    });
    setMsg("Track associated by content hash (not by title). Tempo copied from its beat grid.");
  };
  const trackMatch = show?.track?.trackId ? libState.tracks.find((t) => t.trackId === show.track!.trackId) : null;
  const sameTitle = show?.track && !trackMatch ? libState.tracks.filter((t) => t.title === show.track!.title) : [];
  const mismatch = !!(show?.track?.trackId && rs.identity?.hash && show.track.trackId !== rs.identity.hash);
  const openTrack = () => { if (trackMatch) void rehearsal.load({ ref: trackMatch.ref, trackId: trackMatch.trackId, title: trackMatch.title, artist: trackMatch.artist, bpm: trackMatch.bpm, durationMs: trackMatch.durationMs }); };

  // ───────── lists ─────────
  const fxViews = effects.views({ text: q, category: "", tag: "", favouritesOnly: false, source: "all", compat: "all" }, "category");
  const selClip = show && sel.size === 1 ? show.clips.find((c) => sel.has(c.id)) ?? null : null;
  const showList = shows.views(EMPTY_SHOW_QUERY, "recent");
  const markers = show?.markers ?? [];

  return (
    <div className="ls-ds">
      <div className="ls-toolbar">
        <select value={id ?? ""} aria-label="Open show" onChange={(e) => { setId(e.target.value || null); setSel(new Set()); }}><option value="">Open a show…</option>{showList.map((v) => <option key={v.doc.id} value={v.doc.id}>{v.doc.name}{v.problems.length ? " ⚠" : ""}</option>)}</select>
        <button onClick={() => { const s = shows.create(); setId(s.id); setSel(new Set()); setMsg("New blank show (saved automatically)."); }}>New show</button>
        <select aria-label="New from template" value="" onChange={(e) => { if (e.target.value) { const s = shows.createFromTemplate(e.target.value); if (s) { setId(s.id); setSel(new Set()); setMsg(`Created “${s.name}” from a template.`); } } }}><option value="">New from template…</option>{shows.templates().map((t) => <option key={t.id} value={t.id} title={t.description}>{t.name}</option>)}</select>
        <button disabled={!show} onClick={() => void ask("Save as…", show?.name ?? "").then((n) => { if (n && show) { const c = shows.saveAs(show, n); setId(c.id); } })}>Save as…</button>
        <button disabled={!shows.canUndo()} onClick={() => shows.undo()}>Undo</button>
        <button disabled={!shows.canRedo()} onClick={() => shows.redo()}>Redo</button>
        <span className="ls-spacer" />
        {compat && <button className={`ls-chip ls-compat-${compat.creativeLevel}`} onClick={() => setPanels({ ...panels, report: !panels.report })} title="Open the compatibility report">{compat.creativeLevel === "empty" ? "Empty show" : COMPAT_LABELS[compat.creativeLevel as keyof typeof COMPAT_LABELS]}</button>}
        <label>Zoom <input type="range" min={8} max={160} value={pps} aria-label="Timeline zoom" onChange={(e) => setPps(Number(e.target.value))} /></label>
        <label>Snap <select value={show?.snap.mode ?? "beat"} disabled={!show} onChange={(e) => update((s) => { s.snap.mode = e.target.value as SnapMode; })}><option value="off">Off</option><option value="beat">Beat</option><option value="bar">Bar</option><option value="time">Time</option></select></label>
        <button disabled={!show} onClick={toggleStage} aria-pressed={stageOn}>{stageOn ? "Clear stage preview" : "Preview on Virtual Stage"}</button>
        <button title="Open the floating 3D stage: patched lasers are drawn from their real DMX output (scan envelope, beams, shape where known)" onClick={() => setMsg(showLasersOnStage(virtualStage, studio))}>Open stage window</button>
        <button disabled={!show} onClick={toggleLive} aria-pressed={liveOn}>{liveOn ? "Stop physical lasers" : "Send to physical lasers"}</button>
        <label title="Use a DJ deck as the show clock instead of the rehearsal player (read-only: the deck is never controlled)">Follow deck <select aria-label="Follow deck" value={String(follow)} onChange={(e) => { const v = e.target.value; setFollow(v === "off" || v === "auto" ? v : Number(v)); }}><option value="off">Off (rehearsal)</option><option value="auto">Auto</option>{[0, 1, 2, 3].map((d) => <option key={d} value={d}>Deck {d + 1}</option>)}</select></label>
        {following && <label title="Advance (+) or delay (−) the show to compensate output latency. A manual setting — nothing measures it.">Latency <input type="number" aria-label="Latency offset ms" style={{ width: 62 }} min={-1000} max={1000} step={10} value={offsetMs} onChange={(e) => setOffsetMs(Number(e.target.value) || 0)} /> ms</label>}
        {following && syncOut && <span className={syncOut.status === "playing" ? "ls-ready" : "ls-warn"} role="status">{syncOut.deck !== null ? `Deck ${syncOut.deck + 1}: ` : ""}{syncOut.message}</span>}
        <button onClick={() => setPanels({ ...panels, left: !panels.left })}>{panels.left ? "Hide" : "Show"} browser</button>
        <button onClick={() => setPanels({ ...panels, right: !panels.right })}>{panels.right ? "Hide" : "Show"} inspector</button>
      </div>
      <RehearsalBar />
      {askDialog}
      {msg && <p className="ls-note" role="status">{msg}</p>}
      {!show ? (
        <p className="hint">Create a show or open one from the list. Shows save automatically; pick a template to start quickly.</p>
      ) : (
        <div className="ls-ds-body">
          {panels.left && (
            <aside className="ls-ds-left" aria-label="Show browser">
              <div className="ls-row"><button className={tab === "effects" ? "active" : ""} onClick={() => setTab("effects")}>Effects</button><button className={tab === "patterns" ? "active" : ""} onClick={() => setTab("patterns")}>Patterns</button><button className={tab === "templates" ? "active" : ""} onClick={() => setTab("templates")}>Templates</button></div>
              {tab === "effects" && <>
                <input type="search" placeholder="Search effects" aria-label="Search effects" value={q} onChange={(e) => setQ(e.target.value)} />
                <div className="ls-fx-list ls-list">{fxViews.map((v) => (
                  <div key={v.doc.id} className="ls-card" draggable onDragStart={(e) => { e.dataTransfer.setData("text/dbdj-effect", v.doc.id); e.dataTransfer.effectAllowed = "copy"; }}>
                    <EffectThumb effect={v.doc} size={36} resolve={resolve} />
                    <div><b>{v.doc.name}</b><small>{v.doc.category} · {COMPAT_LABELS[v.compat.level]}</small></div>
                    <button onClick={() => addClip(v.doc.id)} title="Add at the playhead">+</button>
                  </div>))}</div>
                <small className="ls-note">Drag onto a lane, or press + to add at the playhead.</small>
              </>}
              {tab === "patterns" && <div className="ls-fx-list ls-list">{VIRTUAL_DEFS.map((d) => <div key={d.id} className="ls-card"><div><b>{d.name}</b><small>virtual · illustrative</small></div><button onClick={() => addPattern(`virtual/${d.id}`, d.name)} title="Create a simple effect from this pattern and add it at the playhead">+</button></div>)}</div>}
              {tab === "templates" && <div className="ls-fx-list ls-list">{shows.templates().map((t) => <div key={t.id} className="ls-card"><div><b>{t.name}</b><small>{t.description}</small></div><button onClick={() => { const s = shows.createFromTemplate(t.id); if (s) { setId(s.id); setMsg(`Created “${s.name}”.`); } }}>Use</button></div>)}</div>}
            </aside>
          )}
          <section className="ls-ds-main">
            <div className="ls-row">
              <button onClick={() => { if (ready) { if (rs.playing) rehearsal.pause(); else void rehearsal.play(); } else setMsg("Load a track or press Simulated clock to play."); }}>{rs.playing ? "Pause" : "Play"}</button>
              <button onClick={() => { rehearsal.stop(); seek(0); }}>Stop</button>
              <button disabled={!ready} onClick={() => { const at = Math.round(pos * 1000) / 1000; void ask("Marker name", "Marker").then((n) => { if (n) update((s) => { s.markers.push({ id: `m${Date.now().toString(36)}`, name: n.slice(0, 60), type: "user", start: at, end: null }); }); }); }}>Add marker</button>
              <button onClick={() => update((s) => { const a = snapped(pos); s.blackouts.push({ id: `b${Date.now().toString(36)}`, start: a, end: a + 4 * 60 / tempo.bpm }); })}>Add blackout (1 bar)</button>
              <button onClick={() => update((s) => { s.lanes.push({ id: `lane${Date.now().toString(36)}`, name: `Lane ${s.lanes.length + 1}`, target: "all", muted: false }); })}>Add lane</button>
              <label><input type="checkbox" checked={show.loop.enabled} onChange={(e) => update((s) => { const cs = s.clips.filter((c) => sel.has(c.id)); const t = showTempo(s); if (cs.length) { s.loop.start = Math.min(...cs.map((c) => clipStartSec(t, c))); s.loop.end = Math.max(...cs.map((c) => clipEndSec(t, c))); } else if (!(s.loop.end > s.loop.start)) { s.loop.start = Math.max(0, pos); s.loop.end = pos + 16 * 60 / t.bpm; } s.loop.enabled = e.target.checked; })} /> Loop {sel.size ? "selection" : "region"}</label>
              <span className="ls-time">{fmt(pos)} · bar {Math.floor(Math.max(0, secondsToBeat(tempo, pos)) / 4) + 1} · beat {(((Math.floor(Math.max(0, secondsToBeat(tempo, pos)) + 1e-9)) % 4) + 4) % 4 + 1}</span>
              <span className="ls-time">{tempo.bpm.toFixed(1)} BPM · {show.tempo.source}</span>
            </div>
            <div className="ls-ds-scroll" ref={area} tabIndex={0} onKeyDown={onKey} aria-label="Show timeline">
              <div style={{ position: "relative", width, height }}>
                <canvas ref={wave} width={Math.max(1, Math.min(8000, Math.round(total * pps)))} height={lanesTop + (show.lanes.length * LANE_H)} style={{ position: "absolute", left: LBL, top: 0, width: total * pps, height: lanesTop + show.lanes.length * LANE_H, pointerEvents: "none" }} aria-hidden="true" />
                <svg ref={svg} width={width} height={height} role="application" aria-label="Laser show timeline"
                  onPointerMove={onMove} onPointerUp={onUp} onDragOver={(e) => { e.preventDefault(); }} onDrop={onDrop}
                  onPointerDown={(e) => { area.current?.focus(); if (e.clientY - svg.current!.getBoundingClientRect().top < lanesTop) { svg.current?.setPointerCapture(e.pointerId); setDrag({ kind: "scrub" }); seek(snapped(secAt(e.clientX))); } else setSel(new Set()); }}>
                  <rect x={LBL} y={0} width={total * pps} height={RULER} fill="#10131a" />
                  {Array.from({ length: Math.ceil(total) + 1 }, (_, s) => <g key={`t${s}`}>{pps >= 20 || s % 5 === 0 ? <><line x1={LBL + s * pps} x2={LBL + s * pps} y1={RULER - 6} y2={RULER} stroke="#667" /><text x={LBL + s * pps + 2} y={RULER - 8} fontSize={9} fill="#889">{s % 60 === 0 ? `${s / 60}m` : s % 5 === 0 ? `${s}s` : ""}</text></> : null}</g>)}
                  {(() => { const out: React.ReactElement[] = []; const first = Math.ceil(secondsToBeat(tempo, 0)); const last = Math.floor(secondsToBeat(tempo, total)); const maxLines = 1500; const step = pps * 60 / tempo.bpm < 6 ? 4 : 1; for (let b = first, n = 0; b <= last && n < maxLines; b++, n++) { if (b % step) continue; const x = LBL + beatToSeconds(tempo, b) * pps; const bar = b % 4 === 0; out.push(<line key={`b${b}`} x1={x} x2={x} y1={bar ? 0 : RULER - 8} y2={lanesTop + show.lanes.length * LANE_H} stroke={bar ? "#ffffff" : "#ffffff"} strokeOpacity={bar ? 0.16 : 0.06} />); if (bar && pps * 240 / tempo.bpm > 30) out.push(<text key={`n${b}`} x={x + 2} y={10} fontSize={9} fill="#9ab">{b / 4 + 1}</text>); } return out; })()}
                  {show.loop.enabled && show.loop.end > show.loop.start && <rect x={LBL + show.loop.start * pps} y={0} width={(show.loop.end - show.loop.start) * pps} height={RULER} fill="#3fa" opacity={0.25}><title>Loop region</title></rect>}
                  <text x={4} y={RULER - 6} fontSize={10} fill="#889">time · bars</text>
                  <text x={4} y={RULER + MARKROW - 6} fontSize={10} fill="#889">markers</text>
                  {markers.map((m) => <g key={m.id}><line x1={LBL + m.start * pps} x2={LBL + m.start * pps} y1={RULER} y2={lanesTop + show.lanes.length * LANE_H} stroke="#ffd259" strokeOpacity={0.5} strokeDasharray="3 3" /><text x={LBL + m.start * pps + 3} y={RULER + 13} fontSize={10} fill="#ffd259">{m.name}</text></g>)}
                  {rs.markers.filter((m) => m.origin !== "user").map((m) => <g key={`t${m.id}`}><line x1={LBL + m.start * pps} x2={LBL + m.start * pps} y1={RULER} y2={RULER + MARKROW} stroke={m.origin === "confirmed-tracer" ? "#7dff9a" : "#8aa"} strokeWidth={2} /><text x={LBL + m.start * pps + 3} y={RULER + 13} fontSize={9} fill={m.origin === "confirmed-tracer" ? "#7dff9a" : "#8aa"}>{m.name}{m.origin === "analysed-tracer" ? " ~" : ""}</text></g>)}
                  {show.lanes.map((l, i) => { const y = lanesTop + i * LANE_H; return <g key={l.id}><rect x={0} y={y} width={width} height={LANE_H} fill={i % 2 ? "#0c0f15" : "#0e121a"} fillOpacity={0.55} stroke="#222" /><text x={6} y={y + 15} fontSize={11} fill={l.muted ? "#666" : "#cde"}>{l.name}</text><text x={6} y={y + 28} fontSize={9} fill="#789">target: {l.target}{l.muted ? " · muted" : ""}</text></g>; })}
                  {show.blackouts.map((b) => <g key={b.id}><rect x={LBL + b.start * pps} y={lanesTop} width={(b.end - b.start) * pps} height={show.lanes.length * LANE_H} fill="#000" fillOpacity={0.45} /><rect x={LBL + b.start * pps} y={lanesTop + show.lanes.length * LANE_H + 2} width={(b.end - b.start) * pps} height={BLACKROW - 4} fill="#222" stroke="#999" onPointerDown={(e) => { e.stopPropagation(); setSel(new Set([`bo:${b.id}`])); }}><title>{`Blackout ${fmt(b.start)}–${fmt(b.end)}`}</title></rect></g>)}
                  <text x={4} y={lanesTop + show.lanes.length * LANE_H + 14} fontSize={10} fill="#889">blackout</text>
                  {show.clips.map((c) => {
                    const li = show.lanes.findIndex((l) => l.id === c.laneId); if (li < 0) return null;
                    const t = showTempo(show); const x = LBL + clipStartSec(t, c) * pps; const w = Math.max(4, clipDurationSec(t, c) * pps);
                    const covered = ev?.active.find((a) => a.clipId === c.id)?.covered;
                    const missing = !effects.get(c.effectId);
                    const isSel = sel.has(c.id); const y = lanesTop + li * LANE_H + 3;
                    return <g key={c.id} data-clip={c.id} opacity={c.muted ? 0.45 : 1}>
                      <rect x={x} y={y} width={w} height={LANE_H - 6} rx={4} fill={missing ? "#5a2a2a" : covered ? "#3a3a4a" : "#2c5f86"} stroke={isSel ? "#fff" : "#9cf"} strokeWidth={isSel ? 2 : 1} style={{ cursor: "grab" }} onPointerDown={(e) => clipDown(e, c, "move")}><title>{`${c.label || c.snapshot.name} — ${fmt(clipStartSec(t, c))} for ${clipDurationSec(t, c).toFixed(2)} s${missing ? " (library effect missing; the show keeps its snapshot)" : ""}`}</title></rect>
                      <text x={x + 5} y={y + 14} fontSize={11} fill="#fff" pointerEvents="none">{(c.label || c.snapshot.name).slice(0, Math.max(0, Math.floor(w / 6.5)))}</text>
                      <rect x={x + w - 6} y={y} width={6} height={LANE_H - 6} fill="#9cf" opacity={0.55} style={{ cursor: "ew-resize" }} onPointerDown={(e) => clipDown(e, c, "resize")} />
                    </g>;
                  })}
                  <line x1={LBL + pos * pps} x2={LBL + pos * pps} y1={0} y2={height} stroke="#ff4d6d" strokeWidth={1.5} pointerEvents="none" />
                </svg>
              </div>
            </div>
            <div className="ls-ds-preview">
              <PathsSvg paths={paths} colour={typeof resolved?.params.colour === "string" ? resolved.params.colour : "#40ff70"} size={140} />
              <div>
                <p className="ls-banner" role="note">ON-SCREEN PREVIEW — press “Send to physical lasers” to output the show to the real lasers.</p>
                <small>{ev?.blackout ? `Blackout (${ev.blackoutBy})` : resolved ? `Now: ${show.clips.find((c) => c.id === resolved.clipId)?.snapshot.name ?? "—"}` : "No active clip"} · {ev?.active.length ?? 0} active · {overlaps.length} overlap(s)</small>
                {ev && ev.conflicts.length > 0 && <small className="ls-warn">{ev.conflicts[0]}</small>}
                {ev && ev.warnings.length > 0 && <small className="ls-note">{ev.warnings[0]}</small>}
              </div>
            </div>
          </section>
          {panels.right && (
            <aside className="ls-ds-right" aria-label="Show inspector">
              {selClip ? <ClipInspector show={show} clip={selClip} update={update} />
                : <ShowInspector show={show} update={update} rs={rs} useRehearsalTrack={useRehearsalTrack} mismatch={mismatch} trackMatch={!!trackMatch} sameTitle={sameTitle.length} openTrack={openTrack} problems={problems} />}
            </aside>
          )}
        </div>
      )}
      {panels.report && compat && (
        <div className="ls-report" role="region" aria-label="Compatibility report">
          <h4>Show compatibility report</h4>
          <p className="ls-note">Five separate questions. None of them is a safety approval or an authorisation, and none confirms physical hardware acceptance.</p>
          {(["creative", "references", "timing", "overlaps", "operation"] as const).map((ax) => (
            <div key={ax}><b>{ax[0].toUpperCase() + ax.slice(1)} — {LEVEL_ICON[compat.axes[ax]]} {compat.axes[ax]}</b>
              <ul>{compat.items.filter((i) => i.axis === ax).map((i, k) => <li key={k}>{LEVEL_ICON[i.level]} {i.text}</li>)}</ul></div>
          ))}
        </div>
      )}
    </div>
  );
}

function ClipInspector({ show, clip, update }: { show: ShowDoc; clip: Clip; update: (f: (s: ShowDoc) => void) => void }) {
  const { laserEffects: effects, laserShows: shows } = useApp();
  const t = showTempo(show);
  const lib = effects.get(clip.effectId);
  const stale = lib && lib.revision !== clip.effectRevision;
  const eff = clipEffect(clip);
  const edit = (f: (c: Clip) => void) => update((s) => { const c = s.clips.find((x) => x.id === clip.id); if (c) f(c); });
  return (
    <div>
      <h4>Clip</h4>
      <label>Label<input value={clip.label} placeholder={clip.snapshot.name} maxLength={80} onChange={(e) => edit((c) => { c.label = e.target.value; })} /></label>
      <p><b>{clip.snapshot.name}</b> <small>snapshot r{clip.effectRevision}{lib ? ` · library r${lib.revision}` : " · library effect missing"}</small></p>
      {stale && <p className="ls-warn">The library effect changed since this clip was added. The clip still plays its own snapshot. <button onClick={() => { const e = shows.updateClipFromLibrary(show.id, clip.id); if (e) alert(e); }}>Update from library</button></p>}
      <div className="ls-grid-2">
        <Num label="Start (s)" value={clipStartSec(t, clip)} min={0} max={36000} step={0.1} onCommit={(v) => { const n = moveClipDoc(show, clip.id, v); update((s) => { s.clips = n.clips; }); }} />
        <Num label="Length (s)" value={clipDurationSec(t, clip)} min={0.05} max={36000} step={0.1} onCommit={(v) => { const n = resizeClip(show, clip.id, clipStartSec(t, clip) + v); update((s) => { s.clips = n.clips; }); }} />
        <label>Lane<select value={clip.laneId} onChange={(e) => edit((c) => { c.laneId = e.target.value; })}>{show.lanes.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>Loop override<select value={clip.loop ?? ""} onChange={(e) => edit((c) => { c.loop = (e.target.value || null) as Clip["loop"]; })}><option value="">Effect default ({clip.snapshot.timing.loop})</option><option value="loop">Loop</option><option value="once">Once</option><option value="pingpong">Ping-pong</option></select></label>
        <label><input type="checkbox" checked={clip.muted} onChange={(e) => edit((c) => { c.muted = e.target.checked; })} /> Mute clip</label>
      </div>
      <h4>Overrides <small>(replace the effect's static values)</small></h4>
      <div className="ls-grid-2">{PARAM_IDS.filter((p) => p !== "pattern").map((p) => <OverrideField key={p} p={p} clip={clip} cur={eff.base[p] ?? PARAMS[p].def} edit={edit} />)}</div>
      <div className="ls-row"><button onClick={() => update((s) => { s.clips = removeClips(s, [clip.id]).clips; })}>Delete clip</button><button onClick={() => { const r = duplicateClips(show, [clip.id], 4 * 60 / t.bpm); update((s) => { s.clips = r.show.clips; }); }}>Duplicate</button></div>
    </div>
  );
}
const moveClipDoc = (show: ShowDoc, id: string, sec: number): ShowDoc => moveClip(show, id, sec);

function OverrideField({ p, clip, cur, edit }: { p: ParamId; clip: Clip; cur: number | string | boolean; edit: (f: (c: Clip) => void) => void }) {
  const m = PARAMS[p]; const set = clip.overrides[p] !== undefined;
  const put = (v: number | string | boolean) => edit((c) => { c.overrides[p] = v; });
  return <label className={set ? "ls-overridden" : ""}>{m.label}{set ? " ●" : ""}
    {m.kind === "bool" ? <input type="checkbox" checked={cur === true} onChange={(e) => put(e.target.checked)} /> : p === "colour" ? <input type="color" value={String(cur)} onChange={(e) => put(e.target.value)} /> : !isDiscrete(p) ? <Num value={Number(cur)} min={m.min} max={m.max} step={0.05} onCommit={(v) => put(v)} /> : null}
    {set && <button aria-label={`Clear ${m.label} override`} onClick={() => edit((c) => { delete c.overrides[p]; })}>✕</button>}
  </label>;
}

function ShowInspector({ show, update, rs, useRehearsalTrack, mismatch, trackMatch, sameTitle, openTrack, problems }: { show: ShowDoc; update: (f: (s: ShowDoc) => void) => void; rs: ReturnType<typeof useRehearsal>["state"]; useRehearsalTrack: () => void; mismatch: boolean; trackMatch: boolean; sameTitle: number; openTrack: () => void; problems: string[] }) {
  return (
    <div>
      <h4>Show</h4>
      <label>Name<input value={show.name} maxLength={80} onChange={(e) => update((s) => { s.name = e.target.value; })} /></label>
      <label>Description<textarea value={show.description} maxLength={1000} onChange={(e) => update((s) => { s.description = e.target.value; })} /></label>
      <label>Category<input value={show.category} maxLength={40} onChange={(e) => update((s) => { s.category = e.target.value; })} /></label>
      <h4>Tempo</h4>
      <div className="ls-grid-2">
        <Num label="BPM" value={show.tempo.bpm} min={40} max={240} step={0.1} onCommit={(v) => update((s) => { s.tempo.bpm = v; s.tempo.source = "manual-bpm"; })} />
        <Num label="First beat (s)" value={show.tempo.firstBeat} min={0} max={600} step={0.01} onCommit={(v) => update((s) => { s.tempo.firstBeat = v; })} />
      </div>
      <small className="ls-note">Constant tempo, 4/4 only. {show.tempo.source === "manual-bpm" ? "This tempo is a manual value — clips will not follow the real beats of a track." : `Source: ${show.tempo.source}.`}</small>
      <h4>Song</h4>
      {show.track ? (
        <div>
          <p><b>{show.track.title || "Untitled"}</b> {show.track.artist && `— ${show.track.artist}`}<br /><small>{fmt(show.track.durationSec)} · {show.track.bpm?.toFixed(1) ?? "?"} BPM · grid {show.track.gridSource} · {show.track.trackId ? `id ${show.track.trackId.slice(0, 10)}…` : "no content identity"}</small></p>
          {mismatch && <p className="ls-warn" role="alert">The loaded rehearsal audio is a different recording from the one this show was designed against (content differs). Timing may not line up.</p>}
          {!trackMatch && <p className="ls-warn">This track is not in the library (identity is by audio content, never title).{sameTitle > 0 ? ` ${sameTitle} library track(s) share the title but are NOT assumed to be the same audio.` : ""}</p>}
          {trackMatch && <button onClick={openTrack}>Load this track for rehearsal</button>}
          <button onClick={() => update((s) => { s.track = null; })}>Detach track</button>
        </div>
      ) : <p className="hint">No song attached — the show uses the tempo above.</p>}
      <button disabled={rs.status !== "ready" || rs.mode !== "audio"} title={rs.mode === "synthetic" ? "The simulated clock has no audio identity" : ""} onClick={useRehearsalTrack}>{show.track ? "Re-associate with rehearsal track" : "Associate rehearsal track"}</button>
      {rs.markers.some((m) => m.origin !== "user") && <button onClick={() => update((s) => { for (const m of rs.markers.filter((x) => x.origin !== "user")) if (!s.markers.some((q) => q.start === m.start && q.name === m.name)) s.markers.push({ id: `m${Date.now().toString(36)}${s.markers.length}`, name: m.name, type: m.type, start: m.start, end: m.end }); })}>Copy track sections as markers</button>}
      <GroupsEditor show={show} update={update} />
      <h4>Lanes</h4>
      <ul className="ls-layers">{show.lanes.map((l, i) => <li key={l.id}>
        <input value={l.name} aria-label="Lane name" maxLength={40} onChange={(e) => update((s) => { s.lanes[i].name = e.target.value; })} />
        <select aria-label="Lane target" value={l.target} title="Which lasers this lane drives. A fixture lane beats a group lane, which beats All." onChange={(e) => update((s) => { s.lanes[i].target = e.target.value; })}>
          <option value="all">All lasers</option>
          {show.groups.map((g) => <option key={g.id} value={`group:${g.id}`}>Group: {g.name}</option>)}
          <FixtureOptions />
          {!["all"].includes(l.target) && !show.groups.some((g) => `group:${g.id}` === l.target) && laneTargetOf(l.target).kind === "group" && <option value={l.target}>Missing group</option>}
        </select>
        <label title="Muted lanes are skipped"><input type="checkbox" checked={l.muted} onChange={(e) => update((s) => { s.lanes[i].muted = e.target.checked; })} /> mute</label>
        <button aria-label="Delete lane" disabled={show.lanes.length <= 1} onClick={() => update((s) => { if (s.clips.some((c) => c.laneId === l.id)) { return; } s.lanes.splice(i, 1); })} title={show.clips.some((c) => c.laneId === l.id) ? "Remove or move the lane's clips first" : "Delete lane"}>✕</button>
      </li>)}</ul>
      <h4>Blackout regions</h4>
      <ul className="ls-layers">{show.blackouts.map((b, i) => <li key={b.id}><Num value={b.start} min={0} step={0.1} width={64} onCommit={(v) => update((s) => { s.blackouts[i].start = v; })} />–<Num value={b.end} min={0} step={0.1} width={64} onCommit={(v) => update((s) => { s.blackouts[i].end = Math.max(s.blackouts[i].start + 0.05, v); })} /><button aria-label="Delete blackout" onClick={() => update((s) => { s.blackouts.splice(i, 1); })}>✕</button></li>)}{show.blackouts.length === 0 && <li className="hint">None.</li>}</ul>
      <h4>Markers</h4>
      <ul className="ls-layers">{show.markers.map((m, i) => <li key={m.id}><input value={m.name} aria-label="Marker name" onChange={(e) => update((s) => { s.markers[i].name = e.target.value; })} /><small>{fmt(m.start)}</small><button aria-label="Delete marker" onClick={() => update((s) => { s.markers.splice(i, 1); })}>✕</button></li>)}{show.markers.length === 0 && <li className="hint">None.</li>}</ul>
      {problems.length > 0 && <p className="ls-warn">{problems.join(" · ")}</p>}
    </div>
  );
}

// ───────────── Show library (Library section) ─────────────
export function ShowLibraryPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const { laserShows: lib } = useApp();
  const sub = useCallback((cb: () => void) => lib.on("change", cb), [lib]);
  useStudioChange(sub);
  const [q, setQ] = useState<ShowQuery>(EMPTY_SHOW_QUERY);
  const [sort, setSort] = useState<"name" | "recent" | "updated">("recent");
  const [msg, setMsg] = useState("");
  const [ask, askDialog] = usePrompt();
  const [exported, setExported] = useState<string | null>(null);
  const views = lib.views(q, sort);
  return (
    <div className="ls-showlib">
      <h3>Saved shows</h3>
      <div className="ls-row">
        <input type="search" placeholder="Search shows" aria-label="Search shows" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} />
        <select aria-label="Track filter" value={q.track} onChange={(e) => setQ({ ...q, track: e.target.value as ShowQuery["track"] })}><option value="all">All</option><option value="with">With a song</option><option value="without">Without a song</option></select>
        <label><input type="checkbox" checked={q.favouritesOnly} onChange={(e) => setQ({ ...q, favouritesOnly: e.target.checked })} /> ★ only</label>
        <label><input type="checkbox" checked={q.problems} onChange={(e) => setQ({ ...q, problems: e.target.checked })} /> Problems only</label>
        <select aria-label="Sort shows" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="recent">Recently opened</option><option value="updated">Updated</option><option value="name">Name</option></select>
        <button onClick={() => void ask("Paste a shows bundle (JSON) to import").then((t) => { if (t) { const r = lib.importShows(t); setMsg(r.ok ? `Imported ${r.imported} show(s), skipped ${r.skipped}.` : `Import failed: ${r.error}`); } })}>Import…</button>
        <button onClick={() => { const t = lib.exportShows(); setExported(t); setMsg(`Exported ${lib.all().length} show(s) — copy them from the box below.`); }}>Export all</button>
      </div>
      {askDialog}
      {msg && <p role="status" className="ls-note">{msg}</p>}
      {exported !== null && <ExportBox title="Shows export" text={exported} onClose={() => setExported(null)} />}
      {views.length === 0 ? <p className="hint">No shows yet. Create one in the Designer.</p> : (
        <ul className="ls-showlist">{views.map((v) => (
          <li key={v.doc.id}>
            <button className="ls-fav" aria-label="Favourite" onClick={() => lib.setFavourite(v.doc.id, !v.doc.favourite)}>{v.doc.favourite ? "★" : "☆"}</button>
            <b>{v.doc.name}</b> <small>{v.doc.track ? `♪ ${v.doc.track.title}` : "no song"} · {v.doc.clips.length} clip(s) · {COMPAT_LABELS[v.compat.creativeLevel as keyof typeof COMPAT_LABELS] ?? "empty"}</small>
            {v.problems.map((p) => <span key={p} className="ls-warn"> ⚠ {p}</span>)}
            <button onClick={() => onOpen(v.doc.id)}>Open</button>
            <button onClick={() => void ask("Rename show", v.doc.name).then((n) => { if (n) lib.update(v.doc.id, (s) => { s.name = n.slice(0, 80); }); })}>Rename</button>
            <button onClick={() => lib.duplicate(v.doc.id)}>Duplicate</button>
            <button onClick={() => { const t = lib.exportShows([v.doc.id]); setExported(t); setMsg("Exported this show — copy it from the box below."); }}>Export</button>
            <button onClick={() => { if (confirm(`Delete “${v.doc.name}”?`)) lib.remove(v.doc.id); }}>Delete</button>
          </li>))}</ul>
      )}
    </div>
  );
}

/** `<option>`s for the patched lasers (lane target "fixture:<id>"). */
function FixtureOptions() {
  const { laserStudio: studio } = useApp();
  return <>{studio.liveDriver().fixtures().map((f) => <option key={f.id} value={`fixture:${f.id}`}>Laser: {f.name ?? f.id}</option>)}</>;
}

/** LS3B: named groups of patched lasers (same / chase, reverse, mirror alternate). Members are chased in the order they were ticked. */
function GroupsEditor({ show, update }: { show: ShowDoc; update: (f: (s: ShowDoc) => void) => void }) {
  const { laserStudio: studio } = useApp();
  const patched = studio.liveDriver().fixtures();
  const problems = groupProblems(show, patched.map((f) => f.id));
  const label = (id: string) => patched.find((f) => f.id === id)?.name ?? `${id} (not patched)`;
  return (
    <>
      <h4>Laser groups</h4>
      {patched.length === 0 && <p className="hint">No laser is patched yet (Lighting → Fixtures & Patch). Groups need patched lasers.</p>}
      <ul className="ls-layers">{show.groups.map((g, gi) => (
        <li key={g.id} style={{ display: "block" }}>
          <div className="ls-row">
            <input value={g.name} aria-label="Group name" maxLength={40} onChange={(e) => update((s) => { s.groups[gi].name = e.target.value; })} />
            <select aria-label="Group mode" value={g.mode} onChange={(e) => update((s) => { s.groups[gi].mode = e.target.value as FixtureGroup["mode"]; })}><option value="same">Same on all</option><option value="chase">Chase</option></select>
            {g.mode === "chase" && <Num label="Step (beats)" value={g.stepBeats} min={0} max={16} step={0.25} width={56} onCommit={(v) => update((s) => { s.groups[gi].stepBeats = v; })} />}
            {g.mode === "chase" && <label><input type="checkbox" checked={g.reverse} onChange={(e) => update((s) => { s.groups[gi].reverse = e.target.checked; })} /> reverse</label>}
            <label title="Flip horizontal position and rotation on every second laser"><input type="checkbox" checked={g.mirrorAlternate} onChange={(e) => update((s) => { s.groups[gi].mirrorAlternate = e.target.checked; })} /> mirror alternate</label>
            <button aria-label="Delete group" onClick={() => update((s) => { const id = s.groups[gi].id; s.groups.splice(gi, 1); for (const l of s.lanes) if (l.target === `group:${id}`) l.target = "all"; })}>✕</button>
          </div>
          <div className="ls-row">{patched.map((f) => { const on = g.fixtureIds.includes(f.id); return <label key={f.id}><input type="checkbox" checked={on} onChange={(e) => update((s) => { const m = s.groups[gi].fixtureIds; if (e.target.checked && !m.includes(f.id)) m.push(f.id); if (!e.target.checked) s.groups[gi].fixtureIds = m.filter((x) => x !== f.id); })} /> {f.name ?? f.id}{on ? ` (#${groupIndex(g, f.id) + 1})` : ""}</label>; })}
            {g.fixtureIds.filter((id) => !patched.some((f) => f.id === id)).map((id) => <small key={id} className="ls-warn">{label(id)}</small>)}</div>
        </li>
      ))}</ul>
      <button disabled={show.groups.length >= SHOW_LIMITS.groups || patched.length === 0} onClick={() => update((s) => { s.groups.push({ id: `g${Date.now().toString(36)}`, name: `Group ${s.groups.length + 1}`, fixtureIds: patched.map((f) => f.id), mode: "same", stepBeats: 0.5, reverse: false, mirrorAlternate: false }); })}>Add group (all patched lasers)</button>
      {problems.map((p) => <small key={p} className="ls-warn" role="status">{p}</small>)}
    </>
  );
}
