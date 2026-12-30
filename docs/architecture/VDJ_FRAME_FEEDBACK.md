# VDJ Studio — genuine frame feedback, trails, glow and evolution (CV2A)

Status: built in CV2A (uncommitted, version still 0.1.78). First user: **Infinite Feedback** (`factory.infinite-feedback`, Classic Visualizers).
This one document covers the frame-feedback pipeline, the reusable trail and bloom/glow processing it contains, the final-output protection and the
initial evolution capability. (The trail and glow stages are parts of the same pipeline; separate documents would only duplicate it.)

## 1. Pipeline

`PresetRuntime.feedbackDraw()` → `Draw.program { kind: "feedback" }` → `ThreeRenderer.drawProgram` → `engine/feedbackChain.ts` (`FeedbackChain`):

1. **Step pass** (feedback shader, `presets/feedbackShaders.ts` `FB_STEP_FRAG`): reads the previous frame, applies the inverse spatial transform
   (rotation, zoom, drift, swirl by radius, curl-noise flow warp, turbulence), optional 5-tap diffusion, trail colour shift, retention, then composites the
   procedural source pattern with the "over" operator and applies the **luminance-slew limiter**. Writes the other ping-pong target.
2. **Glow pass** (only when Glow > 0): bright-pass + separable 9-tap (5-tap at low quality) blur into two downsampled targets (½ or ¼ resolution).
3. **Composite pass**: frame (+ glow) → tone curve → + background → one multiply by the safety-capped brightness → sRGB → static 1/255 dither → canvas.

Per frame: 2 passes without glow, 4 with glow (reported by diagnostics as "passes").

### Resources and ownership
* Owned entirely by `FeedbackChain`, which is owned by `ThreeRenderer`. Targets are allocated lazily on the first feedback frame: 2 ping-pong targets
  (+2 glow targets while Glow > 0). **No per-frame allocation** (verified by the Chromium suite: texture count constant).
* Feedback resolution follows the quality `detail`: ≥ 0.7 → 1×, ≥ 0.4 → 0.75×, otherwise 0.5×; glow targets ½ (≥ 0.7) or ¼; 5 vs 9 blur taps below 0.4.
  A size change re-allocates (and so clears) the targets.
* Format: half-float when `EXT_color_buffer_float`/`EXT_color_buffer_half_float` exists, otherwise 8-bit (the shader then subtracts a 1.5/255 floor so trails still fade to black).
  Wrap is mirrored-repeat so the edges do not smear to black.
* Released (`release()`): on blackout, on any non-feedback frame (another visual, engineering scene), glow-off (glow targets only), context loss/re-init
  (`teardownGl`) and dispose. Programs stay compiled for fast re-entry; **history never survives** any of these.
* Cleared (`reset()`): variation change, evolution restart counter or seed change (token `uResetTok` from the runtime), size/format change.

### Lifecycle table
| Event | Feedback history |
|---|---|
| Start / Resume | continues |
| Pause / Freeze | not rendered; history kept in the targets until released (dt = 0 would leave the picture unchanged) |
| Stop / Restart / dispose | released (renderer torn down) |
| Scene change / variation change | released (other visual) / cleared (token) |
| Quality change | re-allocated if the size changes (cleared) |
| Resize | re-allocated |
| Blackout | released; composite brightness is 0 anyway; restore starts from an empty frame |
| Context loss → recovery | engine blacks out, `init()` rebuilds everything, history is gone |

## 2. Frame-rate independence
* Retention `R = exp(−ln2·dt / halfLife)`, half-life = `mix(0.06 s, 5 s, persist²) × feedbackAmount`; a constant fade floor of 0.03/s; every movement rate is multiplied by `dt`.
* `dt` is clamped to 0.1 s by the runtime and to 0.05 s for the feedback pass: a stall slows the picture, it never jumps or over-accumulates.
* Measured (Chromium, `feedback` suite): after the source stops, light remaining at 1.0 s was 0.783 (30 FPS) vs 0.773 (60 FPS), 1.2 % apart; a 400 ms stall changed the picture by 1.2 %.

## 3. Trails (reusable stage)
Trail behaviour is data in the step pass, not a separate visual: **persistence** (half-life), **feedback amount** (scales the half-life), **diffusion** (spatial blur of the history),
**colour shift** (hue rotation of aged trails), **direction/zoom/rotation/swirl/flow** (how the history is transformed each frame) and **decay floor**. Different looks are different
combinations, not one cosmetic knob: short crisp (low persistence, no diffusion), long flowing (high persistence + drift + distortion), soft luminous (diffusion + glow), distorted recursive
(distortion + swirl + zoom), atmospheric (persistence 0.95, feedback ×1.3, diffusion 0.7). Other classics can reuse `FeedbackChain` by emitting `kind: "feedback"` programs; CV2C evaluates that for Liquid Light and Harmonic Ribbons.

