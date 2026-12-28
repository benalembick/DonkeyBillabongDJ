// Shared measurement helpers for the S02 baseline / underrun / S02-A comparison runs. CPU = whole Electron process tree, % of ONE core.
import { execFileSync } from "node:child_process";
import { launch, attachTarget, sleep, SP } from "./cdp_lib.mjs";
export { launch, attachTarget, sleep, SP };
export const WAV = JSON.stringify(SP + "/vdj_test_124bpm.wav");
export function makeMeter(A) {
  const tree = () => JSON.parse(execFileSync("powershell", ["-NoProfile", "-File", `${SP}/tree.ps1`, "-Root", String(A.child.pid)], { encoding: "utf8" }));
  const perf = async () => JSON.parse(await A.ev(`JSON.stringify((()=>{const p=window.dbdj.audio.getPerformance(); return {ev:p.playbackStats?.underrunEvents ?? null, ms:p.playbackStats?.underrunDurationMs ?? null, stalls:p.clockStalls, stallMs:p.clockStallMs, cap:p.renderCapacity}})())`));
  const vdj = async () => JSON.parse(await A.ev(`JSON.stringify((()=>{const v=window.dbdj.vdjStudio, s=v.getState(), o=v.output?.getState?.(); return {fps:s.fps, p95:s.frameMs, qEff:s.qualityEffective, aud: o?.measured ? {fps:o.measured.fps, p95:o.measured.p95Ms, view:o.measured.view, delay:o.pictureDelay?.p95Ms ?? null} : null, blackout:s.blackout}})())`)).catch ? null : null;
  async function phase(name, secs, extra = {}) {
    const t0 = tree(), w0 = Date.now(), p0 = await perf(); const caps = [], vs = [];
    while ((Date.now() - w0) / 1000 < secs) { await sleep(5000); const p = await perf(); if (p.cap) caps.push(p.cap); try { const v = await A.ev(`JSON.stringify((()=>{const v=window.dbdj.vdjStudio; if(!v) return null; const s=v.getState(), o=v.output?.getState?.(); return {fps:s.fps, p95:s.frameMs, aud:o?.measured?{fps:o.measured.fps,p95:o.measured.p95Ms,view:o.measured.view}:null, bo:s.blackout, q:s.qualityEffective}})())`); vs.push(JSON.parse(v)); } catch {} }
    const t1 = tree(), w1 = Date.now(), p1 = await perf();
    const avg = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 1000) / 1000 : null;
    const vv = vs.filter(Boolean);
    const r = { name, secs: Math.round((w1 - w0) / 1000), appCpuPctOfOneCore: Math.round(((t1.cpuS - t0.cpuS) / ((w1 - w0) / 1000)) * 1000) / 10, workingSetMB: t1.wsMB, processes: t1.n,
      underrunEvents: p0.ev === null ? null : p1.ev - p0.ev, underrunMs: p0.ms === null ? null : Math.round((p1.ms - p0.ms) * 10) / 10, clockStalls30ms: p1.stalls - p0.stalls, clockStallMs: p1.stallMs - p0.stallMs,
      renderCapacityAvgLoad: avg(caps.map((c) => c.averageLoad)), renderCapacityPeakLoad: caps.length ? Math.max(...caps.map((c) => c.peakLoad)) : null, renderCapacityUnderrunRatioMax: caps.length ? Math.max(...caps.map((c) => c.underrunRatio)) : null,
      vdjPreviewFps: vv.length ? avg(vv.map((v) => v.fps)) : null, audienceFps: avg(vv.map((v) => v.aud?.fps).filter((x) => typeof x === "number")), audienceView: vv.length ? [...new Set(vv.map((v) => v.aud?.view))].join(",") : null, vdjBlackoutSeen: vv.some((v) => v.bo), ...extra };
    console.log(JSON.stringify(r)); return r;
  }
  return { phase, tree, perf };
}
export const loadDeck = (A, d, title) => A.ev(`window.dbdj.engine.loadTrack(${d}, {ref:${WAV},title:${JSON.stringify(title)},artist:'Test',album:'',source:'local',bpm:null,key:null}).then(()=>window.dbdj.engine.getState().decks[${d}].status)`);
export const send = (A, a, v = 1) => A.ev(`window.dbdj.bus.send(${JSON.stringify(a)}, ${v})`);
export async function startAudience(A, profile = "standard") {
  await A.ev(`window.dbdjDesktop.audience.sim({op:'add', id:9001, label:'Simulated audience TV', x:900, y:80, width:960, height:600, scale:1})`); await sleep(1000);
  await A.ev(`(()=>{const o=window.dbdj.vdjStudio.output; o.selectDisplay(9001); o.setMode('windowed'); o.setProfile(${JSON.stringify(profile)}); return 1})()`); await sleep(400);
  await A.ev(`window.dbdj.vdjStudio.output.start()`); await sleep(8000);
}
