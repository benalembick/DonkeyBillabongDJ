// S02-B0: attribution of the BL-12 underruns. Same machine state, rotating conditions, 3 rounds:
//   A = 4 decks + stems + key lock (staggered starts) + VDJ preview + LIVE audience, console CLOSED
//   B = same, console OPEN (all four decks)
//   C = same decks, no VDJ at all (operator on another tab, audience stopped), console closed
// Reuses the isolated profile of bl_b0 so the stem cache is warm.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/baseline"; mkdirSync(OUT, { recursive: true });
const MODEL = "C:/Users/balembic/AppData/Roaming/Donkey Billabong DJ/models/htdemucs_fp16weights.onnx"; const WAV = SP + "/vdj_test_124bpm.wav";
const ORDER = (process.env.AB_ORDER ?? "A,B,C").split(","), ROUNDS = +(process.env.AB_ROUNDS ?? 3), SETTLE = 15, MEASURE = 45;
const A = await launch({ ud: `${SP}/ud_bl`, port: 9611, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1", DBDJ_STEMS_MODEL_PATH: MODEL } });
const M = makeMeter(A); const R = { order: ORDER, rounds: ROUNDS, phases: [] }; const ev = (x) => A.ev(x);
const click = (tid) => ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const stat = (d) => ev(`window.dbdj.engine.getState().decks[${d}].stems.status`);
const pauseAll = async () => { for (let d = 0; d < 4; d++) if (await ev(`window.dbdj.engine.getState().decks[${d}].playing`)) await send(A, `deck${d + 1}.play`); await sleep(500); };
await ev(`window.dbdj.workspace.setDeckMode(4)`); await send(A, "mixer.master.level", 0.5); await sleep(500);
await A.openVdj(); await ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(2500); await startAudience(A, "standard");
const g = JSON.parse(await ev(`JSON.stringify({bo:window.dbdj.vdjStudio.getState().blackout})`)); if (g.bo) { await ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); }
for (let d = 0; d < 4; d++) { await ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(WAV)},title:'AB ${d}',artist:'T',album:'',source:'local',bpm:null,key:null})`); const e = await ev(`window.dbdj.engine.getState().decks[${d}].stems.enabled`); if (!e) await send(A, `deck${d + 1}.stems`); await ev(`window.dbdj.engine.setKeylock(${d}, true)`); await send(A, `mixer.channel${d + 1}.volume`, 0.4); }
for (let i = 0; i < 120; i++) { const all = await Promise.all([0, 1, 2, 3].map(stat)); if (all.every((x) => x === "ready")) break; await sleep(1000); }
R.stems = await Promise.all([0, 1, 2, 3].map(stat));
for (let r = 1; r <= ROUNDS; r++) for (const c of ORDER) {
  await pauseAll();
  const onVdjTab = await ev(`!!document.querySelector('.vdj-canvas')`);
  if (c === "C") { await ev(`window.dbdj.vdjStudio.output.stop?.()`); await ev(`document.querySelector('.main-navigation .nav-deck, .main-navigation .nav-dj')?.click(); 1`); await sleep(1500); }
  else { if (!onVdjTab) { await ev(`document.querySelector('.main-navigation .nav-vdj')?.click(); 1`); await sleep(2500); } const st = await ev(`window.dbdj.vdjStudio.output.getState().status`); if (st !== "live" && st !== "running" && !(await ev(`window.dbdj.vdjStudio.output.getState().measured`))) { await ev(`window.dbdj.vdjStudio.output.start()`); await sleep(8000); } const open = await ev(`!!document.querySelector('[data-testid=mdj]')`); if (c === "B" && !open) { await click("mdj-toggle"); await sleep(300); await click("mdj-pair-all"); } if (c === "A" && open) await click("mdj-hide"); await sleep(500); }
  for (let d = 0; d < 4; d++) { await send(A, `deck${d + 1}.play`); await sleep(650); }
  await sleep(SETTLE * 1000);
  const out = await ev(`JSON.stringify((()=>{const o=window.dbdj.vdjStudio.output?.getState?.(); return {status:o?.status??null, view:o?.measured?.view??null, fps:o?.measured?.fps??null}})())`).then(JSON.parse).catch(() => null);
  const ph = await M.phase(`r${r} ${c}`, MEASURE, { round: r, cond: c, audienceAtStart: out });
  R.phases.push(ph); writeFileSync(`${OUT}/bl12_ab.json`, JSON.stringify(R, null, 1)); console.log("done", r, c);
}
await pauseAll(); await A.close(); process.exit(0);
