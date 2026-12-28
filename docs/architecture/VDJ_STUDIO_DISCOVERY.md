# VDJ Studio — Phase V0 Architecture Discovery

> **Erratum (added during V1.1, 2026-12-26):** §2.4 and risk R7 state that no audio-underrun metric exists. That is **incorrect**. `WebAudioEngine.getPerformance()` already exposes `AudioContext.playbackStats` (direct underrun counters), `renderCapacity` (where the runtime has it) and a clock-stall proxy, and Settings already displays them. Electron 44 on the test machine exposes `playbackStats` but not `renderCapacity`. See [VDJ_AUDIO_HEALTH_DESIGN.md](VDJ_AUDIO_HEALTH_DESIGN.md). Decision 5 in §16 is superseded: no audio-engine work is needed.

Status: **Checkpoint VD0 — discovery only. No production code, dependency, navigation, protocol or version change was made.**
Date: 2026-12-26 · Application: 0.1.78 · Branch `main`, working tree clean at start (HEAD `0639b9f`, "Release 0.1.78").

Everything below was verified against the repository on that date. Items I could not verify are marked **[unverified]**.

---

## 1. Executive summary

VDJ Studio is feasible without a new graphics framework and without a second beat clock, MIDI manager or library. The repository already has most of the hard parts:

- an **audio analysis tap** (`WebAudioEngine.getAnalysisTap`) and a **music analysis pipeline** (`MusicAnalysis`) that already produce bass/mid/high, level, onsets, energy, structure and a beat frame;
- the **authoritative master beat clock** (`PerformanceClock` + `ActionScheduler` with quantisation);
- a **registry-driven Launchpad performance layer** where a new studio contributes actions and profiles without touching the MIDI driver;
- an **output-side flash limiter** (`flashGuard.ts`) and a blackout-first ownership model for lighting that VDJ can mirror (but must not share);
- Three.js 0.187 already in use for the Virtual Stage, and a desktop-bridge pattern for main-process work.

Recommended architecture (detail in §6): **the engine state and all control stay in the main application renderer; the audience output is a dedicated, sandboxed, frameless Electron window that runs its own instance of the same renderer code, fed by a small versioned feature frame over a `MessagePort`**. The operator preview is a second, low-resolution instance inside the main renderer. No GPU texture sharing is assumed.

Main risks: (1) the main renderer already hosts the audio engine, Web MIDI and the UI, so any VDJ rendering there competes for the same main thread — preview must be low-cost and suspendable; (2) the existing app has **no GPU context-loss handling and no display-hot-plug handling** to reuse; (3) video/MOV codec support in Electron's Chromium is limited; (4) `setWindowOpenHandler` currently denies all windows and the production CSP blocks some media sources, so both need deliberate, narrow changes in V1/V2/V6; (5) no macOS or external-display hardware was available.

I recommend approving the decisions in §14 and then proceeding to **V1**.

---

## 2. Baseline (V0.6)

### 2.1 Test machine

Windows 11 Pro 10.0.26200 · Intel Core Ultra 7 165U (12 cores / 14 threads) · 31 GB RAM · integrated Intel graphics (driver 32.0.101.8991) · one internal 1920×1200 display at 100% scale. **No external display, no macOS machine, no Launchpad or DDJ-SB was exercised in this phase.** The user's own app instance was probably running (several `electron` processes were present), so numbers are not from a quiet machine.

### 2.2 Static and regression baseline

