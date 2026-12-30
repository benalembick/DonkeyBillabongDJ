/** Creative Studio WP4: native vector shapes. Geometry is parameters; these helpers turn them into canvas paths (and plain vertices for tests/hit-testing). */
import type { ShapeLayer } from "./types";

type Pt = [number, number];
const TAU = Math.PI * 2;

/** Polygon vertices (unit box -0.5..0.5) for the shapes that are straight-edged. null for curved shapes. */
export function shapeVertices(s: Pick<ShapeLayer, "shape" | "sides" | "inner" | "pts">): Pt[] | null {
  switch (s.shape) {
    case "rect": return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    case "triangle": return [[0, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    case "polygon": { const n = Math.max(3, Math.min(12, Math.round(s.sides))); return Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (i / n) * TAU; return [Math.cos(a) * 0.5, Math.sin(a) * 0.5] as Pt; }); }
    case "star": { const n = Math.max(3, Math.min(12, Math.round(s.sides))); const out: Pt[] = []; for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + (i / (n * 2)) * TAU; const r = i % 2 ? 0.5 * s.inner : 0.5; out.push([Math.cos(a) * r, Math.sin(a) * r]); } return out; }
    case "arrow": return [[-0.5, -0.12], [0.1, -0.12], [0.1, -0.35], [0.5, 0], [0.1, 0.35], [0.1, 0.12], [-0.5, 0.12]];
    case "line": return [[-0.5, 0], [0.5, 0]];
    case "path": return s.pts.length >= 2 ? s.pts.map(([x, y]) => [x - 0.5, y - 0.5] as Pt) : null;
    default: return null;
  }
}

/** Trace the shape into ctx's current path, centred on (cx,cy), size w×h pixels. `radiusPx` rounds rectangles. */
export function tracePath(ctx: CanvasRenderingContext2D, s: ShapeLayer, cx: number, cy: number, w: number, h: number, radiusPx: number): void {
  ctx.beginPath();
  if (s.shape === "circle") { const r = Math.min(w, h) / 2; ctx.arc(cx, cy, r, 0, TAU); return; }
  if (s.shape === "ellipse") { ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, TAU); return; }
  if (s.shape === "rrect") { const r = Math.min(radiusPx, Math.min(w, h) / 2); if (typeof ctx.roundRect === "function") ctx.roundRect(cx - w / 2, cy - h / 2, w, h, r); else ctx.rect(cx - w / 2, cy - h / 2, w, h); return; }
  const v = shapeVertices(s); if (!v) { ctx.rect(cx - w / 2, cy - h / 2, w, h); return; }
  v.forEach(([x, y], i) => { const px = cx + x * w, py = cy + y * h; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
  if (s.shape !== "line" && !(s.shape === "path" && s.pts.length < 3)) ctx.closePath();
}
/** Open shapes have no fill. */
export const isOpenShape = (s: Pick<ShapeLayer, "shape" | "pts">) => s.shape === "line" || (s.shape === "path" && s.pts.length < 3);

/** Point-in-shape for the editor's hit test (unit coordinates -0.5..0.5; generous for lines). */
export function hitShape(s: ShapeLayer, x: number, y: number): boolean {
  if (s.shape === "circle" || s.shape === "ellipse") return x * x * 4 + y * y * 4 <= 1;
  if (s.shape === "rect" || s.shape === "rrect") return Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5;
  const v = shapeVertices(s); if (!v) return Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5;
  if (isOpenShape(s)) return Math.abs(y) < 0.08 && Math.abs(x) <= 0.5;
  let inside = false; for (let i = 0, j = v.length - 1; i < v.length; j = i++) { const [xi, yi] = v[i], [xj, yj] = v[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; }
  return inside;
}

/**
 * Safe SVG → path import (WP4). Accepts only simple <path d="…"> / <polygon points> / <rect> / <circle> content, ignores everything else
 * (scripts, external references, styles, filters, images), and returns normalised points (≤24). It never evaluates or fetches anything.
 */
export function svgToPoints(svg: string): { ok: true; pts: [number, number][] } | { ok: false; error: string } {
  if (svg.length > 64 * 1024) return { ok: false, error: "SVG too large" };
  if (/<\s*(script|foreignObject|iframe|image|use)\b/i.test(svg) || /\bon\w+\s*=/i.test(svg) || /javascript:/i.test(svg) || /<!ENTITY/i.test(svg)) return { ok: false, error: "SVG contains active or external content and was rejected" };
  const raw: Pt[] = [];
  const poly = /<polygon[^>]*\spoints\s*=\s*"([^"]{1,4000})"/i.exec(svg) ?? /<polyline[^>]*\spoints\s*=\s*"([^"]{1,4000})"/i.exec(svg);
  if (poly) { const n = poly[1].trim().split(/[\s,]+/).map(Number); for (let i = 0; i + 1 < n.length; i += 2) if (Number.isFinite(n[i]) && Number.isFinite(n[i + 1])) raw.push([n[i], n[i + 1]]); }
  else {
    const d = /<path[^>]*\sd\s*=\s*"([^"]{1,6000})"/i.exec(svg); if (!d) return { ok: false, error: "no simple path or polygon found" };
    // Only absolute/relative move+line commands are followed; curves contribute their end point (a polyline approximation).
    const toks = d[1].match(/[MmLlHhVvCcSsQqTtZz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? []; let cmd = "M", cx = 0, cy = 0, i = 0; const nx = () => Number(toks[i++]);
    const argc: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2 };
    while (i < toks.length && raw.length < 400) {
      if (/[A-Za-z]/.test(toks[i])) { cmd = toks[i++]; if (/z/i.test(cmd)) continue; }
      const up = cmd.toUpperCase(), rel = cmd !== up, n = argc[up]; if (!n) { i++; continue; }
      const a = Array.from({ length: n }, nx); if (a.some((v) => !Number.isFinite(v))) break;
      if (up === "H") cx = rel ? cx + a[0] : a[0]; else if (up === "V") cy = rel ? cy + a[0] : a[0]; else { cx = rel ? cx + a[n - 2] : a[n - 2]; cy = rel ? cy + a[n - 1] : a[n - 1]; }
      raw.push([cx, cy]);
    }
  }
  if (raw.length < 2) return { ok: false, error: "no usable geometry" };
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]); const x0 = Math.min(...xs), y0 = Math.min(...ys), sw = Math.max(1e-6, Math.max(...xs) - x0), sh = Math.max(1e-6, Math.max(...ys) - y0), k = Math.max(sw, sh);
  let pts = raw.map(([x, y]) => [(x - x0) / k, (y - y0) / k] as Pt);
  if (pts.length > 24) { const step = pts.length / 24; pts = Array.from({ length: 24 }, (_, i) => pts[Math.floor(i * step)]); }
  return { ok: true, pts: pts.map(([x, y]) => [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))] as Pt) };
}
