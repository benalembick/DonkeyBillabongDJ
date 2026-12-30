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

## Runtime baseline (LUX-01A, partial)

Isolated profile built from `e6f9d72`, real audio device at master 0, simulated rig of 9 fixtures, disarmed. The
user's app and another automated Electron were also running. About 45 s per scenario. The run was stopped by the
owner's decision to skip the rest: **the 30-minute soak and any scenario not listed below were not measured.**

| Scenario | Underruns | Clock stalls | fps | Frame p95 ms | Long tasks / max | JS heap MB | CPU renderer / GPU (of one core) | System CPU % |
|---|---|---|---|---|---|---|---|---|
| 01 idle, decks page | 0 | 0 | 60 | 17 | 0 / 0 ms | 24 | 39% / 37% | 18 |
| 02 two decks, keylock off | 118 | 2 | 51 | 36 | 74 / 116 ms | 26 | 87% / 73% | 50 |
| 03 two decks, keylock on | 0 | 0 | 60 | 17 | 0 / 0 ms | 24 | 58% / 71% | 29 |
| 04 + Lighting console, sound-to-light on | 0 | 0 | 32 | 67 | 898 / 85 ms | 66 | 67% / 109% | 24 |
| 05 + Virtual Stage tab | 0 | 0 | 60 | 17 | 0 / 0 ms | 48 | 52% / 32% | 19 |

**Do not use rows 02 and 04 as a baseline.** They show 118 audio underruns (02) and 898 long tasks (04). A short
pass of about 7 s per scenario minutes earlier showed neither in the same scenarios, and system CPU was 50% during 02
against 25% then, which points to outside load. This is unconfirmed: **repeat both, with nothing else running, before
LUX-13**, because audio underruns with two decks playing would matter whatever the redesign does. The short pass also
saw about 39 fps and repeated long tasks with the floating stage window open.

Workspace switch (click to second frame), all tabs: 74 to 193 ms. Tabs had been visited before, so these
are not cold-load figures.

## Not measured

The 30-minute soak, DMX timing jitter on a real interface, MIDI latency (MIDI was denied to the isolated app),
detached stage window on a second display and projection mapping (not in the measured commit). GPU counters and
system CPU include other programs.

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
