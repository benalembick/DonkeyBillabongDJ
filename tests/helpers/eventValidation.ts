/**
 * Musical event validation helpers (Phase L4 §45 → Phase L5 §7). Arrangements are composed from the repository's
 * example sample pack (synthesised material — NOT real music), turned into the spectra the Web Audio AnalyserNode
 * would report (2048-point Blackman window, smoothing 0, 40 Hz frames) and played through MusicAnalysis exactly as
 * the app does. The user's music library is never read.
 */
import { decodePack } from "../drums-helpers";
import { MusicAnalysis } from "../../src/lighting/intelligence/MusicAnalysis";
import { defaultIntelligence } from "../../src/lighting/intelligence/config";
import type { MusicEvent } from "../../src/lighting/intelligence/types";
import type { AnalysedSection } from "../../src/lighting/intelligence/structure";
import { deckSnap, fakePorts, timingAt } from "./musicPorts";

export const RATE = 44100;
export const FFT = 2048;
export const DT = 1 / 40;

export const pack = {
  drums: decodePack("11_DrumLoop_120BPM_1Bar.mp3"),
  melodic: decodePack("12_MelodicLoop_Am_120BPM_2Bar.mp3"),
  bass: decodePack("06_Bass_C2.mp3"),
  stab: decodePack("07_Synth_Stab_Am.mp3"),
  vocal: decodePack("08_VocalStyle_Chop_Ah.mp3"),
  riser: decodePack("09_FX_Riser_2s.mp3"),
  impact: decodePack("10_FX_Impact.mp3"),
  hat: decodePack("03_HiHat_Closed.mp3"),
};
export const packAvailable = Object.values(pack).every(Boolean);
export type Pack = Record<keyof typeof pack, Float32Array>;

export const db = (d: number) => Math.pow(10, d / 20);

/** A composition buffer with put / loop helpers (seconds). */
export function canvas(seconds: number) {
  const out = new Float32Array(Math.round(seconds * RATE));
  const put = (src: Float32Array, at: number, gain: number | ((t: number) => number), maxS = Infinity) => {
    const o = Math.round(at * RATE);
    const n = Math.min(src.length, Math.round(maxS * RATE), out.length - o);
    for (let i = 0; i < n; i++) out[o + i] += src[i] * (typeof gain === "number" ? gain : gain(at + i / RATE));
  };
  const loop = (src: Float32Array, from: number, to: number, every: number, gain: number | ((t: number) => number)) => {
    for (let t = from; t < to - 1e-6; t += every) put(src, t, gain, Math.min(every, to - t));
  };
  /** Deterministic white noise (LCG) at a dBFS RMS level. */
  const noise = (from: number, to: number, levelDb: number) => {
    let seed = 12345;
    const a = db(levelDb) * Math.sqrt(3);
    for (let i = Math.round(from * RATE); i < Math.min(out.length, Math.round(to * RATE)); i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      out[i] += a * ((seed / 0xffffffff) * 2 - 1);
    }
  };
  return { out, put, loop, noise };
}

/** Time-warp a buffer: `rateAt(t)` is the playback-rate at output time t (1 = unchanged; pitch follows, like vinyl). */
export function warp(src: Float32Array, rateAt: (t: number) => number): { out: Float32Array; map: (srcT: number) => number } {
  const outs: number[] = [];
  const srcAtOut: number[] = [];
  let pos = 0;
  let t = 0;
  while (pos < src.length - 1) {
    const i = Math.floor(pos);
    const f = pos - i;
    outs.push(src[i] * (1 - f) + src[i + 1] * f);
    srcAtOut.push(pos / RATE);
    pos += rateAt(t);
    t += 1 / RATE;
  }
  const out = Float32Array.from(outs);
  // Source time → output time (for moving annotations).
  const map = (srcT: number) => {
    let lo = 0;
    let hi = srcAtOut.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (srcAtOut[m] < srcT) lo = m + 1;
      else hi = m;
    }
    return lo / RATE;
  };
  return { out, map };
}

