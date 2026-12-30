# Projection Mapping Studio: PM0 supplementary assessment

Date: 2026-12-30. Supplements, and does not replace, `PROJECTION_MAPPING_PM0_DISCOVERY.md` (produced in a cloud session against v0.1.84; not yet in this repository). Measurements are in `docs/testing/pm/pm1a/PM1A_ASSESSMENT.md`.

**Limits of this document.** The original report's text and phase numbering were not available, and the copy of the master programme that could be read ends part-way through section 16. The roadmap and traceability below are therefore ordered by dependency and need merging with the original PM0 numbering.

## 1. Repository and version reconciliation

| Item | Finding |
|---|---|
| Branch / head | `main`, `e6f9d72`, version 0.1.87 |
| Remote `origin/main` | `a386e89` = tag `v0.1.84` = the PM0 baseline |
| Unpushed | 3 commits: `d1bc916` (0.1.85), `cb71482` (0.1.86), `e6f9d72` (0.1.87) |
| Uncommitted | 13 modified files (+110 / -19) and untracked Performance Keys WP19 files |
| Other local branches | `creative-studio/show-designer` (0.1.81), `unified-show-control/usc-1` (0.1.83), `vml/visual-media-layering` (0.1.80); all already merged into `main` |
| Stashes / extra worktrees | None |
| Change since baseline (committed) | 192 files, +17,960 / -329; 47 files under `src/` and `electron/` |
| Running instances | No production app. One Playwright test instance started 18 December was left running and untouched |

Recommendation: treat the local working tree as the authoritative source, subject to your confirmation. Nothing was merged, rebased, stashed, committed or pushed.

## 2. Component reassessment (v0.1.84 to local 0.1.87 + WP19)

| Component | Changed since baseline? | Effect on PM0 recommendations |
|---|---|---|
| VDJ persistent Program | No | None. See defect PM-D01 in the PM1a report |
| VDJ audience output | No | None |
| Rendering / frame transport | No production change | Now measured on the target PC (PM1a) |
| Virtual Stage | Performance Keys now embeds it (0.1.86) | Virtual projector work must cope with a second host of the stage view |
| Unified scenes | `colourSync.keepBrightness` added | Minor: pixel mapping should honour it |
| Show timeline, automation rules, show-package dependencies | No | None |
| Lighting colour sampling | `keepBrightness` / `keepDimmer` added | Minor, as above |
| Performance Keys | Large: live time-stretch worklet, pop-out panels, mixer, comping, WP19 acceptance screens | The stretch voices add audio-thread load that PM1a did **not** include; add it to PM1 audio tests |
| Main window | `window.open` now allowed for `pkx-panel-*` | Existing precedent for same-renderer extra windows |
| Launchpad profiles, mobile remote, distributed desktop, Laser Studio | No | None |
| LED Wall | No production code | See section 3 |
| Packaging | Version number only | None |

Nothing found invalidates the PM0 direction. Two points are amended by PM1a: audio risk (section 5) and how the dedicated renderer gets VDJ pictures (section 4).

## 3. LED Wall (external dependency)

The controller work is separate and will not be recreated. Projection Mapping exposes only a sink:

```
LedWallSink { id; name; width; height; maxFps; pixelFormat: "rgb8";
              sourceRoute; sourceRegion (normalised x,y,w,h); brightness;
              start(); submit(frame); blackout(); stop(); health() }
```

PM phases ship a `SimulatedLedWallSink` (on-screen preview and frame counter). A real transport is added only after the controller proof of concept is approved.

## 4. Updated architecture recommendation

```
Main renderer (DJ UI, audio, VDJ Program)
     |  Program frame as ImageBitmap, latest-frame-only, over MessagePort
     v
Projection renderer (one hidden or preview window, its own process)
     |  source registry -> warp / mask / blend
     |  GPU canvas copy to same-process output windows
     +--> Projector 1   +--> Projector 2   +--> preview / sinks
Main process: owns window placement, blackout, and closes orphaned outputs
```

| Decision | Basis |
|---|---|
| One projection renderer drives all outputs through same-process windows | 1 and 2 outputs held 1080p60; copy submission 0.1-0.2 ms |
| Program arrives as `ImageBitmap` | 1080p60, latency p50 1.0 ms / p99 1.4 ms; no second video decode or second VDJ engine |
| State replay kept for the existing audience window | Cheapest transport measured (p99 0.9 ms) but re-renders and re-decodes |
| Shared GPU texture not used in PM1 | Works (1080p60, p99 2.8 ms) but needs an offscreen source, a larger change, for no measured gain |
| Raw pixel readback rejected | 25 fps, 116% of a core |
| No new native dependency | Everything used is in Electron 44.4.5 |

