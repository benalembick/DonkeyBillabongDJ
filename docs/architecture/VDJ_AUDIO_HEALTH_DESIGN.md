# VDJ Studio — Audio Health Measurement Design

Status: V1.1 design note (AD-VDJ-003). **No audio-engine or real-time audio code was changed.** Reviewed against application 0.1.78.

## 0. Correction to the V0 discovery report

V0 (§2.4 and risk R7) said no audio-underrun metric existed. **That was wrong.** `WebAudioEngine.getPerformance()` (`src/audio/WebAudioEngine.ts`, `AudioPerformance`) already exposes direct and proxy audio-health measurements, and `FourDeckSettings.tsx` already shows them in Settings → four-deck performance. The V0 report carries an erratum. The consequence is good news: **VDJ Studio's "no new audio underruns" criterion can be measured with existing, read-only instrumentation, and V1 needs no audio-engine change.**

## 1. What exists

| Signal | Source in code | Kind | Meaning | Notes |
|---|---|---|---|---|
| `playbackStats.underrunEvents`, `.underrunDurationMs`, `.totalDurationS` | `AudioContext.playbackStats` (Chromium Audio Playout Statistics), read in `getPerformance()` | **Direct measurement** reported by Chromium's audio service for the output sink | Number and total length of glitches (silence inserted because the sink starved) since the context was created | `null` when the runtime does not expose it. Counters belong to one `AudioContext`: they reset when the engine rebuilds. |
| `renderCapacity.averageLoad / peakLoad / underrunRatio` | `AudioContext.renderCapacity`, started in `startPerf()` with a 1 s update interval | **Direct measurement** of the audio render thread's load against its deadline, *when the runtime has it* | Load against the render-quantum budget; `underrunRatio` = share of render quanta that missed their deadline in the interval | **Not exposed by the Electron 44 runtime on the test machine** (`audioContext.renderCapacity` is `undefined`, see §6), so the existing Settings panel shows "not exposed by this runtime". Treat as unavailable. |
| `clockStalls`, `clockStallMs` | 2 s timer comparing `ctx.currentTime` against `performance.now()` | **Proxy / estimate** | The audio clock fell ≥30 ms behind wall time. Indicates starvation but cannot say why | Present in every runtime. Coarse (2 s windows, 30 ms threshold). A busy main thread can delay the *timer* without the audio being affected, so a single stall is not proof of an underrun. |
| `ctx.state` changes | `ctx.onstatechange` → `emitStatus()` | Direct event | running / suspended / closed / interrupted | |
| Engine `rebuilt` event | `build()` → `emit({ type: "rebuilt" })` | Direct event | The context was recreated | Resets all per-context counters. |
| `getStatus().error`, `audioIssue()` | engine status | Direct | Device or start failures | |
| Clip guard episodes | `getLevels()` meters | Direct (levels) | Output peaks entering the clip guard | Not an underrun signal; useful context. |

Not available: per-callback worklet processing time, native device buffer fill, a per-process audio CPU figure. `AudioWorkletProcessor` runs on the render thread and **we must not add timing or messaging there** (that is the "changes requiring approval" category below).

## 2. What may and may not be called an underrun

- **Underrun (confirmed):** `playbackStats.underrunEvents` increased, or `renderCapacity.underrunRatio > 0`. Direct measurements.
- **Suspected starvation (proxy):** `clockStalls` increased while neither direct counter did. Report as "stall (estimate)".
- **Not an underrun:** a late `setTimeout`/`requestAnimationFrame`, a long main-thread task, a dropped visual frame, a slow React render. VDJ diagnostics will show these as *UI/main-thread load*, never as audio faults.
- When both direct signals are `null` (runtime does not expose them) the verdict is **"not measurable"**, not "zero underruns".

## 3. Proposed measurements for VDJ acceptance (all read-only)

1. **Audio Health Probe** (new, `src/vdj/diagnostics/audioHealth.ts`, pure): given `() => AudioPerformance | null` and a clock, samples at 1 Hz while VDJ diagnostics or an acceptance run is active, and keeps a bounded ring (e.g. 900 samples).
2. **Baseline and delta, not absolutes.** On `start()` it records the current counters; it reports `Δ underrunEvents`, `Δ underrunDurationMs`, `max peakLoad`, `max underrunRatio`, `Δ clockStalls` since then. A counter that *decreases* means the context was rebuilt: the probe starts a new epoch and keeps the previous epoch's totals, so a rebuild is never mistaken for "fewer underruns".
3. **Verdict:** `healthy` (direct counters present, no increase), `degraded` (any direct increase), `suspect` (proxy only), `not measurable`.
4. **Same-session A/B:** the acceptance procedure (V1.7) runs the same workload with VDJ disabled and enabled and compares deltas, rather than comparing against an absolute that depends on the machine.
5. **Context fields** shown with the verdict: sample rate, base/output latency, `ctx.state`, number of rebuilds seen.

### Accuracy and overhead

