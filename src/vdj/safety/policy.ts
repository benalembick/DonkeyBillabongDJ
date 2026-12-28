/**
 * VDJ central visual safety policy (V1.3B). Versioned, pure, no DOM.
 *
 * Every scene request goes through `resolveSafety()` before it reaches a shader: invalid values are rejected, values are
 * clamped to the active profile and to the global limits, and the result records which layer limited each value.
 *
 * Precedence, highest authority first (this is the implemented order; `limitedBy` reports it):
 *   1 blackout → 2 stale/invalid renderer state → 3 mandatory global limits → 4 active safety profile →
 *   5 scene-specific limits → 6 adaptive-quality restrictions → 7 user preferences → 8 audio-reactivity mappings → 9 scene defaults
 * Layers 7–9 are *requests*; layers 1–6 are *caps*. A cap can only lower a value, never raise one, and conflicts resolve to the lowest.
 *
 * The numeric limits below are VDJ engineering choices, deliberately stricter than the published criteria in standards.ts
 * (≤3 flashes/s, 10 % luminance step). They are not themselves a standard and are not a guarantee for any display.
 */
import { STANDARDS } from "./standards";

export const SAFETY_POLICY_VERSION = 1;

export type SafetyProfileId = "standard" | "family" | "reducedMotion" | "ambient" | "performance" | "custom";
export const SAFETY_PROFILE_IDS: readonly SafetyProfileId[] = ["standard", "family", "reducedMotion", "ambient", "performance", "custom"];
export const PROFILE_LABELS: Record<SafetyProfileId, string> = { standard: "Standard", family: "Family & Scouts", reducedMotion: "Reduced Motion", ambient: "Ambient", performance: "Performance", custom: "Custom" };

export interface SafetyLimits {
  /** Final output brightness multiplier 0..1. */
  maxBrightness: number;
  /** Scene "intensity" parameter 0..1. */
  maxIntensity: number;
  /** Speed / rotation / camera-travel multiplier 0..1. */
  maxMotion: number;
  /** Depth of beat-driven luminance modulation 0..1. */
  maxBeatPulse: number;
  /** Opposing luminance-change pairs per second the drive may produce. */
  maxFlashesPerSecond: number;
  /** Minimum time between flash leading edges. */
  minFlashSpacingMs: number;
  /** Largest change of the luminance drive per second (slew). */
  maxLuminanceSlewPerSec: number;
  /** Palette/hue cycling speed in cycles per second. */
  maxColourCyclesPerSec: number;
  /** Mean frame luminance the scene may reach (prevents full-white output). */
  maxMeanLuminance: number;
}

/** Mandatory global limits: no profile, scene, user setting or automation can exceed these. */
export const GLOBAL_LIMITS: Readonly<SafetyLimits> = Object.freeze({
  maxBrightness: 0.9,
  maxIntensity: 1,
  maxMotion: 1,
  maxBeatPulse: 0.6,
  maxFlashesPerSecond: 2.5, // below the published 3/s
  minFlashSpacingMs: 360, // ITU-R BT.1702-3: ≥360 ms leading-edge spacing is acceptable at 50 Hz
  maxLuminanceSlewPerSec: 6,
  maxColourCyclesPerSec: 0.5,
  maxMeanLuminance: 0.6,
});

export const PROFILE_LIMITS: Readonly<Record<Exclude<SafetyProfileId, "custom">, Readonly<SafetyLimits>>> = Object.freeze({
  standard: { maxBrightness: 0.85, maxIntensity: 1, maxMotion: 1, maxBeatPulse: 0.5, maxFlashesPerSecond: 2, minFlashSpacingMs: 400, maxLuminanceSlewPerSec: 4, maxColourCyclesPerSec: 0.25, maxMeanLuminance: 0.5 },
  family: { maxBrightness: 0.7, maxIntensity: 0.7, maxMotion: 0.6, maxBeatPulse: 0.25, maxFlashesPerSecond: 1, minFlashSpacingMs: 800, maxLuminanceSlewPerSec: 2, maxColourCyclesPerSec: 0.1, maxMeanLuminance: 0.4 },
  reducedMotion: { maxBrightness: 0.8, maxIntensity: 0.8, maxMotion: 0.25, maxBeatPulse: 0.25, maxFlashesPerSecond: 1, minFlashSpacingMs: 800, maxLuminanceSlewPerSec: 2, maxColourCyclesPerSec: 0.1, maxMeanLuminance: 0.45 },
  /** Opt-in: every limit at the mandatory global ceiling (still below the published 3 flashes/s and 10 % luminance-step criteria). The global limits cannot be exceeded by any profile. */
  performance: { maxBrightness: GLOBAL_LIMITS.maxBrightness, maxIntensity: 1, maxMotion: 1, maxBeatPulse: GLOBAL_LIMITS.maxBeatPulse, maxFlashesPerSecond: GLOBAL_LIMITS.maxFlashesPerSecond, minFlashSpacingMs: GLOBAL_LIMITS.minFlashSpacingMs, maxLuminanceSlewPerSec: GLOBAL_LIMITS.maxLuminanceSlewPerSec, maxColourCyclesPerSec: GLOBAL_LIMITS.maxColourCyclesPerSec, maxMeanLuminance: GLOBAL_LIMITS.maxMeanLuminance },
  ambient: { maxBrightness: 0.6, maxIntensity: 0.5, maxMotion: 0.3, maxBeatPulse: 0.1, maxFlashesPerSecond: 0.5, minFlashSpacingMs: 1500, maxLuminanceSlewPerSec: 0.8, maxColourCyclesPerSec: 0.05, maxMeanLuminance: 0.35 },
});