/** In-place radix-2 FFT (re / im). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
  }
}

const BLACKMAN = Float64Array.from({ length: FFT }, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / FFT) + 0.08 * Math.cos((4 * Math.PI * i) / FFT));

/** What the AnalyserNode reports for the 2048 samples ending at `t` (smoothing 0): dB per bin, plus the RMS. */
export function spectrumAt(pcm: Float32Array, t: number) {
  const end = Math.round(t * RATE);
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  let sq = 0;
  for (let i = 0; i < FFT; i++) {
    const x = pcm[end - FFT + i] ?? 0;
    sq += x * x;
    re[i] = x * BLACKMAN[i];
  }
  fft(re, im);
  const out = new Float32Array(FFT / 2);
  for (let k = 0; k < FFT / 2; k++) {
    const mag = Math.hypot(re[k], im[k]) / FFT;
    out[k] = mag > 1e-6 ? Math.max(-120, 20 * Math.log10(mag)) : -120;
  }
  return { db: out, binHz: RATE / FFT, rms: Math.sqrt(sq / FFT) };
}

export type Spectra = { t: number; s: ReturnType<typeof spectrumAt> }[];
const cache = new WeakMap<Float32Array, Spectra>();
/** The 40 Hz spectra of a buffer, computed once per buffer. */
export function spectra(pcm: Float32Array): Spectra {
  let s = cache.get(pcm);
  if (!s) {
    s = [];
    for (let t = DT; t < pcm.length / RATE; t += DT) s.push({ t, s: spectrumAt(pcm, t) });
    cache.set(pcm, s);
  }
  return s;
}

export interface Seen {
  t: number;
  e: MusicEvent;
}
export interface Run {
  events: Seen[];
  candidates: Seen[];
  levels: { t: number; signal: boolean; level: string }[];
}

/** Play a buffer through the analysis (`known` = analysed sections → the anticipating path). */
export function analyse(pcm: Float32Array, known: AnalysedSection[] | null, bpm = 120, cfg = defaultIntelligence()): Run {
  const ports = fakePorts();
  ports.state.decks[0] = deckSnap({ playing: true, position: 0, duration: pcm.length / RATE });
  ports.state.sections[0] = known;
  ports.state.timing = timingAt(0, 0, bpm);
  const a = new MusicAnalysis(ports);
  const events: Seen[] = [];
  const candidates: Seen[] = [];
  const levels: Run["levels"] = [];
  let now = 0;
  for (const { t, s } of spectra(pcm)) {
    ports.state.spectra.set("master", s);
    ports.state.spectra.set(0, s);
    ports.advance(DT);
    now += DT * 1000;
    const f = a.update(now, DT, cfg);
    for (const e of f.events) if (e.type !== "phrase") events.push({ t, e });
    for (const e of f.candidates ?? []) candidates.push({ t, e });
    levels.push({ t, signal: f.signal, level: f.energy.level });
  }
  return { events, candidates, levels };
}

export interface Expected {
  type: MusicEvent["type"];
  at: number;
  /** Seconds in which an after-the-fact detection counts. */
  window: [number, number];
  note: string;
}

export interface Score {
  rows: (Expected & { hit: Seen | undefined })[];
  falses: Seen[];
  correct: number;
  missed: number;
  precision: number;
  recall: number;
  /** Mean detection delay of the hits (s). */
  meanDelay: number | null;
  meanConfidence: number | null;
}

export function score(expected: Expected[], events: Seen[]): Score {
  const used = new Set<Seen>();
  const rows = expected.map((x) => {
    const hit = events.find((s) => !used.has(s) && s.e.type === x.type && s.t >= x.window[0] - 0.5 && s.t <= x.window[1]);
    if (hit) used.add(hit);
    return { ...x, hit };
  });
  const falses = events.filter((s) => !used.has(s));
  const hits = rows.filter((r) => r.hit);
  const correct = hits.length;
  return {
    rows,
    falses,
    correct,
    missed: rows.length - correct,
    precision: events.length ? correct / events.length : 1,
    recall: rows.length ? correct / rows.length : 1,
    meanDelay: hits.length ? hits.reduce((n, r) => n + (r.hit!.t - r.at), 0) / hits.length : null,
    meanConfidence: hits.length ? hits.reduce((n, r) => n + r.hit!.e.confidence, 0) / hits.length : null,
  };
}

export const fmt = (s: Seen) => `${s.e.type} @ ${s.t.toFixed(2)} s (${s.e.tier ?? s.e.timing}, conf ${s.e.confidence.toFixed(2)})`;

