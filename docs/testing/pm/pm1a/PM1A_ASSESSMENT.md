# PM1a feasibility assessment: checkpoint PM-C1a

Date: 2026-12-30. Code tested: local `main` `e6f9d72` plus uncommitted WP19 (0.1.87). Repository reconciliation, architecture, roadmap and traceability: `docs/architecture/PROJECTION_MAPPING_PM0_SUPPLEMENT.md`. Raw data: `results/`.

## Recommendation

**Proceed to PM1 with amendments, after a short projector/second-display addendum.** Rendering is comfortably feasible on this PC. Two things are not yet safe or proven: heavy GPU load can break up DJ audio when key lock is on, and nothing has been tested on a second physical display.

## What was and was not tested

| Kind | Covered |
|---|---|
| Real hardware | This PC's GPU, CPU and audio device; one internal 1920x1200 panel |
| Simulated | All "projector" and "audience" outputs (960x540 windows with 720p/1080p/4K backing), display removal, renderer crash |
| Not tested | Physical projector, second monitor, mixed refresh rates, display reconnection by cable, fullscreen placement, macOS, audible listening, a second GPU (none fitted) |

"Projection" in the audio tests is the harness running as a **separate application** beside the DJ app. The proposed in-app projection renderer does not exist yet.

## 1. Hardware inventory

| Item | Value |
|---|---|
| OS | Windows 11 Pro 10.0.26200 |
| CPU / RAM | Core Ultra 7 165U, 12 cores / 14 threads; 31.1 GB |
| GPU | Intel Graphics (integrated, 0x7D45), driver 32.0.101.8991. No dedicated GPU; video memory is shared system memory |
| Electron | 44.4.5 |
| Graphics APIs | WebGL2 on Direct3D 11 (16384 max texture), WebGPU available, WebCodecs, shared-texture API |
| Display | Internal 1920x1200, 60 Hz, 100% scaling |
| Physical video ports | Not determined. DisplayLink adapters are installed as devices with nothing attached |
| Audio | Realtek speakers and microphone array, Intel Smart Sound, a USB audio device |
| MIDI | UMX25. No DDJ-SB or Launchpad connected |
| Disk / power | 22 GB free; on mains |

Both the app and the harness necessarily used the integrated GPU.

## 2. Rendering benchmarks

10 s per configuration after warm-up. "Mapped" = 12 perspective and mesh-warped, masked surfaces with an edge-blend ramp. GPU % is the Windows 3D-engine counter.

| Configuration | Result (all workloads unless stated) | Peak GPU % | CPU % of one core |
|---|---|---|---|
| 720p30 / 720p60 | Full rate, 0 late frames | 17 | 14-36 |
| 1080p30 / 1080p60 | Full rate, 0 late | 33 | 15-34 |
| Dual 1080p30 | Full rate, 0 late | 31 | 23-35 |
| Dual 1080p60 | Full rate, 0 late | 73 (mapped shader) | 37-55 |
| 4K30 | Full rate, 0 late | 62 | 16-22 |
| 4K60 | Video and shader full rate. **Mapped shader 50.1 fps (p99 150 ms); mapped video 53.1 fps (62 late of 543)** | 99 | 25-52 |

Workloads: solid and moving pattern (1080p60 only), video (1080p H.264 test clip), generative shader, mapped shader, mapped video. Median frame time was the interval target (33.3 or 16.7 ms); p95/p99 within 0.2 ms of it except the two 4K60 failures. Harness shader compile 4-20 ms; these shaders are far simpler than the app's, so first-use compile stalls are not assessed.

**10-minute soak, dual 1080p60 mapped video:** 9 minutes at 60 fps with 0 late frames; minute 3 fell to 57.8 fps (90 late, one 120 ms gap), cause unknown. CPU 55-67%, working set 754 to 795 MB and level, GPU memory 236 to 267 MB and level, GPU about 30%.

## 3. Frame transport comparison (1080p60 mapped source)

| Approach | Delivered | Latency p50 / p99 | CPU % | GPU % | Notes |
|---|---|---|---|---|---|
| Render only (reference) | 60 | - | 23 | 25 | |
| **A** current audience method: state messages, consumer re-renders | 60 | 0.4 / 0.9 ms | 46 | 46 | No pixels move; draws everything twice |
| **B1** one renderer, GPU canvas copy to 1 / 2 windows | 60 | same task | 40 / 50 | 32 / 35 | Copy call 0.1-0.2 ms |
| **B2** ImageBitmap to another process | 60 | 1.0 / 1.4 ms | 61 | 35 | |
| **C** shared GPU texture to 1 / 2 processes | 60 | 2.4 / 2.8 ms (2.6 / 3.0) | 74 / 98 | 39 / 45 | Needs offscreen source; 1 of 603 frames skipped |
| **D** raw pixel readback | **25** | 32 / 44 ms | 116 | 30 | Readback p95 13.5 ms; rejected |

