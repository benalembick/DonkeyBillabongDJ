# VDJ Studio — Factory Preset Safety Assessment (V1.5B, initial)

**This assessment never says a preset is "safe".** It reports whether the *implemented* checks found a problem in the configurations
actually tested. Statuses used: `assessed-implemented-checks`, `requires-review`, `failed-implemented-checks`, `not-assessed`.

## Method
* Tool: `src/vdj/safety/assess.ts`, **algorithm version 1** (unchanged since VD1B); driver: `npm run test:vdj-chromium -- assess` (real
  Electron/Chromium/WebGL2 rendering of the real engine, frames read back and analysed).
* **Resolution 128 × 72, 30 fps**, each sequence 4 s (8 s for the sustained-flashing check), analysed as whole sequences.
  Resolution is low by design (≈1,200 sequences in ≈3.5 minutes). A spot-check of Particle Galaxy and Circular Spectrum at 384 × 216 on an
  intermediate (pre-fix) build failed 99 of 256 part-A sequences, a rate comparable to the 128 × 72 runs of that build, so the low
  resolution did not obviously hide finer-grained failures. The final build was **not** re-assessed at the higher resolution.
* Checks: WCAG 2.2 SC 2.3.1 general and red flash (area/rate/luminance conditions), ITU-R BT.1702-3 Guideline 1 sustained-flashing caution,
  and VDJ engineering limits (profile flash rate with a 2 % area tolerance, mean luminance). **Pattern analysis (BT.1702 Guideline 2) is
  unsupported** — see "Patterns" below.
* Audio scenarios (synthetic, clearly marked simulated): silence, low-energy, high-energy, bass-dominant, treble-dominant, beat-events,
  tempo-change, **hostile-onsets** (full-scale onsets every 120 ms alternating bass/treble — an offline stress case, never selectable).
* Profiles: Standard, Family, Reduced Motion, Ambient. (Custom limits are not assessed: they are user-defined.)

## Coverage and final result (1,194 configurations)
| Part | What | Sequences | Failed | Review |
|---|---|---|---|---|
| A | 24 variations × 4 profiles × 8 scenarios (defaults) | 768 | **0** | 0 |
| B | 6 presets × 12 palettes × {beat-events, hostile-onsets} × {Standard, Family} | 288 | **0** | 0 |
| C | 24 variations, **all parameters at minimum** / **all at maximum**, hostile audio, Standard + Family | 48 / 48 | 0 / **13** | 0 |
| D | 6 presets, 8 s hostile audio, Standard (sustained flashing) | 6 | 0 | **1** (Neon Tunnel, 6.5 s > 5 s caution) |
| E | beat and bar timing, tempo change, Family | 12 | 0 | 0 |
| F | the four quality levels, beat-events, Family | 24 | 0 | 0 |
| | **Total** | **1,194** | **13** | **1** |

Maximum measured over all default-parameter, non-hostile sequences: 5.5 transitions/s in a small region, ≤ 0.7 % of the frame area over the
general-flash rate, ≤ 1.7 % over the profile rate, mean luminance ≤ 0.29.

The 13 failures are all **Part C "every parameter at maximum at once" with the hostile audio**, under the VDJ profile-flash-rate limit
(one also under the WCAG general-flash check): Circular Spectrum Halo/Orbit/Solar (5), Neon Tunnel Hexagonal/Circular/Retro Grid (5),
Particle Galaxy Spiral/Orbital (3). Variations whose defaults all passed but which have such a failing extreme are marked **requires-review**
(8 of 24); 16 of 24 are `assessed-implemented-checks`. No variation failed in its own default parameters.

## What changed because of the first run
The first run (before any correction) failed **307 of 1,194**. Investigation showed that spatial motion of audio-driven shapes crosses pixel
edges, and each crossing is a luminance transition the assessment counts, even though the governed luminance drive was within limits.
Corrections made (none loosened a threshold or the assessment):
1. Profile response limit in the runtime: minimum smoothing time constant `0.3 / maxFlashesPerSecond`, slew limit from the profile, and a
   direction-reversal hold of `0.4 / maxFlashesPerSecond` (≤ 0.6 s) so rapid onsets cannot make a displayed quantity oscillate quickly.
