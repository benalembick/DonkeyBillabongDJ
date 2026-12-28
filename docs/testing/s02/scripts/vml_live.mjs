// VML live validation: isolated build, throwaway profile, simulated audience display. No hardware.
import { writeFileSync, mkdirSync, renameSync, existsSync } from "node:fs";
import { launch, attachTarget, sleep, SP, send } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/vml"; mkdirSync(OUT + "/screenshots", { recursive: true });
const MED = SP + "/vml_media"; mkdirSync(MED, { recursive: true });
const PICK = SP + "/vml_pick.json"; const pick = (a) => writeFileSync(PICK, JSON.stringify(a));
pick([]);
const A = await launch({ ud: `${SP}/ud_vml`, port: 9581, out: OUT + "/screenshots", env: { DBDJ_AUDIENCE_SIM: "1", DBDJ_MEDIA_TEST_PICK: PICK } });
const R = { checks: [], notes: [] };
const chk = (name, ok, detail = "") => { R.checks.push({ name, ok: !!ok, detail }); console.log(ok ? "PASS" : "FAIL", name, detail); };
const LS = (expr) => A.ev(`(()=>{const s=window.dbdj.layerStudio; const st=s.getState(); return ${expr}})()`);
const tid = (t, expr = "1") => A.ev(`(()=>{const e=document.querySelector('[data-testid=${t}]'); return e ? (${expr}) : null})()`).then((v) => v ?? null);
const click = (t) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${t}]'); b?.click(); return !!b})()`);
const px = (canvasExpr, x, y, w = 4, h = 4) => A.ev(`(()=>{const c=${canvasExpr}; if(!c||!c.width) return null; const d=c.getContext('2d').getImageData(Math.floor(c.width*${x}),Math.floor(c.height*${y}),${w},${h}).data; let r=0,g=0,b=0,n=d.length/4; for(let i=0;i<d.length;i+=4){r+=d[i];g+=d[i+1];b+=d[i+2]} return [r/n,g/n,b/n].map(Math.round)})()`);
const PREV = `document.querySelector('[data-testid=vml-preview]')`;
const tab = (n) => click(`vml-tab-${n}`);

// ── make test media inside the page, write to disk ──
const gen = JSON.parse(await A.ev(`(async()=>{
  const blob = (c, t, q) => new Promise((r) => c.toBlob(r, t, q));
  const b64 = async (b) => { const u = new Uint8Array(await b.arrayBuffer()); let s=''; for (let i=0;i<u.length;i+=0x8000) s += String.fromCharCode(...u.subarray(i,i+0x8000)); return btoa(s); };
  const out = {};
  let c = document.createElement('canvas'); c.width = 400; c.height = 400; let x = c.getContext('2d'); // transparent logo
  x.clearRect(0,0,400,400); x.fillStyle='#ff2040'; x.beginPath(); x.arc(200,200,170,0,7); x.fill(); x.fillStyle='#fff'; x.font='bold 120px sans-serif'; x.textAlign='center'; x.fillText('LOGO',200,240);
  out.logo = await b64(await blob(c,'image/png'));
  c = document.createElement('canvas'); c.width=640; c.height=360; x = c.getContext('2d'); const g = x.createLinearGradient(0,0,640,360); g.addColorStop(0,'#2060ff'); g.addColorStop(1,'#20e0a0'); x.fillStyle=g; x.fillRect(0,0,640,360);
  out.photo = await b64(await blob(c,'image/jpeg',0.8));
  out.webp = await b64(await blob(c,'image/webp',0.8));
  // video via MediaRecorder
  c = document.createElement('canvas'); c.width=320; c.height=180; x = c.getContext('2d'); const st = c.captureStream(30); const rec = new MediaRecorder(st, {mimeType:'video/webm;codecs=vp8'}); const parts=[]; rec.ondataavailable=(e)=>parts.push(e.data);
  rec.start(); const t0=performance.now(); await new Promise((res)=>{ const f=()=>{ const t=(performance.now()-t0)/1000; x.fillStyle='hsl('+(t*90%360)+',70%,40%)'; x.fillRect(0,0,320,180); x.fillStyle='#fff'; x.fillRect(20+t*100%250,70,40,40); if(t<2.5) requestAnimationFrame(f); else res(); }; f(); });
  rec.stop(); await new Promise((r)=>rec.onstop=r); out.video = await b64(new Blob(parts,{type:'video/webm'}));
  return JSON.stringify(out); })()`));
