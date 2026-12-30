// WP1 live validation of the interactive Mini DJ Console (isolated build, throwaway profile). Simulated hardware/remote = command-bus sources.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, send } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/wp1"; mkdirSync(OUT + "/screenshots", { recursive: true });
const A = await launch({ ud: `${SP}/ud_wp1`, port: 9571, out: OUT + "/screenshots" });
const R = { checks: [], notes: [] }; const WAV = SP + "/vdj_test_124bpm.wav";
const chk = (name, ok, detail = "") => { R.checks.push({ name, ok: !!ok, detail }); console.log(ok ? "PASS" : "FAIL", name, detail); };
const q = async (tid, expr) => (await A.ev(`(()=>{const e=document.querySelector('[data-testid=${tid}]'); return e ? (${expr}) : null})()`)) ?? null;
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const setRange = (tid, v) => A.ev(`(()=>{const e=document.querySelector('[data-testid=${tid}]'); if(!e) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'${v}'); e.dispatchEvent(new Event('input',{bubbles:true})); return true})()`);
const st = (expr) => A.ev(`(()=>{const s=window.dbdj.engine.getState(); return ${expr}})()`);
const load = (d, title) => A.ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(WAV)},title:${JSON.stringify(title)},artist:'Test Artist',album:'',source:'local',bpm:null,key:null}).then(()=>1)`);
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(600);
await send(A, "mixer.master.level", 0.4);
chk("console hidden by default", (await q("mdj-float", "1")) === null);
await click("mdj-toggle"); await sleep(800);
chk("floating console opens from the top bar (app-wide)", (await q("mdj-float", "1")) === 1);
chk("no monitor-only label", !(await A.ev(`document.body.innerText.includes('monitor only')`)));
await load(0, "Deck A track"); await load(1, "Deck B track"); await sleep(1500);
for (const d of [0, 1]) await send(A, `mixer.channel${d + 1}.volume`, 0.4);
await sleep(600);
chk("A: Play button enabled once loaded", (await q("mdj-play-A", "!e.disabled")) === true);
await click("mdj-play-A"); await sleep(600);
chk("A play via console -> engine.playing", (await st("s.decks[0].playing")) === true);
chk("A button shows Pause (authoritative playing)", (await q("mdj-play-A", "e.getAttribute('aria-pressed')")) === "true" && /Pause/.test(await q("mdj-play-A", "e.textContent")));
await sleep(2000); const p1 = await A.ev(`window.dbdj.engine.getPosition(0)`);
await click("mdj-play-A"); await sleep(500);
chk("A pause via console keeps position", (await st("s.decks[0].playing")) === false && (await A.ev(`window.dbdj.engine.getPosition(0)`)) > 1.5, `pos=${p1}`);
chk("A shows PAUSED", (await q("mdj-state-A", "e.textContent")) === "PAUSED");
// hardware / remote simulated via the command bus (source midi / remote)
await A.ev(`window.dbdj.bus.send('deck2.play',1,'midi')`); await sleep(600);
chk("B started from 'midi' source: console button follows", (await q("mdj-play-B", "e.getAttribute('aria-pressed')")) === "true");
await A.ev(`window.dbdj.bus.send('deck2.play',1,'remote')`); await sleep(600);
chk("B paused from 'remote' source: console button follows", (await q("mdj-play-B", "e.getAttribute('aria-pressed')")) === "false");
// mixer
await setRange("mdj-xfader", 0.8); await sleep(500);
chk("crossfader slider -> engine", Math.abs((await st("s.mixer.crossfader")) - 0.8) < 0.011);
await A.ev(`window.dbdj.bus.send('mixer.crossfader',0.2,'midi')`); await sleep(500);
chk("crossfader moved by hardware -> slider follows", Math.abs(Number(await q("mdj-xfader", "e.value")) - 0.2) < 0.011);
await setRange("mdj-vol-A", 0.65); await sleep(400);
chk("deck A volume slider -> engine", Math.abs((await st("s.mixer.channels[0].volume")) - 0.65) < 0.011);
await A.ev(`window.dbdj.bus.send('mixer.channel1.volume',0.3,'remote')`); await sleep(500);
chk("deck A volume moved by remote -> slider follows", Math.abs(Number(await q("mdj-vol-A", "e.value")) - 0.3) < 0.011);
// cue (hold semantics) and sync
await A.ev(`window.dbdj.engine.seekTo(0, 0)`); await sleep(300);
await A.ev(`(()=>{const b=document.querySelector('[data-testid=mdj-cue-A]'); b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1})); return 1})()`); await sleep(700);
chk("CUE held -> deck previewing", (await st("s.decks[0].previewing && s.decks[0].playing")) === true);
chk("console shows CUEING", (await q("mdj-state-A", "e.textContent")) === "CUEING");
await A.ev(`(()=>{const b=document.querySelector('[data-testid=mdj-cue-A]'); b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1})); return 1})()`); await sleep(600);
chk("CUE released -> stopped at cue", (await st("!s.decks[0].playing")) === true);
await click("mdj-sync-B"); await sleep(500);
chk("SYNC B via console toggles engine sync", (await st("s.decks[1].sync")) === true && (await q("mdj-sync-B", "e.getAttribute('aria-pressed')")) === "true");
await click("mdj-sync-B");
// meters + waveforms
await send(A, "deck1.play"); await send(A, "deck2.play"); await send(A, "mixer.channel1.volume", 0.7); await send(A, "mixer.channel2.volume", 0.7); await send(A, "mixer.crossfader", 0.5); await sleep(1500);
const lv = JSON.parse(await A.ev(`JSON.stringify(['A','B','master'].map(k=>Number(document.querySelector('[data-testid=mdj-meter-'+(k==='master'?'master':k)+']')?.style.getPropertyValue('--lv')||-1)))`));
chk("meters show signal while playing", lv[0] > 0 && lv[2] > 0, JSON.stringify(lv));
const px = await A.ev(`(()=>{const c=document.querySelector('[data-testid=mdj-wave-A]'); if(!c) return -1; const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>0) n++; return n})()`);
chk("waveform A has drawn pixels (peaks, playhead)", px > 50, "px=" + px);
await A.shot("01-console-4decks-playing");
await A.ev(`window.dbdj.workspace.setDeckMode(2)`); await sleep(700); await A.shot("02-console-2decks");
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(700);
// pair selection
await click("mdj-pair-cd"); await sleep(400);
chk("pair C/D shows decks C and D only", (await q("mdj-deck-C", "1")) === 1 && (await q("mdj-deck-A", "1")) === null);
await click("mdj-pair-all"); await sleep(300);
chk("all decks shown", (await q("mdj-deck-A", "1")) === 1 && (await q("mdj-deck-D", "1")) === 1);
// waveform cadence off, meters off, collapse
await A.ev(`(()=>{const s=document.querySelector('[data-testid=mdj-wavefps]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'0'); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`); await sleep(500);
chk("waveforms Off removes the canvases (no drawing)", (await q("mdj-wave-A", "1")) === null);
await click("mdj-meters-toggle"); await sleep(300);
chk("meters Off removes the meters", (await q("mdj-meter-master", "1")) === null);
await click("mdj-collapse"); await sleep(400);
chk("collapsed console renders no deck controls", (await q("mdj-play-A", "1")) === null);
await click("mdj-collapse"); await sleep(400);
// extras
chk("Auto DJ strip present (status OFF)", /OFF/.test((await q("mdj-autodj-status", "e.textContent")) ?? ""));
await click("mdj-blackout"); await sleep(500);
chk("blackout button toggles VDJ blackout state", (await A.ev(`window.dbdj.vdjStudio.getState().blackout`)) === true);
// guard + quick load
await A.ev(`window.dbdj.library.addFiles([{ref:${JSON.stringify(WAV)},name:'vdj_test_124bpm.wav'}])`);
await A.ev(`(()=>{const e=document.querySelector('[data-testid=mdj-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'vdj'); e.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`); await sleep(700);
chk("quick search lists the library track", (await q("mdj-results", "e.querySelectorAll('li').length")) >= 1);
await click("mdj-load-A"); await sleep(600);
chk("quick load refuses a playing deck with a reason", /playing/i.test((await q("mdj-load-note", "e.textContent")) ?? ""), await q("mdj-load-note", "e.textContent"));
await send(A, "deck3.play"); // C empty: nothing
await A.shot("03-console-extras-and-guard");
await click("mdj-load-C"); await sleep(3000);
chk("quick load onto an idle deck C works", (await st("s.decks[2].status")) === "ready");
R.errors = A.errors.slice(0, 10); writeFileSync(`${OUT}/wp1_live.json`, JSON.stringify(R, null, 1));
console.log("FAILED:", R.checks.filter((c) => !c.ok).length, "of", R.checks.length, "errors:", A.errors.length);
await A.close(); process.exit(0);

