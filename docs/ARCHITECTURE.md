# Architecture

## Layers

```
┌──────────────────────── Renderer process ────────────────────────┐
│  UI (React)            src/ui/          reads state, sends Commands │
│      │  ▲ state snapshots (coalesced to 1 render / frame)          │
│      ▼  │                                                          │
│  Command Bus           src/core/commands.ts   action id + value    │
│      ▲        ▲                    │                               │
│  Keyboard   Controller engine      ▼                               │
│  src/input  src/controllers   DJ Engine  src/core/engine/DJEngine  │
│               │  ▲ LED feedback     │  deck/mixer state, cue/jog/   │
│               │  └──────────────────┤  tempo logic, mixer curves    │
│  Mapping layer (normalised JSON)    ├──► Audio Engine (interface)   │
│  ▲ Mixxx importer                   │     └ WebAudioEngine + deck   │
│  Web MIDI ◄── DDJ-SB                │       AudioWorklets (RT thread)│
│                                     ├──► Library (BrowserPort)      │
│                                     └──► events → Analysis (Worker) │
│  Providers (MusicProvider) — streaming metadata, capability gated   │
└──────────────────────────────────────────────────────────────────┘
┌──────── Electron main process (electron/main.ts) ────────┐
│ window, permissions (MIDI, audio output), file dialogs,    │
│ folder scan, read-only file access (narrow IPC surface)    │
└────────────────────────────────────────────────────────────┘
```

| Layer | Path | Depends on | Must not depend on |
|---|---|---|---|
| Core (actions, command bus, events, log) | `src/core/` | nothing | React, DOM, MIDI, Web Audio |
| DJ Engine | `src/core/engine/` | Core, `AudioEngine` interface, `BrowserPort`, loader function | React, Web Audio, MIDI |
| Audio Engine | `src/audio/` | Web Audio, engine types | React, MIDI, DJ logic |
| Controller engine + mapping | `src/controllers/` | Core, Web MIDI | React, Web Audio |
| Mixxx compatibility layer | `src/controllers/mixxx/` | mapping schema, action catalogue | runtime/engine |
| Deck layers + soft takeover | `src/controllers/layers.ts`, `src/controllers/softTakeover.ts` (wired in `ControllerManager`) | Core, mapping schema, a value reader (`DJEngine.getActionValue`) | React, Web Audio, a specific controller |
| Workspace (2/4 DECK, densities, lanes, focus) | `src/workspace/` | Core events | engine, audio — switching never touches playback |
| Analysis | `src/analysis/` | DJ engine events, Web Worker | UI |
| Library | `src/library/` | Core | UI, audio |
| Platform | `src/platform/` | Electron preload bridge / DOM file inputs | engine |
| Providers | `src/providers/` | engine types | engine internals |
| AI Set Studio | `src/setstudio/` (pure scoring/curves/optimiser + `SetStudioService`, `LibraryIntelligence`) | Library, Preparation, AnalysisService, Playlists, Auto DJ, DJ Engine (public APIs only) | Web Audio, a second analysis or playback path — see [architecture/AI_SET_STUDIO.md](architecture/AI_SET_STUDIO.md) |
| Track Tracer | `src/tracer/` (pure timing/section logic + `TrackTracer` service), `src/ui/TrackTracerWorkspace.tsx` | Production Studio play clock and project link, library grids (read-only), `DocStore` kind `tracerref`, `WebAudioEngine.createReferenceOutput` — see [TRACK-TRACER.md](TRACK-TRACER.md) | the arrangement scheduler, the studio buses or any export path |
| Drum Transcriber | `src/production/drums/` (pure DSP/classifier/timing/MIDI + `DrumTranscriber` service, worker) | Production Studio sources and output, WebAudioEngine decode, Preparation grids, `DocStore` — see [DRUM-TRANSCRIBER.md](DRUM-TRANSCRIBER.md) | a second sequencer, audio engine or persistence path |
| UI | `src/ui/` | everything above, via `App` services | — |
| Composition root | `src/app/createApp.ts` | wires all layers | — |

