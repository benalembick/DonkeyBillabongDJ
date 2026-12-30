/** Factory samples, drum kits and transition banks (all procedural and original). */
import * as dsp from "./dsp";
import { DEFAULT_PAD, emptySetup, type PadDef, type SampleData, type SamplerSetup } from "./types";

export interface FactorySample { id: string; name: string; group: "drum" | "transition"; gen: dsp.Gen; choke?: number; hold?: boolean }
export const FACTORY_SAMPLES: FactorySample[] = [
  { id: "f.kick", name: "Kick", group: "drum", gen: dsp.kick },
  { id: "f.snare", name: "Snare", group: "drum", gen: dsp.snare },
  { id: "f.clap", name: "Clap", group: "drum", gen: dsp.clap },
  { id: "f.hat-closed", name: "Closed hi-hat", group: "drum", gen: dsp.hatClosed, choke: 1 },
  { id: "f.hat-open", name: "Open hi-hat", group: "drum", gen: dsp.hatOpen, choke: 1 },
  { id: "f.tom-low", name: "Low tom", group: "drum", gen: dsp.tomLow },
  { id: "f.tom-mid", name: "Mid tom", group: "drum", gen: dsp.tomMid },
  { id: "f.tom-high", name: "High tom", group: "drum", gen: dsp.tomHigh },
  { id: "f.crash", name: "Crash cymbal", group: "drum", gen: dsp.crash },
  { id: "f.ride", name: "Ride cymbal", group: "drum", gen: dsp.ride },
  { id: "f.shaker", name: "Shaker", group: "drum", gen: dsp.shaker },
  { id: "f.rim", name: "Rim shot", group: "drum", gen: dsp.rim },
  { id: "f.cowbell", name: "Cowbell", group: "drum", gen: dsp.cowbell },
  { id: "f.conga", name: "Conga", group: "drum", gen: dsp.conga },
  { id: "f.impact", name: "Impact", group: "transition", gen: dsp.impact },
  { id: "f.riser", name: "Riser", group: "transition", gen: dsp.riser },
  { id: "f.downlifter", name: "Downlifter", group: "transition", gen: dsp.downlifter },
  { id: "f.sweep", name: "Sweep", group: "transition", gen: dsp.sweep },
  { id: "f.noise", name: "Noise burst", group: "transition", gen: dsp.noiseBurst },
  { id: "f.roll", name: "Drum roll", group: "transition", gen: dsp.drumRoll },
  { id: "f.crowd", name: "Crowd swell", group: "transition", gen: dsp.crowd },
  { id: "f.airhorn", name: "Air horn", group: "transition", gen: dsp.airHorn },
  { id: "f.stinger", name: "Stinger", group: "transition", gen: dsp.stinger },
];
const cache = new Map<string, Float32Array>();
/** Render a factory sample (cached per sample rate). */
export function factorySample(id: string, rate: number): SampleData | null {
  const f = FACTORY_SAMPLES.find((x) => x.id === id);
  if (!f) return null;
  const k = `${id}@${rate}`;
  let pcm = cache.get(k);
  if (!pcm) { pcm = f.gen(rate); cache.set(k, pcm); }
  return { id, name: f.name, rate, channels: [pcm], source: "factory", origin: "Built-in (synthesised)" };
}

