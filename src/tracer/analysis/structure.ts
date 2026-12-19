/**
 * Track Tracer analysis, steps 2–3 (T2b): from per-beat features to a proposed song structure.
 *
 *   per-beat features → per-bar vectors → self-similarity matrix → multi-scale novelty (+ level steps)
 *   → phrase length / offset → boundary peaks snapped to phrase lines → segments
 *   → repetition groups → rule-based section types with reasons and a heuristic confidence
 *
 * Everything here is a heuristic suggestion. It has been exercised on synthetic tracks with known structure (see
 * tests/tracer-structure.test.ts); it has NOT been validated on a corpus of real music, so no accuracy is claimed.
 */
import { percentile } from "../../production/drums/dsp";
import type { SectionType } from "../types";
import type { BeatFeatures } from "./features";

export interface BarData {
  bars: number; dim: number;
  /** z-scored feature vectors, bar-major. */
  z: Float32Array;
  rms: Float32Array; low: Float32Array; mid: Float32Array; high: Float32Array; centroid: Float32Array;
  fluxLow: Float32Array; fluxMid: Float32Array; fluxHigh: Float32Array;
}

export function barData(f: BeatFeatures): BarData {
  const bpb = f.beatsPerBar, bars = Math.floor(f.count / bpb), bands = f.bands, dim = bands + 4;
  const mk = () => new Float32Array(bars);
  const out: BarData = { bars, dim, z: new Float32Array(bars * dim), rms: mk(), low: mk(), mid: mk(), high: mk(), centroid: mk(), fluxLow: mk(), fluxMid: mk(), fluxHigh: mk() };
  const raw = new Float32Array(bars * dim);
  for (let k = 0; k < bars; k++) {
    let rms = 0, low = 0, mid = 0, high = 0, cen = 0, fl = 0, fm = 0, fh = 0;
    for (let j = 0; j < bpb; j++) {
      const i = k * bpb + j; rms += f.rms[i]; low += f.low[i]; mid += f.mid[i]; high += f.high[i]; cen += f.centroid[i]; fl += f.fluxLow[i]; fm += f.fluxMid[i]; fh += f.fluxHigh[i];
      for (let b = 0; b < bands; b++) raw[k * dim + b] += f.bandLog[i * bands + b] / bpb;
    }
    out.rms[k] = rms / bpb; out.low[k] = low / bpb; out.mid[k] = mid / bpb; out.high[k] = high / bpb; out.centroid[k] = cen / bpb; out.fluxLow[k] = fl / bpb; out.fluxMid[k] = fm / bpb; out.fluxHigh[k] = fh / bpb;
    raw[k * dim + bands] = out.fluxLow[k]; raw[k * dim + bands + 1] = out.fluxMid[k]; raw[k * dim + bands + 2] = out.fluxHigh[k]; raw[k * dim + bands + 3] = out.rms[k] / 20;
  }
  for (let d = 0; d < dim; d++) {
    let m = 0; for (let k = 0; k < bars; k++) m += raw[k * dim + d]; m /= bars; let v = 0; for (let k = 0; k < bars; k++) v += (raw[k * dim + d] - m) ** 2; const sd = Math.sqrt(v / bars);
    for (let k = 0; k < bars; k++) out.z[k * dim + d] = sd > 1e-6 ? (raw[k * dim + d] - m) / sd : 0;
  }
  return out;
}

/** Cosine similarity of every pair of bars (−1…1), row-major `bars × bars`. */
export function selfSimilarity(m: BarData): Float32Array {
  const { bars, dim, z } = m; const norm = new Float32Array(bars); const S = new Float32Array(bars * bars);
  for (let i = 0; i < bars; i++) { let s = 0; for (let d = 0; d < dim; d++) s += z[i * dim + d] ** 2; norm[i] = Math.sqrt(s); }
  for (let i = 0; i < bars; i++) for (let j = i; j < bars; j++) {
    let dot = 0; for (let d = 0; d < dim; d++) dot += z[i * dim + d] * z[j * dim + d];
    const v = norm[i] > 1e-9 && norm[j] > 1e-9 ? dot / (norm[i] * norm[j]) : (i === j ? 1 : 0); S[i * bars + j] = v; S[j * bars + i] = v;
  }
  return S;
}

/** Foote's checkerboard-kernel novelty at one scale: how unlike the `L` bars before bar `c` are the `L` bars from it. */
function footeNovelty(S: Float32Array, n: number, L: number): Float32Array {
  const out = new Float32Array(n); const sigma = L * .6;
  for (let c = 2; c <= n - 2; c++) {
    let v = 0, w = 0;
    for (let i = -L; i < L; i++) for (let j = -L; j < L; j++) {
      const a = c + i, b = c + j; if (a < 0 || b < 0 || a >= n || b >= n) continue;
      const g = Math.exp(-(((i + .5) ** 2) + ((j + .5) ** 2)) / (2 * sigma * sigma)); const sign = (i < 0) === (j < 0) ? 1 : -1;
      v += sign * g * S[a * n + b]; w += g;
    }
    out[c] = w > 0 ? v / w : 0;
  }
  return out;
}
const maxOf = (a: ArrayLike<number>): number => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

