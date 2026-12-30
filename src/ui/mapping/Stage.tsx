/**
 * The Output editing view: the composited frame with surfaces, warp points and the photo guide drawn over it, with zoom and pan.
 * The overlay covers the whole stage so handles past the edge of the frame stay usable.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { bounds, defaultSource, fitTo, hitTest, makeSurface, meshPoint, outline, rectPoints, rotate, translate, type Pt, type Surface } from "../../mapping/model";
import { mappingStore, type MappingState } from "../../mapping/store";
import { projector as projectorOutput } from "../../mapping/projector";
import { thumbUrl, mediaUrl } from "../../vdj/layers/mediaRuntime";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";
import { ASSET_DRAG } from "./MediaPanel";

export const PALETTE = ["#2d8cff", "#ff2fa8", "#3ddc97", "#ffb020", "#a06bff", "#00d0ff"];
const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]] as const;
export interface View { zoom: number; x: number; y: number }
export interface Selection { points: number[]; draft: Pt[] }
type Drag =
  | { kind: "move"; start: Pt; orig: Map<string, Pt[]> }
  | { kind: "resize"; handle: number; orig: Map<string, Pt[]> }
  | { kind: "rotate"; orig: Map<string, Pt[]>; angle: number }
  | { kind: "points"; id: string; start: Pt; orig: Pt[]; indices: number[]; lead: number }
  | { kind: "marquee"; start: Pt; add: boolean; forPoints: boolean }
  | { kind: "pan"; x: number; y: number; view: View }
  | { kind: "photo"; start: Pt; x: number; y: number }
  | { kind: "photo-size" };

/** Apply one transform to several surfaces' points as a single shape. */
function together(orig: Map<string, Pt[]>, f: (all: Pt[]) => Pt[]): Map<string, Pt[]> {
  const all = f([...orig.values()].flat()); let i = 0;
  return new Map([...orig].map(([id, p]) => [id, all.slice(i, (i += p.length))]));
}

interface Props {
  st: MappingState; view: View; setView: (v: View) => void; sel: Selection; setSel: (s: Selection) => void; panKey: RefObject<boolean>;
  glRef: RefObject<HTMLCanvasElement | null>; projectorRef: RefObject<HTMLCanvasElement | null>; projector: boolean; error: string | null;
  asset: (id: string) => MediaAsset | null; onFiles: (e: DragEvent, at: string | null, point: Pt) => void; onAsset: (id: string, at: string | null, point: Pt) => void; children?: ReactNode;
}

