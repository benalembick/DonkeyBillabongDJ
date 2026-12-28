# VDJ Studio V1 — Baseline record (V1.0)

Collected 2026-12-26 on application 0.1.78 (HEAD `0639b9f`, branch `main`). Tree at start: only `docs/architecture/VDJ_STUDIO_DISCOVERY.md` untracked. No repository-specific agent instruction files (`CLAUDE.md`, `AGENTS.md`) exist.

## 1. Environment

| Item | Value |
|---|---|
| OS | Windows 11 Pro 10.0.26200 |
| CPU | Intel Core Ultra 7 165U, 12 cores / 14 threads |
| RAM | 31 GB |
| GPU | Intel integrated graphics (driver 32.0.101.8991); WebGL2 renders through ANGLE / Direct3D11 on it |
| Display | one internal 1920×1200 at 100 % scale. **No external display.** |
| Runtime | Electron 44.4.5; AudioContext 48 kHz, base latency 10 ms, output latency ≈ 40 ms |
| Not available | macOS machine, Launchpad MK2, Pioneer DDJ-SB, external display |
| Caveat | The user's own app (`electron .`) was running in the background throughout, and so were other background tasks. Numbers are **not** from a quiet machine. |

## 2. Production build and smoke (isolated copy)

The user's app runs from `dist/`, so building in place could disturb it. Both checks were run on a clean `git archive HEAD` copy in the session scratchpad (with `node_modules` junctioned), using the repository's own scripts.

| Check | Result |
|---|---|
| `npm run typecheck` | pass, ≈5 s |
| `npm run build` (vite renderer + remote + esbuild main/preload/stems worker) | pass, ≈6.5 s |
| `npm run smoke` equivalent (`DBDJ_SMOKE_TEST=1 node scripts/run-electron.mjs`, own profile) | pass, exit 0, `errors: []`, ≈32 s. Layout switching preserved engine state; 61 fps (worst frame 17 ms) in all three layouts; Web Audio AudioWorklet backend running at 48 kHz; GPU: canvas, compositing, rasterisation enabled; peak renderer 251 MB |
| After the V1.1 changes (same checks on a copy of the modified tree) | typecheck pass; build pass; smoke pass, `errors: []`, peak renderer 249 MB, 61 fps in all three layouts |

The smoke run does not open VDJ Studio (it does not exist in the UI yet) and cannot play music (no controller, no library). It shows the application still starts, builds and renders with the new `sharedAnalysis`/`vdjAudio` objects constructed.

## 3. Full regression and the two timing tests

| Run | Result |
|---|---|
| Baseline full suite (`npx vitest run`, V0) | 2915 passed, 2 failed, 4 skipped (213 files, 160 s) |
| Failure 1 | `tests/remote-library.test.ts` "handles 100,000 tracks" — **379 ms against a 250 ms budget** |
| Failure 2 | `tests/perf/stem-mix.perf.test.ts` line 60 — `us < 800` (the observed value was truncated from the log; the assertion on line 60 is the one that failed) |
| Isolated, 3 repeats each (this phase) | remote-library: 6/6 passed in 3/3 runs (≈660 ms per file); stem-mix (`--project serial`): 3/3 passed in 3/3 runs (≈5.4 s) |
| Thresholds | unchanged |

Reading: the two tests pass reliably alone and failed only inside the full parallel run that overlapped with a running app and other processes. That is consistent with CPU contention, but one failing full-suite run is **not proof** those budgets cannot catch a real regression. The post-V1.1 full-suite result is in the VD1A report; if either fails again it will be reported separately from VDJ.

### Full suite after V1.1 (VD1A)

2962 passed, **1 failed**, 4 skipped (215 files, 170 s; +47 tests, all new VDJ tests pass). `remote-library` (100,000 tracks) and `perf/stem-mix` **both passed** in this run. The failure was a *different* timing test: `tests/perf/lighting.perf.test.ts` "Phase L5 DJ ↔ lighting integration main-thread budget". It passed 26/26 in 3 of 3 isolated runs (25.6 s, 51.6 s, 25.0 s — the 2× spread shows how loaded the machine was). That file imports only Lighting/Launchpad modules and test helpers, **not** `createApp` or any new VDJ file, so it cannot execute the changed code. Classified as a load-sensitive pre-existing budget test, not a V1.1 regression — but it is a third example of this suite's wall-clock budgets failing intermittently on this shared machine, and a quiet-machine full-suite run is still needed for a clean regression record.

