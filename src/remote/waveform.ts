/**
 * Remote waveform payload (R3A). Pure encode/decode shared by the host renderer, the phone and tests.
 *
 * The data is NOT analysed here: it is the host's existing 3-band analysis (low / mid / high peaks per frame, see
 * src/analysis/analyzeTrack.ts) repacked into a compact, immutable, content-addressed binary the phone can cache.
 * No audio is ever sent, no image is rendered on the host, and no second analysis engine exists.
 *
 *   "DBW1" u8 version u8 flags u16 0
 *   f32 duration  f32 detailFps  u32 detailFrames  u32 overviewBuckets  f32 scale  u32 sectionsJsonBytes
 *   u8 overview low[ob] mid[ob] high[ob]  ·  u8 detail low[df] mid[df] high[df]  ·  utf-8 JSON sections
 *
 * Values are 8-bit square-root companded against the loudest point of the track (`scale`), the same convention as the
 * host's own waveform cache, so quiet passages keep resolution. The revision is an FNV-1a hash of the payload, so
 * identical analyses share a cache entry and any re-analysis invalidates it.
 */

export const WAVE_FORMAT = 1;
export const WAVE_MAGIC = "DBW1";
/** Detail resolution sent to phones (frames per second of track time). The host analyses at 150 fps; half is plenty for a phone. */
export const WAVE_DETAIL_FPS = 75;
export const WAVE_OVERVIEW_BUCKETS = 480;
/** Hard ceilings so a hostile or corrupt payload cannot make the phone allocate without bound. */
export const WAVE_MAX_FRAMES = 75 * 60 * 60 * 3; // 3 hours at 75 fps
const HEADER = 32;

export interface WaveSection { kind: string; start: number; end: number; confidence: number }
/** Analysis fields the encoder needs (a subset of TrackAnalysis, so tests need no audio). */
export interface WaveSource {
  fps: number;
  low: ArrayLike<number>;
  mid: ArrayLike<number>;
  high: ArrayLike<number>;
  sections?: { kind: string; start: number; end: number; confidence: number }[];
}
export interface EncodedWave { rev: string; bytes: Uint8Array; frames: number; duration: number }

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export function fnv1a(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** Repack host analysis into the wire format. `duration` is the deck's track length in seconds. */
export function encodeWaveform(src: WaveSource, duration: number): EncodedWave | null {
  const n = Math.min(src.low.length, src.mid.length, src.high.length);
  if (!n || !(src.fps > 0) || !(duration > 0)) return null;
  const step = Math.max(1, Math.round(src.fps / WAVE_DETAIL_FPS));
  const df = Math.ceil(n / step);
  const fps = src.fps / step;
  const lows = new Float32Array(df), mids = new Float32Array(df), highs = new Float32Array(df);
  let scale = 0;
  for (let i = 0; i < df; i++) {
    let a = 0, b = 0, c = 0;
    for (let k = i * step; k < Math.min(n, (i + 1) * step); k++) { if (src.low[k] > a) a = src.low[k]; if (src.mid[k] > b) b = src.mid[k]; if (src.high[k] > c) c = src.high[k]; }
    lows[i] = a; mids[i] = b; highs[i] = c;
    const m = Math.max(a, b, c); if (m > scale) scale = m;
  }
  if (!(scale > 0)) scale = 1;
  const ob = Math.min(WAVE_OVERVIEW_BUCKETS, df);
  const sections = (src.sections ?? []).slice(0, 64).map((s) => ({ k: String(s.kind).slice(0, 16), s: Math.round(s.start * 100) / 100, e: Math.round(s.end * 100) / 100, c: Math.round(clamp01(s.confidence) * 100) / 100 }));
  const json = new TextEncoder().encode(JSON.stringify(sections));
  const out = new Uint8Array(HEADER + ob * 3 + df * 3 + json.length);
  const v = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = WAVE_MAGIC.charCodeAt(i);
  out[4] = WAVE_FORMAT; out[5] = 1;
  v.setFloat32(8, duration, true); v.setFloat32(12, fps, true); v.setUint32(16, df, true); v.setUint32(20, ob, true); v.setFloat32(24, scale, true); v.setUint32(28, json.length, true);
  const q = (x: number) => Math.round(Math.sqrt(clamp01(x / scale)) * 255);
  let o = HEADER;
  for (const arr of [lows, mids, highs]) for (let b = 0; b < ob; b++) {
    const s = Math.floor((b * df) / ob), e = Math.max(s + 1, Math.floor(((b + 1) * df) / ob));
    let m = 0; for (let k = s; k < e && k < df; k++) if (arr[k] > m) m = arr[k];
    out[o++] = q(m);
  }
  for (const arr of [lows, mids, highs]) for (let i = 0; i < df; i++) out[o++] = q(arr[i]);
  out.set(json, o);
  return { rev: fnv1a(out), bytes: out, frames: df, duration };
}

export interface WaveLevel { low: Uint8Array; mid: Uint8Array; high: Uint8Array; /** Seconds of track time per sample. */ dt: number }
export interface DecodedWave {
  duration: number;
  /** Largest sample value mapped to 1 (the track's loudest point). */
  scale: number;
  overview: WaveLevel;
  /** Max-pyramid of the detail data: levels[0] is full detail, each next level halves it. Built on the phone, not sent. */
  levels: WaveLevel[];
  sections: WaveSection[];
  bytes: number;
}

/** Strict decode; returns null for anything malformed (the phone then falls back to the progress bar). */
export function decodeWaveform(buf: ArrayBuffer | Uint8Array): DecodedWave | null {
  try {
    const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u.length < HEADER) return null;
    for (let i = 0; i < 4; i++) if (u[i] !== WAVE_MAGIC.charCodeAt(i)) return null;
    if (u[4] !== WAVE_FORMAT) return null;
    const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
    const duration = v.getFloat32(8, true), fps = v.getFloat32(12, true), df = v.getUint32(16, true), ob = v.getUint32(20, true), scale = v.getFloat32(24, true), jl = v.getUint32(28, true);
    if (!(duration > 0) || !(fps > 0) || !df || df > WAVE_MAX_FRAMES || !ob || ob > df || !(scale > 0)) return null;
    if (u.length !== HEADER + ob * 3 + df * 3 + jl) return null;
    let o = HEADER;
    const take = (n: number) => { const a = u.slice(o, o + n); o += n; return a; };
    const overview: WaveLevel = { low: take(ob), mid: take(ob), high: take(ob), dt: duration / ob };
    const base: WaveLevel = { low: take(df), mid: take(df), high: take(df), dt: 1 / fps };
    let sections: WaveSection[] = [];
    try {
      const raw = JSON.parse(new TextDecoder().decode(u.subarray(o, o + jl))) as { k: string; s: number; e: number; c: number }[];
      if (Array.isArray(raw)) sections = raw.filter((s) => s && Number.isFinite(s.s) && Number.isFinite(s.e) && s.e > s.s).slice(0, 64).map((s) => ({ kind: String(s.k).slice(0, 16), start: s.s, end: s.e, confidence: clamp01(Number(s.c) || 0) }));
    } catch { /* sections are optional */ }
    return { duration, scale, overview, levels: pyramid(base), sections, bytes: u.length };
  } catch { return null; }
}

