/**
 * Virtual Stage laser state (LS5). Pure decoding of a patched PES laser's real DMX values into what the stage draws, so a laser driven
 * by the desk, the Virtual Console, an effect or a show appears on the stage exactly as it is being commanded.
 *
 * Honest limits: the fixture's built-in pattern GEOMETRY is unknown (not in the manual), so a DMX-driven pattern is drawn as its scan
 * envelope plus a spot, never as an invented shape. Pattern slot / colour decoding is the inverse of the same estimates used by
 * liveOutput.ts (even 1/25 split of CH2; hue across CH9 0–127). This is a preview of the COMMAND, not a measurement of the beam.
 */
import type { LaserFixtureProfile } from "./profile";
import type { LaserRenderState } from "../lighting/stage/types";

export const SCAN_HALF_ANGLE_DEG = 25;

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
function hslHex(h: number): string {
  const k = (n: number) => (n + h * 12) % 12;
  const f = (n: number) => 0.5 - 0.5 * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${hex2(f(0) * 255)}${hex2(f(8) * 255)}${hex2(f(4) * 255)}`;
}

export interface DecodedLaser { brightness: number; colour: string; pan: number; tilt: number; zoom: number; slot: number | null; laser: LaserRenderState }

/** `values` = a 512-slot universe; `address` = the fixture's 1-based start address. */
export function decodeLaserDmx(profile: LaserFixtureProfile, values: ArrayLike<number>, address: number): DecodedLaser {
  const ch = (role: string) => profile.mode.channels.find((c) => c.role === role);
  const v = (role: string) => { const c = ch(role); return c ? (values[address - 1 + c.offset - 1] ?? 0) : null; };
  const mode = ch("mode");
  const m = v("mode");
  const emitting = !!mode && m !== null && mode.ranges.some((r) => r.semantics === "dmx-control" && !r.ambiguous && m >= r.min && m <= r.max);
  const slots = profile.patternSlots ?? 25;
  const p = v("pattern");
  const slot = p === null ? null : Math.min(slots, Math.floor((p / 256) * slots) + 1);
  const col = v("colour");
  const colour = col === null ? "#40ff70" : col <= 127 ? hslHex(col / 127 * 0.83) : "#ffffff";
  const sel = (x: number | null) => (x === null || x > 127 ? 0.5 : x / 127);
  const rot = v("rotation");
  const sz = v("size");
  const laser: LaserRenderState = { paths: [], shapeKnown: false, emitting, scanDeg: SCAN_HALF_ANGLE_DEG, rotationDeg: rot !== null && rot <= 127 ? (rot / 127) * 360 : 0, size: sz !== null && sz > 63 ? 1 : 0.8, source: "dmx" };
  return { brightness: emitting ? 1 : 0, colour, pan: sel(v("positionH")), tilt: sel(v("positionV")), zoom: 0.45, slot, laser };
}
