# VDJ Studio — Visual Engine Benchmarks (V1.2E/F)

Machine: Intel Core Ultra 7 165U, 31 GB, Intel integrated graphics (ANGLE/D3D11), single 1920×1200 display, Windows 11, Electron 44.4.5. **The user's own copy of the app (and its audio) was running throughout**, so every figure is "on a shared machine"; none is a clean-room number. Harness: disposable Electron processes with isolated userData, bundled with esbuild from the real `src/vdj` code (scratch only, not in the repo). No external display, macOS, discrete GPU or DDJ-SB was available.

## 1. Engine on the real Three.js renderer (2.5 s per cell, rAF-paced, one run)
Typical cell: 60 fps, p50 16.7 ms, p95 16.8–17 ms, CPU submit p95 0.4–0.7 ms. Worst cells (shared machine): low/particles 54 fps p95 37 ms; high/shader(16 loops) 54 fps p95 34 ms; standard/shader 57 fps p95 29 ms. CPU submit cost never exceeded 6 ms p95 (the GPU, not JS, is the variable). Single runs of 2.5 s are indicative only.

## 2. Two-window anomaly (V1.0: "1080p + 480p, no audio → 45–46 fps, p95 56 ms")
Interleaved matrix, 8 s windows, shader 16 loops, three repetitions each, `mode=bench` harness:

| Configuration | rep 1 | rep 2 | rep 3 |
|---|---|---|---|
| 1080p alone | 60 fps p95 16.8 | 60 / 16.8 | 60 / 16.8 |
| 1080p with 480p (both visible) | 60 / 16.8 (480p 60 / 16.9) | **43 / 52** (480p **43.8 / 52.7**) | 60 / 16.9 (480p 60 / 16.9) |
| 1080p with 480p hidden | 60 / 16.8 | 60 / 16.9 | 60 / 17.0 |
(The hidden window itself runs at ~1 fps because Chromium throttles hidden windows: it is not a valid second render and is shown only to confirm it does not disturb the first.)

**Finding:** the anomaly reproduced once in six two-window measurements and in neither of the three single-window ones. It is **intermittent, not a deterministic cost of two windows**; when it occurs, *both* windows drop together (≈43 fps, p95 ≈ 52 ms), which points at shared GPU/compositor or system contention rather than at a per-window resource limit. Competing load was not instrumented at that moment, so the cause is **not proven**; it remains an open observation. Consequence for design: do not promise two simultaneous 1080p+ outputs on integrated graphics; the adaptive controller must run per window and assume this can happen.

## 3. Real-audio engine soak (30 minutes)
Chromium `AudioContext` (3 tones through a gain and an analyser at a quiet level) → SharedAnalysis (30 Hz) → VisualAudioAdapter → engine `eng.reactive` at 1280×720, 128 items, rAF-paced; AudioHealthProbe + QualityController live; one sample per minute.
- 107,856 frames in 1800 s = 59.9 fps; per-minute fps 59.3–60; p95 16.8–19.5 ms; p99 ≤ 28.1 ms; worst single frame 94.5 ms (minute 25) — brief spikes appear in ~9 of 30 minutes, consistent with other processes on the shared machine.
- `playbackStats.underrunEvents` = **0** for the whole run (direct counter). One audio-clock stall (proxy) occurred at start-up (page load); the controller reacted once (standard→low, then recovered to standard after its cooldown). No further stalls in 29 minutes.
- JS heap flat at 9.5 MB (Chromium's `performance.memory` is coarse; this shows no large leak but is not a precise leak test).
- SharedAnalysis: 54,000 driver ticks (exactly 30 Hz × 1800 s), 53,751 reads, 249 skipped (0.46 %), 0 consumer errors, clean stop (`driverRunning:false`, 0 subscriptions).
- Limits: synthetic tones not music; no decks/stems/mixing; the app's own audio engine was not the audio source in this run (the user's real app was running separately); 30 minutes not hours.

## 4. Transport (real `MessageChannel`) — see VDJ_RENDERER_CONTRACT.md §4.
## 5. Context loss, create/dispose ×40 — see VDJ_RENDERER_RECOVERY_ACCEPTANCE.md.

---

## VD1C additions (V1.4A)

