/**
 * Capability-aware fixture registry (Phase L1): one description of every patched fixture, derived on demand
 * from the EXISTING patch (LightingConfig.fixtures), fixture definitions (fixtures.ts / QLC+ imports) and
 * output status (LightingService.statusOf) — no second fixture store.
 *
 * Capabilities come only from the fixture definition's channel types; nothing is assumed. Capabilities
 * that the definition format can't express yet (zoom, focus, prism, colour temperature) are listed in
 * CAPABILITIES for completeness but no fixture ever reports them — see docs/architecture/lighting-performance-integration.md.
 *
 * Connectivity is reported honestly in four levels:
 *   configured  — patched (always true here);
 *   enabled     — its universe has an output protocol selected;
 *   output      — that output's link state (Art-Net "connected" = a NODE answered ArtPoll; sACN/Open DMX can
 *                 only ever be "sending"; USB Pro "connected" = the interface answered);
 *   confirmed   — always false: DMX gives no per-fixture acknowledgement, so the app never claims a fixture works.
 */
import { CHANNEL_LABELS, INTENSITY_TYPES, findDef, modeOf, overlaps, type ChannelCapability, type ChannelType, type FixtureDef, type PatchedFixture } from "../fixtures";
import { buildParams, type FixtureParam } from "./parameters";
import type { IoStatus, LinkState, OutputKind, UniverseIo } from "../io";
import { OUTPUT_LABELS } from "../io";

export type Capability =
  | "dimmer"
  | "red"
  | "green"
  | "blue"
  | "white"
  | "amber"
  | "uv"
  | "colourWheel"
  | "colourTemperature"
  | "pan"
  | "tilt"
  | "gobo"
  | "goboRotation"
  | "prismRotation"
  | "iris"
  | "frost"
  | "maintenance"
  | "zoom"
  | "focus"
  | "prism"
  | "shutter"
  | "speed"
  | "effects"
  | "laser"
  | "generic"
  | "unknown";

/**
 * Every capability the registry knows about: whether fixture definitions can express it and whether the
 * performance controls drive it (Phase L2). "controlled" still needs the fixture's own definition to document it.
 */
export const CAPABILITIES: readonly { id: Capability; label: string; modelled: boolean; controlled: boolean }[] = [
  { id: "dimmer", label: "Dimmer", modelled: true, controlled: true },
  { id: "red", label: "Red", modelled: true, controlled: true },
  { id: "green", label: "Green", modelled: true, controlled: true },
  { id: "blue", label: "Blue", modelled: true, controlled: true },
  { id: "white", label: "White", modelled: true, controlled: true },
  { id: "amber", label: "Amber", modelled: true, controlled: true },
  { id: "uv", label: "UV", modelled: true, controlled: true },
  { id: "colourWheel", label: "Colour wheel (documented slots)", modelled: true, controlled: true },
  { id: "colourTemperature", label: "Colour temperature (CTO/CTB mixer)", modelled: true, controlled: true },
  { id: "pan", label: "Pan (+ fine)", modelled: true, controlled: true },
  { id: "tilt", label: "Tilt (+ fine)", modelled: true, controlled: true },
  { id: "gobo", label: "Gobo (documented slots)", modelled: true, controlled: true },
  { id: "goboRotation", label: "Gobo rotation (documented ranges)", modelled: true, controlled: true },
  { id: "prism", label: "Prism (documented ranges)", modelled: true, controlled: true },
  { id: "prismRotation", label: "Prism rotation (documented ranges)", modelled: true, controlled: true },
  { id: "zoom", label: "Zoom", modelled: true, controlled: true },
  { id: "focus", label: "Focus", modelled: true, controlled: true },
  { id: "iris", label: "Iris", modelled: true, controlled: true },
  { id: "frost", label: "Frost", modelled: true, controlled: true },
  { id: "speed", label: "Speed (pan/tilt speed when documented)", modelled: true, controlled: true },
  { id: "shutter", label: "Shutter / strobe", modelled: true, controlled: false },
  { id: "effects", label: "Effects / macros (fixture programs)", modelled: true, controlled: false },
  { id: "maintenance", label: "Service (reset, lamp, calibration)", modelled: true, controlled: false },
  { id: "laser", label: "Laser", modelled: true, controlled: false },
  { id: "generic", label: "Generic level", modelled: true, controlled: true },
  { id: "unknown", label: "Unknown channel", modelled: true, controlled: false },
];

