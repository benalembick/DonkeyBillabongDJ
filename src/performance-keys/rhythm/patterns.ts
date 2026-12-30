/**
 * Rhythm patterns for Performance Keys: step data, subdivisions, the arpeggiator's note ordering, and the original
 * (procedural, unlicensed-content-free) accompaniment styles. Pure — no clocks, no audio.
 */
import { pc } from "../music/theory";

// ───────────────────────────── subdivisions ─────────────────────────────

export type Division = "1/1" | "1/2" | "1/4" | "1/8" | "1/16" | "1/32" | "1/4T" | "1/8T" | "1/16T";
/** Length of one step in beats (a beat is a quarter note). */
export const DIVISION_BEATS: Record<Division, number> = { "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/4T": 2 / 3, "1/8T": 1 / 3, "1/16T": 1 / 6 };
export const DIVISIONS = Object.keys(DIVISION_BEATS) as Division[];
export const DIVISION_LABEL: Record<Division, string> = { "1/1": "whole", "1/2": "half", "1/4": "quarter", "1/8": "eighth", "1/16": "sixteenth", "1/32": "thirty-second", "1/4T": "quarter triplet", "1/8T": "eighth triplet", "1/16T": "sixteenth triplet" };

// ───────────────────────────── patterns ─────────────────────────────

export interface PatternStep {
  rest?: boolean;
  /** Indices into the chord-tone list: 0 = lowest held note, 1 = next… (wraps upward by octaves; negative goes down). Several = a chord. */
  tones: number[];
  /** Octave offset applied to this step. */
  oct: number;
  /** 0..1 relative velocity. */
  vel: number;
  /** Fraction of the step the note is held (0.05..4). */
  gate: number;
  accent?: boolean;
  /** 0..1 chance the step plays. */
  prob: number;
  /** Pick a random tone each time instead of `tones`. */
  random?: boolean;
  /** Absolute MIDI note (drum patterns): plays this note whatever is held. */
  pitch?: number;
}
export interface Pattern {
  id: string;
  name: string;
  role: "arp" | "bass" | "chord" | "pulse" | "pad" | "custom" | "drum";
  division: Division;
  /** 0..1: delays every second step toward a triplet feel. */
  swing: number;
  steps: PatternStep[];
  factory?: boolean;
}

export const PATTERN_FORMAT = "dbdj.pk-pattern";
export const MAX_STEPS = 64;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : d);

export const defaultStep = (): PatternStep => ({ tones: [0], oct: 0, vel: 0.8, gate: 0.6, prob: 1 });

export function sanitiseStep(s: unknown): PatternStep {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  const tones = Array.isArray(o.tones) ? o.tones.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).map((x) => clamp(Math.round(x), -12, 24)).slice(0, 8) : [0];
  return { rest: o.rest === true, tones: tones.length ? tones : [0], oct: Math.round(num(o.oct, -3, 3, 0)), vel: num(o.vel, 0, 1, 0.8), gate: num(o.gate, 0.05, 4, 0.6), accent: o.accent === true, prob: num(o.prob, 0, 1, 1), random: o.random === true, ...(typeof o.pitch === "number" && Number.isFinite(o.pitch) ? { pitch: Math.max(0, Math.min(127, Math.round(o.pitch))) } : {}) };
}
export function sanitisePattern(p: unknown): Pattern | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string" || !Array.isArray(o.steps) || !o.steps.length) return null;
  const division = (DIVISIONS as string[]).includes(o.division as string) ? (o.division as Division) : "1/8";
  const role = (["arp", "bass", "chord", "pulse", "pad", "custom", "drum"] as const).find((r) => r === o.role) ?? "custom";
  return { id: o.id.slice(0, 60), name: o.name.slice(0, 60), role, division, swing: num(o.swing, 0, 1, 0), steps: o.steps.slice(0, MAX_STEPS).map(sanitiseStep) };
}

/** "x.X." → steps. x = hit, X = accent, . = rest. `tones` may differ per hit through a function of the hit index. */
function grid(str: string, tones: number[] | ((hit: number) => number[]), o: Partial<PatternStep> = {}): PatternStep[] {
  let hit = 0;
  return [...str.replace(/\s/g, "")].map((c) => c === "." || c === "-"
    ? { rest: true, tones: [0], oct: 0, vel: 0.7, gate: 0.5, prob: 1 }
    : { tones: typeof tones === "function" ? tones(hit++) : tones, oct: 0, vel: c === "X" ? 1 : 0.75, gate: 0.6, accent: c === "X", prob: 1, ...o });
}
const ALL = [0, 1, 2];            // chord tones (bass note excluded by index 0 handling below)
const mk = (id: string, name: string, role: Pattern["role"], division: Division, steps: PatternStep[], swing = 0): Pattern => ({ id, name, role, division, steps, swing, factory: true });

