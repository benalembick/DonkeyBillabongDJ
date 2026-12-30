/**
 * Shared cinematic camera service (CV2B.3B.1). Original code for this project.
 *
 * One authoritative camera for every renderer that can use it. It is PURE and deterministic: it owns the runtime camera state, takes elapsed-time steps and
 * smoothed audio features, and returns a resolved pose that a renderer-specific adapter turns into shader uniforms. It never touches the GPU, the audio engine or
 * the DOM, and never reads anything back.
 *
 * Layers (kept separate on purpose):
 *   requested  = CameraSettings   (what the operator asked for; saved with presets)
 *   runtime    = CameraService    (path time, smoothed audio, manual override offsets, the smoothing follower, target)
 *   resolved   = CameraOutput     (pose + travel multiplier + effective label, after tracking, override, smoothing and clamps)
 *   renderer   = adapter          (Cosmic Drift: uCamA / uCamB uniforms; see presets/runtime.ts)
 *
 * Timing: path time advances by dt * speed with dt clamped to 50 ms, so a stalled frame never integrates a large step; the follower uses exact exponential
 * smoothing (frame-rate independent) plus a velocity limit, so mode changes, resets and manual input never teleport the camera.
 * Seeds: the camera seed only controls path phases / journey legs. It is independent of the formation seed (evoSeed) and the evolution clock.
 */
export const CAMERA_MODES = ["static", "orbit", "drift", "fly", "musical", "journey"] as const;
import { FramingController, type FramingInput, type FramingOutput } from "./framing";
export type { FramingOutput, FramingStatus } from "./framing";
export type CameraMode = (typeof CAMERA_MODES)[number];
export const CAMERA_MODE_LABELS: Readonly<Record<CameraMode, string>> = Object.freeze({ static: "Static", orbit: "Orbit", drift: "Drift", fly: "Fly Through", musical: "Musical Camera", journey: "Cinematic Journey" });
export const CAMERA_MODE_HINTS: Readonly<Record<CameraMode, string>> = Object.freeze({
  static: "Fixed viewpoint you set by hand; the camera does not travel (the environment still animates).",
  orbit: "Swings in an arc around the tracked formation, changing the real viewpoint.",
  drift: "Slow, relaxed exploration along a smooth wandering path.",
  fly: "Fast forward travel with banking turns and stronger perspective.",
  musical: "Bass pulls the view back, mid-range sways it, beats and onsets nudge it, energy sets the travel speed.",
  journey: "Chains orbit, drift and fly-through legs automatically from the camera seed.",
});

export interface CameraCapabilities {
  readonly projection: "perspective" | "shader-viewpoint" | "viewport-2d" | "none";
  readonly modes: readonly CameraMode[];
  readonly orbit: boolean; readonly pan: boolean; readonly zoom: boolean; readonly fov: boolean; readonly track: boolean; readonly musical: boolean;
  /** Automatic framing (CV2B.3B.2): the renderer feeds analytic formation bounds and applies the returned zoom. */
  readonly framing: boolean;
  readonly note: string;
}
export const COSMIC_CAMERA: CameraCapabilities = Object.freeze({ projection: "perspective", modes: CAMERA_MODES, orbit: true, pan: true, zoom: true, fov: true, track: true, musical: true, framing: true,
  note: "Genuine perspective camera over world-fixed depth planes: position, yaw, pitch, roll and field of view change the viewpoint (near layers shift more than far layers). Orbit sweeps an arc of up to about +-60 degrees (the world is built from planes facing the travel axis, so a full 360 degree orbit is not supported)." });
export const MAGNETIC_CAMERA: CameraCapabilities = Object.freeze({ projection: "perspective", modes: CAMERA_MODES, orbit: true, pan: true, zoom: true, fov: true, track: true, musical: true, framing: true,
  note: "Genuine perspective viewpoint on a bounded 3D particle formation: yaw and pitch orbit the attractors (up to about +-90 degrees yaw), pan and dolly move the view, field of view zooms. Fly Through dollies in towards the formation so near particles cross the foreground. The formation itself is analytic and unchanged by the camera." });
