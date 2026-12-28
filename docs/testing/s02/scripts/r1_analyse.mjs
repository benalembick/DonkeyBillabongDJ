// S02-B0 R1: analyse a loopback capture (raw f32 stereo) for per-tone amplitude dropouts and phase discontinuities, then correlate with underrun-counter deltas.
// usage: node r1_analyse.mjs <dir with capture.f32 + capture.f32.meta.json + r1_live.json> [out.json]
import { readFileSync, writeFileSync } from "node:fs";
const dir = process.argv[2]; const meta = JSON.parse(readFileSync(`${dir}/capture.f32.meta.json`, "utf8")); const live = JSON.parse(readFileSync(`${dir}/r1_live.json`, "utf8"));
const raw = readFileSync(`${dir}/capture.f32`); const f = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
const sr = meta.sampleRate, N = f.length / 2; const mono = new Float32Array(N); for (let i = 0; i < N; i++) mono[i] = (f[2 * i] + f[2 * i + 1]) / 2;
import { existsSync } from "node:fs";
let t0ms = meta.startEpochMs; if (existsSync(`${dir}/capture.f32.packets.csv`)) { const l = readFileSync(`${dir}/capture.f32.packets.csv`, "utf8").split("\n"); if (l[1]) t0ms = +l[1].split(",")[0]; } // epoch of the first captured sample (± ~50 ms: start is stamped when the first chunk arrives in the page)
const HOP = Math.round(sr * 0.001); // 1 ms envelope resolution
// Capture-side integrity: absolute-zero runs (digital silence) are the failure signature of an underrun that was written into the render mix as zeros.
function zeroRuns(minMs) { const out = []; let s = -1; for (let i = 0; i < N; i++) { const z = f[2 * i] === 0 && f[2 * i + 1] === 0; if (z && s < 0) s = i; if (!z && s >= 0) { if ((i - s) / sr * 1000 >= minMs) out.push({ at: s / sr, ms: (i - s) / sr * 1000 }); s = -1; } } return out; }
// Narrowband demodulation of one tone: I/Q at 1 ms hop with a ~4 ms boxcar -> envelope + unwrapped phase residual vs the ideal tone.
function demod(hz) {
  const win = Math.round(sr * 0.004), n = Math.floor((N - win) / HOP); const env = new Float32Array(n), ph = new Float32Array(n);
  const w = 2 * Math.PI * hz / sr; let prev = 0, off = 0;
  for (let k = 0; k < n; k++) { let I = 0, Q = 0; const b = k * HOP; for (let j = 0; j < win; j++) { const x = mono[b + j], a = w * (b + j); I += x * Math.cos(a); Q -= x * Math.sin(a); } env[k] = 2 * Math.hypot(I, Q) / win; let p = Math.atan2(Q, I); let d = p - prev; if (d > Math.PI) off -= 2 * Math.PI; else if (d < -Math.PI) off += 2 * Math.PI; prev = p; ph[k] = p + off; }
  return { env, ph, n };
}
const phases = live.phases;
const tonesAll = live.tones;
const res = { sampleRate: sr, captureSeconds: N / sr, startEpochMs: t0ms, phases: [], zeroRunsOver1ms: zeroRuns(1).length, perf: undefined };
const D = tonesAll.map((hz) => ({ hz, ...demod(hz) }));
for (const ph of phases) {
  const a = Math.max(0, Math.floor((ph.startEpochMs - t0ms) / 1000 * 1000 / 1)), b = Math.min(D[0].n, Math.floor((ph.endEpochMs - t0ms) / 1));
  const decks = ph.decks; const per = [];
  for (let d = 0; d < decks; d++) {
    const { env, ph: p } = D[d]; const seg = Array.from(env.subarray(a, b)); if (seg.length < 100) { per.push({ hz: D[d].hz, note: "no capture" }); continue; }
    const med = seg.slice().sort((x, y) => x - y)[Math.floor(seg.length / 2)];
    // dropout = envelope < 50 % of median for >= 2 consecutive ms; discontinuity = phase second-difference beyond 0.6 rad (a 1 ms hop of a steady tone has ~0 second difference)
    let drops = 0, deepest = 1, run = 0, dropMs = 0; for (const e of seg) { if (e < 0.5 * med) { run++; deepest = Math.min(deepest, e / med); } else { if (run >= 2) { drops++; dropMs += run; } run = 0; } }
    let jumps = 0; for (let k = a + 2; k < b; k++) { const sd = p[k] - 2 * p[k - 1] + p[k - 2]; if (Math.abs(sd) > 0.6) jumps++; }
    per.push({ hz: D[d].hz, medianEnv: +med.toFixed(4), dropouts: drops, dropoutMs: dropMs, deepestRatio: +deepest.toFixed(3), phaseJumps: jumps });
  }
  const pf = live.perf.filter((x) => x[0] >= ph.startEpochMs && x[0] <= ph.endEpochMs);
  const ev = pf.length ? pf[pf.length - 1][1] - pf[0][1] : null;
  // time of each counter increase (200 ms resolution)
  const incs = []; for (let i = 1; i < pf.length; i++) if (pf[i][1] > pf[i - 1][1]) incs.push({ t: pf[i][0], n: pf[i][1] - pf[i - 1][1] });
  const totalDropouts = per.reduce((s, x) => s + (x.dropouts ?? 0), 0);
  // alignment of detected dropouts vs counter increases: a counter increase "has a matching dropout" if a dropout (any tone) lies within +-400 ms of it
  const dropTimes = []; for (let d = 0; d < decks; d++) { const { env } = D[d]; const seg = env.subarray(a, b); const med = Array.from(seg).sort((x, y) => x - y)[Math.floor(seg.length / 2)]; let run = 0; for (let k = 0; k < seg.length; k++) { if (seg[k] < 0.5 * med) run++; else { if (run >= 2) dropTimes.push(t0ms + (a + k) * 1); run = 0; } } }
  const matched = incs.filter((c) => dropTimes.some((t) => Math.abs(t - c.t) < 400)).length;
  res.phases.push({ id: ph.id, decks, keylock: ph.keylock, secs: ph.secs, underrunEvents: ev, counterIncreaseSamples: incs.length, perTone: per, totalToneDropouts: totalDropouts, counterIncreasesWithNearbyDropout: matched, cpuPctOfOneCore: ph.appCpuPctOfOneCore });
}
writeFileSync(process.argv[3] ?? `${dir}/r1_analysis.json`, JSON.stringify(res, null, 1));
for (const p of res.phases) console.log(p.id.padEnd(10), "events", String(p.underrunEvents).padStart(4), "| counterIncSamples", String(p.counterIncreaseSamples).padStart(3), "| toneDropouts", String(p.totalToneDropouts).padStart(4), "| matched", p.counterIncreasesWithNearbyDropout, "| phaseJumps", p.perTone.map((x) => x.phaseJumps ?? "-").join("/"));
console.log("capture seconds", res.captureSeconds.toFixed(1), "digital-silence runs>=1ms", res.zeroRunsOver1ms);
