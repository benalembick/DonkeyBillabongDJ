// Part A: tap the REAL VDJ preview canvas of the isolated DJ build (CDP-injected; no app file changed) and measure read-back cost + app health.
// Run from the scratchpad (needs cdp_lib.mjs / s02lib.mjs). Output: ../../b0/frame-transfer-partA.json
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, loadDeck, send } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_fxa`, port: 9541, out: OUT });
const M = makeMeter(A); const R = { phases: [], blackout: null, cleanup: null, apiProbe: null };
R.apiProbe = JSON.parse(await A.ev(`JSON.stringify((()=>{const c=new AudioContext(); const ps=c.playbackStats; const o={electron:navigator.userAgent.match(/Electron\\/[\\d.]+/)?.[0], chrome:navigator.userAgent.match(/Chrome\\/[\\d.]+/)?.[0], hasPlaybackStats:!!ps, statsKeys: ps? Object.getOwnPropertyNames(Object.getPrototypeOf(ps)):[], statsJson: ps? JSON.parse(JSON.stringify(ps)):null, hasRenderCapacity: 'renderCapacity' in c, baseLatency:c.baseLatency, sampleRate:c.sampleRate}; c.close(); return o})())`));
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
for (let d = 0; d < 2; d++) { await loadDeck(A, d, "Deck " + "AB"[d]); await send(A, `mixer.channel${d + 1}.volume`, 0.4); await send(A, `deck${d + 1}.play`); }
await sleep(2000); await A.openVdj(); await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(4000);
await A.ev(`(()=>{ const cv=document.querySelector('canvas.vdj-canvas'); const wk=new Worker(URL.createObjectURL(new Blob(['onmessage=e=>{e.data.bmp.close();postMessage(e.data.seq)}'])));
  const X=window.__fx={cv,wk,cfg:null,ms:[],sent:0,dropped:0,acked:0,inflight:0,seq:0,lum:null,open:0,sizes:[],last:0,err:null};
  wk.onmessage=()=>{X.inflight=0;X.acked++};
  const lc=document.createElement('canvas'); lc.width=lc.height=8; const lg=lc.getContext('2d',{willReadFrequently:true});
  (function loop(t){ requestAnimationFrame(loop); if(!X.cfg) return; if(t-X.last<1000/X.cfg.fps) return; X.last=t;
    if(X.inflight){X.dropped++;return}
    const a=performance.now(); X.inflight=1; const s=++X.seq;
    createImageBitmap(cv,{resizeWidth:X.cfg.w,resizeHeight:X.cfg.h,resizeQuality:'low'}).then(b=>{ X.ms.push(performance.now()-a); X.sent++; if(X.cfg.lum){lg.drawImage(b,0,0,8,8); const d=lg.getImageData(0,0,8,8).data; let m=0; for(let i=0;i<d.length;i+=4)m+=d[i]+d[i+1]+d[i+2]; X.lum=m/(d.length/4*3)} wk.postMessage({bmp:b,seq:s},[b]); }).catch(e=>{X.inflight=0;X.err=String(e)});
  })(0); return !!cv })()`);
const grab = async () => JSON.parse(await A.ev(`JSON.stringify((()=>{const X=window.__fx; const s=[...X.ms].sort((a,b)=>a-b); const p=q=>s.length?+s[Math.min(s.length-1,Math.floor(s.length*q))].toFixed(2):null; const o={sent:X.sent,dropped:X.dropped,acked:X.acked,capMsP50:p(.5),capMsP95:p(.95),capMsMax:p(1),lum:X.lum,err:X.err}; X.ms=[];X.sent=0;X.dropped=0;X.acked=0;return o})())`));
const set = (c) => A.ev(`window.__fx.cfg=${JSON.stringify(c)}; 1`);
await set(null); await M.phase("warm-up", 25);
const CASES = [null, { w: 160, h: 90, fps: 5 }, { w: 320, h: 180, fps: 10 }, { w: 480, h: 270, fps: 15 }, null, { w: 480, h: 270, fps: 15 }, null];
for (const c of CASES) { await set(c ? { ...c, lum: false } : null); await grab(); const ph = await M.phase(c ? `capture ${c.w}x${c.h}@${c.fps}` : "no capture", 40, { cfg: c }); const g = await grab(); R.phases.push({ ...ph, capture: g }); }
// safety: blackout -> the captured frame must be black, never the pre-blackout picture
await set({ w: 160, h: 90, fps: 10, lum: true }); await sleep(2000); const before = await grab();
await A.ev(`window.dbdj.vdjStudio.blackout?.(); 1`); await sleep(2500); const after = await grab();
R.blackout = { lumBefore: before.lum, lumAfterBlackout: after.lum, note: "mean RGB of an 8x8 reduction of the captured frame (0 = black)" };
await set(null); await sleep(500);
R.cleanup = JSON.parse(await A.ev(`JSON.stringify({inflight:window.__fx.inflight, acked:window.__fx.acked})`));
writeFileSync(`${OUT}/frame-transfer-partA.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
