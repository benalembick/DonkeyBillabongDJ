/**
 * Automatic framing controller (CV2B.3B.2). Reusable: it knows nothing about shaders, Cosmic Drift or the DOM. A renderer adapter hands it
 * analytic formation data (centres, radius, an expansion factor, the viewport aspect and a reference depth) and applies the zoom it returns.
 *
 * What it does, in order:
 *  1. Estimates formation bounds from the analytic attraction centres (no GPU readback, no particle reconstruction): extent of the centres around the camera
 *     plus a cluster radius, widened by the SLOW expansion envelope (so brief bass pulses expand the picture freely, sustained expansion is gradually absorbed).
 *  2. Turns the bounds into a required zoom-out for the viewport (aspect aware), with a margin, then clamps to [minZoom, maxZoom].
 *  3. Moves the real zoom towards that target through hysteresis (dead-band + start/stop thresholds + hold before zooming back in), separate attack and release
 *     times, a maximum velocity and a maximum acceleration, so it never pumps on every beat and never oscillates near a boundary.
 * It is a correction on top of the camera path: manual override freezes it (no snap), Return to automatic resumes from where it was.
 */
export interface FramingSettings {
  on: boolean;
  /** Fraction of the half-frame kept free around the formation, 0..0.5. */
  margin: number;
  /** 0.2..3: scales attack/release speed, velocity and acceleration limits. */
  resp: number;
  /** 0..1: how much of the (slow) musical expansion is left visible instead of being compensated. */
  preserve: number;
  minZoom: number; maxZoom: number;
}
export const DEFAULT_FRAMING: Readonly<FramingSettings> = Object.freeze({ on: true, margin: 0.15, resp: 1, preserve: 0.7, minZoom: 0.85, maxZoom: 1.9 });
export interface FramingInput {
  dt: number;
  /** viewport width / height */
  aspect: number;
  /** analytic formation centres in world xy (already limited to the active count) */
  centres: readonly { x: number; y: number }[];
  /** cluster radius around each centre (world units) */
  clusterR: number;
  /** vertical weight of the cluster radius (0.7 for the Cosmic star field; 1 for round formations such as the organism) */
  yBias?: number;
  /** camera world xy this frame (the formation is judged relative to where the camera looks from) */
  camX: number; camY: number;
  /** world depth at which the formation is judged */
  refDepth: number;
  /** projection constant of the renderer (screen half-height = depth * zoom / projScale) */
  projScale: number;
  /** instantaneous spatial expansion factor (>= 1) from the music, at the reference depth */
  expansion: number;
  /** 0..1 how strongly this camera mode allows framing (Fly Through keeps intentional foreground crossings) */
  modeGain: number;
  /** true while the operator is driving the camera by hand */
  override: boolean;
}
export type FramingStatus = "off" | "stable" | "adjusting" | "override" | "limited";
export interface FramingOutput { zoom: number; target: number; fit: number; exSlow: number; status: FramingStatus }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d);

/** Formation bounds (world xy half-extents around the camera, conservative: centres + cluster radius). Exported for tests and future renderer adapters. */
export function formationExtent(centres: readonly { x: number; y: number }[], clusterR: number, camX: number, camY: number, yBias = 0.7): { ex: number; ey: number } {
  let ex = 0, ey = 0;
  const cx = fin(camX, 0), cy = fin(camY, 0), cr = Math.max(0, fin(clusterR, 1));
  for (const c of centres) { if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue; ex = Math.max(ex, Math.abs(c.x - cx)); ey = Math.max(ey, Math.abs(c.y - cy)); }
  return { ex: ex + cr, ey: ey + cr * Math.max(0.3, Math.min(1.2, fin(yBias, 0.7))) };
}
/** Zoom (field-of-view factor) needed so an extent fits inside the frame with a margin. */
export function requiredZoom(ex: number, ey: number, aspect: number, refDepth: number, projScale: number, margin: number): number {
  const k = Math.max(0.05, 1 - clamp(fin(margin, 0.15), 0, 0.5)), d = Math.max(0.2, fin(refDepth, 3)), a = Math.max(0.3, fin(aspect, 16 / 9)); ex = fin(ex, 0); ey = fin(ey, 0); projScale = fin(projScale, 1.25);
  return Math.max(ey * projScale / (d * k), ex * projScale / (a * d * k));
}

export class FramingController {
  private lnZ = 0; private v = 0; private active = false; private hold = 0; private exSlow = 1; private status: FramingStatus = "off"; private statusHold = 0; private shown: FramingStatus = "off"; private last: FramingOutput = { zoom: 1, target: 1, fit: 1, exSlow: 1, status: "off" };
  reset(): void { this.lnZ = 0; this.v = 0; this.active = false; this.hold = 0; this.exSlow = 1; this.status = "off"; this.shown = "off"; this.statusHold = 0; this.last = { zoom: 1, target: 1, fit: 1, exSlow: 1, status: "off" }; }
  get zoom(): number { return Math.exp(this.lnZ); }
  get lastOutput(): FramingOutput { return this.last; }

