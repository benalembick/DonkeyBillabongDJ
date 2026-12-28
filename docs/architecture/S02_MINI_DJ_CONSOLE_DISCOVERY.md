# S02 – Mini DJ Console: discovery report and architecture decision record (S02-0 / CP0)

> **Update 2026-12-28 (added after CP0; original text below is unchanged):** the CP0 decisions are in `S02_CP0_DECISIONS.md`. Two items below were later corrected: (1) the macOS installer for 0.1.79 was cancelled in attempt 1 only and **succeeded on re-run; both installers are published** (`docs/testing/s02/reports/S02_MACOS_RELEASE_INVESTIGATION.md`); (2) the baseline table's phase-3 "0 ms recorded" came from a wrong field name (event counts stand; see `S02_EXTENDED_BASELINE.md`).

Status: **proposal for review. No S02 functional code has been written.** Nothing is committed, tagged, pushed or version-bumped by this work.
Date: 2026-12-28. Baseline: v0.1.79 (6acecdb), branch `main`.

## 1. Baseline verification

| Item | Finding | Source |
|---|---|---|
| Git | `main` at 6acecdb "Release 0.1.79", tag `v0.1.79`, tracked tree clean; 1,500+ evidence files (~810 MB) untracked on purpose (`docs/testing/vdj-ui`, `docs/testing/vdj-presets`) | `git status` |
| Release workflow, `main` run | completed, success (build-only check) | GitHub API |
| Release workflow, `v0.1.79` run | **Windows installer build: success. macOS installer build: CANCELLED. `release` job: still in progress when last checked.** Not verified: why macOS was cancelled, and whether the release page will carry a macOS DMG. `gh` is not installed here and the API needs no login only for reading; re-running a job needs the owner's GitHub access. | `https://api.github.com/repos/…/actions/runs/52287109285/jobs` |
| Type check | `npx tsc --noEmit` clean | run this session |
| Production build | `npm run build` succeeded (real `dist/` rebuilt for the release at the owner's request; S02-0 builds only in an isolated copy) | run this session |
| Full test run (same tree as the release) | 240 files: 239 passed, 1 failed; 3,344 tests passed, 4 skipped, 1 failed | `vitest run` |
| The one failure | `tests/perf/stem-mix.perf.test.ts` "four decks with stems (and key lock)" | see §1.1 |

### 1.1 The four-deck stem-mixing timing failure

What the test is: a pure DSP micro-benchmark. It renders the deck worklet in a vitest worker with no UI, no Electron and no engine (`tests/helpers/workletHarness`), and asserts microseconds per 128-frame quantum (limits 800 µs for two decks, 1600 µs for four decks with key lock, 800 µs for four decks without).

Measured today, three isolated runs and one run with console output on the same machine: all pass; 2 decks + key lock **483.6 µs**, 4 decks + key lock **849.8 µs** (53 % of the 1600 µs limit), 4 decks no key lock **140.9 µs**. In the full 240-file run it failed (the owner's application, an Electron build and other tests were running at the same time). Earlier in this project the same failure recorded 1,596 µs.

Classification: **a timing-sensitive test that fails under CPU contention; not evidence of a defect in the audio code.** It cannot be affected by S02 UI code because it never loads it; S02 could only influence it by consuming CPU at the same moment. I did not change the test, its thresholds or its project. It stays recorded as technical debt (TD-029) and S02-H will re-measure it (S02 disabled / embedded / detached / preview on, isolated / under load) as the spec asks. Unresolved: whether the machine should run the serial perf group with the app closed in CI-like conditions.

### 1.2 Baseline performance (S02-0 §5.4)

Method: isolated production build, throwaway Electron with its own user-data folder, `DBDJ_AUDIENCE_SIM=1` (simulated 960×600 audience display on the one physical monitor), music playing, whole process tree sampled over 60 s per phase with Windows process counters. **CPU = all Electron processes (main, renderers, GPU) as % of ONE core, not GPU time.** The owner's own copy of the app was also running, so absolute numbers carry noise. Hardware: Intel Core Ultra 7 165U (12 cores / 14 threads), 31 GB RAM, Intel integrated graphics (driver 32.0.101.8991), Windows 11 Pro 10.0.26200.

| Phase (60 s each) | App CPU (% of one core) | Working set | Processes | Audio underrun events during phase |
|---|---|---|---|---|
| 1. DJ tab, music playing, no VDJ | 120.8 | 1,087 MB | 6 | 0 |
| 2. VDJ open, Cosmic Dust preview only | 92.6 | 1,238 MB | 6 | 0 (0 ms) |
| 3. VDJ preview + simulated audience output live | 105.7 | 1,399 MB | 7 | **25 events, 0 ms recorded** |

Reading: phase 1 is higher than phase 2 because the DJ deck draws its waveforms and the app analyses the played track, which is exactly the cost S02's compact waveforms must stay under. Phase 3 shows underrun *events* while the VDJ audience window is rendering; this matches the S01 finding (TD-026/029: dual-window rendering competes with audio; cause not attributed). That is the existing risk S02 must not make worse. Not measured in S02-0: four-deck playback with stems in the live app (only the isolated DSP benchmark above), GPU utilisation (no safe counter available), two-hour stability. These need the owner's hardware and are listed in §12.

Evidence: `docs/testing/s02/baseline/baseline.json`.

## 2. What already exists (verified in the repository)

| Area | Where it lives | Notes for S02 |
|---|---|---|
| Single DJ engine, in the **main window's renderer** | `src/core/engine/DJEngine.ts` (state + `emit("state")`), `src/audio/WebAudioEngine.ts` (Web Audio worklets), composed in `src/app/createApp.ts` | Audio can only ever be played by this renderer. A second window can never hold decks. |
| One command path | `src/core/commands.ts` `CommandBus`; action catalogue `src/core/actions.ts` (`deck{n}.*`, `mixer.*`, `browser.load.deck{n}`, `workspace.focus.deck{n}`, 4 decks max) | Hardware, keyboard, UI and remote all dispatch here with a `source` of `midi`/`keyboard`/`ui`/`system`/`remote`. |
| State subscription in React | `src/ui/context.ts` `useEngineState`, `useFrameStore`, `useTick`, `useAnimationFrame` (`src/ui/hooks.ts`) | Existing pattern for low-frequency vs per-frame values. |
| Mixer, meters, hardware takeover | `src/core/mixer/{registry,channels,meters}.ts` (`MeterBank`), `src/controllers/{ControllerManager,softTakeover,layers}.ts` | Meter readings already exist (cached, ≤1 per ms); no new audio nodes needed. |
| Auto DJ | `src/autodj/AutoDJ.ts` `AutoDJState` (status, current, upcoming, plan, `prepared`, `nextSeconds`, immutable `execution` plan with status/warning) | Everything the Auto DJ section needs is already in one state object. |
| Waveform data | `src/remote/waveform.ts` (`encodeWaveform`), per-deck analysis service, `wave.info`/`wave.chunk` ops | A compact, already-encoded overview payload exists with a revision id. |
| Library search | `src/library/query/*`, `src/remote/librarySearch.ts`, op `library.find` | No path leaves the master: tracks carry opaque ids (`src/remote/trackIds.ts`). |
| **A state + command service with capabilities, revisions and "stale"** | `src/distributed/service.ts` (`AppService`, `StateSource`, `TopicUpdate`), `src/distributed/live/{model,ops,host,rules}.ts` (topics `engine`, `clock`, `autodj`; ops `bus.send`, `deck.load`, `autodj.do`, `library.find`, `wave.*`…), `LocalAdapter` and the IPC adapters | This is the closest existing thing to what a Mini console needs. |
| Remote phone protocol | `src/remote/{protocol,snapshot,RemoteHost}.ts` | Same idea, older, 4 KiB messages, per-device permission profiles. |
| Second-window pattern | `electron/audienceOutput.ts` (S01), `electron/audiencePreload.ts`, `src/audience/main.ts`: sandboxed, dedicated preload, `MessageChannelMain` between renderers, window state, display-loss handling | Proven pattern for an additional window. Main window bounds: `electron/windowState.ts`. |
| VDJ control surface | `src/vdj/studio/VdjStudio.ts`: `selectVariation`, `selectPreset`, `setPalette`, `setParam`, `cameraNudge`/`cameraReset`, `blackout()`, `restore()`, `output` (`OutputController.getState()`) | Safety-checked: unavailable looks are refused with a reason. |
| Safety state | `src/vdj/safety/*`, `src/vdj/presets/assessmentStatus.ts` | Restricted looks (currently 8, including all five Magnetic Universe looks) are refused by `VdjStudio` regardless of caller. |
| Deck-load safeguard | `DJEngine` ~line 1983: refuses to load onto a playing deck when `lockPlayingDecks` is on (default on); `RemoteHost` and `distributed/live/host.ts` repeat the check | **Only "playing" is protected.** See gap G2. |

## 3. Gaps found (things the spec assumes that do not exist yet)

| # | Gap | Proposed handling |
|---|---|---|
| G1 | VDJ has **no bus actions and no remote/distributed ops**. VDJ lives only in the operator renderer (`createApp.vdjStudio`). | Console-only VDJ command set (see §4.3); do **not** add VDJ to the distributed registry (that would widen the network protocol, which the spec forbids without approval). |
| G2 | Deck-load protection covers only a **playing** deck. Nothing protects an on-air deck that is paused with the fader up, a deck reserved by Auto DJ (`reservations: "automation"`), a deck in an active transition, or one owned by an event execution. | Console-side guard that reuses the existing signals (`audible`, `reservations`, Auto DJ `status`/`plan`, `execution`) and asks for explicit confirmation; propose adding the same guard to the engine so every control surface shares it. Needs your decision (§11 D4). |
| G3 | "Previous look", "palette cycling", "camera cycling", "accent" are **not existing commands**. Looks, palettes and the camera mode are selectable by id/parameter; accents are slider groups ("Musical accents"), not triggers. | Compose Next/Previous look and palette/camera cycling from the existing selectors (ordered list, skipping restricted looks). Accent trigger: no existing meaning, so I propose a "Beat accent" toggle only if you tell me which parameter you intend, otherwise defer (D5). |
| G4 | The mock-up shows **"Beat sync"** and **"Auto VDJ"**. Neither is in the 13 approved requirements; Auto VDJ is roadmap S08. | Not built. The mock-up is treated as conceptual. |
| G5 | **Preview**: VDJ draws to one WebGL canvas in the operator renderer. A second window cannot see that canvas. | Options in §4.7; I will not build a second pipeline without your approval. |
| G6 | macOS installer build for 0.1.79 was cancelled (see §1). | Needs a re-run by the owner or approval for me to investigate the workflow. |
| G7 | No process-level counters for GPU in the app; browser rAF is not GPU time. | Report CPU/underruns only; say so. |

## 4. Architecture decision record

### 4.1 Component structure (decision 1)
One React component tree, `MiniConsole`, in `src/ui/minidj/`, rendering from **one serialisable view model** (`ConsoleView`) and emitting **intents** (`ConsoleIntent`). It never imports the engine, `VdjStudio` or the `App` object directly. Two hosts feed it:

- **Embedded host** (operator renderer): builds the view model from the live objects (`engine`, `autoDJ`, `meters`, `vdjStudio`) and sends intents to the same `CommandBus`/`VdjStudio` methods.
- **Detached host** (console window renderer): receives the same view model over a port and sends intents back over it.

Because the component only sees `ConsoleView`/`ConsoleIntent`, embedded and detached cannot diverge, and unit tests can drive it without Electron.

### 4.2 State ownership (decision 2)
The operator renderer's engine, `AutoDJ`, `MeterBank` and `VdjStudio` stay the only owners. The console holds a **read-only copy with a revision number** and no state of its own except UI preferences (profile, sections, window bounds).

### 4.3 Command routing (decision 3)
- **DJ / mixer / Auto DJ / library / load:** intents become the *existing* commands: `bus.send` (`deck{n}.play`, `deck{n}.cue`, `deck{n}.sync`, `mixer.crossfader`, `mixer.channel{n}.volume`…) with `source: "ui"`, `autodj.do`, `library.find`, `deck.load`. These already carry validation, capability checks and the playing-deck guard in `distributed/live/host.ts` (executor), so the detached window gets the same rules as a Desktop Remote.
- **VDJ:** a small fixed set in a new console-only command list: `vdj.look`, `vdj.lookStep(±1)`, `vdj.palette`, `vdj.paletteStep`, `vdj.cameraMode`, `vdj.blackout`, `vdj.restore`, `vdj.preview(on/off, quality)`. Each calls the existing `VdjStudio` method, so restricted looks are refused by the same code path as the main VDJ screen, hardware or anything else. They are **not** added to the distributed operation registry (G1).
- **Ordering and echo:** every intent carries `{ id, baseRev, deck? }`. The host executes it, answers `{ id, ok, reason }`, and the UI changes only when the next state revision says so (no optimistic change), so a hardware move and a console click cannot create a loop.

### 4.4 Embedded vs detached window (decision 4)
Detached window = a second `BrowserWindow` created by a new `electron/miniConsole.ts`, copying `audienceOutput.ts`: sandbox, context isolation, no Node, own in-memory session partition with all permissions denied, navigation and `window.open` denied, a **narrow preload** (`electron/miniConsolePreload.ts`) exposing only `port` delivery and `window` controls, every IPC channel checked against the sender's WebContents. Main creates a `MessageChannelMain`, gives port1 to the operator renderer and port2 to the console window, and then steps out of the way (no per-update relay through main). Default: one console window per session; it is **not** a new app instance and does not construct an engine.

### 4.5 Cross-window synchronisation (decision 5)
Initial full snapshot + incremental updates with a monotonically increasing `rev`; low-frequency data (metadata, transport, Auto DJ, VDJ status) on change, playhead and meters as a separate stamped "tick" at ≈12–30 Hz, only while a console is visible. Window renders positions locally between ticks (the distributed `clock` topic already does this). A missed rev triggers a full resync; a port that goes quiet for a timeout shows **"Disconnected – controls disabled"**; commands made while disconnected are rejected immediately and never queued or replayed (the same rule `IpcAdapter` already enforces).

### 4.6 Waveform reuse (decision 6)
Reuse `src/remote/waveform.ts` `encodeWaveform` + the per-deck analysis overview and its revision id. The console fetches a payload once per track revision, caches it, and draws a small canvas with a playhead. **No decoding, no analysis, no new generation.** If there is no overview, show "Waveform unavailable".

### 4.7 Preview rendering (decision 7) – needs approval
| Option | How | Cost / risk |
|---|---|---|
| **P1 (recommended for embedded)** | `drawImage` from the existing preview canvas into a small 2D canvas at 10–15 fps, only while visible | Same GPU context, no second simulation; no CPU readback if the browser keeps it on the GPU (to be measured, not assumed). Only works in the same window. |
| P2 (detached) | A reduced-resolution (≈320×180, 10–15 fps) consumer of the **same render states** the S01 audience window already receives, drawn with the S01 `AudienceRenderer` | Reuses audience code and the safety-checked state stream, but it **is a second GPU render of the scene** (small). Suspended when hidden. |
| P3 | Async bitmap capture of the operator canvas (`toBlob`/`createImageBitmap`) sent over the port at 5–10 fps | CPU readback and encode cost on the operator renderer, which competes with audio – least attractive. |

The spec says to stop for approval if efficient frame sharing is not feasible. P1 is feasible for the embedded console. For the detached console no option is free; I recommend **P2 with a default of off**, measured in S02-C before being offered. Decision D3.

### 4.8 Hardware synchronisation (decision 8)
No new MIDI connection or mapping. Hardware writes go through `ControllerManager → CommandBus (source "midi") → DJEngine`; the console watches the same engine state, so a fader move appears automatically. Console clicks go through `CommandBus (source "ui")` and therefore reach the existing LED feedback and soft-takeover logic. The console never writes to a controller itself.

### 4.9 Performance isolation (decision 9)
Console updates are produced on the operator renderer's main thread, never on the audio thread, only while a console is visible, with tick rates and waveform redraws capped and dropped (not queued) under load. Hidden/minimised sections and windows stop rendering. The detached window is a separate renderer process, so its drawing cannot block the operator renderer. Targets are proposed in §9.

### 4.10 Settings persistence (decision 10)
The detached window is a separate session partition and cannot read the main window's `localStorage`, so **the operator renderer owns the console preferences** (new key `dbdj.minidj.v1`, versioned, sanitising loader like `src/vdj/settings/settings.ts`; safe defaults on missing/invalid data). Window bounds are saved by main (`miniConsole-state.json` next to `window-state.json`, validated against connected displays so it never restores off-screen). No playback state and no command is ever restored.

### 4.11 Security boundaries (decision 11)
Sandboxed window, narrow preload, validated message schemas (deck 0–3, finite numbers, allow-listed command names), sender checks in main, no file paths in any payload (opaque ids as for remote), no network listener, no capability beyond the console command list. The console can never reach lighting, laser or DMX.

### 4.12 Error handling and recovery (decision 12)
Renderer crash → console window shows "reconnecting", main reopens it once (as S01) and a fresh snapshot is sent; the engine is unaffected. Closing the console, docking, undocking and crashing never touch playback because nothing in the window owns audio. Duplicate windows are prevented in main.

### 4.13 Distributed desktop roles (decision 13)
When this computer is a Desktop Remote, the existing `AppService` already abstracts local vs remote; the console's DJ half should take its view model from `AppService` topics (`engine`, `clock`, `autodj`) and use negotiated capabilities to disable controls. In that mode VDJ controls act on **this** computer's VDJ (VDJ is not part of the distributed protocol), and the source of truth for decks is the master. I propose to make this role-aware in S02-G rather than S02-A; embedded/detached on the master come first.

### 4.14 Existing safety controls (decision 14)
No threshold, assessment, flash limiter, blackout rule or interlock is edited. VDJ intents call `VdjStudio` methods that already enforce restricted looks and blackout. A safety-latched VDJ blackout is shown as such and **cannot be cleared by the console unless `VdjStudio.restore()` itself allows it**. The console shows "VDJ blackout" and never implies lighting/laser blackout.

### 4.15 Testing strategy (decision 15)
Pure view-model builder and intent validator unit tests (no Electron); fake-port synchronisation tests (hydrate, rev gap, disconnect, no replay, invalid intent rejected); component tests with a fake host; the S01 CDP recipe against an isolated build with the simulated display for window lifecycle; the existing DDJ-SB/Launchpad/remote tests re-run unchanged; new perf comparison against §1.2. Physical hardware stays on the owner's checklist.

## 5. Conceptual architecture

```
            Operator renderer (the only place audio exists)                      Mini Console window (separate renderer, no audio)
 ┌──────────────────────────────────────────────────────────────┐                 ┌──────────────────────────────┐
 │ DJEngine · WebAudioEngine · AutoDJ · MeterBank · VdjStudio   │                 │  MiniConsole (React)          │
 │        ▲ commands (CommandBus / VdjStudio methods)           │                 │   ConsoleView  ▲   intents ▼ │
 │ ConsoleHost ── builds ConsoleView (rev, ticks) ──────────────┼─ MessagePort ──▶│   (read-only copy, rev check) │
 │      ▲        ◀── validates + executes ConsoleIntent ────────┼◀────────────────┤                              │
 │ Embedded MiniConsole (same component, same view model)       │   (created once │                              │
 └──────────────────────────────────────────────────────────────┘    by main)    └──────────────────────────────┘
        ▲  DDJ-SB / Launchpad / remote phones / Auto DJ also write here via CommandBus (unchanged)
 electron/miniConsole.ts (window, bounds, always-on-top, port hand-over only; no per-update relay)
```

## 6. Source-file integration map (planned; nothing created yet)

| New / changed | Purpose |
|---|---|
| `src/ui/minidj/MiniConsole.tsx`, `sections/*.tsx`, `minidj.css` | shared component, sections, styles |
| `src/ui/minidj/viewModel.ts` | pure `ConsoleView` builder (engine/autoDJ/meters/VdjStudio → view) |
| `src/ui/minidj/intents.ts` | `ConsoleIntent` schema + validator + mapping to existing commands |
| `src/ui/minidj/host.ts` | `ConsoleHost` (operator side): subscriptions, port server, intent execution |
| `src/ui/minidj/settings.ts` | versioned preferences and the six default profiles |
| `src/minidj/main.ts`, `minidj.html` | detached window entry (like `src/audience/main.ts`) |
| `electron/miniConsole.ts`, `electron/miniConsolePreload.ts` | window manager and narrow preload |
| `electron/main.ts`, `scripts/build-electron.mjs`, `vite.config.ts` | narrow registration + extra build entry (as S01) |
| `src/ui/App.tsx`, `src/ui/vdj/VdjStudioWorkspace.tsx` | global access button, embedded dock |
| Not changed | `DJEngine`, `WebAudioEngine`, `CommandBus`, controller mappings, remote/distributed protocols, VDJ safety code |

## 7. Technical debt carried in

TD-026/027/029 (audio underruns with two rendering windows; stem-mix perf test load-sensitive), TD-028 (Magnetic Universe locked; needs a decision, not touched), G2 (deck-load protection), G6 (macOS installer).

## 8. Risks and dependencies

1. **Phase 3 baseline already shows underrun events when the audience window renders.** Adding a third rendering surface (preview) could worsen this. Mitigation: preview off by default for detached, measured before enabling.
2. Detached window = extra renderer process (~100–200 MB working set expected; to be measured).
3. Command echo/feedback between hardware, remote and console: solved by "no optimistic UI; state revisions are the source of truth".
4. Four-deck and Desktop Remote role handling multiplies the number of states to test; mitigated by one view model.
5. macOS and physical-monitor behaviour cannot be verified here.

## 9. Proposed performance acceptance thresholds (to be confirmed)

Taken from the spec and adapted to §1.2; none changes any existing test threshold.

| Metric | Proposed pass condition |
|---|---|
| Audio underrun events attributable to S02 | none beyond the same configuration without S02 over the same ≥10-minute window (baseline phase 3 = 25 events/60 s is the existing level to stay at or below) |
| Duplicate audio engines / decks | 0 (checked by code and by counting `AudioContext`s) |
| Hidden console / hidden preview | no rendering, no ticks |
| Local command → state change latency | ≤ 100 ms typically (p95 measured) |
| Waveform / playhead redraw | ≤ 30 fps; preview 10–15 fps |
| Extra app CPU with embedded console, two decks | ≤ +10 % of one core over the same phase without it (to be re-agreed after S02-A numbers) |
| Memory growth after 50 open/close and dock/undock cycles | no sustained growth |
| New safety regressions | 0 |
| Stem-mix perf test | no worse than baseline in isolation (≈850 µs, limit 1600 µs); still reported honestly if it fails under load |

## 10. Settings and persistence changes proposed

New `dbdj.minidj.v1` (operator renderer localStorage): selected profile id, user profiles (≤ 20, name ≤ 40 chars), per-profile visible sections, deck display mode, compact/standard/expanded, dock position, preview on/off + quality, detached bounds (hint only; main re-validates), always-on-top, schema version. New main-process file for detached bounds. No change to existing settings documents.

## 11. Decisions needed from you before S02-A

- **D1 State/command channel:** build the console on a narrow console-only view model + intents over a MessagePort that reuse the existing command paths (recommended, §4.1–4.3), rather than adopting the full distributed `AppService` for the local window.
- **D2 Scope vs mock-up:** confirm Beat sync and Auto VDJ in the picture are *not* part of S02 (G4).
- **D3 Preview:** approve P1 (embedded copy of the existing canvas) now and P2 (small state-driven renderer, default off) for the detached window, or restrict preview to embedded only.
- **D4 Deck-load protection:** approve a console guard for on-air / Auto-DJ-reserved / transitioning / event-owned decks, and whether the same guard should also be added to the engine so hardware and remotes share it.
- **D5 "Accent" button:** tell me which existing parameter/behaviour it should trigger, or defer it.
- **D6 macOS installer:** do you want me to investigate why the macOS job for v0.1.79 was cancelled, and is it acceptable for me to look at the workflow log (read-only)?
- **D7 Evidence folders:** keep `docs/testing/s02/` uncommitted like the VDJ evidence (recommended).

## 12. Physical validation still required (not possible here)

Real second monitor/TV/projector, mixed DPI, macOS, DDJ-SB, Launchpad MK2, remote phone, four decks with stems in the live app, and a two-hour run.
