# S02-CP1 – S02-A acceptance report

Date: 2026-12-28. Tree: v0.1.79 (6acecdb) + uncommitted S02-A. Version unchanged, nothing committed/tagged/pushed.
Legend: **Passed** · **Partial** (verified in part, reason given) · **Not tested** · **N/A**.
Environment limits that apply to every row: isolated production build, **simulated** audience display on one physical monitor, no physical second display/TV/projector, no DDJ-SB/Launchpad/phone, Windows only (no macOS).

| ID | Criterion | Status | Evidence |
|---|---|---|---|
| AC01 | Shared state contract uses the authoritative engine | **Passed** | `ConsoleStore` reads `DJEngine` (`getState`, `getBpm`, `getPosition`, `channelRouting`); `tests/minidj-console.test.ts` (contract + adapter); live DOM = engine values (wp28 AC05/06) |
| AC02 | No additional engine / deck instance | **Passed** | static test forbids `new DJEngine/WebAudioEngine/AudioContext/Worker/AnalysisService`, `bus.*`, `loadTrack`, `requestMIDIAccess`; code imports only types and pure helpers; live: single `window.dbdj.engine`, ≤ 4 decks |
| AC03 | Embedded console accessible from VDJ Studio | **Passed** | "Mini DJ" button; `s02-a/screenshots/01…02` |
| AC04 | Show / hide / collapse / expand | **Passed** | wp28; screenshots 06 (collapsed), 07 (expanded) |
| AC05 | Title and artist match authoritative state | **Passed** | wp28 AC05 (DOM vs engine) |
| AC06 | BPM and key match available metadata | **Passed** | wp28 AC06: equals `engine.getBpm()` and the track's Camelot key (the engine re-analyses a file; its values replace tag values) |
| AC07 | Elapsed / remaining follow playback | **Passed** | within 1.5 s of `engine.getPosition()`; advances 3 s in 3 s (00:13→00:16). 250 ms tick, second resolution |
| AC08 | Playback, loading, error states | **Partial** | playing/ready/error verified live (missing file → ERROR with scrubbed text); loading/paused/unavailable verified by unit/SSR tests only (no live screenshot of PAUSED or LOADING) |
| AC09 | Unknown/unavailable metadata honest | **Partial** | unit tests: missing BPM/key, unknown on-air, empty deck; live: failed deck shows "not analysed"/"—", no-artist shows "Unknown artist". The live engine always analyses real files, so a "loaded but no BPM" live screenshot was not producible |
| AC10 | On-air accurate where supported | **Partial** | live: A (fader up, playing) ON AIR, B not; unit: faded-out → no, unreadable routing → unknown. **Limitation:** an effect tail on a *stopped* deck is not reported on air (needs meters); crossfader/master cases covered by `audibility()` unit tests elsewhere, not re-driven live |
| AC11 | A/B monitored | **Passed** | wp28 (pair A/B), screenshot 04 |
| AC12 | C/D monitored | **Passed** | wp28, screenshot 05 |
| AC13 | All four decks | **Passed** | wp28, screenshot 03 |
| AC14 | Pair switching changes nothing | **Passed** | engine snapshot (playing, crossfader, assignment, channel volumes, master deck, reservations) identical before/after |
| AC15 | Open/close does not interrupt playback | **Passed** | 60 hide/show cycles: deck kept playing, position advanced 12.3→18.1 s, 0 new underruns in that window |
| AC16 | Preferences persist | **Passed** | restart of the isolated app: console open, pair C/D restored, **no playback started** |
| AC17 | Hidden console does no rendering | **Passed** | engine listener count 34 hidden / 35 visible / 34 hidden / 34 collapsed (live); unit: hidden engine events cause 0 builds; collapsed renders no deck DOM |
| AC18 | No subscription leaks | **Passed** | 200 show/hide cycles unit, 60 live: listener count unchanged |
| AC19 | Existing VDJ controls accessible | **Passed** | blackout, transport, output strip and preview present in screenshots; layouts 1600/1100/800 px have no page overflow |
| AC20 | Safety restrictions unchanged | **Passed** (by non-modification) | no safety, assessment, output or blackout file touched (`git status`: only `VdjStudioWorkspace.tsx` modified + new `minidj` files); 428 VDJ tests pass; Magnetic Universe etc. still locked (assessment table untouched) |
| AC21 | No duplicate MIDI / audio paths | **Passed** | static test + code review |
| AC22 | Hardware and remote mechanisms functional | **Partial** | existing launchpad/controller/remote/distributed test files pass in the full run (241/241); **no physical hardware or phone exercised** |
| AC23 | Automated tests pass or failures documented | **Passed (with note)** | run 1: 3,370 passed / 1 failed (`tests/perf/events.perf.test.ts`, 100,000-track timing, 18 s under load); run 2 (same tree): **241 files, 3,371 passed, 4 skipped, 0 failed**; the failing file passes alone twice. The stem-mix benchmark passed in both runs this session (484/850/141 µs). Both are timing tests that depend on machine load |
| AC24 | Isolated production build succeeds | **Passed** | `iso_cv2a` `npm run build` OK (3 times); real `dist/` not touched in S02 work |
| AC25 | No measurable audio regression attributable to S02-A | **Partial** | clean comparison (`console-impact-comparison.json`, four key-locked decks + VDJ + live audience, 55 s each): console closed 23 / 1 / 58 events (CPU 115 / 107 / 115 %); open (4 decks) 1 / 7 (107 / 115 %); collapsed 10 (104 %); open A/B 1 (106 %). Console-open results fall **inside the closed-console spread**, so no regression is measurable; run-to-run noise (0–87 events/min, see TD-030) is larger than any effect S02-A could show here. Small effects cannot be excluded |
| AC26 | Decisions documented | **Passed** | `S02_CP0_DECISIONS.md` |
| AC27 | macOS investigation | **Passed (with limitation)** | `S02_MACOS_RELEASE_INVESTIGATION.md`; job logs returned 403, cause of the cancellation inferred, not proven |
| AC28 | Extended baseline | **Partial** | 8 of 12 scenarios run; BL-04/07/10/11 not runnable (reasons recorded); GPU, per-process, main-thread, IPC metrics unavailable |
| AC29 | Underrun investigation | **Passed** | `S02_AUDIO_UNDERRUN_INVESTIGATION.md` (audibility and root cause remain unconfirmed) |
| AC30 | Adaptive performance investigation | **Passed** | `S02_ADAPTIVE_VISUAL_PERFORMANCE.md` |
| AC31 | Deck-load guard architecture | **Passed** | `S02_CP0_DECISIONS.md` §2 |
| AC32 | No unauthorised future-phase functionality | **Passed** | no transport/mixer/waveform/meter/VDJ-control/preview/detached/library/guard/profile/adaptive code; static test enforces "no buttons except presentation ones, no canvas, no inputs" |

