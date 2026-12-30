/**
 * The single DMX state for the whole app: Universe → Channel → Value (0–255).
 *
 * Every control source writes into its own *layer* (desk, sound-to-light, Art-Net
 * input; later scenes, chases, MIDI, Auto DJ lighting). The output of a universe
 * is the HTP (highest-takes-precedence) merge of all layers — except channels a
 * layer has *claimed* (LTP: e.g. sound-to-light movement owns pan/tilt, which must
 * never be "the highest of two positions") — then the grand master is applied to
 * intensity channels, then blackout. Layers are never
 * modified by master/blackout, so releasing blackout restores the exact state.
 *
 * No UI or hardware code lives here: the desk and virtual console read/write
 * layers, output providers read computed frames.
 */
import { Emitter } from "../core/events";
import { DMX_SLOTS } from "./protocol";

export type LayerId = string;
export const LAYER_DESK = "desk";
export const LAYER_SOUND = "sound";
export const LAYER_INPUT = "input";
/** Launchpad / performance controls (colours, levels, scenes): claims what it sets (Phase L1). */
export const LAYER_PERFORM = "perform";
/** Diagnostics fixture identification (low-intensity, steady). Highest claim priority below blackout. */
export const LAYER_IDENTIFY = "identify";
/**
 * Laser Studio's layer (Phase LS1A). The ONLY layer whose values can reach a laser fixture's channels, and only through
 * LaserOutputPolicy (src/laser/policy.ts). Nothing writes it in LS1 — there is no emission path yet.
 */
export const LAYER_LASER = "laser";

export class DmxEngine extends Emitter<{ change: void }> {
  private universes = new Set<number>([1]);
  /** layer → universe → 512 values (index 0 = channel 1). */
  private layers = new Map<LayerId, Map<number, Uint8Array>>();
  /** universe → 1 where the grand master applies (light output channels). */
  private masterMask = new Map<number, Uint8Array>();
  private master = 1;
  private blackout = false;
  /** layer → universe → 1 where that layer's value replaces the HTP merge. */
  private claims = new Map<LayerId, Map<number, Uint8Array>>();
  /** universe → channel indexes (0-based) whose output is inverted (255 − v). */
  private inverted = new Map<number, Set<number>>();
  /** Claim priority per layer (higher is applied later, so it wins). Default 0. */
  private claimPriority = new Map<LayerId, number>();
  /** Freeze: the merged look (before master/blackout) held per universe; null = live. */
  private frozen: Map<number, Uint8Array> | null = null;
  /** Bumped on every change: cheap "did anything change" check for UIs and outputs. */
  version = 0;

  // ─────────────── universes ───────────────

  getUniverses(): number[] {
    return [...this.universes].sort((a, b) => a - b);
  }

  addUniverse(u: number): void {
    if (!Number.isInteger(u) || u < 1 || u > 32767 || this.universes.has(u)) return;
    this.universes.add(u);
    this.touch();
  }

  removeUniverse(u: number): void {
    if (!this.universes.delete(u)) return;
    for (const l of this.layers.values()) l.delete(u);
    for (const c of this.claims.values()) c.delete(u);
    this.masterMask.delete(u);
    this.touch();
  }

  // ─────────────── layers ───────────────

  private buf(layer: LayerId, u: number): Uint8Array {
    let l = this.layers.get(layer);
    if (!l) this.layers.set(layer, (l = new Map()));
    let b = l.get(u);
    if (!b) l.set(u, (b = new Uint8Array(DMX_SLOTS)));
    return b;
  }

  /** Channel is 1-based (1..512); value clamped to 0..255. */
  setChannel(layer: LayerId, u: number, channel: number, value: number): void {
    if (!this.universes.has(u) || channel < 1 || channel > DMX_SLOTS) return;
    const v = Math.max(0, Math.min(255, Math.round(value)));
    const b = this.buf(layer, u);
    if (b[channel - 1] === v) return;
    b[channel - 1] = v;
    this.touch();
  }

  /** Several channels at once (one change notification). */
  setChannels(layer: LayerId, u: number, values: Iterable<[channel: number, value: number]>): void {
    if (!this.universes.has(u)) return;
    const b = this.buf(layer, u);
    let changed = false;
    for (const [c, value] of values) {
      if (c < 1 || c > DMX_SLOTS) continue;
      const v = Math.max(0, Math.min(255, Math.round(value)));
      if (b[c - 1] !== v) {
        b[c - 1] = v;
        changed = true;
      }
    }
    if (changed) this.touch();
  }

  /** Replace a whole layer for a universe (e.g. sound-to-light writes its frame). */
  writeLayer(layer: LayerId, u: number, frame: Uint8Array): void {
    if (!this.universes.has(u)) return;
    const b = this.buf(layer, u);
    let changed = false;
    for (let i = 0; i < DMX_SLOTS; i++) {
      const v = frame[i] ?? 0;
      if (b[i] !== v) {
        b[i] = v;
        changed = true;
      }
    }
    if (changed) this.touch();
  }

  getLayerValue(layer: LayerId, u: number, channel: number): number {
    return this.layers.get(layer)?.get(u)?.[channel - 1] ?? 0;
  }

  /** Every layer that has been written to (diagnostics: who asked for a laser channel). */
  layerIds(): LayerId[] {
    return [...this.layers.keys()];
  }

  getLayer(layer: LayerId, u: number): Uint8Array {
    return this.buf(layer, u);
  }

