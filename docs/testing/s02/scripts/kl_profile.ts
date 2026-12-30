// S02-B0 R5: offline per-quantum cost of the real deck worklet (src/audio/deck-processor.ts) via the existing workletHarness.
// Run: npx vite-node docs/testing/s02/scripts/kl_profile.ts   (from repo root, PowerShell). Not part of the test suite or the build.
import { writeFileSync } from "node:fs";
import { QUANTUM_S, add, audioClock, loadWorklet, makeDeck, sine, SR } from "../../../../tests/helpers/workletHarness";

function music(seed: number, secs: number): Float32Array {
  // Tonal + noisy + a kick-like pulse train: representative enough that the key-lock correlation search does real work (it early-outs on silence).
  let s = seed >>> 0; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5);
  const a = sine(220 * (1 + seed * 0.07), secs, 0.15), b = sine(331 * (1 + seed * 0.05), secs, 0.1);
  const n = a.length, out = new Float32Array(n);
  const beat = Math.round(SR * 60 / (120 + seed * 3));
  for (let i = 0; i < n; i++) { const ph = i % beat; out[i] = a[i] + b[i] + rnd() * 0.15 + (ph < 4000 ? 0.4 * Math.sin(2 * Math.PI * 60 * ph / SR) * Math.exp(-ph / 1200) : 0); }
  return out;
}
interface Sc { id: string; decks: number; keylock: boolean; rate: number; stems: boolean; stagger?: number }
function build(sc: Sc) {
  const ds = [];
  for (let i = 0; i < sc.decks; i++) {
    const m = music(i + 1, 40);
    const d = makeDeck([m, m]);
    if (sc.stems) { const v = music(i + 11, 40), dr = sine(110, 40, 0.2), b = sine(55, 40, 0.2); d.stems(v, dr, b); d.send({ type: "stemsMix", enabled: true, gains: [0.7, 1, 0.5, 0.8] }); }
    d.send({ type: "rate", rate: sc.rate });
    if (sc.keylock) d.send({ type: "keylock", on: true });
    if (!sc.stagger) d.send({ type: "play", playing: true, seq: 2 });
    ds.push(d);
  }
  return ds;
}
function pct(a: Float64Array, p: number) { return a[Math.min(a.length - 1, Math.floor(a.length * p))]; }
function run(sc: Sc, secs = 25) {
  audioClock.reset(0);
  const ds = build(sc);
  const warm = Math.round(2 / QUANTUM_S), n = Math.round(secs / QUANTUM_S);
  for (let q = 0; q < warm; q++) { if (sc.stagger) ds.forEach((d, k) => { if (q === k * sc.stagger!) d.send({ type: "play", playing: true, seq: 2 }); }); for (const d of ds) d.block(); audioClock.step(); }
  const t = new Float64Array(n); const per = ds.map(() => new Float64Array(n));
  for (let q = 0; q < n; q++) {
    const t0 = performance.now();
    for (let k = 0; k < ds.length; k++) { const a = performance.now(); ds[k].block(); per[k][q] = (performance.now() - a) * 1000; }
    t[q] = (performance.now() - t0) * 1000; audioClock.step();
  }
  const sorted = Float64Array.from(t).sort(); let sum = 0; for (const x of t) sum += x;
  const BUDGET = QUANTUM_S * 1e6;
  return { ...sc, quanta: n, meanUs: +(sum / n).toFixed(1), p50: +pct(sorted, 0.5).toFixed(1), p99: +pct(sorted, 0.99).toFixed(1), p999: +pct(sorted, 0.999).toFixed(1), maxUs: +sorted[n - 1].toFixed(1), overHalfBudget: t.filter((x) => x > BUDGET / 2).length, overBudget: t.filter((x) => x > BUDGET).length, budgetUs: +BUDGET.toFixed(0) };
}
const SC: Sc[] = [];
for (const n of [1, 2, 4]) for (const kl of [false, true]) { SC.push({ id: `${n}d ${kl ? "KL" : "noKL"} +4%`, decks: n, keylock: kl, rate: 1.04, stems: false }); }
SC.push({ id: "4d KL neutral", decks: 4, keylock: true, rate: 1, stems: false });
for (const st of [2, 3]) SC.push({ id: `4d KL +4% staggered starts (${st} quanta apart)`, decks: 4, keylock: true, rate: 1.04, stems: false, stagger: st });
SC.push({ id: "4d KL +8%", decks: 4, keylock: true, rate: 1.08, stems: false });
SC.push({ id: "4d stems noKL", decks: 4, keylock: false, rate: 1.04, stems: true });
SC.push({ id: "4d stems KL", decks: 4, keylock: true, rate: 1.04, stems: true });
await loadWorklet();
const REPS = 3; const out: unknown[] = [];
for (const sc of SC) for (let r = 1; r <= REPS; r++) { const res = { rep: r, ...run(sc), id: sc.id }; out.push(res); console.log(JSON.stringify(res)); }
writeFileSync(process.argv[2] ?? "docs/testing/s02/b0/kl_profile.json", JSON.stringify(out, null, 1));