export function report(name: string, sc: Score, candidates: Seen[]): string {
  return [
    `${name}:`,
    ...sc.rows.map((r) => (r.hit ? `  ✓ ${r.type} (${r.note}) expected ${r.at.toFixed(1)}s → ${fmt(r.hit)}, delay +${(r.hit.t - r.at).toFixed(2)} s` : `  ✗ MISSED ${r.type} (${r.note}) expected ${r.at.toFixed(1)}s`)),
    `  false / unannotated: ${sc.falses.length ? sc.falses.map(fmt).join("; ") : "none"}`,
    `  candidates (below threshold, not acted on): ${candidates.length ? candidates.map(fmt).join("; ") : "none"}`,
    `  correct ${sc.correct}/${sc.rows.length} · missed ${sc.missed} · false ${sc.falses.length} · precision ${(sc.precision * 100).toFixed(0)} % · recall ${(sc.recall * 100).toFixed(0)} % · mean delay ${sc.meanDelay === null ? "—" : `${sc.meanDelay.toFixed(2)} s`} · mean confidence ${sc.meanConfidence === null ? "—" : sc.meanConfidence.toFixed(2)}`,
  ].join("\n");
}

// ───────────── arrangements ─────────────

const BAR = 2; // 120 BPM

/** A — the original L4 §45 arrangement (116 s). The TUNING set for the L5 rules. */
export const A_SECTIONS = [
  { label: "Quiet intro", kind: "intro", start: 0, end: 16 },
  { label: "Gradual build", kind: "build", start: 16, end: 32 },
  { label: "Drop", kind: "drop", start: 32, end: 56 },
  { label: "Breakdown", kind: "breakdown", start: 56, end: 72 },
  { label: "Vocal-dominant", kind: "breakdown", start: 72, end: 80 },
  { label: "Drop 2 (abrupt)", kind: "drop", start: 80, end: 96 },
  { label: "Silence", kind: "silence", start: 96, end: 100 },
  { label: "Instrumental, variable energy", kind: "verse", start: 100, end: 116 },
];
export const A_EXPECTED: Expected[] = [
  { type: "build", at: 16, window: [16, 32], note: "energy rising through the build" },
  { type: "drop", at: 32, window: [32, 32 + 4 * BAR], note: "bass + full drums return" },
  { type: "breakdown", at: 56, window: [56, 56 + 6 * BAR], note: "drums and bass stop" },
  { type: "drop", at: 80, window: [80, 80 + 4 * BAR], note: "abrupt return of the full mix" },
];
export function composeA(p: Pack): Float32Array {
  const { out, put, loop } = canvas(116);
  loop(p.melodic, 0, 56, 2 * BAR, db(-18));
  loop(p.drums, 16, 32, BAR, (t) => db(-30 + (24 * (t - 16)) / 16));
  put(p.riser, 30, db(-6));
  put(p.impact, 32, db(-3));
  loop(p.drums, 32, 56, BAR, 1);
  loop(p.bass, 32, 56, BAR / 4, db(-2));
  loop(p.stab, 32 + BAR / 8, 56, BAR / 2, db(-10));
  loop(p.melodic, 56, 72, 2 * BAR, db(-10));
  loop(p.vocal, 60, 72, BAR, db(-8));
  loop(p.vocal, 72, 80, BAR / 2, db(-2));
  loop(p.hat, 72, 80, BAR / 4, db(-24));
  loop(p.drums, 80, 96, BAR, 1);
  loop(p.bass, 80, 96, BAR / 4, db(-2));
  loop(p.melodic, 80, 96, 2 * BAR, db(-10));
  loop(p.melodic, 100, 116, 2 * BAR, db(-10));
  loop(p.drums, 100, 116, BAR, (t) => db(Math.floor((t - 100) / (2 * BAR)) % 2 ? -4 : -16));
  return out;
}

/**
 * B — HELD-OUT (written before the L5 rules were tuned; never used for tuning). 128 BPM (the 120 BPM render is
 * sped up 6.7 %, vinyl-style). Background hiss, a drum-only passage, bass removal with drums kept, vocal-only, a
 * 2-second gap and an abrupt change to a quiet second "track".
 */
