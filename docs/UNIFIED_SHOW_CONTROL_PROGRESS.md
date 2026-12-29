# Unified Show Control: progress (branch unified-show-control/usc-1)

| WP | Status |
|----|--------|
| WP0 release 0.1.81 | done (tag v0.1.81, local) |
| WP1 colour core, regions, sync | done, simulated live validation |
| WP5 combined scenes (basic), blackout link | done; coordinated transitions not built |
| WP12 wire validation | done, localhost loopback (`tests/unified-dmx-wire.test.ts`); checklist written, NOT executed |
| WP13 latency | measured in simulation only (~0.4-0.5 s); no compensation |
| WP14 safety | blackout/arming rules done for colour sync; combined flash budget not built |
| WP16 perf | sampling cost test added; no CPU/fps soak yet |
| WP4 musical event bus (beat/bar/phrase) + rules | done: `musicalEvents.ts`, Unified > Musical rules; live-validated at 240 BPM manual tempo (simulated) |
| WP5 coordinated take | done: lighting launches `leadMs` (your entered latency, cap 250) before the picture; with no latency entered it is a plain take |
| WP6, WP7-11, WP15, learn text | not started |

All results are simulated. No physical hardware was driven.