export const ORGANISM_CAMERA: CameraCapabilities = Object.freeze({ projection: "viewport-2d", modes: CAMERA_MODES, orbit: true, pan: true, zoom: true, fov: true, track: false, musical: true, framing: true,
  note: "Layered pseudo-3D viewpoint (NOT a volumetric camera): the organism is a flat branching structure, so the camera pans, rolls, zooms and tilts the plane with perspective foreshortening, and the optional second depth layer moves with parallax. Orbit swings and tilts the plane; Fly Through dives in; there is no true rotation around the structure." });
export const NO_CAMERA: CameraCapabilities = Object.freeze({ projection: "none", modes: [], orbit: false, pan: false, zoom: false, fov: false, track: false, musical: false, framing: false, note: "This visual has no shared camera yet." });
const CAMERA_BY_PRESET: Readonly<Record<string, CameraCapabilities>> = Object.freeze({ "factory.cosmic-drift": COSMIC_CAMERA, "factory.magnetic-universe": MAGNETIC_CAMERA, "factory.electric-organism": ORGANISM_CAMERA });
export const cameraCapabilities = (presetId: string | undefined): CameraCapabilities => (presetId && CAMERA_BY_PRESET[presetId]) || NO_CAMERA;

export interface CameraSettings {
  mode: CameraMode; speed: number; move: number; dist: number; music: number; orbitR: number; elev: number; az: number; panX: number; panY: number; fov: number;
  track: number; trackResp: number; smooth: number; variation: number; seed: number; run: number; dir: number; sway: number; yawAmt: number;
  frameOn: number; frameMargin: number; frameResp: number; framePreserve: number; frameMinZ: number; frameMaxZ: number; frameOffX: number; frameOffY: number;
}
export const DEFAULT_CAMERA_SETTINGS: Readonly<CameraSettings> = Object.freeze({ mode: "drift", speed: 1, move: 1, dist: 1, music: 1, orbitR: 1, elev: 0, az: 0, panX: 0, panY: 0, fov: 1, track: 1, trackResp: 1, smooth: 1, variation: 1, seed: 7, run: 0, dir: 1, sway: 1, yawAmt: 1, frameOn: 1, frameMargin: 0.15, frameResp: 1, framePreserve: 0.7, frameMinZ: 0.85, frameMaxZ: 1.9, frameOffX: 0, frameOffY: 0 });
export interface CameraInput { dt: number; bass: number; mid: number; treble: number; beat: number; onset: number; energy: number; target: { x: number; y: number };
  /** Analytic formation data for automatic framing; absent = framing inactive for this renderer. */
  frame?: Pick<FramingInput, "aspect" | "centres" | "clusterR" | "yBias" | "refDepth" | "projScale" | "expansion"> }
export interface CameraPose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; fov: number }
export interface CameraOutput extends CameraPose { travelMul: number; mode: CameraMode; override: boolean; label: string; leg: CameraMode | null; framing: FramingOutput | null }
/** How much each mode lets automatic framing correct: Fly Through keeps intentional foreground crossings and close cropping. */
export const FRAMING_MODE_GAIN: Readonly<Record<CameraMode, number>> = Object.freeze({ static: 1, orbit: 1, drift: 1, fly: 0.35, musical: 1, journey: 1 });

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
function mulberry32(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const phasesFor = (seed: number, salt: number): number[] => { const r = mulberry32(Math.floor(seed) * 7919 + salt * 104729 + 13); return Array.from({ length: 12 }, () => r() * Math.PI * 2); };
export const MAX_DT = 0.05;
const LIMITS = { x: 9, y: 6, z: 10, yaw: 1.05, pitch: 0.8, roll: 0.5 };

interface Auto { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; fov: number; travel: number; orbitAround?: boolean }
const ZERO: Auto = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 1, travel: 1 };

