# VDJ Studio – Creative Constraint Review (CV1)

Status: CV1, uncommitted. Scope: classify every restriction that limits what an operator can do with a VDJ visual, keep the essential
ones, and remove or relocate the ones that only limited creativity. Nothing here changes the lighting/laser safety architecture, the
Visual blackout behaviour, or the mandatory global flash ceiling.

## Classification

| Class | Meaning | Decision |
|---|---|---|
| A | Essential visual protection (flash rate/spacing/area ceiling, luminance ceiling, beat pulse cap, smoother floor and slew cap, direction-reversal hold) | **Kept unchanged.** Audio reaches brightness only through the FlashGovernor and the profile `beatPulse`. |
| B | Audio-performance protection (no second FFT, shared analysis, quality controller reacting to `audio.getPerformance()`) | **Kept.** |
| C | Renderer / resource protection (bounded particles, bounded ribbons, context-loss handling, disposal, MAX_PARAMS) | **Kept.** New programs have fixed maximum buffers (Magnetic Universe 160 000 vertices, Harmonic Ribbons 24 × 97 × 2). |
| D | Numeric / configuration validity (finite values, schema range clamps, unknown id rejection) | **Kept.** |
| E | Assessment *workflow* restriction (a visual could not be selected unless a current, complete, fully passing recorded assessment existed) | **Removed as a lock.** Review / stale / unassessed are now "caution": selectable. Only a recorded **failure** removes a visual. |
| F | Conservative creative-parameter restriction (reduce-only band sliders, 70 % combined envelope on the scene sliders, ranges capped at 1.0–1.5) | **Relaxed where it was a pure creative restriction**: the Classic Visualizers have independent amplifying response controls (0–6 per band, 0–4 overall). Legacy presets keep their recorded envelope because their boost limits are tied to recorded passing combinations. |
| G | User preference (profile choice, Performance opt-in warning, brightness/intensity request) | **Kept**, always under the operator's control. |

## What changed in CV1

1. `variationAvailability` (src/vdj/safety/configGuard.ts):
   * recorded `fail` → `restricted` (unchanged: a configuration the implemented checks found hazardous stays unreachable);
   * recorded `review`, no record, stale fingerprint, or profile not assessed → `caution` (selectable).
   * An assessment is never described as passed or safe unless it is a current recorded pass. Boost above 1× remains tied to recorded
     passing combinations, so a caution visual has no boost until combinations are recorded.
2. The Visuals tab no longer lists assessment text. A restriction message appears only when a visual is actually unavailable (recorded
   failure). Assessment details moved to Library → *Engineering assessment details*.
3. The Classic Visualizers do not use the legacy dynamic-envelope parameter ids, so their per-band response is not shrunk by the legacy
   70 % envelope. Their protection is Class A (runtime governor and caps) plus numeric clamps.
4. Luminance response is independent from movement response: movement uses the smoothed band values; the only audio→brightness path is the
   governed beat pulse scaled by the per-visual *Brightness response* (0–1).

## What was not changed (and why)

* The mandatory global flash ceiling, minimum flash spacing and brightness caps (Class A) – photosensitive-epilepsy protection.
* The six legacy presets' band sliders (bass/mid/treble) remain attenuate-only: expanding them would invalidate their recorded assessment.
* Blackout is unchanged: visual-only, authoritative, clears only by explicit operator action.

## Assessment status of the new visuals

See docs/testing/VDJ_FACTORY_PRESET_ASSESSMENT.md (CV1 appendix). Results are engineering measurements against the implemented checks at
128×72, 30 fps with synthetic audio; they are not a medical or regulatory certification.

## Unassessed range (opt-in, added after CV1)

Decision (operator chose "Option 1"): an explicit, opt-in mode for the Classic Visualizers that lifts the assessed envelope.

- **What it lifts:** for the three Classic Visualizers only, the scene-specific response/movement sliders in `CLASSIC_DYNAMIC_PARAM_IDS` use their full schema range
  (`effectiveMax(..., extended)`), and the Audio reactivity / Beat response / Movement amount / Speed boosts go to their schema maximum instead of the recorded passing combos.
- **What it never lifts:** the FlashGovernor and the Performance profile limits (2.5 flashes/s, 360 ms spacing), brightness caps, smoother floors/slew/direction-hold, motion cap,
  numeric clamps, Brightness response (max 1), Bass/Mid/Treble response (reduce-only), Blackout. Legacy presets are unaffected.
- **Gating:** only selectable under the Performance profile; confirmation dialog + persistent banner ("not shown to be safe"); session-only (never persisted, never restored,
  cleared by changing profile, stopping/restarting the engine, or restarting the app).
- **Assessment:** these ranges are NOT assessed. Part C had measured some all-maximum corners exceeding the flash-rate / flash-area checks. No shader, range, default, variation
  or fingerprint input changed, so the recorded assessment remains valid for the assessed (default) range and says nothing about this mode.
- **Code:** `registry.effectiveMax/resolveParams(extended)`, `configGuard.validateConfig({extendedRange})`, `VisualEngine.setExtendedRange`, `PresetRuntime.extendedRange`,
  `VdjStudio.setExtendedRange/extendedRange()`, workspace toggle + modal + banner. Tests: `tests/vdj-extended-range.test.ts`, `tests/vdj-studio.test.ts`.

## CV2A — final-output protection for feedback (investigation result)

Question asked: do the existing protections act on input modulation, scene parameters, source geometry, intermediate render targets or the final composited output?

Finding: they act on **inputs and parameters only** — the FlashGovernor (audio → luminance drive), the audio smoothers' floors/slew/direction-hold, the profile brightness/motion caps, the combined parameter envelope and (new in CV1.1) the unassessed-range switch. Nothing inspects the *rendered pixels*. Moving structure, feedback accumulation and glow can therefore cause luminance transitions at a pixel that none of the input protections can see; the assessment measures exactly those and is how the CV1.1 all-maximum corners were found to exceed the flash-rate/area checks.

For the new feedback renderer the gap is closed **in the pipeline** rather than by reducing parameters: bounded "over" accumulation, a per-pixel flash-rate limiter (reversal hold) and a per-pixel luminance-slew limiter on the displayed frame, applied before bloom and the single final brightness multiply (see docs/architecture/VDJ_FRAME_FEEDBACK.md §5, with a with/without control measurement). Movement ranges for Infinite Feedback are therefore wide by default (response and movement controls 0–3, default envelope 85 %, full range in the unassessed range) — not reduction-only.

Not changed: the CV1 visuals (Magnetic Universe, Liquid Light, Harmonic Ribbons) and the six legacy presets still rely on input protections + the recorded assessment; the GPU limiter is a candidate for the CV2C refinement of Liquid Light/Ribbons (via `FeedbackChain`) and for geometry visuals (a post-pass), which is not done in CV2A.
