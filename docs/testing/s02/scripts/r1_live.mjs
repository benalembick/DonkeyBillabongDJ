// S02-B0 R1/R5 live run: isolated DJ app plays pure tones (one frequency per deck) while a separate throwaway Electron process records the
// Windows system render mix via WASAPI loopback. Phases change deck count / key lock / tempo / VDJ outputs. Underrun counter polled at 200 ms.
import { writeFileSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { launch, sleep, SP, makeMeter, send, startAudience } from "./s02lib.mjs";
const OUT = process.env.R1_OUT ?? "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/r1"; mkdirSync(OUT, { recursive: true });
const PLAN = (process.env.R1_PLAN ?? "1d-n,1d-k,2d-n,2d-k,4d-n,4d-k,4d-k-t,4d-k-vdj,4d-k-aud,4d-n,4d-k,4d-k-t").split(",");
const SETTLE = +(process.env.R1_SETTLE ?? 10), MEASURE = +(process.env.R1_MEASURE ?? 45);
const TONES = [500, 740, 1090, 1570];
const total = PLAN.length * (SETTLE + MEASURE + 9) + 120;
const NOCAP = process.env.R1_NOCAP === "1";
const cap = NOCAP ? null : spawn("powershell", ["-NoProfile", "-File", SP + "/wasapi_loop.ps1", "-Out", `${OUT}/capture.f32`, "-Secs", String(total)], { stdio: "ignore" });
if (!NOCAP) await sleep(9000);
const A = await launch({ ud: `${SP}/ud_r1`, port: 9521, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const M = makeMeter(A); const log = { plan: PLAN, phases: [], perf: [], tones: TONES, captureStartedBy: Date.now() };
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
let polling = true;
(async () => { while (polling) { try { const p = JSON.parse(await A.ev(`JSON.stringify((()=>{const p=window.dbdj.audio.getPerformance(); return [Date.now(), p.playbackStats?.underrunEvents ?? null, p.playbackStats?.underrunDurationMs ?? null, p.clockStalls]})())`)); log.perf.push(p); } catch {} await sleep(200); } })();
const ev = (x) => A.ev(x);
const pauseAll = async () => { for (let d = 0; d < 4; d++) { const pl = await ev(`window.dbdj.engine.getState().decks[${d}].playing`); if (pl) await send(A, `deck${d + 1}.play`); } await sleep(600); };
async function setup(n, kl, rate, stagger = 0) {
  await pauseAll();
  for (let d = 0; d < 4; d++) { await ev(`window.dbdj.engine.setKeylock(${d}, ${kl})`); }
  for (let d = 0; d < n; d++) { await ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(SP + "/tone_" + TONES[d] + ".wav")},title:'Tone ${TONES[d]}',artist:'T',album:'',source:'local',bpm:null,key:null})`); await send(A, `mixer.channel${d + 1}.volume`, 0.5); await send(A, `deck${d + 1}.tempo`, rate); }
  for (let d = 0; d < n; d++) { await send(A, `deck${d + 1}.play`); if (stagger) await sleep(stagger); }
}
let vdjOn = false, audOn = false;
for (const id of PLAN) {
  const [dk, mode, extra] = id.split("-"); const n = +dk[0]; const kl = mode === "k"; const rate = extra === "t" ? 0.6 : 0.5;
  if ((extra === "vdj" || extra === "aud") && !vdjOn) { await A.openVdj(); await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); vdjOn = true; await sleep(3000); }
  if (extra === "aud" && !audOn) { await startAudience(A, "standard"); audOn = true; await A.ev(`window.dbdj.vdjStudio.output.restore?.()`); }
  await setup(n, kl, rate, 0);
  await sleep(SETTLE * 1000);
  const t0 = Date.now(); const ph = await M.phase(id, MEASURE, { id, decks: n, keylock: kl, tempoCtl: rate }); const t1 = Date.now();
  const st = JSON.parse(await ev(`JSON.stringify(window.dbdj.engine.getState().decks.slice(0,4).map(d=>({playing:d.playing,keylock:d.keylock,rate:d.rate,status:d.status})))`));
  log.phases.push({ ...ph, startEpochMs: t0, endEpochMs: t1, decksState: st });
  console.log("done", id);
}
polling = false; await sleep(600);
writeFileSync(`${OUT}/r1_live.json`, JSON.stringify(log, null, 1));
await pauseAll(); await A.close();
if (!NOCAP) { const { existsSync } = await import("node:fs"); for (let i = 0; i < 400 && !existsSync(`${OUT}/capture.f32.meta.json`); i++) await sleep(1000); try { cap.kill(); } catch {} }
process.exit(0);
