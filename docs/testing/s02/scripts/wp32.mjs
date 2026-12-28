// S02-A console impact comparison, clean setup: audience LIVE, operator visuals NOT blacked out, warm-up discarded.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, loadDeck, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/s02-a"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_s02_cmp`, port: 9511, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const M = makeMeter(A); const R = { compare: [], gates: [] };
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
for (let d = 0; d < 4; d++) { await loadDeck(A, d, "Deck " + "ABCD"[d]); await send(A, `mixer.channel${d + 1}.volume`, 0.5); }
for (let d = 1; d <= 4; d++) await send(A, `deck${d}.keylock`);
for (let d = 1; d <= 4; d++) await send(A, `deck${d}.play`);
await sleep(3000);
await A.openVdj(); await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(4000);
await startAudience(A, "standard");
const gate = async (tag) => { const g = JSON.parse(await A.ev(`JSON.stringify({bo:window.dbdj.vdjStudio.getState().blackout, view:window.dbdj.vdjStudio.output.getState().measured?.view, status:window.dbdj.vdjStudio.output.getState().status})`)); R.gates.push({ tag, ...g }); console.log("gate", tag, JSON.stringify(g)); return g; };
let g = await gate("after start");
if (g.bo) { await A.ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); }
if (g.view === "black" || g.status === "blackout") { await A.ev(`window.dbdj.vdjStudio.output.restore()`); await sleep(3000); }
g = await gate("after restore");
const setConsole = async (s) => {
  const open = await A.ev(`!!document.querySelector('[data-testid=mdj]')`); const col = await A.ev(`document.querySelector('[data-testid=mdj]')?.dataset.collapsed === '1'`);
  if (s === "closed") { if (open) await click("mdj-hide"); }
  else { if (!open) await click("mdj-toggle"); await sleep(300); if (s === "collapsed") { if (!col) await click("mdj-collapse"); } else { if (col) await click("mdj-collapse"); await sleep(200); await click(s === "open4" ? "mdj-pair-all" : "mdj-pair-ab"); } }
  await sleep(2500);
};
const C = async (id, extra) => R.compare.push(await M.phase(id, 55, extra));
await M.phase("CMP-00 warm-up (discarded)", 60);
for (const [i, s] of ["closed", "open4", "closed", "open4", "collapsed", "openAB", "closed"].entries()) { await setConsole(s); const gg = await gate(s); await C(`CMP-${String(i + 1).padStart(2, "0")} 4 decks+keylock + VDJ preview + audience live, console ${s}`, { consoleState: s, gateBlackout: gg.bo, gateView: gg.view }); }
await A.shot("screenshots/10-compare-run-final");
writeFileSync(`${OUT}/console-impact-comparison.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
