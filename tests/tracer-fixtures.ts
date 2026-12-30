/** Synthetic reference tracks with a KNOWN structure (no copyrighted audio). 128 BPM, 4/4, downbeat at 0. */
export interface Layout { name: string; bars: number; kind: "intro" | "build" | "drop" | "breakdown" | "outro" }
export const BPM = 128, RATE = 22050, BEAT = 60 / BPM, BAR = BEAT * 4;
export const STANDARD: Layout[] = [
  { name: "intro", bars: 16, kind: "intro" }, { name: "build", bars: 8, kind: "build" }, { name: "drop1", bars: 16, kind: "drop" },
  { name: "breakdown", bars: 16, kind: "breakdown" }, { name: "build2", bars: 8, kind: "build" }, { name: "drop2", bars: 16, kind: "drop" }, { name: "outro", bars: 16, kind: "outro" },
];
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; }; }

export function synth(layout: Layout[] = STANDARD, rate = RATE, seed = 7): { mono: Float32Array; boundaries: number[]; duration: number } {
  const bars = layout.reduce((n, l) => n + l.bars, 0); const out = new Float32Array(Math.round(bars * BAR * rate)); const rand = rng(seed);
  const boundaries: number[] = []; let bar0 = 0;
  for (const l of layout) {
    boundaries.push(bar0 * BAR);
    for (let b = 0; b < l.bars; b++) {
      const progress = b / l.bars;
      for (let beat = 0; beat < 4; beat++) {
        const t0 = (bar0 + b) * BAR + beat * BEAT; const i0 = Math.round(t0 * rate);
        if (l.kind === "drop") for (let n = 0, len = Math.round(.18 * rate); n < len; n++) { const t = n / rate; out[i0 + n] += .8 * Math.sin(2 * Math.PI * (45 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 14); }
        // Hats on the off-beat 8ths (noise bursts, differentiated to emphasise highs).
        const hat = l.kind === "breakdown" ? 0 : l.kind === "intro" || l.kind === "outro" ? .22 : l.kind === "build" ? .18 + .3 * progress : .3;
        if (hat) for (const off of [0, .5]) { const j0 = Math.round((t0 + off * BEAT) * rate); let prev = 0; for (let n = 0, len = Math.round(.05 * rate); n < len; n++) { const v = rand(); out[j0 + n] += hat * (v - prev) * .5 * Math.exp(-n / rate * 60); prev = v; } }
        if (l.kind === "build" && beat % 2 === 1) for (let n = 0, len = Math.round(.12 * rate); n < len; n++) out[i0 + n] += .35 * rand() * Math.exp(-n / rate * 25) * (.4 + progress);
      }
      // Continuous layers for this bar.
      const s0 = Math.round((bar0 + b) * BAR * rate), len = Math.round(BAR * rate);
      for (let n = 0; n < len; n++) {
        const t = (s0 + n) / rate;
        if (l.kind === "drop") out[s0 + n] += .35 * Math.sin(2 * Math.PI * 55 * t) + .12 * Math.sin(2 * Math.PI * 440 * t) * (Math.floor(t / BEAT * 2) % 2 ? 1 : .3);
        if (l.kind === "breakdown") out[s0 + n] += .16 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)) * (.6 + .4 * progress);
        if (l.kind === "build") out[s0 + n] += .08 * Math.sin(2 * Math.PI * (300 + 2400 * progress) * t) * (.3 + progress);
        if (l.kind === "intro" || l.kind === "outro") out[s0 + n] += .05 * Math.sin(2 * Math.PI * 110 * t);
      }
    }
    bar0 += l.bars;
  }
  let peak = 0; for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i])); if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= .9 / peak;
  return { mono: out, boundaries, duration: bars * BAR };
}