2. Particle Galaxy: bass "breathing" reduced (0.16 → 0.06; starfield/orbital further), starfield drift and orbital rotation slowed.
3. Circular Spectrum: segment gaps no longer rotate with the ring (rotating a 72-segment pattern was a flicker source); beat scaling 10 % → 3.5 %.
4. Geometric Pulse: beat scaling 7 % → 3 %.
5. Parameter ceilings lowered: speed/rotation/twist 2 → 1.4, reactivity 1.5 → 1.2, camera 1 → 0.8, amplitude 1.5 → 1.2, glow 1.5 → 1.2,
   particle size 6 → 4.5, density 1 → 0.8, spread 2 → 1.6, distortion 2.5 → 2; Orbital default density 0.4 → 0.3.

Run history (failed / 1,194): 307 → 183 (response floor) → 175 (slew) → 119 (galaxy breathing, circular scale) → 60 (circular gaps, mandala) →
31 (reversal hold) → 20 (parameter ceilings) → **13**.

## Limitations (explicit)
* Assessed on synthetic audio only; real music has not been run through the assessment.
* 128 × 72 at 30 fps; sequences of 4 s (8 s for one check). Longer or faster content may behave differently.
* The profile-flash-rate limit and its 2 % area tolerance are **VDJ engineering limits, not published standards**. Spatial motion that passes
  WCAG's area test can still fail this stricter limit; that is why the remaining items are `requires-review`, not silently accepted.
* Parameter combinations other than the all-minimum and all-maximum corners were not enumerated; user variants and randomised looks are
  therefore **not individually assessed** (their statuses are shown as not assessed in the future UI).
* The assessment does not model display luminance, viewing distance, room lighting, or individual susceptibility.

## Patterns (BT.1702-3 Guideline 2) — investigation result
Retained as **unsupported**. The recommendation defines a hazardous pattern by spatial frequency, contrast and extent over a stated visual
angle, and the repository holds only the ITU text already used for Guideline 1; no authoritative worked algorithm, test vectors or
reference implementation is available to validate a spatial-frequency analyser against, so any implementation would be an invention. The
factory presets contain fine regular patterns (Spectrum Bars with many bars, Retro Grid, Circular Spectrum segments); they are therefore
listed as **not assessable for pattern risk** and the operator-facing text must say so. Nothing in the app claims pattern safety.

---

## VD1D remediation and final recorded status

**Result of the VD1C open items.** The 13 failing configurations (every parameter at its maximum with hostile audio) and the one sustained-flashing review case were addressed without weakening any threshold:

* **Combined-parameter envelope** (`registry.effectiveMax`). Parameters that scale motion, intensity or modulation depth ("dynamic" parameters) may only reach 70 % of their schema range (50 % for Circular Spectrum), never below their default. Enforced in `resolveParams`, `clampParams`, `validateConfig` and the engine, so a stored, restored, saved or UI-requested value cannot exceed it. Every adjustment is reported to the operator ("Glow limited to 0.84 (requested 1.2): combined operating envelope").
* **Global operator controls** (speed, reactivity, bass/mid/treble/beat response): 0–1 multipliers that can only reduce behaviour.
* **Shader and runtime damping** found during re-assessment (Retro Grid line brightness, tunnel ring modulation, galaxy expansion, circular/geometric beat scale). Runtime assessment revision is now 3.
* **Assessment fingerprints** (`presets/fingerprint.ts`): a content hash of shader, schema, defaults, envelope, variation, reactivity, factory palettes, runtime revision and algorithm version. A recorded result only counts while its fingerprint matches the code; otherwise the variation is restricted as "out of date". The fingerprint avoids function source text so it is identical in the Chromium harness and in Node (verified: 24/24 equal).

**Final run (code as shipped in VD1D, 128×72 at 30 fps, algorithm v1):** 1,476 configurations (all variations × hostile / representative / silence audio × Standard / Family & Scouts / Reduced Motion / Ambient × 8 s sustained, plus min/max envelope corners and defaults). **0 failed; 1,470 passed the implemented checks; 6 "requires review"**, all sustained-flashing under the **Standard** profile only:

