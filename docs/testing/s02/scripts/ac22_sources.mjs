// S02-B0 AC22 (simulated): commands that arrive on the shared CommandBus with each source tag (midi = what the DDJ-SB/Launchpad/generic MIDI mappings dispatch,
// remote = what RemoteHost / the distributed AppService dispatch, keyboard, ui) must be reflected by the Mini DJ Console. This is SIMULATED hardware/remote
// (bus-level); no physical DDJ-SB, Launchpad or phone was used.
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/b0/ac22"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_ac22`, port: 9601, out: OUT }); const R = { cases: [] }; const ev = (x) => A.ev(x);
const WAV = SP + "/vdj_test_124bpm.wav";
const bus = (a, v, s) => ev(`window.dbdj.bus.send(${JSON.stringify(a)}, ${v}, ${JSON.stringify(s)})`);
const card = async (d) => JSON.parse(await ev(`JSON.stringify((()=>{const e=document.querySelector('[data-testid=mdj-deck-${"ABCD"[d]}]'); return {phase:e?.dataset.phase??null, air:document.querySelector('[data-testid=mdj-air-${"ABCD"[d]}]')?.textContent??null, label:document.querySelector('[data-testid=mdj-state-${"ABCD"[d]}]')?.textContent??null}})())`));
let fails = 0; async function chk(name, d, want) { await sleep(900); const c = await card(d); const ok = Object.entries(want).every(([k, v]) => c[k] === v); if (!ok) fails++; R.cases.push({ name, want, got: c, ok }); console.log(ok ? "ok  " : "FAIL", name, JSON.stringify(c)); }
await ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500); await A.openVdj(); if (!(await ev(`!!document.querySelector('[data-testid=mdj]')`))) await ev(`document.querySelector('[data-testid=mdj-toggle]').click()`); await sleep(500); await ev(`document.querySelector('[data-testid=mdj-pair-all]')?.click()`);
for (let d = 0; d < 4; d++) { await ev(`window.dbdj.engine.loadTrack(${d}, {ref:${JSON.stringify(WAV)},title:'Src test ${"ABCD"[d]}',artist:'T',album:'',source:'local',bpm:null,key:null})`); await bus(`mixer.channel${d + 1}.volume`, 0.4, "ui"); }
await bus("mixer.master.level", 0.4, "ui"); await bus("mixer.crossfader", 0.5, "ui");
for (const [i, src] of ["midi", "remote", "keyboard", "ui"].entries()) {
  const d = i, n = d + 1;
  await bus(`deck${n}.play`, 1, src); await chk(`${src}: deck ${"ABCD"[d]} play`, d, { phase: "playing" });
  await bus(`mixer.channel${n}.volume`, 0, src); await chk(`${src}: channel ${n} fader to 0 -> not on air`, d, { phase: "playing", air: null });
  await bus(`mixer.channel${n}.volume`, 0.4, src); await chk(`${src}: channel ${n} fader back -> on air (if crossfader allows)`, d, { phase: "playing" });
  await bus(`deck${n}.play`, 1, src); await chk(`${src}: deck ${"ABCD"[d]} pause`, d, { phase: "paused" });
}
await bus("deck1.play", 1, "midi"); await bus("mixer.crossfader", 1, "midi"); await chk("midi: crossfader to B -> deck A (assigned A) leaves air", 0, { phase: "playing", air: null }); await bus("mixer.crossfader", 0.5, "remote"); await chk("remote: crossfader centre -> deck A on air", 0, { phase: "playing", air: "ON AIR" }); await bus("deck1.play", 1, "midi");
await bus("deck1.cue", 1, "midi"); await bus("deck1.cue", 0, "midi");
writeFileSync(`${OUT}/ac22.json`, JSON.stringify({ ...R, failed: fails, note: "simulated sources at the CommandBus; no physical DDJ-SB/Launchpad/phone", errors: A.errors.slice(0, 5) }, null, 1)); await A.shot("final"); await A.close(); process.exit(0);
