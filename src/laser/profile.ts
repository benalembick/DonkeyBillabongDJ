/**
 * Laser fixture profiles (Phase LS1A/LS1B). A profile = the fixture's DMX mode (verbatim from the manual), its
 * capabilities with verification status, and the ambiguities nobody has resolved yet.
 *
 * Built-in profiles are code constants (src/laser/pes.ts). What the operator learns later is stored as a small
 * overlay document (`LaserProfileState`, DocStore kind "laserprofile"); the effective profile is base ⊕ overlay.
 * Every overlay change bumps `stateRevision`, so saved content can say exactly which revision it referenced.
 *
 * Nothing in here can make a profile physical-eligible by itself — eligibility is decided from a verification
 * record (src/laser/verification.ts) and enforced by the output policy (src/laser/policy.ts).
 */
import { capability, STATUS_RANK, type Capability, type CapabilityId, type CapabilityStatus, CAPABILITY_IDS } from "./capability";
import type { FixtureDef } from "../lighting/fixtures";

export const PROFILE_SCHEMA = 1;

export type LaserRangeSemantics = "off" | "dmx-control" | "fixture-auto" | "fixture-sound" | "select" | "speed" | "unknown";

export interface LaserRange {
  min: number;
  max: number;
  /** The manual's wording (spelling kept). */
  label: string;
  semantics: LaserRangeSemantics;
  /** The manual is contradictory/unclear for these values — never emitted by an adapter. */
  ambiguous?: boolean;
  note?: string;
}

export type LaserChannelRole = "mode" | "pattern" | "rotation" | "flipH" | "flipV" | "positionH" | "positionV" | "size" | "colour";

export interface LaserChannel {
  /** 1-based offset inside the DMX mode. */
  offset: number;
  name: string;
  role: LaserChannelRole;
  ranges: LaserRange[];
  /** Value that is the fixture's documented "off/dark" state for this channel (0 unless documented otherwise). */
  dark: number;
}

export interface LaserMode {
  id: string;
  name: string;
  channelCount: number;
  channels: LaserChannel[];
}

export interface LaserAmbiguity {
  id: string;
  title: string;
  detail: string;
  /** Capabilities that cannot be verified until this is resolved. */
  affects: CapabilityId[];
  /** Safety-relevant: must be resolved (by documentation or independent assessment) before physical output. */
  safety: boolean;
}

export interface LaserVariant {
  id: "RG" | "RGY" | "RGB" | "monochrome";
  label: string;
  /** How the manual relates this variant to its channel tables. */
  tableNote: string;
}

export interface LaserFixtureProfile {
  schema: typeof PROFILE_SCHEMA;
  /** Stable id; also the generated FixtureDef id. */
  id: string;
  /** Bumped by code changes to the built-in data. */
  baseRevision: number;
  /** Bumped by every operator change (overlay). */
  stateRevision: number;
  manufacturer: string;
  model: string;
  mode: LaserMode;
  variants: LaserVariant[];
  selectedVariant: LaserVariant["id"];
  provenance: { document: string; pages: number; transcribedOn: string; note: string };
  capabilities: Capability[];
  ambiguities: LaserAmbiguity[];
  /** Documented number of built-in pattern slots (25 per the manual). Pattern DMX boundaries are NOT known. */
  patternSlots: number;
  status: "provisional" | "verified";
  /** Fail-closed default. Physical output also needs a verification record, an authorisation and every runtime condition. */
  outputEligibility: "virtual-only";
}

/** What saved content stores to say which revision of a profile it used. */
export interface ProfileRef {
  id: string;
  baseRevision: number;
  stateRevision: number;
}
export const profileRef = (p: LaserFixtureProfile): ProfileRef => ({ id: p.id, baseRevision: p.baseRevision, stateRevision: p.stateRevision });
export const sameProfileRevision = (a: ProfileRef, b: ProfileRef): boolean => a.id === b.id && a.baseRevision === b.baseRevision && a.stateRevision === b.stateRevision;

/** Operator-recorded changes to a built-in profile (DocStore kind "laserprofile"). */
export interface LaserProfileState {
  id: string;
  schema: typeof PROFILE_SCHEMA;
  updatedAt: number;
  baseRevision: number;
  stateRevision: number;
  selectedVariant: LaserVariant["id"] | null;
  capabilityStatus: Partial<Record<CapabilityId, { status: CapabilityStatus; note?: string; evidence?: string[] }>>;
  history: { stateRevision: number; at: number; summary: string }[];
}

export const emptyProfileState = (p: Pick<LaserFixtureProfile, "id" | "baseRevision">, now = Date.now()): LaserProfileState => ({
  id: p.id,
  schema: PROFILE_SCHEMA,
  updatedAt: now,
  baseRevision: p.baseRevision,
  stateRevision: 1,
  selectedVariant: null,
  capabilityStatus: {},
  history: [],
});