| Variation | Standard | Family & Scouts | Reduced Motion | Ambient |
|---|---|---|---|---|
| Neon Tunnel — Hexagonal | restricted (review) | pass | pass | pass |
| Neon Tunnel — Circular | restricted (review) | pass | pass | pass |
| Neon Tunnel — Deep Space | restricted (review) | pass | pass | pass |

Those three occur even with silent audio (inherent forward ring motion; 5.4–6.3 s against the 5 s caution limit), so they are not an audio-response problem. The production guard (`safety/configGuard.ts`) restricts them under Standard with the recorded reason and permits them under the other profiles. The Custom profile's limits were not assessed: variations are allowed but flagged "caution".

**What this does and does not mean.** "Passed the implemented checks" is not a claim of safety: the checks are VDJ's own engineering limits plus the implemented parts of the luminance and red-flash analysis, run on a 128×72 render. BT.1702 Guideline 2 spatial patterns remain unsupported; real-display, real-hardware and photosensitivity-expert review have not been done. A higher-resolution sweep has not been repeated for the final code.

The recorded table is `src/vdj/presets/assessmentStatus.ts` (generated by `scripts/vdj-chromium/genstatus.mjs` from the full run; it refuses partial runs). Any shader, runtime, palette, envelope or algorithm change changes the fingerprints and restricts the affected variations until the assessment is re-run and the table regenerated.

---

## VD1D.1 — Response boost (Audio reactivity / Beat response above 1.0)

**Request:** the maximum audio response felt too weak; allow more aggressive reaction to the music.

**Change.** *Audio reactivity* and *Beat response* now range 0–2 (1.00 = the previously assessed behaviour; Speed and the bass/mid/treble sliders still only reduce). A boost is never applied blindly:

1. **Per profile ceiling** (`BOOST_CEILING`): Standard 2.0, Family & Scouts 1.5, Reduced Motion 1.0, Ambient 1.0 (Custom 1.0, unassessed).
2. **Per variation, from the assessment.** A new sweep (harness part H) renders every variation at boost 1.25 / 1.5 / 1.75 / 2.0 under Standard and Family & Scouts, with hostile and representative audio, 8 s each, 384 configurations. The recorded ceiling is the largest level at which every smaller level also passed; none recorded means 1.0. The guard uses min(profile ceiling, recorded ceiling).
3. **Shared headroom.** The first sweep showed that boosting while the scene-specific sliders sat at their envelope maxima failed even at 1.1×. A boost therefore removes room from those sliders linearly (`boostHeadroom`: at 1.0 full envelope, at 2.0 scene sliders limited to defaults), and the sweep tested exactly that worst corner.
4. Ambient additionally uses a tighter scene envelope (50 %); at the old 70 % its envelope-maximum corner failed for Neon Tunnel Hexagonal (previously untested: Part C only covered Standard and Family).

