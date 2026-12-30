/**
 * Creative Studio WP2: canvas geometry. Pure functions (no DOM) shared by the editor overlay, align/distribute and the tests.
 *
 * Isotropic composition space: height = 1, width = aspect. A layer's content is always centred in its box, so a layer's visible bounds are an
 * oriented rectangle {cx, cy, w, h, rot} (rot in degrees about the centre; the transform's anchor decides where the box sits relative to x/y).
 */
import { ASPECTS, type AspectId, type Anchor, type Layer, type Transform } from "./types";
import { shapeVertices, hitShape } from "./shapes";

export interface Box { cx: number; cy: number; w: number; h: number; rot: number }
export interface Pt { x: number; y: number }
const AX: Record<Anchor, [number, number]> = { center: [0.5, 0.5], "top-left": [0, 0], top: [0.5, 0], "top-right": [1, 0], left: [0, 0.5], right: [1, 0.5], "bottom-left": [0, 1], bottom: [0.5, 1], "bottom-right": [1, 1] };
const rad = (d: number) => (d * Math.PI) / 180;
const rot = (x: number, y: number, deg: number): Pt => { const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)); return { x: x * c - y * s, y: x * s + y * c }; };
export const aspectOf = (a: AspectId): number => { const [w, h] = ASPECTS[a]; return w / h; };
export interface Dims { w: number; h: number }

/** Approximate text extent (comp units). The renderer measures exactly; this only has to be close enough to put handles around the glyphs. */
export function textExtent(l: Extract<Layer, { kind: "text" }>, boxW: number): { w: number; h: number } {
  const lines = (l.text || " ").split("\n").slice(0, 8); const longest = Math.max(1, ...lines.map((t) => t.length));
  const em = l.size * (l.weight === "bold" ? 0.62 : 0.55) + (l.spacing ?? 0) * l.size;
  const pad = l.bg ? (l.pad ?? 0.3) * l.size * 2 : 0;
  return { w: Math.min(boxW, Math.max(l.size, longest * em)) + pad, h: lines.length * l.size * (l.lineH ?? 1.15) + pad };
}

export function layerBox(l: Layer, aspect: number, dims?: Dims | null): Box {
  const t = l.transform; const W = aspect, H = 1;
  const bw = W * t.scale * (t.sx ?? 1), bh = H * t.scale * (t.sy ?? 1);
  const [ax, ay] = AX[t.anchor];
  const o = rot((0.5 - ax) * bw, (0.5 - ay) * bh, t.rotation);          // box centre relative to the anchor point
  const cx = t.x * W + o.x, cy = t.y * H + o.y;
  let w = bw, h = bh;
  if (l.kind === "shape") { w = l.w * bw; h = l.h * bh; if (l.shape === "line") h = Math.max(h, 0.02); }
  else if (l.kind === "text") { const e = textExtent(l, bw); w = e.w; h = e.h; }
  else if ((l.kind === "image") && dims && dims.w > 0 && dims.h > 0 && l.fit === "fit") { const k = Math.min(bw / dims.w, bh / dims.h); w = dims.w * k; h = dims.h * k; }
  return { cx, cy, w: Math.max(0.004, w), h: Math.max(0.004, h), rot: t.rotation };
}
export function corners(b: Box): Pt[] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => { const r = rot((sx * b.w) / 2, (sy * b.h) / 2, b.rot); return { x: b.cx + r.x, y: b.cy + r.y }; });
}
export function aabb(b: Box): { x0: number; y0: number; x1: number; y1: number } {
  const c = corners(b); const xs = c.map((p) => p.x), ys = c.map((p) => p.y); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
export function unionBox(bs: Box[]): Box | null {
  if (!bs.length) return null; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of bs) { const a = aabb(b); x0 = Math.min(x0, a.x0); y0 = Math.min(y0, a.y0); x1 = Math.max(x1, a.x1); y1 = Math.max(y1, a.y1); }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, rot: 0 };
}
/** Point in a box's own (unrotated) frame, -0.5..0.5 each way. */
export function toLocal(b: Box, p: Pt): Pt { const r = rot(p.x - b.cx, p.y - b.cy, -b.rot); return { x: r.x / b.w, y: r.y / b.h }; }
export function hitLayer(l: Layer, aspect: number, p: Pt, dims?: Dims | null): boolean {
  if (!l.visible) return false;
  const b = layerBox(l, aspect, dims); const q = toLocal(b, p);
  if (l.kind === "shape") return hitShape(l, q.x, q.y);
  return Math.abs(q.x) <= 0.5 && Math.abs(q.y) <= 0.5;
}
/** Top-most unlocked-or-locked visible layer under the point (locked layers are selectable but not draggable; the caller decides). Document order is bottom → top. */
export function pickLayer(layers: Layer[], aspect: number, p: Pt, dim?: (l: Layer) => Dims | null): Layer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.kind === "group") { const k = pickLayer(l.children, aspect, p, dim); if (k) return l; continue; }
    if (l.kind === "visualiser" || l.kind === "effect") continue;                   // full-frame backdrops are selected from the layer list, not by clicking the picture
    if (hitLayer(l, aspect, p, dim?.(l) ?? null)) return l;
  }
  return null;
}
/** Layers whose bounds intersect the marquee rectangle. */
export function marqueeLayers(layers: Layer[], aspect: number, r: { x0: number; y0: number; x1: number; y1: number }, dim?: (l: Layer) => Dims | null): string[] {
  const out: string[] = [];
  for (const l of layers) {
    if (!l.visible || l.kind === "visualiser" || l.kind === "effect" || l.kind === "group") continue;
    const a = aabb(layerBox(l, aspect, dim?.(l) ?? null)); if (a.x1 >= r.x0 && a.x0 <= r.x1 && a.y1 >= r.y0 && a.y0 <= r.y1) out.push(l.id);
  }
  return out;
}

