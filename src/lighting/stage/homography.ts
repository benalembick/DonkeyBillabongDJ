/** Planar homography: perspective-correct extraction of a four-corner surface from a photograph. */
import type { StageImagePoint } from "./types";

const cross = (a: StageImagePoint, b: StageImagePoint, c: StageImagePoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Order four corners TL, TR, BR, BL (image coordinates, y down) whatever order they were clicked in. */
export function orderQuad(points: StageImagePoint[]): StageImagePoint[] {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const clockwise = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  clockwise.forEach((p, i) => { if (p.x + p.y < clockwise[start].x + clockwise[start].y) start = i; });
  return clockwise.map((_, i) => ({ ...clockwise[(start + i) % clockwise.length] }));
}

/** Four distinct corners forming a convex quad with meaningful area. */
export function isValidQuad(points: StageImagePoint[]): boolean {
  if (points.length !== 4 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return false;
  const q = orderQuad(points);
  const turns = q.map((p, i) => cross(p, q[(i + 1) % 4], q[(i + 2) % 4]));
  if (!turns.every((t) => t > 1e-5)) return false;
  const area = Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % 4].y - q[(i + 1) % 4].x * p.y, 0)) / 2;
  return area > 5e-4;
}

/** 3×3 matrix (row major, h33 = 1) mapping each `from` point onto `to`; null when degenerate. */
export function solveHomography(from: StageImagePoint[], to: StageImagePoint[]): number[] | null {
  if (from.length !== 4 || to.length !== 4) return null;
  const rows: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]; const { x: u, y: v } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    if (Math.abs(rows[pivot][col]) < 1e-10) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const factor = rows[r][col] / rows[col][col];
      for (let c = col; c < 9; c++) rows[r][c] -= factor * rows[col][c];
    }
  }
  return [...rows.map((row, i) => row[8] / row[i]), 1];
}

export function applyHomography(h: number[], p: StageImagePoint): StageImagePoint {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

/** Output pixel size matching the average edge lengths of the quad, capped on the long side. */
export function quadOutputSize(quad: StageImagePoint[], width: number, height: number, max = 1024): { width: number; height: number } {
  const q = orderQuad(quad);
  const length = (a: StageImagePoint, b: StageImagePoint) => Math.hypot((b.x - a.x) * width, (b.y - a.y) * height);
  const w = (length(q[0], q[1]) + length(q[3], q[2])) / 2; const h = (length(q[0], q[3]) + length(q[1], q[2])) / 2;
  const scale = Math.min(1, max / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * Inverse-map the quad onto a rectangle with bilinear sampling. Returns null for degenerate selections so
 * callers fall back to a neutral material. This corrects perspective only; it cannot reveal hidden areas.
 */
export function rectifyPixels(source: { data: Uint8ClampedArray; width: number; height: number }, quad: StageImagePoint[], outWidth: number, outHeight: number): Uint8ClampedArray<ArrayBuffer> | null {
  if (!isValidQuad(quad)) return null;
  const q = orderQuad(quad).map((p) => ({ x: p.x * source.width, y: p.y * source.height }));
  const h = solveHomography([{ x: 0, y: 0 }, { x: outWidth, y: 0 }, { x: outWidth, y: outHeight }, { x: 0, y: outHeight }], q);
  if (!h) return null;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const { data, width, height } = source;
  for (let y = 0; y < outHeight; y++) for (let x = 0; x < outWidth; x++) {
    const px = x + .5; const py = y + .5;
    const w = h[6] * px + h[7] * py + 1;
    const sx = Math.min(width - 1, Math.max(0, (h[0] * px + h[1] * py + h[2]) / w - .5));
    const sy = Math.min(height - 1, Math.max(0, (h[3] * px + h[4] * py + h[5]) / w - .5));
    const x0 = Math.floor(sx); const y0 = Math.floor(sy); const x1 = Math.min(width - 1, x0 + 1); const y1 = Math.min(height - 1, y0 + 1);
    const fx = sx - x0; const fy = sy - y0;
    const o = (y * outWidth + x) * 4;
    for (let c = 0; c < 4; c++) {
      const top = data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx;
      const bottom = data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx;
      out[o + c] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}
