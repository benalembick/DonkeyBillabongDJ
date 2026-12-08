/**
 * Lighting performance data (Phase L1): fixture groups, colours, palettes, scenes and performance settings.
 * Persisted inside the existing lighting configuration (LightingConfig.performance → lighting.json /
 * localStorage), never in a separate store. Runtime state (selection, current looks, preview, armed,
 * blackout, freeze) is NOT persisted: a restart never brings back a look by itself.
 */
import type { Quantize } from "../../core/engine/scheduler";
import type { ParamId } from "./parameters";
import type { EffectSettings, EffectType } from "./effects";
import type { MovementCalibration } from "./movement";
import type { IntelligenceConfig } from "../intelligence/types";
import type { ShowStudioConfig } from "../show/types";
import type { IntegrationConfig } from "../integration/types";

/** Colour 0..1 per component. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** What the performance layer sets on one fixture; a missing field = not set (the desk / sound decide). */
export interface FixtureLook {
  colour?: Rgb;
  /** 0..1 (the fixture's own level; the grand master and output limit still apply on top). */
  dimmer?: number;
  /**
   * Phase L2: other continuous parameters, 0..1 over the fixture's usable range (white / amber / uv override the
   * values derived from `colour`). pan / tilt are ENVELOPE-RELATIVE (0..1 inside the fixture's calibration).
   */
  params?: Partial<Record<ParamId, number>>;
  /** Phase L2: discrete parameters (colour wheel, gobo, prism…) by documented option NAME. */
  options?: Partial<Record<ParamId, string>>;
}

/** A running lighting effect (Phase L2). Runtime only — scenes and presets store `StoredEffect`s. */
export interface EffectInstance {
  id: string;
  type: EffectType;
  /** Target fixture ids, in effect order (universe, then address). */
  targets: string[];
  settings: EffectSettings;
  /** latched: runs until stopped · momentary: runs while its pad is held (released on release / disconnect / profile change). */
  mode: "latched" | "momentary";
  /** Who holds a momentary effect (e.g. "launchpad:hardware"). */
  owner: string | null;
  /** Controller clock (ms) when it started. */
  startedAt: number;
  /** Fading out since (ms); removed when the fade-out completes. */
  stoppingAt?: number;
  /** Launch order: later effects compose on top of earlier ones. */
  seq: number;
  presetId?: string;
}

/** An effect as stored in a scene or a preset (no runtime fields). */
export interface StoredEffect {
  type: EffectType;
  /** Fixture ids (scenes) — presets leave this out and use the selection. */
  targets?: string[];
  settings: EffectSettings;
}

/** The performance layer's state: per-fixture looks, muted groups and running effects. */
export interface PerformState {
  looks: Record<string, FixtureLook>;
  /** Group ids whose fixtures are held dark. */
  muted: string[];
  /** Phase L2: running effects (latched first by launch order, then momentary). */
  effects: EffectInstance[];
}

export const emptyState = (): PerformState => ({ looks: {}, muted: [], effects: [] });

/** A saved effect (Phase L2): type + settings, launched on the selection. */
export interface EffectPreset {
  id: string;
  name: string;
  /** Pad slot 1..64. */
  slot: number;
  /** Pad colour (#rrggbb). */
  colour: string;
  type: EffectType;
  settings: EffectSettings;
}

/** A saved moving-head position (Phase L2): envelope-relative per fixture. */
export interface PositionPreset {
  id: string;
  name: string;
  /** Pad slot 1..64. */
  slot: number;
  positions: Record<string, { u: number; v: number }>;
}

export interface LightingGroup {
  /** Stable id (never reused). */
  id: string;
  name: string;
  /** Pad colour (#rrggbb). */
  colour: string;
  /** Patched fixture ids (a fixture can be in several groups). */
  fixtureIds: string[];
  /** Pad slot 1..64: which Launchpad group pad shows it (independent of list order). */
  slot: number;
}

export interface LightingColour {
  id: string;
  name: string;
  hex: string;
}

export interface LightingPalette {
  id: string;
  name: string;
  /** Colours spread over the target fixtures in order (see assignPalette). */
  colours: string[];
}

export const SCENE_CATEGORIES = ["Ambient", "Warm Up", "Dance", "Build", "Drop", "Breakdown", "Peak", "Outro", "Spotlight", "Custom"] as const;
export type SceneCategory = (typeof SCENE_CATEGORIES)[number];

