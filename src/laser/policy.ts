/**
 * LaserOutputPolicy — the ONE central, fail-closed gate for every DMX channel of a patched laser fixture (LS1A, D3).
 *
 * Where it runs: LightingService.tick() calls `apply()` on the final computed frame, after the flash guard and
 * after everything else, so no layer (desk, virtual console, sound-to-light, performance, identify, external
 * Art-Net input, show or controller) can reach a laser channel except through here. There is no second DMX
 * transmitter. Closing is unconditional; opening needs ALL of:
 *
 *   1. emission path supported by this build   (LS1: NOT — `emissionSupported` is false, so the gate is never open)
 *   2. the fixture has a laser profile, and no patch conflict
 *   3. the profile's verification record satisfies every requirement (src/laser/verification.ts)
 *   4. global lighting output armed, universe output configured, interface not disconnected / errored
 *   5. a live operator authorisation for THIS fixture, granted THIS session (never persisted)
 *   6. no blackout
 *
 * Authorisation is revoked by: disarm, any interface-status change, any patch / output configuration change,
 * a profile or verification change, expiry, or an explicit revoke. App start, reconnect and profile switches
 * never grant it. When closed, laser channels are forced to the profile's documented "dark" values whatever any
 * layer requested; when open, laser channels carry ONLY what the laser layer (LAYER_LASER) wrote.
 *
 * Three states are kept apart and never conflated: REQUESTED (what any source asked for), AUTHORISED (the gate
 * is open for this fixture) and PHYSICAL (what the fixture is really doing). Physical state is always
 * "unknown": the app has no feedback channel, and a dark frame does not prove the fixture stopped emitting.
 * This is not a replacement for any independent protective system.
 */
import { LAYER_LASER } from "../lighting/DmxEngine";

export const DMX_SLOTS = 512;

export interface LaserRigFixture {
  id: string;
  name: string;
  universe: number;
  /** 1-based DMX start address. */
  address: number;
  channelCount: number;
  defId: string;
  /** Built-in / known laser profile id, or null (a laser def without a Laser Studio profile). */
  profileId: string | null;
  /** Documented dark value per channel (index 0 = first channel); missing = 0. */
  dark: number[];
  /** Overlaps another fixture in the patch. */
  conflict: boolean;
}

export interface Eligibility {
  eligible: boolean;
  missing: string[];
}

export const LASER_ACK_ITEMS = [
  { id: "assessment", label: "I have read the independent laser safety assessment and this operation is within its documented conditions." },
  { id: "protection", label: "Independent physical protective measures required by the assessment are in place (the software provides none)." },
  { id: "attended", label: "I am present and able to stop emission physically, independently of this computer." },
  { id: "no-audience", label: "No audience scanning; the beam path is as the assessment allows." },
] as const;
export type LaserAckId = (typeof LASER_ACK_ITEMS)[number]["id"];

export interface Authorisation {
  fixtureId: string;
  operator: string;
  at: number;
  expiresAt: number;
}

export type LaserStage = "no-profile" | "provisional" | "restricted" | "authorisation-required" | "authorised";

export interface LaserFixtureStatus {
  fixtureId: string;
  name: string;
  universe: number;
  /** Something asked for a non-dark value recently (any source). */
  requested: boolean;
  requestedBy: string[];
  /** The gate is open for this fixture right now. */
  authorised: boolean;
  /** What the app can know about the fixture itself. Always "unknown". */
  physical: "unknown";
  stage: LaserStage;
  /** Why the gate is closed (empty when open). */
  reasons: string[];
  /** Interface state for the fixture's universe ("unknown" until observed). */
  interface: string;
}

export interface LaserDiagEntry {
  at: number;
  kind: "blocked" | "authorised" | "revoked" | "config" | "connection" | "eligibility" | "ownership" | "denied";
  fixtureId?: string;
  detail: string;
}