  /**
   * Let a layer own channels outright (LTP) instead of HTP-merging them — for position
   * channels. `channels` are 1-based; empty or null releases the claim.
   */
  claimChannels(layer: LayerId, u: number, channels: Iterable<number> | null): void {
    const mask = new Uint8Array(DMX_SLOTS);
    let any = false;
    for (const c of channels ?? []) if (c >= 1 && c <= DMX_SLOTS) (mask[c - 1] = 1), (any = true);
    let l = this.claims.get(layer);
    const prev = l?.get(u);
    if (!any && !prev) return;
    if (prev && any && prev.every((v, i) => v === mask[i])) return;
    if (!l) this.claims.set(layer, (l = new Map()));
    if (any) l.set(u, mask);
    else l.delete(u);
    this.touch();
  }

  /**
   * When two layers claim the same channel, the higher priority wins (applied last). Used so the
   * performance layer (a deliberate manual look) beats sound-to-light's channel links, and
   * identification beats both.
   */
  setClaimPriority(layer: LayerId, priority: number): void {
    this.claimPriority.set(layer, priority);
    this.touch();
  }

  /** Channels a layer has claimed in a universe (1-based), for diagnostics. */
  claimedChannels(layer: LayerId, u: number): number[] {
    const m = this.claims.get(layer)?.get(u);
    const out: number[] = [];
    if (m) for (let i = 0; i < DMX_SLOTS; i++) if (m[i]) out.push(i + 1);
    return out;
  }

  // ─────────────── freeze ───────────────

  /**
   * Freeze holds the current merged look of every universe (layers keep changing underneath, but
   * nothing new reaches the output). Master, inversion and blackout still apply on top — blackout always wins.
   */
  setFrozen(on: boolean): void {
    if (on === (this.frozen !== null)) return;
    if (on) {
      const snap = new Map<number, Uint8Array>();
      for (const u of this.universes) snap.set(u, this.merge(u, new Uint8Array(DMX_SLOTS)));
      this.frozen = snap;
    } else this.frozen = null;
    this.touch();
  }

  isFrozen(): boolean {
    return this.frozen !== null;
  }

  clearLayer(layer: LayerId, u?: number): void {
    const l = this.layers.get(layer);
    if (!l) return;
    for (const [uu, b] of l) if (u === undefined || uu === u) b.fill(0);
    this.touch();
  }

  // ─────────────── master / blackout ───────────────

  /** Which channels of a universe the grand master scales (1 = light output). Unpatched channels count as intensity. */
  setMasterMask(u: number, mask: Uint8Array): void {
    this.masterMask.set(u, mask);
    this.touch();
  }

  /** Output curves for a universe (replaces previous ones). Channel numbers are 1-based. */
  setInvertedChannels(u: number, channels: number[]): void {
    this.inverted.set(u, new Set(channels.filter((c) => c >= 1 && c <= DMX_SLOTS).map((c) => c - 1)));
    this.touch();
  }

  getMaster(): number {
    return this.master;
  }

  setMaster(v: number): void {
    const m = Math.max(0, Math.min(1, v));
    if (m === this.master) return;
    this.master = m;
    this.touch();
  }

  isBlackout(): boolean {
    return this.blackout;
  }

  setBlackout(on: boolean): void {
    if (on === this.blackout) return;
    this.blackout = on;
    this.touch();
  }

  // ─────────────── output ───────────────

  /** Final values sent to the fixtures for a universe (index 0 = channel 1). */
  compute(u: number, out: Uint8Array = new Uint8Array(DMX_SLOTS)): Uint8Array {
    out.fill(0);
    if (this.blackout || !this.universes.has(u)) return out;
    const held = this.frozen?.get(u);
    if (held) out.set(held);
    else this.merge(u, out);
    if (this.master < 1) {
      const mask = this.masterMask.get(u);
      for (let i = 0; i < DMX_SLOTS; i++) if (!mask || mask[i]) out[i] = Math.round(out[i] * this.master);
    }
    const inv = this.inverted.get(u);
    if (inv) for (const i of inv) out[i] = 255 - out[i];
    return out;
  }

  /** Which channels the grand master scales (light output), or null if not set. */
  intensityMask(u: number): Uint8Array | null {
    return this.masterMask.get(u) ?? null;
  }

  /**
   * Phase L2: the merged look of a universe before master / inversion / blackout, optionally WITHOUT some layers
   * (e.g. what the desk and sound-to-light alone would show: the start point of a performance fade).
   */
  merged(u: number, exclude: readonly LayerId[] = []): Uint8Array {
    return this.merge(u, new Uint8Array(DMX_SLOTS), exclude);
  }

  /** HTP merge of every layer, then claims (LTP) in priority order. `out` must be zeroed. */
  private merge(u: number, out: Uint8Array, exclude: readonly LayerId[] = []): Uint8Array {
    for (const [id, l] of this.layers) {
      if (exclude.length && exclude.includes(id)) continue;
      const b = l.get(u);
      if (!b) continue;
      for (let i = 0; i < DMX_SLOTS; i++) if (b[i] > out[i]) out[i] = b[i];
    }
    const ordered = [...this.claims].sort((a, b) => (this.claimPriority.get(a[0]) ?? 0) - (this.claimPriority.get(b[0]) ?? 0));
    for (const [layer, byU] of ordered) {
      if (exclude.length && exclude.includes(layer)) continue;
      const mask = byU.get(u);
      if (!mask) continue;
      const b = this.layers.get(layer)?.get(u);
      for (let i = 0; i < DMX_SLOTS; i++) if (mask[i]) out[i] = b ? b[i] : 0;
    }
    return out;
  }

  private touch(): void {
    this.version++;
    this.emit("change", undefined);
  }
}