## 4. GPU rendering baseline (throwaway prototype, not in the repository)

Method: Electron page with a raw WebGL2 full-screen fragment shader (6-octave fbm with a polar warp — deliberately a heavy "high-cost preset"), window per scenario, 15 s of frames, first 120 discarded, vsync on. Frame times from `requestAnimationFrame` deltas; process CPU/memory from `app.getAppMetrics()` (4 samples, mean); **GPU 3D-engine utilisation and GPU memory from Windows performance counters** (`GPU Engine(pid_*…engtype_3D)` and `GPU Process Memory`) for the Electron GPU process, sampled once mid-run. "+audio" scenarios also run a four-oscillator Web Audio graph with an analyser read loop.

| Scenario | Frame result | p95 / p99 / max (ms) | App CPU (sum of processes) | GPU 3D | GPU mem | Total working set |
|---|---|---|---|---|---|---|
| 720p ×1 | 60 fps | 16.8 / 16.9 / 17.1 | 2.8 % | 19 % | 50 MB | 599 MB |
| 1080p ×1 | 60 fps | 16.8 / 16.9 / 17.4 | 2.9 % | 36 % | 67 MB | 617 MB |
| 1080p ×2 | 60 fps, both | 17.0 / 17.3 / 18.0 | 3.3 % | 53 % | 140 MB | 808 MB |
| 1080p + 480p | **45–46 fps, p95 56 ms, max 92 ms** | 56 / 72 / 92 | 12.7 % | 41 % | 98 MB | 772 MB |
| 4K (3840×2160) ×1 | 60 fps | 16.8 / 16.9 / 17.6 | 2.8 % | 53 % | 204 MB | 759 MB |
| 720p ×1 + audio | 60 fps | 16.8 / 16.9 / 17.0 | 2.9 % | 20 % | 56 MB | 730 MB |
| 1080p ×1 + audio | 60 fps | 16.8 / 16.9 / 17.0 | 2.9 % | 35 % | 77 MB | 753 MB |
| 1080p ×2 + audio | 60 fps, both | 16.9 / 17.0 / 17.6 | 5.6 % | 50 % | 134 MB | 939 MB |
| 1080p + 480p + audio | 59.5 fps | 16.8 / 16.9–17.0 / **108–113** | 3.8 % | 39 % | 92 MB | 909 MB |

Audio counters in the six audio scenarios: `playbackStats` exposed; **0 underrun events, 0 ms underrun duration** over 14–15 s each. `renderCapacity` not exposed. One analyser read ≈ 0.004 ms.

### Honest reading

- A heavy single-pass shader held 60 fps at 720p, 1080p and a 3840×2160 canvas on an integrated GPU, and two 1080p windows held 60 fps at about 50 % GPU 3D load. This supports the 30/60 fps rendering targets for *one scene*, with limited headroom (GPU is already half used by two 1080p windows).
- **One scenario failed to hold 60 fps** (1080p + 480p without audio: p95 56 ms). The same arrangement held 60 fps in the V0 run and in the "+audio" variant (which had a single 108–113 ms hitch instead). I could not identify the cause; the machine was shared with the running app and other background work. It is recorded as unexplained contention, not hidden. It reinforces that the adaptive-quality and degrade-before-audio design (V1.6) is needed, and that acceptance numbers must be gathered on a quiet machine.
- CPU % from `getAppMetrics` is a coarse average and says little about main-thread jank. GPU utilisation is a single mid-run counter sample per scenario.
- A synthetic shader does **not** show production performance: no layers, post-processing, particles, video textures or real UI/audio/MIDI load were involved. No DJ workload (decks, stems, key lock, library) was running; measuring those with VDJ enabled is V1.7.
- 4K was rendered as a canvas inside a smaller window; it measures rendering cost, not presentation to a 4K display.

## 5. Real-audio check of the new analysis code (Chromium, not the app engine)

The real `SharedAnalysis`, `readSpectrum` and `VisualAudioAdapter` source was bundled into a throwaway page with a real `AudioContext`/`AnalyserNode` and synthetic tones (bass 70 Hz, mid 1.2 kHz, treble 9 kHz), a fake 128 BPM reliable grid, and a Lighting-style pull consumer reading every 25 ms. This validates the analysis code against the real Chromium FFT; it does **not** exercise the application's deck engine.

