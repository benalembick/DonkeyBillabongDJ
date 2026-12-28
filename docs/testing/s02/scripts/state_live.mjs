// S02-B0 STATE + AC closure: drive the isolated app through the deck-state cases and capture screenshots + the console's reported phase/air.
// Isolated build + throwaway profile only. Run from the scratchpad with S02_ISO pointing at the isolated build that contains the STATE change.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, send } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/state"; mkdirSync(OUT + "/screenshots", { recursive: true });
const A = await launch({ ud: `${SP}/ud_state`, port: 9561, out: OUT + "/screenshots" });
const R = { cases: [], notes: [] };
const WAV = SP + "/vdj_test_124bpm.wav";
const click = (tid) => A.ev(`(()=>{const b=document.querySelector('[data-testid=${tid}]'); b?.click(); return !!b})()`);
const load = (d, o = {}) => A.ev(`window.dbdj.engine.loadTrack(${d}, ${JSON.stringify({ ref: WAV, title: "Test 124bpm", artist: "Test Artist", album: "", source: "local", bpm: null, key: null, ...o })}).then(()=>window.dbdj.engine.getState().decks[${d}].status)`);
const read = async (d) => JSON.parse(await A.ev(`JSON.stringify((()=>{const e=document.querySelector('[data-testid=mdj-deck-${"ABCD"[d]}]'); const s=window.dbdj.engine.getState().decks[${d}]; return {phase:e?.dataset.phase??null, label:document.querySelector('[data-testid=mdj-state-${"ABCD"[d]}]')?.textContent??null, airBadge:document.querySelector('[data-testid=mdj-air-${"ABCD"[d]}]')?.textContent??null, aria:e?.getAttribute('aria-label')??null, engine:{playing:s.playing,previewing:s.previewing,status:s.status,cue:s.cuePoint,pos:window.dbdj.engine.getPosition(${d}),dur:s.duration}}})())`));
async function cs(name, expect, d = 0, note = "") { await sleep(700); const r = await read(d); const ok = expect ? Object.entries(expect).every(([k, v]) => r[k] === v) : true; R.cases.push({ name, expect, got: r, ok, note }); console.log(ok ? "ok  " : "FAIL", name, JSON.stringify({ phase: r.phase, air: r.airBadge, pos: +r.engine.pos.toFixed(2) })); await A.shot(name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()); }
await A.ev(`window.dbdj.workspace.setDeckMode(2)`); await sleep(500);
await A.openVdj(); if (!(await A.ev(`!!document.querySelector("[data-testid=mdj]")`))) await click("mdj-toggle"); await sleep(800);
await send(A, "mixer.master.level", 0.4);
await cs("01 empty deck", { phase: "empty", label: "EMPTY" });
await load(0, { title: "", artist: "" }); await cs("02 missing title and artist (loaded, never played)", { phase: "ready" }, 0, "title/artist empty strings -> console shows Unknown/Untitled");
await load(1, { title: "Has metadata", artist: "Someone" }); await sleep(500);
await send(A, "mixer.channel1.volume", 0.4); await send(A, "mixer.channel2.volume", 0.4);
await cs("03 loaded never played", { phase: "ready", airBadge: null });
await send(A, "deck1.play"); await cs("04 playing on air", { phase: "playing", airBadge: "ON AIR" });
await send(A, "mixer.channel1.volume", 0); await cs("05 playing, channel fader closed", { phase: "playing", airBadge: null }, 0, "playing but routed away: not ON AIR");
await send(A, "mixer.channel1.volume", 0.4); await send(A, "mixer.crossfader", 1); await sleep(300); await cs("06 playing, crossfader moved away", { phase: "playing" }, 0, "air depends on crossfader assignment; recorded as observed"); await send(A, "mixer.crossfader", 0.5);
await sleep(2500); await send(A, "deck1.play"); await cs("07 paused mid-track", { phase: "paused", label: "PAUSED" });
await A.ev(`window.dbdj.engine.seekTo(0, 0.1)`); await cs("08 stopped 0.1 s from the start", { phase: "ready" }, 0, "indistinguishable from never-played: the engine has no pause flag (documented limitation)");
await A.ev(`window.dbdj.engine.seekTo(0, 30)`); await sleep(300); await cs("09 stopped away from cue (seeked)", { phase: "paused" });
await send(A, "deck1.cue", 1); await send(A, "deck1.cue", 0); await cs("10a cue pressed away from the cue point: sets the cue here, stays stopped", { phase: "ready" }, 0, "CDJ semantics: pressing CUE on a stopped deck away from its cue point sets a new cue point");
await send(A, "deck1.cue", 1); await cs("10b cue held at the cue point (previewing)", { phase: "cueing", label: "CUEING" }); await send(A, "deck1.cue", 0);
await cs("11 after cue release (returned to cue)", { phase: "ready" });
const dur = await A.ev(`window.dbdj.engine.getState().decks[0].duration`); R.notes.push("track duration " + dur);
await A.ev(`window.dbdj.engine.seekTo(0, ${dur} - 1.0)`); await sleep(200); await send(A, "deck1.play"); await sleep(1700); await cs("12 ended (played to the end)", { phase: "ended", label: "ENDED" });
await load(0, { title: "Replacement", artist: "X" }); await cs("13 reloaded after end", { phase: "ready" });
await A.ev(`window.dbdj.engine.loadTrack(2, {ref:'C:/definitely/not/here.wav',title:'Missing file',artist:'',album:'',source:'local',bpm:null,key:null}).catch(()=>0)`).catch(() => 0); await sleep(1500);
R.notes.push("seeking: the engine exposes no seeking state, so none is reported (by design)");
R.notes.push("audio tail: needs an effect tail on a stopped routed deck; covered by unit tests (consoleView/ConsoleStore) but not exercised live");
writeFileSync(`${OUT}/state_live.json`, JSON.stringify({ ...R, failed: R.cases.filter((c) => !c.ok).length, errors: A.errors.slice(0, 10) }, null, 1));
await A.close(); process.exit(0);