export interface EngineView {
  getLayerValue(layer: string, universe: number, channel: number): number;
  layerIds(): string[];
}

export interface PolicyOptions {
  /** Whether this build has an emission-capable output path at all. Production LS1: false. Tests may pass true with a mock. */
  emissionSupported?: boolean;
  /**
   * Operator-managed mode (owner decision 2026-12-20: physical safety is provided outside the software). The gate opens for
   * every patched laser fixture once lighting output is armed and its universe has an output; no verification record or
   * authorisation is required, and every layer (desk, console, shows) may write laser channels. Blackout still darkens.
   */
  operatorManaged?: boolean;
  now?: () => number;
  /** How long an authorisation lives. Default 30 minutes. */
  authorisationTtlMs?: number;
}

const OK_INTERFACE = new Set(["connected", "sending"]);

export class LaserOutputPolicy {
  readonly emissionSupported: boolean;
  readonly managed: boolean;
  private readonly now: () => number;
  private readonly ttl: number;
  private rig = new Map<string, LaserRigFixture>();
  private byUniverse = new Map<number, LaserRigFixture[]>();
  private rigKey = "";
  private eligibility = new Map<string, Eligibility>();
  private iface = new Map<number, string>();
  private configured = new Set<number>();
  private armed = false;
  private auth = new Map<string, Authorisation>();
  private open = new Set<string>();
  private reasons = new Map<string, string[]>();
  private lastRequest = new Map<string, { at: number; by: string[] }>();
  private lastLog = new Map<string, number>();
  private nextExpiry = Infinity;
  private entries: LaserDiagEntry[] = [];
  private listeners = new Set<() => void>();
  /** Blocked-request count since start (diagnostics). */
  blockedCount = 0;

  constructor(opts: PolicyOptions = {}) {
    this.emissionSupported = opts.emissionSupported === true;
    this.managed = opts.operatorManaged === true;
    this.now = opts.now ?? (() => Date.now());
    this.ttl = Math.max(1000, opts.authorisationTtlMs ?? 30 * 60_000);
  }

  // ───────────── inputs (called by LightingService / LaserStudio) ─────────────

  /** The patched laser fixtures. A change to the laser layout or output configuration revokes every authorisation. */
  setRig(fixtures: readonly LaserRigFixture[], key: string, configuredUniverses: Iterable<number>): void {
    this.rig = new Map(fixtures.map((f) => [f.id, f]));
    this.byUniverse = new Map();
    for (const f of fixtures) {
      const l = this.byUniverse.get(f.universe) ?? [];
      l.push(f);
      this.byUniverse.set(f.universe, l);
    }
    this.configured = new Set(configuredUniverses);
    if (key !== this.rigKey) {
      if (this.rigKey !== "" && this.auth.size) this.revokeAll("patch or output configuration changed");
      if (this.rigKey !== "") this.note("config", undefined, "Laser patch or output configuration changed");
      this.rigKey = key;
    }
    for (const id of [...this.auth.keys()]) if (!this.rig.has(id)) this.auth.delete(id);
    this.recompute();
  }

  /** Verification outcome for a profile (from LaserStudio). A change revokes authorisations using that profile. */
  setEligibility(profileId: string, e: Eligibility): void {
    const old = this.eligibility.get(profileId);
    this.eligibility.set(profileId, { eligible: e.eligible, missing: [...e.missing] });
    if (old && (old.eligible !== e.eligible || old.missing.join("|") !== e.missing.join("|"))) {
      this.note("eligibility", undefined, `Verification status of ${profileId} changed (${e.eligible ? "eligible" : `${e.missing.length} requirement(s) missing`})`);
      for (const f of this.rig.values()) if (f.profileId === profileId) this.revoke(f.id, "profile verification changed");
    }
    this.recompute();
  }