  step(s: FramingSettings, i: FramingInput): FramingOutput {
    const dt = clamp(fin(i.dt, 0), 0, 0.05), resp = clamp(fin(s.resp, 1), 0.2, 3);
    // slow expansion envelope: a beat pulse (tens of ms) barely moves it; sustained bass (seconds) does
    const exIn = clamp(fin(i.expansion, 1), 1, 6);
    const tau = exIn > this.exSlow ? 1.6 / resp : 3.2 / resp;
    this.exSlow += (exIn - this.exSlow) * (dt > 0 ? 1 - Math.exp(-dt / tau) : 0);
    let status: FramingStatus;
    let fit = 1, target = 1;
    if (!s.on) {
      // framing off: ease back to the unframed view at a gentle bounded rate, never snap
      target = 1; fit = 1;
      status = Math.abs(this.lnZ) > 0.004 ? "adjusting" : "off";
      this.drive(Math.log(1), dt, 0.8 * resp, 2.4 / resp, 2.4 / resp, true);
    } else if (i.override) {
      status = "override"; this.v *= Math.exp(-dt / 0.25);                       // frozen, not reset: Return to automatic resumes from here
      this.lnZ += this.v * dt;
    } else {
      const { ex, ey } = formationExtent(i.centres, i.clusterR, i.camX, i.camY, i.yBias);
      const comp = 1 + (this.exSlow - 1) * (1 - clamp(s.preserve, 0, 1) * 0.9);   // only the sustained part of the expansion, and only the non-preserved share of it
      fit = requiredZoom(ex * comp, ey * comp, i.aspect, i.refDepth, i.projScale, s.margin);
      const g = clamp(i.modeGain, 0, 1);
      const raw = 1 + (fit - 1) * g;
      const lo = Math.min(s.minZoom, s.maxZoom), hi = Math.max(s.minZoom, s.maxZoom);
      target = clamp(raw, lo, hi);
      const e = Math.log(target) - this.lnZ;
      // hysteresis: start moving only outside the dead-band (wider when it would zoom back IN), stop inside a narrower one; hold before zooming in
      const startOut = 0.08, startIn = 0.12, stop = 0.025;
      if (!this.active) { if (e > startOut) { this.active = true; this.hold = 0; } else if (e < -startIn) { this.hold += dt; if (this.hold >= 1.4 / resp) { this.active = true; this.hold = 0; } } else this.hold = 0; }
      else if (Math.abs(e) < stop) this.active = false;
      this.drive(Math.log(target), dt, 0.34 * resp, 1.1 / resp, 2.8 / resp, this.active);
      status = this.active ? "adjusting" : (raw > hi + 1e-6 || raw < lo - 1e-6) && Math.abs(Math.log(target) - this.lnZ) < 0.03 ? "limited" : "stable";
    }
    // status text is held for 0.8 s so labels never flicker
    if (status !== this.status) { this.status = status; this.statusHold = 0; } else this.statusHold += dt;
    if (this.statusHold >= 0.8 || status === "override" || status === "off") this.shown = status;
    this.last = { zoom: this.zoom, target, fit, exSlow: this.exSlow, status: this.shown };
    return this.last;
  }
  /** Velocity- and acceleration-limited approach to a log-zoom target. */
  private drive(lnTarget: number, dt: number, vmax: number, tauOut: number, tauIn: number, go: boolean): void {
    const e = lnTarget - this.lnZ, tau = e >= 0 ? tauOut : tauIn;
    const vWant = go ? clamp(e / Math.max(0.05, tau), -vmax, vmax) : 0;
    const aMax = 1.6 * vmax;                                                      // reaches full velocity in ~0.6 s
    this.v += clamp(vWant - this.v, -aMax * dt, aMax * dt);
    this.lnZ += this.v * dt;
  }
}

/** The three convenience styles all drive the SAME controller through the same five settings (no competing algorithms). Editing any single setting switches the style to Custom. */
export const FRAMING_STYLE_NAMES = ["Tight", "Balanced", "Wide", "Custom"] as const;
export const FRAMING_STYLES: Readonly<Record<"Tight" | "Balanced" | "Wide", { margin: number; resp: number; preserve: number; minD: number; maxD: number }>> = Object.freeze({
  Tight: { margin: 0.06, resp: 1.2, preserve: 0.85, minD: 0.75, maxD: 1.6 },
  Balanced: { margin: 0.15, resp: 1, preserve: 0.7, minD: 0.85, maxD: 1.9 },
  Wide: { margin: 0.28, resp: 0.9, preserve: 0.55, minD: 1, maxD: 2.3 },
});
/** Parameter ids owned by the framing group (reset by Reset framing; none of them is touched by Reset camera). */
export const FRAMING_PARAM_IDS = ["frameOn", "frameStyle", "frameMargin", "frameResp", "framePreserve", "frameDepth", "frameMinD", "frameMaxD", "frameOffX", "frameOffY"] as const;
/** Settings that count as "individual" edits: changing one of these moves the style to Custom. */
export const FRAMING_STYLE_FIELDS = ["frameMargin", "frameResp", "framePreserve", "frameMinD", "frameMaxD"] as const;
