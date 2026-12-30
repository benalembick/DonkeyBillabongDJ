# Performance baseline

Machine: Intel Core Ultra 7 165U, 31 GB, Intel Graphics, Windows 11, Node 24.15. Measured 2026-12-30 with the
user's app instances also running, so treat timings as indicative.

## Measured (simulated output, Node, no renderer)

| Scenario | Cost |
|---|---|
| 40 Hz output tick, 64 fixtures, 2 universes | 105 µs (0.42% of 25 ms) |
| Effects tick, 128 fixtures | 344 µs |
| Analysis + 6 mappings + Director, 128 fixtures | 542 µs |
| 64-track show, 128 fixtures | 443 µs |
| Auto DJ transition of two 64-track shows with triggers | 1.4 ms (5.8%) |
| Colour sync sampling, 12 regions | 0.23 ms average, 0.85 ms vibrant |
| Virtual Stage logical snapshot, 64 fixtures | 396 µs |
| Launchpad LED frames | 0.17 to 1.1 ms |

All existing budgets passed, including the key lock test file.

## Build size

Renderer 13.2 MB without maps; main chunk 5,025 kB (1,566 kB gzip). Lighting is in the main chunk except Laser
Studio and the 3D viewport. Last installer 176.4 MB (2026-12-20).

## Not measured

Audio underruns and callback timing, main-thread long tasks, CPU/GPU load, renderer frame rates, memory, DMX timing
jitter on a real interface, MIDI latency, workspace switch time, and every concurrent scenario (key lock on/off,
VDJ Studio, stage, Keys, pixel animation, show playback, detached windows, mapping). These need the running app on a
frozen build with nothing else running. GPU figures taken now would include other sessions.

**Proposed first task after approval (before any LUX-02 change):** build the starting commit in a worktree, run an
isolated profile with simulated output, and record those scenarios as the "before" figures, using the in-app audio
report (`src/ui/audioReport.ts`), lighting timing diagnostics (`src/lighting/timing`) and CDP performance traces.

## Proposed acceptance thresholds

| Measure | Threshold |
|---|---|
| Audio underruns in any baseline scenario, and in a 30-minute soak | no increase over baseline; target 0 |
| Existing tests and perf budgets | all pass |
| Lighting tick p95, DMX refresh | within 10% of baseline |
| Workspace switch | ≤200 ms warm, ≤600 ms first lazy load |
| Renderer long tasks >50 ms during playback | none added by Lighting UI |
| Refresh rates | meters and DMX ≤30 Hz, dashboard ≤10 Hz, hidden workspaces 0 Hz |
| WebGL contexts from Lighting | one stage viewport plus the optional floating window, as today |
| Main chunk gzip | not larger than baseline; lazy-load workspaces |
| Installer | ≤2 MB growth |
| Memory after 30 minutes of navigation | no upward trend; ≤+50 MB over baseline |
