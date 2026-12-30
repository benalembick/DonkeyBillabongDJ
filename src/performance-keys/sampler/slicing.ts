/** Pure audio helpers: slice points, region capture and trimming. They only read the PCM they are given and always return copies. */
import { DEFAULT_PAD, emptySetup, type PadDef, type SampleData, type SamplerSetup } from "./types";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Clean a list of slice start points: 0..1, ascending, no two closer than `minGap`, always starting at 0. */
export function normaliseSlices(points: number[], minGap = 0.002): number[] {
  const sorted = [...new Set(points.filter((p) => Number.isFinite(p)).map((p) => clamp(p, 0, 0.999)))].sort((a, b) => a - b);
  if (!sorted.length || sorted[0]! > 0) sorted.unshift(0);
  const out: number[] = [];
  for (const p of sorted) if (!out.length || p - out[out.length - 1]! >= minGap) out.push(p);
  return out.slice(0, 64);
}
export function equalSlices(n: number): number[] { const c = clamp(Math.round(n), 1, 64); return Array.from({ length: c }, (_, i) => i / c); }
/** Slices of `beatsPer` beats at `bpm` over a sample that is `seconds` long. */
export function beatSlices(seconds: number, bpm: number, beatsPer: number): number[] {
  if (!(seconds > 0) || !(bpm > 20) || !(beatsPer > 0)) return [0];
  const step = ((60 / bpm) * beatsPer) / seconds; const out: number[] = [];
  for (let p = 0; p < 0.999 && out.length < 64; p += step) out.push(p);
  return normaliseSlices(out);
}
/** Slice at the strongest energy rises (onsets). Returns at most `max` points, always including 0. Returns [0] for silence. */
export function transientSlices(pcm: Float32Array, rate: number, max = 16): number[] {
  const hop = Math.max(64, Math.round(rate * 0.01)), n = Math.floor(pcm.length / hop);
  if (n < 4) return [0];
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < hop; j++) { const x = pcm[i * hop + j] ?? 0; s += x * x; } e[i] = Math.sqrt(s / hop); }
  const flux: { i: number; v: number }[] = [];
  for (let i = 2; i < n - 1; i++) { const prev = (e[i - 1]! + e[i - 2]!) / 2, v = e[i]! - prev; if (v > 0 && e[i]! >= e[i + 1]! * 0.7) flux.push({ i, v }); }
  const mean = e.reduce((a, b) => a + b, 0) / n; if (mean < 1e-5) return [0];
  const minGap = Math.round(0.06 * rate / hop);
  const picked: number[] = [];
  for (const f of [...flux].sort((a, b) => b.v - a.v)) { if (f.v < mean * 0.25) break; if (picked.every((p) => Math.abs(p - f.i) >= minGap)) picked.push(f.i); if (picked.length >= max - 1) break; }
  return normaliseSlices(picked.map((i) => Math.max(0, i - 0.5) * hop / pcm.length));
}

/** Copy a region of PCM into a new sample with 3 ms fades at the ends (so the edges never click). */
export function regionToSample(pcm: { sampleRate: number; channels: Float32Array[] }, startSec: number, durSec: number, meta: { id: string; name: string; origin: string; bpm?: number | null }): SampleData | null {
  if (!pcm.channels.length) return null;
  const total = pcm.channels[0]!.length;
  const a = clamp(Math.round(startSec * pcm.sampleRate), 0, total), b = clamp(Math.round((startSec + durSec) * pcm.sampleRate), 0, total);
  if (b - a < pcm.sampleRate * 0.02) return null;
  const fade = Math.min(Math.round(pcm.sampleRate * 0.003), Math.floor((b - a) / 4));
  const channels = pcm.channels.slice(0, 2).map((c) => { const out = c.slice(a, b); for (let i = 0; i < fade; i++) { const g = i / fade; out[i] = out[i]! * g; out[out.length - 1 - i] = out[out.length - 1 - i]! * g; } return out; });
  return { id: meta.id, name: meta.name, rate: pcm.sampleRate, channels, source: "captured", origin: meta.origin, bpm: meta.bpm ?? null };
}