## Key contracts

- **Actions** (`src/core/actions.ts`): the stable vocabulary, e.g. `deck1.play`, `deck2.jog.platter`, `mixer.channel1.eq.high`, `mixer.crossfader`, `browser.load.deck1`. It is generated for up to 4 decks. Every action has a value type:
  - `button`: 1 = press, 0 = release;
  - `absolute`: 0..1;
  - `relative`: signed ticks.
  
  Actions the engine does not implement yet are still accepted: they are logged once and marked in the test screen.
- **Command bus**: the only way in. Handler exceptions are caught and logged, and never propagate into MIDI or audio callbacks.
- **AudioEngine interface** (`src/core/engine/types.ts`): backend-neutral (`loadDeck`, `setPlaying`, `seek`, `setRate`, `nudge`, `setScratching`, `scratchMove`, `setChannel`, `setMaster`, `getPosition`…). The DJ engine computes all mixer maths itself (`mixerMath.ts`), so a native backend only has to apply the final numbers.
- **Feedback keys**: `DJEngine.getFeedback("deck1.playing" | "deck1.hotcue.3" | "mixer.channel1.cue" …)` drives LEDs through the mapping's `outputs`.

## Threads

| Work | Thread |
|---|---|
| Sample playback, interpolation, scratch smoothing | AudioWorklet (real-time audio thread) |
| EQ / filter / gains | Web Audio native nodes (audio thread) |
| MIDI input → mapping → command → engine | Renderer main thread; O(1) map lookups, no allocation-heavy work |
| Waveform overview (later BPM, key, beat grid) | Web Worker |
| Decoding | `decodeAudioData` (Chromium decodes off-thread) |
| React rendering | Renderer main thread, coalesced to ≤ 1 render per animation frame; playheads and meters update DOM/canvas directly in rAF |
| Filesystem | Electron main process (async IPC) |

## Resilience rules

1. UI panels are wrapped in error boundaries. A crashed panel shows "Retry"; the engine lives outside React (`src/main.tsx`) and keeps running.
2. Emitters isolate listener exceptions.
3. Controller disconnects only detach MIDI handlers; audio is untouched. Reconnection is automatic through Web MIDI `statechange`.
4. Track load failures mark the deck `error` and log; other decks are unaffected. Stale loads are cancelled by token.
5. By default the engine refuses to load a new track into a playing deck.
6. Provider and network errors are confined to the provider layer (Phase 5), and providers never touch decks directly.

## Four decks

The engine and audio graph always run four decks (`DECK_COUNT` in `createApp.ts`). The **2 DECK / 4 DECK** workspace mode (`src/workspace/WorkspaceStore.ts`) only changes what is shown.

- Each channel has its own crossfader assignment (A | THRU | B) in `EngineSettings.crossfaderAssign`.
- Unattended automation may only use decks reserved for it (`EngineState.reservations`: A/B automation, C/D manual).
- A two-channel controller reaches decks C/D through deck layers, with soft takeover for absolute controls.

Full design, verification results and the Phase 2–5 roadmap are in [architecture/four-deck-performance-engine.md](architecture/four-deck-performance-engine.md).

## Deck colour identity

Deck A is blue, B orange, C green and D purple. Every deck-specific colour comes from `src/ui/deckTheme.ts`:

- **Canvas waveforms** read the packed palette (`deckWavePalette(deck)`).
- **CSS** reads variables that `installDeckThemeCss()` writes onto `:root` at startup. Deck scopes (`.deck-a`…`.deck-d`, `.deck-scope-a`…`-d`, `.strip.channel-a`…`-d`) map them to `--deck-color` and related names.

