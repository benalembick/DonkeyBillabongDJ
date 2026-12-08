/**
 * Lighting style presets (Phase L3): starting configurations for the Intelligent Lighting Director — not rules
 * about how a genre must be lit. Built-in styles are read-only; duplicate one to edit it. Palettes are the built-in
 * performance palettes (colours.ts), effects the L2 effect types.
 */
import type { EffectType } from "../performance/effects";
import { isEffectType } from "../performance/effects";
import { ENERGY_STATES, type EnergyLevel, type EnergyLook, type LightingStyle } from "./types";

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

const L = (palette: string, effects: EffectType[], speed: number, intensity: number, brightness: number): EnergyLook => ({ palette, effects, speed, intensity, brightness });

function style(id: string, name: string, description: string, looks: Record<EnergyLevel, EnergyLook>, over: Partial<LightingStyle> = {}): LightingStyle {
  return {
    id: `builtin:${id}`,
    name,
    builtIn: true,
    description,
    looks,
    vocalPalette: "pastel",
    brightnessMin: 0.15,
    brightnessMax: 1,
    movement: 0.4,
    movementPatterns: ["circle", "figure8", "sweepH"],
    energyResponse: 0.8,
    changeOn: "phrase",
    dropBehaviour: "accent",
    dropScene: null,
    breakdownBehaviour: "dim",
    breakdownLevel: 0.45,
    complexity: 2,
    minLookS: 16,
    groups: [],
    fadeMs: 1500,
    tempo: 120,
    ...over,
  };
}

