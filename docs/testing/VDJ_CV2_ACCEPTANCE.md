# VDJ CV2 acceptance — CV2A (Infinite Feedback)

Status: CV2A built, uncommitted (version stays 0.1.78). CV2B/CV2C not started (not approved).
Evidence: `docs/testing/vdj-ui/cv2/` (real-app screenshots), `docs/testing/vdj-presets/factory.infinite-feedback.*.png` (renders).

## Results (measured on this development machine)

| Check | Result |
|---|---|
| Typecheck | clean |
| VDJ unit tests (10 files) | 207 passed |
| Chromium `feedback` suite | 23/23 passed (decay 30 vs 60 FPS 0.400/0.400; 400 ms stall ratio 0.957; blackout frees feedback targets; restore starts clean; targets freed on switching visual; resolution follows quality 320→240→160; per-pixel limiter checks on 4 configs; 0 audio underruns) |
| Per-pixel limiter control | with the reversal hold OFF, Standard Infinite Spiral + Monochrome reaches 2.48 cycles/s vs limit 2 (fails); with it ON 1.31 (passes) |
| Full Vitest | 3119 passed / 4 skipped; one worker crash (exit 0xC0000409) in `tests/remote-r3a.test.ts`, which passes alone (5/5) and does not import VDJ. Earlier full runs showed different timing failures (events.perf, setstudio, tracer, vocal-pitch) that passed in isolation. Reported as load-related, not proven unrelated |
| Isolated production build + real-app CDP run | completed, 0 page errors; audio kept advancing after VDJ Studio was closed (1.59 s → 4.45 s) |
| Dev quick assessment (NOT recorded) | 497 pass, 2 requires-review, 0 fail of 499 configs (with an earlier 0.012-threshold build; deterministic) |

## Real-app steps 1–23 (CV2A)
Open VDJ Studio, select all five variations, play the authorised test track, move trail persistence / feedback / rotation / distortion / bass / brightness response, change palettes, evolution, quality (high/standard/low/minimal/auto), save and restore a user variant, blackout (canvas black, feedback targets freed), change visual while blacked out, deliberate restore, close VDJ Studio (audio continues) — all executed by `cdp_cv2a.mjs`; screenshots `cv2a-00` … `cv2a-17`.

## Known issues / honest limits
- Infinite Feedback is **not assessed** (stays "not assessed", selectable with a caution banner).
- The per-pixel reversal hold bounds luminance cycles per pixel; it does not bound area-averaged luminance or red-flash — those remain unenforced on the GPU.
- The hold adds slight fine stipple/hatching on some looks, mostly at low quality. A larger move threshold (1.4·dt) reduced it but made two limiter checks fail, so it was reverted; not solved.
- Auto quality dips to minimal during the first seconds on this machine (shader compile / first frames) and recovers.
- Screenshots from the first real-app runs captured the start-up blackout; the final set clears it first.


## CV2B.1 — Infinite Feedback rendering refinement (2026-12-27)

| Check | Result |
|---|---|
| Grain | **Materially reduced to not visible in the crops.** 16 before/after pairs (4 variations × Minimal/Low/Standard/High, 1280×720, same seed/palette/audio): high-frequency energy fell in all 16, by 2× to 60× (most by more than 5×). Evidence `docs/testing/vdj-ui/cv2/cv2b/` (`before-*`, `after-*`, `crop-*`). Residual: faint moiré hatching in Recursive Flow on large fine-line areas (procedural pattern, not the limiter); pictures are softer (fast detail is smeared) |
| Chromium `feedback` suite | 23/23 (area limiter, per-pixel slew bound, persistence, 30 vs 60 FPS decay, blackout/restore, lifecycle, 0 audio underruns) |
| Dev quick assessment of the final shaders (NOT recorded in assessmentStatus) | 499 configurations at 320×180: **499 pass implemented checks, 0 fail, 0 review** (CV2A hold design: 497 pass / 2 review; area limiter alone: 497 pass / 2 fail). Dev-only, sampled, low resolution; Infinite Feedback is still "not assessed" in the app |
| Unit tests / typecheck | 208 VDJ tests pass; typecheck clean |
| Real app (isolated build) | 5 variations, quality changes, blackout/restore, Stop/Restart, audio continues; 60 fps at 1920×1080 with 9 targets and 7 passes |

