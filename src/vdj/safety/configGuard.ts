/**
 * Central configuration guard (VD1D WP1). ONE place decides whether a visual configuration may be shown and what its effective parameters
 * are. The engine (runtime enforcement), the settings loader (restored configurations), the preset activation path and the UI all call it,
 * so there is no second, divergent rule set.
 *
 * Rules, all conservative:
 *  1. Parameters are clamped to the schema AND the combined-parameter envelope (registry.effectiveMax); each change is reported.
 *  2. A variation is removed under a profile ONLY if its current recorded assessment for that profile FAILED (CV1). Review/unassessed/stale are "caution".
 *  3. A recorded assessment only counts while its content fingerprint still matches the code it was run against (stale => caution, no Boost).
 *  4. A variation with no recorded assessment is "caution" (never described as assessed or safe); Boost stays at 1x until combinations are recorded.
 *  5. The Custom profile has user-defined limits that were never assessed: allowed, but flagged "caution".
 * The guard never relaxes a safety limit and never touches blackout; a restricted configuration simply cannot be activated (or renders black).
 */
import { ASSESSMENT_TABLE, type AssessedVariation } from "../presets/assessmentStatus";
import { variationFingerprint } from "../presets/fingerprint";
import { BOOSTABLE_PARAM_IDS, BOOST_CEILING, SPEED_CEILING, ALL_GLOBAL_SPECS, effectiveMax, presetById } from "../presets/registry";
import type { ParamValues, PresetDef, Variation } from "../presets/types";
import type { SafetyProfileId } from "./policy";

export type AvailabilityState = "available" | "caution" | "restricted";
export interface Availability { state: AvailabilityState; reason: string | null }
export interface GuardDeps {
  table?: Readonly<Record<string, AssessedVariation>>;
  fingerprint?: (variationId: string) => string | null;
}
const PROFILE_LABEL: Record<SafetyProfileId, string> = { standard: "Standard", family: "Family & Scouts", reducedMotion: "Reduced Motion", ambient: "Ambient", performance: "Performance", custom: "Custom" };
/**
 * Owner opt-in: under the Performance profile only, a visual whose recorded assessment FAILED is treated as "caution" instead of "restricted".
 * It relaxes no limit: the flash governor, brightness cap, smoothing and Blackout are applied by the engine to every visual regardless.
 */
let allowFlashRestricted = false;
export function setAllowFlashRestricted(on: boolean): void { allowFlashRestricted = on === true; }
export const flashRestrictedAllowed = (): boolean => allowFlashRestricted;
export const profileLabel = (p: SafetyProfileId) => PROFILE_LABEL[p] ?? p;

/** The factory variation whose look a shader variant index selects (variations have unique variant indices within a preset). */
export function variationForVariant(preset: PresetDef, variant: number): Variation | undefined {
  return preset.variations.find((v) => v.variant === variant);
}

export function variationAvailability(variationId: string, profile: SafetyProfileId, deps: GuardDeps = {}): Availability {
  const table = deps.table ?? ASSESSMENT_TABLE;
  const fpOf = deps.fingerprint ?? variationFingerprint;
  const current = fpOf(variationId);
  if (current === null) return { state: "restricted", reason: "Unknown visual." };
  const rec = table[variationId];
  // CV1: an incomplete, stale or "needs review" assessment is NOT a failure. Only a recorded failure removes a visual; everything else stays
  // selectable (runtime protection - governor, brightness cap, blackout, numeric clamps - always applies) and only the Boost combinations that
  // were actually recorded as passing remain tied to a current, passing assessment.
  if (!rec) return { state: "caution", reason: "Not yet assessed under the VDJ engineering checks; runtime protection still applies." };
  if (rec.fp !== current) return { state: "caution", reason: "Assessment predates the latest change to this visual; runtime protection still applies." };
  if (profile === "custom") return { state: "caution", reason: "Custom safety limits have not been assessed for this visual. The limits you set are still enforced." };
  const out = rec.profiles[profile];
  if (out === undefined) return { state: "caution", reason: `Not assessed under ${profileLabel(profile)}; runtime protection still applies.` };
  if (out === "pass") return { state: "available", reason: null };
  const why = rec.reasons.find((r) => r.startsWith(profile + ":"))?.slice(profile.length + 2);
  if (out === "fail" && allowFlashRestricted && profile === "performance") return { state: "caution", reason: `Failed the automated flash-rate checks under Performance${why ? ` (${why})` : ""}; allowed because you chose to allow these looks. The runtime flash governor, brightness cap and Blackout still apply.` };
  if (out === "fail") return { state: "restricted", reason: `Failed the implemented checks under ${profileLabel(profile)}${why ? ` (${why})` : ""}. Use a more conservative profile.` };
  return { state: "caution", reason: `Engineering review pending under ${profileLabel(profile)}${why ? ` (${why})` : ""}; runtime protection still applies.` };
}

/** A recorded passing response level: [Audio reactivity / Beat response boost, Speed boost]. */
type Combo = readonly [number, number];
function passingCombos(variationId: string, profile: SafetyProfileId, deps: GuardDeps): Combo[] {
  const bc = BOOST_CEILING[profile] ?? 1, sc = SPEED_CEILING[profile] ?? 1;
  if (variationAvailability(variationId, profile, deps).state !== "available") return [[1, 1]];
  const rec = (deps.table ?? ASSESSMENT_TABLE)[variationId];
  const list = (rec?.boost?.[profile] ?? []).filter((c) => c[0] <= bc && c[1] <= sc);
  return [[1, 1], ...list];
}
const c1 = (v: number, hi: number) => Math.max(1, Math.min(hi, Number.isFinite(v) ? v : 1));
/**
 * The response levels (reactivity/beat boost b, speed boost s; 1 = normal) actually allowed for a request: clamped to the profile's
 * ceilings, then to the nearest recorded PASSING combination (never above it in either coordinate). Nothing recorded => (1, 1).
 */