**Not yet proven, and to be tested first in PM1:** output windows fullscreen on a second physical display; mixed refresh rates; an in-app projection renderer, which shares the app's GPU process (the PM1a load ran as a separate application); capture from the real Program canvas with layers.

## 5. Audio protection (amends PM0)

GPU saturation combined with key lock produced audio underruns in 6 of 6 runs; DJ-only with key lock produced none in 8. PM1 therefore needs, before any projector output:

1. a projection GPU budget, not only a frame-rate cap;
2. degradation in your stated order (preview, effects, projection quality, frame rate, suspend);
3. a trigger from **renderer long tasks and missed frames** as well as underrun counts, so it acts before audio is affected;
4. heavy-shader admission control: a new source is compiled and timed while black.

## 6. Remote and distributed capability recommendations

`src/distributed/contracts.ts` refuses, in code, capabilities and operations for laser arm/output/safety, DMX output, `output.*`, `safety.*`, `ipc.`, `fs.` and `shell.`. Keep all of these.

| Capability | Recommendation |
|---|---|
| Read-only monitoring | Extend existing view capabilities |
| Projection scene control | New `projection.scene` |
| Projection blackout | New `projection.blackout`, **assert only**; release stays on the host |
| Projection calibration | New `projection.calibrate`, desktop remote only, with confirmation |
| Output configuration | Host only in first release |
| Output enablement | Host only. Do not add a path around the `output.` prefix ban |
| Lighting output | Unchanged: forbidden |
| Laser safety | Unchanged: forbidden |

No protocol change was made.

## 7. Revised roadmap (dependency order)

Each stage ends at a mandatory checkpoint.

1. **PM1:** project model, single surface with corner warp, one output, output lifecycle and latched blackout, **basic VDJ Program routing**, **audio protection**, calibration grid, status indicator.
2. Surfaces and geometry: meshes, masks, mapping editor, venue profiles and templates.
3. Multi-projector and edge blending.
4. Music synchronisation, effects, live console.
5. Virtual Stage, lighting pixel mapping, LED Wall sink, laser cue references.
6. Unified timeline and automation, MIDI and Performance Keys, remote.
7. **Themed show packs** and automatic track visuals (after stage 6).
8. Camera-assisted and photo-assisted calibration, 3D mapping, AI assistant, distributed rendering, external video.

## 8. Requirements traceability

All 24 requirements remain; none is implemented. "Stage" refers to section 7. Automated, manual and hardware tests are **planned**, not written.

| Requirement | Component | Stage | PM1a evidence | Automated | Manual / hardware |
|---|---|---|---|---|---|
| 001 Surface editor and geometry | geometry model, editor | 1-2 | perspective mesh rendered | geometry validation | editor walkthrough |
| 002 Mesh warping and masking | GPU compositor | 2 | 12 warped, masked surfaces at 1080p60 | render snapshots | projector alignment |
| 003 Multi-projector output | projection renderer | 3 | 2 windows at 1080p60, one panel | lifecycle tests | two projectors |
| 004 Edge blending | output shader | 3 | simulated ramp only | curve maths | luminance match on projectors |
| 005 VDJ content routing | source registry | 1 | bitmap transport measured | routing tests | live Program check |
| 006 Venue profiles and templates | persistence | 2 | - | round-trip, migration | template setup |
| 007 Beat and music sync | existing clock | 4 | - | cue timing | by ear and eye |
| 008 Live console | UI | 4 | - | precedence rules | live session |
| 009 Effect library | shaders | 4 | shader cost measured | determinism, flash limits | visual review |
| 010 Automatic track visuals | rules | 7 | - | rule tests | listening session |
| 011 Show packs | package format | 7 | - | dependency checks | install / remap |
| 012 Virtual Stage | stage module | 5 | dual load with stage open | association tests | preview against room |
| 013 Lighting pixel mapping | existing lighting | 5 | colour sync ran with load, never armed | sampling tests | fixtures, with approval |
| 014 LED Wall | sink interface | 5 | - | simulator tests | after external PoC |
| 015 Laser cue integration | existing policy | 5 | - | policy boundary tests | Laser Studio conditions apply |
| 016 Timeline and automation | visual show | 6 | - | schedule tests | full show run |
| 017 MIDI and Performance Keys | mapping | 6 | - | mapping tests | UMX25 |
| 018 Remote control | protocols | 6 | - | forbidden-op tests | phone and desktop |
| 019 Photo-assisted mapping | stage homography | 8 | - | solver tests | real photographs |
| 020 Camera calibration | new | 8 | - | synthetic images | camera and projector |
| 021 3D object mapping | three.js | 8 | - | projection maths | physical object |
| 022 AI assistant | existing provider | 8 | - | schema tests | review suggestions |
| 023 Distributed rendering | distributed protocol | 8 | - | protocol tests | two computers |
| 024 External video | new | 8 | - | adapter tests | devices |

Release readiness for every row: not ready.
