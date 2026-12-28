// S02 underrun investigation (UI-xx) and S02-A console impact comparison (CMP-xx). Isolated build, simulated audience display.
import { writeFileSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { launch, sleep, SP, makeMeter, loadDeck, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/underrun-investigation"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_s02_ui`, port: 9501, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const M = makeMeter(A); const R = { underrun: [], compare: [] };
const S = 55;
const U = async (id, extra) => R.underrun.push(await M.phase(id, S, extra));
const look = (id) => A.ev(`window.dbdj.vdjStudio.selectVariation('${id}')`);
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const prefs = (p) => A.ev(`localStorage.setItem('dbdj.minidj.v1', ${JSON.stringify(JSON.stringify({ v: 1, ...p }))})`);
// --- setup: one deck playing (the S02-0 baseline condition) ---
await loadDeck(A, 0, "Deck A"); await send(A, "mixer.channel1.volume", 0.5); await send(A, "deck1.play"); await sleep(3000);
await U("UI-01 control: audio only (DJ tab, 1 deck)");
await U("UI-02 control: audio only (repeat)");
await A.openVdj(); await look("factory.cosmic-drift.cosmic-dust"); await sleep(4000);
await U("UI-03 VDJ preview only, Cosmic Dust (1)");
await U("UI-04 VDJ preview only, Cosmic Dust (2)");
await startAudience(A, "standard");
await U("UI-05 preview + audience standard, Cosmic Dust (run 1 of 3)");
await U("UI-06 preview + audience standard, Cosmic Dust (run 2 of 3)");
await U("UI-07 preview + audience standard, Cosmic Dust (run 3 of 3)");
await A.ev(`window.dbdj.vdjStudio.output.setProfile('low')`); await sleep(4000);
await U("UI-08 audience Low profile (1280x720@30)");
await A.ev(`window.dbdj.vdjStudio.output.setProfile('enhanced')`); await sleep(4000);
await U("UI-09 audience Enhanced profile (1080p60)");
await A.ev(`window.dbdj.vdjStudio.output.setProfile('standard')`); await sleep(4000);
await look("factory.spectrum-bars.classic"); await sleep(4000);
await U("UI-10 preview + audience standard, light look (Spectrum Bars Classic)");
await look("factory.liquid-light.liquid-rainbow"); await sleep(4000);
await U("UI-11 preview + audience standard, Liquid Light Rainbow");
await look("factory.cosmic-drift.cosmic-dust"); await sleep(4000);
await A.ev(`window.dbdj.vdjStudio.setQuality('low')`); await sleep(4000);
await U("UI-12 preview quality Low + audience standard, Cosmic Dust");
await A.ev(`window.dbdj.vdjStudio.setQuality('standard')`); await sleep(2000);
await A.ev(`document.querySelector('.main-navigation .nav-dj, .main-navigation [data-nav=dj]')?.click()`);
await A.ev(`[...document.querySelectorAll('.main-navigation button, .main-navigation a')].find(b=>/DJ Deck/.test(b.textContent))?.click(); 1`); await sleep(3000);
await U("UI-13 audience output live with the operator preview not on screen (VDJ tab left; headless engine)");
await A.ev(`window.dbdj.vdjStudio.output.stop?.()`); await sleep(500);
// control: generic CPU contention without VDJ
const burner = spawn(process.execPath, [`${SP}/burn.cjs`, "8", String(S + 4)], { stdio: "ignore" }); await sleep(1500);
await U("UI-14 control: audio only + 8 busy threads (generic CPU contention, no VDJ)"); try { burner.kill(); } catch {}
// --- S02-A comparison: four decks + key lock + VDJ preview (+ audience), console states ---
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
for (let d = 1; d < 4; d++) { await loadDeck(A, d, "Deck " + "ABCD"[d]); await send(A, `mixer.channel${d + 1}.volume`, 0.5); await send(A, `deck${d + 1}.play`); }
for (let d = 1; d <= 4; d++) await send(A, `deck${d}.keylock`);
await A.ev(`[...document.querySelectorAll('.main-navigation button, .main-navigation a')].find(b=>/VDJ Studio/.test(b.textContent))?.click(); 1`); await sleep(3000);
const rs = await A.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/Start audience output/.test(b.textContent)); b?.click(); return !!b})()`); await sleep(9000);
const C = async (id, extra) => R.compare.push(await M.phase(id, S, extra));
const state = async (s) => { await A.ev(`localStorage.setItem('dbdj.minidj.v1', ${JSON.stringify(JSON.stringify(s === "closed" ? { v: 1, open: false, collapsed: false, pair: "auto" } : s === "collapsed" ? { v: 1, open: true, collapsed: true, pair: "auto" } : s === "open4" ? { v: 1, open: true, collapsed: false, pair: "all" } : { v: 1, open: true, collapsed: false, pair: "ab" }))})`); await A.ev(`location.reload()`); await sleep(16000);
  // after reload the app restarts engine state: reload would stop audio, so do not reload; use the UI instead
};
// (reload would restart audio, so drive the console through its own buttons)
const setConsole = async (s) => {
  const open = await A.ev(`!!document.querySelector('[data-testid=mdj]')`); const col = await A.ev(`document.querySelector('[data-testid=mdj]')?.dataset.collapsed === '1'`);
  if (s === "closed") { if (open) await click("mdj-hide"); }
  else { if (!open) await click("mdj-toggle"); await sleep(300); if (s === "collapsed") { if (!col) await click("mdj-collapse"); } else { if (col) await click("mdj-collapse"); await click(s === "open4" ? "mdj-pair-all" : "mdj-pair-ab"); } }
  await sleep(2500);
};
await sleep(2000);
for (const [i, s] of ["closed", "open4", "closed", "open4", "collapsed", "openAB", "closed"].entries()) { await setConsole(s); await C(`CMP-${String(i + 1).padStart(2, "0")} 4 decks+keylock + VDJ preview + audience, console ${s}`, { consoleState: s }); }
R.env = { note: "see extended baseline; same machine and build; user's own app running at the same time; simulated audience display", repeats: "UI-05..07 are three identical runs; CMP rows alternate closed/open to expose run-to-run variation" };
writeFileSync(`${OUT}/underrun-and-s02a-compare.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