export class CameraService {
  private pt = 0; private cur: CameraPose | null = null; private readonly framing = new FramingController();
  private man = { az: 0, el: 0, px: 0, py: 0, zoom: 0 }; private manT = { az: 0, el: 0, px: 0, py: 0, zoom: 0 };
  private overrideOn = false;
  private env = { bass: 0, mid: 0, treble: 0, beat: 0, onset: 0, energy: 0 };
  private tx = 0; private ty = 0; private tInit = false;
  private lastRun = NaN; private lastSeed = NaN; private ph: number[] = phasesFor(7, 0);
  private lastMode: CameraMode | null = null; private lastLeg = -1; private tauHold = 0;
  private legs: { kind: CameraMode; start: number; len: number; dir: number; amp: number; ph: number[] }[] = [];

  reset(): void { this.framing.reset(); this.pt = 0; this.cur = null; this.man = { az: 0, el: 0, px: 0, py: 0, zoom: 0 }; this.manT = { ...this.man }; this.overrideOn = false; this.tInit = false; this.legs = []; this.lastLeg = -1; this.lastMode = null; this.tauHold = 0; this.env = { bass: 0, mid: 0, treble: 0, beat: 0, onset: 0, energy: 0 }; }
  /** Temporary manual override (never persisted). Offsets are bounded and are approached smoothly. */
  nudge(d: { az?: number; el?: number; px?: number; py?: number; zoom?: number }): void {
    const m = this.manT; m.az = clamp(m.az + fin(d.az, 0), -1.1, 1.1); m.el = clamp(m.el + fin(d.el, 0), -0.7, 0.7); m.px = clamp(m.px + fin(d.px, 0), -2, 2); m.py = clamp(m.py + fin(d.py, 0), -2, 2); m.zoom = clamp(m.zoom + fin(d.zoom, 0), -0.7, 0.7);
    this.overrideOn = true;
  }
  /** Deliberate return to the automatic path: the manual offsets decay smoothly, nothing snaps. */
  resumeAuto(): void { this.manT = { az: 0, el: 0, px: 0, py: 0, zoom: 0 }; this.overrideOn = false; }
  get override(): boolean { return this.overrideOn; }
  /** Manual-override target offsets to mirror on the audience output (null when no manual move is active or still decaying). */
  manualTarget(): { az: number; el: number; px: number; py: number; zoom: number } | null {
    const m = this.manT, a = this.man;
    const live = this.overrideOn || [m.az, m.el, m.px, m.py, m.zoom, a.az, a.el, a.px, a.py, a.zoom].some((v) => Math.abs(v) > 1e-3);
    return live ? { ...m } : null;
  }
  /** Audience side: follow the operator's manual target (bounded, smoothed by the same follower); null = resume the automatic path. */
  setManualTarget(t: { az: number; el: number; px: number; py: number; zoom: number } | null): void {
    if (!t) { if (this.overrideOn) this.resumeAuto(); return; }
    const m = this.manT; m.az = clamp(fin(t.az, 0), -1.1, 1.1); m.el = clamp(fin(t.el, 0), -0.7, 0.7); m.px = clamp(fin(t.px, 0), -2, 2); m.py = clamp(fin(t.py, 0), -2, 2); m.zoom = clamp(fin(t.zoom, 0), -0.7, 0.7);
    this.overrideOn = true;
  }
  get pathTime(): number { return this.pt; }
  get pose(): CameraPose | null { return this.cur ? { ...this.cur } : null; }

