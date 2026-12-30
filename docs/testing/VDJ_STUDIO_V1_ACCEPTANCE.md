# VDJ Studio V1 — Acceptance record at VD1B (V1.2 + V1.3)

Legend: **Pass** (verified as stated) · **Partial** · **Not tested** · **Deferred** (needs hardware/phase not authorised) · **Fail**.

## Automated
| Item | Status | Evidence |
|---|---|---|
| Typecheck | Pass | `npm run typecheck` 5 s |
| Full unit/integration suite | Pass | 217 files, 3031 pass, 4 skipped, 0 fail (170 s) with the user's app running |
| Perf-suite timing tests | **Flaky on this machine, also on clean HEAD** | see VDJ_STUDIO_V1_BASELINE.md; thresholds untouched |
| New tests | Pass | vdj-shared-analysis 20, vdj-audio 26, vdj-safety 23, vdj-engine 45 (re-run after fix) |
| Isolated production build + smoke on final tree | Pass | `errors: []`, `tabErrors: []` |

## V1.2 Engine
| Item | Status | Notes |
|---|---|---|
| Lifecycle state machine, illegal transitions refused, idempotent dispose | Pass | unit |
| Scheduler bounded dt, discontinuity, non-monotonic time | Pass | unit |
| Resource tracking and cleanup | Pass | unit (50 cycles) + real WebGL 40 cycles, no context-limit failures |
| Engineering scenes bounded and deterministic | Pass | unit; real renderer drew all five levels |
| Three.js adapter on real WebGL | Pass (Windows/Intel/ANGLE only) | harness; no other GPU/OS |
| Render contract + validation | Pass | unit |
| Transport: credit window, latest-wins, ordering, duplicates, sessions | Pass | unit + real MessageChannel (963/1100 replaced under a stalled receiver, never > 2 in flight) |
| Reliable control: ack, retransmit, idempotence, retry budget | Pass | unit + real (20 acks, max 0.8 ms) |
| Heartbeat watchdog + failsafe, no auto-restore | Pass | unit |
| Clock sync | Partial | offset/RTT computed (same-process ≈ 0); cross-process/remote untested |
| Adaptive quality + audio-health policy | Pass (logic, 30-min real-audio soak) | one start-up stall handled; no further events |
| Audio-health on macOS | Not tested | no hardware |
| GPU detector/classifier | Pass (this GPU only) | classified Standard (inferred); benchmark-measured class not productised |
| Benchmark mode | Partial | scratch harness only |
| Calibration sequences | Partial | data + tests; no UI |
| Failure injection | Pass for context loss / init / render exceptions / control loss; **Not tested**: GPU process kill, sleep/wake, display unplug |
| Settings document | Pass | unit; not wired to the app |
| Diagnostic UI | **Not started** | low priority per instructions |

## V1.3 Safety
| Item | Status | Notes |
|---|---|---|
| Standards verified from primary sources | Pass | WCAG 2.2 + Understanding, ITU-R BT.1702-3 PDF; SC 2.3.2/2.3.3 summary only |
| Policy layers, profiles, global ceilings, custom can only tighten | Pass | unit |
| FlashGovernor against hostile 10 Hz drive | Pass | verified with the assessor |
| Blackout rules (start black, idempotent, operator-only restore, stale id, session) | Pass | unit; end-to-end through transport |
| Blackout latency | Partial | state change is synchronous; measured in real harness as ≤ ~160 ms to observed `blackout=true` after a context-loss event (sampling granularity), display latency not measured |
| Assessment harness | Pass for implemented checks | fixtures; patterns **unsupported** |
| "Safe" claims | None made | tested: result never contains status "safe" |
| Physical/display luminance, projectors, LED walls | Not tested | |

## Hardware matrix
| Target | Status |
|---|---|
| Windows + Intel iGPU, single display | Tested (partial; shared machine) |
| macOS / Apple silicon | Not tested |
| Discrete NVIDIA/AMD | Not tested |
| External monitor / projector / LED wall | Deferred (no production external window authorised) |
| DDJ-SB / Launchpad | Not tested; unaffected (no controller code changed) |
| Distributed desktop (second machine) | Not tested; protocol untouched |

---

