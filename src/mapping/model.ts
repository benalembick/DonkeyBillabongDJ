/**
 * Projection Mapping (PM1-P prototype): the project document and its geometry. Pure data and maths, no DOM.
 * Points are normalised to the output frame (0..1 across, 0..1 down) and may sit slightly outside it.
 */
export interface Pt { x: number; y: number }
export type SurfaceKind = "rect" | "triangle" | "quad" | "polygon";
export type SourceType = "solid" | "gradient" | "grid" | "checker" | "bars" | "sweep" | "rings" | "plasma" | "beat" | "number" | "effect" | "vdj" | "media" | "cutout";
export type FitMode = "stretch" | "fill" | "fit";
export type BlendMode = "normal" | "add" | "screen" | "multiply" | "lighten";
export const BLEND_MODES: readonly BlendMode[] = ["normal", "add", "screen", "multiply", "lighten"];
export type MaskShape = "none" | "ellipse" | "diamond" | "rounded" | "star" | "custom";
export const MAX_MASK_POINTS = 24, MAX_SCENES = 32, MAX_THUMB_CHARS = 60_000;
/** Per-surface colour correction. Neutral values change nothing. `hue` is in turns (-0.5..0.5). */
export interface Colour { brightness: number; contrast: number; saturation: number; hue: number; gamma: number }
export const neutralColour = (): Colour => ({ brightness: 1, contrast: 1, saturation: 1, hue: 0, gamma: 1 });
export type ReactBand = "off" | "bass" | "mid" | "treble" | "level" | "beat" | "bar" | "phrase";
export type ReactTarget = "brightness" | "visibility" | "zoom" | "hue";
export const REACT_BANDS: readonly ReactBand[] = ["off", "bass", "mid", "treble", "level", "beat", "bar", "phrase"];
export const REACT_TARGETS: readonly ReactTarget[] = ["brightness", "visibility", "zoom", "hue"];
/** How one surface answers the music. */
export interface React { band: ReactBand; target: ReactTarget; amount: number }
export const noReact = (): React => ({ band: "off", target: "brightness", amount: 0.5 });
/** Everything a scene may change about a surface. Shape, position, warp, name and lock stay with the surface. */
export interface SceneLook { source: SurfaceSource; opacity: number; blend: BlendMode; visible: boolean; mask: Mask; colour: Colour; react: React }
export interface Scene { id: string; name: string; looks: Record<string, SceneLook>; thumb: string | null }
export interface Mask { shape: MaskShape; feather: number; invert: boolean; points: Pt[] }
export type TransitionKind = "cut" | "fade" | "dip" | "wipe";
export type Quantise = "off" | "beat" | "bar" | "phrase";
export type AutoContent = "effects" | "scenes";
export interface ShowSettings {
  transition: TransitionKind; seconds: number; quantise: Quantise;
  sensitivity: number; smoothing: number; intensity: number;
  auto: { theme: string; content: AutoContent; bars: number; intensity: number; holdBars: number };
}
export const defaultShow = (): ShowSettings => ({ transition: "fade", seconds: 1.5, quantise: "bar", sensitivity: 1, smoothing: 0.4, intensity: 1, auto: { theme: "club", content: "effects", bars: 8, intensity: 0.7, holdBars: 16 } });
export interface SurfaceSource {
  type: SourceType; color: string; color2: string;
  /** Generator animation rate, or media playback rate. */
  speed: number;
  /** The region of the picture this surface shows: TL, TR, BR, BL in picture space (0..1). Edited in Input mode. */
  input: Pt[];
  fit: FitMode; scale: number; flipX: boolean; flipY: boolean;
  /** Media only. `start`/`end` are seconds (end 0 = to the end of the clip); `restart` is bumped to jump back to the start. */
  assetId: string | null; loop: boolean; paused: boolean; start: number; end: number; restart: number;
  /** Effects only: the library entry, its two adjustable values (0..1) and a palette id ("custom" uses color/color2). */
  effect: string; p1: number; p2: number; palette: string;
  /** VDJ only: a saved preset or factory look to run in this shape. Absent: whatever the VDJ Program is showing. */
  visual?: string;
}
export interface Surface {
  id: string; name: string; kind: SurfaceKind; points: Pt[]; visible: boolean; locked: boolean; source: SurfaceSource; opacity: number; blend: BlendMode;
  mask: Mask;
  colour: Colour;
  react: React;
  /** A warp grid: `points` then holds (cols+1)×(rows+1) control points, row by row. */
  mesh: { cols: number; rows: number; smooth: boolean } | null;
  /** Picture coordinates pinned to each point, so dragging a corner stretches the picture. Null: the shape is a window onto it. */
  pins: Pt[] | null;
  group: string | null;
}
/** A photograph to trace over. Shown in the editor only; never part of the output. */
export interface Reference { assetId: string; x: number; y: number; scale: number; opacity: number; visible: boolean; surfaceOpacity: number }
/** surfaces[0] is drawn first (bottom). */
export interface MappingProject { v: 1; id: string; name: string; output: { width: number; height: number }; brightness: number; surfaces: Surface[]; reference: Reference | null; scenes: Scene[]; show: ShowSettings }