  private legAt(pt: number, s: CameraSettings) {
    // Deterministic journey legs from the camera seed: kind, direction, amplitude and phases are pure functions of (seed, leg index).
    while (this.legs.length === 0 || this.legs[this.legs.length - 1].start + this.legs[this.legs.length - 1].len <= pt) {
      const i = this.legs.length, r = mulberry32(Math.floor(s.seed) * 131 + i * 17 + 5), prev = i ? this.legs[i - 1] : null;
      const kinds: CameraMode[] = ["orbit", "drift", "fly"]; let k = kinds[Math.floor(r() * 3) % 3]; if (prev && k === prev.kind) k = kinds[(kinds.indexOf(k) + 1) % 3];
      this.legs.push({ kind: k, start: prev ? prev.start + prev.len : 0, len: 16 + r() * 14, dir: r() < 0.5 ? -1 : 1, amp: 0.7 + 0.6 * r(), ph: phasesFor(s.seed, i + 1) });
      if (this.legs.length > 4000) break;
    }
    for (let i = this.legs.length - 1; i >= 0; i--) if (this.legs[i].start <= pt) return { leg: this.legs[i], index: i };
    return { leg: this.legs[0], index: 0 };
  }

  private evalMode(kind: CameraMode, pt: number, s: CameraSettings, ph: number[], dir: number, amp: number, T: { x: number; y: number }): Auto {
    const v = clamp(s.variation, 0, 2), mv = s.move * amp;
    switch (kind) {
      case "static": return { ...ZERO, travel: 0.25 };
      case "orbit": {
        const A = clamp(0.8 * mv, 0, 1.05), az = A * Math.sin(dir * 0.22 * pt + ph[0]), el = 0.15 * v * Math.sin(0.09 * pt + ph[1]);
        return { x: 0, y: 0, z: 0, yaw: -az, pitch: el, roll: 0, fov: 1, travel: 0.4, orbitAround: true, ...{ _az: az, _el: el } as object };
      }
      case "drift": {
        const a = mv * s.sway * 1.8, ya = s.yawAmt;       // Camera sway scales every positional term, Directional movement every angular term: both at 0 = a still drift camera
        return { x: a * 1.6 * (Math.sin(0.071 * pt + ph[0]) + v * (0.55 * Math.sin(0.113 * pt + ph[1]) + 0.3 * Math.sin(0.19 * pt + ph[2]))) / 1.4, y: a * 0.9 * (Math.sin(0.057 * pt + ph[3]) + 0.5 * v * Math.sin(0.131 * pt + ph[4])) / 1.2,
          z: mv * s.sway * 1.2 * Math.sin(0.043 * pt + ph[5]), yaw: ya * mv * (0.22 * Math.sin(0.05 * pt + ph[6]) + 0.08 * v * Math.cos(0.093 * pt + ph[0])), pitch: ya * mv * 0.12 * Math.sin(0.041 * pt + ph[7]), roll: ya * mv * 0.03 * Math.sin(0.03 * pt + ph[8]), fov: 1, travel: 1 };
      }
      case "fly": {
        const w = 0.11 * dir, c = Math.cos(w * pt + ph[0]);
        const ya = s.yawAmt, sw = s.sway;
        return { x: 2.4 * mv * sw * (Math.sin(w * pt + ph[0]) + 0.4 * v * Math.sin(0.27 * pt + ph[1])), y: 1.2 * mv * sw * Math.sin(0.083 * pt + ph[2]), z: 0, yaw: ya * (0.3 * mv * dir * c + 0.05 * v * Math.cos(0.27 * pt + ph[1])), pitch: ya * 0.06 * mv * Math.cos(0.083 * pt + ph[2]),
          roll: -0.5 * 0.3 * mv * dir * ya * c, fov: 1.12, travel: 0.8 + 1.4 * clamp(s.speed, 0, 3) };
      }
      case "musical": {
        const e = this.env, m = s.music, a = mv * s.sway * 0.9;
        const ang = pt * 0.2 + ph[9];
        return { x: a * 1.2 * Math.sin(0.06 * pt + ph[0]) + e.beat * 0.9 * m * Math.cos(ang) + e.onset * 0.7 * m * Math.cos(ph[10]), y: a * 0.6 * Math.sin(0.05 * pt + ph[3]) + e.beat * 0.5 * m * Math.sin(ang),
          z: -1.6 * e.bass * m, yaw: 0.35 * e.mid * m * Math.sin(0.4 * pt + ph[6]) + 0.01 * e.treble * m * Math.sin(2.1 * pt + ph[2]), pitch: 0.1 * e.mid * m * Math.sin(0.33 * pt + ph[7]), roll: 0.12 * e.onset * m * Math.sin(ph[11]), fov: 1 + 0.06 * e.beat * m + 0.08 * e.bass * m, travel: 0.8 + 1.6 * e.energy * m };
      }
      case "journey": {
        const { leg, index } = this.legAt(pt, s);
        if (index !== this.lastLeg) { if (this.lastLeg !== -1) this.tauHold = 2.5; this.lastLeg = index; }
        const sub = this.evalMode(leg.kind, pt - leg.start + index * 37, s, leg.ph, leg.dir * (s.dir < 0 ? -1 : 1), leg.amp, T);
        const mus = this.evalMode("musical", pt, s, leg.ph, 1, 1, T), w = clamp(0.4 * s.music, 0, 1);
        sub.x += w * (mus.x - 0); sub.y += w * mus.y; sub.z += w * mus.z; sub.yaw += w * mus.yaw * 0.6; sub.travel *= 1 + 0.5 * w * this.env.energy; return sub;
      }
    }
  }