**Recorded boost ceilings (Standard / Family-recorded; Family is then capped at 1.5):** most variations support 2.0 (Spectrum Bars ×4, Circular Halo/Solar/Minimal Ring, Geometric Pulse ×4 (Mandala 1.75 Standard), Plasma Aurora/Liquid/Cosmic 1.75 Standard, Starfield). Limited or none: Circular Orbit 1.0/1.5, Plasma Lava 1.25/2.0, Nebula 1.25/1.75, Neon Tunnel Retro Grid and Deep Space 1.0/2.0, Hexagonal, Circular Tunnel, Galaxy Spiral and Orbital 1.0/1.0. Reason in every limited case: the profile flash-rate limit (VDJ's own engineering limit) was exceeded when the response was boosted — the boost increases how hard the audio modulates luminance, which the flash governor can only partly absorb.

**Full-run result for the shipped code:** 1,860 configurations: the 1,476 non-boost configurations all unchanged (0 failed, 1,470 passed, 6 review = the three Tunnel variations under Standard); the 384 boost-sweep rows are the source of the ceilings above (76 of them did not pass, by design of the sweep).

The same caveats apply: 128×72 render, implemented checks only, no claim of safety, BT.1702 Guideline 2 unsupported.

---

## VD1D.2 — Performance profile and wider response ranges

**Request:** the Standard profile's limit still felt slow; allow more aggressive beat response and a higher range for Speed and Audio reactivity.

**What was changed**
* New **Performance** profile (opt-in, confirmation dialog, red banner while active, never restored at start-up): every limit at the *mandatory global ceiling* — 2.5 flashes/s (Standard 2), ≥ 360 ms between flashes (Standard 400), beat pulse depth 0.6 (0.5), luminance slew 6/s (4), brightness 0.9, mean luminance 0.6.
* Ranges: Audio reactivity and Beat response 0–4, Speed 0–3 (previously 0–2 / 0–1). Per-profile ceilings: Performance 4 / 3, Standard 2 / 2, Family & Scouts 1.5 / 1.5, Reduced Motion and Ambient 1 / 1.
* A boost is only granted at a **combination of (reactivity/beat, speed) levels recorded as passing** for that variation and profile (sweep part H: Standard 8, Family 3 and Performance 19 combinations × 24 variations × hostile/representative audio, 8 s each, scene sliders at the envelope remaining after the boost). Requests are reduced to the nearest recorded passing combination, never above it in either coordinate; the sliders show the live limit.

**What was deliberately NOT changed.** The mandatory global limits (2.5 flashes/s, 360 ms spacing, 0.6 beat pulse depth) still apply to every profile including Performance and cannot be lifted by a setting. They sit just below the published ≤ 3 flashes/s criterion that protects people with photosensitive epilepsy; an "unrestricted" mode above them would remove the only safeguard that protects an audience from seizure-inducing flashing, so it is not offered. Within them, Performance is the most aggressive the policy permits.

**Result (full run, 3,228 configurations; code as shipped):** the 1,788 non-boost configurations: 0 failed; 1,775 passed; 13 "requires review" — Neon Tunnel Hexagonal, Circular, Deep Space (sustained flashing, Standard and Performance) and Galaxy Nebula (sustained flashing, Performance, hostile audio), which are therefore restricted under those profiles. Boost ceilings reached by the sweep (reactivity/beat × speed): Performance allows 4 × 3 for Spectrum Bars ×4, Circular Minimal Ring and Solar, Geometric Minimal Geometry and Polygon, 4 × 3 (partial combinations) for Kaleidoscope and Retro Grid; limited or none for Circular Orbit, Tunnel variants, Galaxy Spiral/Orbital/Nebula/Starfield, Plasma and Mandala (see `assessmentStatus.ts`). The same caveats apply: 128×72 render, implemented checks only, not a claim of safety, BT.1702 Guideline 2 unsupported.

---

## VD1D.3 — Movement amount control, runtime revision 4

The beat/audio-driven *geometry* coefficients in the shaders (scale pulse, rotation, distortion, camera) were damped during VD1C to pass the Family & Scouts assessment, so even a boosted Audio reactivity moved the picture only a little. A new global **Movement amount** (0–4, default 1) multiplies those geometry outputs (`uMod`) without touching the luminance path (beat pulse remains governed by the flash governor and the profile). It shares the boost axis with Audio reactivity and Beat response (`b = max(reactivity, beat, movement)`), and the sweep (part H) sets all three to `b` at each tested level, so the tested corner covers their product. Runtime assessment revision 3 -> 4; full re-run on the shipped code (3,228 configurations): 1,788 non-boost configurations, 0 failed, 13 requires-review (same Tunnel/Nebula cases as VD1D.2). Recorded ceilings are essentially unchanged: Performance reaches 4x reactivity/beat/movement and 3x speed on Spectrum Bars x4, Circular Solar and Minimal Ring, Geometric Kaleidoscope, Polygon and Minimal Geometry, and Retro Grid; Halo, Plasma Aurora and Liquid reach 2x; Tunnel Hexagonal/Circular/Deep Space, Galaxy Spiral/Nebula and Circular Orbit allow no boost under Performance. Same caveats: 128x72, implemented checks only, not a claim of safety.

---

## Appendix – CV1 (Classic Visualizers), 2026-12-27

**What was assessed:** Magnetic Universe, Liquid Light and Harmonic Ribbons (5 variations each, 15 variations) with the same harness and algorithm as the six legacy presets
(`npm run test:vdj-chromium -- assess --only=magnetic,liquid,ribbons`, parts A–H, 128×72 at 30 fps, synthetic audio): **1,977 configurations**.
The legacy presets' recorded rows (VD1D.3 run, 3,228 configurations) were kept: their fingerprints are unchanged (`LEGACY_DYNAMIC_PARAM_IDS` keeps their fingerprint input identical), so nothing about them was re-run or loosened.

| Part | Rows | Result |
|---|---|---|
| A profiles × scenarios (5 profiles × 8 scenarios) | 600 | 0 failed, 0 review |
| B palettes | 144 | 0 failed, 0 review |
| C parameter extremes (all parameters at max / at min) | 90 | 0 failed, 0 review |
| D sustained 8 s | 225 | 0 failed, 0 review |
| E timing, F quality levels | 18 | 0 failed, 0 review |
| H boost sweeps (Standard/Family/Performance) | 900 | 497 failed, 94 review: these are the sweep itself; only the combinations that passed are recorded as boost ceilings |

**How the visuals were brought inside the implemented checks (not by loosening them).** The first run (1,977 rows) failed 486 non-boost configurations. Causes found and fixed in the visuals, not the thresholds: (1) additive overlap of
particle trails and soft sprites saturating the frame (area 100 %); (2) fast thin moving structure (iso-lines, ribbon edges, 1–2 px sprites) crossing pixels faster than the profile flash rate; (3) all-maximum corners (flow speed 4×, gains 6×). Changes: particle
budget follows pixel count, sprites are larger/softer and dimmer, line edges follow the pixel footprint (`fwidth`), noise octaves follow resolution, ribbon width has a pixel floor and a cap, camera distance is clamped, per-visual speed and response maxima
were reduced, and the new motion/response parameters were put under the same combined envelope as the legacy presets (`CLASSIC_DYNAMIC_PARAM_IDS`, envelope fraction 0.3: their effective maximum equals their default; more movement comes from the assessed Boost combinations). Solar Storm moved from the Fire to the Sunset palette because the brighter palette crossed the profile limit at the extreme corner.
`--quick=1` (two profiles, four scenarios) was used only to iterate; the recorded table comes from the full run.

**What this means for movement.** All 15 variations pass every non-boost configuration under all five profiles. Boost ceilings recorded as passing (see assessmentStatus.ts for every combination): Liquid Light – Speed up to 3× and Reactivity up to 2× on four looks, none for Electric Ink under Standard/Performance; Harmonic Ribbons – speed 1.5–3× on most looks, Reactivity 4× (at 1× speed) recorded for Aurora Threads and Cosmic Ribbons under Performance, none for Harmonic Flow under Standard/Performance; Magnetic Universe – no boost under Standard or Performance, Family up to 1.5× on three looks. Measured frame-to-frame motion (motionActivity, Performance, high-energy audio) is ≈ 0.05–0.12 for Magnetic Universe and Liquid Rainbow/Electric Ink versus 0.25 for Neon Tunnel Hexagonal and 0.17 for Neon Tunnel Circular; Harmonic Ribbons is 0.01–0.03 (thin lines cover little area). The Classic Visualizers are therefore subtler than the Neon Tunnel; the Tunnel is now selectable (see the constraint review).

**Limitations.** Resolution 128×72 with synthetic audio, not real music at venue resolution; results are measurements against the implemented checks, not a medical or regulatory certification, and do not describe any real output device.

## Note: unassessed range

The opt-in "Unassessed range" mode (Classic Visualizers, Performance profile) operates outside every row recorded above. The tables describe the default (assessed) range only; no fingerprint input changed, so they remain valid for it.
