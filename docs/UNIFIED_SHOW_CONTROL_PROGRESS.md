# Unified Show Control: progress (branch unified-show-control/usc-1, version 0.1.81)

**Every result below is SIMULATED** (isolated build, simulated fixtures / Virtual Stage / localhost loopback). No physical
DMX hardware, no macOS and no real network was exercised. Output was never armed by any test.
Physical acceptance = `docs/testing/usc/HARDWARE_VALIDATION_CHECKLIST.md` (all items PENDING).

| # | Work package | Status | How it was exercised |
|---|---|---|---|
| WP0 | Release 0.1.81 | done (tag v0.1.81, local) | - |
| 1 | Combined safety + ownership | done | unit (flash budget, stale feed, 3-strike transport stop, blackout ownership, lasers excluded) + live blackout linking |
| 2 | Unified Show Designer | done | unit (clip kinds, validation, runner, chase, trim/split/snap); opened live (screenshot, export/import buttons) but individual clips, trim handles and live runs were NOT driven in the real UI; lighting clips follow rehearsal rules in unit tests |
| 3 | Virtual Stage Program screens | done | unit (layout/crop/fit) + live 3D (injected frame, orientation correct) + staleness notice. Real frames only while VDJ Studio preview runs |
| 4 | Bidirectional sync | done | unit + live; exclusive direction, manual override, relink, dim-only intensity |
| 5 | Launchpad MK2 profile | done | unit (profile, actions, indicator-only `armed`); no Launchpad hardware |
| 6 | Intelligent automation | done | unit (ranking, limiter, hold, manual pause) + 150 s/240 s live soak with rules + automatic mode |
| 7 | Physical DMX readiness | built, NOT run on hardware | readiness checks, wizard, region test pattern, latency report + bounded compensation, golden Art-Net/sACN/Enttec frames + localhost UDP loopback; checklist updated |
| 8 | Portable show packages | done | unit (container, traversal, checksum, fresh-profile import with the original media deleted) + live export/import through the real main process |
| 9 | Final performance + regression | done (see below) | |

## Acceptance gaps named by the user
| Gap | Result |
|---|---|
| Live coordinated TAKE with non-zero lead | PASS (simulated): 90 ms entered, Art-Net universe configured but disarmed; lighting launched, picture followed 95-100 ms later (measured in the page); with 0 ms the two are the same tick. `docs/testing/usc/unified/unified_pack_live.json` |
| Pointer-driven region editing | PASS: real CDP mouse events dragged a region (+0.101 of width for a +10% drag) and its corner handle (width 0.333 → 0.272); persisted to storage. Needs the region scrolled into view (the first attempt failed only because the overlay was off screen) |
| Beats-per-bar / bars-per-phrase configurable; counted vs detected | done (grid 2-12 / 1-16; documented and labelled "counted") |
| One action per second limit | replaced by `ActionLimiter` (gap = max(250 ms, min(2 s, one beat)), ≤ 6 per 10 s) |

## Performance and soak (live, isolated build, two decks playing, VDJ preview open, 60 fps target)
| Phase | App CPU (% of one core) | Working set | VDJ preview fps | Underruns / clock stalls |
|---|---|---|---|---|
| Baseline (Unified idle) | 77.0 | 1441 MB | 60.05 | 0 / 0 |
| Loaded: sync 12 Hz, 6 regions, 12 fixtures, rules on, automation automatic | 81.4 | 1517 MB | 60.05 | 0 / 0 |
| 150 s soak, periodic blackout/restore | 83.1 | 1500 MB (steady) | 60.01 | 0 / 0 |

Reading: Unified adds about 4-6% of one core, no fps loss, no audio underruns, memory flat across the soak (JS heap 104 MB throughout; the first 240 s run is kept as `unified_soak_run1_no_tempo.json`, where rules idled for lack of a tempo and CPU was 83% loaded vs 90% baseline, i.e. within run-to-run noise). The shorter second run had rules firing on a 124 BPM manual tempo.
Timeline cost: a 2-hour show with 420 lighting clips ticks in microseconds (`tests/perf/unified-sync.perf.test.ts`).
Not exercised live together: a running Show Designer timeline plus a retained 3D Virtual Stage texture (the stage and the VDJ preview are on different pages and cannot both render at once). Each is covered separately (timeline in unit/perf; 3D texture with an injected frame).

## Full regression
See the final report in the conversation and `docs/testing/usc/unified/` for raw evidence. Known load-sensitive tests that pass alone: `tests/converter.test.ts`, `tests/perf/smart-query.perf.test.ts`, `tests/perf/stem-mix.perf`, `tests/perf/lighting.perf.test.ts`.

## Limitations (honest list)
- No hardware, macOS or network testing. Latency in simulation is ~0.4-0.5 s for colour sync (12 Hz sampling + smoothing); real latency is for you to measure (checklist C).
- Program texture needs the VDJ Studio preview running; the inspector says when it has paused.
- Imported combined scenes may need their lighting scene re-picked (lighting scenes go into free pads); rules are not packaged.
- Show Designer has no automated pointer test for trim handles in the live UI (covered by unit tests of `resizeClip`).