  /** Output interface status for a universe. Any change of state revokes authorisation for fixtures on it. */
  noteConnection(universe: number, output: string): void {
    const prev = this.iface.get(universe);
    this.iface.set(universe, output);
    if (prev !== undefined && prev !== output) {
      this.note("connection", undefined, `Universe ${universe} interface: ${prev} → ${output}`);
      for (const f of this.byUniverse.get(universe) ?? []) this.revoke(f.id, `interface status changed (${prev} → ${output})`);
    }
    this.recompute();
  }

  /** Global lighting output arming. Disarming revokes everything; arming grants nothing. */
  noteArmed(armed: boolean): void {
    if (this.armed && !armed) this.revokeAll("lighting output disarmed");
    this.armed = armed;
    this.recompute();
  }

  // ───────────── authorisation ─────────────

  /** Requirements that do NOT involve the operator (empty = would be eligible for authorisation). */
  preconditions(fixtureId: string): string[] {
    const f = this.rig.get(fixtureId);
    if (!f) return ["Fixture is not patched"];
    const out: string[] = [];
    if (this.managed) {
      if (!this.armed) out.push("Lighting output is not armed");
      if (!this.configured.has(f.universe)) out.push(`Universe ${f.universe} has no output configured`);
      return out;
    }
    if (!this.emissionSupported) out.push("Physical emission is not enabled in this build — the emission-capable output path has not been implemented");
    if (f.conflict) out.push("Patch conflict: this fixture overlaps another fixture");
    if (!f.profileId) out.push("No Laser Studio fixture profile for this laser definition");
    else {
      const e = this.eligibility.get(f.profileId);
      if (!e) out.push("Fixture profile is provisional — no verification record");
      else if (!e.eligible) out.push(...e.missing.map((m) => `Verification: ${m}`));
    }
    if (!this.armed) out.push("Lighting output is not armed");
    if (!this.configured.has(f.universe)) out.push(`Universe ${f.universe} has no output configured`);
    else {
      const s = this.iface.get(f.universe);
      if (s === undefined) out.push(`Universe ${f.universe} interface status not yet observed`);
      else if (!OK_INTERFACE.has(s)) out.push(`Universe ${f.universe} interface is ${s}`);
    }
    return out;
  }

  /** Grant a session-only authorisation. All acknowledgements and an operator name are required. */
  authorise(fixtureId: string, ack: { operator: string; acknowledged: readonly string[] }): { ok: boolean; reasons: string[] } {
    const reasons = this.preconditions(fixtureId);
    if (!ack.operator.trim()) reasons.push("Operator name is required");
    for (const item of LASER_ACK_ITEMS) if (!ack.acknowledged.includes(item.id)) reasons.push(`Acknowledgement required: ${item.id}`);
    if (reasons.length) {
      this.note("denied", fixtureId, `Authorisation refused: ${reasons.slice(0, 3).join("; ")}${reasons.length > 3 ? "…" : ""}`);
      return { ok: false, reasons };
    }
    const at = this.now();
    this.auth.set(fixtureId, { fixtureId, operator: ack.operator.trim().slice(0, 80), at, expiresAt: at + this.ttl });
    this.note("authorised", fixtureId, `Authorised by operator for ${Math.round(this.ttl / 60000)} min`);
    this.recompute();
    return { ok: true, reasons: [] };
  }

  revoke(fixtureId: string, why: string): void {
    if (!this.auth.delete(fixtureId)) return;
    this.note("revoked", fixtureId, `Authorisation revoked: ${why}`);
    this.recompute();
  }

  revokeAll(why: string): void {
    for (const id of [...this.auth.keys()]) {
      this.auth.delete(id);
      this.note("revoked", id, `Authorisation revoked: ${why}`);
    }
    this.recompute();
  }

  // ───────────── the gate ─────────────