const w = (n, b64) => writeFileSync(`${MED}/${n}`, Buffer.from(b64, "base64"));
w("logo.png", gen.logo); w("photo.jpg", gen.photo); w("pic.webp", gen.webp); w("clip.webm", gen.video);
writeFileSync(`${MED}/shape.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#0c0"/></svg>`);
writeFileSync(`${MED}/evil.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="window.__pwned=1"><script>window.__pwned=1;fetch('http://127.0.0.1:1/x')</script><rect width="100" height="100" fill="#f0f"/></svg>`);
writeFileSync(`${MED}/bogus.png`, "this is not a png at all, just text padding padding padding");
writeFileSync(`${MED}/virus.exe`, "MZ not importable");
chk("test media created (png/jpg/webp/webm/svg)", existsSync(`${MED}/clip.webm`), `webm ${Buffer.from(gen.video, "base64").length} B`);

await A.openVdj(); await sleep(1500);
await A.tab("Layers"); await sleep(1200);
chk("Layers tab renders composer", (await tid("vml-root")) === 1);
chk("starts as visualiser only (legacy path untouched)", (await LS("!st.compositorActive")) === true);
chk("preview overlay hidden when composition is visualiser-only", (await tid("vml-preview", "e.style.display")) === "none");

// ── import ──
await tab("media"); await sleep(400);
pick([`${MED}/logo.png`, `${MED}/photo.jpg`, `${MED}/pic.webp`, `${MED}/clip.webm`, `${MED}/shape.svg`, `${MED}/evil.svg`, `${MED}/bogus.png`, `${MED}/virus.exe`]);
await click("vml-import-files"); await sleep(5000);
const assets = JSON.parse(await A.ev(`JSON.stringify(window.dbdj.layerStudio.media.getState().assets.map(a=>({n:a.name,k:a.kind,s:a.status,w:a.width,h:a.height,d:a.duration,t:a.hasThumb,f:a.format})))`));
console.log(assets);
chk("6 valid files imported; bogus + .exe rejected", assets.length === 6, JSON.stringify(assets.map((a) => a.n)));
const get = (n) => assets.find((a) => a.n.startsWith(n));
chk("PNG dimensions + thumbnail", get("logo")?.w === 400 && get("logo")?.t === true);
chk("JPEG + WebP probed", get("photo")?.w === 640 && get("pic")?.w === 640);
chk("video probed: duration + thumbnail", (get("clip")?.d ?? 0) > 1 && get("clip")?.t === true, JSON.stringify(get("clip")));
chk("SVG probed", get("shape")?.w > 0);
chk("import message mentions skipped files", /skipped/.test(await A.ev(`window.dbdj.layerStudio.media.getState().message||''`)));
pick([`${MED}/logo.png`]); await click("vml-import-files"); await sleep(1500);
chk("duplicate detection: re-import adds nothing", (await A.ev(`window.dbdj.layerStudio.media.getState().assets.length`)) === 6 && /already/.test(await A.ev(`window.dbdj.layerStudio.media.getState().message||''`)));
chk("grid shows tiles with thumbnails", (await tid("vml-grid", "e.querySelectorAll('img').length")) >= 4);
await A.shot("01-media-library");