Image integrity was checked by frame number only (no mismatches in B1; numbers decoded correctly in C). Colour accuracy was not measured. C logged an "unreleased texture" warning from frames painted before the harness attached its listener.

## 4. Multi-output consistency

| Level | Finding |
|---|---|
| Rendering | B1: both outputs are copied from the same frame in the same task |
| Transport | C to two processes: same frame numbers, p95 difference 0.2 ms |
| Window presentation | Independent renderers on one panel: animation callbacks within 0.1 ms (p95), but each keeps its own frame count (9 apart here), so content needs a shared clock. B1 timestamps measure submission, not display |
| Physical refresh | **Not testable with one display.** No genlock or frame lock is claimed |

## 5. Audio baseline and regression

Setup: isolated build of the local code, throwaway profile, a 7-minute synthetic track, two decks (plus single-deck DJ-only and dual-projection cases), crossfader sweeping, tempo changes, echo toggling. 8 s settle, 30 s measured, two rounds in opposite order, then a key-lock-on confirmation of four rounds. Figures are Chromium underrun events; nobody listened.

| Scenario | Key lock off | Key lock on | App main-thread long tasks per 30 s |
|---|---|---|---|
| A DJ only (incl. single deck) | 0 of 4 runs | **0 of 8** | none |
| B existing VDJ Program | 0 of 2 | 0 of 2 | none |
| C single 1080p projection | 0 of 2 | 0 of 2 | 0-2.0 s |
| D dual 1080p (incl. single deck) | 0 of 4 | **1 of 8** (154 events) | 0-9.6 s |
| E dual + Virtual Stage | 0 of 2 | 0 of 2 | 0-1.6 s |
| F dual + VDJ + colour sync | 0 of 2 | 0 of 2 | 0-4.4 s |
| G dual + VDJ audience + Stage + sync | 1 of 2 (1 event) | **1 of 2** (158) | 0-9.7 s |
| H GPU saturation + VDJ audience | 0 of 2 | **6 of 6** (26-70) | 0.2-1.9 s |
| I display removed/re-added | 0 of 2 | 0 of 2 | none |
| J renderer crash/restart | 0 of 2 | 0 of 2 | none |

* **Saturation with key lock on reproducibly interrupts audio** (about 0.3-0.7 s of missed audio per 30 s).
* DJ-only never underran here, so projection load adds risk that was not present in these baseline runs. Earlier project reports did see underruns without visuals, so the baseline is not guaranteed clean.
* Projection load in a separate application stalled the DJ app's main thread. Totals were mostly in key-lock-off runs; the reason is unknown. This affects UI and controller response even when audio survives.
* Colour sync drove 4 dry fixtures in all F runs and 2 of 4 G runs; in the other 2 it drove none, unexplained. Lighting was never armed.
* In J round 2 the restarted audience stayed black, so that round shows audio safety during crashes but not picture recovery.
* Not covered: GC timing, GPU counters during audio runs, stems, real music, the new Performance Keys stretch voices.

No audio fix was made.

## 6. GPU overload and recovery

Saturation (4K, very heavy shader) ran at 15-18 fps with p95 frames of 217-300 ms; no context loss. There is currently nothing that limits a projection workload, so the governor in the supplement (section 5) is required.

| Failure | Result |
|---|---|
| Forced context loss | Restored; 808 ms including an 800 ms forced outage |
| Output window closed | Source continued at 60 fps |
| Renderer crash | Detected. **The 2 output windows stayed open**; the main process must close or black them |
| Cold restart, renderer and 2 outputs | 1.07 s to first frame |
| App audience display removed / re-added (simulated) | Recovers, latched black until Restore |

## 7. Physical projector acceptance register

| ID | Test | Status |
|---|---|---|
| PH-01 | Display enumeration and identification | Pending: no projector |
| PH-02 | Fullscreen output, operator display unaffected | Pending |
| PH-03 | Calibration grid, colour bars, frame timing pattern | Pending |
| PH-04 | Perspective transform on a surface | Pending |
| PH-05 | Blackout and resume | Pending |
| PH-06 | Cable disconnect and reconnect | Pending |
| PH-07 | Output survives switching workspace | Pending (window-level behaviour passes simulated) |
| PH-08 | DJ audio during projection | Pending |

To run these: connect the projector to a **native** HDMI port (not through a DisplayLink dock), press Win+P, choose **Extend**, then tell me. I will ask before opening anything on it.

## 8. Application size

| Release | Windows installer (MiB) | macOS dmg (MiB) |
|---|---|---|
| 0.1.2 | 107.1 | 218.9 |
| 0.1.17 | 152.6 | 274.8 |
| 0.1.61 | 166.0 | 290.5 |
| 0.1.79 | 187.5 | 313.5 |
| **0.1.82** | **940.6** | **1,087.1** |
| 0.1.83 / 0.1.84 | 157.7 | 280 |

| Installed, Windows | 0.1.61 (on this PC) | 0.1.87 local packaged build |
|---|---|---|
| Total | 635.5 | **552.3** |
| `app.asar` | 125.7 | 42.9 |
| Unpacked native | - | 142.0 (ffmpeg 77.4, ONNX Runtime about 64, Windows x64 only) |
| Electron runtime and locales | - | 367.4 (executable 234.7, locales 48.3) |

