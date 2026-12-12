/**
 * Shared lighting parameter registry (Phase L2): what each fixture can actually do, as controllable parameters,
 * derived ONLY from its fixture definition (channel types, documented value ranges, slot colours, direction).
 *
 *   continuous  dimmer, red … uv, colour temperature, pan/tilt (16-bit when a fine channel follows), movement speed
 *               (only when documented as pan/tilt speed), zoom, focus, iris, frost — a value 0..1 over the
 *               channel's usable span; "reversed" channels are flipped so 0→1 always means small→big / closed→open.
 *   discrete    colour wheel, gobo, gobo rotation, prism, prism rotation — ONLY the named ranges the definition
 *               documents, minus service / auto-program / random / sound / strobe ranges. No ranges → unsupported.
 *
 * Never: maintenance (reset, lamp, calibration), macro, laser, unknown channels, strobe/shutter.
 */
import type { ChannelCapability, ChannelType } from "../fixtures";

export type ParamId =
  | "dimmer"
  | "red"
  | "green"
  | "blue"
  | "white"
  | "amber"
  | "uv"
  | "colorTemp"
  | "pan"
  | "tilt"
  | "movementSpeed"
  | "zoom"
  | "focus"
  | "iris"
  | "frost"
  | "colorWheel"
  | "gobo"
  | "goboRotation"
  | "prism"
  | "prismRotation";

export type ParamClass = "dimmer" | "colour" | "position" | "beam" | "wheel";

export interface ParamMeta {
  id: ParamId;
  label: string;
  short: string;
  kind: "continuous" | "discrete";
  cls: ParamClass;
  /** Value used by "reset" when the fixture gives no better one (continuous 0..1). */
  reset: number;
}

export const PARAMS: readonly ParamMeta[] = [
  { id: "dimmer", label: "Brightness", short: "DIM", kind: "continuous", cls: "dimmer", reset: 1 },
  { id: "red", label: "Red", short: "RED", kind: "continuous", cls: "colour", reset: 0 },
  { id: "green", label: "Green", short: "GRN", kind: "continuous", cls: "colour", reset: 0 },
  { id: "blue", label: "Blue", short: "BLU", kind: "continuous", cls: "colour", reset: 0 },
  { id: "white", label: "White", short: "WHT", kind: "continuous", cls: "colour", reset: 0 },
  { id: "amber", label: "Amber", short: "AMB", kind: "continuous", cls: "colour", reset: 0 },
  { id: "uv", label: "UV", short: "UV", kind: "continuous", cls: "colour", reset: 0 },
  { id: "colorTemp", label: "Colour temperature (CTO/CTB amount)", short: "CT", kind: "continuous", cls: "colour", reset: 0 },
  { id: "pan", label: "Pan", short: "PAN", kind: "continuous", cls: "position", reset: 0.5 },
  { id: "tilt", label: "Tilt", short: "TILT", kind: "continuous", cls: "position", reset: 0.5 },
  { id: "movementSpeed", label: "Movement speed (fixture channel)", short: "MSPD", kind: "continuous", cls: "position", reset: 0 },
  { id: "zoom", label: "Zoom", short: "ZOOM", kind: "continuous", cls: "beam", reset: 0.5 },
  { id: "focus", label: "Focus", short: "FOC", kind: "continuous", cls: "beam", reset: 0.5 },
  { id: "iris", label: "Iris", short: "IRIS", kind: "continuous", cls: "beam", reset: 1 },
  { id: "frost", label: "Frost", short: "FRST", kind: "continuous", cls: "beam", reset: 0 },
  { id: "colorWheel", label: "Colour wheel", short: "CWHL", kind: "discrete", cls: "wheel", reset: 0 },
  { id: "gobo", label: "Gobo", short: "GOBO", kind: "discrete", cls: "wheel", reset: 0 },
  { id: "goboRotation", label: "Gobo rotation", short: "GROT", kind: "discrete", cls: "wheel", reset: 0 },
  { id: "prism", label: "Prism", short: "PRSM", kind: "discrete", cls: "wheel", reset: 0 },
  { id: "prismRotation", label: "Prism rotation", short: "PROT", kind: "discrete", cls: "wheel", reset: 0 },
];