function pyramid(base: WaveLevel): WaveLevel[] {
  const levels = [base];
  let cur = base;
  while (cur.low.length > 64 && levels.length < 12) {
    const n = Math.ceil(cur.low.length / 2);
    const next: WaveLevel = { low: new Uint8Array(n), mid: new Uint8Array(n), high: new Uint8Array(n), dt: cur.dt * 2 };
    for (const k of ["low", "mid", "high"] as const) {
      const s = cur[k], d = next[k];
      for (let i = 0; i < n; i++) { const a = s[2 * i], b = 2 * i + 1 < s.length ? s[2 * i + 1] : 0; d[i] = a > b ? a : b; }
    }
    levels.push(next); cur = next;
  }
  return levels;
}

/** Companded byte → 0..1 relative to the track's loudest point (undoes the square-root companding). */
const LUT = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) t[i] = (i / 255) ** 2; return t; })();
export const unq = (b: number): number => LUT[b];

/** Max of each band over [t0, t1) seconds, picking the pyramid level that is no coarser than the range per pixel. */
export function bandsAt(w: DecodedWave, t0: number, t1: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const span = Math.max(1e-6, t1 - t0);
  let lv = 0;
  while (lv + 1 < w.levels.length && w.levels[lv + 1].dt <= span) lv++;
  const L = w.levels[lv];
  const n = L.low.length;
  let i0 = Math.floor(t0 / L.dt), i1 = Math.ceil(t1 / L.dt);
  if (i1 <= i0) i1 = i0 + 1;
  i0 = Math.max(0, i0); i1 = Math.min(n, i1);
  let a = 0, b = 0, c = 0;
  for (let i = i0; i < i1; i++) { if (L.low[i] > a) a = L.low[i]; if (L.mid[i] > b) b = L.mid[i]; if (L.high[i] > c) c = L.high[i]; }
  out[0] = unq(a); out[1] = unq(b); out[2] = unq(c);
  return out;
}
