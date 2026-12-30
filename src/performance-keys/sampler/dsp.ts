/**
 * Original, procedurally synthesised drum and transition sounds. Nothing here is derived from any recording or sample
 * library, so there is nothing to license. Pure functions: a sample rate in, mono PCM out.
 */
import { mulberry } from "../rhythm/patterns";

export type Gen = (rate: number) => Float32Array;
const TAU = Math.PI * 2;

function mk(rate: number, seconds: number): Float32Array { return new Float32Array(Math.max(1, Math.round(rate * seconds))); }
function normalise(x: Float32Array, peak = 0.9): Float32Array {
  let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]!); if (a > m) m = a; }
  if (m > 0) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] = x[i]! * g; }
  return x;
}
/** Fade the last few ms so nothing ends on a click. */
function tail(x: Float32Array, rate: number, ms = 6): Float32Array { const n = Math.min(x.length, Math.round((rate * ms) / 1000)); for (let i = 0; i < n; i++) x[x.length - 1 - i] = x[x.length - 1 - i]! * (i / n); return x; }
const noise = (seed: number) => { const r = mulberry(seed); return () => r() * 2 - 1; };
/** One-pole low-pass in place. */
function lowpass(x: Float32Array, rate: number, hz: number): Float32Array { const a = 1 - Math.exp((-TAU * hz) / rate); let y = 0; for (let i = 0; i < x.length; i++) { y += a * (x[i]! - y); x[i] = y; } return x; }
function highpass(x: Float32Array, rate: number, hz: number): Float32Array { const a = 1 - Math.exp((-TAU * hz) / rate); let y = 0; for (let i = 0; i < x.length; i++) { y += a * (x[i]! - y); x[i] = x[i]! - y; } return x; }
function bandpass(x: Float32Array, rate: number, lo: number, hi: number): Float32Array { return lowpass(highpass(x, rate, lo), rate, hi); }
const env = (t: number, decay: number) => Math.exp(-t / decay);

function sweepSine(rate: number, secs: number, f0: number, f1: number, k: number, decay: number): Float32Array {
  const x = mk(rate, secs); let ph = 0;
  for (let i = 0; i < x.length; i++) { const t = i / rate; const f = f1 + (f0 - f1) * Math.exp(-t * k); ph += (TAU * f) / rate; x[i] = Math.sin(ph) * env(t, decay); }
  return x;
}

export const kick: Gen = (r) => { const x = sweepSine(r, 0.5, 170, 48, 28, 0.16); const n = noise(1); for (let i = 0; i < Math.min(x.length, r * 0.004); i++) x[i] = x[i]! + n() * 0.35 * (1 - i / (r * 0.004)); return tail(normalise(x), r); };
export const snare: Gen = (r) => {
  const n = noise(2), x = mk(r, 0.28); const t1 = sweepSine(r, 0.28, 230, 170, 30, 0.07);
  for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = n() * env(t, 0.07) * 0.9; }
  highpass(x, r, 1200); for (let i = 0; i < x.length; i++) x[i] = x[i]! + t1[i]! * 0.7;
  return tail(normalise(x), r);
};
export const clap: Gen = (r) => {
  const n = noise(3), x = mk(r, 0.3);
  const bursts = [0, 0.011, 0.023, 0.036];
  for (let i = 0; i < x.length; i++) { const t = i / r; let e = 0; for (let b = 0; b < bursts.length; b++) { const d = t - bursts[b]!; if (d >= 0) e += env(d, b === bursts.length - 1 ? 0.07 : 0.008); } x[i] = n() * e; }
  return tail(normalise(bandpass(x, r, 700, 3800)), r);
};
export const hatClosed: Gen = (r) => { const n = noise(4), x = mk(r, 0.09); for (let i = 0; i < x.length; i++) x[i] = n() * env(i / r, 0.018); return tail(normalise(highpass(x, r, 6500), 0.7), r); };
export const hatOpen: Gen = (r) => { const n = noise(5), x = mk(r, 0.5); for (let i = 0; i < x.length; i++) x[i] = n() * env(i / r, 0.12); return tail(normalise(highpass(x, r, 6000), 0.7), r); };
const tom = (f: number, seed: number): Gen => (r) => { const x = sweepSine(r, 0.45, f * 1.6, f, 16, 0.14); const n = noise(seed); for (let i = 0; i < Math.min(x.length, r * 0.003); i++) x[i] = x[i]! + n() * 0.2; return tail(normalise(x), r); };
export const tomLow = tom(95, 6), tomMid = tom(135, 7), tomHigh = tom(190, 8);
export const crash: Gen = (r) => { const n = noise(9), x = mk(r, 1.8); for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = n() * (env(t, 0.5) * 0.8 + env(t, 0.05) * 0.5); } return tail(normalise(highpass(x, r, 3500), 0.75), r, 20); };
export const ride: Gen = (r) => {
  const x = mk(r, 1.2), n = noise(10); const fs = [3100, 4340, 5620, 7430, 9100];
  for (let i = 0; i < x.length; i++) { const t = i / r; let s = 0; for (const f of fs) s += Math.sign(Math.sin(TAU * f * t)); x[i] = (s * 0.12 + n() * 0.08) * env(t, 0.28); }
  return tail(normalise(highpass(x, r, 3000), 0.6), r, 12);
};
export const shaker: Gen = (r) => { const n = noise(11), x = mk(r, 0.16); for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = n() * Math.min(1, t / 0.02) * env(t, 0.045); } return tail(normalise(bandpass(x, r, 4000, 9500), 0.6), r); };
export const rim: Gen = (r) => { const x = mk(r, 0.12), n = noise(12); for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = (Math.sin(TAU * 1750 * t) * 0.6 + Math.sin(TAU * 980 * t) * 0.4 + n() * 0.2) * env(t, 0.012); } return tail(normalise(x), r); };
export const cowbell: Gen = (r) => { const x = mk(r, 0.4); for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = (Math.sign(Math.sin(TAU * 540 * t)) + Math.sign(Math.sin(TAU * 800 * t))) * 0.5 * env(t, 0.09); } return tail(normalise(bandpass(x, r, 400, 3000), 0.7), r); };
export const conga: Gen = (r) => { const x = sweepSine(r, 0.3, 330, 230, 40, 0.09); return tail(normalise(x, 0.8), r); };