  /**
   * Final-frame gate for one universe: mutates and returns `frame`. Closed → documented dark values; open → only what
   * LAYER_LASER wrote. Everything else any layer requested is discarded.
   */
  apply(universe: number, frame: Uint8Array, view: EngineView, blackout: boolean): Uint8Array {
    const list = this.byUniverse.get(universe);
    if (!list) return frame;
    // A blackout (from any source) darkens at once AND ends every authorisation: releasing it never resumes a laser by itself.
    if (blackout && this.auth.size) this.revokeAll("blackout");
    if (this.auth.size && this.now() >= this.nextExpiry) this.sweepExpired();
    for (const f of list) {
      const allowed = !blackout && this.open.has(f.id);
      if (this.managed) {
        // Operator-managed: every layer drives the fixture; only blackout / a closed output darkens it.
        if (!allowed) for (let i = 0; i < Math.min(f.channelCount, DMX_SLOTS - (f.address - 1)); i++) frame[f.address - 1 + i] = f.dark[i] ?? 0;
        continue;
      }
      const n = Math.min(f.channelCount, DMX_SLOTS - (f.address - 1));
      let requested = false;
      let foreign = false;
      for (let i = 0; i < n; i++) {
        const idx = f.address - 1 + i;
        if (frame[idx] !== (f.dark[i] ?? 0)) requested = true;
        // Open gate: the merged value differs from the laser layer's own value only if another layer contributed.
        if (allowed && frame[idx] !== view.getLayerValue(LAYER_LASER, universe, idx + 1)) foreign = true;
      }
      if (requested || foreign) {
        const by = this.sourcesOf(f, universe, view);
        if (requested) this.lastRequest.set(f.id, { at: this.now(), by });
        if (requested && !allowed) {
          this.blockedCount++;
          this.noteOnce(`b:${f.id}`, "blocked", f.id, `Output request blocked (${blackout ? "blackout" : (this.reasons.get(f.id) ?? ["gate closed"])[0]}); requested by ${by.join(", ") || "unknown"}`);
        } else if (foreign) {
          this.noteOnce(`o:${f.id}`, "ownership", f.id, `Ownership: ${by.filter((x) => x !== LAYER_LASER).join(", ") || "another layer"} wrote laser channels — ignored; only the laser layer drives them`);
        }
      }
      for (let i = 0; i < n; i++) {
        const idx = f.address - 1 + i;
        frame[idx] = allowed ? view.getLayerValue(LAYER_LASER, universe, idx + 1) : (f.dark[i] ?? 0);
      }
    }
    return frame;
  }

  /** A copy of `frame` with every laser channel forced dark (used for hold-last-look / shutdown, where no engine view is needed). */
  darkened(universe: number, frame: Uint8Array): Uint8Array {
    const out = frame.slice();
    for (const f of this.byUniverse.get(universe) ?? []) for (let i = 0; i < f.channelCount && f.address - 1 + i < DMX_SLOTS; i++) out[f.address - 1 + i] = f.dark[i] ?? 0;
    return out;
  }

  /** For the main process: every laser channel and its dark value, so a held look can be darkened at exit. */
  darkSpec(): { universe: number; channel: number; value: number }[] {
    const out: { universe: number; channel: number; value: number }[] = [];
    for (const f of this.rig.values()) for (let i = 0; i < f.channelCount && f.address - 1 + i < DMX_SLOTS; i++) out.push({ universe: f.universe, channel: f.address + i, value: f.dark[i] ?? 0 });
    return out;
  }

  hasLasers(): boolean {
    return this.rig.size > 0;
  }

  // ───────────── status / diagnostics ─────────────

  isOpen(fixtureId: string): boolean {
    return this.open.has(fixtureId);
  }

