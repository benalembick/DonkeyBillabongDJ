/**
 * Assessment revision of the shared preset runtime (smoothing floors, slew limit, reversal hold, governor wiring in presets/runtime.ts) and of
 * the safety path it relies on. BUMP THIS whenever runtime.ts, the FlashGovernor, the safety policy limits or the assessment algorithm change
 * in a way that could alter rendered luminance behaviour: every recorded assessment fingerprint then stops matching, every variation reverts to
 * "assessment out of date" (restricted) until `assess` is re-run and `assessmentStatus.ts` regenerated. Shader text, parameter schemas, the
 * combined-parameter envelope, variations, reactivity sets and palettes are fingerprinted automatically and need no manual bump.
 */
export const RUNTIME_ASSESSMENT_REVISION = 5; // 3: global operator multipliers (attenuate only); 5: CV2B.5 automatic sensitivity stream + response styles/weights in the runtime (every visual)