export const impact: Gen = (r) => {
  const n = noise(13), x = mk(r, 2.2), low = sweepSine(r, 2.2, 90, 34, 5, 0.7);
  for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = low[i]! * 0.9 + n() * env(t, 0.25) * 0.5; }
  return tail(normalise(lowpass(x, r, 5000)), r, 30);
};
export const riser: Gen = (r) => {
  const secs = 4, x = mk(r, secs), n = noise(14); let ph = 0, y = 0;
  for (let i = 0; i < x.length; i++) { const t = i / r, p = t / secs; const cut = 300 * Math.pow(40, p); const a = 1 - Math.exp((-TAU * cut) / r); y += a * (n() - y); ph += (TAU * (200 + 1500 * p * p)) / r; x[i] = (y * 1.2 + Math.sin(ph) * 0.25) * (0.05 + 0.95 * p * p); }
  return tail(normalise(x), r, 25);
};
export const downlifter: Gen = (r) => { const x = riser(r); x.reverse(); const out = mk(r, 3); for (let i = 0; i < out.length; i++) out[i] = x[i + (x.length - out.length)]!; return tail(normalise(out), r, 25); };
export const sweep: Gen = (r) => {
  const secs = 2.4, x = mk(r, secs), n = noise(15); let lo = 0, hi = 0;
  for (let i = 0; i < x.length; i++) { const t = i / r, p = t / secs; const f = 250 * Math.pow(30, p); const a = 1 - Math.exp((-TAU * f) / r), b = 1 - Math.exp((-TAU * f * 0.35) / r); const s = n(); lo += a * (s - lo); hi += b * (s - hi); x[i] = (lo - hi) * Math.sin(Math.PI * p); }
  return tail(normalise(x, 0.85), r, 25);
};
export const noiseBurst: Gen = (r) => { const n = noise(16), x = mk(r, 1.0); for (let i = 0; i < x.length; i++) { const t = i / r; x[i] = n() * Math.min(1, t / 0.01) * env(t, 0.3); } return tail(normalise(x, 0.8), r, 15); };
export const drumRoll: Gen = (r) => {
  const out = mk(r, 1.6), sn = snare(r); let t = 0, gap = 0.16;
  while (t < 1.5) { const s = Math.round(t * r); const g = 0.35 + 0.65 * (t / 1.5); for (let i = 0; i < sn.length && s + i < out.length; i++) out[s + i] = out[s + i]! + sn[i]! * g * 0.7; t += gap; gap = Math.max(0.035, gap * 0.86); }
  return tail(normalise(out), r, 20);
};
export const crowd: Gen = (r) => {
  const secs = 3.2, x = mk(r, secs), n = noise(17), m = noise(18); let y = 0, z = 0, amp = 0.5;
  for (let i = 0; i < x.length; i++) { const t = i / r; y += 0.04 * (n() - y); z += 0.0006 * (m() - z); amp = 0.55 + 4 * z; x[i] = (y * 3 + n() * 0.15) * amp * Math.sin(Math.PI * Math.min(1, t / secs)) ** 0.6; }
  return tail(normalise(bandpass(x, r, 300, 3200), 0.7), r, 40);
};
export const airHorn: Gen = (r) => {
  const secs = 1.4, x = mk(r, secs), fs = [466, 587, 698]; const ph = [0, 0, 0];
  for (let i = 0; i < x.length; i++) { const t = i / r; const dip = t < 0.08 ? 1 - 0.12 * (1 - t / 0.08) : 1; const vib = 1 + 0.004 * Math.sin(TAU * 5.5 * t); let s = 0; for (let k = 0; k < 3; k++) { ph[k]! ; ph[k] = ph[k]! + (TAU * fs[k]! * dip * vib) / r; s += (ph[k]! / Math.PI) % 2 - 1; } x[i] = (s / 3) * Math.min(1, t / 0.02) * (t > secs - 0.2 ? (secs - t) / 0.2 : 1); }
  return tail(normalise(lowpass(x, r, 4200), 0.8), r, 30);
};
export const stinger: Gen = (r) => {
  const secs = 1.3, x = mk(r, secs), n = noise(19), fs = [130.8, 164.8, 196, 261.6, 329.6]; const ph = fs.map(() => 0);
  for (let i = 0; i < x.length; i++) { const t = i / r; let s = 0; fs.forEach((f, k) => { ph[k] = ph[k]! + (TAU * f) / r; s += (ph[k]! / Math.PI) % 2 - 1; }); x[i] = (s * 0.18 + n() * env(t, 0.03) * 0.5) * env(t, 0.35); }
  return tail(normalise(lowpass(x, r, 6500)), r, 20);
};