export const paramMeta = (id: ParamId): ParamMeta => PARAMS.find((p) => p.id === id)!;
export const CONTINUOUS_PARAMS = PARAMS.filter((p) => p.kind === "continuous").map((p) => p.id);
export const DISCRETE_PARAMS = PARAMS.filter((p) => p.kind === "discrete").map((p) => p.id);

/** Channel type → parameter (continuous types and wheels). Speed only when documented as pan/tilt speed. */
const TYPE_PARAM: Partial<Record<ChannelType, ParamId>> = {
  intensity: "dimmer",
  generic: "dimmer",
  red: "red",
  green: "green",
  blue: "blue",
  white: "white",
  amber: "amber",
  uv: "uv",
  colorTemp: "colorTemp",
  pan: "pan",
  tilt: "tilt",
  zoom: "zoom",
  focus: "focus",
  iris: "iris",
  frost: "frost",
  colorWheel: "colorWheel",
  gobo: "gobo",
  goboRotation: "goboRotation",
  prism: "prism",
  prismRotation: "prismRotation",
};

/** Ranges never offered as options or used as a continuous span. */
export const EXCLUDED_RANGE = /reset|lamp|calibrat|service|maintenance|test|auto|program|sound|random|strobe|shake|saltus|jump|dimming|macro|music|demo|pulse|flash/i;
/** Ranges that are open / no effect (a safe default for discrete parameters). */
const NEUTRAL_RANGE = /^(open|no function|nothing|no effect|off|none|no gobo|no prism|white)$/i;

export interface ParamOption {
  name: string;
  min: number;
  max: number;
  /** DMX value sent for this option (middle of its range). */
  value: number;
  /** Slot colour (colour wheels): from the definition, else from a plain colour name; undefined = unknown. */
  colour?: string;
  /** The colour came from the name, not the definition. */
  colourFromName?: boolean;
}

export interface FixtureParam {
  id: ParamId;
  kind: "continuous" | "discrete";
  /** DMX address of the (coarse) channel. */
  coarse: number;
  /** DMX address of the fine channel (pan/tilt only). */
  fine?: number;
  /** Usable DMX span of the coarse channel (continuous). */
  min: number;
  max: number;
  reversed: boolean;
  /** Discrete: documented options (service / auto / random ranges removed). */
  options: ParamOption[];
  /** Default / safe value: continuous 0..1, discrete option index. */
  safe: number;
  interpolation: "linear" | "step";
  /** Physical units are not documented in fixture definitions here: always null (normalised 0..1). */
  units: null;
  /** The continuous span was narrowed to one documented range (others are effects / service). */
  narrowed?: string;
}

interface ChannelLike {
  address: number;
  type: ChannelType;
  label: string;
  capabilities?: ChannelCapability[];
  reversed?: boolean;
  panTiltSpeed?: boolean;
}

/** A few plain colour names (only used when a colour-wheel range has no colour in its definition). */
const NAMED: Record<string, string> = {
  white: "#ffffff", red: "#ff0000", green: "#00ff00", blue: "#0000ff", yellow: "#ffff00", cyan: "#00ffff", magenta: "#ff00ff", orange: "#ff8000",
  amber: "#ffb000", pink: "#ff60a0", purple: "#8000ff", violet: "#8000ff", indigo: "#4000a0", lime: "#a0ff00", uv: "#5000ff", "light blue": "#a0d0ff",
  "dark blue": "#000080", "light green": "#80ff80", "dark green": "#008000", lavender: "#c0a0ff", turquoise: "#00e0c0",
};

export function colourFromName(name: string): string | undefined {
  const n = name.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (NAMED[n]) return NAMED[n];
  return undefined;
}

function usableRanges(caps: readonly ChannelCapability[]): ChannelCapability[] {
  return caps.filter((c) => !EXCLUDED_RANGE.test(c.name));
}

