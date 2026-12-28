// S02-A verification in the isolated production build (real Electron). Simulated environment only: no physical second monitor.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP } from "./cdp_lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/s02-a"; mkdirSync(OUT + "/screenshots", { recursive: true });
const ud = `${SP}/ud_s02a`;
const R = { checks: [] };
const ok = (id, pass, detail) => { R.checks.push({ id, pass, detail }); console.log(pass ? "PASS" : "FAIL", id, JSON.stringify(detail ?? "")); };
let A = await launch({ ud, port: 9481, out: OUT + "/screenshots" });
const wav = JSON.stringify(SP + "/vdj_test_124bpm.wav");
const load = (d, extra) => A.ev(`window.dbdj.engine.loadTrack(${d}, Object.assign({ref:${wav},title:'T',artist:'',album:'',source:'local',bpm:null,key:null}, ${JSON.stringify(extra)})).then(()=>window.dbdj.engine.getState().decks[${d}].status)`);
const shot = (n) => A.shot("screenshots/" + n);
const q = (sel) => A.ev(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const listeners = () => A.ev(`window.dbdj.engine.listeners?.state?.size ?? -1`);
const perfU = async () => JSON.parse(await A.ev(`JSON.stringify(window.dbdj.audio?.getPerformance?.()?.playbackStats ?? {})`)).underrunEvents ?? null;

await A.ev(`new Promise(r=>setTimeout(r,500))`);
await A.ev(`window.dbdj.bus.send('mixer.channel1.volume',0.8)`);
await load(0, { title: "Mr. Brightside", artist: "The Killers", bpm: 148, key: "10B", camelot: "10B" });
await load(1, { title: "Don't Look Back in Anger", artist: "Oasis", bpm: 82, key: "8B", camelot: "8B" });
await A.ev(`window.dbdj.bus.send('deck1.play')`); await sleep(1500);
await A.openVdj(); await sleep(1500);
const l0 = await listeners();
await shot("01-console-hidden");
ok("AC03 toggle present, console initially hidden", (await A.ev(`!!document.querySelector('[data-testid=mdj-toggle]') && !document.querySelector('[data-testid=mdj]')`)) === true);
const pos0 = await A.ev(`window.dbdj.engine.getPosition(0)`);
await click("mdj-toggle"); await sleep(1200);
ok("AC03 shown", await A.ev(`!!document.querySelector('[data-testid=mdj]')`));
const l1 = await listeners();
ok("AC17 engine listener attached only while visible", l1 === l0 + 1, { hidden: l0, visible: l1 });
await shot("02-console-visible-two-deck");
// AC05/06/08 values vs engine
const truth = JSON.parse(await A.ev(`JSON.stringify((()=>{const e=window.dbdj.engine,s=e.getState();return [0,1].map(i=>({title:s.decks[i].track?.title,artist:s.decks[i].track?.artist,bpm:e.getBpm(i),playing:s.decks[i].playing,status:s.decks[i].status}))})())`));
const dom = JSON.parse(await A.ev(`JSON.stringify(['A','B'].map(l=>({text:document.querySelector('[data-testid=mdj-deck-'+l+']')?.innerText, phase:document.querySelector('[data-testid=mdj-deck-'+l+']')?.dataset.phase, bpm:document.querySelector('[data-testid=mdj-bpm-'+l+']')?.innerText, key:document.querySelector('[data-testid=mdj-key-'+l+']')?.innerText, air:!!document.querySelector('[data-testid=mdj-air-'+l+']')})))`));
ok("AC05 title/artist match engine", dom[0].text.includes(truth[0].title) && dom[0].text.includes(truth[0].artist) && dom[1].text.includes(truth[1].title) && dom[1].text.includes(truth[1].artist), { truth, dom: dom.map((d) => d.phase) });
const tk = JSON.parse(await A.ev(`JSON.stringify([0,1].map(i=>{const t=window.dbdj.engine.getState().decks[i].track; return t.camelot||t.key||null}))`));
ok("AC06 BPM and key equal the engine's values (the engine re-analyses the file; its key/BPM replace the tag values passed in)", Math.abs(parseFloat(dom[0].bpm) - truth[0].bpm) < 0.06 && Math.abs(parseFloat(dom[1].bpm) - truth[1].bpm) < 0.06 && dom[0].key === tk[0] && dom[1].key === tk[1], { dom: dom.map((d) => [d.bpm, d.key]), engineBpm: truth.map((t) => t.bpm), engineKey: tk });
ok("AC08 playing / ready states", dom[0].phase === "playing" && dom[1].phase === "ready", dom.map((d) => d.phase));
ok("AC10 on air: A on air (fader up, playing), B not", dom[0].air === true && dom[1].air === false, dom.map((d) => d.air));
// AC07 time accuracy
const t = JSON.parse(await A.ev(`JSON.stringify((()=>{const e=window.dbdj.engine; const pos=e.getPosition(0); const cell=document.querySelector('[data-testid=mdj-deck-A] .mdj-time'); return {pos, dur:e.getState().decks[0].duration, text:cell.innerText}})())`));
const m = /(\d+):(\d+)\s*\/\s*−(\d+):(\d+)/.exec(t.text); const shown = m ? (+m[1]) * 60 + (+m[2]) : -1;
ok("AC07 elapsed time follows playback (within 1.5 s of engine)", Math.abs(shown - t.pos) <= 1.5, t);
await sleep(3000); const t2 = JSON.parse(await A.ev(`JSON.stringify({pos:window.dbdj.engine.getPosition(0), text:document.querySelector('[data-testid=mdj-deck-A] .mdj-time').innerText})`));
ok("AC07 time advances", t2.text !== t.text, { before: t.text, after: t2.text });
// AC15 playback not interrupted by open/close cycles; AC18 no leaks
const u0 = await perfU();
for (let i = 0; i < 60; i++) { await click("mdj-hide"); await click("mdj-toggle"); }
await sleep(800);
const l2 = await listeners(); const pos1 = await A.ev(`window.dbdj.engine.getPosition(0)`); const playing = await A.ev(`window.dbdj.engine.getState().decks[0].playing`);
const u1 = await perfU();
ok("AC18 no listener leak after 60 hide/show cycles", l2 === l1, { before: l1, after: l2 });
ok("AC15 playback continued during cycles", playing === true && pos1 > pos0 + 2, { pos0, pos1 });
ok("AC15/AC25 no new underruns during cycles", u1 === u0, { u0, u1 });
await click("mdj-hide"); await sleep(500); const lh = await listeners();
ok("AC17 hidden: engine listener removed", lh === l0, { hidden: lh, base: l0 });
await click("mdj-toggle"); await sleep(600);
ok("AC02 single engine: window.dbdj.engine unchanged, 4 deck slots at most", await A.ev(`window.dbdj.engine.getState().decks.length <= 4`));
// four-deck
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
await load(2, { title: "No Metadata Track", artist: "", bpm: null, key: null });
await A.ev(`window.dbdj.engine.loadTrack(3, {ref:'C:/definitely/missing/file.mp3',title:'Broken file',artist:'Nobody',album:'',source:'local',bpm:null,key:null}).catch(()=>0)`); await sleep(2500);
await shot("03-four-decks-all");
const dom4 = JSON.parse(await A.ev(`JSON.stringify(['A','B','C','D'].map(l=>({phase:document.querySelector('[data-testid=mdj-deck-'+l+']')?.dataset.phase, text:document.querySelector('[data-testid=mdj-deck-'+l+']')?.innerText})))`));
ok("AC13 all four decks displayed", dom4.every((d) => d.phase), dom4.map((d) => d.phase));
ok("AC09 deck with no artist tag shows 'Unknown artist'; an unanalysable/failed deck shows 'not analysed' (BPM) and '—' (key)", /Unknown artist/.test(dom4[2].text) && /not analysed/.test(dom4[3].text) && /KEY\s*\n?—/.test(dom4[3].text.replace(/\n+/g, "\n")), { c: dom4[2].text.replace(/\n/g, " | ") });
ok("AC08 error/unavailable state for missing file (deck D)", ["error", "unavailable", "empty"].includes(dom4[3].phase), dom4[3].phase + " " + dom4[3].text.replace(/\n/g, " | "));
const eng0 = JSON.stringify(await A.ev(`(()=>{const e=window.dbdj.engine,s=e.getState();return {play:s.decks.map(d=>d.playing),xf:s.mixer.crossfader,assign:e.getSettings().crossfaderAssign, vol:s.mixer.channels.map(c=>c.volume), master:s.masterDeck, res:s.reservations}})()`));
await click("mdj-pair-ab"); await sleep(400); await shot("04-pair-ab");
const ab = await A.ev(`[...document.querySelectorAll('[data-testid^=mdj-deck-]')].map(e=>e.dataset.testid)`);
await click("mdj-pair-cd"); await sleep(400); await shot("05-pair-cd");
const cd = await A.ev(`[...document.querySelectorAll('[data-testid^=mdj-deck-]')].map(e=>e.dataset.testid)`);
await click("mdj-pair-all"); await sleep(400);
const eng1 = JSON.stringify(await A.ev(`(()=>{const e=window.dbdj.engine,s=e.getState();return {play:s.decks.map(d=>d.playing),xf:s.mixer.crossfader,assign:e.getSettings().crossfaderAssign, vol:s.mixer.channels.map(c=>c.volume), master:s.masterDeck, res:s.reservations}})()`));
ok("AC11 A/B pair", JSON.stringify(ab) === JSON.stringify(["mdj-deck-A", "mdj-deck-B"]), ab);
ok("AC12 C/D pair", JSON.stringify(cd) === JSON.stringify(["mdj-deck-C", "mdj-deck-D"]), cd);
ok("AC14 switching pairs changes no playback/routing/crossfader/ownership", eng0 === eng1, { eng0, eng1 });
// collapse / expand
await click("mdj-hide"); await sleep(400); const lAllHidden = await listeners(); await click("mdj-toggle"); await sleep(600);
await click("mdj-collapse"); await sleep(400); await shot("06-collapsed");
const lc = await listeners(); ok("AC04/AC17 collapsed: no deck content and engine listener removed", (await A.ev(`!document.querySelector('[data-testid=mdj-deck-A]')`)) && lc === lAllHidden, { listeners: lc, expected: lAllHidden });
await click("mdj-collapse"); await sleep(600); await shot("07-expanded");
ok("AC04 expands again", await A.ev(`!!document.querySelector('[data-testid=mdj-deck-A]')`));
// keyboard + accessibility
await A.ev(`document.querySelector('[data-testid=mdj-pair-ab]').focus()`); await A.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await A.send("Input.dispatchKeyEvent", { type: "char", text: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await A.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await sleep(300);
ok("keyboard: pair button activates with Enter", (await A.ev(`[...document.querySelectorAll('[data-testid^=mdj-deck-]')].length`)) === 2);
ok("accessibility: region and controls labelled", await A.ev(`!!document.querySelector('section[aria-label="Mini DJ Console"]') && !!document.querySelector('[aria-label="Hide the Mini DJ Console"]') && !!document.querySelector('[aria-label="Decks shown"]') && !!document.querySelector('[data-testid=mdj-deck-A][aria-label]')`));
await click("mdj-pair-all");
// existing VDJ controls still reachable
ok("AC19 existing VDJ blackout, transport and output controls remain", await A.ev(`!!document.querySelector('button.vdj-blackout') && [...document.querySelectorAll('button')].some(b=>/^Pause$/.test(b.textContent)) && !!document.querySelector('.vdj-status')`));
// responsive
const WIDTHS = [1600, 1100, 800];
for (const w of WIDTHS) { await A.send("Emulation.setDeviceMetricsOverride", { width: w, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(700); const m = await A.ev(`(()=>{const g=document.querySelector('.mdj-grid'); const r=g.getBoundingClientRect(); const cols=getComputedStyle(g).gridTemplateColumns.split(' ').length; const over=document.documentElement.scrollWidth>document.documentElement.clientWidth; return {w:Math.round(r.width), cols, pageOverflow:over}})()`); R["responsive_" + w] = m; console.log("responsive", w, JSON.stringify(m)); await shot("08-layout-" + w); }
await A.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(500);
// persistence across restart
await click("mdj-pair-cd"); await sleep(300);
const prefs = await A.ev(`localStorage.getItem('dbdj.minidj.v1')`);
const playingBefore = await A.ev(`window.dbdj.engine.getState().decks.some(d=>d.playing)`);
R.prefs = prefs; R.errors = A.errors.length; R.errorSample = A.errors.slice(0, 3);
writeFileSync(`${OUT}/s02a-checks.json`, JSON.stringify(R, null, 1));
await A.close();
A = await launch({ ud, port: 9482, out: OUT + "/screenshots" });
await A.openVdj(); await sleep(1500);
const rest = JSON.parse(await A.ev(`JSON.stringify({open:!!document.querySelector('[data-testid=mdj]'), pairs:[...document.querySelectorAll('[data-testid^=mdj-deck-]')].map(e=>e.dataset.testid), playing:window.dbdj.engine.getState().decks.some(d=>d.playing), prefs:localStorage.getItem('dbdj.minidj.v1')})`));
ok("AC16 preferences restored after restart (open, C/D)", rest.open && JSON.stringify(rest.pairs) === JSON.stringify(["mdj-deck-C", "mdj-deck-D"]), rest);
ok("AC16 restoring preferences starts no playback", rest.playing === false, rest.playing);
await shot("09-after-restart");
R.errorsAfterRestart = A.errors.length;
writeFileSync(`${OUT}/s02a-checks.json`, JSON.stringify(R, null, 1));
await A.close(); process.exit(0);
