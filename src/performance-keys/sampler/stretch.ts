/**
 * Independent time-stretch and pitch-shift for Performance Keys samples (WP10). Offline and pure: PCM in, PCM out, so it
 * runs in the background and the results are cached as prepared variants. Nothing here touches a deck or the audio graph.
 *
 * Time-stretch is WSOLA (the same technique as the deck's key-lock worklet in audio/deck-processor.ts, which cannot be
 * imported because worklet files have no imports): Hann grains at 50 % overlap, each placed where it best continues the
 * previous one. Pitch shift = stretch by the ratio, then resample back to the original length. Vocal formant preservation
 * reuses the existing TD-PSOLA from production/vocal/psola.ts (monophonic voiced material only).
 */
import { hzToMidi, trackPitch, type PitchTrack } from "../../production/vocal/pitchTrack";
import { psolaShift } from "../../production/vocal/psola";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export type StretchQuality = "fast" | "balanced" | "high";
const QUALITY: Record<StretchQuality, { grainMs: number; searchMs: number; decim: number }> = {
  fast: { grainMs: 30, searchMs: 6, decim: 8 },
  balanced: { grainMs: 40, searchMs: 10, decim: 4 },
  high: { grainMs: 60, searchMs: 15, decim: 2 },
};

/** Catmull-Rom resample: `ratio` > 1 plays faster (shorter, higher). Output length = n / ratio. */
export function resample(x: Float32Array, ratio: number): Float32Array {
  const r = clamp(ratio, 0.05, 20); const n = Math.max(1, Math.floor(x.length / r)); const out = new Float32Array(n);
  const last = x.length - 1;
  for (let i = 0; i < n; i++) {
    const p = i * r, i1 = Math.floor(p), f = p - i1;
    const a = x[Math.max(0, i1 - 1)]!, b = x[Math.min(last, i1)]!, c = x[Math.min(last, i1 + 1)]!, d = x[Math.min(last, i1 + 2)]!;
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return out;
}

/**
 * Time-stretch without changing pitch. `stretch` = output length / input length (2 = twice as long, half speed).
 * Keeps channels phase-aligned only if the caller stretches them with the same plan: pass `plan` from a mono mix.
 */
export function wsolaStretch(x: Float32Array, rate: number, stretch: number, quality: StretchQuality = "balanced", guide?: Float32Array): Float32Array {
  const s = clamp(stretch, 0.25, 4);
  if (Math.abs(s - 1) < 1e-4 || x.length < 64) return x.slice();
  const q = QUALITY[quality];
  const N = Math.max(64, Math.round((rate * q.grainMs) / 1000) & ~1), Hs = N / 2, Ha = Hs / s, S = Math.round((rate * q.searchMs) / 1000);
  const outLen = Math.max(1, Math.round(x.length * s));
  const out = new Float32Array(outLen + N), wsum = new Float32Array(outLen + N);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / N);
  const ref = guide ?? x; // correlate on the guide (a mono mix) so every channel picks the same offsets
  let prevPos = 0; // where the previous grain was read from
  const frames = Math.ceil(outLen / Hs) + 1;
  for (let k = 0; k < frames; k++) {
    const nominal = Math.round(k * Ha);
    let pos = nominal;
    if (k > 0) {
      // Natural continuation of the previous grain: what followed it in the source.
      const target = prevPos + Hs;
      let best = -Infinity, bestPos = nominal;
      const lo = Math.max(0, nominal - S), hi = Math.min(ref.length - N, nominal + S);
      for (let cand = lo; cand <= hi; cand += 1) {
        let c = 0, e = 1e-9;
        for (let i = 0; i < Hs; i += q.decim) { const a = ref[target + i] ?? 0, b = ref[cand + i] ?? 0; c += a * b; e += b * b; }
        const score = c / Math.sqrt(e);
        if (score > best) { best = score; bestPos = cand; }
      }
      pos = bestPos;
    }
    const o = k * Hs;
    for (let i = 0; i < N; i++) {
      const dst = o + i; if (dst >= out.length) break;
      const v = x[pos + i] ?? 0; out[dst] += v * win[i]!; wsum[dst] += win[i]!;
    }
    prevPos = pos;
  }
  const res = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) res[i] = wsum[i]! > 0.02 ? out[i]! / wsum[i]! : 0;
  return res;
}

const monoMix = (ch: Float32Array[]): Float32Array => { if (ch.length < 2) return ch[0]!; const a = ch[0]!, b = ch[1]!, o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = (a[i]! + b[i]!) / 2; return o; };