/** Build the parameters a fixture really supports from its channels (in order). */
export function buildParams(channels: readonly ChannelLike[]): FixtureParam[] {
  const out: FixtureParam[] = [];
  const seen = new Set<ParamId>();
  channels.forEach((c, i) => {
    let id: ParamId | undefined = TYPE_PARAM[c.type];
    if (c.type === "speed" && (c.panTiltSpeed || /pan|tilt|p\/t|movement/i.test(c.label))) id = "movementSpeed";
    if (!id || seen.has(id)) return; // first channel of a kind (e.g. LED bar segments: the first red)
    const meta = paramMeta(id);
    if (meta.kind === "discrete") {
      const caps = c.capabilities ?? [];
      const options = usableRanges(caps).map((r) => {
        const colour = id === "colorWheel" ? r.colour ?? colourFromName(r.name) : undefined;
        return { name: r.name, min: r.min, max: r.max, value: Math.round((r.min + r.max) / 2), ...(colour ? { colour } : {}), ...(id === "colorWheel" && !r.colour && colour ? { colourFromName: true } : {}) };
      });
      if (!options.length) return; // undocumented: unsupported
      const neutral = options.findIndex((o) => NEUTRAL_RANGE.test(o.name.trim()));
      seen.add(id);
      out.push({ id, kind: "discrete", coarse: c.address, min: 0, max: 255, reversed: false, options, safe: Math.max(0, neutral), interpolation: "step", units: null });
      return;
    }
    let min = 0;
    let max = 255;
    let narrowed: string | undefined;
    const caps = c.capabilities ?? [];
    if (caps.length > 1 && id !== "pan" && id !== "tilt") {
      const usable = usableRanges(caps);
      if (!usable.length) return; // every documented range is an effect / service function
      const best = usable.reduce((a, b) => (b.max - b.min > a.max - a.min ? b : a));
      min = best.min;
      max = best.max;
      if (usable.length < caps.length || min > 0 || max < 255) narrowed = best.name;
    }
    const next = channels[i + 1];
    const fine = (id === "pan" && next?.type === "panFine") || (id === "tilt" && next?.type === "tiltFine") ? next.address : undefined;
    seen.add(id);
    out.push({ id, kind: "continuous", coarse: c.address, ...(fine ? { fine } : {}), min, max, reversed: !!c.reversed, options: [], safe: meta.reset, interpolation: "linear", units: null, ...(narrowed ? { narrowed } : {}) });
  });
  return out;
}

/** Continuous value 0..1 → DMX writes [address, value][] (16-bit when there is a fine channel). */
export function continuousToDmx(p: FixtureParam, v: number): [number, number][] {
  const x = Math.max(0, Math.min(1, v));
  const y = p.reversed ? 1 - x : x;
  if (p.fine !== undefined) {
    const v16 = Math.round(y * 65535);
    return [[p.coarse, v16 >> 8], [p.fine, v16 & 255]];
  }
  return [[p.coarse, Math.round(p.min + y * (p.max - p.min))]];
}

/** DMX (current frame, 0-based array) → continuous value 0..1. */
export function dmxToContinuous(p: FixtureParam, frame: ArrayLike<number>): number {
  const coarse = frame[p.coarse - 1] ?? 0;
  let y: number;
  if (p.fine !== undefined) y = ((coarse << 8) | (frame[p.fine - 1] ?? 0)) / 65535;
  else y = p.max > p.min ? (Math.max(p.min, Math.min(p.max, coarse)) - p.min) / (p.max - p.min) : 0;
  return p.reversed ? 1 - y : y;
}

/** The option (index) whose range holds the current DMX value, or -1. */
export function dmxToOption(p: FixtureParam, frame: ArrayLike<number>): number {
  const v = frame[p.coarse - 1] ?? 0;
  return p.options.findIndex((o) => v >= o.min && v <= o.max);
}

const hexRgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * Nearest colour-wheel slot to an RGB colour (#rrggbb). Returns the option index and whether it is an
 * approximation (distance above a small threshold), or null when no slot has a known colour.
 */
export function nearestWheelSlot(p: FixtureParam, hex: string): { index: number; approximate: boolean } | null {
  const [r, g, b] = hexRgb(hex);
  let best = -1;
  let dist = Infinity;
  p.options.forEach((o, i) => {
    if (!o.colour) return;
    const [r2, g2, b2] = hexRgb(o.colour);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  if (best < 0) return null;
  return { index: best, approximate: Math.sqrt(dist) > 40 };
}
