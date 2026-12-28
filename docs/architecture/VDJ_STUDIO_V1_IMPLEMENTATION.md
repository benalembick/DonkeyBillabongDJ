# VDJ Studio V1 — Implementation record

Status: **Checkpoint VD1A reached (V1.0 + V1.1).** V1.2 onwards not started. Application version unchanged at 0.1.78. Nothing committed.

Primary references: [VDJ_STUDIO_DISCOVERY.md](VDJ_STUDIO_DISCOVERY.md), [VDJ_AUDIO_HEALTH_DESIGN.md](VDJ_AUDIO_HEALTH_DESIGN.md), [../testing/VDJ_STUDIO_V1_BASELINE.md](../testing/VDJ_STUDIO_V1_BASELINE.md).

## 1. Reconciliation of the ten V0 decisions (V1.0)

| # | V0 §16 decision | Status | Basis | Consequence for V1 |
|---|---|---|---|---|
| 1 | Architecture D+P: output window renders its own copy; small operator preview; frames over `MessagePort` | **Approved** | AD-VDJ-001 | Contract and bounded channel built in V1.2; the preview is the only renderer in V1 |
| 2 | Main-process changes in V2 | **Approved for V2 only** | AD-VDJ-002 | No `main.ts` change in V1 (none made) |
| 3 | `Studio` type gains `"vdj"` for the Launchpad (V5) | **Deferred / needs approval** | Not covered by the V1 approval; Launchpad VDJ profiles are out of V1 scope | Not touched |
| 4 | New `vdj_*` persistence tables via `migrate()` | **Needs approval before V1.5** | V1.5 says "use existing persistence infrastructure; no separate database". Adding tables to the existing database is not explicitly authorised, nor excluded | See §6 — I propose storing one validated JSON settings document through the existing document-store pattern and will ask at VD1B |
| 5 | Audio-health counter as a V1 prerequisite | **Approved for design; resolved** | AD-VDJ-003 | The V0 premise was wrong: the engine already exposes direct counters. No audio change is needed ([design](VDJ_AUDIO_HEALTH_DESIGN.md)) |
| 6 | On-demand `MusicAnalysis` instead of a second analyser | **Approved in intent; implemented differently** | AD-VDJ-004 | See §3 for why the registry sits beside, not inside, `MusicAnalysis` |
| 7 | Media policy and `dbdj-vdj-media` scheme | **Approved (hybrid); implementation deferred** | AD-VDJ-006 | V6 |
| 8 | Safety baseline WCAG 2.3.1 + ITU-R BT.1702 | **Implementation detail in V1.3 scope** | V1 §8.1 instructs consulting these sources | Sources must be read in V1.3; thresholds not yet encoded |
| 9 | Do not embed projectM | **Approved** | AD-VDJ-005 | |
| 10 | V1 ships embedded preview only | **Approved by scope** | V1 §2 forbids external output | |

Material unresolved: #4 (persistence) and #3 (deferred to V5). Neither blocks V1.1.

## 2. What was built in V1.1

| File | Purpose |
|---|---|
| `src/audio/analysis/SharedAnalysis.ts` | Consumer registry + the single analysis driver; pull path for Lighting; counters |
| `src/vdj/contracts/audioFrame.ts` | Versioned, bounded `VisualAudioFrame` and its boundary validator |
| `src/vdj/audio/reactivity.ts` | `ReactivityProcessor` + `ReactivityConfig` with bounds and sanitiser |
| `src/vdj/audio/demoSignal.ts` | Deterministic demonstration signal (always flagged simulated) |
| `src/vdj/audio/VisualAudioAdapter.ts` | Subscribes to shared analysis, reads the existing master clock, publishes frames |
| `src/app/createApp.ts` (modified) | Creates `sharedAnalysis` and `vdjAudio`; routes Lighting's master/deck spectrum reads through `sharedAnalysis.read("lighting", …)` |
| `tests/vdj-shared-analysis.test.ts`, `tests/vdj-audio.test.ts` | 44 focused tests |

No dependency, database, settings, preload, `main.ts`, audio-engine or distributed-protocol change.

## 3. Shared audio analysis architecture

### Findings that shaped the design