export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof HANDLES)[number];
const HV: Record<Handle, [number, number]> = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
export function handlePoint(b: Box, h: Handle): Pt { const [hx, hy] = HV[h]; const r = rot((hx * b.w) / 2, (hy * b.h) / 2, b.rot); return { x: b.cx + r.x, y: b.cy + r.y }; }
export function rotateHandlePoint(b: Box, gap: number): Pt { const r = rot(0, -b.h / 2 - gap, b.rot); return { x: b.cx + r.x, y: b.cy + r.y }; }

/** Set a layer's centre (comp space) by moving its anchor point. */
function withCentre(l: Layer, aspect: number, cx: number, cy: number, t: Transform): Transform {
  const bw = aspect * t.scale * (t.sx ?? 1), bh = t.scale * (t.sy ?? 1); const [ax, ay] = AX[t.anchor];
  const o = rot((0.5 - ax) * bw, (0.5 - ay) * bh, t.rotation);
  void l; return { ...t, x: (cx - o.x) / aspect, y: cy - o.y };
}
export const moveBy = (l: Layer, aspect: number, dx: number, dy: number): Transform => ({ ...l.transform, x: l.transform.x + dx / aspect, y: l.transform.y + dy });

export interface ResizeOpts { lockAspect: boolean; fromCentre: boolean }
/**
 * Resize one layer by dragging `handle` to pointer `p`. Corners scale uniformly (aspect locked); edge handles stretch one axis (sx/sy) unless
 * `lockAspect`. Text changes its font size instead of its scale. The opposite handle stays put (or the centre with `fromCentre`).
 */
