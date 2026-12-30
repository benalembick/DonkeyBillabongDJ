/**
 * Laser capability model (Phase LS1A). Hardware-independent: a laser fixture profile lists the capabilities it
 * has, and for each one HOW WELL that is known. Nothing here assumes lasers share parameters.
 *
 * Status ladder (never promoted automatically):
 *   documented   — in the manufacturer's manual, transcribed as written, not yet interpreted or tested
 *   provisional  — our interpretation of the manual (a reader's guess), not tested
 *   verified     — independently verified (operator-led evidence recorded in a verification record)
 *   illustrative — a software-only virtual capability (the preview), NOT a fixture capability
 *   unsupported  — the fixture does not have it (or the manual says nothing and we do not claim it)
 *
 * Only `verified` capabilities can ever be eligible for physical output. See docs/architecture/LASER_STUDIO_ARCHITECTURE.md §5.
 */

export const CAPABILITY_IDS = [
  "pattern",
  "colour",
  "colourAnimation",
  "rotation",
  "flipH",
  "flipV",
  "positionH",
  "positionV",
  "size",
  "zoom",
  "animationModes",
  "blackout",
  "nativeAuto",
  "nativeSound",
  "multiHead",
  "independentHeads",
  "intensity",
  "strobe",
  "customGraphics",
  "customFrames",
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export const CAPABILITY_LABELS: Record<CapabilityId, string> = {
  pattern: "Built-in pattern selection",
  colour: "Colour selection",
  colourAnimation: "Colour animation",
  rotation: "Rotation",
  flipH: "Horizontal transformation",
  flipV: "Vertical transformation",
  positionH: "Horizontal position",
  positionV: "Vertical position",
  size: "Size",
  zoom: "Zoom / size animation",
  animationModes: "Animation modes",
  blackout: "Blackout (fixture-side off)",
  nativeAuto: "Fixture-native automatic mode",
  nativeSound: "Fixture-native sound-responsive mode",
  multiHead: "Multiple optical heads",
  independentHeads: "Independent head control",
  intensity: "Intensity / dimming",
  strobe: "Strobe / shutter",
  customGraphics: "Custom graphics",
  customFrames: "Custom frame streaming",
};

export type CapabilityStatus = "documented" | "provisional" | "verified" | "illustrative" | "unsupported";
export const STATUS_LABELS: Record<CapabilityStatus, string> = {
  documented: "Documented (manual only)",
  provisional: "Provisional interpretation",
  verified: "Verified",
  illustrative: "Illustrative (virtual only)",
  unsupported: "Not supported / not documented",
};
/** Rank used so a status can only be raised deliberately: higher = better known. */
export const STATUS_RANK: Record<CapabilityStatus, number> = { unsupported: 0, illustrative: 1, documented: 2, provisional: 3, verified: 4 };

export type ParameterKind = "discrete" | "continuous" | "option" | "toggle" | "none";

export interface Capability {
  id: CapabilityId;
  status: CapabilityStatus;
  /** Which parameter shape it exposes (none = a capability with no software-adjustable parameter). */
  parameter: ParameterKind;
  /** Units, where known (null = unknown — never guessed). */
  units: string | null;
  /** 1-based channel numbers within the profile's DMX mode (empty for non-DMX or unknown). */
  channels: number[];
  /** Where the information comes from, e.g. "PES manual p.1, CH6". */
  source: string;
  /** Known limitations, ambiguities, unknowns — shown to the user. */
  limitations: string[];
  /** The virtual preview can show something for this capability (it is then illustrative). */
  virtualPreview: boolean;
  /** Free-form note from verification. */
  note?: string;
  /** Verification record ids that support a `verified` status. */
  evidence?: string[];
}

export const capability = (c: Partial<Capability> & Pick<Capability, "id">): Capability => ({
  status: "unsupported",
  parameter: "none",
  units: null,
  channels: [],
  source: "",
  limitations: [],
  virtualPreview: false,
  ...c,
});

/** Physical output may only ever use verified capabilities. */
export const physicalEligible = (c: Capability): boolean => c.status === "verified";

export const isDocumented = (c: Capability): boolean => c.status === "documented" || c.status === "provisional" || c.status === "verified";

/** What an operator needs to understand at a glance. */
export function summariseCapabilities(caps: readonly Capability[]): { verified: number; provisional: number; documented: number; unsupported: number; total: number } {
  const n = { verified: 0, provisional: 0, documented: 0, unsupported: 0, total: caps.length };
  for (const c of caps) {
    if (c.status === "verified") n.verified++;
    else if (c.status === "provisional") n.provisional++;
    else if (c.status === "documented") n.documented++;
    else if (c.status === "unsupported") n.unsupported++;
  }
  return n;
}

/** Parameter requests against a capability: unsupported or unverified requests are reported, never silently emitted. */
export interface CapabilityCheck {
  ok: boolean;
  /** Allowed for the virtual preview (always true when the capability is documented or illustrative). */
  virtual: boolean;
  /** Allowed for physical output (verified only). */
  physical: boolean;
  reason: string | null;
}

export function checkCapability(caps: readonly Capability[], id: CapabilityId): CapabilityCheck {
  const c = caps.find((x) => x.id === id);
  if (!c || c.status === "unsupported") return { ok: false, virtual: false, physical: false, reason: `${CAPABILITY_LABELS[id]} is not supported by this fixture profile` };
  const physical = physicalEligible(c);
  return { ok: true, virtual: c.virtualPreview || c.status === "illustrative", physical, reason: physical ? null : `${CAPABILITY_LABELS[id]} is ${STATUS_LABELS[c.status].toLowerCase()} — not eligible for physical output` };
}
