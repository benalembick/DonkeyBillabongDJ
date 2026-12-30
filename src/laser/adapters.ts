/**
 * Laser output adapter architecture (Phase LS1A). Keeps four things apart:
 *
 *   semantic intent  →  compatibility resolution (against the profile's capabilities)  →  adapter  →  representation
 *
 * A show never stores raw DMX; it stores intent. The resolver says what the fixture profile can and cannot do and
 * why. Unsupported or unverified capabilities are REPORTED and omitted — never approximated, never silently sent.
 * Adapters: `VirtualAdapter` (preview only, always safe) and `DmxPatternAdapter` (maps verified capabilities onto the
 * existing DmxEngine's LAYER_LASER; every value still has to pass LaserOutputPolicy, which in this build is closed).
 * Future kinds (advanced DMX, ILDA, network, vector frames) implement the same interface with their own intent family.
 */
import { checkCapability, CAPABILITY_LABELS, type CapabilityId } from "./capability";
import type { LaserChannel, LaserFixtureProfile, LaserRange } from "./profile";
import { LAYER_LASER, type DmxEngine } from "../lighting/DmxEngine";

export interface LaserIntent {
  /** false = dark; undefined = inherit. */
  emit?: boolean;
  /** Fixture pattern slot (1-based). The profile must document how to select it. */
  pattern?: { slot: number };
  colour?: { id: string };
  rotation?: { mode: "angle" | "spin"; value: number; direction?: "A" | "B" };
  flip?: { h?: number; v?: number };
  position?: { h?: number; v?: number };
  size?: { value: number };
  /** Who asked (provenance for diagnostics). */
  source: string;
}