export function Stage({ st, view, setView, sel, setSel, panKey, glRef, projectorRef, projector, error, asset, onFiles, onAsset, children }: Props) {
  const store = mappingStore();
  const { project, selection, tool, snap } = st;
  const aspect = project.output.width / project.output.height;
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 700, h: 400 });
  const [hover, setHover] = useState<Pt | null>(null);
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [dropping, setDropping] = useState(false);
  const drag = useRef<Drag | null>(null);
  const fitW = Math.max(160, Math.min(box.w - 24, (box.h - 24) * aspect));
  const w = fitW * view.zoom, h = w / aspect, ox = (box.w - w) / 2 + view.x, oy = (box.h - h) / 2 + view.y;
  const selected = project.surfaces.filter((s) => selection.includes(s.id));
  const single = selected.length === 1 ? selected[0]! : null;
  const editable = selected.filter((s) => !s.locked);
  const ref = project.reference;
  const refAsset = ref ? asset(ref.assetId) : null;
  const refAspect = refAsset?.width && refAsset.height ? refAsset.width / refAsset.height : 4 / 3;

  useEffect(() => {
    const el = boxRef.current!; const fit = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);
  // Wheel zooms about the pointer. Attached by hand so it can stop the page scrolling.
  const latest = useRef({ view, box }); latest.current = { view, box };
  useEffect(() => {
    const el = boxRef.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { view: v, box: b } = latest.current; const r = el.getBoundingClientRect();
      const zoom = Math.min(8, Math.max(0.25, v.zoom * Math.exp(-e.deltaY * 0.0012))); const k = zoom / v.zoom;
      const cx = e.clientX - r.left - b.w / 2, cy = e.clientY - r.top - b.h / 2;
      setView({ zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k });
    };
    el.addEventListener("wheel", wheel, { passive: false }); return () => el.removeEventListener("wheel", wheel);
  }, [setView]);

  const toNorm = useCallback((e: { clientX: number; clientY: number }): Pt => { const r = boxRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / w, y: (e.clientY - r.top - oy) / h }; }, [ox, oy, w, h]);
  const S = (p: Pt) => ({ x: ox + p.x * w, y: oy + p.y * h });
  const path = (pts: Pt[]) => pts.map((p) => { const q = S(p); return `${q.x},${q.y}`; }).join(" ");

  /** Snap to the frame, its centre and other surfaces' corners within 8 screen pixels. Alt switches it off. */
  const targets = (skip: string[]) => [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.5, y: 0.5 }, ...project.surfaces.filter((s) => s.visible && !skip.includes(s.id)).flatMap((s) => outline(s).length > 16 ? [bounds(s.points)].flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]) : s.points)];
  /** The correction that lands the nearest of `from` on a target, per axis, with the guide lines to show. */
  const snapDelta = (from: Pt[], skip: string[], off: boolean) => {
    let dx = 0, dy = 0, bx = 8 / w, by = 8 / h; const g: { x?: number; y?: number } = {};
    if (snap && !off) for (const t of targets(skip)) for (const p of from) {
      if (Math.abs(t.x - p.x) < bx) { bx = Math.abs(t.x - p.x); dx = t.x - p.x; g.x = t.x; }
      if (Math.abs(t.y - p.y) < by) { by = Math.abs(t.y - p.y); dy = t.y - p.y; g.y = t.y; }
    }
    setGuides(g); return { dx, dy };
  };
  const snapPoint = (p: Pt, skip: string[], off: boolean): Pt => { const d = snapDelta([p], skip, off); return { x: p.x + d.dx, y: p.y + d.dy }; };
  const focus = () => (boxRef.current!.closest(".pm") as HTMLElement | null)?.focus({ preventScroll: true });
  const capture = (e: ReactPointerEvent, d: Drag, history = true) => { drag.current = d; if (history) store.begin(); boxRef.current!.setPointerCapture(e.pointerId); };
  const originals = () => new Map(editable.map((s) => [s.id, s.points]));

  // The cursor and the shape being drawn also go to the projector, so real objects can be traced.
  useEffect(() => {
    if (!hover || projector || (tool !== "draw" && tool !== "points")) { projectorOutput.setGuide(null); return; }
    projectorOutput.setGuide(tool === "draw" ? { points: sel.draft, closed: false, cursor: hover } : { points: single?.points ?? [], closed: !!single, cursor: hover });
  }, [hover, sel.draft, tool, single, projector]);
  useEffect(() => () => projectorOutput.setGuide(null), []);
  const closing = tool === "draw" && !!hover && sel.draft.length >= 3 && Math.hypot((hover.x - sel.draft[0]!.x) * w, (hover.y - sel.draft[0]!.y) * h) < 10;

  const finishDraft = (points: Pt[] = sel.draft) => {
    if (points.length >= 3) {
      const n = project.surfaces.length;
      store.add(makeSurface(points.length === 3 ? "triangle" : "polygon", points, `${points.length === 3 ? "Triangle" : "Polygon"} ${n + 1}`, defaultSource("solid", PALETTE[n % PALETTE.length])));
      store.setTool("transform");
    }
    setSel({ points: [], draft: [] }); setHover(null);
  };

  const onDown = (e: ReactPointerEvent) => {
    focus();
    if (e.button === 1 || (e.button === 0 && panKey.current)) { e.preventDefault(); capture(e, { kind: "pan", x: e.clientX, y: e.clientY, view }, false); return; }
    if (e.button !== 0 || projector) return;
    const p = toNorm(e);
    if (tool === "draw") {
      const first = sel.draft[0], prev = sel.draft[sel.draft.length - 1];
      if (first && sel.draft.length >= 3 && Math.hypot((p.x - first.x) * w, (p.y - first.y) * h) < 10) return finishDraft();
      if (prev && Math.hypot((p.x - prev.x) * w, (p.y - prev.y) * h) < 4) return;
      setSel({ points: [], draft: [...sel.draft, snapPoint(p, [], e.altKey)] }); return;
    }
    if (tool === "photo") { if (ref) capture(e, { kind: "photo", start: p, x: ref.x, y: ref.y }); return; }
    const hit = hitTest(p, project.surfaces);
    const more = e.shiftKey || e.ctrlKey;
    if (!hit) {
      setSel({ points: [], draft: [] });
      capture(e, { kind: "marquee", start: p, add: more, forPoints: tool === "points" && !!single }, false); return;
    }
    const ids = e.altKey ? [hit.id] : store.groupOf(hit.id);
    if (more) { store.select(selection.includes(hit.id) ? selection.filter((i) => !ids.includes(i)) : [...selection, ...ids]); return; }
    const next = selection.includes(hit.id) && !e.altKey ? selection : ids;
    store.select(next); setSel({ points: [], draft: [] });
    if (tool !== "transform") return;
    const orig = new Map(project.surfaces.filter((s) => next.includes(s.id) && !s.locked).map((s) => [s.id, s.points]));
    if (orig.size) capture(e, { kind: "move", start: p, orig });
  };

  const apply = (next: Map<string, Pt[]>) => store.update([...next.keys()], (s) => ({ ...s, points: next.get(s.id)! }));
  const onMove = (e: ReactPointerEvent) => {
    const p = toNorm(e); const d = drag.current;
    if (tool === "draw" && !d) setHover(snapPoint(p, [], e.altKey));
    else if (tool === "points") setHover(p);
    if (!d) return;
    if (d.kind === "pan") setView({ ...d.view, x: d.view.x + e.clientX - d.x, y: d.view.y + e.clientY - d.y });
    else if (d.kind === "marquee") setMarquee({ a: d.start, b: p });
    else if (d.kind === "move") {
      let dx = p.x - d.start.x, dy = p.y - d.start.y;
      const bb = bounds(translate([...d.orig.values()].flat(), dx, dy));
      const fix = snapDelta([{ x: bb.x, y: bb.y }, { x: bb.x + bb.w, y: bb.y + bb.h }, { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 }], [...d.orig.keys()], e.altKey);
      dx += fix.dx; dy += fix.dy;
      apply(new Map([...d.orig].map(([id, pts]) => [id, translate(pts, dx, dy)])));
    } else if (d.kind === "resize") {
      const bb = bounds([...d.orig.values()].flat()); const [hx, hy] = HANDLES[d.handle]!; const q = snapPoint(p, [...d.orig.keys()], e.altKey);
      let { x, y, w: bw, h: bh } = bb;
      if (hx === 0) { bw = bb.x + bb.w - q.x; x = q.x; } else if (hx === 1) bw = q.x - bb.x;
      if (hy === 0) { bh = bb.y + bb.h - q.y; y = q.y; } else if (hy === 1) bh = q.y - bb.y;
      if (e.shiftKey && hx !== 0.5 && hy !== 0.5 && bb.w && bb.h) { const k = Math.max(bw / bb.w, bh / bb.h); bw = bb.w * k; bh = bb.h * k; if (hx === 0) x = bb.x + bb.w - bw; if (hy === 0) y = bb.y + bb.h - bh; }
      apply(together(d.orig, (all) => fitTo(all, { x, y, w: Math.max(0.01, bw), h: Math.max(0.01, bh) })));
    } else if (d.kind === "rotate") {
      const bb = bounds([...d.orig.values()].flat()); const c = S({ x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 }); const q = S(p);
      let a = Math.atan2(q.y - c.y, q.x - c.x) - d.angle;
      if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      apply(together(d.orig, (all) => rotate(all, a, project.output)));
    } else if (d.kind === "points") {
      const lead = d.orig[d.lead]!; const raw = { x: lead.x + p.x - d.start.x, y: lead.y + p.y - d.start.y };
      const q = snapPoint(raw, [d.id], e.altKey); const dx = q.x - lead.x, dy = q.y - lead.y;
      // Pulling one corner of a rectangle turns it into a free quad.
      store.update([d.id], (s) => ({ ...s, kind: s.kind === "rect" ? "quad" : s.kind, points: d.orig.map((v, i) => (d.indices.includes(i) ? { x: v.x + dx, y: v.y + dy } : v)) }));
    } else if (d.kind === "photo" && ref) store.setReference({ ...ref, x: d.x + p.x - d.start.x, y: d.y + p.y - d.start.y });
    else if (d.kind === "photo-size" && ref) store.setReference({ ...ref, scale: Math.min(6, Math.max(0.05, p.x - ref.x)) });
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current; drag.current = null; setGuides({});
    if (!d) return;
    if (d.kind === "marquee") {
      setMarquee(null);
      const p = toNorm(e); const x0 = Math.min(p.x, d.start.x), x1 = Math.max(p.x, d.start.x), y0 = Math.min(p.y, d.start.y), y1 = Math.max(p.y, d.start.y);
      const inside = (q: Pt) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
      if ((x1 - x0) * w < 4 && (y1 - y0) * h < 4) { if (!d.add) store.select([]); return; }
      if (d.forPoints && single) { const found = single.points.map((q, i) => (inside(q) ? i : -1)).filter((i) => i >= 0); if (found.length) { setSel({ points: found, draft: [] }); return; } }
      const found = project.surfaces.filter((s) => s.visible && s.points.some(inside)).flatMap((s) => store.groupOf(s.id));
      store.select([...new Set(d.add ? [...selection, ...found] : found)]); return;
    }
    store.end();
  };

  const startPoints = (e: ReactPointerEvent, s: Surface, i: number) => {
    e.stopPropagation(); focus();
    if (e.shiftKey || e.ctrlKey) { setSel({ draft: [], points: sel.points.includes(i) ? sel.points.filter((x) => x !== i) : [...sel.points, i] }); return; }
    const indices = sel.points.includes(i) ? sel.points : [i];
    setSel({ draft: [], points: indices }); capture(e, { kind: "points", id: s.id, start: toNorm(e), orig: s.points, indices, lead: i });
  };
  const insertPoint = (e: ReactPointerEvent, s: Surface, i: number) => {
    e.stopPropagation(); focus(); store.begin();
    const a = s.points[i]!, b = s.points[(i + 1) % s.points.length]!; const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const points = [...s.points.slice(0, i + 1), m, ...s.points.slice(i + 1)];
    const pin = s.pins && { x: (s.pins[i]!.x + s.pins[(i + 1) % s.pins.length]!.x) / 2, y: (s.pins[i]!.y + s.pins[(i + 1) % s.pins.length]!.y) / 2 };
    store.update([s.id], (v) => ({ ...v, kind: "polygon", points, pins: pin ? [...s.pins!.slice(0, i + 1), pin, ...s.pins!.slice(i + 1)] : null }));
    setSel({ draft: [], points: [i + 1] }); capture(e, { kind: "points", id: s.id, start: toNorm(e), orig: points, indices: [i + 1], lead: i + 1 });
  };
  const removePoint = (e: ReactPointerEvent | React.MouseEvent, s: Surface, i: number) => {
    e.stopPropagation();
    if (s.kind !== "polygon" || s.points.length <= 3) return;
    store.update([s.id], (v) => ({ ...v, points: v.points.filter((_, j) => j !== i), pins: v.pins && v.pins.filter((_, j) => j !== i) })); setSel({ points: [], draft: [] });
  };

  const union = editable.length ? bounds(editable.flatMap((s) => s.points)) : null;
  const dropAt = (e: DragEvent) => { const p = toNorm(e); return { p, at: hitTest(p, project.surfaces)?.id ?? null }; };
  const marqueeBox = marquee && { a: S(marquee.a), b: S(marquee.b) };

  return (
    <div ref={boxRef} className={`pm-stage ${tool}${dropping ? " dropping" : ""}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onPointerLeave={() => { setHover(null); if (!drag.current) setGuides({}); }}
      onDoubleClick={(e) => { if (tool === "draw") finishDraft(); else if (tool === "transform" && hitTest(toNorm(e), project.surfaces)) store.setTool("points"); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(ASSET_DRAG) || e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }} onDragLeave={() => setDropping(false)}
      onDrop={(e) => { setDropping(false); e.preventDefault(); const { p, at } = dropAt(e); const id = e.dataTransfer.getData(ASSET_DRAG); if (id) onAsset(id, at, p); else if (e.dataTransfer.files.length) onFiles(e, at, p); }}>
      {error && <p className="pm-error">{error}</p>}
      <div className="pm-frame" style={{ left: ox, top: oy, width: w, height: h }}>
        {ref?.visible && refAsset && !projector && <div className="pm-photo-clip"><img className="pm-photo" alt="Photo guide" draggable={false} src={refAsset.missing ? thumbUrl(ref.assetId) : mediaUrl(ref.assetId)} style={{ left: ref.x * w, top: ref.y * h, width: ref.scale * w, opacity: ref.opacity }} /></div>}
        <canvas ref={glRef} className="pm-gl" style={{ opacity: ref?.visible && refAsset ? ref.surfaceOpacity : 1 }} />
        {projector && <canvas ref={projectorRef} className="pm-projector" aria-label="Projector view" />}
      </div>
      {!projector && <svg className="pm-overlay" width={box.w} height={box.h} aria-label="Mapping canvas" role="application">
        {st.overlays && project.surfaces.filter((s) => s.visible).map((s) => <polygon key={s.id} points={path(outline(s))} className={selection.includes(s.id) ? "pm-outline sel" : "pm-outline"} />)}
        {guides.x !== undefined && <line className="pm-guide" x1={S({ x: guides.x, y: 0 }).x} x2={S({ x: guides.x, y: 0 }).x} y1={0} y2={box.h} />}
        {guides.y !== undefined && <line className="pm-guide" y1={S({ x: 0, y: guides.y }).y} y2={S({ x: 0, y: guides.y }).y} x1={0} x2={box.w} />}
        {tool === "transform" && union && <TransformHandles x={S(union).x} y={S(union).y} w={union.w * w} h={union.h * h}
          onResize={(e, handle) => { e.stopPropagation(); capture(e, { kind: "resize", handle, orig: originals() }); }}
          onRotate={(e) => { e.stopPropagation(); const c = S({ x: union.x + union.w / 2, y: union.y + union.h / 2 }); const q = S(toNorm(e)); capture(e, { kind: "rotate", orig: originals(), angle: Math.atan2(q.y - c.y, q.x - c.x) }); }} />}
        {tool === "points" && single && !single.locked && <g>
          {single.mesh && <MeshLines surface={single} path={path} />}
          {!single.mesh && single.points.length !== 4 && single.points.map((a, i) => { const b = single.points[(i + 1) % single.points.length]!; const m = S({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }); return <circle key={`m${i}`} className="pm-mid" cx={m.x} cy={m.y} r={5} onPointerDown={(e) => insertPoint(e, single, i)}><title>Drag to add a point</title></circle>; })}
          {single.points.map((p, i) => { const q = S(p); return (
            <g key={i}>
              <circle className={sel.points.includes(i) ? "pm-vertex sel" : "pm-vertex"} cx={q.x} cy={q.y} r={single.mesh ? 6 : 8} onPointerDown={(e) => startPoints(e, single, i)} onDoubleClick={(e) => removePoint(e, single, i)} />
              {!single.mesh && <text x={q.x + 11} y={q.y - 9}>{i + 1}</text>}
            </g>); })}
        </g>}
        {tool === "draw" && hover && <g className="pm-cursor">
          <line x1={0} x2={box.w} y1={S(hover).y} y2={S(hover).y} />
          <line y1={0} y2={box.h} x1={S(hover).x} x2={S(hover).x} />
          <circle cx={S(closing ? sel.draft[0]! : hover).x} cy={S(closing ? sel.draft[0]! : hover).y} r={closing ? 13 : 6} />
          <text x={S(hover).x + 12} y={S(hover).y - 10}>{closing ? "Click to finish" : `${Math.round(hover.x * project.output.width)}, ${Math.round(hover.y * project.output.height)}`}</text>
        </g>}
        {tool === "draw" && sel.draft.length > 0 && <g>
          <polyline className="pm-draft" points={path(hover ? [...sel.draft, hover] : sel.draft)} />
          {sel.draft.map((p, i) => <circle key={i} className="pm-vertex" cx={S(p).x} cy={S(p).y} r={i ? 4 : 8} />)}
        </g>}
        {tool === "photo" && ref && <g>
          <rect className="pm-box" x={S(ref).x} y={S(ref).y} width={ref.scale * w} height={(ref.scale * w) / refAspect} />
          <rect className="pm-handle" x={S(ref).x + ref.scale * w - 7} y={S(ref).y + (ref.scale * w) / refAspect - 7} width={14} height={14} onPointerDown={(e) => { e.stopPropagation(); capture(e, { kind: "photo-size" }); }}><title>Resize the photo</title></rect>
        </g>}
        {marqueeBox && <rect className="pm-marquee" x={Math.min(marqueeBox.a.x, marqueeBox.b.x)} y={Math.min(marqueeBox.a.y, marqueeBox.b.y)} width={Math.abs(marqueeBox.b.x - marqueeBox.a.x)} height={Math.abs(marqueeBox.b.y - marqueeBox.a.y)} />}
      </svg>}
      {children}
    </div>
  );
}

function MeshLines({ surface, path }: { surface: Surface; path: (p: Pt[]) => string }) {
  const { cols, rows } = surface.mesh!; const n = 24;
  const line = (f: (t: number) => Pt) => path(Array.from({ length: n + 1 }, (_, i) => f(i / n)));
  return (
    <g className="pm-mesh">
      {Array.from({ length: cols + 1 }, (_, i) => <polyline key={`c${i}`} points={line((t) => meshPoint(surface.points, surface.mesh!, i / cols, t))} />)}
      {Array.from({ length: rows + 1 }, (_, j) => <polyline key={`r${j}`} points={line((t) => meshPoint(surface.points, surface.mesh!, t, j / rows))} />)}
    </g>
  );
}

function TransformHandles({ x, y, w, h, onResize, onRotate }: { x: number; y: number; w: number; h: number; onResize: (e: ReactPointerEvent, handle: number) => void; onRotate: (e: ReactPointerEvent) => void }) {
  const knob = y - 26 < 8 ? y + 22 : y - 26;
  return (
    <g>
      <rect className="pm-box" x={x} y={y} width={w} height={h} />
      <line className="pm-box" x1={x + w / 2} y1={y} x2={x + w / 2} y2={knob} />
      <circle className="pm-rotate" cx={x + w / 2} cy={knob} r={7} onPointerDown={onRotate}><title>Rotate</title></circle>
      {HANDLES.map(([hx, hy], i) => <rect key={i} className="pm-handle" data-h={i} x={x + hx * w - 5} y={y + hy * h - 5} width={10} height={10} onPointerDown={(e) => onResize(e, i)} />)}
    </g>
  );
}

/** A new surface for a picture dropped on empty canvas, shaped to the picture. */
export function surfaceFor(asset: MediaAsset, at: Pt, output: { width: number; height: number }, n: number): Surface {
  const aspect = asset.width && asset.height ? asset.width / asset.height : 16 / 9;
  const wPx = Math.min(output.width * 0.4, output.height * 0.6 * aspect), hPx = wPx / aspect;
  const s = makeSurface("rect", rectPoints(at.x - wPx / output.width / 2, at.y - hPx / output.height / 2, wPx / output.width, hPx / output.height), `${asset.name}`.slice(0, 60) || `Media ${n}`, defaultSource("media"));
  s.source.assetId = asset.id; return s;
}