const CAP_OF: Record<ChannelType, Capability> = {
  intensity: "dimmer",
  red: "red",
  green: "green",
  blue: "blue",
  white: "white",
  amber: "amber",
  uv: "uv",
  strobe: "shutter",
  pan: "pan",
  panFine: "pan",
  tilt: "tilt",
  tiltFine: "tilt",
  speed: "speed",
  colorWheel: "colourWheel",
  gobo: "gobo",
  goboRotation: "goboRotation",
  prism: "prism",
  prismRotation: "prismRotation",
  zoom: "zoom",
  focus: "focus",
  iris: "iris",
  frost: "frost",
  colorTemp: "colourTemperature",
  maintenance: "maintenance",
  macro: "effects",
  laser: "laser",
  unknown: "unknown",
  generic: "generic",
};

export interface FixtureChannelInfo {
  /** DMX address (1..512). */
  address: number;
  type: ChannelType;
  label: string;
  capabilities?: ChannelCapability[];
  reversed?: boolean;
  panTiltSpeed?: boolean;
}

export interface FixtureInfo {
  id: string;
  name: string;
  /** Definition category: par, bar, moving-head, strobe, dimmer, laser, other. */
  type: string;
  manufacturer: string;
  model: string;
  mode: string;
  protocol: OutputKind;
  protocolLabel: string;
  universe: number;
  address: number;
  channelCount: number;
  channels: FixtureChannelInfo[];
  capabilities: Capability[];
  /** Controllable parameters from the definition (Phase L2 parameter registry). */
  params: FixtureParam[];
  /** Stable performance pad slot (1..128): Lighting Dimmer fixture faders, Diagnostics, MIDI actions. */
  slot: number;
  /** Group ids this fixture belongs to. */
  groups: string[];
  /** Patched (always true for listed fixtures). */
  configured: true;
  /** Its universe has an output protocol. */
  enabled: boolean;
  /** The universe output's link state. */
  output: LinkState;
  /** Never true: DMX has no per-fixture acknowledgement. */
  confirmed: false;
  /** Can take colours from the performance controls (RGB channels, laser excluded). */
  canColour: boolean;
  /** Can take levels (dimmer, generic channel, or RGB scaled). */
  canDim: boolean;
  /** Has a dedicated dimmer channel. */
  hasDimmer: boolean;
  /** Excluded from performance control and why (laser, no definition), or null. */
  excluded: string | null;
  warnings: string[];
}

export interface RegistryInput {
  defs: FixtureDef[];
  fixtures: PatchedFixture[];
  universes: UniverseIo[];
  groups: { id: string; fixtureIds: string[] }[];
  status: (universe: number) => IoStatus;
  /** Stable fixture pad slots (fixture id → slot). Fixtures without one get the next free slot (not persisted here). */
  slots?: Record<string, number>;
}

const COLOUR_CAPS: readonly Capability[] = ["red", "green", "blue"];

/** Describe every patched fixture (in patch order). */
export function describeFixtures(input: RegistryInput): FixtureInfo[] {
  const groupsOf = new Map<string, string[]>();
  for (const g of input.groups) for (const id of g.fixtureIds) groupsOf.set(id, [...(groupsOf.get(id) ?? []), g.id]);
  const slots = assignFixtureSlots(input.fixtures.map((f) => f.id), input.slots ?? {});
  return input.fixtures.map((f) => describeFixture(f, input, groupsOf.get(f.id) ?? [], slots[f.id]));
}

