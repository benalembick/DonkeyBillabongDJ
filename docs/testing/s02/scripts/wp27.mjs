// S02-0 baseline: whole-app CPU / memory / audio underruns, DJ-only vs VDJ preview vs VDJ + simulated audience output.
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { launch, attachTarget, sleep, SP } from "./cdp_lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/baseline"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_s02_0`, port: 9471, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const tree = () => JSON.parse(execFileSync("powershell", ["-NoProfile", "-File", `${SP}/tree.ps1`, "-Root", String(A.child.pid)], { encoding: "utf8" }));
const perf = async () => { const p = JSON.parse(await A.ev(`JSON.stringify(window.dbdj.audio?.getPerformance?.() ?? {})`)); return { underruns: p.playbackStats?.underrunEvents ?? null, underrunMs: p.playbackStats?.underrunMs ?? null }; };
const R = {};
async function phase(name, secs) {
  const t0 = tree(), w0 = Date.now(), p0 = await perf();
  await sleep(secs * 1000);
  const t1 = tree(), w1 = Date.now(), p1 = await perf();
  const cores = 14;
  R[name] = { secs, appCpuPercentOfOneCore: Math.round(((t1.cpuS - t0.cpuS) / ((w1 - w0) / 1000)) * 1000) / 10, processes: t1.n, workingSetMB: t1.wsMB, underrunEventsDuring: (p1.underruns ?? 0) - (p0.underruns ?? 0), underrunMsDuring: (p1.underrunMs ?? 0) - (p0.underrunMs ?? 0) };
  console.log(name, JSON.stringify(R[name]));
}
await A.playMusic(); await sleep(3000);
await phase("1_dj_only_idle_deck_tab", 60);
await A.openVdj(); await sleep(1500);
await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(4000);
await phase("2_vdj_preview_only", 60);
await A.ev(`window.dbdjDesktop.audience.sim({op:'add', id:9001, label:'Sim TV', x:900, y:80, width:960, height:600, scale:1})`); await sleep(1000);
await A.ev(`(()=>{const o=window.dbdj.vdjStudio.output; o.selectDisplay(9001); o.setMode('windowed'); o.setProfile('standard'); return 1})()`);
await A.ev(`window.dbdj.vdjStudio.output.start()`); await sleep(8000);
await phase("3_vdj_preview_plus_audience_output", 60);
R.env = { cpu: "Intel Core Ultra 7 165U (12 cores / 14 threads)", ramGB: 31, gpu: "Intel Graphics (integrated)", os: "Windows 11 Pro 10.0.26200", note: "isolated production build, simulated 960x600 second display, one physical monitor, user's own app also running; CPU is whole process tree (all renderers + main + GPU), % of ONE core; not GPU time" };
writeFileSync(`${OUT}/baseline.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