export const BUILT_IN_STYLES: readonly LightingStyle[] = [
  style("ambient", "Ambient", "Slow colour washes, no flashing, hardly any movement", {
    ambient: L("ocean", ["static"], 32, 0.4, 0.35),
    low: L("ocean", ["colourFade"], 32, 0.5, 0.45),
    medium: L("cool", ["colourFade"], 16, 0.6, 0.55),
    high: L("cool", ["gradient"], 16, 0.7, 0.65),
    peak: L("pastel", ["gradient"], 8, 0.8, 0.75),
  }, { complexity: 1, movement: 0.1, movementPatterns: ["ellipse"], changeOn: "phrase", dropBehaviour: "none", minLookS: 32, fadeMs: 4000, brightnessMax: 0.8 }),
  style("warmup", "Warm Up", "Warm colours, gentle pulses, energy held back", {
    ambient: L("warm", ["static"], 32, 0.4, 0.4),
    low: L("warm", ["colourFade", "sine"], 16, 0.5, 0.5),
    medium: L("sunset", ["colourFade", "sine"], 8, 0.6, 0.6),
    high: L("sunset", ["colourWave", "pulse"], 8, 0.7, 0.7),
    peak: L("fire", ["colourWave", "pulse"], 4, 0.8, 0.8),
  }, { movement: 0.2, energyResponse: 0.6, brightnessMax: 0.85, minLookS: 24 }),
  style("club", "Club", "Beat-locked pulses and chases on a dance palette", {
    ambient: L("cool", ["static"], 16, 0.5, 0.4),
    low: L("cool", ["colourFade", "sine"], 8, 0.6, 0.55),
    medium: L("neon", ["colourWave", "pulse"], 4, 0.7, 0.7),
    high: L("neon", ["paletteChase", "chase"], 2, 0.85, 0.85),
    peak: L("neon", ["mirrorChase", "pulse"], 1, 1, 1),
  }),
  style("festival", "Festival", "Big saturated looks, wide movement, strong drops", {
    ambient: L("sunset", ["static"], 16, 0.5, 0.45),
    low: L("sunset", ["colourFade", "sine"], 8, 0.6, 0.6),
    medium: L("fire", ["colourWave", "pulse"], 4, 0.75, 0.75),
    high: L("neon", ["rainbow", "chase"], 2, 0.9, 0.9),
    peak: L("neon", ["mirrorChase", "centreOut"], 1, 1, 1),
  }, { movement: 0.8, complexity: 3, movementPatterns: ["fan", "sweepH", "figure8"], minLookS: 12 }),
  style("underground", "Underground", "Dark, sparse, mostly one colour; slow sweeps", {
    ambient: L("ocean", ["static"], 32, 0.4, 0.25),
    low: L("ocean", ["static", "sine"], 16, 0.5, 0.35),
    medium: L("cool", ["static", "pulse"], 4, 0.6, 0.5),
    high: L("cool", ["static", "chase"], 2, 0.7, 0.65),
    peak: L("fire", ["static", "pulse"], 1, 0.8, 0.8),
  }, { brightnessMax: 0.8, movement: 0.3, movementPatterns: ["sweepH"], vocalPalette: null, minLookS: 32 }),
  style("dnb", "Drum and Bass", "Fast chases at half-time accents, cold palette", {
    ambient: L("cool", ["static"], 16, 0.5, 0.4),
    low: L("cool", ["colourFade", "sine"], 8, 0.6, 0.55),
    medium: L("ocean", ["colourWave", "chase"], 2, 0.75, 0.75),
    high: L("neon", ["paletteChase", "bounce"], 1, 0.9, 0.9),
    peak: L("neon", ["mirrorChase", "chase"], 1, 1, 1),
  }, { changeOn: "bar", minLookS: 12, movement: 0.5 }),
  style("house", "House", "Warm to bright, four-to-the-floor pulses", {
    ambient: L("warm", ["static"], 16, 0.5, 0.45),
    low: L("warm", ["colourFade", "sine"], 8, 0.6, 0.55),
    medium: L("sunset", ["colourWave", "pulse"], 4, 0.7, 0.7),
    high: L("fire", ["paletteChase", "pulse"], 4, 0.85, 0.85),
    peak: L("neon", ["colourWave", "centreOut"], 2, 1, 1),
  }),
  style("techno", "Techno", "Mono-colour, hard chases and scanners", {
    ambient: L("cool", ["static"], 16, 0.5, 0.35),
    low: L("cool", ["static", "sine"], 8, 0.6, 0.5),
    medium: L("cool", ["static", "chase"], 2, 0.75, 0.7),
    high: L("ocean", ["static", "scanner"], 2, 0.9, 0.85),
    peak: L("ocean", ["static", "mirrorChase"], 1, 1, 1),
  }, { vocalPalette: null, movement: 0.5, movementPatterns: ["sweepH", "sweepDiag"], changeOn: "phrase" }),
  style("ukg", "UK Garage", "Swingy colour waves, mid-tempo pulses", {
    ambient: L("pastel", ["static"], 16, 0.5, 0.45),
    low: L("pastel", ["colourFade", "sine"], 8, 0.6, 0.55),
    medium: L("neon", ["colourWave", "pulse"], 2, 0.7, 0.7),
    high: L("neon", ["alternate", "bounce"], 2, 0.85, 0.85),
    peak: L("sunset", ["colourWave", "centreOut"], 1, 1, 1),
  }, { changeOn: "bar", minLookS: 12 }),
  style("hiphop", "Hip Hop", "Warm, punchy accents, little movement", {
    ambient: L("warm", ["static"], 16, 0.5, 0.45),
    low: L("warm", ["static", "sine"], 8, 0.6, 0.55),
    medium: L("fire", ["static", "pulse"], 2, 0.7, 0.7),
    high: L("fire", ["alternate", "pulse"], 2, 0.85, 0.85),
    peak: L("sunset", ["colourWave", "pulse"], 1, 1, 1),
  }, { movement: 0.2, vocalPalette: "warm", changeOn: "bar", minLookS: 12 }),
  style("reggaeton", "Reggaeton", "Tropical palette, dembow-locked pulses", {
    ambient: L("sunset", ["static"], 16, 0.5, 0.45),
    low: L("sunset", ["colourFade", "sine"], 8, 0.6, 0.55),
    medium: L("fire", ["colourWave", "pulse"], 2, 0.75, 0.75),
    high: L("neon", ["paletteChase", "bounce"], 2, 0.85, 0.85),
    peak: L("neon", ["mirrorChase", "pulse"], 1, 1, 1),
  }, { changeOn: "bar", minLookS: 12 }),
  style("rock", "Rock", "Warm whites and reds, big level swings, slow moves", {
    ambient: L("warm", ["static"], 16, 0.5, 0.4),
    low: L("warm", ["static", "sine"], 8, 0.6, 0.55),
    medium: L("fire", ["static", "pulse"], 4, 0.7, 0.75),
    high: L("fire", ["alternate", "chase"], 2, 0.85, 0.9),
    peak: L("fire", ["altGroups", "pulse"], 1, 1, 1),
  }, { movement: 0.3, vocalPalette: "warm", changeOn: "bar" }),
  style("chillout", "Chillout", "Soft gradients, very slow changes", {
    ambient: L("pastel", ["static"], 32, 0.4, 0.35),
    low: L("pastel", ["colourFade"], 32, 0.5, 0.4),
    medium: L("ocean", ["gradient"], 16, 0.6, 0.5),
    high: L("ocean", ["gradient", "sine"], 16, 0.6, 0.6),
    peak: L("cool", ["colourWave"], 8, 0.7, 0.7),
  }, { complexity: 1, movement: 0.1, dropBehaviour: "none", breakdownBehaviour: "hold", minLookS: 32, fadeMs: 4000, brightnessMax: 0.75 }),
  style("custom", "Custom", "A neutral starting point — duplicate and edit", {
    ambient: L("cool", ["static"], 16, 0.5, 0.4),
    low: L("cool", ["colourFade"], 8, 0.6, 0.55),
    medium: L("warm", ["colourWave"], 4, 0.7, 0.7),
    high: L("neon", ["paletteChase", "pulse"], 2, 0.85, 0.85),
    peak: L("neon", ["colourWave", "pulse"], 1, 1, 1),
  }),
];