  step(raw: CameraSettings, i: CameraInput): CameraOutput {
    const s: CameraSettings = { ...DEFAULT_CAMERA_SETTINGS, ...raw };
    const mode: CameraMode = (CAMERA_MODES as readonly string[]).includes(s.mode) ? s.mode : "drift";
    const dt = clamp(fin(i.dt, 0), 0, MAX_DT);
    if (s.run !== this.lastRun || s.seed !== this.lastSeed) { if (!Number.isNaN(this.lastRun)) { this.pt = 0; this.legs = []; this.lastLeg = -1; } this.lastRun = s.run; this.lastSeed = s.seed; this.ph = phasesFor(s.seed, 0); }
    if (mode !== this.lastMode) { if (this.lastMode !== null) this.tauHold = 2; this.lastMode = mode; }
    this.pt += dt * clamp(s.speed, 0, 3);
    const a = 1 - Math.exp(-dt / 0.12), b = 1 - Math.exp(-dt / 0.08);
    this.env.bass += (clamp(fin(i.bass, 0), 0, 3) - this.env.bass) * a; this.env.mid += (clamp(fin(i.mid, 0), 0, 3) - this.env.mid) * a; this.env.treble += (clamp(fin(i.treble, 0), 0, 3) - this.env.treble) * a;
    this.env.beat += (clamp(fin(i.beat, 0), 0, 2) - this.env.beat) * b; this.env.onset += (clamp(fin(i.onset, 0), 0, 2) - this.env.onset) * b; this.env.energy += (clamp(fin(i.energy, 0), 0, 1.5) - this.env.energy) * a;
    const tgt = { x: fin(i.target.x, 0), y: fin(i.target.y, 0) };
    const T0 = { x: (s.track > 0.05 ? tgt.x : 0) + s.frameOffX * 2, y: (s.track > 0.05 ? tgt.y : 0) + s.frameOffY * 1.4 };   // Target offset (Framing > Advanced) shifts the point the camera looks at
    if (!this.tInit) { this.tx = T0.x; this.ty = T0.y; this.tInit = true; } else { const k = 1 - Math.exp(-dt * clamp(s.trackResp, 0.05, 4) * 0.8); this.tx += (T0.x - this.tx) * k; this.ty += (T0.y - this.ty) * k; }
    const T = { x: this.tx, y: this.ty };
    this.tauHold = Math.max(0, this.tauHold - dt);

    const auto = this.evalMode(mode, this.pt, s, this.ph, s.dir < 0 ? -1 : 1, 1, T) as Auto & { _az?: number; _el?: number };
    const km = 1 - Math.exp(-dt / (0.25 * clamp(s.smooth, 0.1, 4)));
    for (const k of ["az", "el", "px", "py", "zoom"] as const) this.man[k] += (this.manT[k] - this.man[k]) * km;
    const zf = clamp(s.dist, 0.4, 2.5) * Math.exp(-this.man.zoom);                                         // positive manual zoom = zoom in
    const R = 3 * clamp(s.orbitR, 0.3, 2.5) * zf;
    const fr = i.frame ? this.framing.step({ on: s.frameOn > 0.5, margin: s.frameMargin, resp: s.frameResp, preserve: s.framePreserve, minZoom: s.frameMinZ, maxZoom: s.frameMaxZ }, { ...i.frame, dt, camX: this.cur?.x ?? 0, camY: this.cur?.y ?? 0, modeGain: FRAMING_MODE_GAIN[mode], override: this.overrideOn }) : null;
    let x = auto.x, y = auto.y, z = auto.z, yaw = auto.yaw, pitch = auto.pitch, roll = auto.roll;
    const baseAz = auto.orbitAround ? auto._az ?? 0 : 0, baseEl = auto.orbitAround ? auto._el ?? 0 : 0;
    if (auto.orbitAround) { x += T.x * s.track + R * Math.sin(baseAz) * Math.cos(baseEl); y += T.y * s.track + R * Math.sin(baseEl); z += R * (1 - Math.cos(baseAz) * Math.cos(baseEl)); }
    else {
      if (s.track > 0.05) { yaw += Math.atan2(T.x - x, 6) * 0.25 * s.track; pitch += -Math.atan2(T.y - y, 6) * 0.25 * s.track; }   // tracking: look toward the formation centre
    }
    const azM = s.az + this.man.az, elM = (auto.orbitAround ? 0 : s.elev) + this.man.el + (auto.orbitAround ? s.elev : 0);
    if (azM !== 0 || elM !== 0) { x += R * Math.sin(azM) * Math.cos(elM); y += R * Math.sin(elM); z += R * (1 - Math.cos(azM) * Math.cos(elM)); yaw -= azM; pitch += elM; }
    x += (s.panX + this.man.px) * 2.5; y += (s.panY + this.man.py) * 1.6;
    const target: CameraPose = { x: clamp(x, -LIMITS.x, LIMITS.x), y: clamp(y, -LIMITS.y, LIMITS.y), z: clamp(z, -LIMITS.z, LIMITS.z), yaw: clamp(yaw, -LIMITS.yaw, LIMITS.yaw), pitch: clamp(pitch, -LIMITS.pitch, LIMITS.pitch), roll: clamp(roll, -LIMITS.roll, LIMITS.roll), fov: clamp(s.fov * auto.fov * zf * (fr ? fr.zoom : 1), 0.5, 2.4) };
    // smoothing follower: exact exponential approach (frame-rate independent) + velocity limit (no teleport, no extreme acceleration)
    const tau = (0.5 + (this.tauHold > 0 ? 0.9 : 0)) * clamp(s.smooth, 0.1, 4);
    if (!this.cur) this.cur = { ...target };
    else {
      const f = dt > 0 ? 1 - Math.exp(-dt / tau) : 0, c = this.cur, vmax = { x: 4, y: 3, z: 5, yaw: 0.9, pitch: 0.6, roll: 0.5, fov: 0.6 };
      for (const k of ["x", "y", "z", "yaw", "pitch", "roll", "fov"] as const) { const d = (target[k] - c[k]) * f, m = vmax[k] * dt; c[k] += clamp(d, -m, m); }
    }
    const lab = CAMERA_MODE_LABELS[mode] + (this.overrideOn ? " – Manual override" : "");
    return { ...this.cur, travelMul: clamp(auto.travel, 0, 4.5) * (this.cur ? 1 : 1), mode, override: this.overrideOn, label: lab, leg: mode === "journey" ? this.legs[Math.max(0, this.lastLeg)]?.kind ?? null : null, framing: fr };
  }
}