| Check | Result |
|---|---|
| `npm run typecheck` | Pass, clean, ≈5 s |
| Full `npx vitest run` (unit + serial projects) | **2915 passed, 2 failed, 4 skipped** (213 files, 160 s) |
| Failure 1: `tests/remote-library.test.ts` "handles 100,000 tracks" (379 ms vs 250 ms budget) | **Timing flake under full-suite parallel load.** Passes alone (6/6). |
| Failure 2: `tests/perf/stem-mix.perf.test.ts` line 60 (`us < 800`) | **Timing flake.** Passes alone in the serial project (3/3). |
| Production build / `npm run smoke` | **Not run** (would write `dist/` and `dist-electron/`; deferred so the user's built app is not disturbed). Gap. |

Both failures pre-exist VDJ (no VDJ code exists) and are wall-clock budgets, consistent with the memory note that a running app causes unrelated timeouts. I did not loosen any threshold.

### 2.3 Disposable GPU feasibility prototype

Throw-away Electron script in the session scratchpad (`…\scratchpad\vdjproto\`), **not in the repository**. It renders an original heavy fragment shader (6-octave fbm + polar warp, a deliberately high-cost "preset") with raw WebGL2, no vsync override.

| Scenario | Result |
|---|---|
| WebGL2 renderer | ANGLE / Direct3D11 on Intel integrated graphics (hardware, not SwiftShader) |
| 1920×1080 + 854×480 windows rendering simultaneously | Both held **60 fps**; p50 16.7 ms, p95 17.3 ms, p99 17.7 ms, max 18.1 ms |
| Two 1920×1080 windows simultaneously | Both held **60 fps**; p95 ≤ 17.1 ms, max 17.6 ms |
| Process memory, two 1080p windows | Browser ≈157 MB, GPU ≈287 MB, each renderer ≈125 MB working set |
| Single 1080p window | Window ran, but its result was lost in the prototype's reporting (first-window race). Process metrics only. |

**What this does and does not show.** It shows a heavy single-pass shader at 1080p, twice, holds a 60 Hz vsync-capped cadence on an integrated GPU, and that two independent WebGL contexts in two windows are practical. Because frames are vsync-capped, it shows *headroom to 60*, not the *maximum* rate. It does **not** measure GPU utilisation, GPU memory, 4K, multi-layer compositing, video textures, audio underruns, controller latency, or anything on macOS. CPU percentages read ≈1% but are sampled once and are not reliable.

### 2.4 Existing perf infrastructure

`tests/perf/` (16 files, run by `npm run test:perf`) already covers mixer, stem mix, lighting and others, and `src/lighting/timing/TimingDiagnostics.ts` has the bounded-ring percentile pattern (p95/max) that V8 should reuse for visual latency. **There is no existing audio-underrun counter I could find** — V8's "zero new underruns" criterion needs one built (see risk R7).

---

## 3. Repository assessment (V0.1)

| Area | Where | Notes |
|---|---|---|
| Stack | `package.json` | Electron 44.4.5, React 19, Vite 8, TS 7, Vitest 5, `three` 0.187 (MIT). No VDJ/visual dependency. |
| Entry points | `electron/main.ts` (986 lines), `electron/preload.ts`, `src/main.tsx`, `src/ui/App.tsx` | Single main window, `contextIsolation`, `sandbox: true`, `backgroundThrottling: false`. |
| App wiring | `src/app/createApp.ts` | Constructs services; `useApp()` in `src/ui/context.ts`. |
| Engine | `src/core/engine/DJEngine.ts`, `scheduler.ts`, `timing.ts` | Deck state, `ActionScheduler`, `PerformanceClock`. |
| Audio | `src/audio/WebAudioEngine.ts` (1078), `deck-processor.ts`, `tune-processor.ts`, `capture-processor.ts` | Web Audio in the main renderer; AudioWorklets for deck/key-lock. |
| Library / intelligence | `electron/library/db.ts`, `src/library/*`, `ResolvedTrackIntelligence.ts` | SQLite via `node:sqlite` `DatabaseSync` in main; additive migrations in `migrate()`. |
| Events | `src/library/events/*` (Event Sets, immutable execution plans) | Documents stored in `setstudio_docs` (kind `event`). |
| Auto DJ | `src/autodj/AutoDJ.ts` | `AutoDJState` emits `change`; carries immutable `execution` context. |
| Lighting / Laser | `src/lighting/*`, `src/laser/*` | Separate output ownership, arming and safety. |
| Distributed | `src/distributed/*`, `electron/distributed/*` | Versioned wire contract; forbidden-op prefix list. |
| Launchpad | `src/controllers/launchpad/*` (≈10 k lines) | See §8. |
| Docs | `docs/ARCHITECTURE.md`, `docs/architecture/*`, `docs/testing/*` | Architecture/Discovery/Acceptance doc convention already established (Laser, Desktop Remote). |
| Packaging | `electron-builder` in `package.json` (`dist:win`, `dist:mac`) | Already cross-platform; `loopback-capture` native module is Windows-oriented. |

### 3.1 Existing Three.js / Virtual Stage

`src/ui/lighting/StageViewport3D.tsx` creates a `THREE.WebGLRenderer` (`antialias`, `powerPreference: "high-performance"`), caps pixel ratio by quality (1 / 1.35 / 2), and has a `disposeObject` helper that respects `userData.shared` and bounds a sprite-texture cache at 80. `StageDemoWindow.tsx` is a *floating in-page panel*, not an OS window. **There is no `webglcontextlost`/`contextrestored` handling anywhere in `src/`** (searched). VDJ must add it; it cannot reuse it.

### 3.2 Windows and displays

- `createWindow()` in `main.ts` builds the only `BrowserWindow`; `setWindowOpenHandler(() => ({ action: "deny" }))` blocks every child window. A VDJ output window therefore **must be created by the main process** on an explicit IPC request, not by `window.open`.
- `render-process-gone` already reloads the main window with a 3-crashes-per-minute guard. A separate output window would need its own, so an output crash cannot take the operator UI down.
- `electron/windowState.ts` is the **only** use of `screen` (it validates saved bounds against `getAllDisplays()`). **No `display-added` / `display-removed` / `display-metrics-changed` handlers and no `powerMonitor` suspend/resume handling exist.** Greenfield for V2.
- `app.commandLine` switches already disable renderer backgrounding and occlusion backgrounding, which is helpful for a window that may be fully covered.
- Production CSP (in `vite.config.ts`): `media-src 'self' blob:`, `img-src 'self' data: blob: https: dbdj-art:`, `worker-src 'self' blob:`, no `unsafe-eval`. User media (V6) needs a custom privileged scheme like the existing `dbdj-art` (`electron/library/artwork.ts`) or `blob:` URLs; the CSP must change only narrowly.

---

## 4. Audio analysis investigation (V0.2)

| Question | Finding |
|---|---|
| Master output audio | Yes. `getAnalysisTap("master")` returns an `AnalyserNode` fed from `masterGain`. |
| Per-deck audio | Yes. `getAnalysisTap(n)` taps `decks[n].post` (after EQ/filter/FX, before channel fader). |
| Other buses | `"studio"` and `"looper"` taps. Microphone tap exists in lighting (`src/lighting/audioInputs.ts`) with explicit grant. |
| Spectrum | `AnalyserNode` FFT 2048, `smoothingTimeConstant = 0`, read via `MusicPorts.spectrum(tap)` → `SpectrumRead`. `BandAnalyser` in `intelligence/spectrum.ts` converts to bands with attack/release, auto-gain and sensitivity. |
| RMS / peak | `getLevels()` (8 ms cache) for peaks; `AnalysisFrame.level`/`levelDb` for normalised RMS. |
| BPM, beat phase, bar position | `PerformanceClock.snapshot()` → `DeckTiming` (`bpm`, `phase`, `beatInBar`, `bar`, `reliable`, `grid`), plus an `epoch` counter bumped on every discontinuity. |
| Heard position | `DJEngine.getPosition()` is already the heard position (output-timestamp extrapolated); `PerformanceClock` accepts an extra output-latency term. |
| Track transitions | `AnalysisFrame.events`, `gridKey` on `DeckSnapshot`, and `AutoDJ` `change`. |
| Onsets | `AnalysisFrame.onsetRate`, `EventDetector`, `SoundToLight` beat/band hit events. |
| Stems | `stemEnvelopes(deck)`, `StemFrame`. |
| Energy / sections | `trackEnergy`, `analysedSections`, `EnergyFrame`, `StructureFrame`. |

**Lowest-overhead method.** Reuse the lighting `MusicAnalysis` frame rather than adding a parallel analyser. The `AnalyserNode` already runs its FFT inside Chromium's audio-graph machinery and `getFloatFrequencyData` is a copy, not a block on the audio render thread; `getAnalysisTap`'s own comment records "nothing on the audio thread beyond a buffer copy". FFT therefore already happens off the real-time audio callback. **Do not add a new worklet to the audio thread for VDJ.**

**Sample rate and publication.** Analysis follows the AudioContext rate (typically 44.1/48 kHz). Lighting ticks at 40 Hz. For visuals I recommend: compute one feature frame per rAF of the *operator* renderer at a **capped 30–60 Hz**, publish it to the output window over a `MessagePort`, and let the output window **interpolate/extrapolate beat phase locally** from `{bpm, phase, epoch, sentAt}` so beat motion is smooth even if frames are 30 Hz. Spectrum (e.g. 64 log-spaced bins as `Uint8`) is cheap: ≈100 bytes/frame.

**Open point.** `MusicAnalysis` is driven by the lighting tick when lighting is enabled. VDJ needs analysis even with lighting off, so V1 must either let `MusicAnalysis` run on demand with a reference count, or instantiate a second `MusicAnalysis` over the same `MusicPorts` (it only reads). The former is preferred; this needs a read of `IntelligentLighting` wiring in V1 **[unverified: exact ownership of the `MusicAnalysis` tick]**.

---

## 5. Existing capability and reuse matrix

| Need | Reuse | New | Do not do |
|---|---|---|---|
| Spectrum/bands/level/onsets | `MusicAnalysis`, `BandAnalyser`, `getAnalysisTap` | `VisualFeatureFrame` mapper | New analyser node chain or worklet |
| Beat clock / quantise | `PerformanceClock`, `ActionScheduler`, `Quantize`, `quantizeBoundary` | Visual scheduler *client* of the above | Second master clock |
| Track facts | `ResolvedTrackIntelligence`, `track_intelligence` (energy, danceability, `family_suitability`, provenance) | Read-only adapter | Second intelligence store; writing metadata |
| Event stages | `src/library/events/*`, `PreparedStageExecutionPlan` via `AutoDJState.execution` | Read-only observer + linked VDJ config | Editing event plans / advancing stages |
| Auto DJ | `AutoDJ` `change` events | Observer | Any call that loads decks or changes playback |
| Controller I/O | `ControllerManager` (single Web MIDI access), `LaunchpadPerformance`, `registry.ts`, `Mk2Driver.ts` | VDJ studio action modules and profiles | Second MIDI manager |
| LED conventions | `palette.ts`, `SEMANTIC` colours, `LedState` | VDJ colours mapped onto these | Local LED state derived from pad presses |
| Flash limiting | Algorithm/ideas of `lighting/flashGuard.ts` | **Separate** visual limiter operating on rendered luminance | Importing the DMX guard or sharing its state |
| Persistence | `electron/library/db.ts` `migrate()`, `setstudio_docs`-style JSON docs | New `vdj_*` tables or a kind in a docs table | Touching `tracks` schema |
| Cross-window IPC | `contextBridge` in `preload.ts`, `ipcMain.handle` pattern | `vdj:*` channels | `nodeIntegration`, generic IPC |
| Media URLs | `dbdj-art` custom scheme pattern | `dbdj-vdj-media` scheme (V6) | `file://` or remote URLs |
| Three.js | `three` 0.187, `disposeObject` pattern | VDJ-specific scene host | Large native graphics framework |
| Diagnostics | `core/log.ts`, `TimingDiagnostics` ring/percentile pattern, About/Diagnostics UI | VDJ diagnostics source | Unbounded logs |
| Distributed | `distributed/contracts.ts` forbidden-op rules | Nothing in V0–V8 | Extending the protocol |

---

## 6. Rendering architecture investigation (V0.3)

| Option | GPU | CPU | Memory | IPC | Multi-display | Crash isolation | Context loss | Future distributed |
|---|---|---|---|---|---|---|---|---|
| **A. Render only in the main renderer** | One context, but the output must then be a *copy* | Competes with audio engine, UI and MIDI on one main thread | Lowest | Must ship frames to the output (canvas capture/readback is expensive) | Needs frame transfer per display | **Poor**: a GPU/renderer fault hits audio and UI | Hits the whole app | Poor |
| **B. Dedicated VDJ renderer window (hidden, off-screen) rendering for everything** | One context | Moves rendering off the UI thread | +1 renderer (~125 MB measured) | Frames still have to reach the visible output | Same problem as A | Good | Isolated | Moderate |
| **C. Worker-assisted (OffscreenCanvas in a Worker)** | One context per worker | Moves GL submission off main | Low | `transferControlToOffscreen` is same-process only; cannot feed another window | Not solved | Partial (shares renderer process) | Per context | Moderate |
| **D. Render inside the external output window** | One context per output | Output cost lands in its own renderer process | +1 renderer | Features only (~100 B/frame) | **Natural**: one window per display | **Good**: output crash ≠ UI crash | Contained and recoverable | **Best**: same shape as a remote renderer |
| **E. Shared texture / frame transfer** | Would avoid duplicate rendering | — | — | — | — | — | — | Electron 44 offscreen/shared-texture paths are Windows/macOS-specific and **unverified**; do not rely on them |

**Evidence.** The prototype shows two WebGL windows rendering a heavy shader both held 60 fps on an integrated GPU, with ≈125 MB per renderer and no measurable contention at 1080p. That supports D (plus a small preview) over the more complex A/B/E.

**Recommendation: D + small operator preview ("D+P").**

- **Engine core** (preset registry, mixer state, scheduler client, safety policy, Auto VDJ, persistence, Launchpad actions) lives in the **main renderer** because Web MIDI, the clock and the library are there. It is pure TypeScript, no GL.
- A **`VisualRenderer`** module (Three.js scene host) is instantiated twice: once in the main renderer as the **preview** (≤ 480p, ≤ 30 fps, suspended when the tab is hidden), and once in the **output window** as the **program**.
- The main renderer publishes a **versioned `VisualFrame`** (§7) over a `MessagePort` to each output window; the output window owns timing between frames.
- **Program on the output only.** When no output window is open, the program monitor in the operator UI is a second instance of the same renderer at preview quality, so "LIVE" is always honest about what is being shown.
- Same sandbox settings as the main window, a **separate preload that exposes only `vdjOutput`** (receive port, report health), no access to library, filesystem or the desktop bridge.
- Future distributed VDJ falls out naturally: the frame is already a serialisable contract, and a remote renderer is just another consumer.

**Why not trust texture sharing.** The brief says not to assume it; I found no evidence in this repo, and I did not test Electron's shared-texture APIs. Treated as a possible later optimisation, not a dependency.

**WebGPU, WebCodecs, OffscreenCanvas** are not needed for V1–V4. WebGPU stays non-mandatory. WebCodecs/`HTMLVideoElement` texture upload is evaluated in V6.

---

## 7. Proposed component architecture and data flow

### 7.1 Components (mapped to repo conventions)

```
src/vdj/
  contracts/        VisualFrame (versioned), VisualCommand, safety types — pure, no DOM/Node/Electron
  engine/           VisualEngine lifecycle, SceneHost, quality governor, context-loss recovery
  audio/            VisualAudioAdapter (reads MusicAnalysis/PerformanceClock; builds VisualFrame)
  presets/          registry, validation, factory presets (one folder per preset), palettes
  mixer/            visual decks A/B, crossfader, layers, blend, transitions, scheduler client
  fx/               reusable post-processing effects
  safety/           VisualSafetyPolicy, luminance/flash limiter, profiles, blackout state machine
  media/            library model, import validation (V6)
  auto/             Auto VDJ rules engine, profiles, explanations (V7)
  controllers/      (thin) action modules registered into the existing Launchpad registry
  store/            persistence service (renderer side) + IPC client
electron/vdj/       output window manager, display events, media scheme, DB access, IPC
src/ui/vdj/         VdjWorkspace and sub-areas
tests/vdj-*.test.ts
```
Naming follows existing patterns (`src/lighting`, `src/laser`, `electron/lighting`).

### 7.2 Audio data flow

```
Deck/master graph ─► AnalyserNode (getAnalysisTap)          [audio graph, off audio-callback]
                        │ getFloat*Data (copy)
                        ▼
              MusicAnalysis (bands, level, onsets, energy)   ┐ main renderer
PerformanceClock (bpm, phase, bar, epoch, reliable) ─────────┤
Track intelligence / Event stage / AutoDJ state (read-only) ─┘
                        │
              VisualAudioAdapter → VisualFrame v1 (≤60 Hz, ≈≤1 KB, provenance-tagged)
                        │ MessagePort
          ┌─────────────┴──────────────┐
   Preview renderer (main)      Output window renderer (per display)
```

### 7.3 `VisualFrame v1` (proposed)

`version`, `seq`, monotonic `t` (and `sentAt`), `playback`, `bpm`, `beatPhase`, `beatInBar`, `bar`, `gridConfidence`, `epoch`, `level`, `bands{bass,mid,treble}`, `spectrum` (fixed 64 bins), optional `waveform`, `onset`, `decks[2]`, `crossfader`, `track` identifiers/metadata, `energy`, `danceability`, `autoDj`, `eventStage`. Every value carries a **quality tag**: `measured | analysed | estimated | unavailable`. No field is fabricated; an absent beat grid yields `beatPhase: unavailable`, and presets must fall back to free-running. Bounded size, numeric ranges validated on receipt, unknown versions ignored.

### 7.4 Rendering and output flow

```
Operator UI / Launchpad / Auto VDJ ─► VisualCommand ─► VisualEngine state (main renderer)
                                                   │ Safety policy (always last)
                                                   ├─► preview renderer (≤480p/30)
                                                   └─► vdj:output port ─► Output window(s) ─► display
Blackout: separate high-priority message, not queued behind frames; output window also self-blanks on lost heartbeat.
```

---

## 8. Launchpad investigation (V0.5)

- **One MIDI owner:** `ControllerManager.init()` holds the single `navigator.requestMIDIAccess({ sysex: true })`; `Mk2Driver.ts` and `mk2.ts` are the device layer. VDJ adds no connection code.
- **Registry-driven actions:** `registry.ts` — each `PadActionDef` declares params, availability, press/release behaviour and an LED derived from application state. Studios register with `registry.register(def)` (see `lightingActions.ts`, `samplerActions.ts`, `laserActions.ts`). Execution goes through `PerformanceHost` → the command bus.
- **Profiles:** `profiles.ts` (2049 lines) with `PROFILE_IDS`, versioned layouts (`PROFILE_VERSIONS`), banks and 8×8 pad + side buttons; `LaunchpadPerformance.ts` owns page/bank/profile navigation, momentary vs latched handling, long-press and the LED frame.
- **Studios:** `type Studio = "dj" | "production" | "lighting"`; `setActiveStudio()` is called from `App.tsx` by navigation area and only switches profile when the user opted into "follow studio". VDJ would add `"vdj"` here.
- **Host injection:** `createPerformanceHost` (`host.ts`) receives optional services (`lighting`, `show`, `laser`…). VDJ adds an optional `vdj` service the same way, so tests and the Distributed Desktop path keep working without it.
- **Virtual Launchpad:** `src/ui/launchpad/*` renders from profile + LED frame, so mouse testing comes for free once profiles exist.
- **Recommendation.** Add `src/controllers/launchpad/vdjActions.ts` (registered like the others) and three new `PROFILE_IDS` (`vdj-scenes`, `vdj-live-fx`, `vdj-layers`), additive only, with `PROFILE_VERSIONS` entries. Extend `Studio` with `"vdj"`. Existing profile ids, versions and persisted preferences are untouched. Release handling and disconnect: a momentary VDJ effect must register with the same held-action release path that Lighting uses so that controller loss releases it; to be verified in V5 against `lightingActions.ts` **[unverified in detail]**.
- Real Launchpad MK2 / DDJ-SB hardware was **not** exercised in V0.

---

## 9. External display investigation (V0.4)

What exists: only `windowState.ts` using `screen.getAllDisplays()`. What V2 needs, with the Electron API to evaluate (Electron 44 behaviour on each OS is **unverified** in this phase, no second display available):

| Topic | Plan / question |
|---|---|
| Enumeration, bounds, scale | `screen.getAllDisplays()`, `display.bounds/workArea/scaleFactor/internal/id` |
| Hot-plug | `screen` `display-added`, `display-removed`, `display-metrics-changed`; plus `powerMonitor` `suspend/resume` |
| Fullscreen output | Frameless window created with the target `display.bounds`, `fullscreen`/`simpleFullscreen` (macOS) evaluated; `alwaysOnTop` level considered; `focusable: false`, `skipTaskbar`, cursor hidden |
| Mixed DPI (Windows) | Size in DIP from `bounds`; render at an explicit pixel resolution; validate with a 100%/150% pair |
| macOS Spaces | Native fullscreen creates a Space and can steal focus; **simple (non-native) fullscreen is the likely choice**, to be tested |
| GPU selection | Chromium chooses; only `powerPreference` is controllable per context. Multi-GPU laptops are a risk (this machine lists three adapters) |
| Recovery | Detect `closed`, `render-process-gone`, `unresponsive`; keep the selected scene in the engine; never auto-reopen fullscreen on the primary display |
| Independence from operator UI | Separate `BrowserWindow`, separate preload, no shared focus requirement, not parented to the main window |

Persistence rule from the brief (never restore fullscreen onto a missing display; never auto-start) is easy because output start is an explicit IPC call.

---

## 10. Persistence

`migrate()` in `electron/library/db.ts` is an additive `CREATE TABLE IF NOT EXISTS` list; document-style tables (`setstudio_docs`, `dj_sets`, `mashup_recipes`) store JSON in a `data` column. Recommendation: new tables prefixed `vdj_` (user presets/variants, media assets, deck/layer/mixer settings, Auto VDJ profiles, output preferences). No change to `tracks` or `track_intelligence`. Imported-media metadata is stored separately from track intelligence. Failure of a `vdj_*` migration must not block library start (wrap, log, disable VDJ). Needs a migration-failure test in V8.

---

## 11. Visual safety (design constraints for V1+)

- The existing `flashGuard.ts` limits DMX channel reversals (≤2.5 flashes/s) and is explicitly "best-effort, not certified". VDJ needs an **independent visual policy**: global luminance cap, **maximum luminance step rate**, **general-flash and red-flash limits applied to the composited output** (analysis on a downscaled luminance readback or analytical bounds per preset), reduced-motion, reduced-flashing, family profile, full-white prevention, blackout-first state machine.
- Recognised guidance to implement against and cite in V1: WCAG 2.x "three flashes or below threshold" (SC 2.3.1 / 2.3.2) and ITU-R BT.1702 / Harding-style flash and pattern analysis. **I have not yet read these documents for this phase; V1 must verify the specific thresholds from the source** before they are encoded. No preset will be described as "safe", only "assessed against policy X, version N".
- Blackout must be visual-only: VDJ never imports or calls lighting/laser control. Output window self-blanks on lost heartbeat. Distributed contract's `FORBIDDEN_*` prefixes are not touched.

---

## 12. Windows / macOS compatibility assessment

| Area | Windows | macOS | Status |
|---|---|---|---|
| WebGL2 in Electron | Verified (ANGLE/D3D11, Intel iGPU) | Metal-backed ANGLE expected | macOS **untested** |
| Frameless fullscreen on external display | Plausible | Spaces/native-fullscreen differences | **Untested both** (no 2nd display) |
| Display hot-plug events | Electron `screen` events | Same API | Untested |
| Mixed DPI | Per-monitor DPI; needs a test | Retina scale factors | Untested |
| Web MIDI / Launchpad | Existing | Existing (CoreMIDI) | Existing paths; VDJ adds none |
| Video codecs | Chromium bundled codecs only | Same | MOV/H.265/ProRes **likely unsupported**; V6 must probe, not trust extension |
| Packaging | `dist:win` | `dist:mac` (Apple Silicon supported by existing app) | No new native module proposed |

Platform-specific work (fullscreen method, display identification, sleep/wake) goes behind an `OutputDisplayAdapter` in `electron/vdj/`; shared rendering/engine code contains no platform branches.

---

## 13. Dependency and licensing assessment

| Item | Licence | Decision |
|---|---|---|
| `three` 0.187 | MIT (verified in `node_modules/three/package.json`) | Already a dependency; reuse |
| projectM | LGPL-2.1+ (from the brief's reference; **not verified here**) | **Do not embed** in V1–V8; native/WASM packaging and LGPL obligations are a material cost. Inspiration only |
| Photism, Resolume, TouchDesigner, VirtualDJ | Proprietary | Functional inspiration only; no code, shaders, assets or UI copied |
| Spout / Syphon / NDI | Various (NDI SDK is proprietary/redistribution-restricted) **[unverified]** | Out of scope; keep an output-adapter seam |
| Fonts/images/shaders | — | All presets and thumbnails written originally; record provenance per preset |

**No new production dependency is proposed for V1–V4.** A GIF/APNG decoder or SVG sanitiser for V6 would be the first candidates and would be raised then (use platform `createImageBitmap`/`<img>` first; SVG rasterised, never injected).

---

## 14. Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Main-thread contention from preview rendering hurts UI/MIDI responsiveness | Med | High | Preview ≤480p/30 fps, pause when tab hidden, quality governor, measure rAF delta |
| R2 | GPU/renderer fault in output window | Med | Med | Separate process; own crash guard; blackout on loss; audio untouched |
| R3 | No existing context-loss handling | High | Med | Implement `webglcontextlost/restored` + dispose/recreate in V1; test with `WEBGL_lose_context` |
| R4 | Integrated-GPU limits at 4K / many layers | Med | Med | Adaptive quality ladder (§8.1 of brief); mark 4K modes "target, not guaranteed"; benchmark in V8 |
| R5 | Display hot-plug / Spaces / mixed-DPI behaviour untested | High | Med | Adapter + physical checklist; do not claim acceptance without hardware |
| R6 | Video/MOV codec support | High | Med | Capability probing, clear unsupported messaging, optional transcode to WebM later (needs approval) |
| R7 | No audio-underrun metric exists to prove "zero underruns" | High | High | Add an audio-health counter (read-only, e.g. via worklet timing or `AudioContext` state/glitch heuristic) as a V1 prerequisite — needs design |
| R8 | Photosensitivity: composited output can exceed limits even if each preset is fine | Med | High | Policy applied after compositing; luminance step limiter; assessment record per preset |
| R9 | Beat data absent/unreliable (no grid, live input) | High | Low | Quality tags + free-running fallback; never fabricate |
| R10 | `MusicAnalysis` tick owned by lighting; may not run with lighting off | Med | Med | Reference-counted analysis start in V1 (verify wiring) |
| R11 | Launchpad profile growth (2049-line `profiles.ts`) | Low | Low | Additive ids/versions; new `vdjActions.ts`; preserve existing preferences |
| R12 | Two full-suite timing tests fail under load | Known | Low | Pre-existing; not changed |
| R13 | Output window shown to audience exposes operator desktop | Low | High | Never auto-start; never default to primary display; test patterns explicit |
| R14 | Unattended memory/GPU leaks over a 2-hour set | Med | Med | Resource counters, dispose tests, soak test in V8 |
| R15 | Scope creep into lighting/laser or distributed protocol | Low | High | Hard rule: VDJ does not import lighting/laser controllers or touch `distributed/contracts.ts` |

---

## 15. Updated implementation plan

Phases V1–V8 stay as in the master instructions, with these evidence-driven adjustments:

1. **V1 prerequisites:** audio-health counter design (R7); `MusicAnalysis` on-demand start (R10); `VisualFrame v1` contract + validator; context-loss handling; read the flash-safety standards and record thresholds (§11). Preview in the main renderer only (no output window until V2).
2. **V2:** `electron/vdj/OutputWindowManager` + `OutputDisplayAdapter`; output window with minimal preload; display events; **this is the first change to `main.ts`** (narrow, behind an explicit IPC).
3. **V3–V4:** presets/mixer exactly as specified; thumbnails by cached low-res loops rendered by a single shared offscreen renderer (never 28 contexts).
4. **V5:** `Studio` gains `"vdj"`; new profile ids; no changes to existing profiles.
5. **V6:** custom privileged scheme and narrow CSP additions; codec probing before import acceptance.
6. **V7–V8:** as specified; Auto VDJ is strictly observational.

---

## 16. Decisions requiring approval

1. **Architecture D+P** (output window renders its own instance; operator preview is a small second instance; feature frames over `MessagePort`). *Recommended.*
2. **Main-process changes in V2:** creating output `BrowserWindow`s from `main.ts`, adding display/power listeners, a minimal output preload. (Currently `setWindowOpenHandler` denies all windows.)
3. **`Studio` type extension** to include `"vdj"` in the Launchpad layer (V5), additive.
4. **Persistence:** new `vdj_*` tables via `migrate()` with failure isolation.
5. **Audio-health counter** as a V1 prerequisite (needs a short design note first because it touches `WebAudioEngine`; I will not alter audio code without approval).
6. **On-demand `MusicAnalysis`** (reference-counted) instead of a second analyser.
7. **Media storage policy for V6:** reference-in-place (default) vs managed copy; and whether to add the `dbdj-vdj-media` scheme.
8. **Safety standard baseline:** confirm WCAG 2.3.1 + ITU-R BT.1702 as the cited guidance.
9. **Do not embed projectM**; accept original presets only.
10. **Scope of V1 preview**: acceptable that V1 ships with embedded preview only, external output in V2.

---

## 17. Outstanding gaps in this discovery

- No production build or `npm run smoke` run; no packaged-app check.
- No external display, macOS, Launchpad MK2 or DDJ-SB testing; Electron display/fullscreen behaviour is documented as questions, not measurements.
- GPU utilisation, GPU memory, audio underruns and controller latency were **not measured**; no suitable counters exist yet.
- Prototype: single-window result lost; vsync-capped; one machine; integrated GPU only; user's app likely running.
- Photosensitivity thresholds not yet read from source documents.
- `MusicAnalysis` tick ownership and Launchpad momentary-release path need a closer read in V1/V5.

**Stopping at Checkpoint VD0. Phase V1 has not been started.**