/** The bounds each limit field may take (used to validate Custom). */
const LIMIT_KEYS = Object.keys(GLOBAL_LIMITS) as (keyof SafetyLimits)[];
/** For "minimum"-style limits a larger value is *less* strict. */
const MIN_STYLE: ReadonlySet<keyof SafetyLimits> = new Set(["minFlashSpacingMs"]);

/** Custom limits: every field clamped so it can never be less strict than the global limits. Unknown / invalid fields fall back to Standard. */
export function sanitiseCustomLimits(x: unknown): SafetyLimits {
  const src = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
  const out = { ...PROFILE_LIMITS.standard } as SafetyLimits;
  for (const k of LIMIT_KEYS) {
    const v = src[k];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const g = GLOBAL_LIMITS[k];
    out[k] = MIN_STYLE.has(k) ? Math.max(g, Math.min(10_000, v)) : Math.max(0, Math.min(g, v));
  }
  return out;
}

export function limitsFor(profile: SafetyProfileId, custom?: unknown): SafetyLimits {
  return profile === "custom" ? sanitiseCustomLimits(custom) : { ...PROFILE_LIMITS[profile] };
}

export type Layer = "blackout" | "stale" | "global" | "profile" | "scene" | "adaptive" | "user" | "audio" | "default";

/** What a scene (after user and audio influence) asks for. All 0..1 except rates. */
export interface SafetyRequest {
  brightness: number;
  intensity: number;
  motion: number;
  beatPulse: number;
  colourCyclesPerSec: number;
  meanLuminance: number;
}
export type SafetyKey = keyof SafetyRequest;
const REQUEST_KEYS: SafetyKey[] = ["brightness", "intensity", "motion", "beatPulse", "colourCyclesPerSec", "meanLuminance"];
const CAP_FIELD: Record<SafetyKey, keyof SafetyLimits> = {
  brightness: "maxBrightness",
  intensity: "maxIntensity",
  motion: "maxMotion",
  beatPulse: "maxBeatPulse",
  colourCyclesPerSec: "maxColourCyclesPerSec",
  meanLuminance: "maxMeanLuminance",
};

export interface SafetyContext {
  profile: SafetyProfileId;
  custom?: unknown;
  /** Optional per-scene caps (only fields present are applied). */
  scene?: Partial<Record<SafetyKey, number>>;
  /** Adaptive-quality restrictions as multipliers 0..1 on motion and beat pulse. */
  adaptive?: { motionScale?: number; pulseScale?: number };
  blackout: boolean;
  /** Renderer state is stale/invalid → safe idle. */
  stale: boolean;
}

export interface SafetyResolution {
  visible: boolean;
  /** Applied values (0 when not visible). */
  applied: SafetyRequest;
  /** For each key: the highest-authority layer that lowered the request, or null if untouched. */
  limitedBy: Partial<Record<SafetyKey, Layer>>;
  rejected: SafetyKey[];
  mode: "normal" | "idle" | "blackout";
  limits: SafetyLimits;
  policyVersion: number;
}

export const SAFE_IDLE: Readonly<SafetyRequest> = Object.freeze({ brightness: 0.12, intensity: 0, motion: 0, beatPulse: 0, colourCyclesPerSec: 0, meanLuminance: 0.1 });
const ZERO: SafetyRequest = { brightness: 0, intensity: 0, motion: 0, beatPulse: 0, colourCyclesPerSec: 0, meanLuminance: 0 };

export interface RequestLayers {
  defaults: Partial<SafetyRequest>;
  user?: Partial<SafetyRequest>;
  audio?: Partial<SafetyRequest>;
}