/** Sample peak, to normalise a quiet capture without changing its dynamics. */
export function peakOf(d: SampleData): number { let m = 0; for (const c of d.channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]!); if (a > m) m = a; } return m; }
export function normalised(d: SampleData, target = 0.9): SampleData { const p = peakOf(d); if (p < 1e-6) return d; const g = target / p; return { ...d, channels: d.channels.map((c) => c.map((x) => x * g)) }; }
/** Mono-ise for display/analysis only. */
export function mono(d: SampleData): Float32Array { const a = d.channels[0]!; if (d.channels.length < 2) return a; const b = d.channels[1]!; const out = new Float32Array(a.length); for (let i = 0; i < a.length; i++) out[i] = (a[i]! + b[i]!) / 2; return out; }
export function waveformPeaks(d: SampleData, buckets = 120): number[] { const x = mono(d), n = Math.max(1, Math.floor(x.length / buckets)); return Array.from({ length: buckets }, (_, i) => { let m = 0; for (let j = 0; j < n; j++) m = Math.max(m, Math.abs(x[i * n + j] ?? 0)); return m; }); }

/**
 * Turn a slicer into a drum-style kit: each slice becomes a one-shot pad on its own note (non-destructive: the pads only
 * point at regions of the same sample). Slices follow the slicer's order if it has one.
 */
export function slicesToKit(slicer: SamplerSetup, id: string, name: string, firstNote = slicer.firstNote): SamplerSetup | null {
  if (!slicer.sampleId) return null;
  const pts = slicer.slices.length ? slicer.slices : [0]; const kit = emptySetup(id, name, "kit"); kit.sampleId = slicer.sampleId; kit.fold = false;
  const pads: PadDef[] = [];
  for (let k = 0; k < pts.length && k < 64; k++) {
    const i = slicer.order && Number.isInteger(slicer.order[k]) && slicer.order[k]! >= 0 && slicer.order[k]! < pts.length ? slicer.order[k]! : k;
    const from = pts[i]!, to = i + 1 < pts.length ? pts[i + 1]! : 1; if (!(to > from)) continue;
    pads.push({ ...DEFAULT_PAD, note: firstNote + k, sampleId: slicer.sampleId, gain: slicer.gain, trim: [from, to], reverse: slicer.altReverse ? i % 2 === 1 : slicer.reverse, poly: 2, label: `Slice ${k + 1}` });
  }
  kit.pads = pads; kit.remix = slicer.remix ? { ...slicer.remix } : undefined; if (!kit.remix) delete kit.remix;
  return pads.length ? kit : null;
}
/** Merge a slice boundary (0..1) into a slice list, snapping to the nearest zero crossing so the cut doesn't click. */
export function snapToZeroCrossing(pcm: Float32Array, fraction: number, rate: number, windowMs = 4): number {
  const c = Math.round(fraction * pcm.length), w = Math.round((rate * windowMs) / 1000); let best = c, bestAbs = Math.abs(pcm[c] ?? 0);
  for (let d = 1; d <= w; d++) for (const i of [c - d, c + d]) { const a = Math.abs(pcm[i] ?? 1); if (a < bestAbs) { bestAbs = a; best = i; } }
  return Math.max(0, Math.min(0.999, best / Math.max(1, pcm.length)));
}
/** Slice start points taken from a sample's own beats: a whole-beat grid from the first beat at the sample's bpm. */
export function gridSlices(seconds: number, bpm: number, beatsPer: number, firstBeatSec = 0): number[] {
  const out = beatSlices(seconds - firstBeatSec, bpm, beatsPer).map((p) => (firstBeatSec + p * (seconds - firstBeatSec)) / seconds);
  return normaliseSlices(firstBeatSec > 0.005 ? [0, ...out] : out);
}