## Tests
* New: `tests/minidj-console.test.ts` – 27 tests (contract, builder, adapter lifecycle, preferences, SSR rendering, path scrubbing, static monitor-only guard). Passing.
* Regression: `tsc --noEmit` clean; `tests/vdj` 428/428; full suite as in AC23. One earlier mixed run (before the rerun) had 4 VDJ tests time out at 15 s while many files ran in parallel with an Electron build; all passed when run alone (428/428).
* Live checks (real Electron, isolated build): 27 assertions in `s02-a/s02a-checks.json` (script `docs/testing/s02/scripts/wp28.mjs`); 0 failed in the final run; the 1 renderer console error recorded is the deliberate missing-file load on deck D.
* Not executed: macOS, physical hardware, remote phone, two-hour stability, extended soak, stems.

## Screenshots (local, `docs/testing/s02/s02-a/screenshots/`)
01 hidden · 02 visible two-deck · 03 four decks · 04 A/B · 05 C/D · 06 collapsed · 07 expanded · 08 layouts at 1600/1100/800 px · 09 after restart · 10 final comparison run. **Not captured:** a PAUSED card, an EMPTY card on its own, and a "missing metadata" card (covered by SSR tests/DOM assertions instead). Simulated display only.

## Issues found during S02-A
1. Engine error text included the full file path (e.g. `…open 'C:\definitely\missing\file.mp3'`) – fixed in the console with `scrubPaths` (the same text still appears in the app's existing load-failure toast, which was not changed).
2. My own first live script had wrong expectations (engine re-analysis, play toggle); corrected, not a product defect.
3. Baseline script read the wrong field for underrun duration (documented).