| Phase | bass | mid | treble | silent | spectrum peak column |
|---|---|---|---|---|---|
| silence | 0.00 | 0.00 | 0.00 | yes | — |
| 70 Hz tone | 0.96 | 0.00 | 0.00 | no | 4 |
| 1.2 kHz tone | 0.00 | 0.97 | 0.00 | no | 37 |
| 9 kHz tone | 0.00 | 0.00 | 0.97 | no | 58 |
| silence again | ≈0 | ≈0 | ≈0 | yes | — |

Shared-analysis counters over ≈8.5 s with VDJ and the Lighting-style consumer running together: 1 subscription, 1 timer, driver ≈ 30 Hz (255 ticks after the drift fix; 197 ticks / ≈23 Hz before it), VDJ deliveries 241, Lighting pulls 341, real tap reads 473 against 241 + 341 = 582 requests (109 served from the shared cache; the 4 ms `readSpectrum` cache removes further analyser copies below that). After `stop()`: 0 subscriptions, driver stopped, `starts` 1 / `stops` 1. Demonstration mode: `live: false`, quality `simulated`, no tap read. A serialised frame measured **1013 bytes** (hard ceiling 2048).

Finding fixed during this check: chained relative `setTimeout`s drifted to ≈23 Hz on Windows when 30 Hz was requested; the driver now schedules against absolute due times (tested with 12 ms-late timers and a long stall).

## 6. Not measured

GPU utilisation under a real DJ workload; audio underruns during a real two-deck set; controller latency; macOS anything; external displays; two-hour soak. These are V1.7 acceptance items or hardware gaps.

---
## V1.2A update — final-tree verification (2026-12-26)
Tree: HEAD `0639b9f` (0.1.78) plus the uncommitted VDJ work listed in `git status` (createApp.ts, `src/audio/analysis/`, `src/vdj/**`, 4 new test files, VDJ docs). Verified from an **isolated copy** (`robocopy`, node_modules junction); the live `dist/` and the user's running app were never touched.

| Check | Previous (VD1A tree) | Now (final tree) | Kind |
|---|---|---|---|
| `npm run typecheck` | pass | pass, 5 s | real |
| isolated `npm run build` | pass 6.5 s | pass, 7 s | real |
| isolated smoke | `errors: []`, 61 fps layouts (built **before** the timer-drift fix) | `errors: []`, `tabErrors: []` | real Electron |
| full `vitest run` | 2962 pass / 1 fail (L5 perf) | **3031 pass / 4 skipped / 0 fail, 217 files, 170 s** | real |

**Smoke frame rate and order effect.** First smoke runs gave 61/61/61 fps for both the clean HEAD copy and the final tree. In all 5 pairs the *second* smoke launched shortly after the first degraded (final tree 30/38/51 and 61/53/46 in its 2 second slots; HEAD copy 36/51/51, 58/45/48 and 61/38/55 in its 3 second slots) regardless of which tree it was, while every first slot was 61/61/61 (5/5, both trees). Conclusion: an order/thermal/GPU-release effect on this machine, **no regression attributable to the VDJ changes**. Smoke should be run once from a cool state.

**Perf-suite flakiness (important).** `tests/perf` is timing-sensitive and the user's app runs concurrently. Repeating the directory:
| Tree | Runs | Result |
|---|---|---|
| final tree | 3 | run 1: 2× stem-mix fail; run 2: L5 "Auto DJ lighting transition… 128 fixtures" fail; run 3: all 96 pass |
| clean HEAD copy | 4 | run 1 all pass; run 2: event 10 000 tracks (1568 > 1500); run 3: event 100 000 tracks + 4-deck stem-mix (12599 > 12000 ms; 4108 > 1600); run 4: recording overhead + read model (4427 > 3000) |
So **different timing tests fail on a different one each run on the clean HEAD copy too**. The L5 failure specifically: it can execute no new code (it imports nothing that imports `createApp`; the only importer of the new modules is `createApp.ts`; the test helpers only mention `createApp` in a comment), it passed 26/26 in 3/3 isolated runs earlier and in the final full run, and failed 1 of 3 directory runs on the final tree and 0 of 4 on HEAD. That is **consistent with load-induced flakiness but not proof**; I did not loosen any threshold, and I cannot rule out a small effect from the extra work the app now does at start-up (none of it runs inside that test). Recommend re-running on a quiet machine with the app closed.

**Direct vs proxy audio-health data** are described in VDJ_AUDIO_HEALTH_DESIGN.md and VDJ_ADAPTIVE_QUALITY.md. In the 30-minute soak the direct underrun counter stayed 0; the proxy registered one start-up stall.