Not done in CV2B.1 (still outstanding): GPU enforcement of mean-luminance and saturated-red limits (documented as unenforced); 640×360 / 1280×720 / 1920×1080 assessment sweeps; recorded (non-dev) assessment of the final shaders; a forced-flash stress test that makes the area limiter act on its own (in the Chromium runs the area limiter is not the binding constraint); context-loss re-test; baseline comparison for the intermittent regression failures.


## CV2B.2 — Electric Organism (2026-12-27)

| Check | Result |
|---|---|
| Production library | Electric Organism appears in Classic Visualizers with a rendered thumbnail; 5 variations with rendered thumbnails (Electric Life, Neural Network, Living Plasma, Deep Sea Organism, Cosmic Roots) — real-app screenshots `docs/testing/vdj-ui/cv2/cv2b/cv2b2-*.png` |
| Controls | Groups Musical response / Branching / Growth and shape / Movement and distortion / Feedback and trails / Appearance / Evolution; seven sliders driven in the real app (arms 8, levels 3, growth 0.3, curvature 1.8, thickness, bass 2.5, persistence 0.9) with screenshots |
| Palettes, save/restore, blackout | Palette changes shown; saved "My organism", reloaded with its palette (Purple & Pink); blackout then changing visual stayed blacked out; deliberate restore worked |
| Unit tests | 8 new (`tests/vdj-organism.test.ts`): five structurally distinct variations, parameter budget (42+7 ≤ 48), controls and groups, not reduction-only ranges, shared protection tail, bounded finite uniforms under hostile audio at maximum settings, writhing-phase rate; whole VDJ unit set 216 pass |
| Chromium feedback suite | 31/31, including organism lifecycle (shares the chain, 9 targets, blackout frees all, switching away frees, returning allocates fresh) and **measured musical response** on the source-only structure: bass 0 → 3 raises the light-weighted radius 0.311 → 0.333 (+7 %); treble 0 → 3 lowers total light 0.0019 → 0.0014 (thinner filaments); mid-range 0 → 3 raises 200 ms structural change relative to light (see caveat); bass does not change brightness beyond 40 % (0.0035 → 0.0024, i.e. bass 3 is dimmer, not brighter) |
| Full Vitest | 3133 passed / 4 skipped, no failure or worker crash |
| Dev quick assessment (NOT recorded) | 499 configurations, 320×180: 494 pass, **5 requires-review**, 0 fail. All five are Cosmic Roots, Performance profile, boost sweeps (sustained-flashing review: ~3.5 flashes/s at a pixel, ≤ 0.04 % of the frame). Electric Organism stays "not assessed" in the app |
| Isolated build, real app | All five variations ran at 44–60 fps (Cosmic Roots at High/1920×1080: 44 fps, p95 50 ms, measured while a background assessment was using the GPU — not a clean benchmark) |

Caveats: mid-range at its maximum makes strongly bent branches leave the visible region, so total light roughly halves (0.0022 → 0.0010); the movement check therefore uses motion relative to light. Audio-continuity-after-closing was not re-run for this visual (the test track had ended; it was verified for Infinite Feedback). Camera is the shared drift/zoom only; the cinematic camera is CV2B.3.

## CV2B.3A — Cosmic Drift (2026-12-27)

Scope: Cosmic Drift (5 variations), analytic particle + nebula source in the feedback chain, and thumbnails for every variation of every preset (user report). Version stays 0.1.78; nothing committed, tagged or pushed.