const isStatus = (v: unknown): v is CapabilityStatus => v === "documented" || v === "provisional" || v === "verified" || v === "illustrative" || v === "unsupported";

/** Tolerant loader: unknown fields dropped, bad values ignored, history bounded. */
export function migrateProfileState(raw: unknown): LaserProfileState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) throw new Error("laser profile state without id");
  const caps: LaserProfileState["capabilityStatus"] = {};
  const src = r.capabilityStatus && typeof r.capabilityStatus === "object" ? (r.capabilityStatus as Record<string, unknown>) : {};
  for (const id of CAPABILITY_IDS) {
    const c = src[id] as { status?: unknown; note?: unknown; evidence?: unknown } | undefined;
    if (c && isStatus(c.status)) caps[id] = { status: c.status, ...(typeof c.note === "string" ? { note: c.note.slice(0, 500) } : {}), ...(Array.isArray(c.evidence) ? { evidence: c.evidence.filter((e): e is string => typeof e === "string").slice(0, 20) } : {}) };
  }
  const hist = Array.isArray(r.history) ? r.history : [];
  return {
    id: r.id,
    schema: PROFILE_SCHEMA,
    updatedAt: Number.isFinite(r.updatedAt) ? (r.updatedAt as number) : Date.now(),
    baseRevision: Number.isInteger(r.baseRevision) ? (r.baseRevision as number) : 1,
    stateRevision: Number.isInteger(r.stateRevision) && (r.stateRevision as number) >= 1 ? (r.stateRevision as number) : 1,
    selectedVariant: r.selectedVariant === "RG" || r.selectedVariant === "RGY" || r.selectedVariant === "RGB" || r.selectedVariant === "monochrome" ? r.selectedVariant : null,
    capabilityStatus: caps,
    history: hist
      .filter((h): h is { stateRevision: number; at: number; summary: string } => !!h && typeof h === "object" && typeof (h as { summary?: unknown }).summary === "string")
      .slice(-50)
      .map((h) => ({ stateRevision: Number(h.stateRevision) || 1, at: Number(h.at) || 0, summary: String(h.summary).slice(0, 300) })),
  };
}

/** Effective profile = built-in data with the operator's recorded capability statuses applied. */
export function effectiveProfile(base: LaserFixtureProfile, state: LaserProfileState | null | undefined): LaserFixtureProfile {
  if (!state) return base;
  const caps = base.capabilities.map((c) => {
    const o = state.capabilityStatus[c.id];
    return o ? { ...c, status: o.status, ...(o.note ? { note: o.note } : {}), ...(o.evidence ? { evidence: o.evidence } : {}) } : c;
  });
  const allVerified = caps.filter((c) => c.status !== "unsupported" && c.status !== "illustrative").every((c) => c.status === "verified");
  return {
    ...base,
    stateRevision: state.stateRevision,
    selectedVariant: state.selectedVariant && base.variants.some((v) => v.id === state.selectedVariant) ? state.selectedVariant : base.selectedVariant,
    capabilities: caps,
    status: allVerified && base.ambiguities.every((a) => !a.safety) ? "verified" : "provisional",
  };
}

/** Raising a capability to `verified` needs evidence; lowering is always allowed. Returns an error string or null. */
export function statusChangeError(from: CapabilityStatus, to: CapabilityStatus, evidence: readonly string[] | undefined): string | null {
  if (to === "verified" && !(evidence && evidence.length)) return "Verified needs at least one evidence reference (a verification record id)";
  if (to === "illustrative") return "Illustrative is for virtual capabilities, not fixture capabilities";
  if (STATUS_RANK[to] > STATUS_RANK[from] && to === "verified" && from === "unsupported") return "A capability the manual does not document cannot be marked verified without recorded observation — record the evidence first";
  return null;
}

/** The FixtureDef the existing patch / DMX Desk / Fixtures UI use. Derived — the profile is the source of truth. */
export function profileToFixtureDef(p: LaserFixtureProfile): FixtureDef {
  return {
    id: p.id,
    manufacturer: p.manufacturer,
    model: `${p.model} — ${p.mode.name} (provisional)`,
    category: "laser",
    laser: true,
    source: `Laser Studio provisional profile · ${p.provenance.document} (manual transcription, unverified)`,
    modes: [
      {
        name: p.mode.name,
        channels: p.mode.channels.map((c) => ({
          name: c.name,
          type: "laser",
          capabilities: c.ranges.map((r) => ({ min: r.min, max: r.max, name: r.ambiguous ? `${r.label} [AMBIGUOUS — never sent]` : r.label })),
        })),
      },
    ],
  };
}

/** Which dark (documented off) value to force on each channel of a patched laser fixture (index 0 = first channel). */
export const darkValues = (p: LaserFixtureProfile): number[] => p.mode.channels.map((c) => c.dark);

export { capability };
