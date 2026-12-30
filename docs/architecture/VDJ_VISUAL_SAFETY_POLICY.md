# VDJ Studio — Visual Safety Policy (V1.3)

Implemented in `src/vdj/safety/{standards,policy,blackout,assess}.ts`. **This is risk reduction, not a guarantee.** Nothing in VDJ Studio may claim that content is "safe", "seizure-safe", "photosensitive-safe" or "compliant". The assessment states what was checked; it cannot state what is safe.

## 1. Sources (verified, not recalled)
- **WCAG 2.2** SC 2.3.1 and its Understanding document (W3C, updated 17 Sep 2025): a *general flash* is a pair of opposing changes in relative luminance of ≥ 10 % of the maximum (1.0) where the darker image is < 0.80; no more than three flashes in any one second, or the combined flash area ≤ 0.006 sr (≈ 25 % of any 10° field; 341×256 px at 1024×768); saturated red: R/(R+G+B) ≥ 0.8 with a CIE 1976 u′v′ difference > 0.2; relative luminance = 0.2126R + 0.7152G + 0.0722B with sRGB linearisation (threshold 0.04045).
- **ITU-R BT.1702-3 (11/2023)**: flash when ΔL ≥ 20 cd/m² for a darker image < 160 cd/m² (≈10 % of a 200 cd/m² SDR peak white); the sequence is not permitted when **both** the flash area exceeds 25 % of the displayed screen **and** there are more than three flashes in any one second; transitions to/from saturated red are harmful irrespective of luminance; flashes whose leading edges are ≥ 360 ms (50 Hz) / 334 ms (60 Hz) apart are acceptable; flashing for > 5 s may be a risk even if compliant; Guideline 2 covers patterns (> 5 stripe pairs).
- Values are in `standards.ts` with their reference ids and URLs. SC 2.3.2 / 2.3.3 were seen only in summary form and are not relied on.

## 2. Layers (highest authority first)
blackout → stale/invalid renderer state (safe idle) → global limits → profile limits → scene caps → adaptive-quality restrictions → user settings → audio influence → scene defaults. A lower layer can never raise a value a higher layer lowered; `resolveSafety` records which layer limited each value. Non-finite or negative requests are *rejected* (and reported), not clamped into place.

## 3. Limits (engineering choices, not published thresholds)
| | brightness | beat pulse | flashes/s | min flash spacing | luminance slew/s | colour cycles/s | mean luminance |
|---|---|---|---|---|---|---|---|
| Global ceiling | 0.9 | 0.6 | 2.5 | 360 ms | 6 | 0.5 | 0.6 |
| Standard | 0.85 | 0.5 | 2 | 400 ms | 4 | 0.25 | 0.5 |
| Family & Scouts | 0.7 | 0.25 | 1 | 800 ms | 2 | 0.1 | 0.4 |
| Reduced Motion | 0.8 | 0.25 | 1 | 800 ms | 2 | 0.1 | 0.45 |
| Ambient | 0.6 | 0.1 | 0.5 | 1500 ms | 0.8 | 0.05 | 0.35 |
| Custom | can only tighten the global ceiling | | | | | | |

The default profile is **Family & Scouts**. Every profile's flash rate is at or below the published three-per-second ceiling, and the global spacing (360 ms) matches the BT.1702 leading-edge figure. The other numbers are VDJ engineering choices with no external source; they are labelled as such wherever shown.

## 4. FlashGovernor
A runtime scalar governor for beat/onset-driven luminance: slew-limits the drive and refuses a reversal ≥ 0.10 that would exceed the profile's flash rate or spacing (a blocked reversal drifts back at 0.1× slew rather than sticking at the bright extreme). It sees only the scalar it is given; it cannot see spatial structure or shader behaviour, so it is a parameter-level safeguard, validated against the assessor in tests.

## 5. Blackout
`BlackoutState`: starts black; idempotent; ids are monotonic; **only** an operator restore with an id newer than the latest blackout, in the same session, clears it. Adaptive quality, recovery, reconnection, scene changes and policy updates cannot clear it. Failsafe (lost control, context loss, init failure) also blacks out and survives reconnection. Blackout is visual only and has no reference to audio, lighting or laser code.

## 6. What the policy does not do
No display/luminance calibration; no pattern analysis; no per-viewer adjustment; no check of future layered/composited output. These are listed in every assessment as "unverified".

---

## VD1C addition: how factory presets interact with the policy
* Presets cannot change any limit; a mapping has no safety target; user variants and randomise have no access to the safety profile.
* Audio → luminance still passes only through the `FlashGovernor` and the profile beat-pulse cap; brightness = `safety.brightness × safety.intensity` applied once.
* **Profile response limit** (new): every audio smoother has a minimum time constant `0.3 / maxFlashesPerSecond`, a slew cap from `maxLuminanceSlewPerSec`,
  and a direction-reversal hold of `0.4 / maxFlashesPerSecond` (≤ 0.6 s). Added because spatial motion of audio-driven shapes produced luminance
  transitions the governed drive did not account for (see VDJ_FACTORY_PRESET_ASSESSMENT.md). Stricter profiles respond more slowly by design.
* Palette changes always crossfade ≥ 1 s (`MIN_PALETTE_TRANSITION_S`).
* Blackout is unchanged: authoritative, visual-only, cleared only by an explicit operator restore; it wins over any preset (tested).
* Pattern risk (BT.1702 Guideline 2) is still **unsupported**; the investigation is recorded in the assessment document.
