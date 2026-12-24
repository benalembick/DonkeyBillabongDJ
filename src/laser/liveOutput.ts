/**
 * LaserLiveDriver — sends an evaluated effect/show state to the patched PES laser fixtures as DMX, through the ONE
 * existing DMX engine (LAYER_LASER). Operator-managed: the owner has confirmed physical safety is handled outside
 * the software, so no verification or authorisation is required here. The grand output arming and blackout of the
 * lighting engine still apply (nothing is sent while disarmed).
 *
 * Mapping uses the PES manual's channel ranges. Where the manual is silent the mapping is an ASSUMPTION and is
 * listed in `ASSUMPTIONS`: pattern slots split CH2 evenly, colour hue spreads over CH9 0–127. CH1 = 96 (mid of
 * "pattern control"), never the ambiguous 64. Speed/auto/sound ranges are never selected.
 */
import { LAYER_LASER } from "../lighting/DmxEngine";
import { builtinProfile } from "./pes";
import type { LaserChannel, LaserFixtureProfile } from "./profile";
import type { EvalState } from "./effects/evaluator";

export const LIVE_ASSUMPTIONS = [
  "Pattern slot N is sent as the centre of an equal 1/25 split of CH2 (the manual does not give boundaries).",
  "Colour uses the CH9 values the owner observed on the PES000: 1–21 all colours, 55–65 red, 66–76 green, 77–87 blue. Other CH9 values are untested, so yellow / cyan / magenta / white are sent as the nearest of red / green / blue.",
  "Rotation uses CH3 0–127 as a 0–360° angle; flip uses the position range 0/127; position/size use the 'select' halves.",
];

/** What the app knows about the operator's own taught patterns. Lets effects use them on the real laser. */
export interface LiveLibrary {
  /** A slot (with the DMX values learned for it) for a pattern reference, "unmapped" when a built-in shape has no laser pattern chosen, null when there is no pattern. */
  resolve(profileId: string, ref: string | null): { slot: number; pattern?: number; size?: number } | "unmapped" | null;
}

export interface LivePort {
  engine: { setChannels(layer: string, universe: number, values: [number, number][]): void };
  getConfig(): { fixtures: { id: string; name?: string; universe: number; address: number; channelCount: number; defId: string }[] };
  isArmed(): boolean;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const byte = (v: number) => clamp(Math.round(v), 0, 255);

/** CH9 colours observed on the owner's PES000 (2026-12-20). Values outside these ranges have not been tested. */
export const PES_COLOURS = [
  { id: "all", label: "All colours", min: 1, max: 21, dmx: 11 },
  { id: "red", label: "Red", min: 55, max: 65, dmx: 60 },
  { id: "green", label: "Green", min: 66, max: 76, dmx: 71 },
  { id: "blue", label: "Blue", min: 77, max: 87, dmx: 82 },
] as const;

/** CH9 value for a hex colour: the nearest observed pure colour (red / green / blue). */
export function colourDmx(hex: string): number {
  if (hex === "all") return PES_COLOURS[0].dmx;
  const h = hue(hex);
  const id = h < 0.083 || h >= 0.917 ? "red" : h < 0.5 ? "green" : "blue";
  return PES_COLOURS.find((c) => c.id === id)!.dmx;
}

function hue(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h * 60) + 360) % 360 / 360;
}

/** Pure: DMX values (offset → value) for one fixture profile from an effect state. */
export function dmxForState(profile: LaserFixtureProfile, st: EvalState | null, hold: Map<number, number> = new Map(), cal?: { slot: number; pattern?: number; size?: number } | null): Map<number, number> {
  const out = new Map<number, number>();
  const ch = (role: LaserChannel["role"]) => profile.mode.channels.find((c) => c.role === role);
  const mode = ch("mode");
  if (!mode) return out;
  const dark = !st || st.params.blackout === true;
  if (dark) {
    for (const c of profile.mode.channels) out.set(c.offset, c.dark);
    return out;
  }
  out.set(mode.offset, 96); // pattern control (65–127 multicolour, 64–127 mono)
  const p = st.params;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const pat = ch("pattern");
  if (pat) {
    const m = typeof st.pattern === "string" ? /#(\d+)$/.exec(st.pattern) : null;
    if (cal) {
      const slot = clamp(cal.slot, 1, profile.patternSlots ?? 25);
      hold.set(pat.offset, cal.pattern !== undefined ? byte(cal.pattern) : byte(((slot - 0.5) / (profile.patternSlots ?? 25)) * 256 - 0.5));
    } else if (m) {
      const slot = clamp(parseInt(m[1], 10), 1, profile.patternSlots ?? 25);
      hold.set(pat.offset, byte(((slot - 0.5) / (profile.patternSlots ?? 25)) * 256 - 0.5));
    }
    out.set(pat.offset, hold.get(pat.offset) ?? byte((0.5 / (profile.patternSlots ?? 25)) * 256));
  }
  const rot = ch("rotation");
  if (rot) { const deg = ((num(p.rotation, 0) % 360) + 360) % 360; out.set(rot.offset, byte((deg / 360) * 127)); }
  const fh = ch("flipH"); if (fh) out.set(fh.offset, p.flipH === true ? 127 : 0);
  const fv = ch("flipV"); if (fv) out.set(fv.offset, p.flipV === true ? 127 : 0);
  const ph = ch("positionH"); if (ph) out.set(ph.offset, byte(((clamp(num(p.posH, 0), -1, 1) + 1) / 2) * 127));
  const pv = ch("positionV"); if (pv) out.set(pv.offset, byte(((clamp(num(p.posV, 0), -1, 1) + 1) / 2) * 127));
  const sz = ch("size"); if (sz) out.set(sz.offset, cal?.size !== undefined && cal.size <= 63 ? cal.size : 0); // "fixed size" range (the taught look's value when known); zoom speeds are not selected
  const col = ch("colour");
  if (col && typeof p.colour === "string") out.set(col.offset, colourDmx(p.colour));
  return out;
}