/**
 * Stable fixture slots: keep every stored slot; fixtures without one take the lowest free slot, in patch order.
 * (Inserting, removing or reordering fixtures never moves another fixture's pad.)
 */
export function assignFixtureSlots(ids: readonly string[], stored: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const id of ids) {
    const s = stored[id];
    if (Number.isInteger(s) && s >= 1 && s <= MAX_FIXTURE_SLOTS && !used.has(s)) {
      out[id] = s;
      used.add(s);
    }
  }
  let next = 1;
  for (const id of ids) {
    if (out[id]) continue;
    while (used.has(next)) next++;
    out[id] = next;
    used.add(next);
  }
  return out;
}

export const MAX_FIXTURE_SLOTS = 128;

function describeFixture(f: PatchedFixture, input: RegistryInput, groups: string[], slot: number): FixtureInfo {
  const def = findDef(input.defs, f.defId);
  const mode = modeOf(input.defs, f);
  const channels: FixtureChannelInfo[] = [];
  for (let i = 0; i < f.channelCount; i++) {
    const c = mode?.channels[i];
    const type: ChannelType = c?.type ?? "unknown";
    channels.push({ address: f.address + i, type, label: c?.name ?? `${CHANNEL_LABELS.unknown} ${i + 1}`, ...(c?.capabilities ? { capabilities: c.capabilities } : {}), ...(c?.reversed ? { reversed: true } : {}), ...(c?.panTiltSpeed ? { panTiltSpeed: true } : {}) });
  }
  const caps = [...new Set(channels.map((c) => CAP_OF[c.type]))];
  const io = input.universes.find((u) => u.universe === f.universe);
  const protocol = io?.output ?? "none";
  const status = input.status(f.universe);
  const warnings: string[] = [];
  const laser = !!def?.laser || caps.includes("laser");
  const noDef = !def || !!def.placeholder;
  if (noDef) warnings.push("No fixture definition — channel functions unknown (import its QLC+ .qxf)");
  if (!mode && def) warnings.push(`Mode "${f.mode}" not in the definition`);
  const clash = overlaps(input.fixtures, f);
  if (clash.length) warnings.push(`Address conflict with ${clash.map((c) => c.name).join(", ")}`);
  if (f.address + f.channelCount - 1 > 512) warnings.push("Runs past DMX channel 512");
  if (protocol === "none") warnings.push(`Universe ${f.universe} has no output — nothing is sent to this fixture`);
  if (status.output === "error") warnings.push(`Output error: ${status.detail || "see Inputs / Outputs"}`);
  const hasDimmer = caps.includes("dimmer");
  const hasRgb = COLOUR_CAPS.every((x) => caps.includes(x));
  const excluded = laser ? "Laser — never driven by the performance controls" : noDef ? "No fixture definition" : null;
  return {
    id: f.id,
    name: f.name,
    type: def?.category ?? "other",
    manufacturer: def?.manufacturer ?? "Unknown",
    model: def?.model ?? f.defId,
    mode: mode?.name ?? f.mode,
    protocol,
    protocolLabel: OUTPUT_LABELS[protocol],
    universe: f.universe,
    address: f.address,
    channelCount: f.channelCount,
    channels,
    capabilities: caps,
    params: excluded ? [] : buildParams(channels),
    slot,
    groups,
    configured: true,
    enabled: protocol !== "none",
    output: status.output,
    confirmed: false,
    canColour: !excluded && hasRgb,
    canDim: !excluded && (hasDimmer || hasRgb || caps.includes("generic")),
    hasDimmer,
    excluded,
    warnings,
  };
}

/** Light-output channel types the performance layer may write (never position, strobe, effects, laser, unknown). */
export const PERFORM_TYPES = new Set<ChannelType>(["intensity", "red", "green", "blue", "white", "amber", "uv", "generic"]);
export const isLightOutput = (t: ChannelType): boolean => INTENSITY_TYPES.has(t);
