/**
 * Projection Mapping Studio. "Send to projector" shows the output buffer in its own window (mapping/projector.ts).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useApp } from "../context";
import { mediaPool, type PlayerInfo } from "../../mapping/media";
import { bounds, defaultPoints, defaultSource, fullInput, makeSurface, OUTPUT_SIZES, translate, type MappingProject, type Pt, type Surface, type SurfaceKind } from "../../mapping/model";
import { holdProgram, programHeld, releaseProgram } from "../../mapping/programKeeper";
import { MappingRenderer } from "../../mapping/renderer";
import { mappingStore, type Tool } from "../../mapping/store";
import { composite, showRunner, type RunnerStatus } from "../../mapping/showRunner";
import { buildPackage, importPackage, readPackage } from "../../mapping/pack";
import { EFFECTS } from "../../mapping/effects";
import { projector as projectorOutput } from "../../mapping/projector";
import { ProjectorControl } from "./ProjectorControl";
import { ProjectsView } from "./ProjectsView";
import { EffectLibrary } from "./EffectLibrary";
import { LiveView } from "./LiveView";
import { ScreenWallPanel } from "../screenwall/ScreenWallPanel";
import { OPEN_WALL_EVENT, takeScreenWallRequest } from "../screenwall/nav";
import { withVisual } from "./VisualPicker";
import { MAX_SHAPE_VISUALS, VisualBank } from "../../mapping/visualBank";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";
import { NameField, Slider } from "./fields";
import { InputEditor, type Picture } from "./InputEditor";
import { importDropped, MediaPanel } from "./MediaPanel";
import { Properties } from "./Properties";
import { PALETTE, Stage, surfaceFor, type Selection, type View } from "./Stage";
import "../lighting/lux.css";
import "./mapping.css";

const FEEDS = { standard: { label: "Standard (480 px, 15 fps)", maxW: 480, maxFps: 15 }, sharp: { label: "Sharp (960 px, 30 fps)", maxW: 960, maxFps: 30 }, full: { label: "Full (1280 px, 30 fps)", maxW: 1280, maxFps: 30 } } as const;
type FeedQuality = keyof typeof FEEDS;
const PREFS = "dbdj.mapping.prefs";
function loadPrefs(): { feed: FeedQuality; keep: boolean } {
  try { const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}"); return { feed: p.feed in FEEDS ? p.feed : "sharp", keep: p.keep !== false }; } catch { return { feed: "sharp", keep: true }; }
}
const FIT: View = { zoom: 1, x: 0, y: 0 };
type Workspace = "edit" | "live" | "wall" | "projects";
let lastWorkspace: Workspace = "edit";
interface Stats { fps: number; ms: number; protecting: boolean; canvas: string; feedW: number; feedH: number; feedFps: number; feedAge: number; players: PlayerInfo[]; glitches: number; heap: number | null }
const NO_STATS: Stats = { fps: 0, ms: 0, protecting: false, canvas: "–", feedW: 0, feedH: 0, feedFps: 0, feedAge: Infinity, players: [], glitches: 0, heap: null };

export function MappingStudio() {
  const app = useApp();
  const store = mappingStore();
  const pool = mediaPool();
  const library = app.layerStudio.media;
  const st = useSyncExternalStore(store.subscribe, store.getState);
  const lib = useSyncExternalStore(library.subscribe, library.getState);
  const { project, selection, tool, mode } = st;
  const aspect = project.output.width / project.output.height;
  const selected = project.surfaces.filter((s) => selection.includes(s.id));
  const single = selected.length === 1 ? selected[0]! : null;

  const glRef = useRef<HTMLCanvasElement>(null);
  const monitorRef = useRef<HTMLCanvasElement>(null);
  const projectorRef = useRef<HTMLCanvasElement>(null);
  const panKey = useRef(false);
  const [view, setView] = useState<View>(FIT);
  const [sel, setSel] = useState<Selection>({ points: [], draft: [] });
  const [projector, setProjector] = useState(false);
  const [leftTab, setLeftTab] = useState<"surfaces" | "media" | "effects">("surfaces");
  const [workspace, setWorkspace] = useState<Workspace>(lastWorkspace);
  useEffect(() => {
    const open = () => { takeScreenWallRequest(); setWorkspace("wall"); };
    if (takeScreenWallRequest()) setWorkspace("wall");
    window.addEventListener(OPEN_WALL_EVENT, open); return () => window.removeEventListener(OPEN_WALL_EVENT, open);
  }, []);
  const runner = showRunner(store);
  const [show, setShowStatus] = useState<RunnerStatus>(() => runner.status());
  const [sound, setSound] = useState({ track: "", level: 0, bass: 0, mid: 0, treble: 0 });
  const [fxPalette, setFxPalette] = useState("custom");
  const [withMedia_, setWithMedia] = useState(true);
  const liveScreen = useRef<HTMLCanvasElement>(null);
  const output = useRef<HTMLCanvasElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // The desk's keys (1–9, B, F) work as soon as Live opens, without a click first.
  useEffect(() => { lastWorkspace = workspace; if (workspace === "live") root.current?.focus(); }, [workspace]);
  const [rightTab, setRightTab] = useState<"surface" | "project" | "stats">("surface");
  const [help, setHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats>(NO_STATS);
  const [vdj, setVdj] = useState({ running: false, blackout: false });
  const [prefs, setPrefs] = useState(loadPrefs);
  const live = useRef({ projector, mode }); live.current = { projector, mode };
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* preference only */ } }, [prefs]);
  useEffect(() => setSel({ points: [], draft: [] }), [tool, single?.id, project.id]);
  useEffect(() => { void library.refresh(); }, [library]);
  // Selecting something while looking at project settings brings its properties forward.
  const picked = selection.join();
  useEffect(() => { if (picked && store.getState().tool !== "photo") setRightTab((t) => (t === "project" ? "surface" : t)); }, [picked, store]);

  // ───────────── VDJ Program ─────────────
  const usesVdj = project.surfaces.some((s) => s.visible && s.source.type === "vdj" && !s.source.visual);
  const [bank] = useState(() => new VisualBank((id) => app.vdjStudio.lookFor(id), async (c) => new (await import("../../vdj/engine/ThreeRenderer")).ThreeRenderer(c)));
  const shapeVisuals = [...new Set(project.surfaces.flatMap((s) => (s.visible && s.source.type === "vdj" && s.source.visual ? [s.source.visual] : [])))];
  // Under audio protection the sharper feed is given up first.
  const quality: FeedQuality = stats.protecting ? "standard" : prefs.feed;
  useEffect(() => (usesVdj ? app.programFeed.retain(FEEDS[quality]) : undefined), [app, usesVdj, quality]);
  useEffect(() => {
    const read = () => { const s = app.vdjStudio.getState(); setVdj({ running: !["closed", "stopped", "failed"].includes(s.lifecycle), blackout: s.blackout }); };
    read(); return app.vdjStudio.subscribe(read);
  }, [app]);
  useEffect(() => { if (prefs.keep && usesVdj && vdj.running) holdProgram(app.vdjStudio); if (!prefs.keep) releaseProgram(); }, [app, prefs.keep, usesVdj, vdj.running]);
  const startProgram = async () => {
    const liveOutput = app.vdjStudio.output?.isLive() === true;
    if (prefs.keep) holdProgram(app.vdjStudio);
    const ok = await app.vdjStudio.startBackground();
    // A new engine starts blacked out. Lift that only when no audience output could be affected.
    if (ok && !liveOutput) app.vdjStudio.restore();
  };

  // ───────────── render loop ─────────────
  useEffect(() => {
    let renderer: MappingRenderer | null = null; let bound: HTMLCanvasElement | null = null;
    const buffer = document.createElement("canvas"); const bx = buffer.getContext("2d")!;
    const incoming = document.createElement("canvas"), outgoing = document.createElement("canvas");
    let statusAt = 0;
    output.current = buffer;
    app.mappingMusic.start();
    let raf = 0, last = 0, frames = 0, spent = 0, windowStart = performance.now(), protectUntil = 0, seenGlitches = -1, opened = -1, primed = false, clock = 0, beats = 0, feedSeen = app.programFeed.version;
    const paint = (target: HTMLCanvasElement | null, black: boolean) => {
      if (!target) return;
      if (target.width !== buffer.width || target.height !== buffer.height) { target.width = buffer.width; target.height = buffer.height; }
      const x = target.getContext("2d")!; if (black) { x.fillStyle = "#000"; x.fillRect(0, 0, target.width, target.height); } else x.drawImage(buffer, 0, 0);
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const sending = projectorOutput.isOpen(); if (sending) protectUntil = 0; // never slow a live projection
      const protecting = now < protectUntil; const fps = protecting ? 15 : store.getState().fps;
      if (now - last < 1000 / fps - 3) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now; clock += dt;
      const music = app.mappingMusic.read();
      const transition = runner.tick(music, dt); // may launch a queued scene, so read the project afterwards
      const s = store.getState(); beats = runner.clock.beat;
      if (now - statusAt > 100) { statusAt = now; setShowStatus(runner.status()); setSound({ track: music.track, level: runner.signals.level, bass: runner.signals.bass, mid: runner.signals.mid, treble: runner.signals.treble }); }
      const cap = sending ? projectorOutput.target() : { w: 1280, h: 720 };
      const scale = Math.min(1, Math.min(cap.w, 1920) / s.project.output.width, Math.min(cap.h, 1080) / s.project.output.height);
      const w = Math.round(s.project.output.width * scale), h = Math.round(s.project.output.height * scale);
      const feed = app.programFeed; const t0 = performance.now();
      // While a transition runs, the outgoing look's clips keep playing too.
      pool.sync(transition ? [...s.project.surfaces, ...transition.from.surfaces.map((x) => ({ ...x, id: `${x.id}~out` }))] : s.project.surfaces, (id) => library.byId(id), now);
      // The canvas is replaced when the editor switches between Input and Output, so the renderer follows it.
      const canvas = glRef.current ?? bound;
      if (!canvas) return;
      if (canvas !== bound) { renderer?.dispose(); renderer = null; bound = canvas; try { renderer = new MappingRenderer(canvas); setError(null); } catch (e) { setError((e as Error).message); } }
      if (!renderer) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      // Saved visuals chosen for individual shapes; a frozen output holds their last frame.
      if (!s.frozen || !primed) bank.sync([...s.project.surfaces, ...(transition?.from.surfaces ?? [])].flatMap((x) => (x.visible && x.source.type === "vdj" && x.source.visual ? [x.source.visual] : [])), app.mappingMusic.frame(), now);
      const frameInput = { visual: (id: string) => bank.picture(id), time: clock, beat: beats, programCanvas: feed.w > 0 ? feed.canvas : null, programVersion: feed.version, media: pool, signals: runner.signals, spectrum: music.spectrum, intensity: s.project.show.intensity };
      const onBlack = (target: HTMLCanvasElement) => { if (target.width !== w || target.height !== h) { target.width = w; target.height = h; } const x = target.getContext("2d")!; x.fillStyle = "#000"; x.fillRect(0, 0, w, h); x.drawImage(canvas, 0, 0); };
      // The output buffer is what a projector would receive: surfaces on black, never the photo guide. Freeze stops it updating.
      const update = !s.frozen || !primed || buffer.width !== w || buffer.height !== h;
      if (update && transition) {
        renderer.render({ ...transition.from, surfaces: transition.from.surfaces.map((x) => ({ ...x, id: `${x.id}~out` })) }, frameInput); onBlack(outgoing);
      }
      renderer.render(s.project, frameInput);
      if (update) {
        if (buffer.width !== w || buffer.height !== h) { buffer.width = w; buffer.height = h; }
        if (transition) { onBlack(incoming); composite(bx, w, h, outgoing, incoming, transition.kind, transition.k); } else { bx.fillStyle = "#000"; bx.fillRect(0, 0, w, h); bx.drawImage(canvas, 0, 0); }
        primed = true;
      }
      paint(liveScreen.current, s.blackout);
      paint(monitorRef.current, s.blackout);
      projectorOutput.paint(buffer, s.blackout);
      if (live.current.projector) paint(projectorRef.current, s.blackout);
      spent += performance.now() - t0; frames++;
      if (now - windowStart >= 1000) {
        const secs = (now - windowStart) / 1000;
        const a = app.audio.getPerformance(); const glitches = (a.playbackStats?.underrunEvents ?? 0) + a.clockStalls;
        if (opened < 0) opened = glitches;
        if (!sending && seenGlitches >= 0 && glitches > seenGlitches) protectUntil = now + 60_000; // audio comes first
        seenGlitches = glitches;
        const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
        setStats({ fps: Math.round(frames / secs), ms: Math.round((spent / Math.max(1, frames)) * 10) / 10, protecting: now < protectUntil, canvas: `${w} × ${h}`, feedW: feed.w, feedH: feed.h, feedFps: Math.round((feed.version - feedSeen) / secs), feedAge: feed.ageMs(), players: pool.stats(), glitches: glitches - opened, heap: heap === null ? null : Math.round(heap / 1048576) });
        feedSeen = feed.version; frames = 0; spent = 0; windowStart = now;
      }
    };
    raf = requestAnimationFrame(tick);
    const hidden = () => { if (document.hidden && !projectorOutput.isOpen()) pool.pauseAll(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", hidden); renderer?.dispose(); bank.dispose(); pool.pauseAll(); app.mappingMusic.stop(); runner.cancel(); store.end(); store.flush(); };
  }, [app, store, pool, library, runner, bank]);

  // ───────────── media ─────────────
  const withMedia = (s: Surface, assetId: string): Surface => ({ ...s, source: { ...s.source, type: "media", assetId, fit: "fill", input: fullInput(), start: 0, end: 0, paused: false, speed: Math.max(0.25, s.source.speed) } });
  const useAsset = (a: MediaAsset, at: string | null, point: Pt = { x: 0.5, y: 0.5 }) => {
    const ids = at ? (selection.includes(at) ? selection : [at]) : [];
    if (ids.length) { store.update(ids, (s) => withMedia(s, a.id)); store.select(ids); }
    else store.add(surfaceFor(a, point, project.output, project.surfaces.length + 1));
    setRightTab("surface");
  };
  const useAsReference = (a: MediaAsset) => {
    const assetAspect = a.width && a.height ? a.width / a.height : aspect;
    const scale = Math.min(1, assetAspect / aspect); // contain within the frame
    store.setReference({ assetId: a.id, x: (1 - scale) / 2, y: (1 - (scale * aspect) / assetAspect) / 2, scale, opacity: 0.8, visible: true, surfaceOpacity: 0.55 });
    store.setTool("photo"); setRightTab("project"); setProjector(false);
  };
  const onDropAsset = (id: string, at: string | null, point: Pt) => { const a = library.byId(id); if (a) useAsset(a, at, point); };
  const onDropFiles = (e: DragEvent, at: string | null, point: Pt) => { void importDropped(library, e).then((added) => added.forEach((a, i) => useAsset(a, i ? null : at, { x: point.x + i * 0.04, y: point.y + i * 0.04 }))); };

  const picture = useCallback((s: Surface): Picture => {
    if (s.source.type === "media") { const f = pool.frame(s.id); return f ? { el: f.el as CanvasImageSource, w: f.w, h: f.h } : { el: null, w: 512, h: 512 }; }
    if (s.source.type === "vdj" && s.source.visual) { const v = bank.picture(s.source.visual); return v ? { el: v.canvas, w: v.canvas.width, h: v.canvas.height } : { el: null, w: 512, h: 512 }; }
    if (s.source.type === "vdj" && app.programFeed.w > 0) return { el: app.programFeed.canvas, w: app.programFeed.w, h: app.programFeed.h };
    return { el: null, w: 512, h: 512 };
  }, [app, pool, bank]);

  // ───────────── keyboard ─────────────
  const onKey = (e: ReactKeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) && !(t as HTMLInputElement).matches("[type=checkbox],[type=range],[type=color]");
    if (workspace === "wall") return; // no mapping shortcuts while arranging screens
    const mod = e.ctrlKey || e.metaKey; const k = e.key.toLowerCase(); let used = true;
    if (mod && k === "s") store.save();
    else if (typing || workspace === "projects") return;
    else if (workspace === "live") {
      // The desk: launch, blackout and freeze only, so a stray key cannot move calibrated geometry.
      const n = Number(e.key);
      if (mod && k === "z") e.shiftKey ? store.redo() : store.undo();
      else if (mod) return;
      else if (n >= 1 && n <= 9) { const sc = project.scenes[n - 1]; if (sc) runner.launch(sc.id, e.shiftKey); }
      else if (k === "b") store.setBlackout(!st.blackout);
      else if (k === "f") store.setFrozen(!st.frozen);
      else if (e.key === "Escape") runner.cancel();
      else used = false;
    }
    else if (mod && k === "z") e.shiftKey ? store.redo() : store.undo();
    else if (mod && k === "y") store.redo();
    else if (mod && k === "d") store.duplicate();
    else if (mod && k === "c") store.copy();
    else if (mod && k === "v") store.paste();
    else if (mod && k === "g") e.shiftKey ? store.ungroup() : store.group();
    else if (mod && k === "a") store.select(project.surfaces.map((s) => s.id));
    else if (mod && k === "0") setView(FIT);
    else if (mod) return;
    else if (e.code === "Space") panKey.current = true;
    else if (k === "v") store.setTool("transform");
    else if (k === "p") store.setTool("points");
    else if (k === "i") store.setMode(mode === "input" ? "output" : "input");
    else if (k === "h") store.setOverlays(!st.overlays);
    else if (k === "n") store.setSnap(!st.snap);
    else if (k === "?") setHelp(!help);
    else if (e.key === "Escape") { if (help) setHelp(false); else if (sel.draft.length || sel.points.length) setSel({ points: [], draft: [] }); else if (mode === "input") store.setMode("output"); else if (tool !== "transform") store.setTool("transform"); else store.select([]); }
    else if (e.key === "Enter" && tool === "draw" && sel.draft.length >= 3) {
      store.add(makeSurface(sel.draft.length === 3 ? "triangle" : "polygon", sel.draft, `${sel.draft.length === 3 ? "Triangle" : "Polygon"} ${project.surfaces.length + 1}`, defaultSource("solid", PALETTE[project.surfaces.length % PALETTE.length])));
      store.setTool("transform");
    } else if ((e.key === "Delete" || e.key === "Backspace") && sel.draft.length) setSel({ points: [], draft: sel.draft.slice(0, -1) });
    else if (e.key === "Delete" || e.key === "Backspace") store.remove();
    else if (e.key.startsWith("Arrow")) {
      const step = e.shiftKey ? 10 : 1; const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0, dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      if (tool === "points" && sel.points.length && single && !single.locked)
        store.update([single.id], (s) => ({ ...s, kind: s.kind === "rect" ? "quad" : s.kind, points: s.points.map((v, i) => (sel.points.includes(i) ? translate([v], dx / project.output.width, dy / project.output.height)[0]! : v)) }));
      else store.nudge(dx, dy);
    } else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); } // keep these keys away from the deck shortcuts
  };

  const addSurface = (kind: Exclude<SurfaceKind, "polygon">) => {
    const n = project.surfaces.length, off = ((n % 5) - 2) * 0.03;
    const name = { rect: "Rectangle", triangle: "Triangle", quad: "Quad" }[kind];
    const points = kind === "quad" ? [{ x: 0.34 + off, y: 0.32 + off }, { x: 0.66 + off, y: 0.26 + off }, { x: 0.7 + off, y: 0.72 + off }, { x: 0.3 + off, y: 0.68 + off }] : defaultPoints(kind, 0.5 + off, 0.5 + off);
    store.add(makeSurface(kind, points, `${name} ${n + 1}`, defaultSource(kind === "quad" ? "grid" : "solid", kind === "quad" ? "#ffffff" : PALETTE[n % PALETTE.length])));
    store.setMode("output");
  };
  const download = async (project: MappingProject) => {
    const built = await buildPackage(project, (id) => library.byId(id), withMedia_);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([built.json], { type: "application/json" }));
    a.download = `${project.name.replace(/[^\w -]+/g, "").trim() || "mapping"}.dbdjmap.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    store.notify(`Exported with ${built.included} media file${built.included === 1 ? "" : "s"}${built.skipped.length ? `; left out: ${built.skipped.join(", ")}` : ""}.`);
  };
  /** Accepts a portable package or an earlier plain project file. */
  const importFile = async (file: File) => {
    if (file.size > 290_000_000) { store.notify("That file is too large to import."); return; }
    const text = await file.text(); const pack = readPackage(text);
    if (!pack) { store.importJson(text); return; }
    const r = await importPackage(pack); await library.refresh();
    store.importJson(JSON.stringify(r.project));
    store.notify(`Imported “${r.project.name}”: ${r.added} media file${r.added === 1 ? "" : "s"} added${r.failed.length ? `; could not add ${r.failed.join(", ")}` : ""}.`);
  };
  /** Choosing a library effect paints the selection, or adds a surface when nothing is selected. */
  const pickEffect = (effect: string) => {
    const paintIt = (s: Surface): Surface => ({ ...s, source: { ...s.source, type: "effect", effect, palette: fxPalette } });
    if (selection.length) store.update(selection, paintIt);
    else store.add(paintIt(makeSurface("rect", defaultPoints("rect"), EFFECTS.find((e) => e.id === effect)?.name ?? "Effect", defaultSource("effect"))));
    setRightTab("surface");
  };
  const pickVisual = (visual: string | null) => {
    if (selection.length) store.update(selection, (s) => withVisual(s, visual));
    else store.add(withVisual(makeSurface("rect", defaultPoints("rect"), "VDJ visual", defaultSource("vdj")), visual));
    setRightTab("surface");
  };
  const thumbnail = (): string | null => {
    const from = output.current; if (!from || !from.width) return null;
    const c = document.createElement("canvas"); c.width = 192; c.height = 108;
    const x = c.getContext("2d")!; x.fillStyle = "#000"; x.fillRect(0, 0, 192, 108);
    const k = Math.min(192 / from.width, 108 / from.height); x.drawImage(from, (192 - from.width * k) / 2, (108 - from.height * k) / 2, from.width * k, from.height * k);
    return c.toDataURL("image/jpeg", 0.7);
  };

  const toolButton = (t: Tool, label: string, title: string, disabled = false) => (
    <button type="button" disabled={disabled} className={mode === "output" && tool === t ? "on" : ""} aria-pressed={mode === "output" && tool === t} title={title} onClick={() => { setProjector(false); store.setTool(t); }}>{label}</button>
  );
  const tab = <T extends string>(value: T, current: T, label: string, go: (v: T) => void) => <button type="button" role="tab" aria-selected={value === current} className={value === current ? "on" : ""} onClick={() => go(value)}>{label}</button>;
  const ref = project.reference;
  const inputSurface = mode === "input" ? selected[0] ?? null : null;
  const player = single ? pool.info(single.id) : null;
  const size = single ? picture(single) : null;

  return (
    <div ref={root} className={`pm lux ${workspace}`} tabIndex={-1} onKeyDown={onKey} onKeyUp={(e) => { if (e.code === "Space") panKey.current = false; }}>
      <header className="lux-head">
        <div className="pm-nav" role="tablist" aria-label="Projection Mapping workspaces">
          <button type="button" role="tab" aria-selected={workspace === "edit"} className={`pm-nav-map ${workspace === "edit" ? "on" : ""}`} onClick={() => setWorkspace("edit")}>Mapping</button>
          <button type="button" role="tab" aria-selected={workspace === "live"} className={`pm-nav-live ${workspace === "live" ? "on" : ""}`} onClick={() => { setProjector(false); store.setMode("output"); setWorkspace("live"); }}>Live Performance</button>
          <button type="button" role="tab" aria-selected={workspace === "wall"} className={`pm-nav-wall ${workspace === "wall" ? "on" : ""}`} onClick={() => setWorkspace("wall")}>Screen Wall</button>
          <button type="button" role="tab" aria-selected={workspace === "projects"} className={`pm-nav-projects ${workspace === "projects" ? "on" : ""}`} onClick={() => setWorkspace("projects")}>Projects ({st.saved.length})</button>
        </div>
        <div className="lux-global">
          <div className="lx-master compact">
            <label title="Master brightness of the whole output">MASTER
              <input type="range" aria-label="Master brightness" min={0} max={1} step={0.01} value={project.brightness} onChange={(e) => store.perform((p) => ({ ...p, brightness: Number(e.target.value) }))} />
              <output>{Math.round(project.brightness * 100)}%</output>
            </label>
            <button type="button" className={`lx-blackout ${st.blackout ? "on" : ""}`} aria-pressed={st.blackout} title="Black output; nothing is lost (B in Live)" onClick={() => store.setBlackout(!st.blackout)}>BLACKOUT</button>
            <button type="button" className={st.frozen ? "on" : ""} aria-pressed={st.frozen} title="Hold the current picture (F in Live)" onClick={() => store.setFrozen(!st.frozen)}>FREEZE</button>
          </div>
          <ProjectorControl onError={(m) => store.notify(m)} />
          <button type="button" className={`lux-help ${help ? "on" : ""}`} onClick={() => { if (workspace !== "edit") setWorkspace("edit"); setHelp(!help); }} title="Keyboard shortcuts (?)">? Help</button>
        </div>
      </header>
      <div className="pm-project" role="toolbar" aria-label="Project">
        <NameField value={project.name} onCommit={(v) => store.rename(v)} />
        {st.dirty && <span className="pm-dirty" title="Unsaved changes">●</span>}
        <button type="button" onClick={() => store.save()} title="Ctrl+S">Save</button>
        <button type="button" onClick={() => store.save(`${project.name} copy`)}>Save copy</button>
        <button type="button" onClick={() => store.newProject()}>New</button>
        <span className="pm-grow" />
        <button type="button" disabled={!st.canUndo} onClick={() => store.undo()} title="Ctrl+Z">Undo</button>
        <button type="button" disabled={!st.canRedo} onClick={() => store.redo()} title="Ctrl+Y">Redo</button>
      </div>

      {workspace === "live" && <LiveView st={st} store={store} runner={runner} status={show} screen={liveScreen} music={sound} thumbnail={thumbnail}>
        {usesVdj && !vdj.running && <div className="pm-callout">Surfaces show the VDJ Program, which is not running.<button type="button" onClick={() => void startProgram()}>Start VDJ Program</button></div>}
        {usesVdj && vdj.running && vdj.blackout && <div className="pm-callout">The VDJ Program is blacked out. Restore it in VDJ Studio.</div>}
      </LiveView>}
      {workspace === "wall" && <ScreenWallPanel />}
      {workspace === "projects" && <ProjectsView st={st} store={store} withMedia={withMedia_} onWithMedia={setWithMedia} onOpened={() => { setView(FIT); setWorkspace("edit"); }} onExport={(p) => void download(p)} onImport={(f) => void importFile(f)} />}
      {/* The editing columns stay mounted while Live is shown: the canvas being drawn into lives there. */}
      <aside className={`pm-left ${workspace !== "edit" ? "pm-hidden" : ""}`} aria-label="Surfaces, media and effects">
        <div className="pm-tabs" role="tablist">{tab("surfaces", leftTab, `Surfaces (${project.surfaces.length})`, setLeftTab)}{tab("media", leftTab, "Media", setLeftTab)}{tab("effects", leftTab, "Effects", setLeftTab)}</div>
        {leftTab === "effects" ? <EffectLibrary current={single?.source.type === "effect" ? single.source.effect : null} palette={fxPalette} onPalette={(p) => { setFxPalette(p); if (selection.length) store.update(selection, (s) => (s.source.type === "effect" ? { ...s, source: { ...s.source, palette: p } } : s)); }} onPick={pickEffect} visual={single?.source.type === "vdj" ? single.source.visual ?? "" : null} onVisual={pickVisual} />
          : leftTab === "media" ? <MediaPanel library={library} onUse={(a) => useAsset(a, selection[0] ?? null)} onReference={useAsReference} /> : <>
          <div className="pm-add">
            <button type="button" onClick={() => addSurface("rect")}>▭ Rectangle</button>
            <button type="button" onClick={() => addSurface("triangle")}>△ Triangle</button>
            <button type="button" onClick={() => addSurface("quad")}>◇ Quad</button>
            <button type="button" className={tool === "draw" ? "on" : ""} onClick={() => { setProjector(false); store.select([]); store.setTool("draw"); }}>✎ Draw polygon</button>
          </div>
          <h3>Surfaces <small>front first</small></h3>
          <ul className="pm-list">
            {project.surfaces.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
              <li key={s.id} className={selection.includes(s.id) ? "sel" : ""} onClick={(e) => { const ids = e.altKey ? [s.id] : store.groupOf(s.id); if (e.shiftKey || e.ctrlKey) store.select(selection.includes(s.id) ? selection.filter((x) => !ids.includes(x)) : [...selection, ...ids]); else store.select(ids); setRightTab("surface"); }}>
                <button type="button" className="pm-icon" aria-label={s.visible ? `Hide ${s.name}` : `Show ${s.name}`} title={s.visible ? "Visible" : "Hidden"} onClick={(e) => { e.stopPropagation(); store.update([s.id], (v) => ({ ...v, visible: !v.visible })); }}>{s.visible ? "👁" : "–"}</button>
                <button type="button" className="pm-icon" aria-label={s.locked ? `Unlock ${s.name}` : `Lock ${s.name}`} title={s.locked ? "Locked" : "Unlocked"} onClick={(e) => { e.stopPropagation(); store.update([s.id], (v) => ({ ...v, locked: !v.locked })); }}>{s.locked ? "🔒" : "🔓"}</button>
                <span className="pm-swatch" style={{ background: s.source.type === "cutout" ? "#000" : s.source.color }} />
                <span className="pm-name" title={s.name}>{s.group ? "⧉ " : ""}{s.name}</span>
                <button type="button" className="pm-icon" aria-label={`Bring ${s.name} forward`} disabled={i === project.surfaces.length - 1} onClick={(e) => { e.stopPropagation(); store.reorder(s.id, 1); }}>▲</button>
                <button type="button" className="pm-icon" aria-label={`Send ${s.name} back`} disabled={i === 0} onClick={(e) => { e.stopPropagation(); store.reorder(s.id, -1); }}>▼</button>
              </li>
            ))}
            {!project.surfaces.length && <li className="pm-empty">No surfaces yet. Add one above, draw a polygon, or open a demo.</li>}
          </ul>
          <div className="pm-add">
            <button type="button" disabled={!selected.length} onClick={() => store.duplicate()} title="Ctrl+D">Duplicate</button>
            <button type="button" disabled={!selected.length} onClick={() => store.remove()} title="Delete">Delete</button>
          </div>
        </>}
      </aside>

      <main className={`pm-centre ${mode} ${workspace !== "edit" ? "pm-hidden" : ""}`}>
        <div className="pm-tools" role="toolbar" aria-label="Canvas tools">
          <div className="pm-modes" role="group" aria-label="Editing mode">
            <button type="button" className={mode === "input" ? "on in" : ""} aria-pressed={mode === "input"} disabled={!selected.length} title="Choose which part of the picture a surface shows (I)" onClick={() => { setProjector(false); store.setMode("input"); }}>Input</button>
            <button type="button" className={mode === "output" ? "on" : ""} aria-pressed={mode === "output"} title="Place and warp surfaces in the output frame (I)" onClick={() => store.setMode("output")}>Output</button>
          </div>
          {toolButton("transform", "Move", "Move, resize and rotate (V)")}
          {toolButton("points", "Warp points", "Drag corners and warp-grid points (P)")}
          {toolButton("draw", "Draw", "Click to place points; double-click or Enter to finish")}
          {toolButton("photo", "Photo", ref ? "Move and size the photo guide" : "Add a photo guide from the Media tab first", !ref)}
          <span className="pm-grow" />
          <label title="Snap to edges and corners (N). Hold Alt to override."><input type="checkbox" checked={st.snap} onChange={(e) => store.setSnap(e.target.checked)} /> Snap</label>
          <label title="Show outlines (H)"><input type="checkbox" checked={st.overlays} onChange={(e) => store.setOverlays(e.target.checked)} /> Outlines</label>
          <span className="pm-zoom">
            <button type="button" title="Zoom out" onClick={() => setView({ ...view, zoom: Math.max(0.25, view.zoom / 1.25) })}>−</button>
            <button type="button" title="Fit (Ctrl+0)" onClick={() => setView(FIT)}>{Math.round(view.zoom * 100)}%</button>
            <button type="button" title="Zoom in" onClick={() => setView({ ...view, zoom: Math.min(8, view.zoom * 1.25) })}>+</button>
          </span>
          <button type="button" className={projector ? "on" : ""} aria-pressed={projector} onClick={() => { store.setMode("output"); setProjector(!projector); setView(FIT); }}>Projector view</button>
        </div>
        {inputSurface ? <InputEditor key={inputSurface.id} surface={inputSurface} others={project.surfaces.filter((s) => s.id !== inputSurface.id && s.source.type === inputSurface.source.type && s.source.assetId === inputSurface.source.assetId && s.source.input.some((p) => (p.x > 0 && p.x < 1) || (p.y > 0 && p.y < 1)))} picture={picture} />
          : <>
            <Stage st={st} view={view} setView={setView} sel={sel} setSel={setSel} panKey={panKey} glRef={glRef} projectorRef={projectorRef} projector={projector} error={error} asset={(id) => library.byId(id)} onFiles={onDropFiles} onAsset={onDropAsset}>
              {(st.blackout || st.frozen) && !projector && <div className="pm-badge">{st.blackout ? "OUTPUT BLACKED OUT" : "OUTPUT FROZEN"} · editing view stays live</div>}
              {shapeVisuals.length > MAX_SHAPE_VISUALS && <div className="pm-badge">Only {MAX_SHAPE_VISUALS} different saved visuals run at once</div>}
              {help && <Shortcuts />}
            </Stage>
            <footer className="pm-status">
              <span>{tool === "draw" ? "Click to add points. Click the first point, double-click or press Enter to finish. Esc cancels."
                : tool === "points" ? "Drag corners or grid points. Shift-click or box-select several. Arrows nudge (Shift = 10 px). Alt turns snapping off."
                  : tool === "photo" ? "Drag the photo to move it; drag its corner to resize. It is a guide only and is never projected."
                    : "Drag to move or box-select. Wheel zooms; middle-drag or Space-drag pans. Alt-click picks one surface of a group."}</span>
              <span className="pm-grow" />
              {st.message && <span role="status">{st.message}</span>}
            </footer>
          </>}
      </main>

      <aside className={`pm-right ${workspace !== "edit" ? "pm-hidden" : ""}`} aria-label="Output and properties">
        <section>
          <h3>Output</h3>
          <canvas ref={monitorRef} className="pm-monitor" style={{ aspectRatio: String(aspect) }} aria-label="Output monitor" />
          {stats.protecting && <p className="pm-callout">An audio glitch was detected: drawing slowed to protect the music.</p>}
          {usesVdj && !vdj.running && <div className="pm-callout">Surfaces show the VDJ Program, which is not running.<button type="button" onClick={() => void startProgram()}>Start VDJ Program</button></div>}
          {usesVdj && vdj.running && vdj.blackout && <div className="pm-callout">The VDJ Program is blacked out. Restore it in VDJ Studio.</div>}
        </section>
        <div className="pm-tabs" role="tablist">{tab("surface", rightTab, "Surface", setRightTab)}{tab("project", rightTab, "Project", setRightTab)}{tab("stats", rightTab, "Performance", setRightTab)}</div>
        {rightTab === "surface" && (selected.length ? <Properties surfaces={selected} output={project.output} assets={lib.assets} player={player} /> : <p className="pm-note">Select a surface to choose its picture, warp, mask and position.</p>)}
        {rightTab === "project" && <>
          <section>
            <h3>Frame</h3>
            <label className="pm-field">Size
              <select value={`${project.output.width}x${project.output.height}`} onChange={(e) => { const [width, height] = e.target.value.split("x").map(Number) as [number, number]; store.edit((p) => ({ ...p, output: { width, height } })); }}>
                {OUTPUT_SIZES.map((o) => <option key={`${o.width}x${o.height}`} value={`${o.width}x${o.height}`}>{o.width} × {o.height}</option>)}
              </select>
            </label>
            <label className="pm-field">Frame rate
              <select value={st.fps} onChange={(e) => store.setFps(Number(e.target.value) as 15 | 30)}><option value={30}>30 fps</option><option value={15}>15 fps (lighter)</option></select>
            </label>
          </section>
          <section>
            <h3>Photo guide</h3>
            {!ref && <p className="pm-note">Import a photo of your venue in the Media tab, pick it and choose “Use as photo guide”. Draw surfaces over it.</p>}
            {ref && <>
              <p className="pm-note">{library.byId(ref.assetId)?.name ?? "The photo is not in this profile's media library."}</p>
              <label><input type="checkbox" checked={ref.visible} onChange={(e) => store.setReference({ ...ref, visible: e.target.checked })} /> Show in the editor</label>
              <Slider label="Photo opacity" value={ref.opacity} min={0} max={1} step={0.05} show={`${Math.round(ref.opacity * 100)}%`} onChange={(v) => store.setReference({ ...ref, opacity: v })} />
              <Slider label="Surface see-through" value={ref.surfaceOpacity} min={0.1} max={1} step={0.05} show={`${Math.round(ref.surfaceOpacity * 100)}% solid`} onChange={(v) => store.setReference({ ...ref, surfaceOpacity: v })} />
              <Slider label="Photo size" value={ref.scale} min={0.1} max={3} step={0.01} show={`${Math.round(ref.scale * 100)}%`} onChange={(v) => store.setReference({ ...ref, scale: v })} />
              <div className="pm-row"><button type="button" onClick={() => store.setTool("photo")}>Move photo</button><button type="button" onClick={() => { store.setReference(null); store.setTool("transform"); }}>Remove</button></div>
            </>}
          </section>
          <section>
            <h3>VDJ Program</h3>
            <label className="pm-field">Picture quality
              <select value={prefs.feed} onChange={(e) => setPrefs({ ...prefs, feed: e.target.value as FeedQuality })}>{Object.entries(FEEDS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select>
            </label>
            <label><input type="checkbox" checked={prefs.keep} onChange={(e) => setPrefs({ ...prefs, keep: e.target.checked })} /> Keep running when I leave Mapping</label>
            <div className="pm-row">
              <button type="button" disabled={vdj.running} onClick={() => void startProgram()}>{vdj.running ? "Running" : "Start"}</button>
              <button type="button" disabled={!programHeld()} title="Let the VDJ engine close if nothing else is using it" onClick={() => { releaseProgram(); setPrefs({ ...prefs, keep: false }); }}>Release</button>
            </div>
          </section>
        </>}
        {rightTab === "stats" && <section>
          <h3>Performance</h3>
          <dl className="pm-stats">
            <dt>Drawing</dt><dd>{stats.fps} fps · {stats.ms} ms per frame</dd>
            <dt>Canvas drawn</dt><dd>{stats.canvas}</dd>
            <dt>Output frame</dt><dd>{project.output.width} × {project.output.height}</dd>
            {size && <><dt>Selected source</dt><dd>{size.el ? `${size.w} × ${size.h}` : "generated 512 × 512"}</dd></>}
            <dt>VDJ Program</dt><dd>{!vdj.running ? "not running" : usesVdj && stats.feedW ? `${stats.feedW} × ${stats.feedH} at ${stats.feedFps} fps` : "running, not used here"}</dd>
            {usesVdj && vdj.running && <><dt>Frame transport</dt><dd>{stats.feedAge < 500 ? "healthy" : stats.feedAge === Infinity ? "no frames yet" : `stalled ${Math.round(stats.feedAge / 1000)} s`}</dd></>}
            <dt>Media decoders</dt><dd>{stats.players.filter((p) => p.kind === "video").length} video · {stats.players.filter((p) => p.kind === "gif").length} animation · {stats.players.filter((p) => p.kind === "image").length} still</dd>
            <dt>App memory (JS)</dt><dd>{stats.heap === null ? "not available" : `${stats.heap} MB`}</dd>
            <dt>Audio glitches</dt><dd>{stats.glitches} since opening</dd>
            <dt>CPU / GPU load</dt><dd>not available to the app</dd>
          </dl>
          {stats.players.filter((p) => p.kind !== "image").map((p) => <p key={p.key} className="pm-note">{library.byId(p.assetId)?.name ?? p.assetId}: {p.w} × {p.h}, {p.state !== "ready" ? p.state : p.playing ? "playing" : "paused"}{p.kind === "video" ? ` · ${p.time.toFixed(0)}/${p.duration.toFixed(0)} s · ${p.dropped} dropped` : ""}{p.users > 1 ? ` · shared by ${p.users}` : ""}</p>)}
        </section>}
        {single && rightTab === "surface" && <p className="pm-note">Position {Math.round(bounds(single.points).x * project.output.width)}, {Math.round(bounds(single.points).y * project.output.height)}</p>}
      </aside>
    </div>
  );
}

function Shortcuts() {
  const rows = [["V / P", "Move / Warp points"], ["I", "Input ⇄ Output"], ["Wheel", "Zoom"], ["Space or middle drag", "Pan"], ["Ctrl+0", "Fit"], ["Arrows (Shift)", "Nudge 1 px (10 px)"], ["Ctrl+D, C, V", "Duplicate, copy, paste"], ["Ctrl+G / Ctrl+Shift+G", "Group / ungroup"], ["Ctrl+A / Del", "Select all / delete"], ["Ctrl+Z / Y / S", "Undo / redo / save"], ["H / N", "Outlines / snapping"], ["Alt", "No snapping; pick inside a group"], ["Esc", "Back"]];
  return <div className="pm-help" onPointerDown={(e) => e.stopPropagation()}><h3>Shortcuts</h3><dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>;
}
