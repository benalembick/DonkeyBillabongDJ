/**
 * Drum pattern assistance: original beat grids that follow the current tempo. A pattern is a set of lanes written as text
 * ("x" hit, "X" accent, "." rest) on a 16th-note grid; the drum machine plays each lane as its own part, so a key can add
 * or remove a whole layer without restarting the groove.
 */
import { GM } from "./kits";
import type { Pattern, PatternStep } from "../rhythm/patterns";

export type Lane = "kick" | "snare" | "clap" | "hatC" | "hatO" | "tomL" | "tomM" | "tomH" | "crash" | "ride" | "shaker" | "cowbell" | "rim";
export type Layer = "kick" | "backbeat" | "hats" | "percussion";
export const LAYERS: { id: Layer; label: string }[] = [{ id: "kick", label: "Kick" }, { id: "backbeat", label: "Snare / clap" }, { id: "hats", label: "Hi-hats" }, { id: "percussion", label: "Percussion" }];
export const LANE_NOTE: Record<Lane, number> = { kick: GM.kick, snare: GM.snare, clap: GM.clap, hatC: GM.hatClosed, hatO: GM.hatOpen, tomL: GM.tomLow, tomM: GM.tomMid, tomH: GM.tomHigh, crash: GM.crash, ride: GM.ride, shaker: GM.shaker, cowbell: GM.cowbell, rim: GM.rim };
export const LANE_LAYER: Record<Lane, Layer> = { kick: "kick", snare: "backbeat", clap: "backbeat", hatC: "hats", hatO: "hats", tomL: "percussion", tomM: "percussion", tomH: "percussion", crash: "percussion", ride: "percussion", shaker: "percussion", cowbell: "percussion", rim: "percussion" };
const LANE_LEVEL: Record<Lane, number> = { kick: 1, snare: 0.9, clap: 0.85, hatC: 0.55, hatO: 0.65, tomL: 0.85, tomM: 0.85, tomH: 0.85, crash: 0.8, ride: 0.6, shaker: 0.45, cowbell: 0.6, rim: 0.7 };

export interface DrumPattern { id: string; name: string; fill: boolean; /** Suggested tempo range (display only). */ bpm: [number, number]; swing: number; lanes: Partial<Record<Lane, string>> }
export const DRUM_PATTERNS: DrumPattern[] = [
  { id: "four", name: "Four on the floor", fill: false, bpm: [118, 135], swing: 0, lanes: { kick: "X...x...x...x...", hatO: "..x...x...x...x." } },
  { id: "house", name: "House", fill: false, bpm: [118, 130], swing: 0, lanes: { kick: "X...x...x...x...", clap: "....x.......x...", hatC: "x.x.x.x.x.x.x.x.", hatO: "..x...x...x...x." } },
  { id: "disco", name: "Disco", fill: false, bpm: [110, 125], swing: 0, lanes: { kick: "X...x...x...x...", snare: "....x.......x...", hatC: "x.x.x.x.x.x.x.x.", hatO: "..x...x...x...x." } },
  { id: "rock", name: "Rock", fill: false, bpm: [100, 150], swing: 0, lanes: { kick: "X.......x.x.....", snare: "....X.......X...", hatC: "x.x.x.x.x.x.x.x." } },
  { id: "funk", name: "Funk", fill: false, bpm: [95, 115], swing: 0.15, lanes: { kick: "X..x..x...x..x..", snare: "....X..x.x..X..x", hatC: "xxxxxxxxxxxxxxxx" } },
  { id: "breakbeat", name: "Breakbeat", fill: false, bpm: [125, 150], swing: 0, lanes: { kick: "X.x.......xx....", snare: "....X..x.x..X...", hatC: "x.x.x.x.x.x.x.xx", ride: "..............x." } },
  { id: "hiphop", name: "Hip-hop", fill: false, bpm: [80, 100], swing: 0.35, lanes: { kick: "X..x......x.....", snare: "....X.......X...", hatC: "x.x.x.x.x.x.x.x." } },
  { id: "trance", name: "Trance", fill: false, bpm: [128, 145], swing: 0, lanes: { kick: "X...x...x...x...", clap: "....x.......x...", hatO: "..x...x...x...x.", shaker: "xxxxxxxxxxxxxxxx" } },
  { id: "buildup", name: "Build-up (2 bars)", fill: false, bpm: [118, 150], swing: 0, lanes: { kick: "X...x...x...x...X...x...x...x...", snare: "........x.......x...x...x.x.x.xx", hatC: "x.x.x.x.x.x.x.x.xxxxxxxxxxxxxxxx" } },
  { id: "fill-snare", name: "Fill: snare run", fill: true, bpm: [100, 150], swing: 0, lanes: { snare: "........xxxxXXXX", kick: "x...............", crash: "x......." } },
  { id: "fill-toms", name: "Fill: toms down", fill: true, bpm: [100, 150], swing: 0, lanes: { tomH: "........xx......", tomM: "..........xx....", tomL: "............XXXx", snare: "x.......", crash: "x......." } },
  { id: "fill-sync", name: "Fill: syncopated", fill: true, bpm: [100, 150], swing: 0, lanes: { snare: "..x..x..x.x.XXX.", kick: "x...x...", crash: "x......." } },
];
export const drumPatternById = (id: string): DrumPattern | undefined => DRUM_PATTERNS.find((p) => p.id === id);

/** One looping part per lane, so layers can be added and removed independently. */
export function drumParts(p: DrumPattern, layers: ReadonlySet<string>): { lane: Lane; key: string; pattern: Pattern }[] {
  const out: { lane: Lane; key: string; pattern: Pattern }[] = [];
  for (const [lane, str] of Object.entries(p.lanes) as [Lane, string][]) {
    if (!layers.has(LANE_LAYER[lane])) continue;
    const padded = str.padEnd(Math.ceil(str.length / 16) * 16, ".");
    const steps: PatternStep[] = [...padded].map((c) => c === "." ? { rest: true, tones: [0], oct: 0, vel: 0.5, gate: 0.5, prob: 1 } : { tones: [0], pitch: LANE_NOTE[lane], oct: 0, vel: (c === "X" ? 1 : 0.78) * LANE_LEVEL[lane], gate: 0.9, prob: 1, accent: c === "X" });
    // Lanes are padded with rests to whole bars, so a short lane (a fill) plays at the start and leaves the rest of the bar silent.
    out.push({ lane, key: `drum:${p.id}:${lane}`, pattern: { id: `${p.id}:${lane}`, name: p.name, role: "drum", division: "1/16", swing: p.swing, steps } });
  }
  return out;
}