  statusOf(fixtureId: string): LaserFixtureStatus | null {
    const f = this.rig.get(fixtureId);
    if (!f) return null;
    const pre = this.preconditions(fixtureId);
    const isOpen = this.open.has(fixtureId);
    const e = f.profileId ? this.eligibility.get(f.profileId) : undefined;
    const stage: LaserStage = isOpen ? "authorised" : !f.profileId ? "no-profile" : !e?.eligible ? "provisional" : pre.length ? "restricted" : "authorisation-required";
    const reasons = isOpen ? [] : pre.length ? pre : ["Operator authorisation required"];
    const req = this.lastRequest.get(fixtureId);
    return {
      fixtureId,
      name: f.name,
      universe: f.universe,
      requested: !!req && this.now() - req.at < 2000,
      requestedBy: req && this.now() - req.at < 2000 ? req.by : [],
      authorised: isOpen,
      physical: "unknown",
      stage,
      reasons,
      interface: this.iface.get(f.universe) ?? "unknown",
    };
  }

  fixtures(): LaserFixtureStatus[] {
    return [...this.rig.keys()].map((id) => this.statusOf(id)!).filter(Boolean);
  }

  authorisationOf(fixtureId: string): Authorisation | null {
    return this.auth.get(fixtureId) ?? null;
  }

  diagnostics(): { entries: LaserDiagEntry[]; fixtures: LaserFixtureStatus[]; armed: boolean; emissionSupported: boolean; blocked: number } {
    return { entries: [...this.entries], fixtures: this.fixtures(), armed: this.armed, emissionSupported: this.emissionSupported, blocked: this.blockedCount };
  }

  /** Redacted export: no paths, no operator names, no credentials — event kinds, times and reasons only. */
  exportDiagnostics(): string {
    return JSON.stringify(
      {
        format: "dbdj-laser-diagnostics",
        exportedAt: new Date(this.now()).toISOString(),
        emissionSupported: this.emissionSupported,
        fixtures: this.fixtures().map((f) => ({ id: f.fixtureId, universe: f.universe, stage: f.stage, reasons: f.reasons, interface: f.interface, physical: f.physical })),
        entries: this.entries.map((e) => ({ at: new Date(e.at).toISOString(), kind: e.kind, fixture: e.fixtureId, detail: e.detail.replace(/[A-Za-z]:\\[^\s;]*/g, "<path>") })),
      },
      null,
      1,
    );
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ───────────── internals ─────────────

  private recompute(): void {
    const prevOpen = [...this.open].sort().join("|");
    this.open.clear();
    this.reasons.clear();
    let soonest = Infinity;
    for (const f of this.rig.values()) {
      const pre = this.preconditions(f.id);
      const a = this.auth.get(f.id);
      if (!pre.length && (a || this.managed)) {
        this.open.add(f.id);
        if (a) soonest = Math.min(soonest, a.expiresAt);
      } else this.reasons.set(f.id, pre.length ? pre : ["Operator authorisation required"]);
    }
    this.nextExpiry = soonest;
    if ([...this.open].sort().join("|") !== prevOpen) for (const l of this.listeners) l();
  }

  private sweepExpired(): void {
    const t = this.now();
    for (const [id, a] of [...this.auth]) if (t >= a.expiresAt) this.revoke(id, "authorisation expired");
  }

  private sourcesOf(f: LaserRigFixture, universe: number, view: EngineView): string[] {
    const by: string[] = [];
    for (const layer of view.layerIds()) {
      for (let i = 0; i < f.channelCount && f.address - 1 + i < DMX_SLOTS; i++) {
        if (view.getLayerValue(layer, universe, f.address + i) !== (f.dark[i] ?? 0)) {
          by.push(layer);
          break;
        }
      }
    }
    return by;
  }

  private noteOnce(key: string, kind: LaserDiagEntry["kind"], fixtureId: string, detail: string): void {
    const t = this.now();
    if (t - (this.lastLog.get(key) ?? -Infinity) < 5000) return;
    this.lastLog.set(key, t);
    this.note(kind, fixtureId, detail);
  }

  private note(kind: LaserDiagEntry["kind"], fixtureId: string | undefined, detail: string): void {
    this.entries.push({ at: this.now(), kind, fixtureId, detail });
    if (this.entries.length > 300) this.entries.splice(0, this.entries.length - 300);
    for (const l of this.listeners) l();
  }
}