/** Level-step evidence: how much the 2 bars from `c` differ in loudness / low end / highs from the 2 bars before. */
function stepNovelty(m: BarData): Float32Array {
  const n = m.bars; const out = new Float32Array(n);
  const range = (x: Float32Array, floor: number) => Math.max(floor, percentile(x, .95) - percentile(x, .05));
  const rr = range(m.rms, 3), rl = range(m.low, 3), rh = range(m.high, 3);
  const mean = (x: Float32Array, a: number, b: number) => { let s = 0, k = 0; for (let i = Math.max(0, a); i < Math.min(n, b); i++) { s += x[i]; k++; } return k ? s / k : 0; };
  for (let c = 2; c <= n - 2; c++) {
    const d = (x: Float32Array) => Math.abs(mean(x, c, c + 2) - mean(x, c - 2, c));
    out[c] = Math.min(1, (d(m.rms) / rr + d(m.low) / rl + .5 * d(m.high) / rh) / 2.5);
  }
  const mx = maxOf(out); if (mx > 0) for (let i = 0; i < n; i++) out[i] /= mx;
  return out;
}

/** Boundary evidence per bar, 0–1 (bar `c` = the first bar of a new part). */
export function noveltyCurve(S: Float32Array, m: BarData): Float32Array {
  const n = m.bars; const out = new Float32Array(n); const scales = [2, 4, 8].filter((L) => 2 * L <= n);
  for (const L of scales) { const v = footeNovelty(S, n, L); const mx = maxOf(v); if (mx > 0) for (let i = 0; i < n; i++) out[i] += Math.max(0, v[i]) / mx / scales.length; }
  const step = stepNovelty(m); for (let i = 0; i < n; i++) out[i] = .65 * out[i] + .35 * step[i];
  const mx = maxOf(out); if (mx > 0) for (let i = 0; i < n; i++) out[i] /= mx;
  return out;
}

export interface PhraseEstimate { bars: number | null; offset: number; scores: { bars: number; score: number }[] }
/**
 * Dominant phrase length among 4/8/16/32 bars and where phrases start: the length whose grid lines (best offset) carry
 * the most boundary evidence, preferring the longest length that is nearly as good. `bars: null` = no clear phrasing,
 * and boundaries are then left where they fall rather than forced onto a pattern.
 */
export function detectPhrase(nov: Float32Array): PhraseEstimate {
  const n = nov.length; let mean = 0; for (let i = 2; i < n - 1; i++) mean += nov[i]; mean /= Math.max(1, n - 3);
  const scores: { bars: number; score: number; offset: number }[] = [];
  for (const P of [4, 8, 16, 32]) {
    if (n < P * 2) continue; let best = -1, bestO = 0;
    for (let o = 0; o < P; o++) { let s = 0, k = 0; for (let b = o; b < n - 1; b += P) { if (b < 2) continue; s += nov[b]; k++; } if (k >= 2 && s / k > best) { best = s / k; bestO = o; } }
    if (best >= 0) scores.push({ bars: P, score: best, offset: bestO });
  }
  const view = scores.map((s) => ({ bars: s.bars, score: +s.score.toFixed(3) }));
  if (!scores.length) return { bars: null, offset: 0, scores: view };
  const top = Math.max(...scores.map((s) => s.score)); if (top < Math.max(.2, mean * 1.6)) return { bars: null, offset: 0, scores: view };
  const pick = [...scores].reverse().find((s) => s.score >= top * .85)!;
  return { bars: pick.bars, offset: pick.offset, scores: view };
}

export interface Boundary { bar: number; strength: number; onPhrase: boolean }
export function pickBoundaries(nov: Float32Array, phrase: PhraseEstimate, minGap: number): Boundary[] {
  const n = nov.length; let mean = 0, sq = 0, k = 0; for (let i = 2; i < n - 1; i++) { mean += nov[i]; k++; } mean /= Math.max(1, k); for (let i = 2; i < n - 1; i++) sq += (nov[i] - mean) ** 2; const sd = Math.sqrt(sq / Math.max(1, k));
  const thr = Math.max(.2, mean + .5 * sd); const cands: Boundary[] = [];
  for (let c = 2; c <= n - 2; c++) { let peak = true; for (let d = -2; d <= 2; d++) if (d !== 0 && c + d >= 0 && c + d < n && nov[c + d] > nov[c]) peak = false; if (peak && nov[c] >= thr) cands.push({ bar: c, strength: nov[c], onPhrase: false }); }
  cands.sort((a, b) => b.strength - a.strength); const taken: Boundary[] = [];
  for (const c of cands) {
    let bar = c.bar, on = false;
    if (phrase.bars) { const P = phrase.bars; const line = Math.round((bar - phrase.offset) / P) * P + phrase.offset; if (Math.abs(line - bar) <= 1 && line >= 1 && line <= n - 1) { bar = line; on = true; } }
    if (taken.every((t) => Math.abs(t.bar - bar) >= minGap) && bar >= minGap && bar <= n - minGap) taken.push({ bar, strength: c.strength, onPhrase: on });
  }
  return taken.sort((a, b) => a.bar - b.bar);
}