| Item | Value |
|---|---|
| Direct counters | Chromium-maintained; resolution one render quantum (128 frames ≈ 2.7 ms at 48 kHz) for `renderCapacity`; `playbackStats` is sink-level. |
| Sampling | 1 Hz is enough: counters are cumulative, so no event is missed between samples (apart from the `renderCapacity` 1 s window averaging). |
| Overhead | Three property reads per second on the main thread. Measured analyser read cost for the *analysis* (not health) path is in §6. |
| Thread ownership | Main renderer only. Nothing is posted to or read from the AudioWorklet or render thread. |
| Windows / macOS | `playbackStats` and `renderCapacity` are Chromium features and should behave the same on both; on macOS (CoreAudio) the sink-level underrun semantics are **not verified here**. The smoke run on this Windows machine reports an AudioContext at 48 kHz with 10 ms base latency; the live values are recorded in the V1 baseline. |

## 4. Baseline collection

Recorded in `docs/testing/VDJ_STUDIO_V1_BASELINE.md`: whether the two direct signals are exposed by the shipped Electron 44 runtime (checked in a throwaway page, §6), and the counters from a controlled run. A real two-deck playback baseline with the user's library is **not** collected automatically (it would mean opening the user's library); it is an acceptance step to be run by the user with the probe once it exists (V1.6), and the harness-based result is labelled as such.

## 5. Testability

The probe takes its source and clock by injection, so unit tests drive it with scripted `AudioPerformance` sequences: counters rising, a rebuild (counters dropping), `null` signals, missing proxy, and ring bounds. No audio hardware is needed. Physical confirmation (that the counters really move when an underrun happens) needs deliberate overload on real hardware and remains a hardware-acceptance item.

## 6. Instrumentation facts measured on this machine (V1.0 benchmark page, not the app)

Measured in a throwaway Electron 44 page (Windows 11, 48 kHz AudioContext, 10 ms base latency, ~42 ms output latency) with synthetic oscillators playing:

| Fact | Result |
|---|---|
| `AudioContext.playbackStats` exposed | **Yes.** 0 underrun events, 0 s underrun duration over ~14–15 s per scenario, in all six audio scenarios — including two 1920×1080 WebGL windows rendering a heavy shader and a 2000-iteration analyser read loop |
| `AudioContext.renderCapacity` exposed | **No** (`undefined`) |
| Cost of one analyser read (`getFloatFrequencyData` + `getFloatTimeDomainData`, 2048-point) | ≈ 0.004 ms on an idle-ish machine; 0.086 ms in the one scenario that also showed frame stalls (see the baseline). Both are far below one 16.7 ms frame |

Consequences: the **only direct audio-health counter available in this runtime is `playbackStats`**; `clockStalls` is the proxy. The verdict logic in §3 therefore uses `playbackStats` as the primary signal and reports `renderCapacity` only if a future runtime exposes it. A 15-second synthetic run proves the counter exists and stayed at zero under that load; it does not prove zero underruns during a real DJ set.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Counters not exposed on some runtime | Verdict `not measurable`; never reported as zero |
| Counters reset on engine rebuild | Epoch handling in the probe |
| `renderCapacity` 1 s averaging hides a single glitch | `playbackStats` is cumulative; use both |
| Proxy mistaken for fact | Separate labels in UI and docs |
| Heavy VDJ rendering starves the *main thread*, delaying MIDI or UI (not audio) | Reported separately as main-thread load; the quality governor (V1.6) degrades visuals first |

## 8. Proposed implementation changes

| Change | Touches audio path? | Needs approval? |
|---|---|---|
| New `AudioHealthProbe` reading `getPerformance()` | No (read-only consumer of an existing method) | No — within V1 scope |
| Diagnostics UI showing the probe | No | No |
| Anything added inside `deck-processor`/`tune-processor`/`capture-processor`, a new AudioWorklet, new messages from the render thread, or changing `startPerf()` cadence | **Yes** | **Yes — not proposed** |

Conclusion: nothing in V1 requires touching the real-time audio path.

## V1.2 confirmation of semantics (from `src/audio/WebAudioEngine.ts` `getPerformance()` / `startPerf()`)
- `playbackStats` is read live from Chromium's `AudioContext.playbackStats`: `underrunEvents` (count), `underrunDuration` seconds converted to **ms** by `getPerformance()`, `totalDuration` seconds. Scope is the *current AudioContext*: the counters restart at zero when the engine rebuilds the context (the engine emits `{type:"rebuilt"}`). The consumer must therefore use deltas and treat a decrease as a new epoch — implemented in `AudioHealthProbe` (src/vdj/engine/quality.ts).
- `clockStalls` / `clockStallMs` are a **proxy**: once a second the engine compares the audio clock advance with the wall clock; a lag > 30 ms counts one stall. They are an estimate that the audio thread was starved, present in every runtime, and do not reset on rebuild.
- `renderCapacity` is only wired if Chromium exposes it; in Electron 44 on this machine it is `null`. The probe therefore never depends on it.
- macOS: the same Chromium API is expected but **untested**; no macOS hardware was available.
- Reading these costs a property read on the main renderer thread; nothing was added to the audio thread.
