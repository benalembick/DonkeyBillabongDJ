// PM1a audio baseline and regression matrix (Experiment set A-J). Drives an ISOLATED build (S02_ISO) over CDP with a throwaway profile
// and generated WAVs. "Projection" in C-H is the PM1a harness running as a separate process next to the app (the proposed dedicated
// renderer does not exist yet). Never touches the library, settings, hardware or the user's dist/.
//   S02_ISO=<iso tree> node audio_matrix.mjs <outDir> <tmpDir> [rounds] [measureSeconds]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "../../../s02/scripts/cdp_lib.mjs";

const [OUT, TMP, roundsArg, secsArg] = process.argv.slice(2);
const ROUNDS = +(roundsArg ?? 2), SECS = +(secsArg ?? 30), SETTLE = 8;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../../../.."), HARNESS = path.join(HERE, "..", "harness");
const WAV = TMP + "/pm_tone_124.wav";
mkdirSync(OUT, { recursive: true });

const A = await launch({ ud: `${TMP}/ud_audio_${Date.now()}`, port: 9588, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1", DBDJ_SMOKE_WAIT_MS: "5400000" } });
const ev = (x) => A.ev(x);
const send = (a, v = 1) => ev(`window.dbdj.bus.send(${JSON.stringify(a)}, ${v})`);
const json = async (x) => JSON.parse(await ev(`JSON.stringify(${x})`));

const tree = (pid) => JSON.parse(execFileSync("powershell", ["-NoProfile", "-File", `${HERE}/tree.ps1`, "-Root", String(pid)], { encoding: "utf8" }));
const perf = () => json(`(()=>{const p=window.dbdj.audio.getPerformance(); return {ev:p.playbackStats?.underrunEvents ?? null, ms:p.playbackStats?.underrunDurationMs ?? null, stalls:p.clockStalls, stallMs:p.clockStallMs, cap:p.renderCapacity, long:window.__long ?? null}})()`);
await ev(`(()=>{window.__long={n:0,ms:0,max:0}; new PerformanceObserver(l=>{for(const e of l.getEntries()){__long.n++; __long.ms+=e.duration; __long.max=Math.max(__long.max,e.duration)}}).observe({entryTypes:['longtask']}); return 1})()`);

// ── app conditions ──
const nav = (re) => ev(`(()=>{const b=[...document.querySelectorAll('.main-navigation button, .main-navigation a, nav button')].find(b=>/${re}/i.test(b.textContent)); b?.click(); return !!b})()`);
let audienceOn = false;
async function appAudience(on) {
  if (on === audienceOn) return;
  if (on) {
    await ev(`window.dbdjDesktop.audience.sim({op:'add', id:9001, label:'Simulated audience TV', x:900, y:80, width:1920, height:1080, scale:1})`); await sleep(800);
    await ev(`(()=>{const o=window.dbdj.vdjStudio.output; o.selectDisplay(9001); o.setMode('windowed'); o.setProfile('standard'); return 1})()`); await sleep(400);
    await ev(`window.dbdj.vdjStudio.output.start()`); await sleep(4000);
  } else { await ev(`window.dbdj.vdjStudio.output.stop?.()`); await sleep(1000); await ev(`window.dbdjDesktop.audience.sim({op:'remove', id:9001})`); await sleep(800); }
  audienceOn = on;
}
let harness = null;
function startHarness(kind, seconds) {
  const exe = path.join(REPO, "node_modules/electron/dist/electron.exe");
  const child = spawn(exe, [HARNESS, "load", OUT, TMP, String(seconds), kind], { stdio: "ignore" });
  return { child, done: new Promise((r) => child.once("exit", r)) };
}

const SC = [
  { id: "A", name: "DJ only", tab: "DJ" },
  { id: "B", name: "existing VDJ Program (operator preview)", tab: "VDJ" },
  { id: "C", name: "single 1080p projection (harness)", tab: "DJ", harness: "single" },
  { id: "D", name: "dual 1080p projection (harness)", tab: "DJ", harness: "dual" },
  { id: "E", name: "dual projection + Virtual Stage", tab: "STAGE", harness: "dual" },
  { id: "F", name: "dual projection + VDJ + lighting colour sync", tab: "VDJ", harness: "dual", sync: true },
  { id: "G", name: "dual projection + VDJ audience + Virtual Stage + colour sync", tab: "STAGE", harness: "dual", audience: true, sync: true },
  { id: "H", name: "GPU saturation (4K heavy shader, separate process) + VDJ audience", tab: "VDJ", harness: "saturate", audience: true },
  { id: "I", name: "audience display removed and re-added every 6 s", tab: "VDJ", audience: true, disrupt: "display" },
  { id: "J", name: "audience renderer crashed and restarted every 10 s", tab: "VDJ", audience: true, disrupt: "crash" },
];

async function restoreVisuals() { await ev(`[...document.querySelectorAll('button')].find(b=>/Restore visuals/.test(b.textContent))?.click(); 1`); await sleep(800); }
async function openTab(tab) {
  if (tab === "DJ") await nav("^\\s*DJ|Perform");
  else if (tab === "VDJ") { await ev(`document.querySelector('.main-navigation .nav-vdj')?.click(); 1`); await sleep(2500); }
  else { await nav("Lighting"); await sleep(1500); await ev(`[...document.querySelectorAll('button')].find(b=>/^Virtual Stage$/.test(b.textContent.trim()))?.click(); 1`); await sleep(2500); }
  await sleep(800);
}

async function decks(n, keylock) {
  for (let d = 0; d < 4; d++) if (await ev(`window.dbdj.engine.getState().decks[${d}]?.playing === true`)) await send(`deck${d + 1}.play`);
  await sleep(300);
  for (let d = 0; d < n; d++) {
    await ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(WAV)},title:'PM deck ${d + 1}',artist:'T',album:'',source:'local',bpm:null,key:null})`);
    await ev(`window.dbdj.engine.setKeylock(${d}, ${keylock})`);
    await send(`mixer.channel${d + 1}.volume`, 0.5);
    await send(`deck${d + 1}.tempo`, d ? 0.56 : 0.45);
    await send(`deck${d + 1}.play`); await sleep(650);
  }
}
// representative mixing while measuring: crossfader sweep, tempo nudges, an echo on/off
function startMixing(n) {
  let k = 0;
  const t = setInterval(() => { k++; const x = 0.5 + 0.5 * Math.sin(k / 6); void send("mixer.crossfader", x.toFixed(3));
    if (k % 8 === 0) void send(`deck${1 + (k % n)}.tempo`, (0.45 + 0.1 * ((k / 8) % 2)).toFixed(3));
    if (k % 20 === 0) void send("deck1.fx.echo.toggle"); }, 250);
  return async () => { clearInterval(t); await send("mixer.crossfader.center"); await send("deck1.fx.off"); };
}

await send("mixer.master.level", +(process.env.PM_LEVEL ?? 0.05));
for (let i = 0; i < 4; i++) await ev(`JSON.stringify(window.dbdj.lighting.saveFixture({id:'pm${i}',name:'PM PAR ${i + 1}',defId:'generic/rgb-par',mode:'3-channel (RGB)',universe:1,address:${1 + i * 3},channelCount:3}))`);
if (await ev("window.dbdj.lighting.isArmed()")) throw new Error("lighting is armed - abort");
await ev(`document.querySelector('.main-navigation .nav-vdj')?.click(); 1`); await sleep(2000);
await A.openVdj();
// resume: phases already in the results file are kept and skipped
let prior = []; try { prior = JSON.parse(readFileSync(`${OUT}/audio_matrix.json`, "utf8")).phases; } catch {}
const R = { rounds: ROUNDS, measureS: SECS, settleS: SETTLE, phases: prior };
let cur = null;

async function phase(sc, keylock, round, ndecks = 2) {
  if (R.phases.some((p) => p.round === round && p.id === sc.id && p.decks === ndecks && p.keylock[0] === keylock)) return;
  if (!sc.audience) await appAudience(false);
  if (sc.audience && !audienceOn) { await openTab("VDJ"); await restoreVisuals(); await appAudience(true); cur = "VDJ"; }
  if (cur !== sc.tab) { await openTab(sc.tab); cur = sc.tab; }
  if (sc.tab === "VDJ") await restoreVisuals();
  await ev(`window.dbdj.unified.setSync({enabled:${!!sc.sync}})`);
  await decks(ndecks, keylock);
  if (sc.harness) harness = startHarness(sc.harness, SETTLE + SECS + 12);
  const stopMix = startMixing(ndecks);
  await sleep(SETTLE * 1000);
  const t0 = tree(A.child.pid), w0 = Date.now(), p0 = await perf();
  const h0 = harness ? tree(harness.child.pid) : null;
  let disruptions = 0;
  while ((Date.now() - w0) / 1000 < SECS) {
    if (sc.disrupt === "display") { await sleep(3000); await ev(`window.dbdjDesktop.audience.sim({op:'remove', id:9001})`); await sleep(1500);
      await ev(`window.dbdjDesktop.audience.sim({op:'add', id:9001, label:'Simulated audience TV', x:900, y:80, width:1920, height:1080, scale:1})`); await sleep(600);
      await ev(`(()=>{const o=window.dbdj.vdjStudio.output; o.selectDisplay(9001); return 1})()`); await ev(`window.dbdj.vdjStudio.output.start()`); await sleep(800); await ev(`window.dbdj.vdjStudio.output.restore().then(String)`); await sleep(500); disruptions++; }
    else if (sc.disrupt === "crash") { await sleep(6000); await ev(`window.dbdjDesktop.audience.sim({op:'kill-renderer'})`); await sleep(2000); await ev(`window.dbdj.vdjStudio.output.start()`); await sleep(1500); await ev(`window.dbdj.vdjStudio.output.restore().then(String)`); await sleep(500); disruptions++; }
    else await sleep(3000);
  }
  const h1 = harness ? tree(harness.child.pid) : null;
  const t1 = tree(A.child.pid), w1 = Date.now(), p1 = await perf();
  const extra = await json(`(()=>{const v=window.dbdj.vdjStudio, s=v.getState(), o=v.output?.getState?.(); const u=window.dbdj.unified.sync.status(); return {previewFps:s.fps, audience:o?{status:o.status, view:o.measured?.view ?? null, fps:o.measured?.fps ?? null, w:o.effective?.width}:null, sync:{running:u.running, frames:u.frames, driven:u.driven, armed:u.armed}, playing:window.dbdj.engine.getState().decks.map(d=>d.playing), keylock:window.dbdj.engine.getState().decks.map(d=>d.keylock)}})()`);
  await stopMix();
  if (harness) { await harness.done; harness = null; }
  const secs = (w1 - w0) / 1000;
  const r = { startedAt: new Date(w0).toISOString(), display: process.env.PM_DISPLAY ?? "simulated", id: sc.id, name: sc.name, keylock, round, decks: ndecks, secs: Math.round(secs),
    underrunEvents: p1.ev - p0.ev, underrunMs: +(p1.ms - p0.ms).toFixed(1), clockStalls: p1.stalls - p0.stalls, clockStallMs: p1.stallMs - p0.stallMs,
    longTasks: p1.long.n - p0.long.n, longTaskMs: Math.round(p1.long.ms - p0.long.ms),
    appCpuPct: sc.disrupt ? null : +(((t1.cpuS - t0.cpuS) / secs) * 100).toFixed(1), appWsMB: t1.wsMB, harnessCpuPct: h0 && h1 ? +(((h1.cpuS - h0.cpuS) / secs) * 100).toFixed(1) : null, disruptions, ...extra };
  R.phases.push(r); console.log(JSON.stringify(r)); writeFileSync(`${OUT}/audio_matrix.json`, JSON.stringify(R, null, 1));
}

// PM_ONLY="A,D,H": key-lock-on confirmation run of just those scenarios, order rotated each round
if (process.env.PM_ONLY) { const ids = process.env.PM_ONLY.split(","); for (let round = 1; round <= ROUNDS; round++) for (let i = 0; i < ids.length; i++) await phase(SC.find((x) => x.id === ids[(i + round - 1) % ids.length]), true, round); }
else if (process.env.PM_PHYS) {
  if (!process.env.PM_DISPLAY) throw new Error("PM_PHYS needs PM_DISPLAY");
  const ids = process.env.PM_PHYS === "elevated" ? ["H"] : ["A", "C"];
  outer: for (let round = 1; round <= ROUNDS; round++) for (const id of ids) for (const n of [1, 2]) for (const kl of [false, true]) {
    const sc = SC.find((x) => x.id === id); await phase({ ...sc, audience: false, tab: "DJ" }, kl, round, n);
    if (R.phases.at(-1).underrunMs > 3000) { console.log("STOP: excessive audio instability, ending overload testing"); break outer; }
  }
}
else for (let round = 1; round <= ROUNDS; round++) {
  const order = round % 2 ? SC : [...SC].reverse();          // reversed second round so position in the run is not confounded with the scenario
  for (const sc of order) for (const kl of round % 2 ? [false, true] : [true, false]) await phase(sc, kl, round);
  for (const sc of [SC[0], SC[3]]) for (const kl of [false, true]) await phase(sc, kl, round, 1);   // single deck
}
await appAudience(false);
for (let d = 0; d < 2; d++) await send(`deck${d + 1}.play`);
writeFileSync(`${OUT}/audio_matrix.json`, JSON.stringify({ ...R, rendererErrors: A.errors.slice(0, 30) }, null, 1));
await A.close(); process.exit(0);