/** Factory single-voice patterns for the pattern player. Roles: bass, chord stabs, pulses and pads. */
export const FACTORY_PATTERNS: Pattern[] = [
  mk("bass-offbeat", "Bass: off-beat 8ths", "bass", "1/8", grid(".x.x.x.x", [0], { oct: -2, gate: 0.7 })),
  mk("bass-quarters", "Bass: four on the floor", "bass", "1/4", grid("XxXx", [0], { oct: -2, gate: 0.8 })),
  mk("bass-octave", "Bass: octave bounce (disco)", "bass", "1/8", grid("xxxxxxxx", [0], { oct: -2, gate: 0.5 }).map((s, i) => ({ ...s, oct: i % 2 ? -1 : -2 }))),
  mk("bass-rolling", "Bass: rolling 16ths", "bass", "1/16", grid(".xxx.xxx.xxx.xxx", [0], { oct: -2, gate: 0.6 })),
  mk("bass-funk", "Bass: funk syncopation", "bass", "1/16", grid("X..x..x.x.x..x..", [0], { oct: -2, gate: 0.45 })),
  mk("bass-whole", "Bass: held root", "bass", "1/1", grid("X", [0], { oct: -2, gate: 0.95 })),
  mk("bass-rock", "Bass: rock eighths", "bass", "1/8", grid("XxxxXxxx", [0], { oct: -2, gate: 0.5 })),
  mk("stab-offbeat", "Chord stab: off-beat", "chord", "1/8", grid(".x.x.x.x", ALL, { gate: 0.35 })),
  mk("stab-house", "Chord stab: house syncopation", "chord", "1/16", grid("X..x..x...x..x..", ALL, { gate: 0.3 })),
  mk("stab-quarters", "Chord: quarters", "chord", "1/4", grid("xxxx", ALL, { gate: 0.7 })),
  mk("chord-whole", "Chord: held bar", "chord", "1/1", grid("X", ALL, { gate: 0.98 })),
  mk("chord-half", "Chord: halves", "chord", "1/2", grid("Xx", ALL, { gate: 0.9 })),
  mk("pulse-pad", "Pulsing pad", "pulse", "1/8", grid("xxxxxxxx", ALL, { gate: 0.9, vel: 0.5 })),
  mk("pulse-gate", "Rhythmic gate", "pulse", "1/16", grid("x.xxx.xxx.xxx.x.", ALL, { gate: 0.5 })),
  mk("pad-slow", "Slow pad swell", "pad", "1/1", grid("X", ALL, { gate: 1.0, vel: 0.55 })),
  mk("arp-up-8", "Arp feel: rising 8ths", "arp", "1/8", [0, 1, 2, 3, 2, 1, 0, 1].map((t, i) => ({ tones: [t], oct: 0, vel: i % 4 === 0 ? 0.95 : 0.7, gate: 0.6, prob: 1, accent: i % 4 === 0 }))),
];