/** A stored performance-layer state. */
export interface LightingScene {
  id: string;
  /** Pad slot 1..128 on the Lighting Scenes profile (banks of 64). */
  slot: number;
  name: string;
  category: SceneCategory;
  /** Representative colour for its pad (#rrggbb). */
  colour: string;
  /**
   * full: the scene IS the performance look — fixtures it doesn't mention go back to the desk / sound.
   * partial: only what it stores changes; everything else is left exactly as it is.
   */
  kind: "full" | "partial";
  /** Per-fixture looks, colours as #rrggbb; Phase L2 adds advanced parameters, options and positions. */
  looks: Record<string, SceneLook>;
  /** Muted group ids (full scenes: replaces the muted set; partial: only these are muted additionally). */
  muted?: string[];
  /** Existing effects this scene switches (sound-to-light, beat pulse, downbeat accent, movement). Absent = unchanged. */
  effects?: { sound?: boolean; beatFlash?: boolean; downbeatAccent?: boolean; movement?: boolean };
  /** Phase L2 effects the scene starts (full scenes replace the running latched effects). */
  fx?: StoredEffect[];
  /** Crossfade into the scene, ms (0 = cut). */
  fadeMs: number;
}

export interface SceneLook {
  colour?: string;
  dimmer?: number;
  params?: Partial<Record<ParamId, number>>;
  options?: Partial<Record<ParamId, string>>;
}

export interface LightingSafety {
  /**
   * No strobe of any kind (manual or on drops), effects slowed below the flashing range, and a final-output
   * guard that limits how fast light-output channels can change. A best-effort software restriction, not certified
   * photosensitivity protection. Phase L4D: ON for new setups; setups saved before L4D keep their stored value
   * (absent = off, their existing behaviour) and are told about the new default once — see
   * docs/architecture/lighting-show-studio.md "Rapid-flashing default".
   */
  noRapidFlashing: boolean;
  /**
   * Phase L4D: the performer has seen the "rapid flashing is now restricted by default" notice (or the setup was
   * created with the new default). Absent on setups saved before L4D.
   */
  flashDefaultReviewed?: boolean;
  /** Highest output the grand master may reach, 0..1 (default 1). Applies to every source. */
  maxOutput: number;
  /** Highest UV level the performance controls may set, 0..1 (default 1). */
  uvMax: number;
}

export interface PerformanceSettings {
  /** Launch timing for scenes, colours and palettes. */
  quantize: Quantize;
  /** With no beat grid, run quantised actions immediately (off: refuse them). */
  fallbackImmediate: boolean;
  /** Crossfade for colour, palette and level changes, ms. */
  fadeMs: number;
  /** Level used by fixture identification (Diagnostics), 0..1 — kept low. */
  identifyLevel: number;
}

export interface LightingPerformanceConfig {
  groups: LightingGroup[];
  /** User-saved colours (the built-in presets are in colours.ts). */
  colours: LightingColour[];
  /** User palettes (built-in palettes are in colours.ts). */
  palettes: LightingPalette[];
  scenes: LightingScene[];
  settings: PerformanceSettings;
  /** Phase L2: stable fixture pad slots (fixture id → 1..128) — Diagnostics, fixture faders, MIDI actions. */
  fixtureSlots: Record<string, number>;
  /** Phase L2: moving-head calibration per fixture id. Movement is unavailable until it is enabled. */
  movement: Record<string, MovementCalibration>;
  effectPresets: EffectPreset[];
  positionPresets: PositionPreset[];
  /** Phase L3: intelligent music-reactive lighting (mappings, Director, styles, section looks). Absent = defaults. */
  intelligence?: IntelligenceConfig;
  /** Phase L4: Lighting Show Studio (shows, patterns, chains). Absent = empty studio. */
  shows?: ShowStudioConfig;
  /** Phase L5: DJ ↔ lighting integration (Auto DJ lighting, blending, DJ triggers). Absent = off. */
  integration?: IntegrationConfig;
}

export const DEFAULT_PERFORMANCE_SETTINGS: PerformanceSettings = { quantize: "immediate", fallbackImmediate: false, fadeMs: 0, identifyLevel: 0.2 };
export const DEFAULT_SAFETY: LightingSafety = { noRapidFlashing: true, maxOutput: 1, uvMax: 1, flashDefaultReviewed: true };

export function defaultPerformanceConfig(): LightingPerformanceConfig {
  return { groups: [], colours: [], palettes: [], scenes: [], settings: { ...DEFAULT_PERFORMANCE_SETTINGS }, fixtureSlots: {}, movement: {}, effectPresets: [], positionPresets: [] };
}

/** Lowest free slot (1..max) among items. */
export function freeSlot(items: readonly { slot: number }[], max: number): number | null {
  const used = new Set(items.map((i) => i.slot));
  for (let s = 1; s <= max; s++) if (!used.has(s)) return s;
  return null;
}

export const hexToRgb = (hex: string): Rgb => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
};

export const rgbToHex = (c: Rgb): string =>
  "#" +
  [c.r, c.g, c.b]
    .map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0"))
    .join("");

export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