Do not hardcode deck colours in components. Colours belong to the deck index, never to the track, and functional colours keep their meaning: hot cues, STEM colours, transport states, meters, warnings. The default waveform style, Dual-Deck Tonal, maps the cached low/mid/high analysis onto each deck's three-band ramp at draw time, so no re-analysis is needed. See [DECK-COLOUR-IDENTITY.md](DECK-COLOUR-IDENTITY.md).

## Controller device drivers

`ControllerManager` owns Web MIDI. Most controllers are declarative mappings (`MappingRuntime`); controllers that
need a handshake, SysEx and their own profile engine are `DeviceDriver`s that receive their port's messages instead.
The Novation Launchpad MK2 is the first (`src/controllers/launchpad/`): its profile engine (`LaunchpadPerformance`)
is shared by the hardware and the on-screen Virtual Launchpad and acts only through the command bus. See
[docs/architecture/launchpad-performance-integration.md](architecture/launchpad-performance-integration.md).

## Performance timing

`src/core/engine/timing.ts` is the shared musical clock: beat, bar, downbeat, phase and quantise boundaries for any
deck, and `PerformanceClock` (master deck as the source, transport state, an epoch that changes on every timing
discontinuity, output-latency compensation). It reads the existing engine state — there is no separate clock — and
is what Launchpad lighting and MIDI clock use today and quantised launching, looping, sequencing and clips will use.
Slip, beat jump and beat rolls live in `DJEngine` (see docs/architecture/launchpad-performance-integration.md §4).

`src/core/engine/scheduler.ts` (`ActionScheduler`) queues performance actions on beat/bar boundaries of that clock,
re-validates them until they run, and hands audio actions to the deck worklets as audio-clock times so several decks
change in the same render quantum. Stems use it first (`src/stems/StemPerformance.ts`, §5 of the Launchpad architecture);
Sampler launching, looping, sequencing and clip launching are meant to reuse it. A committed audio change stays
cancellable until the renderer reaches it, and the engine keeps the heard stem state separate from the queued
timeline, so immediate changes never make a queued one early (Phase 2C, §6.1).

`src/lighting/performance/` (Phase L1) puts DJ Lighting on the Launchpad: a capability-aware fixture registry derived from
the existing patch, persisted fixture groups / colours / palettes / scenes inside the existing lighting config, and
`LightingPerformance`, which renders a `perform` layer (LTP claims) into the existing `DmxEngine`, keeps an isolated preview
state, schedules timed changes on the shared scheduler and enforces ownership (sound-to-light vs MANUAL). Output arming is a
gate in the existing 40 Hz output loop; blackout and the maximum-output limit stay above everything. Phase L2 adds, in
the same controller and layer: a parameter registry from the fixture definitions (`parameters.ts`), a deterministic
effects layer composed per tick on the master deck's beat phase (`effects.ts`), calibrated moving-head movement with an
envelope and slew (`movement.ts`), presets, fades from the resolved desk state (`DmxEngine.merged`) and a final-output
rapid-flashing guard in `LightingService`. Phase L3 adds `src/lighting/intelligence/`, which builds on the same controller and tick:
* **Shared music analysis.** One `AnalysisFrame` per tick, built from the existing analyser taps, stem envelopes,
  master-deck timing and track analysis, read through `MusicPorts`. It carries its sources, confidence and
  audible-mix awareness.
* **Reactive mapping engine.** It plugs into `LightingPerformance` through a single `ReactiveLayer` hook.
* **Lighting Director.** A deterministic, rule-based Director that applies looks with `LightingPerformance.automate()`.
* **Overrides.** Parameter-level manual overrides.
* **Flash guard.** An aggregate `FlashGuard` (`src/lighting/flashGuard.ts`) on the transmit path.

L3 adds no second lighting engine, audio engine, stem separator or clock. See
docs/architecture/lighting-performance-integration.md.

Phase L4 adds `src/lighting/show/` (the Lighting Show Studio):
* **Studio data.** Shows, patterns and chains live in the lighting config's `performance.shows`, with undo / redo by
  structural sharing.