## 4. Glow / bloom (reusable stage)
Threshold (`bloomThr`), radius (`glowRad`, in glow-target texels), intensity (`bloom`, internally ≤ 0.6 weight), softness via the separable gaussian, quality-dependent resolution and tap count, and a hard
off switch that frees the glow targets. Glow is computed from the *already limited* frame and added with weight ≤ 0.6, so it cannot add flicker the frame did not already have beyond that weight.

## 5. Final-output protection
**Investigated gap (CV1.1 report):** the existing protections act on *inputs*: the FlashGovernor gates the audio→luminance drive, the smoothers have floors/slew/hold, the profile caps brightness and motion.
Nothing inspected the *rendered pixels*; spatial motion of structure, feedback accumulation and glow could therefore produce luminance transitions the input protections do not see, which is what the assessment's
all-maximum corners measured. For feedback that gap is closed in the pipeline itself:

1. **Bounded accumulation:** `out = prev·R·(1−a) + c·a` is bounded by the source colour `c ≤ 1` for any `R ≤ 1`; feedback cannot blow up however strong the settings.
2. **Per-pixel flash-rate limiter ("reversal hold") on the displayed frame.** The step pass keeps, in the alpha channel of the feedback target, the direction of each pixel's last luminance move and the time left
   before it may reverse. A reversal (rise→fall or fall→rise, move > 1.2 % linear) closer than `holdS = 0.5 / maxFlashesPerSecond` to the previous one is refused: the pixel keeps its value. Reversals are therefore at least
   `holdS` apart, so a pixel completes at most `1 / (2·holdS) = maxFlashesPerSecond` luminance cycles per second, whatever moved it (source pattern, spatial transform, colour change). It is the per-pixel analogue of the hold the
   runtime applies to its audio smoothers, which could not see pixel-level changes caused by moving structure (the gap the CV1.1 report identified).
3. **Per-pixel luminance-slew limiter:** each pixel's linear value may change by at most `profile.maxLuminanceSlewPerSec · dt / (brightness · 1.42)` between frames (1.42 = steepest slope of the composite tone curve, so the *displayed* change
   is bounded by the profile limit). Stricter profiles (Family 2/s, Ambient 0.8/s) soften more.
4. Audio reaches luminance only through the governed beat × "Brightness response"; movement terms use smoothed, floor-limited band values; brightness is applied once and is 0 in blackout.
5. Numeric validity: NaN guard and clamp in the step; `dt` clamps (0.05 s in the step).

**Why this was needed (measured):** the first development sweep of Infinite Feedback at 320×180 *with only the slew limiter* found 6 default-range configurations that exceeded the VDJ profile flash-rate check
(thin high-contrast lines moving across pixels: e.g. Infinite Spiral with the Monochrome palette reached 4.5–5.5 flashes/s at a pixel under Standard) and 95 boost-sweep configurations. A slew limiter alone bounds the *speed of a swing*, not how often a pixel swings.
With the reversal hold added, the Chromium `feedback` suite shows (320×180, 30 FPS, ~7.3 s windows, transitions > 3 %):

| configuration | worst pixel, hold **off** (control) | worst pixel, hold **on** | profile limit |
|---|---|---|---|
| Standard, Infinite Spiral + Monochrome, beat-events | 2.48 cycles/s (**fails**) | 1.31 | 2 |
| Standard, Recursive Flow, all-maximum hostile | 1.38 | 1.17 | 2 |
| Performance, Recursive Flow, all-maximum hostile | 1.65 | 1.10 | 2.5 |
| Family, Infinite Spiral + Neon, hostile | 0.48 | 0.48 | 1 |

The control row proves the test can fail; the limiter is what brings it inside the limit. Per-pixel step sizes stay below the slew bound (e.g. 0.149 vs 0.182 Standard).
This is **engineering evidence about this pipeline, not a certification**: the formal flash-rate/area assessment of Infinite Feedback is recorded separately (see `docs/testing/VDJ_CV2_ACCEPTANCE.md`);
the mean-luminance limit (`maxMeanLuminance`) and the saturated-red check are not enforced on the GPU; a refused reversal can hold a pixel bright for up to `holdS` (0.2–0.5 s), which reads as extra persistence.
A limitation by design: very fast, high-contrast structure is softened.