## VD1C acceptance evidence (preset foundation)
| Item | Evidence |
|---|---|
| Typecheck | `npm run typecheck` clean |
| Focused tests | `tests/vdj-presets.test.ts` 38 pass (palette, registry, mappings, runtime/engine, user variants, randomise, settings) |
| Full regression | 218 files, 3069 passed, 4 skipped, 0 failed (VD1B baseline 3031) |
| Real Chromium | `engine` 25/25; `presets` 3/3 (24 screenshots, 24 perf cells, 0 underruns); `latency` 6/6; `assess` ran 1,194 configurations |
| Safety assessment | 1,181 not failed, 13 failed (parameter-extreme corner under hostile audio), 1 requires-review; see VDJ_FACTORY_PRESET_ASSESSMENT.md |
| Not done | physical display, hardware/DDJ-SB, real music assessment, 2-hour soak (belongs to VD1), production integration |

---

## VD1D acceptance — testable VDJ Studio inside the application

| Check | Evidence | Status |
|---|---|---|
| Navigation entry opens the workspace in the real Electron app | CDP-driven throwaway Electron on an isolated production build; screenshots in `docs/testing/vdj-ui/` | Done (isolated copy) |
| Real WebGL rendering at ~60 fps, p95 ≈ 17 ms | status line in the same run (software/hardware as the machine reports) | Done |
| Starts blacked out; Restore explicit; B key and button blackout; latched across preset change | `tests/vdj-studio.test.ts`, CDP run | Done |
| Restricted variations visibly locked with reason (Standard: Tunnel Hexagonal/Circular/Deep Space) | CDP run, `tests/vdj-guard.test.ts` | Done |
| Preset really changes under a restrictive profile (regression found and fixed in VD1D) | `tests/vdj-studio.test.ts` | Done |
| Demonstration source labelled SIMULATED; Master source shows LIVE with a playing track | CDP run | Done (BPM "—": no beat grid in that test) |
| Opening/closing does not interrupt playback; resources released on close | deck position advanced ≈ 35 s across open/close; `tests/vdj-studio.test.ts` lifecycle tests | Done |
| Settings persist across restarts | second CDP run re-read stored source/profile | Done |
| True system full screen | refused in the throwaway Electron (permission handler); enlarged-preview fallback verified | **Open: needs a check in the user's real app** |
| Real music through DDJ-SB / real displays / projector | not run | Open |
| Full vitest | 220 files, 3093 passed, 4 skipped, 0 failed | Done |
| Harness `engine` 25/25, `latency` 6/6 (black frame median 39 ms on stalled transport, p95 75 ms) | harness | Done |

---

## Appendix – CV1 verification (2026-12-27)

* Typecheck clean; full Vitest 221 files: 3102 passed, 4 skipped; one timing test (`tests/perf/smart-query.perf.test.ts`, 10 000-track text search 268 ms vs 250 ms budget) failed while the Chromium harness and the user's own app were running and passed alone (unrelated, reported separately).
* New `tests/vdj-classic.test.ts` (presets, parameter ids/ranges/envelope, bounded finite draw programs at two quality levels under hostile audio, caution/restricted semantics); updated guard/studio/preset tests for the new availability semantics and 39 variations.
* Chromium harness: `engine` 31/31, `latency` 6/6 (blackout latency unchanged), `presets` 3/3 (all 39 screenshots, 36 preset×quality cells, no audio underruns), `assess` for the new presets: see the assessment appendix.
* Isolated production build + real Electron (throwaway copy, CDP): workspace loads, Classic Visualizers section shown first, all 15 looks selectable and rendering with live audio from a playing deck, Neon Tunnel Hexagonal selectable under Standard with no restriction text, Controls show grouped sections, blackout via B and Restore work, playback position advanced throughout, no console/page errors. Screenshots: `docs/testing/vdj-ui/cv1/`.
* Real-renderer frame rate in the throwaway app (Auto quality, 1280×720 class, another instance of the app running on the same machine): Liquid Light and Harmonic Ribbons 60 fps p95 17–19 ms; Magnetic Universe 60 fps when idle but 36–49 fps (p95 40–50 ms) on Solar Storm and during the first minute after start-up; Auto quality reduces the level when needed. The harness matrix (no other load) shows 60 fps for all three at all four quality levels except Liquid Light at 854×480/1280×720 (49/45 fps, p95 37–53 ms) while the host was busy (system CPU 42–51 %).
* Audio protection: in the first two throwaway runs, with decks loading and the user's own app running, Auto quality held visuals black once ("held black to protect audio") after sustained frame times above 100 ms; this is the designed audio-first behaviour. It was not reproduced in the steady-state runs.