- The FFT runs inside Chromium's `AnalyserNode`. `readSpectrum()` (`src/lighting/audioInputs.ts`) copies the result and **already shares one read per analyser for 4 ms**, so two readers inside that window do not repeat the copy.
- `MusicAnalysis` is *stateful per source*: it resets its band follower when `cfg.source` changes, and it is driven by `IntelligentLighting.tick()` with Lighting's own `IntelligenceConfig` (bands, sensitivities, `analysisHz`). It has its own watcher/keep-alive logic (`needsAnalysis()`), specific to Lighting.
- Therefore **sharing one `MusicAnalysis` instance with VDJ would couple VDJ's source choice and tuning to Lighting's** (selecting Deck B for visuals would reset Lighting's analysis). I did not do that.

### What is shared, and what is not

| Layer | Shared? | Owner |
|---|---|---|
| `AnalyserNode` per tap (master, deck n) | Yes — one per tap | `WebAudioEngine.getAnalysisTap` (unchanged) |
| The read/copy of that tap | Yes — at most one per tap per driver tick; pull reads reuse it inside 4 ms | `SharedAnalysis` + `readSpectrum` |
| Consumer registry, driver timer, start/stop | Yes | `SharedAnalysis` |
| Beat clock | Yes — the existing `ActionScheduler.masterTiming()` / `deckTiming()` | Unchanged |
| Band processing / gain / smoothing | **No** — each consumer interprets the shared FFT with its own tuning | Lighting: `MusicAnalysis`; VDJ: `ReactivityProcessor` |

### Lifecycle

- **Push consumers** (`subscribe`) — VDJ. First subscription starts one timer at the fastest requested rate (clamped 5–60 Hz); the last release clears it. Idle cost is zero: no timer, no reads.
- **Pull consumers** (`read`) — Lighting, which keeps its own 40 Hz tick and its existing `needsAnalysis()` keep-alive. Lighting never starts the VDJ driver. A pull consumer shows up in `stats().implicitConsumers` for 2 s after its last read.
- **Duplicate processing prevented:** one timer for all push consumers; one tap read per distinct tap per tick regardless of consumer count; pull reads share with the driver. Verified by counters in tests (`tapReads` equals delivered frames for two consumers on one tap; two reads of different taps stay separate).
- **Isolation:** a throwing consumer or a throwing tap read is contained and counted; the driver continues.
- **Engine restart / source change:** the frame carries an `epoch` that increments when the analyser's buffer changes, when a tap returns after being unavailable, or when a lease changes tap. `VisualAudioAdapter` resets its gain state on any epoch change. A track or grid change on the followed deck bumps the adapter's epoch and re-baselines gain faster.
- **Shutdown:** `dispose()` clears everything and refuses new subscriptions. (`createApp` has no central app-teardown hook today; the renderer's lifetime ends the timers. A `dispose()` call site will be added with the VDJ module lifecycle in V1.2/V1.6.)
- **Bounded:** at most 16 subscriptions; frames are delivered synchronously from the driver (no queue); the adapter keeps only the latest frame.

### Lighting behaviour

Lighting's master/deck spectrum reads now go through `sharedAnalysis.read("lighting", tap)`. Behaviour is identical (same `readSpectrum`, same buffers) except that a read within 4 ms of another read of the same tap is reused — which `readSpectrum` already did per analyser. Microphone, studio and looper taps are untouched. The focused tests and the full regression (see the baseline/VD1A report) check this.

## 4. The audio input contract (`VisualAudioFrame` v1)

Quality tags: `measured`, `analysed`, `estimated`, `simulated`, `unavailable` (value is `null`).

- Required items from the prompt: monotonic `t`, `playback`, `bpm`, `beatPhase`, `beatConfidence`, bar position (`beatInBar`, `barPhase`), RMS (`level`), `peak`, `bass`/`mid`/`treble`, 64-bin `spectrum`, `onset`, `transient`, `trackEnergy`, `source`.
- **Not provided in V1.1:** waveform samples, stereo analysis, musical sections (optional in the prompt; sections exist in `AnalysisFrame` and can be added later without a version change if the contract is extended compatibly).
- **Beat confidence** is a coarse mapping of the existing grid status (manual 1.0, analysed 0.8, unreliable 0.25, none 0). It is derived from `GridStatus`, not a fresh measurement; this is stated rather than disguised as a probability.
- **No fabrication:** beat phase, beat-in-bar and bar phase are `null` unless the grid is reliable *and* the deck is playing. An unreliable grid still gives a BPM, tagged `estimated`. With no grid the beat pulse is derived from onsets and tagged `estimated`; with no signal it is `unavailable`.
- **Size:** measured serialised size is reported in the baseline document; the hard ceiling is 2048 bytes and larger frames are rejected.
- **Validation** (`validateVisualAudioFrame`) rejects wrong versions, non-finite or out-of-range numbers, wrong spectrum size, oversize frames, inconsistent quality/value pairs, and a demonstration frame that claims to be live. Unknown properties are dropped.

### Sources (V1.1)

Master mix (mandatory), Deck A, Deck B, and the demonstration signal. Per-deck analysis needed **no** engine change (`getAnalysisTap(0|1)` exists). Microphone/external capture is not implemented. The demonstration source uses no analysis tap and no lease, labels every value `simulated`, and sets `live: false`.

## 5. Reactivity processing

Implemented in `ReactivityProcessor`: overall sensitivity, AGC, per-band sensitivity, attack, release, peak decay, extra smoothing, noise floor, beat-pulse strength, onset response and overall reactivity amount; all bounded by `REACTIVITY_BOUNDS` and clamped by `sanitiseReactivity`.

Behaviour on the hard cases (all covered by tests): silence yields exact zeros and the gain reference *holds* instead of falling (so hiss is never stretched into movement); missing frames decay to zero; non-finite input and extreme values stay inside 0..1; onsets have a 90 ms refractory period; a track change re-learns gain faster for two seconds.

Known simplification: band levels are summed FFT power on the analyser's dB scale, not calibrated loudness. The processor's levels are relative visual drivers, not meter readings.

## 6. Open items carried to VD1B

- Persistence approach for V1.5 (decision #4).
- `AudioHealthProbe` (design approved; implementation scheduled with diagnostics in V1.6).
- A `dispose()` call site for `sharedAnalysis` in the VDJ module lifecycle.
- Real-audio verification of `ReactivityProcessor` constants (AGC window, onset threshold) against music, not just synthetic spectra. Synthetic tests prove bounds and behaviour, not taste.

---
# V1.2 / V1.3 — Engine, transport, quality, safety (status at VD1B)

Persistence decision (approved): ONE versioned, validated VDJ settings document in the existing app settings store (key `dbdj.vdj.settings.v1`, `src/vdj/settings/settings.ts`); **no `vdj_*` tables**. The document is never read by the app yet (no UI wiring in this phase); it stores no output state — a new engine always starts blacked out.

## Module map (all new, all under `src/vdj/`, none imported by production code except the V1.1 audio services created in `createApp.ts`)
| Module | Purpose | Tests |
|---|---|---|
| `contracts/render.ts` | RenderState v1, control commands, validators, size/field bounds | vdj-engine |
| `engine/transport.ts` | `StateSender`/`StateReceiver` over a `PortLike` (MessagePort-compatible): credit-based latest-wins state, reliable acked control, heartbeat watchdog, NTP-style offset | vdj-engine + real MessageChannel |
| `engine/engine.ts` | `VisualEngine` lifecycle state machine, bounded-dt scheduler, `ResourceManager`, context-loss recovery, state builder | vdj-engine + real WebGL |
| `engine/scenes.ts` | five engineering scenes (solid, moving geometry, audio-reactive, bounded particles, adjustable shader) — **not** factory presets | vdj-engine |
| `engine/ThreeRenderer.ts` | Three.js adapter (not imported by the app; exercised in the scratch Electron harness only) | real WebGL harness |
| `engine/quality.ts` | quality levels, degradation controller, `AudioHealthProbe` | vdj-engine + 30-min soak |
| `engine/gpuCaps.ts` | WebGL capability probe and classification | vdj-engine + real probe |
| `engine/calibration.ts` | silent, non-flashing calibration steps (data) | vdj-engine |
| `safety/{standards,policy,blackout,assess}.ts` | verified constants, layered policy, profiles, FlashGovernor, blackout, assessment harness | vdj-safety (23) |
| `settings/settings.ts` | settings document parse/serialise/defaults | vdj-engine |

## Deliberately not done in V1.2/V1.3
- No production external display window, no audience output, no `main.ts` change, no preload/IPC, no dependency change (Three.js is already a dependency).
- Minimal diagnostic UI: **not built** (low priority per the instructions); the harness used scratch pages instead. Status: Not started.
- Benchmark mode and calibration are *library/harness-level*; there is no user-facing benchmark or calibration screen yet.
- The assessment is run on modelled frames and synthetic fixtures; a "render each engineering scene and assess its readback" pipeline is not wired (frames from real WebGL readback are possible with the same harness; not done).
- Layered/composited output, Visual Deck A/B, media, Auto VDJ, factory presets: later phases.

## Bug found by real-Chromium testing and fixed
After a WebGL context loss and restore the engine returned to `ready`, not `running`, so the operator restore displayed nothing. Fixed in `engine.ts` (resumes `running`, still black). The fake-renderer unit test had encoded the wrong expectation and was corrected.

---

## VD1C status (V1.4A–V1.5B built; V1.5C–V1.7 NOT started, awaiting approval)
Built: Chromium harness, blackout-latency measurement, GPU-anomaly investigation, preset model/registry, six factory presets × four variations,
user variants/reset/randomise (pure functions), timing modes, palette engine (12 factory palettes), settings extension, initial safety
assessment. See VDJ_FACTORY_PRESET_ARCHITECTURE.md, VDJ_PALETTE_ENGINE.md, VDJ_AUDIO_REACTIVITY.md, VDJ_FACTORY_PRESET_ASSESSMENT.md.
Deliberately not built until VD1C is approved: reactivity editor UI, production integration into the app, Live Visuals workspace, Visual
Library, audio analysis monitor, diagnostics/benchmark/calibration UI, 2-hour soak, production workflow acceptance.
`createApp.ts` still only wires SharedAnalysis + the VDJ audio adapter; nothing in the shipped UI changes yet.