export class LaserLiveDriver {
  private timer: ReturnType<typeof setInterval> | null = null;
  private hold = new Map<string, Map<number, number>>();
  private sent = new Set<string>();
  /** LS6: while true the timer-driven (show / effect / test) writes are skipped so a live performance owns the laser layer. */
  private override = false;
  setOverride(on: boolean): void { this.override = on; }
  private lib: LiveLibrary | null = null;
  setLibrary(l: LiveLibrary | null): void { this.lib = l; }
  /** The state and taught calibration to send to one fixture: an unmapped built-in shape goes dark rather than showing a wrong pattern. */
  private prepare(profile: LaserFixtureProfile, st: EvalState | null): { st: EvalState | null; cal: { slot: number; pattern?: number; size?: number } | null } {
    if (!st || !this.lib) return { st, cal: null };
    const r = this.lib.resolve(profile.id, typeof st.pattern === "string" ? st.pattern : null);
    if (r === "unmapped") return { st: { ...st, params: { ...st.params, blackout: true } }, cal: null };
    return { st, cal: r };
  }
  constructor(private readonly port: LivePort, private readonly intervalMs = 25) {}

  /** Patched fixtures that have a built-in laser profile. */
  fixtures() {
    return this.port.getConfig().fixtures.filter((f) => builtinProfile(f.defId)).map((f) => ({ ...f, profile: builtinProfile(f.defId)! }));
  }

  apply(st: EvalState | null, only?: string[]): number {
    let n = 0;
    for (const f of this.fixtures()) {
      if (only && !only.includes(f.id)) continue;
      const hold = this.hold.get(f.id) ?? new Map<number, number>();
      this.hold.set(f.id, hold);
      const p = this.prepare(f.profile, st);
      const vals = dmxForState(f.profile, p.st, hold, p.cal);
      this.port.engine.setChannels(LAYER_LASER, f.universe, [...vals].map(([off, v]) => [f.address + off - 1, v] as [number, number]));
      this.sent.add(f.id);
      n++;
    }
    return n;
  }

  /** Shape Lab: write raw channel values (offset → 0–255) to the chosen fixtures; null sends them dark. */
  applyRaw(vals: Map<number, number> | null, only?: string[]): number {
    let n = 0;
    for (const f of this.fixtures()) {
      if (only && !only.includes(f.id)) continue;
      const out = vals ?? dmxForState(f.profile, null);
      this.port.engine.setChannels(LAYER_LASER, f.universe, [...out].map(([off, v]) => [f.address + off - 1, byte(v)] as [number, number]));
      this.sent.add(f.id);
      n++;
    }
    return n;
  }

  startRaw(get: () => Map<number, number> | null, only?: string[]): void {
    this.stop(false);
    this.timer = setInterval(() => { if (!this.override) this.applyRaw(get(), only); }, this.intervalMs);
    this.applyRaw(get(), only);
  }

  /** Per-fixture states (LS3B). Fixtures missing from the map, or null, go dark. */
  applyMap(map: Map<string, EvalState | null>): number {
    let n = 0;
    for (const f of this.fixtures()) {
      const hold = this.hold.get(f.id) ?? new Map<number, number>();
      this.hold.set(f.id, hold);
      const p = this.prepare(f.profile, map.get(f.id) ?? null);
      const vals = dmxForState(f.profile, p.st, hold, p.cal);
      this.port.engine.setChannels(LAYER_LASER, f.universe, [...vals].map(([off, v]) => [f.address + off - 1, v] as [number, number]));
      this.sent.add(f.id);
      n++;
    }
    return n;
  }

  startMap(get: () => Map<string, EvalState | null>): void {
    this.stop(false);
    this.timer = setInterval(() => { if (!this.override) this.applyMap(get()); }, this.intervalMs);
    this.applyMap(get());
  }

  start(get: () => EvalState | null, only?: string[]): void {
    this.stop(false);
    this.timer = setInterval(() => { if (!this.override) this.apply(get(), only); }, this.intervalMs);
    this.apply(get(), only);
  }

  /** Stop and put every driven fixture's channels dark. */
  stop(dark = true): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (dark && this.sent.size) { this.apply(null); this.sent.clear(); }
  }

  get running(): boolean { return this.timer !== null; }
  get armed(): boolean { return this.port.isArmed(); }
}
