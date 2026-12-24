/**
 * Photo → line shape. Takes a photo of a laser pattern (bright line on a darker wall), thresholds it, thins it to a
 * one-pixel skeleton (Zhang–Suen) and walks the skeleton into simplified polylines in the same [-1, 1] space as the
 * virtual patterns. Pure and deterministic. The result is an APPROXIMATION of the photographed shape (perspective,
 * glare and the wall are not corrected) and is always labelled as such by the UI.
 */
import type { LaserPath, Pt } from "./patterns";

export interface RawImage { width: number; height: number; data: ArrayLike<number> }
export interface TraceOptions {
  /** 0–1: higher keeps only the brightest parts of the photo. Default 0.5. */
  level?: number;
  /** Longest side the photo is reduced to before tracing. Default 140. */
  maxDim?: number;
  /** Polyline simplification in reduced-image pixels. Default 1.2. */
  epsilon?: number;
}
export interface TraceResult { paths: LaserPath[]; width: number; height: number; litPixels: number; warning: string | null }

export const TRACE_LIMITS = { paths: 24, points: 220 };

/** Reduce to ≤ maxDim and return a per-pixel "laser-ness" score: brightness above the local background plus colour strength. */
function reduce(img: RawImage, maxDim: number): { w: number; h: number; v: Float32Array } {
  const k = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const v = new Float32Array(w * h), ch = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / k), x1 = Math.max(x0 + 1, Math.floor((x + 1) / k)), y0 = Math.floor(y / k), y1 = Math.max(y0 + 1, Math.floor((y + 1) / k));
      let best = 0, chroma = 0;
      for (let yy = y0; yy < Math.min(y1, img.height); yy++) for (let xx = x0; xx < Math.min(x1, img.width); xx++) {
        const i = (yy * img.width + xx) * 4;
        const mx = Math.max(img.data[i], img.data[i + 1], img.data[i + 2]);
        if (mx > best) best = mx;
        const c = mx - Math.min(img.data[i], img.data[i + 1], img.data[i + 2]);
        if (c > chroma) chroma = c;
      }
      v[y * w + x] = best;
      ch[y * w + x] = chroma;
    }
  }
  // Top-hat: subtract a wide box blur so a bright or graded wall does not count as laser.
  const rad = Math.max(3, Math.round(Math.max(w, h) / 10));
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += v[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const score = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xa = Math.max(0, x - rad), xb = Math.min(w, x + rad + 1), ya = Math.max(0, y - rad), yb = Math.min(h, y + rad + 1);
    const mean = (I[yb * (w + 1) + xb] - I[ya * (w + 1) + xb] - I[yb * (w + 1) + xa] + I[ya * (w + 1) + xa]) / ((xb - xa) * (yb - ya));
    score[y * w + x] = Math.max(0, v[y * w + x] - mean) + 0.6 * ch[y * w + x];
  }
  // Ridge: laser strokes are thin bright lines inside a wider glow. Subtracting a narrower blur keeps the stroke core and
  // drops the halo and the glowing fill of closed shapes, so outlines trace as outlines instead of collapsing to a line.
  const r2 = Math.max(2, Math.round(Math.max(w, h) / 45));
  const J = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += score[y * w + x]; J[(y + 1) * (w + 1) + x + 1] = J[y * (w + 1) + x + 1] + row; } }
  const ridge = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xa = Math.max(0, x - r2), xb = Math.min(w, x + r2 + 1), ya = Math.max(0, y - r2), yb = Math.min(h, y + r2 + 1);
    const mean = (J[yb * (w + 1) + xb] - J[ya * (w + 1) + xb] - J[yb * (w + 1) + xa] + J[ya * (w + 1) + xa]) / ((xb - xa) * (yb - ya));
    ridge[y * w + x] = Math.max(0, score[y * w + x] - mean);
  }
  return { w, h, v: ridge };
}

function thin(m: Uint8Array, w: number, h: number): void {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      const kill: number[] = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        if (!m[y * w + x]) continue;
        const p2 = at(x, y - 1), p3 = at(x + 1, y - 1), p4 = at(x + 1, y), p5 = at(x + 1, y + 1), p6 = at(x, y + 1), p7 = at(x - 1, y + 1), p8 = at(x - 1, y), p9 = at(x - 1, y - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0;
        for (let i = 0; i < 8; i++) if (seq[i] === 0 && seq[i + 1] === 1) A++;
        if (A !== 1) continue;
        if (pass === 0 ? p2 * p4 * p6 === 0 && p4 * p6 * p8 === 0 : p2 * p4 * p8 === 0 && p2 * p6 * p8 === 0) kill.push(y * w + x);
      }
      if (kill.length) { changed = true; for (const i of kill) m[i] = 0; }
    }
  }
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = 0, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = pts[i], [x1, y1] = pts[a], [x2, y2] = pts[b];
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      const d = len === 0 ? Math.hypot(x - x1, y - y1) : Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / len;
      if (d > worst) { worst = d; wi = i; }
    }
    if (wi >= 0 && worst > eps) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

