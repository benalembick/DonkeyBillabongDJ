/** Visual Show Designer: multi-track timeline (scenes, triggers, markers), show transport, validation, templates and projects. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import type { VdjStudio } from "../../vdj/studio/VdjStudio";
import { Sec, SecNav } from "./StudioSection";
import { buildPack, readPack } from "../../vdj/show/showPack";
import { MAX_CLIPS, SHOW_TEMPLATES, ShowRunner, ShowStore, TRIGGERS, newShowId, prepareShow, validateShow, type ShowClip, type ShowIssue, type TriggerName, type VisualShow } from "../../vdj/show/visualShow";

interface Ctx { store: ShowStore; runner: ShowRunner }
const ctxs = new WeakMap<LayerStudio, Ctx>();
function ctxFor(studio: LayerStudio, vdj: VdjStudio): Ctx {
  let c = ctxs.get(studio);
  if (!c) {
    const runner = new ShowRunner({ prepareScene: (id) => studio.prepare(id), takePrepared: () => studio.take(), trigger: (t) => { studio.triggerAnims(t); }, blackoutActive: () => vdj.getState().blackout, say: () => undefined });
    setInterval(() => runner.tick(), 30);   // the runner is a singleton so a running show keeps going while you change tabs
    c = { store: new ShowStore(), runner }; ctxs.set(studio, c);
  }
  return c;
}
const fmt = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const LABEL_W = 110, ROW_H = 30, RULER_H = 22;
type Drag = { clipId: string; track: number; startX: number; t0: number; moved: boolean } | { marker: string; startX: number; t0: number } | { scrub: true } | null;

export function ShowDesigner({ studio, vdj }: { studio: LayerStudio; vdj: VdjStudio }) {
  const { store, runner } = ctxFor(studio, vdj);
  const ls = useSyncExternalStore(studio.subscribe, studio.getState);
  useSyncExternalStore(runner.subscribe, () => runnerSnap(runner));
  const [show, setShow] = useState<VisualShow>(() => store.list()[0] ?? SHOW_TEMPLATES[0].build());
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);         // px per second
  const [msg, setMsg] = useState("");
  const [issues, setIssues] = useState<ShowIssue[]>([]);
  const [saved, setSaved] = useState(0);
  const wrap = useRef<HTMLDivElement>(null); const drag = useRef<Drag>(null);
  const pxs = Math.max(2, 12 * zoom);
  const state = runner.state();
  const running = state.mode !== "edit";
  const w = Math.max(600, (show.durMs / 1000) * pxs);
  const hasScene = (id: string) => ls.scenes.some((s) => s.id === id);
  useEffect(() => { void studio.refreshScenes(); }, [studio]);
  useEffect(() => { setIssues(validateShow(show, { live: true, hasScene })); }, [show, ls.scenes]);   // eslint-disable-line react-hooks/exhaustive-deps
  void saved;

  const edit = (f: (s: VisualShow) => VisualShow) => { if (running) { setMsg("Stop the show to edit it (a running show uses a frozen snapshot)."); return; } setShow((s) => f(JSON.parse(JSON.stringify(s)))); };
  const selClip = useMemo(() => { for (const t of show.tracks) { const c = t.clips.find((x) => x.id === sel); if (c) return c; } return null; }, [show, sel]);
  const patchClip = (id: string, p: Partial<ShowClip>) => edit((s) => { for (const t of s.tracks) { const c = t.clips.find((x) => x.id === id); if (c) { Object.assign(c, p); t.clips.sort((a, b) => a.t - b.t); } } return s; });
  const addClip = (ti: number, kind: "scene" | "trigger") => edit((s) => {
    if (s.tracks.flatMap((t) => t.clips).length >= MAX_CLIPS) return s;
    const t = Math.round(Math.min(s.durMs - 1000, state.pos || 0) / 100) * 100;
    const c: ShowClip = { id: newShowId("c"), kind, t, dur: kind === "scene" ? 10_000 : 2000, label: kind === "scene" ? "Scene" : "Trigger", ref: kind === "trigger" ? "cue" : null };
    s.tracks[ti].clips.push(c); s.tracks[ti].clips.sort((a, b) => a.t - b.t); setSel(c.id); return s;
  });
  const start = (mode: "preview" | "live") => {
    const r = prepareShow(show, { live: mode === "live", hasScene });
    setIssues(r.issues);
    if (!r.ok) { setMsg(`Can't start: ${r.issues.filter((i) => i.level === "error").length} problem(s) to fix first.`); return; }
    runner.load(r.snapshot, mode, 0); runner.play(); setMsg(mode === "live" ? "Show running live. Blackout always overrides it." : "Previewing — scenes are only prepared in Next; Program is untouched.");
  };
  const pointerT = (e: { clientX: number }) => { const r = wrap.current!.getBoundingClientRect(); return Math.max(0, Math.min(show.durMs, ((e.clientX - r.left + wrap.current!.scrollLeft - LABEL_W) / pxs) * 1000)); };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if ("scrub" in d) { if (running) runner.seek(pointerT(e), runner.state().mode === "preview"); return; }
    const dt = ((e.clientX - d.startX) / pxs) * 1000;
    if ("clipId" in d) { if (Math.abs(e.clientX - d.startX) > 3) d.moved = true; if (d.moved) patchClipLive(d.clipId, Math.round((d.t0 + dt) / 100) * 100); }
    else edit((s) => { const m = s.markers.find((x) => x.id === d.marker); if (m) m.t = Math.max(0, Math.min(s.durMs, Math.round((d.t0 + dt) / 100) * 100)); return s; });
  };
  const patchClipLive = (id: string, t: number) => edit((s) => { for (const tr of s.tracks) { const c = tr.clips.find((x) => x.id === id); if (c) c.t = Math.max(0, Math.min(s.durMs - 100, t)); } return s; });
  const onUp = () => { const d = drag.current; drag.current = null; if (d && "clipId" in d && d.moved) setShow((s) => { const n = JSON.parse(JSON.stringify(s)) as VisualShow; n.tracks.forEach((t) => t.clips.sort((a, b) => a.t - b.t)); return n; }); };

  const exportPack = async () => {
    const media = studio.media.getState().assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind as "image" | "video", size: a.size ?? 0 }));
    const text = await buildPack(show, ls.scenes, media); const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `${show.name.replace(/[^A-Za-z0-9 _-]/g, "").trim() || "show"}.dbdjshow`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    setMsg("Package exported. Media files are not included — the package lists them so missing files are reported on import.");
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
      <label className="cs-show-zoom">Zoom <input type="range" min={0.25} max={4} step={0.25} value={zoom} onChange={(e) => setZoom(+e.target.value)} /></label>
      <div className="cs-show-tl" data-testid="show-timeline" ref={wrap} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        <div style={{ width: w + LABEL_W, position: "relative" }}>
          <div className="cs-show-ruler" style={{ height: RULER_H, paddingLeft: LABEL_W }} onPointerDown={(e) => { drag.current = { scrub: true }; if (running) runner.seek(pointerT(e), state.mode === "preview"); }}>
            {Array.from({ length: Math.floor(show.durMs / 1000 / Math.max(1, Math.round(60 / pxs * 4))) + 1 }, (_, i) => { const step = Math.max(1, Math.round((60 / pxs) * 4)); return <span key={i} style={{ position: "absolute", left: LABEL_W + i * step * pxs, top: 2 }}>{fmt(i * step * 1000)}</span>; })}
            {show.markers.map((m) => <span key={m.id} className={`cs-show-marker ${m.hold ? "hold" : ""}`} title={`${m.name}${m.hold ? " (holds until Go)" : ""}`} style={{ left: LABEL_W + (m.t / 1000) * pxs }} onPointerDown={(e) => { e.stopPropagation(); if (!running) { drag.current = { marker: m.id, startX: e.clientX, t0: m.t }; } setSel(null); }} onDoubleClick={() => edit((s) => { const k = s.markers.find((x) => x.id === m.id); if (k) k.hold = !k.hold; return s; })} onContextMenu={(e) => { e.preventDefault(); edit((s) => { s.markers = s.markers.filter((x) => x.id !== m.id); return s; }); }}>◆</span>)}
          </div>
          {show.tracks.map((tr, ti) => (
            <div key={tr.id} className="cs-show-track" style={{ height: ROW_H }}>
              <span className="cs-show-tname" style={{ width: LABEL_W }}>{tr.name}<button title="Add clip at playhead" disabled={running} onClick={() => addClip(ti, ti === 0 ? "scene" : "trigger")}>＋</button></span>
              {tr.clips.map((c) => {
                const bad = issues.some((i) => i.clipId === c.id && i.level === "error"); const warn = issues.some((i) => i.clipId === c.id && i.level === "warning");
                return <div key={c.id} data-testid="show-clip" className={`cs-show-clip ${c.kind} ${sel === c.id ? "on" : ""} ${bad ? "bad" : warn ? "warn" : ""}`} style={{ left: LABEL_W + (c.t / 1000) * pxs, width: Math.max(14, (c.dur / 1000) * pxs) }} title={`${c.label} — ${fmt(c.t)}`}
                  onPointerDown={(e) => { e.stopPropagation(); setSel(c.id); if (!running) drag.current = { clipId: c.id, track: ti, startX: e.clientX, t0: c.t, moved: false }; }}>{c.label}</div>;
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
            <b>{selClip.kind === "scene" ? "Scene clip" : "Trigger clip"}</b>
            <label>Label <input value={selClip.label} disabled={running} onChange={(e) => patchClip(selClip.id, { label: e.target.value.slice(0, 60) })} /></label>
            {selClip.kind === "scene"
              ? <label>Scene <select data-testid="show-scene-pick" value={selClip.ref ?? ""} disabled={running} onChange={(e) => patchClip(selClip.id, { ref: e.target.value || null })}><option value="">— assign a scene —</option>{ls.scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              : <label>Fires <select value={selClip.ref ?? "cue"} disabled={running} onChange={(e) => patchClip(selClip.id, { ref: e.target.value as TriggerName })}>{TRIGGERS.map((t) => <option key={t} value={t}>animations set to “{t}”</option>)}</select></label>}
            <label>Start (s) <input type="number" step={0.1} min={0} value={selClip.t / 1000} disabled={running} onChange={(e) => patchClip(selClip.id, { t: Math.max(0, Math.round((+e.target.value || 0) * 1000)) })} style={{ width: 70 }} /></label>
            <label>Length (s) <input type="number" step={0.5} min={0.1} value={selClip.dur / 1000} disabled={running} onChange={(e) => patchClip(selClip.id, { dur: Math.max(100, Math.round((+e.target.value || 1) * 1000)) })} style={{ width: 70 }} /></label>
            <button disabled={running} onClick={() => { edit((s) => { s.tracks.forEach((t) => { t.clips = t.clips.filter((c) => c.id !== selClip.id); }); return s; }); setSel(null); }}>Delete clip</button>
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
    </div>
  );
}
let lastSnap: { key: string; v: number } = { key: "", v: 0 };
function runnerSnap(r: ShowRunner): number {
  const s = r.state(); const key = `${s.mode}|${s.running}|${Math.floor(s.pos / 100)}|${s.heldAt}|${s.log.length}|${s.ended}`;
  if (key !== lastSnap.key) lastSnap = { key, v: lastSnap.v + 1 }; return lastSnap.v;
}