export function allowedBoost(variationId: string, profile: SafetyProfileId, b: number, s: number, deps: GuardDeps = {}): { b: number; s: number } {
  const bq = c1(b, BOOST_CEILING[profile] ?? 1), sq = c1(s, SPEED_CEILING[profile] ?? 1);
  const combos = passingCombos(variationId, profile, deps);
  if (combos.some((c) => c[0] >= bq && c[1] >= sq)) return { b: bq, s: sq };
  let best = combos[0], bestCost = Infinity;
  for (const c of combos) {
    const cost = Math.max(0, bq - c[0]) + Math.max(0, sq - c[1]);
    if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) < 1e-9 && c[0] + c[1] > best[0] + best[1])) { best = c; bestCost = cost; }
  }
  return { b: Math.min(bq, best[0]), s: Math.min(sq, best[1]) };
}
/** Slider limits for the boost controls given where the other control currently sits. */
export function boostLimits(variationId: string, profile: SafetyProfileId, b: number, s: number, deps: GuardDeps = {}): { maxB: number; maxS: number } {
  const combos = passingCombos(variationId, profile, deps);
  const bq = c1(b, BOOST_CEILING[profile] ?? 1), sq = c1(s, SPEED_CEILING[profile] ?? 1);
  return { maxB: Math.max(1, ...combos.filter((c) => c[1] >= sq).map((c) => c[0])), maxS: Math.max(1, ...combos.filter((c) => c[0] >= bq).map((c) => c[1])) };
}

/** First variation of a preset that is not restricted under the profile (for safe fall-back), or null. */
export function firstAvailableVariation(preset: PresetDef, profile: SafetyProfileId, deps?: GuardDeps): Variation | null {
  return preset.variations.find((v) => variationAvailability(v.id, profile, deps).state !== "restricted") ?? null;
}

export interface Adjustment { param: string; requested: number; effective: number; reason: "range" | "envelope" | "invalid" }
export interface ConfigRequest { presetId: string; variant: number; params: ParamValues; profile: SafetyProfileId; /** Opt-in unassessed range; honoured only under the Performance profile. */ extendedRange?: boolean }
export interface ConfigVerdict {
  ok: boolean;
  presetId: string;
  variationId: string | null;
  params: ParamValues;
  adjustments: Adjustment[];
  availability: Availability;
  /** Present when ok is false. */
  reason: string | null;
}

/** Validate a complete configuration (activation, restore, load). Returns the effective parameters; never throws. */
export function validateConfig(req: ConfigRequest, deps?: GuardDeps): ConfigVerdict {
  const preset = presetById(req.presetId);
  if (!preset) return { ok: false, presetId: req.presetId, variationId: null, params: {}, adjustments: [], availability: { state: "restricted", reason: "Unknown preset." }, reason: "Unknown preset." };
  const variation = variationForVariant(preset, Number.isInteger(req.variant) ? req.variant : -1);
  if (!variation) return { ok: false, presetId: preset.id, variationId: null, params: {}, adjustments: [], availability: { state: "restricted", reason: "Unknown variation." }, reason: "Unknown variation." };
  const availability = variationAvailability(variation.id, req.profile, deps);
  const adjustments: Adjustment[] = [];
  const params: ParamValues = {};
  const specs = [...preset.params, ...ALL_GLOBAL_SPECS];
  const num = (id: string) => { const v = req.params?.[id]; return typeof v === "number" && Number.isFinite(v) ? v : 1; };
  const allowed = allowedBoost(variation.id, req.profile, Math.max(num("gReactivity"), num("gBeat"), num("gMove")), num("gSpeed"), deps);
  const level = Math.max(allowed.b, allowed.s);
  for (const spec of specs) {
    const raw = req.params?.[spec.id];
    const base = spec.def;
    if (raw === undefined) { params[spec.id] = base; continue; }
    if (typeof raw !== "number" || !Number.isFinite(raw)) { params[spec.id] = base; adjustments.push({ param: spec.id, requested: Number(raw), effective: base, reason: "invalid" }); continue; }
    const ext = req.extendedRange === true && req.profile === "performance";
    const boostCap = !BOOSTABLE_PARAM_IDS.has(spec.id) ? null : ext ? spec.max : raw > 1 ? (spec.id === "gSpeed" ? allowed.s : allowed.b) : 1;
    const eMax = boostCap !== null ? Math.min(spec.max, Math.max(1, boostCap)) : effectiveMax(spec, preset.id, req.profile, level, req.extendedRange === true && req.profile === "performance");
    const eff = Math.max(spec.min, Math.min(boostCap !== null && raw <= 1 ? spec.max : eMax, raw));
    params[spec.id] = eff;
    if (eff !== raw) adjustments.push({ param: spec.id, requested: raw, effective: eff, reason: raw > spec.max || raw < spec.min ? "range" : "envelope" });
  }
  const ok = availability.state !== "restricted";
  return { ok, presetId: preset.id, variationId: variation.id, params, adjustments, availability, reason: ok ? null : availability.reason };
}

/** Human text for an adjustment, for the UI ("Speed limited to 0.98 (requested 1.4): combined safe operating envelope"). */
export function describeAdjustment(a: Adjustment, label: string): string {
  const why = a.reason === "envelope" ? "combined operating envelope" : a.reason === "range" ? "allowed range" : "invalid value";
  return `${label} limited to ${Math.round(a.effective * 100) / 100} (requested ${Number.isFinite(a.requested) ? Math.round(a.requested * 100) / 100 : "invalid"}): ${why}`;
}