// ── compose ──
await tab("layers"); await sleep(300);
const idOf = (n) => A.ev(`window.dbdj.layerStudio.media.getState().assets.find(a=>a.name.startsWith('${n}')).id`);
const ls = (expr) => A.ev(`(()=>{const s=window.dbdj.layerStudio; return ${expr}})()`);
await ls(`s.addLayer('gradient',{name:'Backdrop'})`); await ls(`s.addLayer('visualiser')`);
await ls(`s.addAsset('${await idOf("photo")}','full')`);
const photoId = await ls(`s.getState().selectedId`); await ls(`s.update('${photoId}',{opacity:0.5, blend:'screen'})`);
await ls(`s.addAsset('${await idOf("logo")}','bottom-right')`); const logoId = await ls(`s.getState().selectedId`);
await ls(`s.addLayer('text',{text:'Hello Scouts'})`); const textId = await ls(`s.getState().selectedId`);
await sleep(1500);
chk("composition active with 5 layers", (await LS("st.compositorActive && st.comp.layers.length")) === 5);
chk("preview overlay visible", (await tid("vml-preview", "e.style.display")) === "block");
const logoPx = await px(PREV, 0.9, 0.85, 6, 6); // bottom-right area: red logo disc
chk("transparent logo composited bottom-right (red disc, not black box)", logoPx && logoPx[0] > 150 && logoPx[1] < 120, JSON.stringify(logoPx));
chk("stack lists layers in UI", (await tid("vml-stack", "e.querySelectorAll('[data-testid=vml-layer]').length")) === 5);
await ls(`s.addLayer('effect',{effect:'vignette'})`);
await ls(`s.update('${logoId}',{reactive:[{source:'bass',target:'scale',amount:0.6,smoothing:0.5,sensitivity:1.5,min:0.5,max:1.5}]})`);
await ls(`s.toggleVisible('${textId}')`); await sleep(300);
chk("hide layer", (await ls(`s.getState().comp.layers.find(l=>l.id==='${textId}').visible`)) === false);
await ls(`s.toggleLock('${logoId}')`); await ls(`s.update('${logoId}',{opacity:0.1})`);
chk("locked layer refuses edits", (await ls(`s.getState().comp.layers.find(l=>l.id==='${logoId}').opacity`)) !== 0.1);
await ls(`s.toggleLock('${logoId}')`); await ls(`s.toggleVisible('${textId}')`);
const before = await ls(`s.getState().comp.layers.map(l=>l.id).indexOf('${photoId}')`);
await ls(`s.moveLayer('${photoId}', 0)`);
chk("reorder moves layer", (await ls(`s.getState().comp.layers.map(l=>l.id).indexOf('${photoId}')`)) === 0 && before > 0);
await ls(`s.undoEdit()`); chk("undo restores order", (await ls(`s.getState().comp.layers.map(l=>l.id).indexOf('${photoId}')`)) === before);
await ls(`s.group(['${textId}','${logoId}'])`); chk("group", (await ls(`s.getState().comp.layers.some(l=>l.kind==='group')`)) === true);
await ls(`s.undoEdit()`);
// ── video ──
await ls(`s.addAsset('${await idOf("clip")}','centre')`); const vidId = await ls(`s.getState().selectedId`); await sleep(2500);
chk("video layer decoding and playing, muted", (await ls(`s.preview.stats().media.videos`)) >= 1 && (await ls(`s.preview.stats().media.playing`)) >= 1, JSON.stringify(await ls(`s.preview.stats().media`)));
const vElMuted = await A.ev(`[...document.querySelectorAll('video')].every(v=>v.muted)`);
chk("video elements are muted (never in the DJ audio path)", vElMuted === true);
await ls(`s.videoCommand('${vidId}','pause')`); await sleep(800); chk("video pause", (await ls(`s.preview.stats().media.playing`)) === 0);
await ls(`s.videoCommand('${vidId}','play')`); await sleep(800); chk("video resume", (await ls(`s.preview.stats().media.playing`)) >= 1);
await ls(`s.update('${vidId}',{speed:1.5, loop:true})`); await ls(`s.videoCommand('${vidId}','restart')`); await sleep(500);
await ls(`s.update('${vidId}',{visible:false})`); await sleep(1200); chk("hidden video is paused (decode suspended)", (await ls(`s.preview.stats().media.playing`)) === 0);
await ls(`s.update('${vidId}',{visible:true})`); await sleep(800);
chk("no frame errors", ((await ls(`s.preview.stats().error`)) ?? null) === null);
await A.tab("Layers"); await tab("layers"); await sleep(500); await A.shot("02-layers-composition");

// ── evil svg ──
await ls(`s.addAsset('${await idOf("evil")}','centre')`); await sleep(1500);
chk("SVG script did not execute", (await A.ev(`window.__pwned === undefined`)) === true);
await ls(`s.removeLayer(s.getState().selectedId)`);