/** General-MIDI style drum notes: what the drum machine's patterns address. */
export const GM = { kick: 36, rim: 37, snare: 38, clap: 39, hatClosed: 42, tomLow: 41, hatOpen: 46, tomMid: 45, crash: 49, tomHigh: 48, ride: 51, cowbell: 56, shaker: 70, conga: 63 } as const;
const GM_PIECES: [number, string, Partial<PadDef>][] = [
  [GM.kick, "f.kick", { gain: 1.1 }], [GM.rim, "f.rim", {}], [GM.snare, "f.snare", {}], [GM.clap, "f.clap", {}], [GM.hatClosed, "f.hat-closed", { choke: 1, gain: 0.8 }],
  [GM.tomLow, "f.tom-low", {}], [GM.hatOpen, "f.hat-open", { choke: 1, gain: 0.8 }], [GM.tomMid, "f.tom-mid", {}], [GM.tomHigh, "f.tom-high", {}], [GM.crash, "f.crash", { gain: 0.85 }],
  [GM.ride, "f.ride", { gain: 0.8 }], [GM.cowbell, "f.cowbell", {}], [GM.conga, "f.conga", {}], [GM.shaker, "f.shaker", {}],
];
const pad = (note: number, sampleId: string, o: Partial<PadDef> = {}): PadDef => ({ ...DEFAULT_PAD, note, sampleId, ...o });

/** The drum machine's own kit: pads at the GM notes the patterns use. Not shown as a playable source. */
export function drumMachineKit(): SamplerSetup {
  const s = emptySetup("kit.drum-machine", "Drum machine kit", "kit"); s.factory = true; s.fold = false;
  s.pads = GM_PIECES.map(([n, id, o]) => pad(n, id, o)); return s;
}

const KEY_LAYOUT: [string, Partial<PadDef>][] = [
  ["f.kick", { gain: 1.1 }], ["f.snare", {}], ["f.clap", {}], ["f.hat-closed", { choke: 1, gain: 0.8 }], ["f.hat-open", { choke: 1, gain: 0.8 }], ["f.tom-low", {}], ["f.tom-mid", {}], ["f.tom-high", {}],
  ["f.crash", { gain: 0.85 }], ["f.ride", { gain: 0.8 }], ["f.shaker", {}], ["f.rim", {}], ["f.cowbell", {}], ["f.conga", {}],
  ["f.impact", { gain: 0.9 }], ["f.riser", {}], ["f.downlifter", {}], ["f.sweep", {}], ["f.noise", {}], ["f.roll", {}], ["f.crowd", {}], ["f.airhorn", {}], ["f.stinger", {}], ["f.snare", { semis: -5, label: "Low snare" }], ["f.kick", { semis: 5, label: "High kick" }],
];
export function performanceKit(): SamplerSetup {
  const s = emptySetup("kit.performance", "Drum Performance Kit", "kit"); s.factory = true; s.fold = true;
  s.description = "Drums on the lower keys, transition sounds on the upper keys. Octave buttons move you around the kit; every key always plays something.";
  s.pads = KEY_LAYOUT.map(([id, o], i) => pad(48 + i, id, { ...o, hold: false }));
  return s;
}
export function transitionKit(): SamplerSetup {
  const ids = ["f.riser", "f.downlifter", "f.impact", "f.sweep", "f.noise", "f.roll", "f.crowd", "f.airhorn", "f.stinger", "f.crash"];
  const s = emptySetup("kit.transitions", "Transition Toolkit", "kit"); s.factory = true; s.fold = true;
  s.description = "Risers, downlifters, impacts, sweeps, noise, drum roll, crowd, air horn, stinger and a crash across the keys. Hold a riser or crowd key to hear all of it; release to fade it out.";
  s.pads = ids.map((id, i) => pad(48 + i, id, { hold: id === "f.riser" || id === "f.crowd" || id === "f.sweep" || id === "f.noise", release: 0.25, poly: 2 }));
  return s;
}
export function pitchSnareDemo(): SamplerSetup {
  const s = emptySetup("pitch.kick-bass", "Pitch Play: kick bass", "pitch"); s.factory = true; s.sampleId = "f.kick"; s.rootNote = 48; s.mono = true; s.hold = false; s.release = 0.12;
  s.description = "The synthesised kick as a playable bass instrument: every key is the same kick at a different pitch. Use Scale Lock in Smart Play to stay in key."; return s;
}
export function factorySetups(): SamplerSetup[] { return [performanceKit(), transitionKit(), pitchSnareDemo()]; }