export interface ProcessOpts {
  /** Pitch change in semitones (fractional allowed), independent of duration. */
  semis: number;
  /** Duration multiplier: output length / input length. 1 = unchanged. Independent of pitch. */
  stretch: number;
  quality?: StretchQuality;
  /** Keep the vocal formants where they were (voiced monophonic audio only). */
  formant?: boolean;
}
/** Pure pitch + tempo change of stereo PCM, both independent. Does not preserve formants (they move with the pitch). */
export function processChannels(channels: Float32Array[], rate: number, o: ProcessOpts): Float32Array[] {
  const r = Math.pow(2, o.semis / 12), q = o.quality ?? "balanced";
  const guide = monoMix(channels);
  return channels.map((c) => {
    // Pitch up by r at the same duration: stretch by r·stretch (pitch unchanged), then read r× faster.
    const stretched = wsolaStretch(c, rate, r * o.stretch, q, wsolaStretchGuide(guide, r * o.stretch, c));
    return Math.abs(r - 1) < 1e-6 ? stretched : resample(stretched, r);
  });
}
// The guide is only valid when the stretch plan is the source's own timeline, which it always is: same length as `c`.
const wsolaStretchGuide = (guide: Float32Array, _s: number, c: Float32Array): Float32Array | undefined => (guide.length === c.length ? guide : undefined);

/**
 * Formant-preserving variant: pitch with PSOLA (grains keep their spectral envelope), then WSOLA for tempo.
 * Needs a pitch track of the mono mix; pass one in to avoid tracking twice. Material with no voiced frames is returned
 * as a plain pitch shift and `voicedFraction` says so.
 */
export async function processFormant(channels: Float32Array[], rate: number, o: ProcessOpts, track?: PitchTrack): Promise<{ channels: Float32Array[]; voicedFraction: number }> {
  const mono = monoMix(channels);
  const t = track ?? (await trackPitch(mono, rate));
  let voiced = 0; for (let i = 0; i < t.f0.length; i++) if (t.f0[i]! > 0) voiced++;
  const voicedFraction = t.f0.length ? voiced / t.f0.length : 0;
  if (voicedFraction < 0.2) return { channels: processChannels(channels, rate, o), voicedFraction };
  const cents = new Float32Array(t.f0.length).fill(o.semis * 100);
  const shifted = Math.abs(o.semis) < 1e-6 ? channels : channels.map((c) => psolaShift(c, rate, t, cents, { formant: true }));
  const q = o.quality ?? "balanced"; const guide = monoMix(shifted);
  return { channels: shifted.map((c) => wsolaStretch(c, rate, o.stretch, q, guide)), voicedFraction };
}

/** Root-note detection: the median voiced pitch, with a confidence from how much of the sample is clearly pitched. */
export interface RootGuess { midi: number; note: number; cents: number; confidence: number; voicedFraction: number }
export async function detectRoot(channels: Float32Array[], rate: number): Promise<RootGuess | null> {
  const t = await trackPitch(monoMix(channels), rate, { minHz: 40, maxHz: 1500 });
  const vals: number[] = []; let clar = 0;
  for (let i = 0; i < t.f0.length; i++) if (t.f0[i]! > 0 && t.clarity[i]! > 0.6) { vals.push(t.f0[i]!); clar += t.clarity[i]!; }
  if (vals.length < 3) return null;
  vals.sort((a, b) => a - b);
  const midi = vals[Math.floor(vals.length / 2)]!;
  // Spread of the voiced frames around the median: a held note is tight, a melody or noise is wide.
  const dev = vals.reduce((a, v) => a + Math.min(12, Math.abs(v - midi)), 0) / vals.length;
  const voicedFraction = vals.length / Math.max(1, t.f0.length);
  const confidence = clamp((clar / vals.length) * Math.min(1, voicedFraction * 2) * (1 - Math.min(1, dev / 3)), 0, 1);
  const note = Math.round(midi);
  return { midi, note, cents: Math.round((midi - note) * 100), confidence, voicedFraction };
}
export { hzToMidi };

/** Cache of prepared variants, bounded by total bytes (least recently used goes first). */
export class VariantCache {
  private m = new Map<string, Float32Array[]>();
  private bytes = 0;
  constructor(private readonly maxBytes = 96 * 1024 * 1024) {}
  static key(id: string, semis: number, stretch: number, formant: boolean, quality: string): string { return `${id}|${semis.toFixed(3)}|${stretch.toFixed(4)}|${formant ? "f" : "-"}|${quality}`; }
  get(k: string): Float32Array[] | null { const v = this.m.get(k); if (!v) return null; this.m.delete(k); this.m.set(k, v); return v; }
  has(k: string): boolean { return this.m.has(k); }
  set(k: string, v: Float32Array[]): void {
    const old = this.m.get(k); if (old) this.bytes -= old.reduce((a, c) => a + c.byteLength, 0);
    this.m.set(k, v); this.bytes += v.reduce((a, c) => a + c.byteLength, 0);
    while (this.bytes > this.maxBytes && this.m.size > 1) { const first = this.m.keys().next().value as string; const f = this.m.get(first)!; this.bytes -= f.reduce((a, c) => a + c.byteLength, 0); this.m.delete(first); }
  }
  drop(id: string): void { for (const k of [...this.m.keys()]) if (k.startsWith(`${id}|`)) { this.bytes -= this.m.get(k)!.reduce((a, c) => a + c.byteLength, 0); this.m.delete(k); } }
  clear(): void { this.m.clear(); this.bytes = 0; }
  get size(): number { return this.m.size; }
  get usedBytes(): number { return this.bytes; }
}
