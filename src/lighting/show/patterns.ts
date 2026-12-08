/**
 * Step-pattern evaluation (Phase L4A). Everything is a pure function of the pattern-local beat, so a pattern looks
 * the same whether it is played from the start, seeked into, or launched mid-bar: there is no hidden step counter.
 * Probability is seeded per (pattern seed, lane, absolute step), so a "random" step is the same on every pass of
 * the same position and identical after a seek. Rapid on/off steps are not limited here — the final-output flash
 * guard (src/lighting/flashGuard.ts) limits them like every other source.
 */
import { hash01, type EffectType } from "../performance/effects";
import type { ParamId } from "../performance/parameters";
import { newLane, newPattern, newStep, target } from "./model";
import { STEP_BEATS, TRACK_COLOURS, type ChainEntry, type LightingPattern, type LightingStep, type PatternChain, type PatternLane } from "./types";

/** Length of one pass of the pattern in beats. */
export const patternBeats = (p: LightingPattern): number => p.length * STEP_BEATS[p.resolution];

export interface StepPosition {
  /** Absolute step count since the pattern started (monotonic; seeds probability). */
  k: number;
  /** Step index played at that count (after direction). */
  index: number;
  /** 0..1 position inside the step. */
  frac: number;
  /** Completed passes of the pattern. */
  pass: number;
}

/** Which step plays at pattern-local beat `beat` (`speed` multiplies the step rate). Negative beats → null. */
export function stepPosition(p: LightingPattern, beat: number, speed = 1): StepPosition | null {
  if (!(beat >= 0) || p.length < 1) return null;
  const sb = STEP_BEATS[p.resolution] / Math.max(0.05, speed);
  const raw = beat / sb;
  const k = Math.floor(raw + 1e-9);
  const frac = Math.max(0, raw - k);
  const n = p.length;
  const pass = Math.floor(k / n);
  const m = k % n;
  let index: number;
  switch (p.direction) {
    case "reverse":
      index = n - 1 - m;
      break;
    case "pingpong": {
      const period = Math.max(1, 2 * n - 2);
      const q = k % period;
      index = n === 1 ? 0 : q < n ? q : period - q;
      break;
    }
    case "random":
      index = Math.min(n - 1, Math.floor(hash01(p.seed, pass + 7919, m) * n));
      break;
    default:
      index = m;
  }
  return { k, index, frac, pass };
}

export interface LaneOutput {
  /** Light on for this lane at this instant. */
  on: boolean;
  /** 0..1 brightness while on (step intensity × fade-in). */
  level: number;
  colour: string | null;
  effect: EffectType | null;
  scene: string | null;
  param: { id: ParamId; value: number | string } | null;
  /** Lane rest behaviour when off. */
  rest: PatternLane["rest"];
  step: number;
}

/** Whether the step fires on this pass (seeded, reproducible). */
export const stepFires = (p: LightingPattern, laneIndex: number, step: LightingStep, k: number): boolean => step.on && (step.probability >= 1 || (step.probability > 0 && hash01(p.seed, 104729 + laneIndex, k) < step.probability));

/**
 * Evaluate every lane at pattern-local `beat`. `bpm` converts the step fade-in from ms to beats. Muted lanes are
 * returned as off with their rest behaviour so the caller can keep a consistent lane count.
 */
export function evaluatePattern(p: LightingPattern, beat: number, bpm: number, speed = 1, out: LaneOutput[] = []): LaneOutput[] {
  out.length = 0;
  const pos = stepPosition(p, beat, speed);
  const sb = STEP_BEATS[p.resolution] / Math.max(0.05, speed);
  for (let li = 0; li < p.lanes.length; li++) {
    const lane = p.lanes[li];
    const step = pos ? lane.steps[pos.index] : undefined;
    const live = !!pos && !!step && !lane.mute && pos.frac < step.duration && stepFires(p, li, step, pos.k);
    let level = 0;
    if (live) {
      level = step.intensity;
      if (step.fadeMs > 0 && bpm > 0) {
        const msIn = pos.frac * sb * (60000 / bpm);
        level *= Math.min(1, msIn / step.fadeMs);
      }
    }
    out.push({
      on: live,
      level,
      colour: live ? (step.colour ?? lane.lightColour) : null,
      effect: live ? step.effect : null,
      scene: live ? step.scene : null,
      param: live ? step.param : null,
      rest: lane.rest,
      step: pos?.index ?? -1,
    });
  }
  return out;
}

// ───────────── chains ─────────────
export interface ChainPosition {
  /** Entry index playing, -1 when the chain has finished (stop) or is empty. */
  entry: number;
  /** Beat inside that entry's pattern. */
  local: number;
  /** Repeat of the entry (0-based). */
  repeat: number;
  done: boolean;
}

const entryBeats = (e: ChainEntry, byId: ReadonlyMap<string, LightingPattern>): number => {
  const p = byId.get(e.patternId);
  return p ? patternBeats(p) * e.repeats : 0;
};

