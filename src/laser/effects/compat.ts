/**
 * Effect compatibility (LS2A). "Compatible" here means only: every capability the effect uses is present on the profile, and how well known it is.
 * It is NOT a safety statement and says nothing about authorisation, the assessment, or physical acceptance.
 */
import { CAPABILITY_LABELS, type CapabilityStatus } from "../capability";
import { sameProfileRevision, profileRef, type LaserFixtureProfile } from "../profile";
import { PARAMS, requiredParams, type EffectDoc, type ParamId } from "./model";

export type CompatLevel = "virtual-only" | "provisional" | "verified" | "incompatible";
export interface ParamCompat { param: ParamId; label: string; state: "virtual" | "illustrative" | "provisional" | "verified" | "unsupported"; reason: string }
export interface EffectCompat {
  level: CompatLevel;
  params: ParamCompat[];
  unsupported: ParamId[];
  missingPattern: boolean;
  staleProfile: boolean;
  requiresReview: boolean;
  messages: string[];
}

export interface CompatEnv {
  profile: LaserFixtureProfile | null;
  /** Whether a referenced pattern id exists (virtual id or a fixture slot of a known profile). */
  patternExists: (ref: string) => boolean;
}

export function effectCompatibility(e: EffectDoc, env: CompatEnv): EffectCompat {
  const req = requiredParams(e);
  const messages: string[] = [];
  const params: ParamCompat[] = req.map((param) => {
    const meta = PARAMS[param];
    if (!env.profile) return { param, label: meta.label, state: meta.illustrative ? "illustrative" : "virtual", reason: "No fixture profile selected — virtual only" };
    if (!meta.capability) return { param, label: meta.label, state: "illustrative", reason: "Virtual-only parameter" };
    const cap = env.profile.capabilities.find((c) => c.id === meta.capability);
    if (!cap || cap.status === "unsupported") return { param, label: meta.label, state: "unsupported", reason: `${CAPABILITY_LABELS[meta.capability]} is not supported by this fixture profile` };
    const st: CapabilityStatus = cap.status;
    if (st === "verified") return { param, label: meta.label, state: "verified", reason: `${CAPABILITY_LABELS[meta.capability]} is verified` };
    if (st === "illustrative") return { param, label: meta.label, state: "illustrative", reason: "Illustrative only" };
    return { param, label: meta.label, state: "provisional", reason: `${CAPABILITY_LABELS[meta.capability]} is ${st} — not verified on this fixture` };
  });
  const unsupported = params.filter((p) => p.state === "unsupported").map((p) => p.param);
  const missingPattern = !!e.basePattern && !env.patternExists(e.basePattern);
  const staleProfile = !!(e.profileRef && env.profile && !sameProfileRevision(e.profileRef, profileRef(env.profile)));
  if (missingPattern) messages.push("The base pattern no longer exists");
  if (staleProfile) messages.push("The fixture profile changed since this effect was checked — review it");
  for (const p of params) if (p.state === "unsupported") messages.push(p.reason);
  const everyVerified = params.length > 0 && params.every((p) => p.state === "verified");
  const anyVirtual = params.some((p) => p.state === "virtual" || p.state === "illustrative");
  let level: CompatLevel = unsupported.length ? "incompatible" : !env.profile || anyVirtual ? "virtual-only" : everyVerified ? "verified" : "provisional";
  // A fixture pattern without verified geometry/mapping can never be verified-compatible.
  if (level === "verified" && e.basePattern && !e.basePattern.startsWith("virtual/") && missingPattern) level = "incompatible";
  return { level, params, unsupported, missingPattern, staleProfile, requiresReview: missingPattern || staleProfile || unsupported.length > 0, messages };
}

export const COMPAT_LABELS: Record<CompatLevel, string> = {
  "virtual-only": "Virtual only",
  provisional: "Provisional compatibility",
  verified: "Verified-capability compatible",
  incompatible: "Unsupported parameters",
};
