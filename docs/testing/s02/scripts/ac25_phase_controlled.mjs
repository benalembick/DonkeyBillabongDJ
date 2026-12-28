// S02-B0 AC25: console impact with the key-lock phase hazard REMOVED. Four key-locked tone decks + VDJ preview + live (simulated) audience, grain boundaries forced
// to the SPREAD arrangement (klAt, diagnostic build only) so the baseline is ~0 underruns; then the console is closed / open (4 decks) / collapsed in rotation.
// A clean baseline makes any console-caused underrun visible. Requires the diagnostic build (iso_probe).
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/ac25"; mkdirSync(OUT, { recursive: true });
const ROT = (process.env.AC_ORDER ?? "closed,open4,collapsed").split(","); const ROUNDS = +(process.env.AC_ROUNDS ?? 3); const MEASURE = +(process.env.AC_MEASURE ?? 40);
const TONES = [500, 740, 1090, 1570];
const A = await launch({ ud: `${SP}/ud_ac25`, port: 9591, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const M = makeMeter(A); const R = { rotation: ROT, rounds: ROUNDS, measureS: MEASURE, phases: [] }; const ev = (x) => A.ev(x);
const click = (tid) => ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
await ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
for (let d = 0; d < 4; d++) { await ev(`window.dbdj.engine.setKeylock(${d}, true)`); await ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(SP + "/tone_" + TONES[d] + ".wav")},title:'Tone ${TONES[d]}',artist:'T',album:'',source:'local',bpm:null,key:null})`); await send(A, `mixer.channel${d + 1}.volume`, 0.4); await send(A, `deck${d + 1}.tempo`, 0.6); }
await ev(`(()=>{ window.__probe={}; window.dbdj.audio.decks.forEach((g,i)=>g.node.port.addEventListener('message',e=>{ if(e.data&&e.data.type==='klProbe') window.__probe[i]=e.data })); 1 })()`);
for (let d = 0; d < 4; d++) await send(A, `deck${d + 1}.play`);
await sleep(4000);
await ev(`(()=>{const a=window.dbdj.audio; const H=1008; const T0=a.ctx.currentTime+0.6; a.decks.forEach((g,i)=>g.node.port.postMessage({type:'klAt', at: T0 + i*(H/4)/48000})); return 1})()`);
await A.openVdj(); await ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(3000); await startAudience(A, "standard");
const g = JSON.parse(await ev(`JSON.stringify({bo:window.dbdj.vdjStudio.getState().blackout})`)); if (g.bo) { await ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); }
// re-assert the spread after the VDJ/audience start (heavy start-up may shift nothing, but make sure) and verify with a probe
const spreadCheck = async () => { await ev(`window.dbdj.audio.decks.forEach(g=>g.node.port.postMessage({type:'klProbe',id:1}))`); await sleep(300); const p = JSON.parse(await ev(`JSON.stringify([0,1,2,3].map(i=>window.__probe[i]??null))`)); if (!p.every(Boolean)) return null; const H = p[0].H; const b = p.map((x) => ((Math.round(x.t * 48000) + (H - x.phase)) % H + H) % H).sort((x, y) => x - y); let mg = 0; for (let i = 0; i < 4; i++) mg = Math.max(mg, i < 3 ? b[i + 1] - b[i] : b[0] + H - b[3]); return +((H - mg) / 128).toFixed(2); };
await M.phase("warm-up (discarded)", 60);
for (let r = 1; r <= ROUNDS; r++) for (const s of ROT) {
  const open = await ev(`!!document.querySelector('[data-testid=mdj]')`), col = await ev(`document.querySelector('[data-testid=mdj]')?.dataset.collapsed === '1'`);
  if (s === "closed") { if (open) await click("mdj-hide"); } else { if (!open) await click("mdj-toggle"); await sleep(300); if (s === "collapsed") { if (!col) await click("mdj-collapse"); } else { if (col) await click("mdj-collapse"); await sleep(200); await click("mdj-pair-all"); } }
  await sleep(3000); const span = await spreadCheck();
  const av0 = await ev(`window.dbdj.vdjStudio.output.getState().measured?.view ?? null`);
  const ph = await M.phase(`r${r} console ${s}`, MEASURE, { round: r, console: s, spanQuanta: span, audienceViewAtStart: av0 }); R.phases.push(ph); writeFileSync(`${OUT}/ac25.json`, JSON.stringify(R, null, 1));
}
await A.close(); process.exit(0);