/**
 * Where a chain is at chain-local `beat`. Entries play in order for `repeats` passes; an entry with next="stop"
 * ends the chain after it, next="manual" holds (loops) that entry until the performer advances, and a looping
 * chain wraps. Missing patterns are skipped.
 */
export function chainPosition(c: PatternChain, byId: ReadonlyMap<string, LightingPattern>, beat: number): ChainPosition {
  const durs = c.entries.map((e) => entryBeats(e, byId));
  const total = durs.reduce((a, b) => a + b, 0);
  const none: ChainPosition = { entry: -1, local: 0, repeat: 0, done: true };
  if (!(beat >= 0) || total <= 0) return none;
  // Holds and stops cut the chain short: only entries up to the first of them can be reached.
  let reach = c.entries.length;
  for (let i = 0; i < c.entries.length; i++) {
    if (durs[i] > 0 && c.entries[i].next !== "continue") {
      reach = i + 1;
      break;
    }
  }
  const span = durs.slice(0, reach).reduce((a, b) => a + b, 0);
  const last = reach - 1;
  const hold = c.entries[last]?.next === "manual";
  const loops = c.loop && reach === c.entries.length && c.entries[last]?.next === "continue";
  let t = beat;
  if (t >= span) {
    if (loops) t %= span;
    else if (hold) {
      const pb = durs[last] / c.entries[last].repeats;
      const into = (t - (span - durs[last])) % durs[last];
      return { entry: last, local: into % pb, repeat: Math.floor(into / pb), done: false };
    } else return none;
  }
  for (let i = 0; i < reach; i++) {
    if (durs[i] <= 0) continue;
    if (t < durs[i]) {
      const pb = durs[i] / c.entries[i].repeats;
      return { entry: i, local: t % pb, repeat: Math.floor(t / pb), done: false };
    }
    t -= durs[i];
  }
  return none;
}

// ───────────── templates ─────────────
/**
 * Pattern templates. They hold rhythm only: every lane's target is empty until the performer assigns groups or
 * fixtures, so no template assumes a fixture model, a channel layout or a capability.
 */
export interface PatternTemplate {
  id: string;
  name: string;
  description: string;
  build: () => LightingPattern;
}

const grid = (name: string, rows: string[], over: Partial<LightingPattern> = {}): LightingPattern => {
  const length = rows[0]?.length ?? 16;
  const p = newPattern({ name, length, ...over }, 0);
  p.lanes = rows.map((row, i) => newLane(i, { name: `Lane ${i + 1}`, target: target(), steps: [...row].map((ch) => newStep({ on: ch !== ".", intensity: ch === "x" ? 1 : ch === "o" ? 0.6 : 0.35, duration: ch === "-" ? 1 : 0.5 })) }, length));
  return p;
};

export const PATTERN_TEMPLATES: readonly PatternTemplate[] = [
  { id: "four-floor", name: "Four on the floor", description: "Every beat on lane 1, off-beats on lane 2.", build: () => grid("Four on the floor", ["x...x...x...x...", "..o...o...o...o."], { resolution: "1/16" }) },
  { id: "chase-4", name: "Four-lane chase", description: "One lane per beat, left to right.", build: () => grid("Four-lane chase", ["x...", ".x..", "..x.", "...x"]) },
  { id: "alternate", name: "Alternate", description: "Two lanes swap every beat.", build: () => grid("Alternate", ["x.x.x.x.", ".x.x.x.x"]) },
  { id: "backbeat", name: "Backbeat", description: "Beats 2 and 4, long gate.", build: () => grid("Backbeat", [".-.-"]) },
  { id: "build", name: "Build-up", description: "Density rises over two bars.", build: () => grid("Build-up", ["x...x...x.x.xxxx", "....o...o.o.oooo"], { resolution: "1/8" }) },
  { id: "sparkle", name: "Sparkle", description: "Random half-probability steps across four lanes.", build: () => {
    const p = grid("Sparkle", ["xxxxxxxx", "xxxxxxxx", "xxxxxxxx", "xxxxxxxx"], { resolution: "1/8" });
    for (const l of p.lanes) for (const s of l.steps) s.probability = 0.5;
    return p;
  } },
  { id: "pingpong", name: "Ping-pong sweep", description: "Eight lanes, sweeping out and back.", build: () => grid("Ping-pong sweep", Array.from({ length: 8 }, (_, i) => "........".slice(0, i) + "x" + "........".slice(i + 1)), { resolution: "1/8", direction: "pingpong" }) },
  { id: "blank", name: "Blank (8 lanes)", description: "Empty 16-step pattern.", build: () => newPattern({ name: "Pattern" }) },
];

export const patternTemplate = (id: string): PatternTemplate | undefined => PATTERN_TEMPLATES.find((t) => t.id === id);

/** Lane colours for a pattern built from scratch. */
export const laneColour = (i: number): string => TRACK_COLOURS[i % TRACK_COLOURS.length];
