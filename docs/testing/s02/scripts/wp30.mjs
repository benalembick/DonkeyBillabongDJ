// S02 extended baseline (BL-xx). Isolated production build of the v0.1.79 + S02-A tree with the Mini DJ Console HIDDEN (pref default).
import { writeFileSync, mkdirSync } from "node:fs";
import { launch, sleep, SP, makeMeter, loadDeck, send, startAudience } from "./s02lib.mjs";
const OUT = "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/extended-baseline"; mkdirSync(OUT, { recursive: true });
const A = await launch({ ud: `${SP}/ud_s02_bl`, port: 9491, out: OUT, env: { DBDJ_AUDIENCE_SIM: "1" } });
const M = makeMeter(A); const R = { phases: [], notRun: {} };
const P = async (id, secs, extra) => R.phases.push(await M.phase(id, secs, extra));
const S = 45;
await P("S02-BL-01 application idle (DJ tab, nothing loaded)", S);
for (let d = 0; d < 2; d++) await loadDeck(A, d, "Deck " + "AB"[d]);
await send(A, "mixer.channel1.volume", 0.5); await send(A, "mixer.channel2.volume", 0.5); await send(A, "deck1.play"); await send(A, "deck2.play"); await sleep(3000);
await P("S02-BL-02 two-deck playback", S);
await A.ev(`window.dbdj.workspace.setDeckMode(4)`); await sleep(500);
for (let d = 2; d < 4; d++) { await loadDeck(A, d, "Deck " + "ABCD"[d]); await send(A, `mixer.channel${d + 1}.volume`, 0.5); await send(A, `deck${d + 1}.play`); }
await sleep(3000);
await P("S02-BL-03 four-deck playback", S);
for (let d = 1; d <= 4; d++) await send(A, `deck${d}.keylock`);
await sleep(2000);
await P("S02-BL-05 four-deck playback with key lock", S);
for (let d = 2; d <= 4; d++) await send(A, `deck${d}.play`); // pause C/D/B: deck A keeps playing as the VDJ music source
await sleep(1500);
await A.openVdj(); await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.cosmic-drift.cosmic-dust')`); await sleep(5000);
await P("S02-BL-06 VDJ preview only (deck A playing, Cosmic Dust)", S);
await startAudience(A, "standard");
await P("S02-BL-08 VDJ preview + audience output (standard 1080p30 profile on simulated display)", S);
for (let d = 2; d <= 4; d++) await send(A, `deck${d}.play`);
await sleep(2500);
await P("S02-BL-09 four decks playing (key lock) + VDJ preview + audience output", S);
await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.liquid-light.liquid-rainbow')`); await sleep(1800);
await A.ev(`window.dbdj.vdjStudio.selectVariation('factory.particle-galaxy.spiral')`); await sleep(1800);
await P("S02-BL-12 combined: four decks + key lock + VDJ + audience + two look switches", S);
R.notRun = {
  "S02-BL-04 / S02-BL-10 (stems)": "Not run: needs separated stems for a library track; the isolated test profile has no stem cache and generating stems would use the user's tooling and take far longer than the test window. The isolated DSP benchmark (tests/perf/stem-mix.perf.test.ts) is reported separately.",
  "S02-BL-07 audience output without the operator preview": "Not available: the operator VDJ preview always renders while VDJ Studio is open; there is no existing control to disable it.",
  "S02-BL-11 Auto DJ with VDJ": "Not run: Auto DJ needs a playlist of library tracks; the isolated profile has an empty library and the user's library must not be touched.",
};
R.env = { cpu: "Intel Core Ultra 7 165U (12 cores / 14 threads)", ramGB: 31, gpu: "Intel Graphics (integrated), driver 32.0.101.8991", os: "Windows 11 Pro 10.0.26200", display: "one physical monitor + simulated 960x600 audience display (DBDJ_AUDIENCE_SIM=1); no physical second display", audio: "default output device; same 90 s 124 BPM test WAV on every deck", build: "isolated production build (iso_cv2a) of the working tree: v0.1.79 + S02-A; console hidden", notes: "CPU = whole process tree as % of one core (not GPU). GPU utilisation unavailable (no safe counter). The user's own app was running at the same time. underrun*/renderCapacity are Chromium AudioContext.playbackStats/renderCapacity; clockStalls30ms is the app's own 30 ms+ audio-clock stall detector. Original S02-0 baseline read the wrong field name for underrun duration (reported 0 ms); durations here use underrunDurationMs." };
writeFileSync(`${OUT}/extended-baseline.json`, JSON.stringify(R, null, 1)); await A.close(); process.exit(0);
