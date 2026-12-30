# Unified Show Control: progress (branch unified-show-control/usc-1, version 0.1.82)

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

## Integration & Hardware Acceptance (IHA-00 to IHA-16), 0.1.82

All results are SIMULATED (simulated fixtures, Art-Net to localhost, never armed, simulated audience display, isolated Electron build). No physical DMX gear, real lighting network or macOS machine was used.

| IHA | Status | Notes |
|---|---|---|
| 00 baseline | Complete | 266 files / 3664 tests baseline; 271 files / 3693 tests (+4 skipped) at release |
| 01 persistent Program | Complete (live-tested) | retainers, same engine across tabs, released when unused; iha1_live 17/17 with and without audience output |
| 02 Virtual Stage live | Complete (live-tested, simulated display) | real visualiser and real video on the wall while on Lighting; multiple screens share one feed |
| 03 simultaneous execution | Complete (live-tested) | 15-minute soak: timeline + rules + automation + colour sync + Virtual Stage + audience + 2 decks |
| 04 package remap | Complete (unit-tested) | fresh-profile import through the real main process not run |
| 05 Show Designer | Complete (live-tested, real pointer/keyboard) | iha5_live all pass |
| 06 Event Sets | Complete (live-tested) | iha6_live 13/13 |
| 07 colour profiles / timing | Complete (unit-tested) | measured vs estimated separated |
| 08 DMX wizard | Implemented, unit-tested | physical stages NOT RUN |
| 09 fixture diagnostics / identify | Implemented, unit-tested | physical NOT RUN |
| 10 latency calibration | Implemented, unit-tested | software method is simulated only |
| 11 Launchpad diagnostics | Implemented, unit-tested (isolation) | physical NOT RUN |
| 12 acceptance register | Complete | seeded from checklist; physical statuses need an operator name |
| 13 safety / failure injection | Partial | unit-tested: stale release, repeated send failure, renderer failure while retained, invalid dependencies, blackout over everything. Live failure injection not run |
| 14 extended performance | Partial | 15-minute combined soak done; four-deck, key-lock, stems, Mini DJ, detached preview, repeated open/close not measured |
| 15 platform | Static review + macOS checklist only | macOS NOT tested |
| 16 docs / release | Complete | user guide (19 topics), architecture, checklist, changelog |

### 15-minute combined soak (docs/testing/usc/iha/iha_soak.json, simulated, this development machine)
- Loaded minutes (15): CPU median 151 %, p95 160 %, max 160 % of one core (about 122 % baseline with the video visualiser and two decks, Unified idle).
- Working set 1949 MB first minute, 1980 MB last, max 2057 MB (after rising from about 1630 MB baseline at load; flat afterwards).
- Audio underruns 0, clock stalls (30 ms) 0. VDJ preview fps min 44.2 in a minute (median phases about 58); audience fps min 27.0 (target 30).
- Colour sync on in 168 of 168 samples, 78 distinct fixture colour sets, 0 send failures, never stale, never armed. Blackout cycles every ~70 s each set both blackouts and restored.
- An earlier run (kept as iha_soak_run1_syncoff.json) found colour sync was switched off by recalling combined scenes that had been captured with sync off. That is by design (a scene restores its own sync state); the rerun captured scenes with sync on.
- Not measured: JS heap (the probe returned a constant), per-rule firing counts.

## Regional RGB colour accuracy (USC-COL, 2026-12-29)
Physical observation (operator photographs, not a measurement): Left fixture pink, Centre fixtures cyan, Right blue, source red / green / blue. Recorded as unresolved in checklist section O.
- **Software command accuracy (simulated):** pure red / green / blue reach the fixtures as exactly #ff0000 / #00ff00 / #0000ff in steady state, in both modes; live check on a generic RGB par shows DMX red 255, green 0, blue 0, no other channel, never armed.
- **Defect found (creative smoothing):** smoothing in OKLab makes a blue → red/green transition pass through colours in neither the old nor the new target (a measured off-channel excursion of more than 40/255). Accurate mode smooths per RGB channel: the excursion is exactly 0.
- **Not established:** the cause of the physical tint. Candidates still open: fixture colour-channel/profile/mode mismatch (white, UV or extra channels), another layer writing the fixture, mid-transition photographs. The new Colour trace panel (sampled, processed, smoothed, requested, final DMX per channel with layers) and direct fixture test separate these.
- **Added:** Accurate colour following, deterministic colour test source, direct fixture colour test, pipeline trace and DMX channel report, checklist section O. Package-size investigation not touched.

### Saturation slider defect (2026-12-29, found from operator photographs at saturation 1.35 / 1.8 / 1.9 / 2.0)
- **Cause (confirmed in software):** the saturation boost scaled chroma in OKLab and relied on a stepped gamut reduction (15 % steps), so the result was a sawtooth in the setting (measured on a red source: 1.9 near-maximal, 1.8 and 2.0 paler) and a boost above 1.0 could make an already-maximal colour paler. This matches the observed "1.9 perfect, 2.0 back to the 1.8 look".
- **Fix:** the boost now moves each colour channel away from (above 1) or toward (below 1) the colour's own grey and clips. It is monotonic: a higher setting never gives a paler colour and a maximal primary stays that primary. Unit-tested; a red / green / blue source sweep reaches pure channels progressively (for example the orange-red source goes #ff4b12 at 1.15, #ff3500 at 1.9, #ff3200 at 2.0).
- **Not changed:** the hue-rotating creative modes still use the stepped gamut reduction. Whether this removes the pink / cyan tint on the physical fixtures is NOT yet confirmed (physical retest outstanding, checklist section O).