export const SOURCE_LABELS: Record<SourceType, string> = {
  solid: "Solid colour", gradient: "Gradient flow", grid: "Calibration grid", checker: "Checkerboard", bars: "Colour bars", sweep: "Moving sweep",
  rings: "Pulse rings", plasma: "Plasma", beat: "Beat pulse", number: "Name card", effect: "Effect (library)", vdj: "VDJ visual", media: "Media (image / video / GIF)", cutout: "Cut-out (black)",
};
export const SOURCE_TYPES = Object.keys(SOURCE_LABELS) as SourceType[];
export const OUTPUT_SIZES = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1920, height: 1200 }, { width: 1024, height: 768 }] as const;
export const MAX_SURFACES = 48, MAX_POINTS = 81, MAX_MESH = 8, MIN_COORD = -0.5, MAX_COORD = 1.5;

let seq = 0;
export const newId = (prefix = "s"): string => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.floor(Math.random() * 1296).toString(36)}`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampPt = (p: Pt): Pt => ({ x: clamp(p.x, MIN_COORD, MAX_COORD), y: clamp(p.y, MIN_COORD, MAX_COORD) });

export const fullInput = (): Pt[] => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
export const defaultSource = (type: SourceType = "grid", color = "#2d8cff", color2 = "#ff5fd2"): SurfaceSource => ({ type, color, color2, speed: 1, input: fullInput(), fit: type === "media" || type === "vdj" ? "fill" : "stretch", scale: 1, flipX: false, flipY: false, assetId: null, loop: true, paused: false, start: 0, end: 0, restart: 0, effect: "aurora", p1: 0.5, p2: 0.5, palette: "custom" });
export function makeSurface(kind: SurfaceKind, points: Pt[], name: string, source: SurfaceSource = defaultSource()): Surface {
  return { id: newId(), name, kind, points: points.map(clampPt), visible: true, locked: false, source, opacity: 1, blend: "normal", mask: { shape: "none", feather: 0, invert: false, points: [] }, colour: neutralColour(), react: noReact(), mesh: null, pins: null, group: null };
}
export const rectPoints = (x: number, y: number, w: number, h: number): Pt[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
export function defaultPoints(kind: SurfaceKind, cx = 0.5, cy = 0.5): Pt[] {
  if (kind === "triangle") return [{ x: cx, y: cy - 0.22 }, { x: cx + 0.16, y: cy + 0.2 }, { x: cx - 0.16, y: cy + 0.2 }];
  if (kind === "polygon") return Array.from({ length: 6 }, (_, i) => ({ x: cx + 0.15 * Math.cos((i * Math.PI) / 3), y: cy + 0.25 * Math.sin((i * Math.PI) / 3) }));
  return rectPoints(cx - 0.17, cy - 0.2, 0.34, 0.4);
}
export const newProject = (name = "Untitled mapping"): MappingProject => ({ v: 1, id: newId("p"), name, output: { width: 1920, height: 1080 }, brightness: 1, surfaces: [], reference: null, scenes: [], show: defaultShow() });

// ───────────── geometry ─────────────
export function bounds(points: Pt[]): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y); const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i]!, b = poly[j]!; if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside; }
  return inside;
}
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
export const isConvex = (p: Pt[]): boolean => {
  let sign = 0;
  for (let i = 0; i < p.length; i++) { const c = cross(p[i]!, p[(i + 1) % p.length]!, p[(i + 2) % p.length]!); if (Math.abs(c) < 1e-9) continue; if (sign && Math.sign(c) !== sign) return false; sign = Math.sign(c); }
  return sign !== 0;
};
/** Ear clipping. Returns index triples; a self-intersecting outline yields whatever ears exist and never loops. */
export function triangulate(points: Pt[]): number[] {
  const n = points.length; if (n < 3) return [];
  let area = 0; for (let i = 0; i < n; i++) { const a = points[i]!, b = points[(i + 1) % n]!; area += a.x * b.y - b.x * a.y; }
  const idx = Array.from({ length: n }, (_, i) => i); if (area < 0) idx.reverse();
  const out: number[] = [];
  for (let guard = 0; idx.length > 3 && guard < n * n; guard++) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length]!, ib = idx[i]!, ic = idx[(i + 1) % idx.length]!;
      const a = points[ia]!, b = points[ib]!, c = points[ic]!;
      if (cross(a, b, c) <= 0) continue;
      if (idx.some((k) => k !== ia && k !== ib && k !== ic && cross(a, b, points[k]!) >= 0 && cross(b, c, points[k]!) >= 0 && cross(c, a, points[k]!) >= 0)) continue;
      out.push(ia, ib, ic); idx.splice(i, 1); clipped = true; break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0]!, idx[1]!, idx[2]!);
  return out;
}
/** Source-texture coordinates for each corner of a surface. */
export interface Vertex { x: number; y: number; u: number; v: number; q: number }
/**
 * The mesh that draws a surface. Four-point convex outlines (TL, TR, BR, BL) get perspective-correct weights from the diagonal
 * intersection; anything else maps the source across its bounding box (a shaped window onto the source).
 */
export function surfaceMesh(s: Pick<Surface, "points"> & { mesh?: Surface["mesh"]; pins?: Surface["pins"] }): { vertices: Vertex[]; indices: number[]; perspective: boolean } {
  const p = s.points;
  if (s.mesh) return { ...tessellate(p, s.mesh), perspective: false };
  if (s.pins && s.pins.length === p.length && p.length !== 4) return { vertices: p.map((pt, i) => ({ x: pt.x, y: pt.y, u: s.pins![i]!.x, v: s.pins![i]!.y, q: 1 })), indices: triangulate(p), perspective: false };
  if (p.length === 4 && isConvex(p)) {
    const [a, b, c, d] = p as [Pt, Pt, Pt, Pt];
    const den = (c.x - a.x) * (d.y - b.y) - (c.y - a.y) * (d.x - b.x);
    if (Math.abs(den) > 1e-9) {
      const t = ((b.x - a.x) * (d.y - b.y) - (b.y - a.y) * (d.x - b.x)) / den;
      const m = { x: a.x + t * (c.x - a.x), y: a.y + t * (c.y - a.y) };
      const dist = p.map((pt) => Math.hypot(pt.x - m.x, pt.y - m.y));
      if (dist.every((v) => v > 1e-9)) {
        const uv = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
        const vertices = p.map((pt, i) => { const q = (dist[i]! + dist[(i + 2) % 4]!) / dist[(i + 2) % 4]!; return { x: pt.x, y: pt.y, u: uv[i]![0] * q, v: uv[i]![1] * q, q }; });
        return { vertices, indices: [0, 1, 2, 0, 2, 3], perspective: true };
      }
    }
  }
  const bb = bounds(p);
  const vertices = p.map((pt) => ({ x: pt.x, y: pt.y, u: bb.w ? (pt.x - bb.x) / bb.w : 0, v: bb.h ? (pt.y - bb.y) / bb.h : 0, q: 1 }));
  return { vertices, indices: triangulate(p), perspective: false };
}
// ───────────── warp grids ─────────────
/** The 3×3 matrix (row major) that carries the unit square onto a four-point outline (TL, TR, BR, BL). */
export function homography(q: Pt[]): number[] {
  const [a, b, c, d] = q as [Pt, Pt, Pt, Pt];
  const dx1 = b.x - c.x, dx2 = d.x - c.x, sx = a.x - b.x + c.x - d.x, dy1 = b.y - c.y, dy2 = d.y - c.y, sy = a.y - b.y + c.y - d.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = Math.abs(den) < 1e-12 ? 0 : (sx * dy2 - dx2 * sy) / den, h = Math.abs(den) < 1e-12 ? 0 : (dx1 * sy - sx * dy1) / den;
  return [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y, g, h, 1];
}
export function project2d(m: number[], u: number, v: number): Pt {
  const w = m[6]! * u + m[7]! * v + m[8]!;
  return { x: (m[0]! * u + m[1]! * v + m[2]!) / w, y: (m[3]! * u + m[4]! * v + m[5]!) / w };
}
const spline = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
/** Position on a warp grid at parameters u, v (0..1). Smooth grids pass a curve through the control points. */
export function meshPoint(points: Pt[], mesh: { cols: number; rows: number; smooth: boolean }, u: number, v: number): Pt {
  const { cols, rows, smooth } = mesh;
  const cu = Math.min(cols - 1, Math.max(0, Math.floor(u * cols))), cv = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)));
  const tu = u * cols - cu, tv = v * rows - cv;
  const raw = (i: number, j: number): Pt => points[j * (cols + 1) + i]!;
  if (!smooth) {
    const a = raw(cu, cv), b = raw(cu + 1, cv), c = raw(cu + 1, cv + 1), d = raw(cu, cv + 1);
    const top = { x: a.x + (b.x - a.x) * tu, y: a.y + (b.y - a.y) * tu }, bot = { x: d.x + (c.x - d.x) * tu, y: d.y + (c.y - d.y) * tu };
    return { x: top.x + (bot.x - top.x) * tv, y: top.y + (bot.y - top.y) * tv };
  }
  // Past the edges, continue the last span in a straight line so the border curves are well behaved.
  const at = (i: number, j: number): Pt => {
    if (i < 0) { const a = at(0, j), b = at(1, j); return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    if (i > cols) { const a = at(cols, j), b = at(cols - 1, j); return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    if (j < 0) { const a = raw(i, 0), b = raw(i, 1); return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    if (j > rows) { const a = raw(i, rows), b = raw(i, rows - 1); return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    return raw(i, j);
  };
  const row = [-1, 0, 1, 2].map((dj) => { const [a, b, c, d] = [-1, 0, 1, 2].map((di) => at(cu + di, cv + dj)) as [Pt, Pt, Pt, Pt]; return { x: spline(a.x, b.x, c.x, d.x, tu), y: spline(a.y, b.y, c.y, d.y, tu) }; }) as [Pt, Pt, Pt, Pt];
  return { x: spline(row[0].x, row[1].x, row[2].x, row[3].x, tv), y: spline(row[0].y, row[1].y, row[2].y, row[3].y, tv) };
}
const STEPS = 8;
export function tessellate(points: Pt[], mesh: { cols: number; rows: number; smooth: boolean }): { vertices: Vertex[]; indices: number[] } {
  const nx = mesh.cols * STEPS, ny = mesh.rows * STEPS; const vertices: Vertex[] = [], indices: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const u = i / nx, v = j / ny; const p = meshPoint(points, mesh, u, v); vertices.push({ x: p.x, y: p.y, u, v, q: 1 }); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 2, d = a + nx + 1; indices.push(a, b, c, a, c, d); }
  return { vertices, indices };
}
/** The boundary of a surface, as drawn: its corners, or the (possibly curved) edge of its warp grid. */
export function outline(s: Pick<Surface, "points" | "mesh">): Pt[] {
  if (!s.mesh) return s.points;
  const n = 6, nx = s.mesh.cols * n, ny = s.mesh.rows * n, out: Pt[] = [];
  const at = (u: number, v: number) => out.push(meshPoint(s.points, s.mesh!, u, v));
  for (let i = 0; i < nx; i++) at(i / nx, 0);
  for (let j = 0; j < ny; j++) at(1, j / ny);
  for (let i = nx; i > 0; i--) at(i / nx, 1);
  for (let j = ny; j > 0; j--) at(0, j / ny);
  return out;
}
/** A surface's four outer corners (TL, TR, BR, BL): of its grid, its own corners, or else of its bounding box. */
export function corners(s: Pick<Surface, "points" | "mesh">): Pt[] {
  if (s.mesh) { const { cols, rows } = s.mesh; return [s.points[0]!, s.points[cols]!, s.points[(rows + 1) * (cols + 1) - 1]!, s.points[rows * (cols + 1)]!]; }
  if (s.points.length === 4) return s.points;
  const b = bounds(s.points); return rectPoints(b.x, b.y, b.w, b.h);
}
/** Turn a surface into a warp grid (or change its density), keeping its current shape. */
export function toMesh(s: Surface, cols: number, rows: number, smooth = s.mesh?.smooth ?? true): Surface {
  const c = Math.round(clamp(cols, 1, MAX_MESH)), r = Math.round(clamp(rows, 1, MAX_MESH));
  const flat = !s.mesh && isConvex(corners(s)) ? homography(corners(s)) : null;
  const src = s.mesh ? null : corners(s);
  const points: Pt[] = [];
  for (let j = 0; j <= r; j++) for (let i = 0; i <= c; i++) {
    const u = i / c, v = j / r;
    points.push(clampPt(s.mesh ? meshPoint(s.points, s.mesh, u, v) : flat ? project2d(flat, u, v) : meshPoint([src![0]!, src![1]!, src![3]!, src![2]!], { cols: 1, rows: 1, smooth: false }, u, v)));
  }
  return { ...s, kind: "quad", mesh: { cols: c, rows: r, smooth }, pins: null, points };
}
export function fromMesh(s: Surface): Surface { return s.mesh ? { ...s, kind: "quad", points: corners(s).map((p) => ({ ...p })), mesh: null } : s; }
export type Bend = "bulge-x" | "bulge-y" | "dome" | "wave";
/** Push a warp grid into a curved shape, relative to its own size. */
export function bend(s: Surface, how: Bend, amount: number): Surface {
  if (!s.mesh) return s;
  const { cols, rows } = s.mesh; const b = bounds(s.points);
  return { ...s, points: s.points.map((p, n) => {
    const u = (n % (cols + 1)) / cols, v = Math.floor(n / (cols + 1)) / rows; const au = Math.sin(Math.PI * u), av = Math.sin(Math.PI * v);
    const dx = how === "bulge-x" ? (u - 0.5) * 2 * av * amount * b.w * 0.5 : how === "dome" ? (u - 0.5) * 2 * av * amount * b.w * 0.5 : 0;
    const dy = how === "bulge-y" ? -au * amount * b.h * 0.5 : how === "dome" ? (v - 0.5) * 2 * au * amount * b.h * 0.5 : how === "wave" ? Math.sin(Math.PI * 2 * u) * amount * b.h * 0.4 : 0;
    return clampPt({ x: p.x + dx, y: p.y + dy });
  }) };
}
/** Pin the picture to the corners as they are now (triangles and polygons). */
export function pinPoints(points: Pt[]): Pt[] {
  if (points.length === 3) return [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const b = bounds(points); return points.map((p) => ({ x: b.w ? (p.x - b.x) / b.w : 0, y: b.h ? (p.y - b.y) / b.h : 0 }));
}
export function selfIntersects(p: Pt[]): boolean {
  const n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = p[i]!, b = p[i + 1]!, c = p[j]!, d = p[(j + 1) % n]!;
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
  }
  return false;
}
/** How a picture of one aspect ratio sits in a surface of another: the factors applied to surface coordinates about the centre. */
export function fitFactors(sourceAspect: number, surfaceAspect: number, fit: FitMode, scale: number): [number, number] {
  let x = 1, y = 1;
  if (fit !== "stretch" && sourceAspect > 0 && surfaceAspect > 0) {
    const k = surfaceAspect / sourceAspect;
    if (fit === "fill") { if (k < 1) x = k; else y = 1 / k; } else if (k < 1) y = 1 / k; else x = k;
  }
  return [x / scale, y / scale];
}

export const translate = (points: Pt[], dx: number, dy: number): Pt[] => points.map((p) => clampPt({ x: p.x + dx, y: p.y + dy }));
/** Rotate about the bounding-box centre in output pixels, so shapes do not shear on a non-square frame. */
export function rotate(points: Pt[], radians: number, output: { width: number; height: number }): Pt[] {
  const bb = bounds(points); const cx = (bb.x + bb.w / 2) * output.width, cy = (bb.y + bb.h / 2) * output.height; const c = Math.cos(radians), s = Math.sin(radians);
  return points.map((p) => { const x = p.x * output.width - cx, y = p.y * output.height - cy; return clampPt({ x: (cx + x * c - y * s) / output.width, y: (cy + x * s + y * c) / output.height }); });
}
/** Re-fit the points into a new bounding box (move and resize). */
export function fitTo(points: Pt[], box: { x: number; y: number; w: number; h: number }): Pt[] {
  const bb = bounds(points); const w = Math.max(0.005, box.w), h = Math.max(0.005, box.h);
  return points.map((p) => clampPt({ x: box.x + (bb.w ? (p.x - bb.x) / bb.w : 0) * w, y: box.y + (bb.h ? (p.y - bb.y) / bb.h : 0) * h }));
}
/** Topmost visible surface under a point. */
export function hitTest(p: Pt, surfaces: Surface[]): Surface | null {
  for (let i = surfaces.length - 1; i >= 0; i--) { const s = surfaces[i]!; if (s.visible && pointInPolygon(p, outline(s))) return s; }
  return null;
}

// ───────────── loading untrusted documents ─────────────
const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const str = (v: unknown, d: string, max = 80) => (typeof v === "string" ? v.slice(0, max) : d);
const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const unit = (v: unknown, d: number) => num(v, d, 0, 1);
function sanitiseSource(src: Record<string, any>): SurfaceSource {
  const type = oneOf(src.type, SOURCE_TYPES, "grid"); const base = defaultSource(type);
  let input = Array.isArray(src.input) && src.input.length === 4 ? src.input.map((p: any, i: number) => ({ x: unit(p?.x, base.input[i]!.x), y: unit(p?.y, base.input[i]!.y) })) : base.input;
  if (!src.input && src.crop) { const x = unit(src.crop.x, 0), y = unit(src.crop.y, 0); input = rectPoints(x, y, num(src.crop.w, 1, 0.05, 1 - x || 1), num(src.crop.h, 1, 0.05, 1 - y || 1)); } // PM1-P projects
  return { type, color: hex(src.color, "#2d8cff"), color2: hex(src.color2, "#ff5fd2"), speed: num(src.speed, 1, 0, 4), input,
    fit: oneOf(src.fit, ["stretch", "fill", "fit"] as const, base.fit), scale: num(src.scale, 1, 0.1, 8), flipX: src.flipX === true, flipY: src.flipY === true,
    assetId: typeof src.assetId === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(src.assetId) ? src.assetId : null, loop: src.loop !== false, paused: src.paused === true,
    start: num(src.start, 0, 0, 86400), end: num(src.end, 0, 0, 86400), restart: num(src.restart, 0, 0, 1e9),
    effect: typeof src.effect === "string" && /^[a-z0-9-]{1,32}$/.test(src.effect) ? src.effect : base.effect, p1: unit(src.p1, 0.5), p2: unit(src.p2, 0.5),
    palette: typeof src.palette === "string" && /^[a-z0-9-]{1,32}$/.test(src.palette) ? src.palette : "custom",
    ...(typeof src.visual === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(src.visual) ? { visual: src.visual } : {}) };
}
function sanitiseMask(m: any): Mask {
  const points = Array.isArray(m?.points) ? m.points.slice(0, MAX_MASK_POINTS).filter((p: any) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p: any) => ({ x: unit(p.x, 0), y: unit(p.y, 0) })) : [];
  return { shape: oneOf(m?.shape, ["none", "ellipse", "diamond", "rounded", "star", "custom"] as const, "none"), feather: num(m?.feather, 0, 0, 0.5), invert: m?.invert === true, points };
}
function sanitiseLook(r: any): SceneLook {
  const c = r?.colour ?? {};
  return {
    source: sanitiseSource(r?.source ?? {}), opacity: num(r?.opacity, 1, 0, 1), blend: oneOf(r?.blend, BLEND_MODES, "normal"), visible: r?.visible !== false, mask: sanitiseMask(r?.mask),
    colour: { brightness: num(c.brightness, 1, 0, 2), contrast: num(c.contrast, 1, 0, 2), saturation: num(c.saturation, 1, 0, 2), hue: num(c.hue, 0, -0.5, 0.5), gamma: num(c.gamma, 1, 0.4, 2.5) },
    react: { band: oneOf(r?.react?.band, REACT_BANDS, "off"), target: oneOf(r?.react?.target, REACT_TARGETS, "brightness"), amount: unit(r?.react?.amount, 0.5) },
  };
}
function sanitiseScenes(x: unknown): Scene[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_SCENES).map((s: any) => ({
    id: str(s?.id, newId("sc")), name: str(s?.name, "Scene"),
    looks: Object.fromEntries(Object.entries(s?.looks && typeof s.looks === "object" ? s.looks : {}).slice(0, MAX_SURFACES).map(([k, v]) => [k.slice(0, 80), sanitiseLook(v)])),
    thumb: typeof s?.thumb === "string" && s.thumb.length <= MAX_THUMB_CHARS && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s.thumb) ? s.thumb : null,
  }));
}
function sanitiseShow(x: any): ShowSettings {
  const d = defaultShow(), a = x?.auto ?? {};
  return {
    transition: oneOf(x?.transition, ["cut", "fade", "dip", "wipe"] as const, d.transition), seconds: num(x?.seconds, d.seconds, 0.2, 10), quantise: oneOf(x?.quantise, ["off", "beat", "bar", "phrase"] as const, d.quantise),
    sensitivity: num(x?.sensitivity, 1, 0, 2), smoothing: num(x?.smoothing, d.smoothing, 0, 1), intensity: num(x?.intensity, 1, 0, 1),
    auto: { theme: str(a.theme, d.auto.theme, 32), content: oneOf(a.content, ["effects", "scenes"] as const, "effects"), bars: Math.round(num(a.bars, 8, 4, 64)), intensity: unit(a.intensity, d.auto.intensity), holdBars: Math.round(num(a.holdBars, 16, 4, 128)) },
  };
}
export function sanitiseProject(x: unknown): MappingProject | null {
  const o = x as Record<string, any> | null;
  if (!o || o.v !== 1 || !Array.isArray(o.surfaces)) return null;
  const surfaces: Surface[] = [];
  for (const r of o.surfaces.slice(0, MAX_SURFACES) as Record<string, any>[]) {
    const pts = Array.isArray(r?.points) ? r.points.slice(0, MAX_POINTS).filter((p: any) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p: Pt) => clampPt(p)) : [];
    if (pts.length < 3) continue;
    const cols = Math.round(num(r.mesh?.cols, 0, 0, MAX_MESH)), rows = Math.round(num(r.mesh?.rows, 0, 0, MAX_MESH));
    const mesh = cols >= 1 && rows >= 1 && pts.length === (cols + 1) * (rows + 1) ? { cols, rows, smooth: r.mesh.smooth !== false } : null;
    const pins = !mesh && Array.isArray(r.pins) && r.pins.length === pts.length ? r.pins.map((p: any) => ({ x: unit(p?.x, 0), y: unit(p?.y, 0) })) : null;
    surfaces.push({
      id: str(r.id, newId()), name: str(r.name, "Surface"), kind: oneOf(r.kind, ["rect", "triangle", "quad", "polygon"] as const, "polygon"), points: pts,
      locked: r.locked === true, ...sanitiseLook(r), mesh, pins, group: typeof r.group === "string" ? r.group.slice(0, 80) : null,
    });
  }
  const f = o.reference;
  const reference = f && typeof f.assetId === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(f.assetId)
    ? { assetId: f.assetId, x: num(f.x, 0, -2, 2), y: num(f.y, 0, -2, 2), scale: num(f.scale, 1, 0.05, 6), opacity: unit(f.opacity, 0.7), visible: f.visible !== false, surfaceOpacity: unit(f.surfaceOpacity, 0.6) } : null;
  return { v: 1, id: str(o.id, newId("p")), name: str(o.name, "Imported mapping"), output: { width: num(o.output?.width, 1920, 320, 3840), height: num(o.output?.height, 1080, 240, 2160) }, brightness: num(o.brightness, 1, 0, 1), surfaces, reference, scenes: sanitiseScenes(o.scenes), show: sanitiseShow(o.show) };
}