### Repository-owned Chromium harness
`npm run test:vdj-chromium -- <suite> [--out=file.json] [--timeout=ms] [--shots=dir] [--thumbs=dir] [--part=A..F|all] [--res=WxH] [--only=ids] [--minutes=n] [--windows=json] [--keep]`
Suites: `engine` (25 real-Chromium checks), `presets` (24 screenshots + 24 preset × quality performance cells), `assess` (safety assessment,
about 3.5 minutes), `latency`, `bench` (GPU windows), `soak`. The harness bundles `harness.ts` with esbuild, runs it in an isolated Electron
instance with a temporary user-data directory (never the live app's data), enforces a timeout, and on exit or Ctrl-C terminates **only**
its own child process tree. It samples host CPU (system, GPU process, renderer) every 500 ms. It reports battery state, and reports thermal
state and GPU utilisation as **unavailable** (Electron does not expose them on Windows). It does not touch `main.ts` or the production app.

### Blackout latency (suite `latency`, Intel Core Ultra 7 165U, iGPU, Windows 11, ANGLE/D3D11, 60 Hz, local renderer only)
Stages: operator action → authoritative state change → command published → receiver ack → first black frame rendered → next frame. 40
blackouts per condition (30 for stalled transport). p99 is reported only where n ≥ 100, so it is not reported here.

| Condition | n | state change (median / p95 / max ms) | command → ack (median / p95 / max ms) | **black frame rendered** (median / p95 / max ms) |
|---|---|---|---|---|
| Normal (Spectrum Bars) | 40 | 0 / 0.1 / 0.1 | 0.1 / 0.4 / 0.5 | 10.8 / 20.8 / 37.7 |
| High load (Particle Galaxy, density max) | 40 | 0 / 0.1 / 0.1 | 0.1 / 0.5 / 1.2 | 10.7 / 21.3 / 21.4 |
| Scene switching | 40 | 0 / 0.1 / 0.1 | 0.1 / 0.4 / 0.6 | 11.0 / 23.2 / 23.4 |
| Adaptive quality change | 40 | 0 / 0.1 / 0.1 | 0.2 / 0.8 / 0.9 | 12.1 / 20.1 / 20.6 |
| Stalled transport (receiver slowed) | 30 | 0 / 0 / 0 | 73.3 / 74.8 / 75.7 | 37.9 / 74.1 / 74.4 |
| Context loss | 1 | loss → black state 4 ms; blackout accepted while lost; still black after restore | | |

Uncertainty: ± one display frame (≈ 16.7 ms) for the black-frame stages (the frame is observed from the render loop, not a photodiode);
timers are `performance.now()`. These are **application-side** figures: the pixel reaching a physical audience display, or any display
pipeline latency, is **not measured** and is deferred to V2 (no audience window exists). The stalled-transport median black frame is 38 ms
because the blackout is applied locally before the receiver acknowledges; the acknowledgement itself is the slow stage there. Every sample
in every condition reached a black frame (0 missed). Whether the < 100 ms target holds on a physical output is therefore **unproven**.
The harness's first context-loss check polled synchronously and reported a false failure; it now polls for the asynchronous event.

### Per-preset performance (suite `presets`, final tree)
Every one of the 24 preset × quality cells ran at the 60 fps display cap, p50 16.7 ms, p95 ≤ 16.8 ms, p99 ≤ 17.0 ms, max ≤ 17.8 ms, with 0
missed frames, 0 direct audio underruns and 0 additional clock stalls (see docs/testing/vdj-presets/perf-table.md for every cell). Because
the loop is vsync-capped, this shows each preset **fits within a 60 fps frame on this iGPU**, not how much headroom exists: GPU time per frame
is not measurable here. Neon Tunnel at 1080p coincided with 43 % host CPU from other processes yet kept 60 fps.
Resources per preset: 1 program, 1 geometry, 0 textures. Galaxy particles by quality: 3,000 / 6,000 / 9,000 / 12,000 (default density).

### Intermittent 1080p + 480p slowdown — investigation (open)
Method: 8 interleaved runs of Reactive Plasma (the heaviest), alternating window creation order, plus solo 1080p controls; per run, visibility,
focus, host CPU samples, battery state recorded; 8 s measured after 1.5 s warm-up. Result: **7 of 8 runs held 59.6–60 fps** (both windows,
either order, solo); **run 8 dropped both windows together to 13.3 / 14.4 fps (p95 154 ms)**. In that run system CPU was 44–59 % at start and
≈ 30 % during the measurement (vs ≈ 15–18 % in the normal runs), while the GPU process and renderer CPU shares stayed ≈ 1 %. Windows were
visible in all runs; focus alternated and did not predict the drop; battery power was not in use; thermal state and GPU utilisation are not
available. Findings: the drop affects both windows at once (a shared resource, not one window's cost), is not explained by our processes'
CPU, and coincided with elevated external system load (the operator's own application was running). It is **not reproducible on demand and
remains unexplained**; the data are consistent with contention on the shared iGPU/compositor but do not prove it. No code change was made for it.
