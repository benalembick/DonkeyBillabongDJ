# S02 – investigation of the existing audio underruns

Date: 2026-12-28. Investigation only: **no remediation was implemented**, no production audio code changed, no instrumentation added (existing diagnostics only). Raw data (local, uncommitted): `docs/testing/s02/underrun-investigation/underrun-and-s02a-compare.json`, `docs/testing/s02/extended-baseline/extended-baseline.json`, `docs/testing/s02/baseline/baseline.json`.

## 1. What the counter measures
`AudioContext.playbackStats` (Chromium) – `underrunEvents` and `underrunDuration` – is reported by the **audio output service**: the device callback needed audio and the renderer had not delivered it in time. The app also keeps its own detector (audio clock advances ≥ 30 ms less than wall clock). So the Chromium counter is a **real deadline miss at the output device**, not an estimate. It does **not** say whether a miss was *audible*; no loopback recording was made, so audibility is **unconfirmed** for every event reported here.
*Observation:* in every phase the mean length of an event is ≈ 10 ms (4,528 ms/470 events = 9.6; 640/63 = 10.2; 872/87 = 10.0; 393/39 = 10.1; 631/62 = 10.2; 1,239/120 = 10.3). The app creates its `AudioContext` with `latencyHint: "interactive"` (`DEFAULT_AUDIO_CONFIG`, `src/core/engine/types.ts`), i.e. the smallest device buffer, so one event ≈ **one missed ≈10 ms buffer**. Bursts of hundreds of events are therefore bursts of consecutive missed buffers.
Original S02-0 table: its **event counts stand**; its "0 ms" duration was an artefact of reading a non-existent field (`underrunMs`) – see `S02_EXTENDED_BASELINE.md`.

## 2. Measurements (one minute each, same 124 BPM test WAV, isolated build, simulated audience display, user's own app also running)
| ID | Configuration | Events | Event ms | Stalls ≥30 ms | App CPU % | Preview / audience fps |
|---|---|---:|---:|---:|---:|---|
| UI-01 / UI-02 | audio only, 1 deck, DJ tab (control ×2) | 0 / 0 | 0 / 0 | 0 / 0 | 99 / 109 | – |
| UI-14 | audio only **plus 8 busy threads** (generic CPU contention, no VDJ) | 0 | 0 | 0 | 99 (app) | – |
| UI-03 / UI-04 | VDJ preview only, Cosmic Dust, first minute / second minute | 63 / 3 | 641 / 30 | 2 / 0 | 89 | 43 / 45 |
| UI-05 / 06 / 07 | preview + audience Standard, Cosmic Dust – **three identical runs** | **21 / 0 / 87** | 222 / 0 / 873 | 1 / 0 / 3 | 98–101 | 45–48 / 26–27 |
| UI-08 | audience **Low** profile (1280×720@30) | 0 | 0 | 0 | 99 | 60 / 30 |
| UI-09 | audience **Enhanced** (1080p60), first minute after switching | 39 | 393 | 0 | 115 | 51 / 56 |
| UI-10 | light look (Spectrum Bars Classic) | 0 | 0 | 0 | 76 | 60 / 30 |
| UI-11 | Liquid Light Rainbow, first minute after switching | 62 | 631 | 2 | 100 | 44 / 25 |
| UI-12 | preview quality **Low** + audience Standard | 0 | 0 | 0 | 109 | 49 / 26 |
| UI-13 | audience live, VDJ tab **left** (operator preview not on screen) | 9 | 88 | 0 | 123 | 56 / 28 |
| BL-05 | **four decks + key lock, no VDJ at all** | **470** | **4,528** | 9 | 152 | – |
| CMP-01 (setup run) | the moment after loading decks C/D, key lock on all four, audience started | 285 | 2,910 | 3 | 140 | – |
| BL-01…03, BL-12, UI-01/02, UI-06, UI-08, UI-10, UI-12 | (various) | 0 | 0 | 0 | – | – |