export interface SegmentStats { rms: number; low: number; mid: number; high: number; centroid: number; fluxLow: number; fluxMid: number; fluxHigh: number; slope: number; tailSlope: number }
export interface Segment { startBar: number; endBar: number; stats: SegmentStats; vector: Float32Array; startStrength: number; endStrength: number }

function slope(x: Float32Array, a: number, b: number): number {
  const len = b - a; if (len < 2) return 0; let mx = 0, my = 0; for (let i = 0; i < len; i++) { mx += i; my += x[a + i]; } mx /= len; my /= len;
  let num = 0, den = 0; for (let i = 0; i < len; i++) { num += (i - mx) * (x[a + i] - my); den += (i - mx) ** 2; } return den ? num / den : 0;
}

export function makeSegments(m: BarData, boundaries: Boundary[], minBars: number): Segment[] {
  const n = m.bars; let cuts = boundaries.map((b) => ({ ...b }));
  const spans = () => { const bars = [0, ...cuts.map((c) => c.bar), n]; return bars.slice(1).map((e, i) => [bars[i], e] as const); };
  // Drop the weakest boundary until every segment is long enough.
  for (;;) { const s = spans(); const short = s.findIndex(([a, b]) => b - a < minBars); if (short < 0 || !cuts.length) break; const left = short - 1, right = short; const cand = [left, right].filter((i) => i >= 0 && i < cuts.length); const weakest = cand.sort((a, b) => cuts[a].strength - cuts[b].strength)[0]; cuts = cuts.filter((_, i) => i !== weakest); }
  const list = spans(); const mean = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]; return s / Math.max(1, b - a); };
  return list.map(([a, b], i) => {
    const v = new Float32Array(m.dim); for (let k = a; k < b; k++) for (let d = 0; d < m.dim; d++) v[d] += m.z[k * m.dim + d] / (b - a);
    const tail = Math.min(4, b - a);
    return { startBar: a, endBar: b, vector: v, startStrength: i === 0 ? 1 : cuts[i - 1].strength, endStrength: i === list.length - 1 ? 1 : cuts[i].strength,
      stats: { rms: mean(m.rms, a, b), low: mean(m.low, a, b), mid: mean(m.mid, a, b), high: mean(m.high, a, b), centroid: mean(m.centroid, a, b), fluxLow: mean(m.fluxLow, a, b), fluxMid: mean(m.fluxMid, a, b), fluxHigh: mean(m.fluxHigh, a, b), slope: slope(m.rms, a, b), tailSlope: slope(m.rms, b - tail, b) + .5 * slope(m.high, b - tail, b) } };
  });
}

const cosine = (a: Float32Array, b: Float32Array): number => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na > 1e-9 && nb > 1e-9 ? d / Math.sqrt(na * nb) : 0; };
/** Average-linkage grouping of segments that sound alike. Returns the group index of each segment (0 = first seen). */
export function repetitionGroups(segments: Segment[], threshold = .75): number[] {
  const groups: number[][] = segments.map((_, i) => [i]);
  for (;;) {
    let best = -1, bi = 0, bj = 0;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) { let s = 0; for (const a of groups[i]) for (const b of groups[j]) s += cosine(segments[a].vector, segments[b].vector); s /= groups[i].length * groups[j].length; if (s > best) { best = s; bi = i; bj = j; } }
    if (best < threshold) break; groups[bi] = [...groups[bi], ...groups[bj]]; groups.splice(bj, 1);
  }
  const out = new Array<number>(segments.length).fill(0); groups.sort((a, b) => Math.min(...a) - Math.min(...b)).forEach((g, gi) => g.forEach((i) => { out[i] = gi; })); return out;
}

