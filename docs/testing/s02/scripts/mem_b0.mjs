// S02-B0 R7: memory drift investigation (isolated build, throwaway profile). Samples per-process working/private memory, JS heap, DOM counters.
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { launch, sleep, SP, loadDeck, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0"; mkdirSync(OUT, { recursive: true });
const WHICH = (process.env.MEM_RUNS ?? "idle,steady-hidden,steady-visible,churn").split(",");
const A = await launch({ ud: `${SP}/ud_mem`, port: 9551, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const R = { runs: [] };
const procs = () => JSON.parse(execFileSync("powershell", ["-NoProfile", "-File", `${SP}/memtree.ps1`, "-Root", String(A.child.pid)], { encoding: "utf8" }) || "[]");
const heap = async (gc = false) => { if (gc) await A.send("HeapProfiler.collectGarbage"); const h = (await A.send("Runtime.getHeapUsage")).result; const d = (await A.send("Memory.getDOMCounters")).result; return { jsUsedMB: +(h.usedSize / 1048576).toFixed(1), jsTotalMB: +(h.totalSize / 1048576).toFixed(1), nodes: d.nodes, listeners: d.jsEventListeners, documents: d.documents }; };
const lis = () => A.ev(`window.__mdjListeners ?? null`);
async function sample(tag) { const p = procs(); const sum = (f) => +p.filter(f).reduce((s, x) => s + x.wsMB, 0).toFixed(1); const s = { t: Date.now(), tag, wsTotalMB: sum(() => true), privTotalMB: +p.reduce((s, x) => s + x.privMB, 0).toFixed(1), browserMB: sum((x) => x.type === "browser"), rendererMB: sum((x) => x.type === "renderer"), gpuMB: sum((x) => x.type === "gpu-process"), utilityMB: sum((x) => x.type.startsWith("utility")), nProc: p.length, audView: await A.ev(`window.dbdj.vdjStudio?.output?.getState?.()?.measured?.view ?? null`).catch(() => null), ...(await heap(false)) }; return s; }
async function run(name, secs, every = 15, fn) { const t0 = Date.now(); const samples = []; if (fn) await fn(); while ((Date.now() - t0) / 1000 < secs) { samples.push(await sample(name)); await sleep(every * 1000); } samples.push(await sample(name)); const gc = await heap(true); const last = await sample(name + " (after forced GC)"); const first = samples[0], end = samples[samples.length - 1]; const slope = (k) => { const n = samples.length; const xs = samples.map((s) => (s.t - first.t) / 60000), ys = samples.map((s) => s[k]); const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n; const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1; return +(xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx).toFixed(2); }; const r = { name, secs, samples, slopeMBperMin: { wsTotal: slope("wsTotalMB"), renderer: slope("rendererMB"), gpu: slope("gpuMB"), browser: slope("browserMB"), utility: slope("utilityMB"), jsHeapUsed: slope("jsUsedMB") }, firstWs: first.wsTotalMB, endWs: end.wsTotalMB, afterGcJsUsedMB: gc.jsUsedMB, afterGcListeners: gc.listeners, afterGcNodes: gc.nodes, endNodes: end.nodes, endListeners: end.listeners, last }; R.runs.push(r); const views = [...new Set(samples.map((x) => x.audView))]; console.log(JSON.stringify({ name, audienceViews: views, firstWs: first.wsTotalMB, endWs: end.wsTotalMB, slope: r.slopeMBperMin, jsFirst: first.jsUsedMB, jsEnd: end.jsUsedMB, jsAfterGC: gc.jsUsedMB, nodes: [first.nodes, end.nodes], listeners: [first.listeners, end.listeners] })); writeFileSync(`${OUT}/memory_runs.json`, JSON.stringify(R, null, 1)); return r; }
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
await send(A, "mixer.master.level", 0.5);
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
if (WHICH.includes("idle")) { await run("MEM-01 idle app (no playback, VDJ not opened), 5 min", 300); }
for (let d = 0; d < 4; d++) { await loadDeck(A, d, "Deck " + "ABCD"[d]); await send(A, `mixer.channel${d + 1}.volume`, 0.4); await send(A, `deck${d + 1}.play`); }
await sleep(3000); await A.openVdj(); await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(3000);
await startAudience(A, "standard"); const g = JSON.parse(await A.ev(`JSON.stringify({bo:window.dbdj.vdjStudio.getState().blackout})`)); if (g.bo) { await A.ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(2500); }
await run("warm-up (4 decks + VDJ + audience), discarded", 120, 20);
if (WHICH.includes("steady-hidden")) { if (await A.ev(`!!document.querySelector('[data-testid=mdj]')`)) await click("mdj-hide"); await run("MEM-02 4 decks + VDJ preview + audience, console HIDDEN, 10 min", 600); }
if (WHICH.includes("steady-visible")) { await click("mdj-toggle"); await sleep(500); await click("mdj-pair-all"); await run("MEM-03 same workload, console VISIBLE (all decks), 10 min", 600); await click("mdj-hide"); }
if (WHICH.includes("churn")) {
  await run("MEM-04 console open/close x150 (hidden<->visible)", 20, 5, async () => { for (let i = 0; i < 150; i++) { await click("mdj-toggle"); await sleep(60); } });
  await run("MEM-05 console collapse/expand x150", 20, 5, async () => { await click("mdj-toggle"); await sleep(300); for (let i = 0; i < 150; i++) { await click("mdj-collapse"); await sleep(60); } await click("mdj-hide"); });
  const looks = ["factory.cosmic-drift.cosmic-dust", "factory.electric-organism.neon-veins", "factory.harmonic-ribbons.silk-ribbons", "factory.liquid-light.deep-ocean"];
  await run("MEM-06 VDJ look changes x40", 20, 5, async () => { for (let i = 0; i < 40; i++) { await A.ev(`window.dbdj.vdjStudio.selectVariation(${JSON.stringify(looks[i % 4])})`); await sleep(700); } });
  await run("MEM-07 audience output stop/start x4", 20, 5, async () => { for (let i = 0; i < 4; i++) { await A.ev(`window.dbdj.vdjStudio.output.stop()`); await sleep(2500); await A.ev(`window.dbdj.vdjStudio.output.start()`); await sleep(6000); } });
  await run("MEM-08 track reload on a stopped deck x25", 20, 5, async () => { await send(A, "deck4.play"); await sleep(500); for (let i = 0; i < 25; i++) { await loadDeck(A, 3, "Reload " + i); await sleep(300); } await send(A, "deck4.play"); });
  await run("MEM-09 VDJ quality profile changes x20", 20, 5, async () => { for (let i = 0; i < 20; i++) { await A.setSel("Quality", ["low", "standard", "high"][i % 3]); await sleep(1200); } await A.setSel("Quality", "standard"); });
  await run("MEM-10 tail: steady after churn, 4 min", 240);
}
writeFileSync(`${OUT}/memory_runs.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
