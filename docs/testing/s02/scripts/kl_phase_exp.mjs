// S02-B0 R5 causal experiment (ISOLATED DIAGNOSTIC BUILD ONLY - never shipped): does the relative position of the four key-lock grain
// boundaries decide whether 4 key-locked decks underrun? Build = clean tree + two debug messages in deck-processor (klProbe, klAt).
// N = key lock OFF (control). C = all four boundaries forced to coincide; S = spread evenly across the grain; U = untouched (natural start offsets).
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, send } from "./s02lib.mjs";
const OUT = process.env.KP_OUT ?? "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/kl_phase"; const JITTER = +(process.env.KP_JITTER ?? 0); mkdirSync(OUT, { recursive: true });
const ORDER = (process.env.KP_ORDER ?? "N,U,C,S,N,U,C,S,N,U,C,S").split(","); const MEASURE = +(process.env.KP_MEASURE ?? 30);
const TONES = [500, 740, 1090, 1570];
const A = await launch({ ud: `${SP}/ud_klphase`, port: 9571, out: OUT });
const M = makeMeter(A); const R = { order: ORDER, trials: [] };
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
await A.ev(`(()=>{ const a=window.dbdj.audio; window.__probe={}; a.decks.forEach((g,i)=>g.node.port.addEventListener('message',e=>{ if(e.data&&e.data.type==='klProbe') window.__probe[i+':'+e.data.id]=e.data; })); window.__pid=0; return a.decks.length })()`);
const probe = async () => { const id = await A.ev(`(()=>{const id=++window.__pid; window.dbdj.audio.decks.forEach(g=>g.node.port.postMessage({type:'klProbe',id})); return id})()`); await sleep(300); return JSON.parse(await A.ev(`JSON.stringify([0,1,2,3].map(i=>window.__probe[i+':'+${id}]??null))`)); };
const span = (ps) => { // smallest arc (in samples) containing all four boundaries, boundary_k = t_k*sr + (H - phase_k), modulo H
  const sr = 48000; const H = ps[0].H; const b = ps.map((p) => ((Math.round(p.t * sr) + (H - p.phase)) % H + H) % H).sort((x, y) => x - y);
  let maxGap = 0; for (let i = 0; i < 4; i++) { const g = i < 3 ? b[i + 1] - b[i] : b[0] + H - b[3]; maxGap = Math.max(maxGap, g); } let minGap = H; for (let i = 0; i < 4; i++) minGap = Math.min(minGap, i < 3 ? b[i + 1] - b[i] : b[0] + H - b[3]); const nColl = (() => { const q = b.map((x) => Math.floor(x / 128)); const c = {}; q.forEach((x) => (c[x] = (c[x] || 0) + 1)); return Math.max(...Object.values(c)); })(); return { spanSamples: H - maxGap, spanQuanta: +((H - maxGap) / 128).toFixed(2), minGapSamples: minGap, minGapQuanta: +(minGap / 128).toFixed(2), maxInOneQuantum: nColl, H }; };
const pauseAll = async () => { for (let d = 0; d < 4; d++) if (await A.ev(`window.dbdj.engine.getState().decks[${d}].playing`)) await send(A, `deck${d + 1}.play`); await sleep(500); };
for (const [n, kind] of ORDER.entries()) {
  await pauseAll();
  for (let d = 0; d < 4; d++) { await A.ev(`window.dbdj.engine.setKeylock(${d}, ${kind !== "N"})`); await A.ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(SP + "/tone_" + TONES[d] + ".wav")},title:'Tone ${TONES[d]}',artist:'T',album:'',source:'local',bpm:null,key:null})`); await send(A, `mixer.channel${d + 1}.volume`, 0.5); await send(A, `deck${d + 1}.tempo`, 0.6); }
  for (let d = 0; d < 4; d++) { await send(A, `deck${d + 1}.play`); if (JITTER) await sleep(Math.random() * JITTER); }
  await sleep(6000);
  const before = kind === "N" ? [] : await probe();
  if (kind === "C" || kind === "S") await A.ev(`(()=>{const a=window.dbdj.audio; const T0=a.ctx.currentTime+0.6; const H=${before[0].H}; a.decks.forEach((g,i)=>g.node.port.postMessage({type:'klAt', at: T0 + ${kind === "S" ? "i*(H/4)/48000" : "0"}})); return T0})()`);
  await sleep(1200); const after = kind === "N" ? [] : await probe();
  const ph = await M.phase(`${n + 1}-${kind}`, MEASURE, { kind });
  const mid = kind === "N" ? [] : await probe();
  const t = { n: n + 1, kind, spanBefore: before.length === 4 && before.every(Boolean) ? span(before) : null, spanAfterShift: after.length === 4 && after.every(Boolean) ? span(after) : null, spanEnd: mid.length === 4 && mid.every(Boolean) ? span(mid) : null, underrunEvents: ph.underrunEvents, underrunMs: ph.underrunMs, stalls: ph.clockStalls30ms, cpu: ph.appCpuPctOfOneCore };
  R.trials.push(t); console.log(JSON.stringify(t)); writeFileSync(`${OUT}/kl_phase.json`, JSON.stringify(R, null, 1));
}
await pauseAll(); await A.close(); process.exit(0);
