/**
 * Numeric flash criteria used by VDJ Studio, each traced to a verified source (VD1B, V1.3A).
 * See docs/architecture/VDJ_VISUAL_SAFETY_POLICY.md for the full assessment record.
 *
 *  W3C  WCAG 2.2 (Recommendation, 12 December 2024) SC 2.3.1, via "Understanding SC 2.3.1" (updated 17 September 2025)
 *  ITU  Recommendation ITU-R BT.1702-3 (11/2023), Annex 1 Guidelines 1 and 2, Annex 2  — primary text read from the ITU PDF
 *
 * Nothing in this file is a claim of compliance. These are the published measurement definitions the assessment harness
 * implements; VDJ's own (stricter) engineering limits live in policy.ts and are labelled as such.
 */
export const STANDARDS = {
  wcag: {
    /** "a pair of opposing changes in relative luminance of 10% or more of the maximum relative luminance (1.0) where the relative luminance of the darker image is below 0.80" */
    generalFlashDelta: 0.1,
    generalFlashDarkerBelow: 0.8,
    /** "no more than three general flashes ... within any one-second period" */
    maxFlashesPerSecond: 3,
    /** Combined concurrent flash area limit: 25% of any 10° visual field (.006 sr). */
    areaFractionOfField: 0.25,
    /** 10° field represented as a 341×256 px block on a 1024×768 screen (typical 15–17" screen, 22–26" distance). */
    fieldBlock: { w: 341, h: 256, screenW: 1024, screenH: 768 },
    /** Saturated red: R/(R+G+B) ≥ 0.8 for one of the states, and CIE 1976 u'v' difference > 0.2 between the states. */
    redRatio: 0.8,
    redChromaticityDelta: 0.2,
    /** sRGB linearisation threshold (post-2021 text). */
    srgbLinearThreshold: 0.04045,
  },
  itu: {
    /** BT.1702-3 Guideline 1, SDR: darker image < 160 cd/m² → potentially harmful flash when ΔL ≥ 20 cd/m². */
    darkerBelowCdm2: 160,
    deltaCdm2: 20,
    /** Annex 2: SDR peak white is assumed to be 200 cd/m² when relating signal level to screen luminance. */
    sdrPeakWhiteCdm2: 200,
    /** Sequence not permitted when BOTH: combined flash area > 25% of displayed screen area AND more than three flashes (six changes) in any 1 s. */
    areaFractionOfScreen: 0.25,
    flashesPerSecond: 3,
    /** Flash leading edges ≥ 360 ms (50 Hz) / 334 ms (60 Hz) apart are acceptable irrespective of brightness or area. */
    acceptableSpacingMs50Hz: 360,
    acceptableSpacingMs60Hz: 334,
    /** "a sequence of flashing images lasting more than five seconds might constitute a risk even when it complies". */
    cumulativeCautionS: 5,
    /** Guideline 2 / Attachment 1 (informative): >5 light/dark stripe pairs; stationary > 40 % of screen, moving/flashing/reversing > 25 %. */
    patternMinStripePairs: 5,
    patternStationaryArea: 0.4,
    patternDynamicArea: 0.25,
  },
} as const;

export const STANDARD_REFERENCES = [
  { id: "wcag22-2.3.1", org: "W3C", title: "Web Content Accessibility Guidelines (WCAG) 2.2, SC 2.3.1 Three Flashes or Below Threshold", revision: "W3C Recommendation 12 December 2024", url: "https://www.w3.org/TR/WCAG22/" },
  { id: "wcag22-understanding-2.3.1", org: "W3C", title: "Understanding Success Criterion 2.3.1: Three Flashes or Below Threshold", revision: "Updated 17 September 2025", url: "https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html" },
  { id: "itu-r-bt1702-3", org: "ITU-R", title: "Recommendation ITU-R BT.1702-3 — Guidance for the reduction of photosensitive epileptic seizures caused by television", revision: "BT.1702-3 (11/2023), in force; supersedes -2 (10/2019)", url: "https://www.itu.int/rec/R-REC-BT.1702-3-202311-I/en" },
] as const;