export const B_SPEED = 128 / 120;
const bT = (t: number) => t / B_SPEED;
export const B_EXPECTED: Expected[] = [
  { type: "drop", at: bT(24), window: [bT(24), bT(24 + 4 * BAR)], note: "bass + stabs join the drums" },
  { type: "breakdown", at: bT(40), window: [bT(40), bT(48)], note: "bass removed, drums kept" },
  { type: "drop", at: bT(48), window: [bT(48), bT(48 + 4 * BAR)], note: "bass back" },
  { type: "breakdown", at: bT(64), window: [bT(64), bT(72)], note: "vocal-only passage" },
];
export const B_QUIET: [number, number][] = [
  [0, bT(8)], // hiss only: nothing may fire
  [bT(74), bT(96)], // the quiet second track: no drop / breakdown
];
export function composeB(p: Pack): Float32Array {
  const { out, loop, noise } = canvas(96);
  noise(0, 72, -58);
  loop(p.drums, 8, 64, BAR, db(-4));
  loop(p.bass, 24, 40, BAR / 4, db(-2));
  loop(p.stab, 24 + BAR / 8, 40, BAR / 2, db(-10));
  loop(p.bass, 48, 64, BAR / 4, db(-2));
  loop(p.stab, 48 + BAR / 8, 64, BAR / 2, db(-10));
  loop(p.vocal, 64, 72, BAR / 2, db(-4));
  // 72–74: gap. 74–96: a quieter, different "track" (melodic + hats, no bass).
  loop(p.melodic, 74, 96, 2 * BAR, db(-20));
  loop(p.hat, 74, 96, BAR / 4, db(-30));
  return warp(out, () => B_SPEED).out;
}

/**
 * C — HELD-OUT. One arrangement (intro · build with riser · drop · breakdown · drop · outro) rendered as variants:
 * normal, loud and heavily compressed, quiet (−24 dB), variable tempo (±8 %), and with a crossfader dip and a
 * one-bar bass-stem mute inside the drops (neither may read as a breakdown).
 */
export const C_EXPECTED: Expected[] = [
  { type: "build", at: 16, window: [16, 32], note: "drums and hats ramp up, riser" },
  { type: "drop", at: 32, window: [32, 32 + 4 * BAR], note: "full mix" },
  { type: "breakdown", at: 48, window: [48, 48 + 6 * BAR], note: "melodic + vocal only" },
  { type: "drop", at: 64, window: [64, 64 + 4 * BAR], note: "full mix again" },
];
export type CVariant = "normal" | "compressed" | "quiet" | "tempo" | "crossfader";
export function composeC(p: Pack, v: CVariant): { pcm: Float32Array; expected: Expected[]; quiet: [number, number][] } {
  const { out, put, loop } = canvas(88);
  const xf = v === "crossfader" ? (t: number) => (t > 36 && t < 44 ? 0.25 + 0.75 * Math.abs(t - 40) / 4 : 1) : () => 1;
  const bassMute = v === "crossfader" ? (t: number) => (t >= 70 && t < 72 ? 0 : 1) : () => 1;
  loop(p.melodic, 0, 88, 2 * BAR, (t) => db(t < 48 ? -14 : -10) * xf(t) * (t > 80 ? Math.max(0, 1 - (t - 80) / 8) : 1));
  loop(p.drums, 16, 32, BAR, (t) => db(-28 + (22 * (t - 16)) / 16));
  loop(p.hat, 20, 32, BAR / 4, (t) => db(-34 + (16 * (t - 20)) / 12));
  put(p.riser, 28, db(-8));
  put(p.riser, 30, db(-4));
  put(p.impact, 32, db(-4));
  loop(p.drums, 32, 48, BAR, (t) => xf(t));
  loop(p.bass, 32, 48, BAR / 4, (t) => db(-3) * xf(t));
  loop(p.stab, 32 + BAR / 8, 48, BAR / 2, (t) => db(-12) * xf(t));
  loop(p.vocal, 52, 64, BAR, db(-6));
  loop(p.drums, 64, 80, BAR, 1);
  loop(p.bass, 64, 80, BAR / 4, (t) => db(-3) * bassMute(t));
  loop(p.stab, 64 + BAR / 8, 80, BAR / 2, db(-12));
  let pcm: Float32Array = out;
  let expected = C_EXPECTED;
  let quiet: [number, number][] = v === "crossfader" ? [[36, 47], [68, 79]] : [];
  if (v === "compressed") pcm = Float32Array.from(out, (x) => (0.9 * Math.tanh(4 * x)) / Math.tanh(4));
  if (v === "quiet") pcm = Float32Array.from(out, (x) => x * db(-24));
  if (v === "tempo") {
    const w = warp(out, (t) => 0.92 + (0.16 * t) / 88);
    pcm = w.out;
    expected = C_EXPECTED.map((x) => ({ ...x, at: w.map(x.at), window: [w.map(x.window[0]), w.map(x.window[1])] as [number, number] }));
    quiet = [];
  }
  return { pcm, expected, quiet };
}