export const DEFAULT_STYLE_ID = "builtin:club";

const sanitiseLook = (raw: unknown, d: EnergyLook): EnergyLook => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<EnergyLook>;
  const effects = Array.isArray(r.effects) ? r.effects.filter(isEffectType).slice(0, 4) : d.effects;
  return {
    palette: typeof r.palette === "string" && r.palette ? r.palette : d.palette,
    effects: effects.length ? effects : d.effects,
    speed: Math.max(0.25, Math.min(64, num(r.speed, d.speed))),
    intensity: clamp01(num(r.intensity, d.intensity)),
    brightness: clamp01(num(r.brightness, d.brightness)),
  };
};

/** A valid user style from anything (imports, old configs). Built-in ids can't be overwritten. */
export function sanitiseStyle(raw: unknown, base: LightingStyle = BUILT_IN_STYLES[BUILT_IN_STYLES.length - 1]): LightingStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<LightingStyle>;
  if (typeof r.name !== "string" || !r.name.trim()) return null;
  const looks = Object.fromEntries(ENERGY_STATES.map((s) => [s, sanitiseLook(r.looks?.[s], base.looks[s])])) as Record<EnergyLevel, EnergyLook>;
  const min = clamp01(num(r.brightnessMin, base.brightnessMin));
  return {
    id: typeof r.id === "string" && r.id && !r.id.startsWith("builtin:") ? r.id : `style-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: r.name.trim().slice(0, 40),
    description: typeof r.description === "string" ? r.description.slice(0, 200) : "",
    looks,
    vocalPalette: typeof r.vocalPalette === "string" ? r.vocalPalette : r.vocalPalette === null ? null : base.vocalPalette,
    brightnessMin: min,
    brightnessMax: Math.max(min, clamp01(num(r.brightnessMax, base.brightnessMax))),
    movement: clamp01(num(r.movement, base.movement)),
    movementPatterns: Array.isArray(r.movementPatterns) ? r.movementPatterns.filter(isEffectType).slice(0, 6) : base.movementPatterns,
    energyResponse: clamp01(num(r.energyResponse, base.energyResponse)),
    changeOn: r.changeOn === "immediate" || r.changeOn === "beat" || r.changeOn === "bar" || r.changeOn === "phrase" ? r.changeOn : base.changeOn,
    dropBehaviour: r.dropBehaviour === "accent" || r.dropBehaviour === "scene" || r.dropBehaviour === "none" ? r.dropBehaviour : base.dropBehaviour,
    dropScene: typeof r.dropScene === "string" ? r.dropScene : null,
    breakdownBehaviour: r.breakdownBehaviour === "dim" || r.breakdownBehaviour === "ambient" || r.breakdownBehaviour === "hold" ? r.breakdownBehaviour : base.breakdownBehaviour,
    breakdownLevel: clamp01(num(r.breakdownLevel, base.breakdownLevel)),
    complexity: r.complexity === 1 || r.complexity === 2 || r.complexity === 3 ? r.complexity : base.complexity,
    minLookS: Math.max(1, Math.min(600, num(r.minLookS, base.minLookS))),
    groups: Array.isArray(r.groups) ? r.groups.filter((g): g is string => typeof g === "string") : [],
    fadeMs: Math.max(0, Math.min(16000, num(r.fadeMs, base.fadeMs))),
    tempo: Math.max(40, Math.min(220, num(r.tempo, base.tempo))),
  };
}

export const STYLES_SCHEMA = "dbdj.lighting-styles/1";