export interface ResolvedLaserState {
  profileId: string;
  /** What the virtual preview may show (documented or illustrative capabilities). */
  virtual: Partial<Record<CapabilityId, unknown>>;
  /** What a physical adapter may send (verified capabilities only). */
  physical: Partial<Record<CapabilityId, unknown>>;
  /** Requested but not supported by the profile at all. */
  unsupported: { capability: CapabilityId; reason: string }[];
  /** Requested, supported, but not verified (or with unknown mapping) — blocked from physical output. */
  physicalBlocked: { capability: CapabilityId; reason: string }[];
  /** Always illustrative until geometry/response are verified. */
  accuracy: "illustrative";
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Resolve intent against a profile. Pure. */
export function resolveIntent(profile: LaserFixtureProfile, intent: LaserIntent): ResolvedLaserState {
  const out: ResolvedLaserState = { profileId: profile.id, virtual: {}, physical: {}, unsupported: [], physicalBlocked: [], accuracy: "illustrative" };
  const want = (id: CapabilityId, value: unknown, tableKnown = true) => {
    const c = checkCapability(profile.capabilities, id);
    if (!c.ok) {
      out.unsupported.push({ capability: id, reason: c.reason ?? `${CAPABILITY_LABELS[id]} unsupported` });
      return;
    }
    if (c.virtual) out.virtual[id] = value;
    if (c.physical && tableKnown) out.physical[id] = value;
    else out.physicalBlocked.push({ capability: id, reason: !c.physical ? (c.reason ?? "not verified") : `${CAPABILITY_LABELS[id]}: DMX mapping not documented` });
  };
  if (intent.emit !== undefined) want("blackout", intent.emit);
  // Pattern slot → DMX needs a documented boundary table; the PES manual has none, so it can never be sent.
  if (intent.pattern) want("pattern", intent.pattern.slot, false);
  if (intent.colour) want("colour", intent.colour.id, false);
  if (intent.rotation) want("rotation", { ...intent.rotation, value: clamp01(intent.rotation.value) });
  if (intent.flip?.h !== undefined) want("flipH", clamp01(intent.flip.h));
  if (intent.flip?.v !== undefined) want("flipV", clamp01(intent.flip.v));
  if (intent.position?.h !== undefined) want("positionH", clamp01(intent.position.h));
  if (intent.position?.v !== undefined) want("positionV", clamp01(intent.position.v));
  if (intent.size) want("size", clamp01(intent.size.value));
  return out;
}

export interface LaserOutputAdapter {
  readonly kind: "virtual" | "dmx-pattern" | "dmx-advanced" | "ilda" | "network" | "vector";
  readonly physical: boolean;
  apply(state: ResolvedLaserState): void;
  /** Idempotent: put the representation in its dark state. */
  dark(): void;
}

/** Preview-only adapter: remembers the last resolved state for renderers; can never transmit. */
export class VirtualAdapter implements LaserOutputAdapter {
  readonly kind = "virtual" as const;
  readonly physical = false as const;
  last: ResolvedLaserState | null = null;
  private listeners = new Set<(s: ResolvedLaserState | null) => void>();
  apply(state: ResolvedLaserState): void {
    this.last = state;
    for (const l of this.listeners) l(state);
  }
  dark(): void {
    this.last = null;
    for (const l of this.listeners) l(null);
  }
  subscribe(cb: (s: ResolvedLaserState | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

/** The mid-point of a range: never a boundary value (boundaries are where the manual is least reliable). */
const mid = (r: LaserRange) => Math.round((r.min + r.max) / 2);
const scale = (r: LaserRange, v: number) => Math.round(r.min + clamp01(v) * (r.max - r.min));
const rangeOf = (ch: LaserChannel, sem: LaserRange["semantics"], pick: (r: LaserRange) => boolean = () => true) => ch.ranges.find((r) => r.semantics === sem && !r.ambiguous && pick(r));

/**
 * Maps VERIFIED capabilities onto the profile's DMX channels and writes them to LAYER_LASER of the existing DmxEngine.
 * It never selects the fixture's autonomous modes, never emits an ambiguous value, and has no pattern/colour table to
 * use (none is documented). The output policy still decides whether anything reaches the fixture.
 */
export class DmxPatternAdapter implements LaserOutputAdapter {
  readonly kind = "dmx-pattern" as const;
  readonly physical = true as const;
  constructor(private engine: DmxEngine, private profile: LaserFixtureProfile, private at: { universe: number; address: number }) {}

  channelValues(state: ResolvedLaserState): Map<number, number> {
    const vals = new Map<number, number>();
    const chOf = (role: LaserChannel["role"]) => this.profile.mode.channels.find((c) => c.role === role);
    const set = (c: LaserChannel | undefined, v: number) => c && vals.set(c.offset, Math.max(0, Math.min(255, v)));
    const p = state.physical;
    const mode = chOf("mode");
    if (mode) {
      if (p.blackout === false) set(mode, mode.dark);
      else if (p.blackout === true) {
        const r = rangeOf(mode, "dmx-control");
        if (r) set(mode, mid(r));
      }
    }
    const sel = (role: LaserChannel["role"], v: number | undefined) => {
      const c = chOf(role);
      const r = c && rangeOf(c, "select");
      if (c && r && v !== undefined) set(c, scale(r, v));
    };
    sel("flipH", p.flipH as number | undefined);
    sel("flipV", p.flipV as number | undefined);
    sel("positionH", p.positionH as number | undefined);
    sel("positionV", p.positionV as number | undefined);
    sel("size", p.size as number | undefined);
    const rot = p.rotation as { mode: "angle" | "spin"; value: number; direction?: "A" | "B" } | undefined;
    const rc = chOf("rotation");
    if (rot && rc) {
      if (rot.mode === "angle") {
        const r = rangeOf(rc, "select");
        if (r) set(rc, scale(r, rot.value));
      } else {
        const speeds = rc.ranges.filter((x) => x.semantics === "speed");
        const r = rot.direction === "B" ? speeds[1] : speeds[0];
        if (r) set(rc, scale(r, rot.value));
      }
    }
    return vals;
  }

  apply(state: ResolvedLaserState): void {
    const base = this.at.address;
    const vals = this.channelValues(state);
    this.engine.setChannels(LAYER_LASER, this.at.universe, [...vals].map(([offset, v]) => [base + offset - 1, v] as [number, number]));
  }

  dark(): void {
    this.engine.setChannels(
      LAYER_LASER,
      this.at.universe,
      this.profile.mode.channels.map((c) => [this.at.address + c.offset - 1, c.dark] as [number, number]),
    );
  }
}
