/**
 * Built-in EDITABLE effect presets (LS2A). Illustrative creative starting points: virtual patterns and semantic animation only.
 * They are never described as verified fixture effects — compatibility is computed per fixture profile (compat.ts).
 */
import { EFFECT_SCHEMA, type Combine, type EffectDoc, type Generator, type Key, type Layer, type LoopMode, type ParamId, type TimingMode } from "./model";

const P = { red: "#ff3050", green: "#40ff70", blue: "#4070ff", yellow: "#ffd23f", magenta: "#ff40d0", cyan: "#30e0ff", white: "#f4f4ff", dim: "#2a6a40" };
let seq = 0;
const lay = (param: ParamId, generator: Generator, o: Partial<Layer> = {}): Layer => ({ id: `l${++seq}`, name: o.name ?? "", param, enabled: true, order: seq, generator, startOffset: 0, duration: null, loop: "loop", loopCount: 0, combine: "replace" as Combine, ...o });
const sine = (min: number, max: number, cycles = 1, phase = 0): Generator => ({ kind: "sine", min, max, cycles, phase });
const tri = (min: number, max: number, cycles = 1, phase = 0): Generator => ({ kind: "triangle", min, max, cycles, phase });
const ramp = (from: number, to: number, cycles = 1): Generator => ({ kind: "ramp", from, to, cycles, easing: "linear" });
const lin = (from: number, to: number, easing: Key["interp"] = "linear"): Generator => ({ kind: "linear", from, to, easing });
const steps = (...values: (number | string | boolean)[]): Generator => ({ kind: "steps", values });
const keys = (...k: [number, number, Key["interp"]?][]): Generator => ({ kind: "keyframes", keys: k.map(([t, v, i], n) => ({ id: `k${n}`, t, v, interp: i ?? "easeInOut" })) });