* 0.1.61's archive contains `.tmp` (49.8), `src`, `docs` and `tests`. The 0.1.87 build contains no development files (`release-size-report.mjs` agrees).
* The changelog records the archive falling from 1,718 MB to 44 MB when those folders were excluded. This is **very probably** the cause of the earlier 830 MB to 1.66 GB rise, but I could not match those two figures to a specific artefact.
* In the archive: `dist` 13.6, three.js 11.1, react-dom 7.7. Largest renderer chunk 4.8.
* macOS installed size not measured.
* **Estimate** for projection: under 2 MiB of code and small assets, since it needs no new dependency. **Proposed budget:** warn above +10 MiB installed per phase, +30 MiB across the programme; show-pack media as optional downloads.

## 9. Risks

| ID | Severity | Risk | Mitigation |
|---|---|---|---|
| R1 | High | GPU saturation with key lock breaks audio | GPU budget and governor before any output |
| R2 | High | Projection load stalls the DJ app main thread | Long-task trigger in governor; re-measure in-app |
| R3 | High | Second display, fullscreen and projector untested | Addendum below |
| R4 | High | In-app projection renderer shares the app's GPU process; untested | First PM1 gate |
| R5 | Medium | Underruns at ordinary dual load (2 of 16 key-lock runs) | Repeat testing with projection on and off |
| R6 | Medium | 4K60 mapped not sustained | Do not claim it on this hardware |
| R7 | Medium | Crash leaves output windows open | Main-process cleanup |
| R8 | Medium | Soak minute 3 drop unexplained | Longer soak in PM1 |
| R9 | Medium | **Existing defect PM-D01:** starting VDJ audience output while the visual engine is closed (operator on another tab) reports "active", draws nothing and shows no notice | Fix in PM1 Program routing |
| R10 | Low | Package growth regression | Keep the size report in release steps |

PM-D01 detail: output already running **does** survive leaving the VDJ tab. After returning, the engine starts blacked out by design until **Restore visuals** is pressed.

## 10. Proposed performance targets for this PC

1080p60 on one and two outputs; fall back to 30 fps under pressure; sustained projection GPU use at or below 60%; p99 frame time at or below 1.5 times the interval; zero underruns attributable to projection over repeated 10-minute runs with key lock on; no app long task over 100 ms caused by projection.

## 11. Proposed PM1 scope

1. **Gate:** in-app projection renderer, one physical second display, audio tests with key lock. Stop if it fails.
2. Versioned project model, one quadrilateral surface with corner warp, one output.
3. Explicit start, preview, live, blackout, stop; never opens on the primary display by itself; default after restart is off.
4. Basic VDJ Program routing by ImageBitmap; fix PM-D01 on that path.
5. Audio protection: GPU budget, governor, degradation order, diagnostics.
6. Calibration grid, colour bars, identification; persistent status and blackout indicator.

## 12. Structured self-review (not independent)

* **Feasibility:** good for 1080p; evidence is simulated outputs on one panel.
* **Audio:** the strongest finding (H) repeats; rarer events are too few to give a rate. Runs are 30 s.
* **GPU resources:** stable over 10 minutes only.
* **Synchronisation:** software levels only.
* **Cross-platform:** nothing run on macOS; transport results may differ there.
* **Integration:** harness does not exercise the real compositor or media pipeline.
* **Security:** recommendations keep every existing prohibition; no protocol change.
* **Hardware readiness:** not ready; no projector tests.

No critical findings; four High (R1-R4).

## 13. Checkpoint record

**Passed:** GPU capability; 720p and 1080p single and dual at 30/60; 4K30; GPU transports A, B1, B2, C; context-loss recovery; audio under ordinary load in most runs.
**Failed:** 4K60 mapped; audio under GPU saturation with key lock; raw readback transport.
**Could not test:** everything in section 7, refresh synchronisation, macOS.

**Repository status:** production code unchanged by this work. The working tree holds the same 13 modified and WP19 untracked files as before, plus new `docs/testing/pm/` and `docs/architecture/PROJECTION_MAPPING_PM0_SUPPLEMENT.md`. No version change, commit, push, tag or release. The production `dist/` was not rebuilt; builds were made in a temporary copy.

**Decisions made without explicit guidance:** used the local tree for testing; ran load as a separate application; kept shared texture out of PM1; added a confirmation round and a soak; used quiet synthetic audio and four dry, unarmed fixtures.

**Outstanding blockers:** projector or second display; the original PM0 report and the rest of the master programme are not in the repository.

**Decisions needed from you**

1. Accept the local working tree (0.1.87 + WP19) as the baseline?
2. Can you connect a projector or second monitor for the addendum?
3. Accept the amendments: audio governor before first output, and ImageBitmap Program routing?
4. After the addendum, approve PM1?

PM1 has not been started.