export function resizeLayer(l: Layer, aspect: number, handle: Handle, p: Pt, o: ResizeOpts, dims?: Dims | null): { transform: Transform; size?: number } {
  const b = layerBox(l, aspect, dims); const q = toLocal(b, p); const [hx, hy] = HV[handle];
  const t = l.transform;
  // New half-extents in the box's local frame (units of the old box), measured from the opposite edge (or centre).
  const k = (v: number, h: number) => (h === 0 ? 1 : o.fromCentre ? Math.max(0.02, (v * h) / 0.5) : Math.max(0.02, (v * h + 0.5)));
  let kx = k(q.x, hx), ky = k(q.y, hy);
  if (hx === 0) kx = o.lockAspect ? ky : 1; if (hy === 0) ky = o.lockAspect ? kx : 1;
  if (hx !== 0 && hy !== 0 || o.lockAspect) { const u = hx !== 0 && hy !== 0 ? Math.max(kx, ky) : Math.max(kx, ky); kx = u; ky = u; }
  const nb: Box = { ...b, w: b.w * kx, h: b.h * ky };
  // Keep the opposite handle (or the centre) fixed.
  const fixedLocal = o.fromCentre ? { x: 0, y: 0 } : { x: (-hx * b.w) / 2, y: (-hy * b.h) / 2 };
  const fr = rot(fixedLocal.x, fixedLocal.y, b.rot); const fixed = { x: b.cx + fr.x, y: b.cy + fr.y };
  const nf = rot(o.fromCentre ? 0 : (-hx * nb.w) / 2, o.fromCentre ? 0 : (-hy * nb.h) / 2, b.rot);
  const ncx = fixed.x - nf.x, ncy = fixed.y - nf.y;
  if (l.kind === "text") return { transform: withCentre(l, aspect, ncx, ncy, t), size: Math.max(0.02, Math.min(0.5, l.size * Math.max(kx, ky))) };
  const nt: Transform = { ...t };
  if (hx !== 0 && hy !== 0 || o.lockAspect) nt.scale = Math.max(0.02, Math.min(6, t.scale * kx));
  else if (hx !== 0) nt.sx = Math.max(0.1, Math.min(4, (t.sx ?? 1) * kx));
  else nt.sy = Math.max(0.1, Math.min(4, (t.sy ?? 1) * ky));
  if (nt.sx === 1) delete nt.sx; if (nt.sy === 1) delete nt.sy;
  return { transform: withCentre(l, aspect, ncx, ncy, nt) };
}
export function rotateTo(l: Layer, aspect: number, p: Pt, snap15: boolean, dims?: Dims | null): Transform {
  const b = layerBox(l, aspect, dims); let a = (Math.atan2(p.y - b.cy, p.x - b.cx) * 180) / Math.PI + 90;
  if (snap15) a = Math.round(a / 15) * 15; a = ((a + 540) % 360) - 180;
  // Rotate about the centre: the anchor point orbits the centre.
  const nt = { ...l.transform, rotation: Math.max(-360, Math.min(360, a)) }; return withCentre(l, aspect, b.cx, b.cy, nt);
}

/** Group transforms: scale and rotate several layers about the union centre. */
export function transformMany(layers: Layer[], aspect: number, centre: Pt, k: number, dRot: number, dims?: (l: Layer) => Dims | null): Map<string, { transform: Transform; size?: number }> {
  const out = new Map<string, { transform: Transform; size?: number }>();
  for (const l of layers) {
    const b = layerBox(l, aspect, dims?.(l) ?? null); const v = rot((b.cx - centre.x) * k, (b.cy - centre.y) * k, dRot);
    const nt: Transform = { ...l.transform, rotation: Math.max(-360, Math.min(360, l.transform.rotation + dRot)) };
    let size: number | undefined;
    if (l.kind === "text") size = Math.max(0.02, Math.min(0.5, l.size * k)); else nt.scale = Math.max(0.02, Math.min(6, l.transform.scale * k));
    out.set(l.id, { transform: withCentre(l, aspect, centre.x + v.x, centre.y + v.y, nt), size });
  }
  return out;
}

// ── snapping / alignment ────────────────────────────────────────────────────────────────────────────────────────────

