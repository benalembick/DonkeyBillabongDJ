/**
 * Assessment fingerprint (VD1D: invalidation foundation). A recorded assessment is only valid for the exact content it was run against:
 * the preset's shader source, parameter schema and defaults, the combined-parameter envelope, the variation, its reactivity set, the factory
 * palettes and the runtime assessment revision. If any of these change, the fingerprint changes and the recorded status no longer applies.
 */
import { FACTORY_PALETTES } from "../palette/palette";
import { ASSESSMENT_ALGORITHM_VERSION } from "../safety/assess";
import { BOOST_CEILING, SPEED_CEILING, BOOST_LEVELS, SPEED_LEVELS, boostHeadroom, PROFILE_ENVELOPE_CAP, DYNAMIC_PARAM_IDS, CV1_DYNAMIC_PARAM_IDS, LEGACY_DYNAMIC_PARAM_IDS, ENVELOPE_FRACTION, FACTORY_PRESETS, PRESET_ENVELOPE, variationById } from "./registry";
import { FACTORY_REACTIVITY } from "./mappings";
import { GALAXY_FRAG, GALAXY_VERT, FRAGMENTS } from "./shaders";
import { MAGNETIC_FRAG, MAGNETIC_VERT, RIBBON_FRAG, RIBBON_VERT } from "./classicShaders";
import { BLOOM_H_FRAG, BLOOM_V_FRAG, FB_COMPOSITE_FRAG, COSMIC_STEP_FRAG, FB_STEP_FRAG, GRID_LIMIT_FRAG, GRID_MEASURE_FRAG, LP_FRAG, ORG_STEP_FRAG } from "./feedbackShaders";
import { RUNTIME_ASSESSMENT_REVISION } from "./revision";

/** FNV-1a 32-bit, hex. Not cryptographic: it detects accidental change, not tampering. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** Behaviour of the preset's uniform packer on fixed probes (function source text differs between bundlers; its output does not). */
function packProbe(p: (typeof FACTORY_PRESETS)[number]): number[][] {
  const mid = Object.fromEntries(p.params.map((s) => [s.id, (s.min + s.max) / 2]));
  const max = Object.fromEntries(p.params.map((s) => [s.id, s.max]));
  const ctx = { particleCount: 8000, quality: 1 };
  return [p.defaultParams, mid, max].map((v) => p.pack({ ...p.defaultParams, ...v }, ctx).map((n) => Math.round(n * 1e6) / 1e6));
}

export function variationFingerprint(variationId: string): string | null {
  const v = variationById(variationId);
  const p = v ? FACTORY_PRESETS.find((x) => x.id === v.parent) : undefined;
  if (!v || !p) return null;
  const shader = p.program === "galaxy" ? GALAXY_VERT + GALAXY_FRAG : p.program === "magnetic" ? MAGNETIC_VERT + MAGNETIC_FRAG : p.program === "ribbons" ? RIBBON_VERT + RIBBON_FRAG : p.program === "feedback" ? FB_STEP_FRAG + BLOOM_H_FRAG + BLOOM_V_FRAG + FB_COMPOSITE_FRAG + GRID_MEASURE_FRAG + GRID_LIMIT_FRAG + LP_FRAG : p.program === "cosmic" ? COSMIC_STEP_FRAG + BLOOM_H_FRAG + BLOOM_V_FRAG + FB_COMPOSITE_FRAG + GRID_MEASURE_FRAG + GRID_LIMIT_FRAG + LP_FRAG : p.program === "organism" ? ORG_STEP_FRAG + BLOOM_H_FRAG + BLOOM_V_FRAG + FB_COMPOSITE_FRAG + GRID_MEASURE_FRAG + GRID_LIMIT_FRAG + LP_FRAG : FRAGMENTS[p.program];
  const body = JSON.stringify({
    shader, params: p.params, defaults: p.defaultParams, env: [boostHeadroom(1.5), BOOST_CEILING, SPEED_CEILING, BOOST_LEVELS, SPEED_LEVELS, PROFILE_ENVELOPE_CAP, ENVELOPE_FRACTION, PRESET_ENVELOPE[p.id] ?? null, [...(p.program === "feedback" || p.program === "organism" || p.program === "cosmic" ? DYNAMIC_PARAM_IDS : p.category === "Classic Visualizers" ? CV1_DYNAMIC_PARAM_IDS : LEGACY_DYNAMIC_PARAM_IDS)].sort()],
    variation: { id: v.id, variant: v.variant, params: v.params, paletteId: v.paletteId, reactivityId: v.reactivityId },
    reactivity: FACTORY_REACTIVITY[v.reactivityId] ?? null, palettes: FACTORY_PALETTES, rev: RUNTIME_ASSESSMENT_REVISION, alg: ASSESSMENT_ALGORITHM_VERSION,
    pack: packProbe(p),
  });
  return fnv1a(body);
}
