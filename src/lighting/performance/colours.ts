/**
 * Built-in colour presets and palettes (Phase L1), and how a palette is spread over fixtures.
 *
 * Colours are RGB; on a fixture they go through the same conversion as sound-to-light
 * (colourComponent: red/green/blue as given, white channel = the colour's white part, amber/UV off).
 * The whites below are therefore RGB approximations: on an RGBW fixture they also light its white
 * channel; on an RGB-only fixture "warm white" is a mix of R, G and B. Fixtures with only a colour
 * wheel can't take arbitrary colours (Phase L1 skips them and says so).
 */
import type { LightingColour, LightingPalette } from "./types";

const c = (id: string, name: string, hex: string): LightingColour => ({ id, name, hex });

/** 32 built-in colours (Lighting Colours rows 1–4, in this order). */
export const BUILT_IN_COLOURS: readonly LightingColour[] = [
  c("red", "Red", "#ff0000"),
  c("orange", "Orange", "#ff5000"),
  c("amber", "Amber", "#ff9000"),
  c("yellow", "Yellow", "#ffd000"),
  c("lime", "Lime", "#a0ff00"),
  c("green", "Green", "#00ff00"),
  c("mint", "Mint", "#40ff90"),
  c("cyan", "Cyan", "#00ffff"),
  c("turquoise", "Turquoise", "#00e0c0"),
  c("sky", "Sky blue", "#40a0ff"),
  c("blue", "Blue", "#0000ff"),
  c("indigo", "Indigo", "#3000c0"),
  c("violet", "Violet", "#8000ff"),
  c("purple", "Purple", "#a000c0"),
  c("magenta", "Magenta", "#ff00ff"),
  c("pink", "Pink", "#ff4080"),
  c("warm-white", "Warm white", "#ffc080"),
  c("neutral-white", "Neutral white", "#ffe8d0"),
  c("cool-white", "Cool white", "#d0e0ff"),
  c("white", "White", "#ffffff"),
  c("rose", "Rose", "#ff6080"),
  c("coral", "Coral", "#ff7050"),
  c("gold", "Gold", "#ffb000"),
  c("chartreuse", "Chartreuse", "#d0ff00"),
  c("emerald", "Emerald", "#00c060"),
  c("teal", "Teal", "#008080"),
  c("azure", "Azure", "#0080ff"),
  c("lavender", "Lavender", "#b090ff"),
  c("deep-red", "Deep red", "#a00000"),
  c("deep-blue", "Deep blue", "#000080"),
  c("uv-purple", "UV purple (RGB)", "#5000ff"),
  c("off", "Off (black)", "#000000"),
];

const p = (id: string, name: string, colours: string[]): LightingPalette => ({ id, name, colours });

/** Built-in palettes. */
export const BUILT_IN_PALETTES: readonly LightingPalette[] = [
  p("warm", "Warm", ["#ff6000", "#ff9000", "#ffc080", "#ff3000"]),
  p("cool", "Cool", ["#0080ff", "#00e0ff", "#8040ff", "#d0e0ff"]),
  p("pastel", "Pastel", ["#ffb0c0", "#b0e0ff", "#c0ffb0", "#e0c0ff"]),
  p("neon", "Neon", ["#ff00ff", "#00ffff", "#a0ff00", "#ff0080"]),
  p("sunset", "Sunset", ["#ff3000", "#ff7000", "#ff00a0", "#8000ff"]),
  p("ocean", "Ocean", ["#0000ff", "#0080ff", "#00e0c0", "#00ffff"]),
  p("fire", "Fire", ["#ff0000", "#ff4000", "#ff8000", "#ffc000"]),
  p("ice", "Ice", ["#d0f0ff", "#80c0ff", "#ffffff", "#40a0ff"]),
  p("tropical", "Tropical", ["#00ff80", "#ffd000", "#ff4080", "#00c0ff"]),
  p("underground", "Underground", ["#ff0000", "#300080", "#800000", "#5000ff"]),
  p("festival", "Festival", ["#ff0000", "#ffd000", "#00ff00", "#0080ff", "#ff00ff"]),
  p("warm-ambient", "Warm Ambient", ["#ff9040", "#ffb060", "#ff7020"]),
  p("cool-ambient", "Cool Ambient", ["#4080ff", "#6060ff", "#40c0ff"]),
  p("monochrome", "Monochrome", ["#ffffff", "#808080", "#ffffff", "#404040"]),
];

export function findColour(id: string, custom: readonly LightingColour[]): LightingColour | null {
  return BUILT_IN_COLOURS.find((x) => x.id === id) ?? custom.find((x) => x.id === id) ?? null;
}

export function findPalette(id: string, custom: readonly LightingPalette[]): LightingPalette | null {
  return BUILT_IN_PALETTES.find((x) => x.id === id) ?? custom.find((x) => x.id === id) ?? null;
}

/**
 * Palette assignment order: the target fixtures sorted by universe, then DMX address (so it follows the
 * rig as patched); fixture n gets colour n mod (number of colours). Deterministic, so the same palette on
 * the same selection always looks the same.
 */
export function assignPalette<T extends { id: string; universe: number; address: number }>(fixtures: readonly T[], colours: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!colours.length) return out;
  const sorted = [...fixtures].sort((a, b) => a.universe - b.universe || a.address - b.address || a.id.localeCompare(b.id));
  sorted.forEach((f, i) => out.set(f.id, colours[i % colours.length]));
  return out;
}
