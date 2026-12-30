/**
 * Moving head calibration and movement envelope (Phase L2). Positions in the performance layer are stored
 * ENVELOPE-RELATIVE (u = pan, v = tilt, 0..1 inside the calibrated range), so presets and patterns keep their
 * meaning if a fixture is re-calibrated, and nothing can ever be sent outside the envelope.
 *
 * Movement from the Launchpad is unavailable for a fixture until its calibration is ENABLED and valid. DMX gives
 * no position feedback: every position shown is a target, never a confirmed fixture position.
 */
export interface Rect {
  /** Envelope-relative 0..1. */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export interface MovementCalibration {
  /** The user confirmed this calibration: movement controls work only when true. */
  enabled: boolean;
  /** Permitted pan / tilt range as a fraction of the fixture's full DMX range (0..1). */
  panMin: number;
  panMax: number;
  tiltMin: number;
  tiltMax: number;
  /** Flip the axes inside the envelope (e.g. a head hung on a truss). Applied before the fixture's own modifiers. */
  invertPan: boolean;
  invertTilt: boolean;
  /** Envelope-relative centre and park positions. */
  centre: { u: number; v: number };
  park: { u: number; v: number };
  /** Speed limit: envelope widths per second (software slew; the fixture's mechanics may be slower). */
  maxSpeed: number;
  orientation: "floor" | "truss" | "wall";
  /** Areas the beam must never point at (envelope-relative). */
  restricted: Rect[];
}

export const DEFAULT_CALIBRATION: MovementCalibration = {
  enabled: false,
  panMin: 0.25,
  panMax: 0.75,
  tiltMin: 0.3,
  tiltMax: 0.7,
  invertPan: false,
  invertTilt: false,
  centre: { u: 0.5, v: 0.5 },
  park: { u: 0.5, v: 0.5 },
  maxSpeed: 0.5,
  orientation: "floor",
  restricted: [],
};

const in01 = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

export const inRect = (r: Rect, u: number, v: number) => u >= Math.min(r.u0, r.u1) && u <= Math.max(r.u0, r.u1) && v >= Math.min(r.v0, r.v1) && v <= Math.max(r.v0, r.v1);
export const isRestricted = (c: MovementCalibration, u: number, v: number) => c.restricted.some((r) => inRect(r, u, v));

/** Why a calibration can't be used (null = valid). */
export function validateCalibration(c: MovementCalibration | undefined | null): string | null {
  if (!c) return "Not calibrated — set its movement limits in Lighting → Live Performance → Moving heads";
  if (![c.panMin, c.panMax, c.tiltMin, c.tiltMax].every(in01)) return "Movement limits must be 0–100 %";
  if (c.panMax - c.panMin < 0.01 || c.tiltMax - c.tiltMin < 0.01) return "Pan and tilt limits need a minimum below the maximum";
  if (![c.centre.u, c.centre.v, c.park.u, c.park.v].every(in01)) return "Centre and park must be inside the envelope";
  if (isRestricted(c, c.centre.u, c.centre.v)) return "The centre position is inside a restricted area";
  if (isRestricted(c, c.park.u, c.park.v)) return "The park position is inside a restricted area";
  if (!(c.maxSpeed > 0) || c.maxSpeed > 4) return "Movement speed limit must be between 1 % and 400 % of the envelope per second";
  if (!c.enabled) return "Movement is not enabled for this fixture (confirm its calibration first)";
  return null;
}

/** Envelope-relative (u, v) → absolute pan/tilt 0..1 of the fixture's DMX range (inversion applied). */
export function toAbsolute(c: MovementCalibration, u: number, v: number): { pan: number; tilt: number } {
  const uu = c.invertPan ? 1 - u : u;
  const vv = c.invertTilt ? 1 - v : v;
  return { pan: c.panMin + Math.max(0, Math.min(1, uu)) * (c.panMax - c.panMin), tilt: c.tiltMin + Math.max(0, Math.min(1, vv)) * (c.tiltMax - c.tiltMin) };
}

/** Absolute pan/tilt → envelope-relative (for reading the current DMX position). Values outside → clamped. */
export function toRelative(c: MovementCalibration, pan: number, tilt: number): { u: number; v: number } {
  let u = (pan - c.panMin) / Math.max(1e-6, c.panMax - c.panMin);
  let v = (tilt - c.tiltMin) / Math.max(1e-6, c.tiltMax - c.tiltMin);
  u = Math.max(0, Math.min(1, u));
  v = Math.max(0, Math.min(1, v));
  return { u: c.invertPan ? 1 - u : u, v: c.invertTilt ? 1 - v : v };
}

/**
 * A pattern point: centre + amplitude × offset, kept inside the envelope. Returns `constrained` when the
 * requested path would have left the envelope (the point is clamped to its edge).
 */
export function patternPoint(centre: { u: number; v: number }, amp: { u: number; v: number }, off: { x: number; y: number }): { u: number; v: number; constrained: boolean } {
  const u = centre.u + 0.5 * amp.u * off.x;
  const v = centre.v + 0.5 * amp.v * off.y;
  const cu = Math.max(0, Math.min(1, u));
  const cv = Math.max(0, Math.min(1, v));
  return { u: cu, v: cv, constrained: cu !== u || cv !== v };
}

/** Move from `from` towards `to` by at most `maxStep` (envelope units) — no discontinuous jumps. */
export function slew(from: { u: number; v: number }, to: { u: number; v: number }, maxStep: number): { u: number; v: number } {
  const du = to.u - from.u;
  const dv = to.v - from.v;
  const dist = Math.hypot(du, dv);
  if (dist <= maxStep || dist === 0) return { ...to };
  const k = maxStep / dist;
  return { u: from.u + du * k, v: from.v + dv * k };
}

/** Sanitise a stored calibration (imports / older data). */
export function sanitiseCalibration(raw: Partial<MovementCalibration> | null | undefined): MovementCalibration {
  const r = raw ?? {};
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const p = (v: unknown, d: number) => Math.max(0, Math.min(1, num(v, d)));
  const pt = (v: { u?: unknown; v?: unknown } | undefined, d: { u: number; v: number }) => ({ u: p(v?.u, d.u), v: p(v?.v, d.v) });
  return {
    enabled: r.enabled === true,
    panMin: p(r.panMin, DEFAULT_CALIBRATION.panMin),
    panMax: p(r.panMax, DEFAULT_CALIBRATION.panMax),
    tiltMin: p(r.tiltMin, DEFAULT_CALIBRATION.tiltMin),
    tiltMax: p(r.tiltMax, DEFAULT_CALIBRATION.tiltMax),
    invertPan: r.invertPan === true,
    invertTilt: r.invertTilt === true,
    centre: pt(r.centre, DEFAULT_CALIBRATION.centre),
    park: pt(r.park, DEFAULT_CALIBRATION.park),
    maxSpeed: Math.max(0.01, Math.min(4, num(r.maxSpeed, DEFAULT_CALIBRATION.maxSpeed))),
    orientation: r.orientation === "truss" || r.orientation === "wall" ? r.orientation : "floor",
    restricted: Array.isArray(r.restricted) ? r.restricted.filter((x) => x && [x.u0, x.u1, x.v0, x.v1].every((n) => typeof n === "number")).map((x) => ({ u0: p(x.u0, 0), u1: p(x.u1, 0), v0: p(x.v0, 0), v1: p(x.v1, 0) })) : [],
  };
}