export interface Classified { type: SectionType; confidence: number; reasons: string[] }
/** Rule-based labels from relative level, low-end/kick activity, build slope and position. Heuristic; every label comes with its reasons. */
export function classifySegments(m: BarData, segments: Segment[]): Classified[] {
  const rel = (v: number, arr: Float32Array) => { const lo = percentile(arr, .1), hi = percentile(arr, .9); return hi - lo < 1e-6 ? .5 : Math.max(0, Math.min(1, (v - lo) / (hi - lo))); };
  const info = segments.map((s) => ({ s, energy: rel(s.stats.rms, m.rms), low: rel(s.stats.low, m.low), kick: rel(s.stats.fluxLow, m.fluxLow), high: rel(s.stats.high, m.high), fluxHigh: rel(s.stats.fluxHigh, m.fluxHigh) }));
  const lowEnd = info.map((x) => .6 * x.low + .4 * x.kick); const n = segments.length;
  const out: Classified[] = info.map(() => ({ type: "custom" as SectionType, confidence: .3, reasons: [] as string[] }));
  const set = (i: number, type: SectionType, reason: string, margin: number) => { out[i].type = type; out[i].reasons.push(reason); const edge = (segments[i].startStrength + segments[i].endStrength) / 2; out[i].confidence = Math.max(.2, Math.min(.9, .3 + .35 * edge + .25 * Math.max(0, Math.min(1, margin)))); };
  const high = (i: number) => lowEnd[i] > .6 && info[i].energy > .5; const lowOnly = (i: number) => lowEnd[i] < .4;
  const dropIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!high(i)) continue;
    const prevLow = i > 0 ? lowEnd[i - 1] : 0, prevE = i > 0 ? info[i - 1].energy : 0;
    if (i === 0) { set(i, "groove", "starts with the full low end and high energy", lowEnd[i] - .6); continue; }
    if (dropIdx.length && info[i].energy < info[dropIdx[dropIdx.length - 1]].energy - .2 && i - dropIdx[dropIdx.length - 1] === 1) { set(i, "post-drop", "follows a drop at a lower energy while the kick and bass carry on", .5); continue; }
    if (lowEnd[i] - prevLow > .15 || info[i].energy - prevE > .15 || !dropIdx.length) { dropIdx.push(i); set(i, "drop", `full low end (${Math.round(lowEnd[i] * 100)}% of the track's range) after ${prevLow < .4 ? "a section without it" : "a quieter part"}`, lowEnd[i] - prevLow); }
    else { dropIdx.push(i); set(i, "drop", "sustained full low end and high energy", .4); }
  }
  for (let i = 0; i < n; i++) {
    if (out[i].type !== "custom") continue;
    const next = i + 1 < n ? i + 1 : -1; const rising = segments[i].stats.tailSlope > .25 || segments[i].stats.slope > .15;
    if (next >= 0 && dropIdx.includes(next) && (rising || info[i].fluxHigh > .6) && !high(i)) { set(i, "build-up", `rises into the drop (${segments[i].stats.tailSlope.toFixed(1)} dB/bar at the end) without the full low end`, rising ? .8 : .4); continue; }
    if (i === 0) { set(i, "intro", "opening section without the full low end and energy", .6); continue; }
    if (i === n - 1 && (info[i].energy < info[Math.max(0, i - 1)].energy + .05 || lowEnd[i] < .7)) { set(i, "outro", "closing section with less energy than before", .6); continue; }
    if (i > 0 && i < n - 1 && lowOnly(i) && (dropIdx.some((d) => d < i) || dropIdx.some((d) => d > i))) { set(i, "breakdown", "the kick and bass drop out between full sections", .7 - lowEnd[i]); continue; }
    if (lowEnd[i] >= .45) { set(i, "groove", "steady section with kick and bass at a moderate level", .3); continue; }
    if (segments[i].endBar - segments[i].startBar <= 4) { set(i, "transition", "very short section", .3); continue; }
    set(i, "custom", "no rule matched clearly", 0);
  }
  if (n > 1 && out[n - 1].type === "drop" && info[n - 1].energy < .75 && !out.some((o) => o.type === "outro")) set(n - 1, "outro", "the track ends on a lower-energy full section", .3);
  return out;
}

export interface StructureResult {
  novelty: Float32Array; ssm: Float32Array; bars: number;
  phrase: PhraseEstimate; boundaries: Boundary[]; segments: Segment[]; classes: Classified[]; groups: number[];
}
export function analyseStructure(f: BeatFeatures): StructureResult {
  const m = barData(f); const n = m.bars; if (n < 4) throw new Error("This audio is too short to analyse its structure (under four bars)");
  const ssm = selfSimilarity(m); const novelty = noveltyCurve(ssm, m); const phrase = detectPhrase(novelty);
  const minBars = n >= 48 ? 4 : 2; const boundaries = pickBoundaries(novelty, phrase, minBars); const segments = makeSegments(m, boundaries, minBars);
  return { novelty, ssm, bars: n, phrase, boundaries, segments, classes: classifySegments(m, segments), groups: repetitionGroups(segments) };
}