export function tracePhoto(img: RawImage, opts: TraceOptions = {}): TraceResult {
  const level = Math.max(0.05, Math.min(0.95, opts.level ?? 0.5));
  const { w, h, v } = reduce(img, opts.maxDim ?? 220);
  const sorted = Float32Array.from(v).sort();
  const lo = sorted[Math.floor(sorted.length * 0.5)], hi = sorted[Math.floor(sorted.length * 0.995)];
  const empty = (warning: string): TraceResult => ({ paths: [], width: w, height: h, litPixels: 0, warning });
  if (hi - lo < 25) return empty("The photo has no clearly brighter line — use a darker room or a closer photo.");
  const thr = lo + (hi - lo) * level;
  // mask, then one dilation to close small gaps in a dotted laser line
  const raw = new Uint8Array(w * h);
  // hysteresis: keep strong pixels, and weaker ones only when connected to a strong one (extends dim beam ends)
  const weak = lo + (hi - lo) * level * 0.55;
  const stack: number[] = [];
  for (let i = 0; i < raw.length; i++) if (v[i] >= thr) { raw[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (!raw[j] && v[j] >= weak) { raw[j] = 1; stack.push(j); }
    }
  }
  const m = new Uint8Array((w + 2) * (h + 2)); // 1-pixel border so thinning never reads out of range
  const W = w + 2, H = h + 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (raw[y * w + x]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m[(y + 1 + dy) * W + (x + 1 + dx)] = 1;
  for (let x = 0; x < W; x++) { m[x] = 0; m[(H - 1) * W + x] = 0; }
  for (let y = 0; y < H; y++) { m[y * W] = 0; m[y * W + W - 1] = 0; }
  let lit = 0;
  for (let i = 0; i < m.length; i++) lit += m[i];
  if (lit < 12) return empty("Nothing bright enough was found — lower the sensitivity.");
  if (lit > W * H * 0.6) return empty("Most of the photo is bright — raise the sensitivity.");
  thin(m, W, H);

  const nb = (i: number): number[] => {
    const x = i % W, y = (i / W) | 0, out: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && m[yy * W + xx]) out.push(yy * W + xx);
    }
    return out;
  };
  const nbs = new Map<number, number[]>();
  for (let i = 0; i < m.length; i++) if (m[i]) nbs.set(i, nb(i));
  const used = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const toPt = (i: number): Pt => [i % W, (i / W) | 0];
  const raws: { pts: Pt[]; closed: boolean }[] = [];
  const walk = (start: number, first: number) => {
    const pts: Pt[] = [toPt(start)];
    used.add(key(start, first));
    let prev = start, cur = first, closed = false;
    for (let guard = 0; guard < W * H; guard++) {
      pts.push(toPt(cur));
      if (cur === start) { closed = true; break; }
      const ns = nbs.get(cur)!;
      if (ns.length !== 2) break;
      const nx = ns.find((n) => n !== prev && !used.has(key(cur, n)));
      if (nx === undefined) break;
      used.add(key(cur, nx));
      prev = cur; cur = nx;
    }
    raws.push({ pts, closed });
  };
  for (const [i, ns] of nbs) if (ns.length !== 2) for (const n of ns) if (!used.has(key(i, n))) walk(i, n);
  for (const [i, ns] of nbs) if (ns.length === 2) for (const n of ns) if (!used.has(key(i, n))) walk(i, n);

  // Stair-step pixels leave small junctions that split one stroke into pieces: join pieces whose ends touch, close loops.
  const T = 1.6;
  for (let guard = 0; guard < 400; guard++) {
    let joined = false;
    outer: for (let i = 0; i < raws.length; i++) {
      const A = raws[i];
      if (A.closed) continue;
      for (let j = i; j < raws.length; j++) {
        const B = raws[j];
        if (B.closed) continue;
        if (i === j) { if (A.pts.length > 3 && dist(A.pts[0], A.pts[A.pts.length - 1]) <= T) { A.closed = true; A.pts.pop(); joined = true; break outer; } continue; }
        const aS = A.pts[0], aE = A.pts[A.pts.length - 1], bS = B.pts[0], bE = B.pts[B.pts.length - 1];
        let merged: Pt[] | null = null;
        if (dist(aE, bS) <= T) merged = [...A.pts, ...B.pts];
        else if (dist(aE, bE) <= T) merged = [...A.pts, ...[...B.pts].reverse()];
        else if (dist(aS, bE) <= T) merged = [...B.pts, ...A.pts];
        else if (dist(aS, bS) <= T) merged = [...[...B.pts].reverse(), ...A.pts];
        if (merged) { raws[i] = { pts: merged, closed: false }; raws.splice(j, 1); joined = true; break outer; }
      }
    }
    if (!joined) break;
  }

  const eps = opts.epsilon ?? 1.2;
  const simple = raws.map((r) => ({ closed: r.closed, pts: simplify(r.pts, eps) })).filter((r) => r.pts.length >= 2 && r.pts.reduce((s, p, i, a) => (i ? s + dist(p, a[i - 1]) : 0), 0) >= 5);
  simple.sort((a, b) => b.pts.length - a.pts.length);
  const kept = simple.slice(0, TRACE_LIMITS.paths);
  if (!kept.length) return empty("A shape could not be found — try another sensitivity.");
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const r of kept) for (const [x, y] of r.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.max(x1 - x0, y1 - y0, 1) / 2;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const paths: LaserPath[] = kept.map((r) => {
    let pts = r.pts.map(([x, y]) => [r3(((x - cx) / half) * 0.85), r3(-((y - cy) / half) * 0.85)] as Pt);
    if (pts.length > TRACE_LIMITS.points) { const step = Math.ceil(pts.length / TRACE_LIMITS.points); pts = pts.filter((_, i) => i % step === 0); }
    if (r.closed && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-6) pts = pts.slice(0, -1);
    return { pts, closed: r.closed };
  });
  return { paths, width: w, height: h, litPixels: lit, warning: kept.length >= TRACE_LIMITS.paths ? "Many fragments found — only the longest were kept. Try a higher sensitivity." : null };
}
