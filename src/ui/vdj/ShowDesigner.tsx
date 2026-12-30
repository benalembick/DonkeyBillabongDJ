/** Visual Show Designer: multi-track timeline (scenes, triggers, markers), show transport, validation, templates and projects. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import type { VdjStudio } from "../../vdj/studio/VdjStudio";
import { Sec, SecNav } from "./StudioSection";
import { buildPack, readPack } from "../../vdj/show/showPack";
import { applyPackage, exportPackage, showPackBridge, type PackHost } from "../../unified/showPackageIO";
import type { ImportSummary } from "../../unified/showPackageApply";
import { CLIP_KIND_LABEL, LX_KINDS, MAX_CLIPS, MAX_TRACKS, SHOW_TEMPLATES, ShowRunner, ShowStore, TRIGGERS, isLx, newShowId, prepareShow, resizeClip, snapMs, splitClip, validateShow, type ClipKind, type ShowClip, type ShowIssue, type TriggerName, type VisualShow } from "../../vdj/show/visualShow";
import { useApp } from "../context";
import { applyLx, lxHas, type ShowLxDeps } from "../../unified/showHost";
import { EFFECTS } from "../../lighting/performance/effects";
import { openOnlineMedia } from "../media-studio/shared";

interface Ctx { store: ShowStore; runner: ShowRunner }
const ctxs = new WeakMap<LayerStudio, Ctx>();
type App = ReturnType<typeof useApp>;
const lxDeps = (app: App): ShowLxDeps => ({
  unified: { takeCoordinated: (id) => app.unified.takeCoordinated(id), recallScene: (id, m) => app.unified.recallScene(id, m), hasScene: (id) => app.unified.doc.scenes.some((x) => x.id === id), usePalette: (id) => app.unified.usePalette(id), hasPalette: (id) => app.unified.doc.palettes.some((p) => p.id === id) },
  lx: { fixtures: () => app.lightingPerformance.fixtures(), groups: () => app.lightingPerformance.groups(), scenes: () => app.lightingPerformance.scenes(), effectPresets: () => app.lightingPerformance.effectPresets(),
    launchScene: (n) => app.lightingPerformance.launchScene(n), automate: (p) => app.lightingPerformance.automate(p), setGroupLevel: (g, v) => app.lightingPerformance.setGroupLevel(g, v),
    moveReason: (id) => { const f = app.lightingPerformance.fixtures().find((x) => x.id === id); return f ? app.lightingPerformance.moveReason(f) : "unknown fixture"; },
    isMovement: (t) => EFFECTS.find((e) => e.type === t)?.family === "movement", isArmed: () => app.lighting.isArmed() },
  pk: {
    has: (k, id) => k === "session" ? !!app.sessions.get(id) : k === "pattern" ? app.rhythm.allPatterns().some((p) => p.id === id) : k === "macro" ? !!app.macros.get(id) : app.performanceSound.library.get(id) !== null,
    session: (id) => { const r = app.sessions.activate(id, "now"); return r.ok ? `session “${app.sessions.get(id)?.name ?? id}” recalled${r.warnings.length ? `; ${r.warnings.length} note(s)` : ""}.` : r.warnings[0] ?? "session not recalled."; },
    pattern: (id, on) => { app.rhythm.update(on ? { mode: "pattern", patternId: id } : { mode: "off" }); return on ? "pattern started." : "pattern stopped."; },
    macro: (id) => { app.macros.trigger(id); return "macro fired."; },
    instrument: (id) => { app.performanceSound.selectPreset(id); return "instrument selected."; },
  },
});
function ctxFor(studio: LayerStudio, vdj: VdjStudio, app: App): Ctx {
  let c = ctxs.get(studio);
  if (!c) {
    let savedTr: { kind: "cut" | "fade" | "dissolve" | "wipe" | "slide" | "zoom"; ms: number } | null = null;
    const runner = new ShowRunner({ lx: (e, mode) => applyLx(lxDeps(app), e, mode),
      transition: (tr) => { if (tr) { savedTr = studio.getState().transition; studio.setTransition(tr); } else if (savedTr) { studio.setTransition(savedTr); savedTr = null; } },
      prepareScene: (id) => studio.prepare(id), takePrepared: () => studio.take(), trigger: (t) => { studio.triggerAnims(t); }, blackoutActive: () => vdj.getState().blackout, say: () => undefined });
    setInterval(() => runner.tick(), 30);   // the runner is a singleton so a running show keeps going while you change tabs
    c = { store: new ShowStore(), runner }; ctxs.set(studio, c);
  }
  return c;
}
const fmt = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const LABEL_W = 176, ROW_H = 30, RULER_H = 22;
type Drag = { clipId: string; track: number; startX: number; t0: number; moved: boolean } | { resize: "start" | "end"; clipId: string; startX: number; t0: number; d0: number } | { marker: string; startX: number; t0: number } | { scrub: true } | null;

export function ShowDesigner({ studio, vdj }: { studio: LayerStudio; vdj: VdjStudio }) {
  const app = useApp(); const { store, runner } = ctxFor(studio, vdj, app);
  const [snap, setSnap] = useState(true); const [snapBeats, setSnapBeats] = useState(1); const [addKind, setAddKind] = useState<ClipKind>("uscene");
  const dep = lxDeps(app);
  const tempo = () => { const v = studio.clock.view(); return v.bpm > 0 ? { bpm: v.bpm, bt: v.bt } : null; };
  const sn = (t: number) => snapMs(t, tempo(), snapBeats, snap);
  const ls = useSyncExternalStore(studio.subscribe, studio.getState);
  useSyncExternalStore(runner.subscribe, () => runnerSnap(runner));
  const [show, setShow] = useState<VisualShow>(() => store.list()[0] ?? SHOW_TEMPLATES[0].build());
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);         // px per second
  const [msg, setMsg] = useState("");
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [issues, setIssues] = useState<ShowIssue[]>([]);
  const [saved, setSaved] = useState(0);
  const wrap = useRef<HTMLDivElement>(null); const drag = useRef<Drag>(null);
  const pxs = Math.max(2, 12 * zoom);
  const state = runner.state();
  const running = state.mode !== "edit";
  const w = Math.max(600, (show.durMs / 1000) * pxs);
  const hasScene = (id: string) => ls.scenes.some((s) => s.id === id);
  useEffect(() => { void studio.refreshScenes(); }, [studio]);
  useEffect(() => { setIssues(validateShow(show, { live: true, hasScene, has: (k, r) => lxHas(dep, k, r) })); }, [show, ls.scenes, app.unified.getState().rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  void saved;

  // Undo / redo: every edit records the previous document once (a whole drag is ONE step).
  const hist = useRef<{ past: string[]; future: string[]; dragRecorded: boolean }>({ past: [], future: [], dragRecorded: false });
  const clip = useRef<{ clip: ShowClip; kind: ClipKind } | null>(null);
  const showRef = useRef(show); showRef.current = show;
  const lockedClip = (id: string) => show.tracks.some((t) => t.locked && t.clips.some((c) => c.id === id));
  const edit = (f: (s: VisualShow) => VisualShow) => {
    if (running) { setMsg("Stop the show to edit it (a running show uses a frozen snapshot)."); return; }
    const h = hist.current; if (!(drag.current && h.dragRecorded)) { h.past.push(JSON.stringify(showRef.current)); if (h.past.length > 100) h.past.shift(); h.future = []; if (drag.current) h.dragRecorded = true; }
    setShow((s) => f(JSON.parse(JSON.stringify(s))));
  };
  const undo = () => { if (running) return; const h = hist.current; const p = h.past.pop(); if (!p) return; h.future.push(JSON.stringify(showRef.current)); setShow(JSON.parse(p)); setSel(null); setMsg("Undone."); };
  const redo = () => { if (running) return; const h = hist.current; const p = h.future.pop(); if (!p) return; h.past.push(JSON.stringify(showRef.current)); setShow(JSON.parse(p)); setSel(null); setMsg("Redone."); };
  const duplicateClip = (id: string) => { const tr = show.tracks.find((t) => t.clips.some((c) => c.id === id)); const c = tr?.clips.find((x) => x.id === id); if (!tr || !c) return; if (tr.locked) { setMsg("That track is locked."); return; }
    const nid = newShowId("c"); edit((s) => { if (s.tracks.flatMap((t) => t.clips).length >= MAX_CLIPS) return s; const t2 = s.tracks.find((t) => t.id === tr.id)!; const at = Math.min(s.durMs - 100, c.t + c.dur); t2.clips.push({ ...JSON.parse(JSON.stringify(c)), id: nid, t: at }); t2.clips.sort((a, b) => a.t - b.t); return s; }); setSel(nid); setMsg("Duplicated the clip after the original."); };
  const copyClip = (id: string) => { for (const t of show.tracks) { const c = t.clips.find((x) => x.id === id); if (c) { clip.current = { clip: JSON.parse(JSON.stringify(c)), kind: c.kind }; setMsg("Clip copied."); } } };
  const pasteClip = () => { const cb = clip.current; if (!cb) { setMsg("Nothing copied."); return; }
    const ti = show.tracks.findIndex((t) => !t.locked && t.clips.length > 0 && t.clips.every((c) => c.kind === cb.kind)); const ti2 = ti >= 0 ? ti : show.tracks.findIndex((t) => !t.locked); if (ti2 < 0) { setMsg("Every track is locked."); return; }
    const nid = newShowId("c"); edit((s) => { if (s.tracks.flatMap((t) => t.clips).length >= MAX_CLIPS) return s; const t = s.tracks[ti2]!; const at = sn(Math.min(s.durMs - 100, state.pos || 0)); t.clips.push({ ...JSON.parse(JSON.stringify(cb.clip)), id: nid, t: at }); t.clips.sort((a, b) => a.t - b.t); return s; }); setSel(nid); setMsg("Pasted at the playhead."); };
  const lockTrack = (ti: number) => edit((s) => { const t = s.tracks[ti]; if (t) { if (t.locked) delete t.locked; else t.locked = true; } return s; });
  const moveTrack = (ti: number, dir: -1 | 1) => edit((s) => { const j = ti + dir; if (j < 0 || j >= s.tracks.length) return s; const [t] = s.tracks.splice(ti, 1); s.tracks.splice(j, 0, t!); return s; });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = document.querySelector('[data-testid="show-designer"]'); const t = e.target as HTMLElement | null;
      if (!el || !t || !el.contains(t) || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey; const k = e.key.toLowerCase();
      if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); undoRef.current(); } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redoRef.current(); }
      else if (mod && k === "d" && selRef.current) { e.preventDefault(); dupRef.current(selRef.current); } else if (mod && k === "c" && selRef.current) { copyRef.current(selRef.current); } else if (mod && k === "v") { e.preventDefault(); pasteRef.current(); }
    };
    document.addEventListener("keydown", key); return () => document.removeEventListener("keydown", key);
  }, []);
  const undoRef = useRef(undo), redoRef = useRef(redo), dupRef = useRef(duplicateClip), copyRef = useRef(copyClip), pasteRef = useRef(pasteClip), selRef = useRef(sel);
  undoRef.current = undo; redoRef.current = redo; dupRef.current = duplicateClip; copyRef.current = copyClip; pasteRef.current = pasteClip; selRef.current = sel;
  const selClip = useMemo(() => { for (const t of show.tracks) { const c = t.clips.find((x) => x.id === sel); if (c) return c; } return null; }, [show, sel]);
  const patchClip = (id: string, p: Partial<ShowClip>) => { if (lockedClip(id)) { setMsg("That track is locked."); return; } patchClipUnlocked(id, p); };
  const patchClipUnlocked = (id: string, p: Partial<ShowClip>) => edit((s) => { for (const t of s.tracks) { const c = t.clips.find((x) => x.id === id); if (c) { Object.assign(c, p); t.clips.sort((a, b) => a.t - b.t); } } return s; });
  const addClip = (ti: number, kind: ClipKind) => edit((s) => {
    if (s.tracks.flatMap((t) => t.clips).length >= MAX_CLIPS) return s;
    const t = sn(Math.min(s.durMs - 1000, state.pos || 0));
    const c: ShowClip = { id: newShowId("c"), kind, t, dur: kind === "scene" || kind === "uscene" ? 10_000 : kind === "trigger" ? 2000 : 8000, label: kind === "trigger" ? "Trigger" : CLIP_KIND_LABEL[kind], ref: kind === "trigger" ? "cue" : null, ...(kind === "intensity" ? { value: 1 } : {}) };
    s.tracks[ti].clips.push(c); s.tracks[ti].clips.sort((a, b) => a.t - b.t); setSel(c.id); return s;
  });
  const start = (mode: "preview" | "live") => {
    const r = prepareShow(show, { live: mode === "live", hasScene, has: (k, r2) => lxHas(dep, k, r2) });
    setIssues(r.issues);
    if (!r.ok) { setMsg(`Can't start: ${r.issues.filter((i) => i.level === "error").length} problem(s) to fix first.`); return; }
    runner.load(r.snapshot, mode, 0); runner.play(); setMsg(mode === "live" ? "Show running live. Blackout always overrides it." : "Previewing — scenes are only prepared in Next; Program is untouched.");
  };
  const pointerT = (e: { clientX: number }) => { const r = wrap.current!.getBoundingClientRect(); return Math.max(0, Math.min(show.durMs, ((e.clientX - r.left + wrap.current!.scrollLeft - LABEL_W) / pxs) * 1000)); };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if ("scrub" in d) { if (running) runner.seek(pointerT(e), runner.state().mode === "preview"); return; }
    const dt = ((e.clientX - d.startX) / pxs) * 1000;
    if ("resize" in d) { edit((s) => resizeClip(s, d.clipId, d.resize, sn(d.resize === "end" ? d.t0 + d.d0 + dt : d.t0 + dt))); return; }
    if ("clipId" in d) { if (Math.abs(e.clientX - d.startX) > 3) d.moved = true; if (d.moved) patchClipLive(d.clipId, sn(d.t0 + dt)); }
    else edit((s) => { const m = s.markers.find((x) => x.id === d.marker); if (m) m.t = Math.max(0, Math.min(s.durMs, Math.round((d.t0 + dt) / 100) * 100)); return s; });
  };
  const patchClipLive = (id: string, t: number) => edit((s) => { for (const tr of s.tracks) { const c = tr.clips.find((x) => x.id === id); if (c) c.t = Math.max(0, Math.min(s.durMs - 100, t)); } return s; });
  const onUp = () => { const d = drag.current; drag.current = null; if (d && ("resize" in d || ("clipId" in d && d.moved))) setShow((s) => { const n = JSON.parse(JSON.stringify(s)) as VisualShow; n.tracks.forEach((t) => t.clips.sort((a, b) => a.t - b.t)); return n; }); };

  const exportPack = async () => {
    const media = studio.media.getState().assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind as "image" | "video", size: a.size ?? 0 }));
    const text = await buildPack(show, ls.scenes, media); const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `${show.name.replace(/[^A-Za-z0-9 _-]/g, "").trim() || "show"}.dbdjshow`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    setMsg("Package exported. Media files are not included — the package lists them so missing files are reported on import.");
  };
  const packHost = (): PackHost => ({ unified: app.unified, lighting: app.lightingPerformance, scenes: ls.scenes as never, media: studio.media.getState().assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind as "image" | "video", size: a.size ?? 0 })), saveScene: (n, c) => studio.saveImportedScene(n, c), saveShow: (sh) => store.save(sh) });
  const exportPortable = async () => { setMsg("Packaging the show with its media…"); const r = await exportPackage(packHost(), show); setMsg(r.message); };
  const importPortable = async () => {
    const b = showPackBridge(); if (!b) { setMsg("Portable packages need the desktop app."); return; }
    setMsg("Reading the package…"); const r = await applyPackage(packHost(), await b.import());
    if (r.show) { if (runner.state().mode !== "edit") runner.stop(); setShow(r.show); setSel(null); }
    setSummary(r.summary ?? null); setMsg(r.message);
  };
  const importPack = async (f: File) => {
    if (f.size > 8 * 1024 * 1024) { setMsg("That file is too large to be a show package."); return; }
    const r = await readPack(await f.text()); if (!r.ok) { setMsg(r.error); return; }
    for (const s of r.scenes) await studio.saveImportedScene(s.name, s.composition);
    const saved = store.save(r.show); if (saved) { if (runner.state().mode !== "edit") runner.stop(); setShow(saved); setSel(null); }
    setMsg(`Imported “${r.show.name}” as a new show with ${r.scenes.length} new scene(s). ${r.warnings.join(" ")}`);
  };
  const loadTemplate = (id: string) => { const t = SHOW_TEMPLATES.find((x) => x.id === id); if (!t) return; if (running) runner.stop(); setShow(t.build()); setSel(null); setMsg(`Template “${t.name}” loaded. Assign your scenes to each scene clip.`); };
  const stateLabel = state.mode === "live" ? (state.running ? "LIVE" : state.ended ? "LIVE — finished" : "LIVE — paused") : state.mode === "preview" ? (state.running ? "PREVIEW" : "PREVIEW — paused") : "EDITING";
  const errs = issues.filter((i) => i.level === "error").length;

  return (
    <div className="cs-show" data-testid="show-designer">
      <SecNav items={[{ id: "sd-show", icon: "▤", label: "Show" }, { id: "sd-run", icon: "▶", label: "Run" }, { id: "sd-tl", icon: "≡", label: "Timeline" }, { id: "sd-clip", icon: "✎", label: "Clip" }, { id: "sd-checks", icon: "✔", label: "Checks" }]} />
      <Sec id="sd-show" icon="▤" title="Show" hint={show.name}>
      <div className="cs-show-head">
        <input aria-label="Show name" value={show.name} disabled={running} onChange={(e) => edit((s) => { s.name = e.target.value.slice(0, 60); return s; })} />
        <span className={`cs-show-state ${state.mode}`} data-testid="show-state">{stateLabel}</span>
        <select aria-label="Open show" value="" onChange={(e) => { const s = store.get(e.target.value); if (s) { if (running) runner.stop(); setShow(JSON.parse(JSON.stringify(s))); setSel(null); } }}><option value="">Open saved…</option>{store.list().map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select aria-label="New from template" value="" onChange={(e) => e.target.value && loadTemplate(e.target.value)}><option value="">New from template…</option>{SHOW_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.blurb}</option>)}</select>
        <button data-testid="show-save" onClick={() => { const s = store.save(show); if (s) { setShow(s); setSaved((n) => n + 1); setMsg("Show saved."); } else setMsg("Couldn't save the show."); }}>Save</button>
        <button data-testid="show-export" onClick={() => void exportPack()} title="Save this show, its scenes and a media manifest as one self-checking file">Export package…</button>
        {showPackBridge() ? <><button data-testid="show-export-full" onClick={() => void exportPortable()} title="Save this show with its scenes, combined scenes, palettes, lighting scenes, region maps and the media files themselves">Export with media…</button>
        <button data-testid="show-import-full" onClick={() => void importPortable()} title="Import a package with media as NEW items (nothing is overwritten, nothing is armed)">Import with media…</button></> : null}
        {window.dbdjDesktop && <button onClick={openOnlineMedia} title="Get video clips for your shows. Downloads and clips go to the visual media library.">☁ Get video online…</button>}
        <label className="cs-show-import" title="Import a show package as a NEW show (nothing is overwritten)">Import package… <input data-testid="show-import" type="file" accept=".dbdjshow,application/json" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importPack(f); }} /></label>
        <button onClick={() => { const d = store.save(show) && store.duplicate(show.id); if (d) { setShow(d); setMsg("Duplicated."); } }}>Duplicate</button>
        <button disabled={running} onClick={() => { store.remove(show.id); setShow(store.list()[0] ?? SHOW_TEMPLATES[0].build()); setMsg("Deleted."); }}>Delete</button>
        <label>Length (min) <input type="number" min={1} max={240} value={Math.round(show.durMs / 60000)} disabled={running} onChange={(e) => edit((s) => { s.durMs = Math.max(1, Math.min(240, +e.target.value || 1)) * 60000; return s; })} style={{ width: 56 }} /></label>
      </div>
      </Sec>
      <Sec id="sd-run" icon="▶" title="Run" hint={stateLabel}>
      <div className="cs-show-bar">
        {!running && <><button data-testid="show-preview" onClick={() => start("preview")}>▶ Preview (Next only)</button><button data-testid="show-live" className="live" onClick={() => start("live")}>▶ Go live</button></>}
        {running && <>
          {state.running ? <button onClick={() => runner.pause()}>Pause</button> : <button onClick={() => runner.play()}>{state.ended ? "Restart" : "Resume"}</button>}
          {state.heldAt && <button data-testid="show-go" className="live" onClick={() => runner.go()}>Go — “{state.heldAt}”</button>}
          <button data-testid="show-stop" onClick={() => runner.stop()}>Stop show</button>
        </>}
        <span className="cs-show-time" data-testid="show-time">{fmt(state.pos)} / {fmt(show.durMs)}</span>
        {state.nextEvent && running && <span className="cs-show-next">Next: {state.nextEvent.kind === "marker" ? state.nextEvent.name : state.nextEvent.label} at {fmt(state.nextEvent.t)}</span>}
        <span className={`cs-show-health ${errs ? "bad" : "ok"}`}>{errs ? `${errs} problem(s)` : "Ready"}</span>
        <button disabled={running} onClick={() => edit((s) => { s.markers.push({ id: newShowId("m"), t: Math.round((state.pos || 0) / 100) * 100, name: `Marker ${s.markers.length + 1}`, hold: false }); return s; })}>+ Marker</button>
        {studio.getState().scenes.length === 0 && <span className="cs-show-hint">No saved scenes yet — save scenes in Creative Studio first.</span>}
      </div>
      </Sec>
      <Sec id="sd-tl" icon="≡" title="Timeline" hint="drag clips · scrub the ruler">
      <div className="cs-show-tools" data-testid="show-tools">
        <label className="cs-show-zoom">Zoom <input type="range" min={0.25} max={4} step={0.25} value={zoom} onChange={(e) => setZoom(+e.target.value)} /></label>
        <label><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} data-testid="show-snap" /> Snap to beat</label>
        <select value={snapBeats} onChange={(e) => setSnapBeats(+e.target.value)} aria-label="Snap size" title="Snap size (needs a tempo from a deck or a manual tempo)"><option value={0.5}>½ beat</option><option value={1}>beat</option><option value={4}>bar</option><option value={16}>4 bars</option></select>
        <select value={addKind} onChange={(e) => setAddKind(e.target.value as ClipKind)} aria-label="New clip type" data-testid="show-addkind">{LX_KINDS.map((k) => <option key={k} value={k}>{CLIP_KIND_LABEL[k]}</option>)}</select>
        <button disabled={running} data-testid="show-undo" title="Undo (Ctrl+Z)" onClick={undo}>↶ Undo</button><button disabled={running} data-testid="show-redo" title="Redo (Ctrl+Y)" onClick={redo}>↷ Redo</button>
        <button disabled={running} data-testid="show-addclip" onClick={() => { const ti = Math.max(0, show.tracks.findIndex((t) => t.clips.length && t.clips.every((c) => c.kind === addKind))); addClip(ti >= 0 && show.tracks[ti].clips.length ? ti : Math.min(show.tracks.length - 1, 2), addKind); }}>＋ Add clip</button>
        <button disabled={running || show.tracks.length >= MAX_TRACKS} data-testid="show-addtracks" title="Add Combined / Lighting / Palette / Intensity / Movement tracks" onClick={() => edit((s) => { for (const n of ["Combined", "Lighting", "Palettes", "Intensity", "Movement"]) if (s.tracks.length < MAX_TRACKS && !s.tracks.some((t) => t.name === n)) s.tracks.push({ id: newShowId("t"), name: n, clips: [] }); return s; })}>＋ Unified tracks</button>
      </div>
      <div className="cs-show-tl" data-testid="show-timeline" ref={wrap} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        <div style={{ width: w + LABEL_W, position: "relative" }}>
          <div className="cs-show-ruler" style={{ height: RULER_H, paddingLeft: LABEL_W }} onPointerDown={(e) => { drag.current = { scrub: true }; if (running) runner.seek(pointerT(e), state.mode === "preview"); }}>
            {Array.from({ length: Math.floor(show.durMs / 1000 / Math.max(1, Math.round(60 / pxs * 4))) + 1 }, (_, i) => { const step = Math.max(1, Math.round((60 / pxs) * 4)); return <span key={i} style={{ position: "absolute", left: LABEL_W + i * step * pxs, top: 2 }}>{fmt(i * step * 1000)}</span>; })}
            {show.markers.map((m) => <span key={m.id} className={`cs-show-marker ${m.hold ? "hold" : ""}`} title={`${m.name}${m.hold ? " (holds until Go)" : ""}`} style={{ left: LABEL_W + (m.t / 1000) * pxs }} onPointerDown={(e) => { e.stopPropagation(); if (!running) { drag.current = { marker: m.id, startX: e.clientX, t0: m.t }; } setSel(null); }} onDoubleClick={() => edit((s) => { const k = s.markers.find((x) => x.id === m.id); if (k) k.hold = !k.hold; return s; })} onContextMenu={(e) => { e.preventDefault(); edit((s) => { s.markers = s.markers.filter((x) => x.id !== m.id); return s; }); }}>◆</span>)}
          </div>
          {show.tracks.map((tr, ti) => (
            <div key={tr.id} className={`cs-show-track ${tr.locked ? "locked" : ""}`} style={{ height: ROW_H }} data-testid="show-track">
              <span className="cs-show-tname" style={{ width: LABEL_W }}>{tr.name}<button data-testid="show-track-lock" aria-pressed={!!tr.locked} title={tr.locked ? "Unlock this track" : "Lock this track (no moving, resizing, adding or deleting)"} disabled={running} onClick={() => lockTrack(ti)}>{tr.locked ? "🔒" : "🔓"}</button><button data-testid="show-track-up" title="Move track up" disabled={running || ti === 0} onClick={() => moveTrack(ti, -1)}>▲</button><button data-testid="show-track-down" title="Move track down" disabled={running || ti === show.tracks.length - 1} onClick={() => moveTrack(ti, 1)}>▼</button><button title="Add clip at playhead" disabled={running || !!tr.locked} onClick={() => addClip(ti, tr.clips[0]?.kind ?? (ti === 0 ? "scene" : ti === 1 ? "trigger" : addKind))}>＋</button></span>
              {tr.clips.map((c) => {
                const bad = issues.some((i) => i.clipId === c.id && i.level === "error"); const warn = issues.some((i) => i.clipId === c.id && i.level === "warning");
                return <div key={c.id} data-testid="show-clip" className={`cs-show-clip ${c.kind} ${sel === c.id ? "on" : ""} ${bad ? "bad" : warn ? "warn" : ""}`} style={{ left: LABEL_W + (c.t / 1000) * pxs, width: Math.max(14, (c.dur / 1000) * pxs) }} title={`${c.label} — ${fmt(c.t)}`}
                  onPointerDown={(e) => { e.stopPropagation(); setSel(c.id); hist.current.dragRecorded = false; if (!running && !tr.locked) drag.current = { clipId: c.id, track: ti, startX: e.clientX, t0: c.t, moved: false }; }} tabIndex={0}>
                  <span className="cs-show-h l" data-testid="show-clip-trim-start" onPointerDown={(e) => { e.stopPropagation(); setSel(c.id); hist.current.dragRecorded = false; if (!running && !tr.locked) drag.current = { resize: "start", clipId: c.id, startX: e.clientX, t0: c.t, d0: c.dur }; }} />
                  {c.label}{c.tr ? " ⇄" : ""}
                  <span className="cs-show-h r" data-testid="show-clip-trim-end" onPointerDown={(e) => { e.stopPropagation(); setSel(c.id); hist.current.dragRecorded = false; if (!running && !tr.locked) drag.current = { resize: "end", clipId: c.id, startX: e.clientX, t0: c.t, d0: c.dur }; }} /></div>;
              })}
            </div>
          ))}
          <div className="cs-show-playhead" style={{ left: LABEL_W + (state.pos / 1000) * pxs, top: 0, height: RULER_H + ROW_H * show.tracks.length }} />
        </div>
      </div>
      </Sec>
      <div className="cs-show-bottom">
        <Sec id="sd-clip" icon="✎" title="Clip" hint={selClip ? selClip.label : "none selected"}>
        <div className="cs-show-clipedit">
          {selClip ? <>
            <b>{CLIP_KIND_LABEL[selClip.kind]} clip</b>
            <label>Label <input value={selClip.label} disabled={running} onChange={(e) => patchClip(selClip.id, { label: e.target.value.slice(0, 60) })} /></label>
            {isLx(selClip.kind) ? <LxPicker clip={selClip} running={running} dep={dep} app={app} patch={(p) => patchClip(selClip.id, p)} />
            : selClip.kind === "scene"
              ? <label>Scene <select data-testid="show-scene-pick" value={selClip.ref ?? ""} disabled={running} onChange={(e) => patchClip(selClip.id, { ref: e.target.value || null })}><option value="">— assign a scene —</option>{ls.scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              : <label>Fires <select value={selClip.ref ?? "cue"} disabled={running} onChange={(e) => patchClip(selClip.id, { ref: e.target.value as TriggerName })}>{TRIGGERS.map((t) => <option key={t} value={t}>animations set to “{t}”</option>)}</select></label>}
            {(selClip.kind === "scene" || selClip.kind === "uscene") && <label>Transition <select data-testid="show-clip-tr" value={selClip.tr?.kind ?? ""} disabled={running} onChange={(e) => patchClip(selClip.id, { tr: e.target.value ? { kind: e.target.value as "cut", ms: selClip.tr?.ms ?? 600 } : undefined })}><option value="">default</option>{["cut", "fade", "dissolve", "wipe", "slide", "zoom"].map((k) => <option key={k} value={k}>{k}</option>)}</select>{selClip.tr && selClip.tr.kind !== "cut" && <input type="number" min={0} max={3000} step={100} value={selClip.tr.ms} disabled={running} onChange={(e) => patchClip(selClip.id, { tr: { kind: selClip.tr!.kind, ms: Math.max(0, Math.min(3000, +e.target.value || 0)) } })} style={{ width: 64 }} aria-label="Transition ms" />}</label>}
            <label>Start (s) <input type="number" step={0.1} min={0} value={selClip.t / 1000} disabled={running} onChange={(e) => patchClip(selClip.id, { t: Math.max(0, Math.round((+e.target.value || 0) * 1000)) })} style={{ width: 70 }} /></label>
            <label>Length (s) <input type="number" step={0.5} min={0.1} value={selClip.dur / 1000} disabled={running} onChange={(e) => patchClip(selClip.id, { dur: Math.max(100, Math.round((+e.target.value || 1) * 1000)) })} style={{ width: 70 }} /></label>
            <button disabled={running || lockedClip(selClip.id)} data-testid="show-split" title="Split at the playhead (or the middle of the clip)" onClick={() => edit((s) => { const at = state.pos > selClip.t + 100 && state.pos < selClip.t + selClip.dur - 100 ? state.pos : selClip.t + selClip.dur / 2; const id = splitClip(s, selClip.id, sn(at)); if (id) setSel(id); return s; })}>Split</button>
            <button disabled={running || lockedClip(selClip.id)} data-testid="show-duplicate" title="Duplicate after this clip (Ctrl+D)" onClick={() => duplicateClip(selClip.id)}>Duplicate</button>
            <button disabled={running} data-testid="show-copy" title="Copy (Ctrl+C)" onClick={() => copyClip(selClip.id)}>Copy</button><button disabled={running} data-testid="show-paste" title="Paste at the playhead (Ctrl+V)" onClick={pasteClip}>Paste</button>
            <button disabled={running || lockedClip(selClip.id)} data-testid="show-delete" onClick={() => { edit((s) => { s.tracks.forEach((t) => { t.clips = t.clips.filter((c) => c.id !== selClip.id); }); return s; }); setSel(null); }}>Delete clip</button>
          </> : <span className="cs-show-hint">Select a clip to edit it, or press ＋ on a track to add one at the playhead. Double-click a marker to make it hold until Go; right-click removes it.</span>}
        </div>
        </Sec>
        <Sec id="sd-checks" icon="✔" title="Checks" count={issues.length} hint={errs ? `${errs} to fix` : "all clear"}>
        <div className="cs-show-issues" data-testid="show-issues">
          {issues.length === 0 ? <span className="ok">No problems found.</span> : issues.slice(0, 8).map((i, k) => <div key={k} className={i.level}>{i.level === "error" ? "✖" : "⚠"} {i.message}</div>)}
          {state.log.length > 0 && <div className="cs-show-log">{state.log.slice(-4).map((l, k) => <div key={k}>{l}</div>)}</div>}
        </div>
        </Sec>
      </div>
      {msg && <div className="cs-show-msg" role="status">{msg}</div>}
      {summary && <details open className="cs-show-msg" data-testid="import-summary"><summary>Import summary <button onClick={() => setSummary(null)}>Dismiss</button></summary>
        <div>Imported: {summary.imported.pictureScenes} picture scene(s), {summary.imported.combinedScenes} combined, {summary.imported.lightingScenes} lighting scene(s), {summary.imported.effectPresets} effect preset(s), {summary.imported.palettes} palette(s), {summary.imported.maps} region map(s), {summary.imported.rules} musical rule(s) (all OFF), media {summary.imported.mediaAdded} new / {summary.imported.mediaReused} already here.</div>
        <div>References re-pointed automatically: {summary.remapped.length}.</div>
        {summary.unresolved.length > 0 && <div data-testid="import-unresolved"><b>Needs your review:</b><ul>{summary.unresolved.map((u, i) => <li key={i}>{u}</li>)}</ul></div>}
        {summary.conflicts.length > 0 && <div><b>Rejected files:</b> {summary.conflicts.join("; ")}</div>}
        <div><b>Next:</b> {summary.actions.join(" ")}</div></details>}
    </div>
  );
}
let lastSnap: { key: string; v: number } = { key: "", v: 0 };
function runnerSnap(r: ShowRunner): number {
  const s = r.state(); const key = `${s.mode}|${s.running}|${Math.floor(s.pos / 100)}|${s.heldAt}|${s.log.length}|${s.ended}`;
  if (key !== lastSnap.key) lastSnap = { key, v: lastSnap.v + 1 }; return lastSnap.v;
}

function LxPicker({ clip, running, dep, app, patch }: { clip: ShowClip; running: boolean; dep: ShowLxDeps; app: App; patch: (p: Partial<ShowClip>) => void }) {
  const opts: { id: string; name: string }[] = clip.kind === "uscene" ? app.unified.doc.scenes.map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "lscene" ? dep.lx.scenes().map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "palette" ? app.unified.doc.palettes.map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "intensity" ? dep.lx.groups().map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "pksession" ? app.sessions.list().map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "pkpattern" ? app.rhythm.allPatterns().map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "pkmacro" ? app.macros.list().map((x) => ({ id: x.id, name: x.name }))
    : clip.kind === "pkinstrument" ? app.performanceSound.library.all().map((x) => ({ id: x.id, name: x.name }))
    : dep.lx.effectPresets().filter((p) => dep.lx.isMovement(p.type) === (clip.kind === "move")).map((x) => ({ id: x.id, name: x.name }));
  const heads = clip.kind === "move" ? dep.lx.fixtures().filter((f) => f.type !== "laser" && dep.lx.moveReason(f.id) === null).length : null;
  return (<>
    <label>{CLIP_KIND_LABEL[clip.kind]} <select data-testid="show-lx-pick" value={clip.ref ?? ""} disabled={running} onChange={(e) => patch({ ref: e.target.value || null })}><option value="">— assign —</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
    {clip.kind === "intensity" && <label>Level <input type="range" min={0} max={100} value={Math.round((clip.value ?? 1) * 100)} disabled={running} onChange={(e) => patch({ value: +e.target.value / 100 })} /> {Math.round((clip.value ?? 1) * 100)}%</label>}
    {heads === 0 && <small className="warn">No calibrated moving heads: this clip will do nothing.</small>}
    {opts.length === 0 && <small>None available yet: create one in {clip.kind === "uscene" ? "the Unified tab" : "Lighting"}.</small>}
  </>);
}