## 6. Evolution (foundation for CV4)
`presets/evolution.ts`: `sampleEvolution(seed, t)` (pure, deterministic; sums of seed-derived incommensurate sinusoids → smooth, bounded) and `EvolutionClock` (advances with speed and music energy; restarts on a new restart counter or seed).
Channels: rotation, distortion, colour progression, drift direction, source-pattern scale/complexity and the four source-pattern **formation weights** (spiral / blobs / rings / lines) that cross-fade slowly.
Weights only modulate patterns the variation already uses (identity is preserved). Controls: enabled, speed, amount, musical influence, seed, restart (counter), new seed. Not implemented here: switching between unrelated visualisers, Classic Visualizer Mode.
Evolution only offsets creative parameters; it has no path to luminance.

## 7. Contract and limits touched
* `MAX_PARAMS` (render-state validation) 32 → 48 and `MAX_PARAM_KEYS` (saved-variant parameters) 32 → 48: Infinite Feedback has 36 scene parameters + 7 global controls. The 48 KB settings cap and 8 KB render-state cap are unchanged.
* `PresetRuntime` is now kept while the same preset is re-applied (slider moves) instead of being re-created, so animation phase, envelopes, the evolution clock and the feedback history survive a slider drag.

## CV2B.1 — grain fix: the reversal hold moved from per pixel to per area (supersedes protections 2–3 above)

**Cause of the grain (established by experiment, not assumed).** The CV2A per-pixel reversal hold lived in the feedback loop and fed its result back into the history. A moving thin structure raises then lowers the luminance of each pixel it crosses; the hold read that as a flash, refused the second move, and froze the pixel. Frozen pixels were then advected, so the stipple compounded frame after frame. Resolution only changed its scale (it was worst at Low/Standard, where each pixel covers more of the picture). Raising the move threshold (1.4·dt) made two limiter checks fail, so it was not a valid fix. Buffer precision (half-float) and filtering were not the cause.

**Pipeline now.** (1) feedback step: transform → decay → inject source → *half-rate* per-pixel slew limit (history stays smooth; no reversal logic); (2) optional bloom; (3) **protection grid** (16×9 cells, 3 tiny targets, never written into the history): pass 1 measures each cell's mean luminance of the creative frame (8×8 taps), pass 2 limits that mean with the reversal hold (`holdS = 0.5/maxFlashesPerSecond`) and the other half of the profile slew; (4) composite: the frame (+glow) is multiplied by a smooth gain = limited mean / measured mean (bilinear, clamped 0…1.6), tone curve, one brightness multiply, sRGB, dither. A cell is 1/144 of the frame; a 25 % area is about 36 cells, which is the scale the standards' area criteria are about.

**Second change in CV2B.1 — presentation low-pass.** The first dev sweep with only the area limiter gave 497 pass / **2 fail** (both `profile-flash-rate`, the VDJ engineering limit, 2.3 % and 3.0 % of pixels over the rate against a 2 % tolerance: Standard Infinite Spiral Monochrome beat-events; Family Recursive Flow 8 s silence). A first-order temporal low-pass per pixel on the presented frame (cut-off = the profile flash rate, `LP_FRAG`, 2 more targets, never read by the feedback step) fixed both without grain: linear, so it makes no per-pixel decisions. Order is now step → low-pass → bloom → grid measure/limit → composite (9 targets with glow). It lowers the rate and area of fast pixel flicker; it does not guarantee a per-pixel flash count. Cost: fast detail is smeared over roughly 1/(2π·flash rate) (80 ms Standard, 160 ms Family, 64 ms Performance).

**What this does and does not protect.** It limits flashing of areas and the slew of areas. It deliberately does not limit single-pixel structure, so fine moving detail is no longer frozen. The per-pixel slew bound still holds (checked by the harness). Mean-luminance ceiling and saturated-red are still not enforced on the GPU. Because the grid reads the frame before glow, glow is not measured by the limiter.

**Evidence.** Before/after frames, same seed/variation/palette/audio, 4 variations × 4 quality levels, 1280×720: `docs/testing/vdj-ui/cv2/cv2b/` (`before-*`, `after-*`, close-up crops `crop-*`). Measured high-frequency energy (difference from a 1.2 px blur) fell in all 16 pairs, by 2× to 60× (for example Recursive Flow High 0.0137 → 0.0007). Mean frame luminance is unchanged for most pairs (Recursive Flow Standard 0.182 → 0.159, High 0.315 → 0.243; frame content differs slightly between runs). The close-up crops show the stippled, blocky edges gone; the picture is smoother and slightly softer.

**Limit of the evidence.** In the Chromium limiter runs the worst area cell is 0.00–0.48 cycles/s whether the area limiter is on or off (control), so those four runs do not exercise the area limiter; it is a backstop. The halved loop slew alone keeps these runs inside limits. Whether the area limiter alone is sufficient under the all-maximum sweep is reported in the CV2B.1 assessment section of `docs/testing/VDJ_CV2_ACCEPTANCE.md`.