## 3. Confirmed findings
1. **Not VDJ-specific.** The largest burst (470 events, 4.5 s) happened with **no VDJ open** (four decks, key lock enabled, BL-05). VDJ-related phases also produced events, but so did a non-VDJ workload.
2. **Intermittent and not reproducible on demand.** Three identical runs (UI-05/06/07) gave 21, 0 and 87 events. The heaviest combined workload (BL-12) gave 0. Any single-run comparison is therefore weak evidence; differences smaller than roughly 0–90 events/min are within this run-to-run spread.
3. **Strong time clustering after state changes.** Most large counts fall in the first minute after something heavy changed: first VDJ render (63), starting the audience window (21), switching audience to 1080p60 (39), switching to Liquid Light (62), enabling key lock on four decks and loading decks (470, 285). The same configuration a minute later is usually quiet (UI-04: 3; BL-12: 0; UI-06: 0). This matches the S01 finding that shader compilation/new render targets and heavy transitions compete with audio (TD-026/029) and is the reason the S01 audience scene-switch is staggered by 1.5 s.
4. **Generic CPU contention alone did not cause events** in the one test made (8 busy threads on a 14-thread CPU: 0 events). This argues against "aggregate CPU" as the explanation, matching your instruction not to assume that. (One 60 s sample: weak evidence.)
5. **Lower GPU load correlated with fewer events** in the small sample: Low audience profile (0), light look (0), preview quality Low (0) versus Cosmic Dust/Liquid Light/Enhanced (62–87 or 39). Confounded by the timing effect in finding 3 and by run-to-run noise, so this is a pointer, not a conclusion.
6. **The 30 ms app-clock stalls are rare** (0–9 per minute) compared with device underruns (up to 470): most missed buffers are **not** accompanied by a ≥ 30 ms renderer stall, so a single long main-thread task is not the usual cause.
7. **S02-A did not introduce them** – see `S02_CP1_ACCEPTANCE.md` (console open/collapsed/closed comparison in a clean run).

## 4. Hypotheses *not* confirmed
* GPU contention on the integrated GPU (shared memory bandwidth/power budget) delaying the audio service or the render thread. Plausible; no GPU counter available to test.
* Shader compilation / render-target allocation on the renderer main thread starving the audio worklet around transitions. Fits finding 3; not isolated with a profiler.
* The audio device being shared with the user's own running instance of the app (Windows shared mode). Not tested; the user's app was running in every measurement.
* Key-lock time-stretch cost on four decks (BL-05) at the 10 ms buffer. The isolated DSP benchmark (850 µs/quantum, 32 % of real time) says the DSP itself fits, so the live miss would come from scheduling, not arithmetic.
* Garbage collection pauses, OS scheduling/power-state changes of the hybrid CPU (P/E cores), Windows audio service load. Not measured.
* Whether the simulated audience display behaves like a physical one (a physical output adds a real GPU present/vsync path). Unknown.
* Whether any event is audible. Unknown.

## 5. Remediation options (proposals only – nothing implemented)
| Option | Expected benefit | Risk | Code touched |
|---|---|---|---|
| R1. Confirm audibility first: record the output with WASAPI loopback during a burst (BL-05 style) | Tells us whether the problem is real to the ear, and how bad | none (measurement) | a test script only |
| R2. Offer / test a larger device buffer (`latencyHint: "balanced"` or a number – the setting already exists in `AudioConfig`) | Likely the single most effective mitigation for 10 ms misses | +latency (monitoring, scratching feel); user-visible change | settings default or a guided option |
| R3. Warm up before it matters: pre-compile shaders (`compileAsync`/parallel shader compile) and pre-allocate render targets when a look is selected in the *preview*, before it is shown; keep the S01 1.5 s stagger | Removes the post-switch burst (finding 3) | more GPU memory; complexity in `ThreeRenderer`/`PresetRuntime` | `src/vdj/engine/*` |
| R4. Console/UI load governor (see `S02_ADAPTIVE_VISUAL_PERFORMANCE.md`) | Keeps S02's own additions from adding pressure | complexity | new small module |
| R5. Investigate key-lock four-deck bursts with a profile (Chromium tracing) | Finds whether it is the worklet, main thread or system | time | none (investigation) |
| R6. Document a recommended performance setup (close other audio apps, power mode, buffer setting) | Immediate user benefit, zero risk | none | docs |

## 6. Recommendation
Do R1 and R5 (measurement) and R6 (docs) now; decide R2 with the owner; R3 is the technically cleanest fix for VDJ-caused bursts. **S02-B (waveforms/mixer) does not need remediation first** because it adds monitoring only; **S02-C (preview + VDJ controls) should not start before R1 and a decision on R3**, because look selection from the console will trigger the same compile bursts and the embedded preview copy adds GPU work. Validation approach: repeat each configuration ≥ 5 times for ≥ 3 minutes, report median and spread, loopback-record bursts, and treat a configuration as fixed only if events fall to zero outside the first 10 s after a change.