export interface StyleDef { id: string; name: string; note: string; parts: { pattern: string; /** 0..1 level */ level: number }[]; /** Suggested tempo range, for the UI hint only. */ bpm: [number, number] }
/** Auto Accompaniment styles: each is a stack of the patterns above. Original, procedural; none is derived from any recording. */
export const STYLES: StyleDef[] = [
  { id: "house", name: "House", note: "Off-beat bass with syncopated stabs", parts: [{ pattern: "bass-offbeat", level: 0.9 }, { pattern: "stab-house", level: 0.7 }], bpm: [118, 130] },
  { id: "disco", name: "Disco", note: "Octave-bouncing bass and off-beat chords", parts: [{ pattern: "bass-octave", level: 0.85 }, { pattern: "stab-offbeat", level: 0.65 }], bpm: [110, 125] },
  { id: "trance", name: "Trance", note: "Rolling 16th bass with a rising arpeggio", parts: [{ pattern: "bass-rolling", level: 0.8 }, { pattern: "arp-up-8", level: 0.6 }], bpm: [128, 145] },
  { id: "dance", name: "Dance", note: "Four-on-the-floor bass and pulsing chords", parts: [{ pattern: "bass-quarters", level: 0.9 }, { pattern: "pulse-gate", level: 0.55 }], bpm: [120, 135] },
  { id: "pop", name: "Pop", note: "Simple root bass under held chords", parts: [{ pattern: "bass-quarters", level: 0.7 }, { pattern: "chord-half", level: 0.6 }], bpm: [90, 125] },
  { id: "funk", name: "Funk", note: "Syncopated bass with short stabs", parts: [{ pattern: "bass-funk", level: 0.85 }, { pattern: "stab-house", level: 0.6 }], bpm: [95, 115] },
  { id: "rock", name: "Rock", note: "Driving eighth-note root with quarter chords", parts: [{ pattern: "bass-rock", level: 0.85 }, { pattern: "stab-quarters", level: 0.6 }], bpm: [100, 150] },
  { id: "ambient", name: "Ambient", note: "Long held chords and a slow pad", parts: [{ pattern: "pad-slow", level: 0.7 }, { pattern: "bass-whole", level: 0.5 }], bpm: [60, 110] },
  { id: "cinematic", name: "Cinematic", note: "Deep held root with a pulsing pad", parts: [{ pattern: "bass-whole", level: 0.8 }, { pattern: "pulse-pad", level: 0.45 }], bpm: [70, 120] },
  { id: "buildup", name: "Build-up", note: "Repeating 16th chords that get louder", parts: [{ pattern: "build-16", level: 0.8 }, { pattern: "bass-rolling", level: 0.6 }], bpm: [120, 150] },
  { id: "breakdown", name: "Breakdown", note: "Space: a held chord and a light bass note", parts: [{ pattern: "chord-whole", level: 0.55 }, { pattern: "bass-whole", level: 0.55 }], bpm: [100, 140] },
];
// The build-up pattern rises across two bars of 16ths (32 steps) — velocity ramps 0.25 → 1.
FACTORY_PATTERNS.push(mk("build-16", "Build-up 16ths", "chord", "1/16", Array.from({ length: 32 }, (_, i) => ({ tones: ALL, oct: 0, vel: 0.25 + 0.75 * (i / 31), gate: 0.55, prob: 1, accent: i % 4 === 0 }))));

export const patternById = (id: string, custom: Pattern[] = []): Pattern | undefined => FACTORY_PATTERNS.find((p) => p.id === id) ?? custom.find((p) => p.id === id);

// ───────────────────────────── arpeggiator ─────────────────────────────

export type ArpMode = "up" | "down" | "updown" | "downup" | "random" | "played" | "chord" | "octaves";
export const ARP_MODES: { id: ArpMode; label: string }[] = [
  { id: "up", label: "Up" }, { id: "down", label: "Down" }, { id: "updown", label: "Up and down" }, { id: "downup", label: "Down and up" },
  { id: "random", label: "Random" }, { id: "played", label: "As played" }, { id: "chord", label: "Chord repeat" }, { id: "octaves", label: "Octave pattern" },
];

/**
 * Tone-index sequence an arpeggio steps through for `n` held notes over `octaves` octaves. The result indexes the chord-tone
 * list (index k = pool[k % n] + 12 * floor(k / n)), so 'played' and 'up' differ only in how the pool is ordered by the caller.
 */
export function arpSequence(mode: ArpMode, n: number, octaves: number): number[][] {
  const total = Math.max(1, n * Math.max(1, Math.min(4, octaves)));
  const up = Array.from({ length: total }, (_, i) => i);
  switch (mode) {
    case "up": case "played": return up.map((i) => [i]);
    case "down": return [...up].reverse().map((i) => [i]);
    case "updown": return (total <= 2 ? up : [...up, ...up.slice(1, -1).reverse()]).map((i) => [i]);
    case "downup": { const d = [...up].reverse(); return (total <= 2 ? d : [...d, ...d.slice(1, -1).reverse()]).map((i) => [i]); }
    case "random": return up.map((_, i) => [i]); // the engine picks randomly per step
    case "chord": return [Array.from({ length: n }, (_, i) => i)];
    case "octaves": { const k = Math.max(2, Math.min(4, octaves) + 1); const upo = Array.from({ length: k }, (_, i) => i * n); return [...upo, ...upo.slice(1, -1).reverse()].map((i) => [i]); }
  }
}

// ───────────────────────────── chord-tone resolution ─────────────────────────────

/** Turn a tone index into a MIDI pitch from the held notes (sorted or played order). */
export function toneToPitch(pool: number[], index: number, oct: number): number {
  const n = pool.length;
  if (!n) return 60;
  const k = Math.floor(index / n), r = ((index % n) + n) % n;
  return pool[r]! + 12 * k + 12 * oct;
}

/** Pitch classes present (for display only). */
export function poolNames(pool: number[]): string { return pool.map((n) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][pc(n)]).join(" "); }

// ───────────────────────────── deterministic random ─────────────────────────────

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