interface Def { id: string; name: string; category: string; description: string; tags: string[]; pattern: string | null; mode: TimingMode; dur: number; loop?: LoopMode; base?: EffectDoc["base"]; layers: Layer[] }
const defs = (): Def[] => [
  { id: "rotating-star", name: "Rotating Star", category: "Geometric", description: "A star turning once every two bars.", tags: ["rotation"], pattern: "virtual/star", mode: "bars", dur: 2, layers: [lay("rotation", ramp(0, 360), { name: "Spin" })] },
  { id: "spinning-diamond", name: "Spinning Diamond", category: "Geometric", description: "A diamond that spins twice while breathing.", tags: ["rotation", "size"], pattern: "virtual/diamond", mode: "bars", dur: 2, layers: [lay("rotation", ramp(0, 360, 2), { name: "Spin" }), lay("size", sine(0.5, 0.9, 2), { name: "Breathe" })] },
  { id: "geometric-vortex", name: "Geometric Vortex", category: "Geometric", description: "A spiral winding up while it swells.", tags: ["spiral"], pattern: "virtual/spiral", mode: "bars", dur: 4, layers: [lay("rotation", ramp(0, 720), { name: "Wind" }), lay("size", sine(0.5, 1, 2), { name: "Swell" })] },
  { id: "kaleidoscope", name: "Kaleidoscope", category: "Geometric", description: "A flower rotating through four colours.", tags: ["colour", "rotation"], pattern: "virtual/flower", mode: "bars", dur: 4, layers: [lay("rotation", ramp(0, 360), { name: "Turn" }), lay("colour", steps(P.magenta, P.cyan, P.yellow, P.green), { name: "Colours" }), lay("size", tri(0.5, 1, 4), { name: "Pulse" })] },
  { id: "expanding-rings", name: "Expanding Rings", category: "Geometric", description: "A ring that grows each two beats.", tags: ["size"], pattern: "virtual/circle", mode: "beats", dur: 2, layers: [lay("size", ramp(0.15, 1.2), { name: "Grow" })] },
  { id: "contracting-tunnel", name: "Contracting Tunnel", category: "Geometric", description: "A tunnel rushing toward the viewer.", tags: ["size"], pattern: "virtual/tunnel", mode: "beats", dur: 4, layers: [lay("size", lin(1.2, 0.2, "easeIn"), { name: "Contract" })] },
  { id: "beat-pulse", name: "Beat Pulse", category: "Rhythmic", description: "A ring that kicks on every beat.", tags: ["beat"], pattern: "virtual/circle", mode: "beats", dur: 1, layers: [lay("size", keys([0, 1, "easeOut"], [1, 0.6]), { name: "Kick" })] },
  { id: "double-pulse", name: "Double Pulse", category: "Rhythmic", description: "Two pulses per beat.", tags: ["beat"], pattern: "virtual/square", mode: "beats", dur: 1, layers: [lay("size", sine(0.5, 1, 2), { name: "Double" })] },
  { id: "heartbeat", name: "Heartbeat", category: "Rhythmic", description: "A lub-dub over two beats.", tags: ["beat"], pattern: "virtual/circle", mode: "beats", dur: 2, base: { colour: P.red }, layers: [lay("size", keys([0, 0.6], [0.1, 1], [0.2, 0.65], [0.3, 0.9], [0.5, 0.6]), { name: "Lub-dub" })] },
  { id: "bar-pulse", name: "Bar Pulse", category: "Rhythmic", description: "One slow swell per bar, snapping back on the downbeat.", tags: ["bar"], pattern: "virtual/triangle", mode: "bars", dur: 1, layers: [lay("size", ramp(0.4, 1.1), { name: "Swell" })] },
  { id: "alternating-patterns", name: "Alternating Patterns", category: "Rhythmic", description: "Four shapes, one per half bar.", tags: ["pattern"], pattern: "virtual/square", mode: "bars", dur: 2, layers: [lay("pattern", steps("virtual/square", "virtual/circle", "virtual/triangle", "virtual/diamond"), { name: "Shapes" })] },
  { id: "rhythmic-zoom", name: "Rhythmic Zoom", category: "Rhythmic", description: "Zoom breathing twice every two beats.", tags: ["zoom"], pattern: "virtual/star", mode: "beats", dur: 2, layers: [lay("zoom", sine(0.2, 0.9, 2), { name: "Zoom" })] },
  { id: "slow-drift", name: "Slow Drift", category: "Movement", description: "A gentle wander across eight bars.", tags: ["position"], pattern: "virtual/wave", mode: "bars", dur: 8, layers: [lay("posH", sine(-0.3, 0.3, 1), { name: "Drift H" }), lay("posV", sine(-0.15, 0.15, 2), { name: "Drift V" })] },
  { id: "oscillation", name: "Oscillation", category: "Movement", description: "Side to side twice every four beats.", tags: ["position"], pattern: "virtual/circle", mode: "beats", dur: 4, layers: [lay("posH", tri(-0.5, 0.5, 2), { name: "Sweep" })] },
  { id: "figure-eight", name: "Figure Eight", category: "Movement", description: "A pattern tracing an eight.", tags: ["position"], pattern: "virtual/star", mode: "bars", dur: 4, base: { size: 0.5 }, layers: [lay("posH", sine(-0.5, 0.5, 1), { name: "H" }), lay("posV", sine(-0.3, 0.3, 2), { name: "V" })] },
  { id: "orbit", name: "Orbit", category: "Movement", description: "A pattern circling the centre.", tags: ["position"], pattern: "virtual/diamond", mode: "bars", dur: 4, base: { size: 0.4 }, layers: [lay("posH", sine(-0.5, 0.5, 1, 0), { name: "H" }), lay("posV", sine(-0.5, 0.5, 1, 0.25), { name: "V" })] },
  { id: "wave-motion", name: "Wave Motion", category: "Movement", description: "A wave rolling up and down while it tilts.", tags: ["position", "rotation"], pattern: "virtual/wave", mode: "bars", dur: 2, layers: [lay("posV", sine(-0.3, 0.3, 2), { name: "Roll" }), lay("rotation", sine(-20, 20, 1), { name: "Tilt" })] },
  { id: "direction-change", name: "Direction Change", category: "Movement", description: "Turns one way, then flips and turns back.", tags: ["flip", "rotation"], pattern: "virtual/fan", mode: "beats", dur: 8, layers: [lay("rotation", ramp(0, 360), { name: "Turn" }), lay("flipH", steps(false, true), { name: "Direction" })] },
  { id: "colour-journey", name: "Colour Journey", category: "Colour", description: "Six colours across eight bars.", tags: ["colour"], pattern: "virtual/circle", mode: "bars", dur: 8, layers: [lay("colour", steps(P.red, P.yellow, P.green, P.cyan, P.blue, P.magenta), { name: "Journey" })] },
  { id: "alternating-colours", name: "Alternating Colours", category: "Colour", description: "Two colours, swapping every beat.", tags: ["colour"], pattern: "virtual/triangle", mode: "beats", dur: 2, layers: [lay("colour", steps(P.cyan, P.magenta), { name: "Swap" })] },
  { id: "colour-pulse", name: "Colour Pulse", category: "Colour", description: "A bright green kick on every beat.", tags: ["colour", "beat"], pattern: "virtual/star", mode: "beats", dur: 1, layers: [lay("size", keys([0, 1, "easeOut"], [1, 0.7]), { name: "Kick" })], base: { colour: P.green } },
  { id: "colour-cycle", name: "Colour Cycle", category: "Colour", description: "Eight hues over sixteen beats.", tags: ["colour"], pattern: "virtual/flower", mode: "beats", dur: 16, layers: [lay("colour", steps(P.red, "#ff9030", P.yellow, P.green, P.cyan, P.blue, "#9040ff", P.magenta), { name: "Hues" })] },
  { id: "gentle-introduction", name: "Gentle Introduction", category: "Performance", description: "A small pattern slowly drawing on and growing.", tags: ["intro"], pattern: "virtual/circle", mode: "bars", dur: 8, loop: "once", base: { colour: P.dim }, layers: [lay("size", lin(0.2, 0.7, "easeInOut"), { name: "Grow", loop: "once" }), lay("patternAnim", lin(0, 1, "easeOut"), { name: "Draw on", loop: "once" })] },
  { id: "musical-build", name: "Musical Build", category: "Performance", description: "Rotation and size accelerate through the build.", tags: ["build"], pattern: "virtual/star", mode: "bars", dur: 8, loop: "once", layers: [lay("rotation", lin(0, 1080, "easeIn"), { name: "Accelerate", loop: "once" }), lay("size", lin(0.3, 1.2, "easeIn"), { name: "Swell", loop: "once" }), lay("colour", steps(P.cyan, P.green, P.yellow, P.red), { name: "Heat", loop: "once" })] },
  { id: "chorus-accent", name: "Chorus Accent", category: "Performance", description: "A bold, colourful accent for a chorus.", tags: ["chorus"], pattern: "virtual/flower", mode: "bars", dur: 4, layers: [lay("rotation", ramp(0, 360, 2), { name: "Spin" }), lay("size", keys([0, 1, "easeOut"], [0.25, 0.6], [0.5, 1, "easeOut"], [0.75, 0.6]), { name: "Accent" }), lay("colour", steps(P.magenta, P.cyan, P.yellow, P.green), { name: "Colours" })] },
  { id: "breakdown", name: "Breakdown", category: "Performance", description: "A dim, slowly breathing ring.", tags: ["breakdown"], pattern: "virtual/circle", mode: "bars", dur: 8, base: { colour: P.dim }, layers: [lay("size", sine(0.3, 0.5, 1), { name: "Breathe" })] },
  { id: "finale", name: "Finale", category: "Performance", description: "Fast spin, hard pulses and shifting colour.", tags: ["finale"], pattern: "virtual/star", mode: "bars", dur: 8, loop: "once", layers: [lay("rotation", lin(0, 2160, "easeIn"), { name: "Spin up", loop: "once" }), lay("size", sine(0.6, 1.3, 16), { name: "Pulses" }), lay("colour", steps(P.red, P.yellow, P.white, P.magenta, P.cyan), { name: "Colours" })] },
  { id: "darkness", name: "Darkness", category: "Performance", description: "Everything off for four beats.", tags: ["blackout"], pattern: null, mode: "beats", dur: 4, base: { blackout: true }, layers: [] },
];

export interface EffectPreset { id: string; doc: EffectDoc }
export function effectPresets(now = 0): EffectPreset[] {
  seq = 0;
  return defs().map((d) => ({
    id: d.id,
    doc: { id: `preset-${d.id}`, schema: EFFECT_SCHEMA, revision: 1, name: d.name, description: d.description, category: d.category, tags: d.tags, favourite: false, basePattern: d.pattern, base: d.base ?? {}, layers: d.layers.map((l, i) => ({ ...l, name: l.name || `Layer ${i + 1}`, order: i })), timing: { mode: d.mode, duration: d.dur, loop: d.loop ?? "loop" }, previewBpm: 120, source: { kind: "preset", presetId: d.id }, profileRef: null, createdAt: now, updatedAt: now, lastUsedAt: 0 },
  }));
}
export const PRESET_COUNT = 28;
