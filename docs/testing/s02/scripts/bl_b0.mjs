// S02-B0 R8: the baseline scenarios that S02-0/CP1 could not run: BL-04 (4 decks + stems), BL-07 (audience without operator preview - closest available), BL-10 (4 decks + stems + VDJ),
// BL-11 (Auto DJ + VDJ), BL-12 (combined representative live workload) and KL-09/10 (stems +/- key lock). Isolated build, throwaway profile, generated/test WAVs only.
// The stem model file is READ from the installed app's models folder via DBDJ_STEMS_MODEL_PATH (read-only; the library and settings are not touched).
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/baseline"; mkdirSync(OUT, { recursive: true });
const MODEL = "C:/Users/balembic/AppData/Roaming/Donkey Billabong DJ/models/htdemucs_fp16weights.onnx";
const REPS = +(process.env.BL_REPS ?? 2), SETTLE = 15, MEASURE = 45;
const WAV = SP + "/vdj_test_124bpm.wav"; const TONES = [500, 740, 1090].map((f) => `${SP}/tone_${f}.wav`);
const A = await launch({ ud: `${SP}/ud_bl`, port: 9581, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1", DBDJ_STEMS_MODEL_PATH: MODEL } });
const M = makeMeter(A); const R = { env: { reps: REPS, settleS: SETTLE, measureS: MEASURE, note: "user's own app instance was running concurrently; simulated audience display; single machine" }, phases: [], stems: null };
const ev = (x) => A.ev(x); const click = (tid) => ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const stat = (d) => ev(`window.dbdj.engine.getState().decks[${d}].stems.status`);
const pauseAll = async () => { for (let d = 0; d < 4; d++) if (await ev(`window.dbdj.engine.getState().decks[${d}].playing`)) await send(A, `deck${d + 1}.play`); await sleep(500); };
const load = (d, ref = WAV) => ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(ref)},title:'BL deck ${d}',artist:'T',album:'',source:'local',bpm:null,key:null})`);
await ev(`window.dbdj.workspace.setDeckMode(4)`); await send(A, "mixer.master.level", 0.5); await sleep(500);
// 1. separate stems once (the cache then serves all four decks)
const t0 = Date.now(); await load(0); await send(A, "deck1.stems");
let s = ""; for (let i = 0; i < 600; i++) { s = await stat(0); if (s === "ready" || s === "error" || s === "unavailable") break; await sleep(2000); }
R.stems = { status: s, secondsToReady: Math.round((Date.now() - t0) / 1000) }; console.log("stems", JSON.stringify(R.stems));
if (s === "ready") { for (let d = 1; d < 4; d++) { await load(d); await send(A, `deck${d + 1}.stems`); } for (let i = 0; i < 120; i++) { const all = await Promise.all([1, 2, 3].map(stat)); if (all.every((x) => x === "ready")) break; await sleep(1000); } R.stems.allReady = (await Promise.all([0, 1, 2, 3].map(stat))); }
const stemsOn = async (on) => { for (let d = 0; d < 4; d++) { const e = await ev(`window.dbdj.engine.getState().decks[${d}].stems.enabled`); if (e !== on) await send(A, `deck${d + 1}.stems`); } };
const kl = async (on) => { for (let d = 0; d < 4; d++) await ev(`window.dbdj.engine.setKeylock(${d}, ${on})`); };
const startAll = async (n = 4, staggerMs = 650) => { for (let d = 0; d < n; d++) { await send(A, `mixer.channel${d + 1}.volume`, 0.4); await send(A, `deck${d + 1}.play`); await sleep(staggerMs); } };
let vdj = false, aud = false;
const ensureVdj = async (withAud) => { if (!vdj) { await A.openVdj(); await ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); vdj = true; await sleep(3000); } if (withAud && !aud) { await startAudience(A, "standard"); aud = true; const g = JSON.parse(await ev(`JSON.stringify({bo:window.dbdj.vdjStudio.getState().blackout})`)); if (g.bo) { await ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); } } };
const SC = [
  { id: "BL-04 4 decks + stems (no key lock, no VDJ)", stems: true, kl: false, n: 4, vdj: false },
  { id: "KL-09/10 4 decks + stems + key lock (staggered starts, no VDJ)", stems: true, kl: true, n: 4, vdj: false },
  { id: "BL-10 4 decks + stems + VDJ preview + live audience", stems: true, kl: false, n: 4, vdj: true, aud: true },
  { id: "BL-12 combined: 4 decks + stems + key lock + VDJ preview + audience + Mini DJ console open", stems: true, kl: true, n: 4, vdj: true, aud: true, consoleOpen: true },
  { id: "BL-07b audience live, operator NOT on the VDJ tab (closest to 'no main preview'; 4 decks, no stems)", stems: false, kl: false, n: 4, vdj: true, aud: true, leaveVdj: true },
  { id: "BL-11 Auto DJ + VDJ preview + audience (2 decks via Auto DJ, no stems)", stems: false, kl: false, n: 0, vdj: true, aud: true, autodj: true },
];
if (s !== "ready") { R.phases.push({ blocked: "stems never became ready: " + s }); }
for (let rep = 1; rep <= REPS; rep++) for (const sc of SC) {
  if ((sc.stems) && s !== "ready") continue;
  await pauseAll(); await ev(`window.dbdj.autoDJ?.stop?.()`);
  if (sc.vdj) await ensureVdj(!!sc.aud);
  if (sc.vdj) { const open = await ev(`!!document.querySelector('.vdj-canvas')`); if (!open) { await ev(`document.querySelector('.main-navigation .nav-vdj')?.click(); 1`); await sleep(2500); } }
  const mdjOpen = await ev(`!!document.querySelector('[data-testid=mdj]')`); if (!!sc.consoleOpen !== mdjOpen && sc.vdj) { await click(sc.consoleOpen ? "mdj-toggle" : "mdj-hide"); await sleep(400); if (sc.consoleOpen) await click("mdj-pair-all"); }
  if (!sc.autodj) { await stemsOn(sc.stems); await kl(sc.kl); for (let d = 0; d < 4; d++) await load(d); if (sc.stems) for (let i = 0; i < 40; i++) { const all = await Promise.all([0, 1, 2, 3].map(stat)); if (all.every((x) => x === "ready")) break; await sleep(500); } await startAll(sc.n); }
  else { const rows = TONES.map((r, i) => ({ ref: r, name: `Auto ${i}.wav` })); await ev(`(async()=>{const a=window.dbdj; await a.addFiles(${JSON.stringify(rows)}); const p=a.playlists.create('BL auto', ${JSON.stringify(TONES)}); a.autoDJ.configure({style:'quick-fade',bars:'auto',repeat:false,shuffle:false}); await a.autoDJ.start(p.id); return 1})()`); }
  if (sc.leaveVdj) { await ev(`document.querySelector('.main-navigation .nav-deck, .main-navigation .nav-dj')?.click(); 1`); await sleep(1500); }
  await sleep(SETTLE * 1000);
  if (sc.autodj) await ev(`window.dbdj.autoDJ.skip()`);
  const ph = await M.phase(`${sc.id} [rep ${rep}]`, MEASURE, { id: sc.id, rep });
  const st = JSON.parse(await ev(`JSON.stringify(window.dbdj.engine.getState().decks.map(d=>({p:d.playing,k:d.keylock,st:d.stems.enabled&&d.stems.status})))`));
  R.phases.push({ ...ph, decksState: st }); writeFileSync(`${OUT}/bl_b0.json`, JSON.stringify(R, null, 1));
}
await pauseAll(); writeFileSync(`${OUT}/bl_b0.json`, JSON.stringify({ ...R, rendererErrors: A.errors.slice(0, 10) }, null, 1)); await A.close(); process.exit(0);