| Check | Result |
|---|---|
| Typecheck | clean |
| Focused VDJ unit set (12 files incl. new `tests/vdj-cosmic.test.ts`, 9 tests) | 225 passed |
| Full Vitest | 3142 passed / 4 skipped, 225 files, no failure |
| Chromium `feedback` suite (final shader) | 40/40, incl. section F (Cosmic Drift lifecycle: 9 targets, blackout frees all, scene switch frees, return reallocates; no particle geometry) |
| Measured bass expansion (Deep Space, trails/nebula off, Bass response 0 -> 3, bass-dominant fixture, 320x180) | mean nearest-neighbour particle spacing +33 % / +43 % / +60 % in three runs (the three runs used successive shader/resolution revisions; the final run is +59.5 %, visible particles 182 -> 66). Effective, not requested: Bass response is capped at 2.55 inside the assessed range |
| Measured mid-range movement (Bass 1, orbit 1, attraction 0.6, high-energy fixture) | motion relative to light 0 -> 3: about 17x to 25x (2.3e-5 -> 5.7e-4 in the final run) |
| Measured treble movement | motion relative to light 0 -> 3: only about +40 % to +55 % at 320x180 (sub-pixel stars barely register in a pixel-difference metric). Disclosed as the weakest measured response |
| Brightness independence | mean light changes < 40 % between Bass 0 and 3 (the check passes); bass expansion does reduce light because stars leave the frame |
| Dev quick assessment (NOT recorded; 320x180, 499 configurations, final shader) | 444 passed-implemented-checks, **0 fail, 55 requires-review**. All 55 are boost-sweep (Speed/Reactivity boost) configurations: 53 Performance profile, 2 Standard (Cosmic Dust). No review or failure at default boost. Max profile flash fraction 1.4 % (tolerance 2 %) |
| First assessment (before mitigation) | 422 pass / 2 fail / 75 review. Fail: Cosmic Dust, Ambient, 2.5-2.8 % of the frame over the flash rate |
| Mitigations applied after that finding (thresholds untouched) | minimum star footprint 1.6 x one pixel with energy conserved (sub-pixel stars were strobing); every audio-driven positional term now scales with profile motion x Movement amount (clamped at 2); travel/orbit speed saturates under Speed boost (`1 + 0.3 ln mv`); Cosmic Dust calmer (bigger, fewer particles, lower flow/bass/treble/onset defaults); onset nudge reduced |
| Assessment variance disclosed | one Ambient hostile-onsets Cosmic Dust cell measured 2.06 % in a part-D-only run and 1.6 % in the full run; run-to-run variation is about +-0.3 points near the tolerance |
| GPU cost (Chromium harness, 1280x720 High, 270 frames incl. readback, two repeats agree within ~5 %) | before reduction 10.7-13.4 ms/frame; after (precomputed centres, cheaper nebula warp, lower internal resolution) 8.2-8.9 ms. For reference Electric Organism 4.2-7.4, Infinite Feedback 3.4-5.9, Magnetic Universe 0.5-1.7 (earlier code revisions). Cosmic Drift is the most expensive visual |
| Isolated production build, real Electron (fresh profile) | all 5 variations 60 fps, p95 17 ms at Standard (1600x1000 window, feedback 896x504); High 48-60 fps with one transient dip (5-6 fps for ~6 s on one variation) in the benchmark run; 44 fps at High in the UI run. Both runs were taken while the user's own app was running, so they are contended, not a clean benchmark |
| Audio | position advanced 4.03 s in 4 s after closing VDJ Studio; one direct underrun of 10 ms (`underrunEvents` 1) over 226 s monitored, 0 clock stalls (one earlier run at forced High quality recorded 6 events / 60 ms) |
| UI | all variations of all 12 presets load thumbnails (naturalWidth > 0 verified in the DOM); 6 control groups; New seed 11 -> 273 (different formation); save/reload restores persistence 0.9, repulsion 1.6 and seed; blackout then change-visual stays blacked out; Restore visuals is deliberate; reopening starts blacked out; no page errors |

Not verified in CV2B.3A: context-loss recovery (CV2B.3E), recorded assessment (CV2B.3E), 1920x1080 and 640x360/1280x720 representative assessment sweeps (CV2B.3E), clean uncontended benchmarks, real music (synthetic fixtures and a synthetic 124 BPM test track only), physical hardware. Camera modes, manual camera, automatic framing, formation morphing, shockwaves and colour-evolution upgrades are CV2B.3B-3E and are not implemented or exposed.

Evidence: `docs/testing/vdj-ui/cv2/cv2b3/` — `cv2b3a-*.png` (production UI: library with thumbnails, five variations, controls, ten slider-driven shots, seed, palettes, quality, saved preset, blackout, restore, three window sizes), `render-*.png` (1280x720 renders), `dev-quick-assessment-cosmic-drift.json`. Thumbnails for every variation: `src/vdj/presets/thumbnails/`.

## CV2B.3B.1 - camera (see VDJ_CAMERA_ACCEPTANCE.md)
Real-app run recorded in `docs/testing/vdj-ui/cv2/cv2b3/camera/camera-run.json`; camera unit tests in `tests/vdj-camera.test.ts`.