export interface SnapOpts { threshold: number; edges: boolean; centres: boolean; layers: boolean; grid: number | null }
export interface Guide { axis: "x" | "y"; pos: number }
/** Snap a moving box's edges/centre to the canvas, other layers and an optional grid. Returns the correction and the guides to draw. */
export function snapBox(b: Box, aspect: number, others: Box[], o: SnapOpts): { dx: number; dy: number; guides: Guide[] } {
  const a = aabb(b); const xs = [a.x0, (a.x0 + a.x1) / 2, a.x1], ys = [a.y0, (a.y0 + a.y1) / 2, a.y1];
  const tx: number[] = [], ty: number[] = [];
  if (o.edges) { tx.push(0, aspect); ty.push(0, 1); }
  if (o.centres) { tx.push(aspect / 2); ty.push(0.5); }
  if (o.layers) for (const q of others) { const c = aabb(q); tx.push(c.x0, (c.x0 + c.x1) / 2, c.x1); ty.push(c.y0, (c.y0 + c.y1) / 2, c.y1); }
  if (o.grid) { for (const x of xs) tx.push(Math.round(x / o.grid) * o.grid); for (const y of ys) ty.push(Math.round(y / o.grid) * o.grid); }
  let dx = 0, dy = 0, bx = o.threshold, by = o.threshold; const guides: Guide[] = [];
  for (const x of xs) for (const t of tx) { const d = t - x; if (Math.abs(d) < bx) { bx = Math.abs(d); dx = d; } }
  for (const y of ys) for (const t of ty) { const d = t - y; if (Math.abs(d) < by) { by = Math.abs(d); dy = d; } }
  if (bx < o.threshold) guides.push({ axis: "x", pos: xs.find((x) => tx.some((t) => Math.abs(t - (x + dx)) < 1e-6)) !== undefined ? (xs.find((x) => tx.some((t) => Math.abs(t - (x + dx)) < 1e-6)) as number) + dx : 0 });
  if (by < o.threshold) guides.push({ axis: "y", pos: ys.find((y) => ty.some((t) => Math.abs(t - (y + dy)) < 1e-6)) !== undefined ? (ys.find((y) => ty.some((t) => Math.abs(t - (y + dy)) < 1e-6)) as number) + dy : 0 });
  return { dx, dy, guides };
}

export const ALIGN_MODES = ["left", "hcenter", "right", "top", "vcenter", "bottom"] as const;
export type AlignMode = (typeof ALIGN_MODES)[number];
/** Per-layer translation (comp space) that aligns the boxes to the selection bounds or to the canvas. */
export function alignDeltas(boxes: Map<string, Box>, aspect: number, mode: AlignMode, to: "selection" | "canvas"): Map<string, Pt> {
  const u = unionBox([...boxes.values()]); const ref = to === "canvas" ? { x0: 0, y0: 0, x1: aspect, y1: 1 } : u ? aabb(u) : null; const out = new Map<string, Pt>(); if (!ref) return out;
  for (const [id, b] of boxes) {
    const a = aabb(b); let dx = 0, dy = 0;
    if (mode === "left") dx = ref.x0 - a.x0; else if (mode === "right") dx = ref.x1 - a.x1; else if (mode === "hcenter") dx = (ref.x0 + ref.x1) / 2 - (a.x0 + a.x1) / 2;
    else if (mode === "top") dy = ref.y0 - a.y0; else if (mode === "bottom") dy = ref.y1 - a.y1; else dy = (ref.y0 + ref.y1) / 2 - (a.y0 + a.y1) / 2;
    out.set(id, { x: dx, y: dy });
  }
  return out;
}
/** Even spacing between three or more boxes along an axis (outer two stay put). */
export function distributeDeltas(boxes: Map<string, Box>, axis: "h" | "v"): Map<string, Pt> {
  const items = [...boxes].map(([id, b]) => ({ id, a: aabb(b) })).sort((p, q) => (axis === "h" ? p.a.x0 - q.a.x0 : p.a.y0 - q.a.y0)); const out = new Map<string, Pt>();
  if (items.length < 3) return out;
  const size = (i: { a: ReturnType<typeof aabb> }) => (axis === "h" ? i.a.x1 - i.a.x0 : i.a.y1 - i.a.y0);
  const start = axis === "h" ? items[0].a.x0 : items[0].a.y0, end = axis === "h" ? items[items.length - 1].a.x1 : items[items.length - 1].a.y1;
  const gap = (end - start - items.reduce((s, i) => s + size(i), 0)) / (items.length - 1); let cur = start;
  for (const i of items) { const d = cur - (axis === "h" ? i.a.x0 : i.a.y0); out.set(i.id, axis === "h" ? { x: d, y: 0 } : { x: 0, y: d }); cur += size(i) + gap; }
  return out;
}
/** Convert a vertex list into comp space (tests, SVG outlines for shapes). */
export function shapeOutline(l: Extract<Layer, { kind: "shape" }>, b: Box): Pt[] | null { const v = shapeVertices(l); return v ? v.map(([x, y]) => { const r = rot(x * b.w, y * b.h, b.rot); return { x: b.cx + r.x, y: b.cy + r.y }; }) : null; }