// ── scenes ──
await tab("scenes"); await sleep(300);
await A.ev(`(()=>{const e=document.querySelector('[data-testid=vml-scene-name]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Test Scene One'); e.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
await click("vml-scene-save"); await sleep(2500);
chk("scene saved + listed", (await LS("st.scenes.length")) === 1 && (await tid("vml-scene", "1")) === 1);
chk("scene has thumbnail", (await LS("st.scenes[0].hasThumb")) === true);
await ls(`s.resetToVisualiserOnly()`); await sleep(1800);
chk("reset -> visualiser only", (await LS("!st.compositorActive")) === true);
await click("vml-scene-recall"); await sleep(2000);
const n1 = await LS("st.comp.layers.length"); chk("recall restores the composition", n1 >= 6, "layers=" + n1);
chk("recalled composition active again", (await LS("st.compositorActive")) === true);
await A.shot("03-scenes");
// templates
for (const t of ["scouts-disco", "christmas-party", "birthday", "wedding", "corporate", "neon-nightclub", "ambient", "logo-visualiser", "photo-slideshow"]) {
  await ls(`s.newFromTemplate('${t}')`); await sleep(500);
  if (t === "neon-nightclub" || t === "scouts-disco") await A.shot(`04-template-${t}`);
}
chk("all 9 templates loaded without error", ((await ls(`s.preview.stats().error`)) ?? null) === null);
// preview/program
const progBefore = await ls(`s.getState().comp.name`);
await ls(`s.prepare(s.getState().scenes[0].id)`); await sleep(700);
chk("prepare does not change program", (await ls(`s.getState().comp.name`)) === progBefore && (await LS("!!st.next")) === true);
await A.shot("05-next-preview");
await ls(`s.setTransition({kind:'cut'})`); await click("vml-take"); await sleep(800);
chk("TAKE puts prepared scene on program", (await ls(`s.getState().comp.layers.length`)) >= 6 && (await LS("!st.next")) === true);
// scene duplicate / rename / delete
await ls(`s.duplicateScene(s.getState().scenes[0].id)`); await sleep(1200); chk("duplicate scene", (await LS("st.scenes.length")) === 2);
await ls(`s.renameScene(s.getState().scenes[0].id,'Renamed')`); await sleep(800); chk("rename scene", (await LS("st.scenes.some(x=>x.name==='Renamed')")) === true);
await ls(`s.patchScene(s.getState().scenes[0].id,{favourite:true,tags:['party']})`); await sleep(800); chk("favourite/tags persist", (await LS("st.scenes.some(x=>x.favourite&&x.tags.includes('party'))")) === true);
await ls(`s.deleteScene(s.getState().scenes[1].id)`); await sleep(800); chk("delete scene", (await LS("st.scenes.length")) === 1);

// ── usage / missing / relink / safe remove ──
const savedScene = await ls(`s.getState().scenes[0].id`);
const usage = await A.ev(`window.dbdj.layerStudio.media.getState().assets.filter(a=>a.usedBy.length).length`);
chk("usage tracking: assets list the scenes using them", usage >= 3, "used=" + usage);
const lid = await idOf("logo");
const rm = await A.ev(`window.dbdj.layerStudio.media.remove('${lid}',false).then(r=>JSON.stringify(r))`);
chk("safe remove refuses an asset used by a scene", /"ok":false/.test(rm) && /usedBy/.test(rm), rm);
renameSync(`${MED}/logo.png`, `${MED}/logo_moved.png`);
await ls(`s.media.refresh()`); await sleep(1200);
chk("missing file detected", (await ls(`s.media.byId('${lid}').missing`)) === true);
await ls(`s.loadComposition(s.getState().comp, false)`); await sleep(500);
chk("composition reports missing media; renders without crash", (await LS("st.missing.length")) >= 1 && ((await ls(`s.preview.stats().error`)) ?? null) === null);
await tab("media"); await sleep(300); await A.shot("06-missing-asset");
pick([`${MED}/logo_moved.png`]); const rl = await A.ev(`window.dbdj.layerStudio.media.relink('${lid}').then(r=>JSON.stringify(r))`); await sleep(1200);
chk("relink restores the asset", /"ok":true/.test(rl) && (await ls(`s.media.byId('${lid}').missing`)) === false, rl);
chk("original file never deleted by the app", existsSync(`${MED}/logo_moved.png`));

// ── safety: blackout over layers + videos ──
await tab("layers"); await ls(`s.newFromTemplate('logo-visualiser')`); await ls(`s.addAsset('${await idOf("clip")}','full')`); await sleep(1500);
const lit = await px(PREV, 0.5, 0.5, 40, 40);
await A.ev(`window.dbdj.vdjStudio.blackout()`); await sleep(900);
const dark = await px(PREV, 0.5, 0.5, 40, 40);
chk("BLACKOUT blanks the composite (all layers + video)", dark && dark.every((v) => v < 6), `lit=${JSON.stringify(lit)} dark=${JSON.stringify(dark)}`);
chk("blackout pauses video decoding", (await ls(`s.preview.stats().media.playing`)) === 0);
await A.shot("07-blackout");
await A.ev(`window.dbdj.vdjStudio.restore()`); await sleep(1500);
chk("restore returns the composition", (await px(PREV, 0.5, 0.5, 40, 40)).some((v) => v > 10));

// ── guard: a hostile full-white strobing composition is limited ──
await ls(`s.loadComposition(Object.assign({}, s.getState().comp, {layers:[]}), false)`);
await ls(`s.addLayer('solid',{name:'White',color:'#ffffff'})`);
await ls(`s.update(s.getState().selectedId,{reactive:[{source:'beat',target:'opacity',amount:1,smoothing:0,sensitivity:4,min:0,max:1}]})`);
await sleep(2500);
const gs = JSON.parse(await ls(`JSON.stringify(s.preview.stats().guard)`));
const white = await px(PREV, 0.5, 0.5, 20, 20);
chk("white composite is dimmed by the safety guard (never full brightness)", gs.gain < 1 && white[0] < 235, JSON.stringify({ gs, white }));
chk("UI shows the safety indicator limiting", /limiting/i.test(await tid("vml-guard", "e.textContent") ?? ""));
await A.shot("08-safety-guard");

// ── audience window ──
await ls(`s.newFromTemplate('neon-nightclub')`); await ls(`s.addAsset('${await idOf("logo")}','bottom-right')`);
await A.ev(`window.dbdjDesktop.audience.sim({op:'add', id:9001, label:'Simulated audience TV', x:900, y:80, width:960, height:600, scale:1})`); await sleep(1000);
await A.ev(`(()=>{const o=window.dbdj.vdjStudio.output; o.selectDisplay(9001); o.setMode('windowed'); o.setProfile('standard'); return 1})()`); await sleep(400);
await A.ev(`window.dbdj.vdjStudio.output.start()`); await sleep(9000);
const AU = await attachTarget(9581, /audience/, OUT + "/screenshots");
chk("audience window present", !!AU);
if (AU) {
  const au = (x, y) => AU.ev(`(()=>{const c=document.getElementById('comp'); if(!c||c.style.display==='none') return 'hidden'; const x=c.getContext('2d'); const d=x.getImageData(Math.floor(c.width*${x}),Math.floor(c.height*${y}),6,6).data; return [d[0],d[1],d[2]]})()`);
  const info = await AU.ev(`(()=>{const c=document.getElementById('comp'); return JSON.stringify({w:c?.width,h:c?.height,disp:c?.style.display, active: window.__comp?.active})})()`);
  const a1 = await au(0.9, 0.85);
  chk("audience receives and draws the composition (logo bottom-right)", Array.isArray(a1) && a1[0] > 120, JSON.stringify({ a1, info }));
  await AU.shot("09-audience-composition");
  await A.ev(`window.dbdj.vdjStudio.blackout()`); await sleep(1200);
  const a2 = await au(0.9, 0.85);
  chk("audience: BLACKOUT blanks the composition", a2 === "hidden" || (Array.isArray(a2) && a2.every((v) => v < 6)), JSON.stringify(a2));
  await AU.shot("10-audience-blackout");
  await A.ev(`window.dbdj.vdjStudio.restore()`); await sleep(1500);
  chk("audience renderer errors", AU.errors.length === 0, AU.errors.slice(0, 3).join(" | "));
}
// ── churn / cleanup ──
const vid = await idOf("clip");
for (let i = 0; i < 25; i++) { await ls(`s.newFromTemplate('${["birthday", "wedding", "corporate"][i % 3]}')`); if (i % 2) await ls(`s.addAsset('${vid}','full')`); await sleep(120); }
await sleep(7000);
const ms = JSON.parse(await ls(`JSON.stringify(s.preview.stats().media)`));
chk("repeated scene changes do not leak video decoders", ms.videos <= 1, JSON.stringify(ms));
// ── audio unaffected ──
const perf = JSON.parse(await A.ev(`JSON.stringify(window.dbdj.audio.getPerformance().playbackStats ?? {})`));
chk("no audio underruns recorded during the session", (perf.underrunEvents ?? 0) === 0, JSON.stringify(perf));
chk("no renderer errors", A.errors.length === 0, A.errors.slice(0, 5).join(" | "));
writeFileSync(OUT + "/vml_live.json", JSON.stringify(R, null, 1));
console.log(`\n${R.checks.filter((c) => c.ok).length}/${R.checks.length} passed`);
await A.close();