* **Evaluation.** A pure `ShowEvaluator` computes per-fixture looks from (show, position). It plugs into
  `LightingPerformance` through a single `ShowLayer` hook, under everything the performer launches and through the
  same safety and output path.
* **Timing.** Timing is read from the master deck / the deck playing a track show (`timing.ts`). Quantised launches
  go through the shared `ActionScheduler`, and no deck is ever driven.
* **Recorder and library.** A semantic-action recorder fed by taps in `LightingPerformance` and
  `IntelligentLighting`, plus a pure library module for export / import, remapping and capability compatibility.

L4 adds no second clock, engine or output path. See docs/architecture/lighting-show-studio.md.

Phase L5 adds `src/lighting/integration/` (DJ ↔ lighting integration, `app.djLighting`):
* **Output.** It contributes weighted looks to the ShowStudio frame through `ShowStudio.setIntegration()`, on the same 40 Hz tick and through the same safety and output path. Rehearsal and Lab previews use a separate preview-only frame.
* **DJ inputs.** It reads DJ state from the command bus (`dispatched`), the shared scheduler (completed stem actions) and a per-tick deck-state diff. Auto DJ is read through `AutoDJ.transitionProgress()`.
* **Supporting modules:**
  * `TriggerEngine` (bounded accents and history, no per-trigger timers);
  * set-lighting generation for AI Set Studio;
  * Blend Steering Group lighting;
  * `ownership.ts`;
  * `CombinedRecorder` (DJ event timeline + the L4 semantic recorder; there is no mix audio recorder);
  * `latency.ts` (advance-only compensation of known-ahead content via `ShowStudio.setLookahead`).
* **Launchpad.** The pad actions are in `src/controllers/launchpad/integrationActions.ts`, and six hybrid factory profiles are in `profiles.ts` (category `hybrid`).

L5 adds no second DJ engine, lighting engine, clock, scheduler or controller system. See docs/architecture/dj-lighting-integration.md.

`src/core/mixer/` (Phase 2C) is the shared **mixer channel registry**: providers describe the real channels (decks A–D,
master, headphones, crossfader, Sampler, Live Looper and its tracks, Vocal monitor) and their controls, read state from
the owning engine/studio and write through its existing actions — no parallel mixer. `virtualFader.ts` (8-pad
unipolar/bipolar faders with exact centre detents) and `meters.ts` (dBFS pad-meter ballistics on the existing
analysers) sit beside it. Deck channels gained a native post-fader stereo **balance** (`ChannelState.pan`,
`mixerMath.panGains`); studio outputs sum per source into metered unity "studio returns".

## Feature catalogue

The user-facing About screen is backed by `src/about/features.ts`. This file is the canonical catalogue of capabilities that are currently developed and features explicitly marked as coming soon.

Every change that adds, removes, renames, substantially changes, or completes a product feature **must update `src/about/features.ts` in the same change set**. When a planned feature ships, move it from `COMING_SOON` into the appropriate `DEVELOPED_FEATURES` group rather than leaving duplicate or stale entries. Keep descriptions factual and avoid listing speculative work that has not been accepted into the roadmap.

The About UI (`src/ui/About.tsx`) only renders this catalogue. Feature descriptions must not be hard-coded elsewhere in that component, which keeps catalogue maintenance reviewable and prevents the displayed status from drifting away from the application architecture.
# Phase L6 visual-performance services

Phase L6 remains additive around the existing composition root: the post-master recorder taps the established audience bus; `VirtualStage`, `PixelStudio`, `CombinedRecorder` replay and `LightingAcademy` consume existing fixture, analysis, show and timing services. See [Phase L6](architecture/phase-l6.md), [master recording](architecture/master-audio-recording.md), [virtual stage](architecture/virtual-stage-designer.md), [pixel lighting](architecture/pixel-lighting-animation.md), [performance replay](architecture/audio-visual-performance-replay.md), [training](architecture/lighting-training.md) and [external integration](architecture/external-lighting-integration.md).
