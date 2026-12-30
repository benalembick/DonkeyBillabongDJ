/**
 * Creative Studio: direct canvas editing. A pasteboard with the composition as a movable page; selection boxes, handles, guides, rulers and the
 * marquee are an SVG overlay in the OPERATOR window only — nothing here is ever drawn into the composite that goes to the audience.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { HANDLES, aspectOf, corners, handlePoint, layerBox, marqueeLayers, moveBy, pickLayer, resizeLayer, rotateHandlePoint, rotateTo, snapBox, transformMany, unionBox, type Box, type Guide, type Handle, type Pt } from "../../vdj/layers/geometry";
import { findLayer, updateLayer, walk, effectivelyLocked, type Layer } from "../../vdj/layers/types";

interface View { zoom: number; px: number; py: number }
interface Opts { snapEdges: boolean; snapCentres: boolean; snapLayers: boolean; grid: boolean; gridSize: number; safe: boolean; rulers: boolean; nudge: number; nudgeBig: number }
const OPTS_KEY = "dbdj.cs.editor.v1";
const DEFAULT_OPTS: Opts = { snapEdges: true, snapCentres: true, snapLayers: true, grid: false, gridSize: 0.05, safe: false, rulers: true, nudge: 0.005, nudgeBig: 0.05 };
function loadOpts(): Opts { try { const o = JSON.parse(localStorage.getItem(OPTS_KEY) ?? "{}"); return { ...DEFAULT_OPTS, ...o }; } catch { return DEFAULT_OPTS; } }
const RULER = 16;

type Gesture =
  | { kind: "move"; start: Pt; layers: Map<string, Layer>; union: Box }
  | { kind: "resize"; handle: Handle; layers: Map<string, Layer>; union: Box; start: Pt }
  | { kind: "rotate"; layers: Map<string, Layer>; union: Box; start: Pt; a0: number }
  | { kind: "marquee"; start: Pt; add: boolean; base: string[] }
  | { kind: "pan"; sx: number; sy: number; v0: View };

export function StageEditor({ studio }: { studio: LayerStudio }) {
  const st = useSyncExternalStore(studio.subscribe, studio.getState);
  const wrapRef = useRef<HTMLDivElement>(null), cvRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  const [view, setView] = useState<View>({ zoom: 1, px: 0, py: 0 });
  const [opts, setOptsState] = useState<Opts>(loadOpts);
  const setOpts = (p: Partial<Opts>) => setOptsState((o) => { const n = { ...o, ...p }; try { localStorage.setItem(OPTS_KEY, JSON.stringify(n)); } catch { /* */ } return n; });
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const gest = useRef<Gesture | null>(null);
  const spaceDown = useRef(false);
  const aspect = aspectOf(st.comp.aspect);
  const sel = st.selectedIds;

  // Page placement: height ph at zoom 1 fits the stage with a margin; the page centre is the stage centre plus the pan offset.
  const geo = useMemo(() => { const m = opts.rulers ? RULER : 0; const fit = Math.min((size.w - m) * 0.92 / aspect, (size.h - m) * 0.92); const ph = fit * view.zoom, pw = ph * aspect; const cx = m + (size.w - m) / 2 + view.px, cy = m + (size.h - m) / 2 + view.py; return { ph, pw, x0: cx - pw / 2, y0: cy - ph / 2 }; }, [size, aspect, view, opts.rulers]);
  const toComp = useCallback((sx: number, sy: number): Pt => ({ x: (sx - geo.x0) / geo.ph, y: (sy - geo.y0) / geo.ph }), [geo]);
  const toStage = useCallback((p: Pt): [number, number] => [geo.x0 + p.x * geo.ph, geo.y0 + p.y * geo.ph], [geo]);

  useEffect(() => { const el = wrapRef.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: Math.max(120, el.clientWidth), h: Math.max(80, el.clientHeight) })); ro.observe(el); setSize({ w: Math.max(120, el.clientWidth), h: Math.max(80, el.clientHeight) }); return () => ro.disconnect(); }, []);

  // Mirror the FINAL composite (what the audience sees, before the safety veil is irrelevant here) into the pasteboard canvas.
  const geoRef = useRef(geo); geoRef.current = geo; const sizeRef = useRef(size); sizeRef.current = size;
  useEffect(() => studio.addTap((_s, final) => {
    const cv = cvRef.current; if (!cv) return; const g = geoRef.current, sz = sizeRef.current;
    if (cv.width !== sz.w || cv.height !== sz.h) { cv.width = sz.w; cv.height = sz.h; }
    const c = cv.getContext("2d"); if (!c) return; c.fillStyle = "#14141b"; c.fillRect(0, 0, sz.w, sz.h);
    c.fillStyle = "#000"; c.fillRect(g.x0, g.y0, g.pw, g.ph);
    if (final && final.width > 0) { try { c.drawImage(final, g.x0, g.y0, g.pw, g.ph); } catch { /* the canvas was resized mid-frame */ } }
  }), [studio]);

  const fit = () => setView({ zoom: 1, px: 0, py: 0 });
  const zoomAt = useCallback((k: number, sx?: number, sy?: number) => setView((v) => { const nz = Math.max(0.25, Math.min(8, v.zoom * k)); const f = nz / v.zoom; const cx = size.w / 2, cy = size.h / 2; const ax = (sx ?? cx) - cx, ay = (sy ?? cy) - cy; return { zoom: nz, px: ax - (ax - v.px) * f, py: ay - (ay - v.py) * f }; }), [size]);
  useEffect(() => { const el = wrapRef.current; if (!el) return; const h = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); else setView((v) => ({ ...v, px: v.px - e.deltaY })); }; el.addEventListener("wheel", h, { passive: false }); return () => el.removeEventListener("wheel", h); }, [zoomAt]);

  const layersTop = useMemo(() => { const out: Layer[] = []; walk(st.comp.layers, (l, p) => { if (!p) out.push(l); }); return out; }, [st.comp]);
  const dims = (l: Layer) => studio.dimsOf(l);
  const selLayers = sel.map((id) => findLayer(st.comp, id)).filter((l): l is Layer => !!l);
  const boxes = selLayers.map((l) => layerBox(l, aspect, dims(l)));
  const union = selLayers.length ? (selLayers.length === 1 ? boxes[0] : unionBox(boxes)) : null;
  const locked = selLayers.length > 0 && selLayers.every((l) => effectivelyLocked(st.comp, l.id));

  const local = (e: React.PointerEvent | React.MouseEvent) => { const r = wrapRef.current!.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; };

  const hitHandle = (sx: number, sy: number): "rotate" | Handle | null => {
    if (!union || locked) return null; const T = 8;
    const rp = rotateHandlePoint(union, 18 / geo.ph); const [rx, ry] = toStage(rp); if (Math.hypot(sx - rx, sy - ry) <= T) return "rotate";
    for (const h of HANDLES) { const [hx, hy] = toStage(handlePoint(union, h)); if (Math.abs(sx - hx) <= T && Math.abs(sy - hy) <= T) return h; }
    return null;
  };
  const startGesture = (kind: "move" | "resize" | "rotate", p: Pt, handle?: Handle) => {
    const layers = new Map(selLayers.filter((l) => !effectivelyLocked(st.comp, l.id)).map((l) => [l.id, JSON.parse(JSON.stringify(l)) as Layer])); if (!layers.size) return;
    const u = unionBox([...layers.values()].map((l) => layerBox(l, aspect, dims(l)))) ?? union!;
    studio.beginGesture();
    if (kind === "move") gest.current = { kind, start: p, layers, union: u };
    else if (kind === "resize") gest.current = { kind, handle: handle!, layers, union: u, start: p };
    else gest.current = { kind, layers, union: u, start: p, a0: Math.atan2(p.y - u.cy, p.x - u.cx) };
  };

  const onDown = (e: React.PointerEvent) => {
    wrapRef.current?.focus(); setMenu(null);
    const { sx, sy } = local(e); const p = toComp(sx, sy);
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic or already-released pointer */ }
    if (e.button === 1 || spaceDown.current || (e.button === 0 && e.altKey)) { gest.current = { kind: "pan", sx, sy, v0: view }; return; }
    if (e.button === 2) { const hit = pickLayer(layersTop, aspect, p, dims); if (hit && !sel.includes(hit.id)) studio.selectMany([hit.id]); return; }
    const h = hitHandle(sx, sy);
    if (h === "rotate") { startGesture("rotate", p); return; }
    if (h) { startGesture("resize", p, h); return; }
    const hit = pickLayer(layersTop, aspect, p, dims);
    if (hit) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { studio.toggleSelect(hit.id); return; }
      if (!sel.includes(hit.id)) studio.selectMany([hit.id]);
      if (!effectivelyLocked(st.comp, hit.id)) { const ids = sel.includes(hit.id) ? sel : [hit.id]; const layers = new Map(ids.map((id) => findLayer(st.comp, id)).filter((l): l is Layer => !!l && !effectivelyLocked(st.comp, l.id)).map((l) => [l.id, JSON.parse(JSON.stringify(l)) as Layer])); const u = unionBox([...layers.values()].map((l) => layerBox(l, aspect, dims(l)))); if (u) { studio.beginGesture(); gest.current = { kind: "move", start: p, layers, union: u }; } }
      return;
    }
    gest.current = { kind: "marquee", start: p, add: e.shiftKey, base: sel }; setMarquee({ a: p, b: p });
  };

  const onMove = (e: React.PointerEvent) => {
    const g = gest.current; if (!g) return; const { sx, sy } = local(e); const p = toComp(sx, sy);
    if (g.kind === "pan") { setView({ ...g.v0, px: g.v0.px + sx - g.sx, py: g.v0.py + sy - g.sy }); return; }
    if (g.kind === "marquee") { setMarquee({ a: g.start, b: p }); const r = { x0: Math.min(g.start.x, p.x), y0: Math.min(g.start.y, p.y), x1: Math.max(g.start.x, p.x), y1: Math.max(g.start.y, p.y) }; const ids = marqueeLayers(layersTop, aspect, r, dims); studio.selectMany(g.add ? [...new Set([...g.base, ...ids])] : ids); return; }
    const ids = [...g.layers.keys()];
    const apply = (patch: (l: Layer) => Layer) => studio.liveEdit((c) => { let n = c; for (const id of ids) { const cur = findLayer(n, id); if (cur) n = updateLayer(n, id, patch(cur)); } return n; });
    if (g.kind === "move") {
      let dx = p.x - g.start.x, dy = p.y - g.start.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const moved: Box = { ...g.union, cx: g.union.cx + dx, cy: g.union.cy + dy };
      let gs: Guide[] = [];
      if (!e.altKey) {
        const others: Box[] = []; walk(st.comp.layers, (l, par) => { if (!par && !g.layers.has(l.id) && l.visible && l.kind !== "visualiser" && l.kind !== "effect") others.push(layerBox(l, aspect, dims(l))); });
        const s = snapBox(moved, aspect, others, { threshold: 8 / geo.ph, edges: opts.snapEdges, centres: opts.snapCentres, layers: opts.snapLayers, grid: opts.grid ? opts.gridSize : null }); dx += s.dx; dy += s.dy; gs = s.guides;
      }
      setGuides(gs);
      apply((l) => { const o = g.layers.get(l.id)!; return { ...l, transform: moveBy(o, aspect, dx, dy) } as Layer; });
    } else if (g.kind === "resize") {
      if (g.layers.size === 1) {
        const only = [...g.layers.values()][0]; const r = resizeLayer(only, aspect, g.handle, p, { lockAspect: e.shiftKey, fromCentre: e.altKey }, dims(only));
        apply((l) => ({ ...l, transform: r.transform, ...(r.size !== undefined ? { size: r.size } : {}) }) as Layer);
      } else {
        const c = { x: g.union.cx, y: g.union.cy }; const k = Math.max(0.05, Math.hypot(p.x - c.x, p.y - c.y) / Math.max(1e-4, Math.hypot(g.start.x - c.x, g.start.y - c.y)));
        const m = transformMany([...g.layers.values()], aspect, c, k, 0, dims); apply((l) => { const v = m.get(l.id); return v ? ({ ...l, transform: v.transform, ...(v.size !== undefined ? { size: v.size } : {}) } as Layer) : l; });
      }
    } else if (g.kind === "rotate") {
      if (g.layers.size === 1) { const only = [...g.layers.values()][0]; const t = rotateTo(only, aspect, p, e.shiftKey, dims(only)); apply((l) => ({ ...l, transform: t }) as Layer); }
      else { let d = (Math.atan2(p.y - g.union.cy, p.x - g.union.cx) - g.a0) * 180 / Math.PI; if (e.shiftKey) d = Math.round(d / 15) * 15; const m = transformMany([...g.layers.values()], aspect, { x: g.union.cx, y: g.union.cy }, 1, d, dims); apply((l) => { const v = m.get(l.id); return v ? ({ ...l, transform: v.transform } as Layer) : l; }); }
    }
  };
  const onUp = () => { const g = gest.current; gest.current = null; setGuides([]); setMarquee(null); if (g && g.kind !== "pan" && g.kind !== "marquee") studio.endGesture(); };

  const act = (f: () => void) => () => { setMenu(null); f(); };
  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey; const k = e.key.toLowerCase();
    if (k === " ") { spaceDown.current = true; e.preventDefault(); return; }
    if (mod && k === "a") { e.preventDefault(); studio.selectAll(); }
    else if (k === "escape") { studio.selectMany([]); setMenu(null); }
    else if (mod && k === "g") { e.preventDefault(); if (e.shiftKey) studio.ungroupSelection(); else studio.groupSelection(); }
    else if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) studio.redoEdit(); else studio.undoEdit(); }
    else if (mod && k === "y") { e.preventDefault(); studio.redoEdit(); }
    else if (mod && k === "c" && sel[0]) { e.preventDefault(); studio.copyLayer(sel[0]); }
    else if (mod && k === "v") { e.preventDefault(); studio.pasteLayer(); }
    else if (mod && k === "d") { e.preventDefault(); studio.duplicateSelection(); }
    else if (k === "delete" || k === "backspace") { e.preventDefault(); studio.deleteSelection(); }
    else if (["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k) && sel.length) {
      e.preventDefault(); const s = e.shiftKey ? opts.nudgeBig : opts.nudge; const dx = k === "arrowleft" ? -s : k === "arrowright" ? s : 0, dy = k === "arrowup" ? -s : k === "arrowdown" ? s : 0;
      studio.updateMany(sel, (l) => ({ ...l, transform: moveBy(l, aspect, dx * aspect, dy) }) as Layer, false);
    } else if (k === "0" && mod) { e.preventDefault(); fit(); } else if ((k === "=" || k === "+") && mod) { e.preventDefault(); zoomAt(1.25); } else if (k === "-" && mod) { e.preventDefault(); zoomAt(0.8); }
  };

  // ── drawing the overlay ──
  const pts = (b: Box) => corners(b).map((c) => toStage(c).join(",")).join(" ");
  const rulerTicks = useMemo(() => { const out: { x: number; v: number }[] = []; const step = geo.ph > 700 ? 0.05 : 0.1; for (let v = 0; v <= aspect + 1e-6; v += step) out.push({ x: geo.x0 + v * geo.ph, v }); return out; }, [geo, aspect]);
  const vTicks = useMemo(() => { const out: { y: number; v: number }[] = []; const step = geo.ph > 700 ? 0.05 : 0.1; for (let v = 0; v <= 1 + 1e-6; v += step) out.push({ y: geo.y0 + v * geo.ph, v }); return out; }, [geo]);

  const btn = (label: string, title: string, onClick: () => void, on = false, disabled = false) => <button className={on ? "on" : ""} onClick={onClick} title={title} aria-pressed={on || undefined} disabled={disabled}>{label}</button>;
  const many = sel.length > 1;
  return (
    <div className="cs-editor" data-testid="cs-editor">
      <div className="cs-tools" role="toolbar" aria-label="Canvas tools">
        {btn("−", "Zoom out (Ctrl −)", () => zoomAt(0.8))}<span className="cs-zoom" data-testid="cs-zoom">{Math.round(view.zoom * 100)}%</span>{btn("+", "Zoom in (Ctrl +)", () => zoomAt(1.25))}
        {btn("Fit", "Fit the canvas to the workspace (Ctrl 0)", fit)}{btn("Reset", "Reset zoom and pan", fit)}
        <i />
        {btn("Edges", "Snap to the canvas edges", () => setOpts({ snapEdges: !opts.snapEdges }), opts.snapEdges)}{btn("Centre", "Snap to the canvas centre lines", () => setOpts({ snapCentres: !opts.snapCentres }), opts.snapCentres)}{btn("Layers", "Snap to other layers", () => setOpts({ snapLayers: !opts.snapLayers }), opts.snapLayers)}
        {btn("Grid", "Snap to a grid and show it", () => setOpts({ grid: !opts.grid }), opts.grid)}{btn("Safe", "Show title-safe and action-safe areas", () => setOpts({ safe: !opts.safe }), opts.safe)}{btn("Rulers", "Show rulers", () => setOpts({ rulers: !opts.rulers }), opts.rulers)}
        <i />
        {btn("⇤", "Align left", () => studio.alignSelection("left", "selection"), false, !sel.length)}{btn("⇹", "Centre horizontally", () => studio.alignSelection("hcenter", "selection"), false, !sel.length)}{btn("⇥", "Align right", () => studio.alignSelection("right", "selection"), false, !sel.length)}
        {btn("⤒", "Align top", () => studio.alignSelection("top", "selection"), false, !sel.length)}{btn("⇕", "Centre vertically", () => studio.alignSelection("vcenter", "selection"), false, !sel.length)}{btn("⤓", "Align bottom", () => studio.alignSelection("bottom", "selection"), false, !sel.length)}
        {btn("↔", "Distribute horizontally (3+ layers)", () => studio.distributeSelection("h"), false, sel.length < 3)}{btn("↕", "Distribute vertically (3+ layers)", () => studio.distributeSelection("v"), false, sel.length < 3)}
        <label title="Arrow-key nudge distance (Shift = ×10)"><input type="number" min={0.001} max={0.2} step={0.001} value={opts.nudge} onChange={(e) => setOpts({ nudge: Math.max(0.001, Math.min(0.2, Number(e.target.value) || 0.005)), nudgeBig: Math.max(0.001, Math.min(0.2, (Number(e.target.value) || 0.005) * 10)) })} aria-label="Nudge distance" /></label>
        <span className="cs-sel" data-testid="cs-sel">{sel.length ? `${sel.length} selected` : "Click a layer · drag to move · drag empty space to select"}</span>
      </div>
      <div className="cs-wrap" ref={wrapRef} tabIndex={0} onKeyDown={onKey} onKeyUp={(e) => { if (e.key === " ") spaceDown.current = false; }} onContextMenu={(e) => { e.preventDefault(); const { sx, sy } = local(e); setMenu({ x: sx, y: sy }); }}>
        <canvas ref={cvRef} className="cs-cv" width={size.w} height={size.h} aria-label="Composition canvas" />
        <svg className="cs-svg" width={size.w} height={size.h} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={() => { /* inspector holds the text */ }} data-testid="cs-svg" style={{ cursor: spaceDown.current ? "grab" : "default" }}>
          <rect x={geo.x0} y={geo.y0} width={geo.pw} height={geo.ph} fill="none" stroke="#5a5a78" strokeWidth={1} />
          {opts.grid && Array.from({ length: Math.floor(aspect / opts.gridSize) + 1 }, (_, i) => <line key={`gx${i}`} x1={geo.x0 + i * opts.gridSize * geo.ph} x2={geo.x0 + i * opts.gridSize * geo.ph} y1={geo.y0} y2={geo.y0 + geo.ph} stroke="rgba(255,255,255,0.12)" />)}
          {opts.grid && Array.from({ length: Math.floor(1 / opts.gridSize) + 1 }, (_, i) => <line key={`gy${i}`} y1={geo.y0 + i * opts.gridSize * geo.ph} y2={geo.y0 + i * opts.gridSize * geo.ph} x1={geo.x0} x2={geo.x0 + geo.pw} stroke="rgba(255,255,255,0.12)" />)}
          {opts.safe && <><rect x={geo.x0 + geo.pw * 0.05} y={geo.y0 + geo.ph * 0.05} width={geo.pw * 0.9} height={geo.ph * 0.9} fill="none" stroke="#ffd04a" strokeDasharray="4 3" /><rect x={geo.x0 + geo.pw * 0.1} y={geo.y0 + geo.ph * 0.1} width={geo.pw * 0.8} height={geo.ph * 0.8} fill="none" stroke="#6bd1ff" strokeDasharray="4 3" /></>}
          {opts.rulers && <g className="cs-ruler"><rect x={0} y={0} width={size.w} height={RULER} fill="#1d1d28" /><rect x={0} y={0} width={RULER} height={size.h} fill="#1d1d28" />
            {rulerTicks.map((t, i) => <g key={`rx${i}`}><line x1={t.x} x2={t.x} y1={RULER - (i % 2 ? 4 : 8)} y2={RULER} stroke="#8a8aa8" />{i % 2 === 0 && <text x={t.x + 2} y={9} fontSize={8} fill="#8a8aa8">{(t.v / aspect).toFixed(1)}</text>}</g>)}
            {vTicks.map((t, i) => <g key={`ry${i}`}><line y1={t.y} y2={t.y} x1={RULER - (i % 2 ? 4 : 8)} x2={RULER} stroke="#8a8aa8" />{i % 2 === 0 && <text x={1} y={t.y - 2} fontSize={8} fill="#8a8aa8">{t.v.toFixed(1)}</text>}</g>)}</g>}
          {selLayers.map((l, i) => <polygon key={l.id} points={pts(boxes[i])} fill="none" stroke={l.locked ? "#ff9a4a" : "#4cc9ff"} strokeWidth={many ? 1 : 1.5} strokeDasharray={l.locked ? "4 3" : undefined} />)}
          {union && many && <polygon points={pts(union)} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="5 3" />}
          {union && !locked && <g data-testid="cs-handles">
            {(() => { const [rx, ry] = toStage(rotateHandlePoint(union, 18 / geo.ph)); const [tx, ty] = toStage(handlePoint(union, "n")); return <><line x1={tx} y1={ty} x2={rx} y2={ry} stroke="#4cc9ff" /><circle cx={rx} cy={ry} r={5} fill="#14141b" stroke="#4cc9ff" strokeWidth={1.5} data-testid="cs-rotate" style={{ cursor: "crosshair" }} /></>; })()}
            {HANDLES.map((h) => { const [x, y] = toStage(handlePoint(union, h)); return <rect key={h} x={x - 4} y={y - 4} width={8} height={8} fill="#fff" stroke="#4cc9ff" data-handle={h} style={{ cursor: `${h}-resize` }} />; })}
          </g>}
          {guides.map((gd, i) => gd.axis === "x" ? <line key={i} x1={geo.x0 + gd.pos * geo.ph} x2={geo.x0 + gd.pos * geo.ph} y1={geo.y0} y2={geo.y0 + geo.ph} stroke="#ff4fd8" strokeWidth={1} /> : <line key={i} y1={geo.y0 + gd.pos * geo.ph} y2={geo.y0 + gd.pos * geo.ph} x1={geo.x0} x2={geo.x0 + geo.pw} stroke="#ff4fd8" strokeWidth={1} />)}
          {marquee && (() => { const [x1, y1] = toStage(marquee.a), [x2, y2] = toStage(marquee.b); return <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} fill="rgba(76,201,255,0.12)" stroke="#4cc9ff" strokeDasharray="3 2" />; })()}
        </svg>
        {menu && (
          <ul className="cs-menu" role="menu" style={{ left: Math.min(menu.x, size.w - 190), top: Math.min(menu.y, size.h - 330) }} data-testid="cs-menu">
            {[
              ["Duplicate", () => studio.duplicateSelection(), !sel.length], ["Copy", () => sel[0] && studio.copyLayer(sel[0]), !sel.length], ["Paste", () => studio.pasteLayer(), false],
              ["Copy properties", () => sel[0] && studio.copyStyle(sel[0]), !sel.length], ["Paste properties", () => studio.pasteStyleToSelection(), !sel.length], ["—", null, false],
              ["Group", () => studio.groupSelection(), !sel.length], ["Ungroup", () => studio.ungroupSelection(), !sel.length], ["—", null, false],
              ["Bring to front", () => studio.reorder(sel, "front"), !sel.length], ["Bring forward", () => studio.reorder(sel, "forward"), !sel.length], ["Send backward", () => studio.reorder(sel, "backward"), !sel.length], ["Send to back", () => studio.reorder(sel, "back"), !sel.length], ["—", null, false],
              [selLayers.every((l) => l.locked) && sel.length ? "Unlock" : "Lock", () => studio.setLockMany(sel, !(selLayers.length > 0 && selLayers.every((l) => l.locked))), !sel.length], [selLayers.every((l) => !l.visible) && sel.length ? "Show" : "Hide", () => studio.setVisibleMany(sel, selLayers.every((l) => !l.visible)), !sel.length],
              ["Reset transform", () => studio.updateMany(sel, (l) => ({ ...l, transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" } }) as Layer), !sel.length], ["Delete", () => studio.deleteSelection(), !sel.length],
            ].map(([label, fn, dis], i) => label === "—" ? <li key={i} className="sep" role="separator" /> : <li key={i} role="none"><button role="menuitem" disabled={dis as boolean} onClick={act(fn as () => void)}>{label as string}</button></li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
