/**
 * Musical key estimate from the whole track (runs in the analysis worker; pure so it can be unit-tested).
 *
 *  - Downsample to about 11 kHz and take overlapping long FFT frames (~1.4 Hz per bin), so bass notes
 *    a semitone apart are told apart.
 *  - Keep only spectral peaks (55 Hz–2 kHz): drums are mostly broadband and largely drop out.
 *  - Measure how far the recording sits from A = 440 Hz (tape and vinyl sources often do) and fold the
 *    peaks into 12 pitch classes relative to that, with the bass counted extra.
 *  - Correlate with major/minor key profiles suited to pop and dance music.
 */
import { fft, KEY_NAMES } from "../production/vocal/scales";

export interface KeyEstimate { key: string | null; confidence: number }

const TARGET_RATE = 11025;
const FRAME = 8192;
const HOP = FRAME / 2;
const MIN_HZ = 55;
const MAX_HZ = 2000;
const BASS_HZ = 250;
const BASS_WEIGHT = 0.5;
/** Below this correlation, or this variation between pitch classes, there is no key to report. */
const MIN_CORRELATION = 0.5;
const MIN_SPREAD = 0.12;

// Sha'ath (KeyFinder) profiles, index 0 = tonic.
const MAJOR = [6.6, 2.0, 3.5, 2.3, 4.6, 4.0, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4];
const MINOR = [6.5, 2.7, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4.0, 2.7, 4.3, 3.2];

interface Peak { midi: number; weight: number; bass: boolean; frame: number }

export function detectKey(channels: Float32Array[], sampleRate: number): KeyEstimate {
  const unknown: KeyEstimate = { key: null, confidence: 0 };
  const left = channels[0];
  if (!left || left.length < sampleRate * 8) return unknown;
  const { data, rate } = downsample(left, channels[1] ?? left, sampleRate);
  const peaks = spectralPeaks(data, rate);
  if (!peaks.length) return unknown;

  // Tuning: weighted circular mean of each peak's distance from the nearest equal-tempered semitone.
  let x = 0, y = 0;
  for (const p of peaks) { x += p.weight * Math.cos(2 * Math.PI * p.midi); y += p.weight * Math.sin(2 * Math.PI * p.midi); }
  const tuning = Math.atan2(y, x) / (2 * Math.PI);

  const chroma = new Array<number>(12).fill(0);
  for (const p of peaks) {
    const pc = ((Math.round(p.midi - tuning) % 12) + 12) % 12;
    chroma[pc] += p.weight * (p.bass ? 1 + BASS_WEIGHT : 1);
  }
  const mean = chroma.reduce((s, v) => s + v, 0) / 12;
  const spread = Math.sqrt(chroma.reduce((s, v) => s + (v - mean) ** 2, 0) / 12);
  if (!mean || spread / mean < MIN_SPREAD) return unknown;

  const ranked: { key: string; r: number }[] = [];
  for (let root = 0; root < 12; root++) {
    for (const [profile, suffix] of [[MAJOR, ""], [MINOR, "m"]] as const) {
      ranked.push({ key: `${KEY_NAMES[root]}${suffix}`, r: correlation(chroma, profile, root) });
    }
  }
  ranked.sort((a, b) => b.r - a.r);
  const best = ranked[0];
  if (best.r < MIN_CORRELATION) return unknown;
  // Mostly the lead over the runner-up, plus a little for how well the best key fits at all.
  const confidence = Math.max(0, Math.min(1, (best.r - ranked[1].r) * 4 + (best.r - MIN_CORRELATION) * 0.8));
  return { key: best.key, confidence };
}

/** Mono mix, decimated with a triangular low-pass so high content doesn't fold into the analysed band. */
function downsample(left: Float32Array, right: Float32Array, sampleRate: number): { data: Float32Array; rate: number } {
  const step = Math.max(1, Math.floor(sampleRate / TARGET_RATE));
  const out = new Float32Array(Math.floor(left.length / step));
  for (let i = 0; i < out.length; i++) {
    const centre = i * step;
    let sum = 0, total = 0;
    for (let k = -step + 1; k < step; k++) {
      const j = centre + k;
      if (j < 0 || j >= left.length) continue;
      const w = step - Math.abs(k);
      sum += (left[j] + right[j]) * 0.5 * w;
      total += w;
    }
    out[i] = total ? sum / total : 0;
  }
  return { data: out, rate: sampleRate / step };
}

/** Local maxima of each frame's magnitude spectrum, weighted so every audible frame counts about equally. */
function spectralPeaks(data: Float32Array, rate: number): Peak[] {
  const re = new Float32Array(FRAME), im = new Float32Array(FRAME), mag = new Float32Array(FRAME / 2);
  const window = Float32Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
  const lo = Math.max(1, Math.ceil((MIN_HZ * FRAME) / rate)), hi = Math.min(FRAME / 2 - 2, Math.floor((MAX_HZ * FRAME) / rate));
  const peaks: Peak[] = [];
  for (let at = 0, frame = 0; at + FRAME <= data.length; at += HOP, frame++) {
    for (let i = 0; i < FRAME; i++) { re[i] = data[at + i] * window[i]; im[i] = 0; }
    fft(re, im);
    let max = 0;
    for (let k = lo - 1; k <= hi + 1; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > max) max = mag[k]; }
    if (max < 1) continue; // silence
    const found: Peak[] = [];
    let total = 0;
    for (let k = lo; k <= hi; k++) {
      const m = mag[k];
      if (m < max * 0.05 || m <= mag[k - 1] || m < mag[k + 1]) continue;
      // Parabolic interpolation between bins for the true peak frequency.
      const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(m), c = Math.log(mag[k + 1] + 1e-9);
      const d = a - 2 * b + c;
      const hz = ((k + (d ? (0.5 * (a - c)) / d : 0)) * rate) / FRAME;
      const weight = Math.sqrt(m);
      total += weight;
      found.push({ midi: 69 + 12 * Math.log2(hz / 440), weight, bass: hz < BASS_HZ, frame });
    }
    for (const p of found) { p.weight /= total; peaks.push(p); }
  }
  return peaks;
}

/** Pearson correlation of the chroma with a key profile rotated to `root`. */
function correlation(chroma: number[], profile: number[], root: number): number {
  const ma = chroma.reduce((s, v) => s + v, 0) / 12, mb = profile.reduce((s, v) => s + v, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const a = chroma[i] - ma, b = profile[(i - root + 12) % 12] - mb;
    n += a * b; da += a * a; db += b * b;
  }
  return da && db ? n / Math.sqrt(da * db) : 0;
}