/** Merge request layers (audio over user over defaults) and apply every cap. Invalid (non-finite / out of type) values are rejected, not clamped into place. */
export function resolveSafety(layers: RequestLayers, ctx: SafetyContext): SafetyResolution {
  const limits = limitsFor(ctx.profile, ctx.custom);
  const base = { ...ZERO };
  const origin: Partial<Record<SafetyKey, Layer>> = {};
  const rejected: SafetyKey[] = [];
  const merge = (src: Partial<SafetyRequest> | undefined, layer: Layer) => {
    if (!src) return;
    for (const k of REQUEST_KEYS) {
      const v = src[k];
      if (v === undefined) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        if (!rejected.includes(k)) rejected.push(k);
        continue;
      }
      base[k] = v;
      origin[k] = layer;
    }
  };
  merge(layers.defaults, "default");
  merge(layers.user, "user");
  merge(layers.audio, "audio");

  const out = { ...base };
  const limitedBy: Partial<Record<SafetyKey, Layer>> = {};
  const cap = (k: SafetyKey, ceiling: number | undefined, layer: Layer) => {
    if (ceiling === undefined || !Number.isFinite(ceiling)) return;
    if (out[k] > ceiling) {
      out[k] = Math.max(0, ceiling);
      limitedBy[k] = layer; // later (higher authority) caps overwrite the label
    }
  };
  // Ascending authority so the highest layer that bit is the one reported.
  for (const k of REQUEST_KEYS) {
    if (k === "motion" && ctx.adaptive?.motionScale !== undefined) cap(k, out[k] * clamp01(ctx.adaptive.motionScale), "adaptive");
    if (k === "beatPulse" && ctx.adaptive?.pulseScale !== undefined) cap(k, out[k] * clamp01(ctx.adaptive.pulseScale), "adaptive");
    cap(k, ctx.scene?.[k], "scene");
    cap(k, limits[CAP_FIELD[k]], "profile");
    cap(k, GLOBAL_LIMITS[CAP_FIELD[k]], "global");
  }
  const rawAbove1 = (k: SafetyKey) => k !== "colourCyclesPerSec" && out[k] > 1;
  for (const k of REQUEST_KEYS) if (rawAbove1(k)) out[k] = 1;

  if (ctx.blackout) return { visible: false, applied: { ...ZERO }, limitedBy: Object.fromEntries(REQUEST_KEYS.map((k) => [k, "blackout" as Layer])), rejected, mode: "blackout", limits, policyVersion: SAFETY_POLICY_VERSION };
  if (ctx.stale) {
    const idle = { ...SAFE_IDLE };
    for (const k of REQUEST_KEYS) idle[k] = Math.min(idle[k], out[k]);
    return { visible: true, applied: idle, limitedBy: Object.fromEntries(REQUEST_KEYS.map((k) => [k, "stale" as Layer])), rejected, mode: "idle", limits, policyVersion: SAFETY_POLICY_VERSION };
  }
  return { visible: true, applied: out, limitedBy, rejected, mode: "normal", limits, policyVersion: SAFETY_POLICY_VERSION };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/**
 * Runtime governor for a scalar luminance drive (0..1, linear-light, "how bright the scene's modulated element is").
 * Scenes must route every beat/onset-driven luminance modulation through it. It:
 *  - slew-limits the drive,
 *  - detects reversals of at least the published 10 % step (STANDARDS.wcag.generalFlashDelta) and refuses a reversal that would exceed the
 *    profile's flashes-per-second or leading-edge spacing — the drive keeps its extreme instead.
 * It only sees the scalar it is given. It cannot see spatial structure or anything a shader does outside the drive, so it is a
 * parameter-level safeguard, not a rendered-frame assessment (see assess.ts for that).
 */
export class FlashGovernor {
  private y = 0;
  private dir = 0;
  private peak = 0;
  private times: number[] = [];
  private t = 0;
  blocked = 0;
  reversals = 0;

  constructor(private limits: SafetyLimits, private readonly threshold: number = STANDARDS.wcag.generalFlashDelta) {}

  setLimits(l: SafetyLimits): void {
    this.limits = l;
  }

  get value(): number {
    return this.y;
  }

  reset(value = 0): void {
    this.y = clamp01(value);
    this.dir = 0;
    this.peak = this.y;
    this.times = [];
  }

  private allowReversal(): boolean {
    const l = this.limits;
    const inWindow = this.times.filter((x) => this.t - x < 1).length;
    if (inWindow >= Math.floor(2 * l.maxFlashesPerSecond)) return false;
    const n = this.times.length;
    if (n >= 2 && (this.t - this.times[n - 2]) * 1000 < l.minFlashSpacingMs) return false;
    return true;
  }

  /** Feed the requested drive and elapsed seconds; returns the allowed drive. */
  step(target: number, dtS: number): number {
    const dt = Number.isFinite(dtS) ? Math.max(0.0005, Math.min(0.25, dtS)) : 0.016;
    this.t += dt;
    const want = clamp01(target);
    const maxStep = this.limits.maxLuminanceSlewPerSec * dt;
    let next = this.y + Math.max(-maxStep, Math.min(maxStep, want - this.y));
    const moving = Math.sign(next - this.y);
    if (moving !== 0) {
      if (this.dir === 0) {
        this.dir = moving;
        this.peak = this.y;
      }
      if (moving === this.dir) {
        // continuing: the extreme follows the drive
        this.peak = next;
      } else if (Math.abs(this.peak - next) >= this.threshold) {
        // an opposing change of at least the flash step
        if (this.allowReversal()) {
          this.times.push(this.t);
          if (this.times.length > 16) this.times.shift();
          this.reversals++;
          this.dir = moving;
          this.peak = next;
        } else {
          this.blocked++;
          // Not allowed to reverse at flash speed: drift back at a tenth of the slew instead of freezing at the extreme
          // (freezing at the bright extreme would leave the output stuck bright).
          next = this.y + Math.sign(next - this.y) * Math.min(Math.abs(next - this.y), maxStep * 0.1);
        }
      }
    }
    this.y = next;
    return this.y;
  }
}
