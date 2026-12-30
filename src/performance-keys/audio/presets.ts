import { PRESET_FORMAT, PRESET_SCHEMA, type InstrumentCategory, type InstrumentPreset, type LayerDef } from "./types";

let uid = 0;
/** A layer with safe defaults; presets override what they need. */
export const layer = (p: Partial<LayerDef> & { name: string }): LayerDef => ({
  id: `l${++uid}`, enabled: true, wave: "sawtooth", wave2: "none", ratio2: 1, detune2: 0, mix2: 0, sub: 0, octave: 0, transpose: 0, gain: 0.7, pan: 0,
  velMin: 1, velMax: 127, keyLow: 0, keyHigh: 127, env: { a: 0.01, d: 0.2, s: 0.7, r: 0.3 },
  filter: { type: "lowpass", cutoff: 6000, q: 0.8, envOct: 0, keyTrack: 0.3, velToCutoff: 0.3 }, ...p,
});

const P = (id: string, name: string, category: InstrumentCategory, description: string, layers: LayerDef[], o: Partial<InstrumentPreset> = {}): InstrumentPreset => ({
  format: PRESET_FORMAT, schema: PRESET_SCHEMA, id: `factory.${id}`, name, category, description, factory: true, favourite: false, layers, maxVoices: 12, gain: 0.8,
  velocityCurve: "linear", mono: false, glide: 0, fx: { reverb: 0.15, delay: 0, chorus: 0 }, ...o,
});
const env = (a: number, d: number, s: number, r: number) => ({ a, d, s, r });
const flt = (cutoff: number, q = 0.8, envOct = 0, keyTrack = 0.3, velToCutoff = 0.3, type: BiquadFilterType = "lowpass") => ({ type, cutoff, q, envOct, keyTrack, velToCutoff });

const supersaw = (name: string, e = env(0.01, 0.3, 0.7, 0.35), cutoff = 7000) => layer({ name, wave: "sawtooth", wave2: "sawtooth", detune2: 14, mix2: 0.9, ratio2: 1, sub: 0.25, env: e, filter: flt(cutoff, 0.9, 0.5) });

/** Built fresh each call so edits never leak into the factory set. */
export function factoryPresets(): InstrumentPreset[] {
  uid = 0;
  return [
    P("festival-synth", "Festival Synth", "lead", "Wide detuned saws with a bright filter and a touch of echo.", [supersaw("Supersaw")], { fx: { reverb: 0.2, delay: 0.18, chorus: 0.15 } }),
    P("house-piano", "House Piano", "piano", "Punchy electric-style house piano.", [
      layer({ name: "Body", wave: "triangle", wave2: "sine", ratio2: 2, mix2: 0.35, env: env(0.002, 0.8, 0.12, 0.25), filter: flt(5200, 0.7, 0.6, 0.5, 0.5) }),
      layer({ name: "Click", wave: "square", gain: 0.12, env: env(0.001, 0.05, 0, 0.05), octave: 1, filter: flt(3500, 0.7, 0, 0.5, 0.2) }),
    ], { fx: { reverb: 0.15, delay: 0, chorus: 0 }, velocityCurve: "soft" }),
    P("disco-strings", "Disco Strings", "strings", "Lush detuned string ensemble.", [
      layer({ name: "Strings", wave: "sawtooth", wave2: "sawtooth", detune2: 9, mix2: 1, env: env(0.12, 0.3, 0.85, 0.5), filter: flt(3200, 0.5, 0.2, 0.5), gain: 0.6 }),
      layer({ name: "Section", wave: "sawtooth", wave2: "sawtooth", detune2: -11, mix2: 1, octave: 1, env: env(0.18, 0.3, 0.8, 0.55), filter: flt(4200, 0.5, 0.2, 0.5), gain: 0.35, pan: 0.3 }),
    ], { fx: { reverb: 0.3, delay: 0, chorus: 0.4 }, maxVoices: 14 }),
    P("warm-ambient-pad", "Warm Ambient Pad", "pad", "Slow, soft pad for breakdowns.", [
      layer({ name: "Pad", wave: "sawtooth", wave2: "triangle", detune2: 7, mix2: 0.8, sub: 0.2, env: env(1.1, 0.8, 0.9, 1.8), filter: flt(1800, 0.6, 0.4, 0.4, 0.1), gain: 0.6 }),
    ], { fx: { reverb: 0.6, delay: 0.2, chorus: 0.35 }, maxVoices: 10 }),
    P("dance-bass", "Dance Bass", "bass", "Tight synth bass with a filter pluck.", [
      layer({ name: "Bass", wave: "sawtooth", wave2: "square", mix2: 0.4, detune2: -5, sub: 0.6, octave: -1, env: env(0.003, 0.25, 0.5, 0.12), filter: flt(500, 2.5, 2.2, 0.2, 0.4), gain: 0.8 }),
    ], { mono: true, glide: 0.03, maxVoices: 4, fx: { reverb: 0, delay: 0, chorus: 0 } }),
    P("trance-arpeggio", "Trance Arpeggio", "pluck", "Bright pluck made for arpeggios (the arpeggiator arrives in a later work package).", [
      layer({ name: "Pluck", wave: "sawtooth", wave2: "square", mix2: 0.5, detune2: 8, env: env(0.001, 0.18, 0, 0.12), filter: flt(1500, 3, 3, 0.4, 0.4), gain: 0.65 }),
    ], { fx: { reverb: 0.2, delay: 0.4, chorus: 0.1 }, maxVoices: 16 }),
    P("funk-keys", "Funk Keys", "keys", "Clavinet-like funky keys.", [
      layer({ name: "Clav", wave: "square", wave2: "sawtooth", mix2: 0.3, env: env(0.001, 0.15, 0.25, 0.08), filter: flt(2600, 2, 2, 0.6, 0.7), gain: 0.6 }),
    ], { velocityCurve: "hard", fx: { reverb: 0.08, delay: 0, chorus: 0 } }),
    P("classic-organ", "Classic Organ", "organ", "Drawbar-style organ.", [
      layer({ name: "8'+4'", wave: "sine", wave2: "sine", ratio2: 2, mix2: 0.7, env: env(0.006, 0.05, 1, 0.08), filter: flt(9000, 0.5, 0, 0, 0), gain: 0.5 }),
      layer({ name: "2 2/3'+2'", wave: "sine", wave2: "sine", ratio2: 1.5, mix2: 0.6, octave: 1, env: env(0.006, 0.05, 1, 0.08), filter: flt(9000, 0.5, 0, 0, 0), gain: 0.3 }),
    ], { fx: { reverb: 0.2, delay: 0, chorus: 0.3 }, velocityCurve: "hard" }),
    P("cinematic-build", "Cinematic Build", "pad", "Swelling brass-and-strings pad for building tension.", [
      layer({ name: "Swell", wave: "sawtooth", wave2: "sawtooth", detune2: 10, mix2: 1, sub: 0.3, env: env(2.2, 0.5, 0.9, 1.5), filter: flt(500, 1.2, 3, 0.3, 0.1), gain: 0.6 }),
    ], { fx: { reverb: 0.5, delay: 0.1, chorus: 0.2 }, maxVoices: 8 }),
    P("synth-stabs", "Synth Stabs", "keys", "Short, hard rave stabs.", [
      supersaw("Stab", env(0.002, 0.2, 0, 0.1), 3800),
    ], { fx: { reverb: 0.15, delay: 0.15, chorus: 0 }, velocityCurve: "hard" }),
    P("deep-house-chords", "Deep House Chords", "keys", "Warm, soft chord sound.", [
      layer({ name: "Chord", wave: "triangle", wave2: "sawtooth", mix2: 0.4, detune2: 6, env: env(0.015, 0.6, 0.35, 0.5), filter: flt(1900, 1.1, 1.2, 0.4, 0.3), gain: 0.65 }),
    ], { fx: { reverb: 0.3, delay: 0.22, chorus: 0.2 }, maxVoices: 14 }),
    P("euphoric-lead", "Euphoric Lead", "lead", "Big, bright trance lead with glide.", [
      layer({ name: "Lead", wave: "sawtooth", wave2: "sawtooth", detune2: 12, mix2: 0.9, sub: 0.15, env: env(0.01, 0.25, 0.8, 0.4), filter: flt(6500, 1.2, 0.8, 0.5, 0.3), gain: 0.65 }),
    ], { mono: true, glide: 0.06, maxVoices: 3, fx: { reverb: 0.3, delay: 0.3, chorus: 0.2 } }),
    P("drum-performance", "Drum Performance", "percussion", "Kick, snare, clap, hats and toms across the keys (the full drum machine comes in a later work package).", [
      layer({ name: "Kick", wave: "sine", keyHigh: 52, fixedHz: 52, drop: { semitones: 30, time: 0.07 }, env: env(0.001, 0.22, 0, 0.1), filter: flt(9000, 0.5, 0, 0, 0), gain: 1 }),
      layer({ name: "Snare tone", wave: "triangle", keyLow: 53, keyHigh: 58, fixedHz: 190, drop: { semitones: 7, time: 0.04 }, env: env(0.001, 0.1, 0, 0.08), filter: flt(6000, 0.5, 0, 0, 0), gain: 0.5 }),
      layer({ name: "Snare noise", wave: "noise", keyLow: 53, keyHigh: 58, env: env(0.001, 0.16, 0, 0.1), filter: flt(2500, 0.9, 0, 0, 0, "highpass"), gain: 0.6 }),
      layer({ name: "Tom", wave: "sine", keyLow: 59, keyHigh: 64, env: env(0.001, 0.3, 0, 0.12), drop: { semitones: 10, time: 0.1 }, filter: flt(9000, 0.5, 0, 0, 0), gain: 0.8 }),
      layer({ name: "Hat", wave: "noise", keyLow: 65, keyHigh: 127, env: env(0.001, 0.05, 0, 0.04), filter: flt(8000, 0.9, 0, 0, 0, "highpass"), gain: 0.4 }),
    ], { maxVoices: 16, fx: { reverb: 0.1, delay: 0, chorus: 0 } }),
    P("transition-toolkit", "Transition Toolkit", "toolkit", "Rising noise sweep on every key: hold for a riser.", [
      layer({ name: "Riser", wave: "noise", env: env(3.5, 0.5, 1, 0.6), filter: flt(300, 3, 4.5, 0, 0, "bandpass"), gain: 0.7 }),
    ], { fx: { reverb: 0.35, delay: 0.15, chorus: 0 }, maxVoices: 6 }),
    P("festival-impact", "Festival Impact", "fx", "Sub boom and noise burst for drops.", [
      layer({ name: "Boom", wave: "sine", fixedHz: 45, drop: { semitones: 24, time: 0.25 }, env: env(0.002, 1.1, 0, 0.5), filter: flt(9000, 0.5, 0, 0, 0), gain: 1 }),
      layer({ name: "Burst", wave: "noise", env: env(0.002, 0.9, 0, 0.5), filter: flt(5000, 0.7, -2, 0, 0), gain: 0.55 }),
    ], { fx: { reverb: 0.5, delay: 0, chorus: 0 }, maxVoices: 4 }),
    P("atmospheric-breakdown", "Atmospheric Breakdown", "pad", "Airy, evolving pad with echo.", [
      layer({ name: "Air", wave: "triangle", wave2: "sine", ratio2: 2, mix2: 0.6, detune2: 5, env: env(0.9, 0.7, 0.85, 2.2), filter: flt(2600, 0.7, 0.5, 0.5, 0.1), gain: 0.6 }),
      layer({ name: "Shimmer", wave: "sine", octave: 2, env: env(1.4, 0.7, 0.8, 2.5), gain: 0.2, pan: -0.4, filter: flt(9000, 0.5, 0, 0, 0) }),
    ], { fx: { reverb: 0.7, delay: 0.35, chorus: 0.4 }, maxVoices: 10 }),
    P("rock-organ", "Rock Organ", "organ", "Overdriven-feel organ with a key click.", [
      layer({ name: "Drawbars", wave: "square", wave2: "sine", ratio2: 3, mix2: 0.5, env: env(0.004, 0.05, 1, 0.07), filter: flt(4200, 1.5, 0.3, 0.3, 0), gain: 0.45 }),
      layer({ name: "Perc", wave: "sine", octave: 1, env: env(0.001, 0.12, 0, 0.05), gain: 0.25, filter: flt(9000, 0.5, 0, 0, 0) }),
    ], { fx: { reverb: 0.12, delay: 0, chorus: 0.25 } }),
    P("retro-synthwave", "Retro Synthwave", "lead", "Warm 80s saw-and-pulse synth.", [
      layer({ name: "Poly", wave: "sawtooth", wave2: "square", detune2: 7, mix2: 0.6, sub: 0.2, env: env(0.02, 0.4, 0.65, 0.45), filter: flt(3200, 1.3, 1, 0.4, 0.3), gain: 0.65 }),
    ], { fx: { reverb: 0.3, delay: 0.25, chorus: 0.45 }, maxVoices: 12 }),
    P("synth-lead-80s", "1980s Synth Lead", "lead", "Bright, brassy monophonic lead.", [
      layer({ name: "Lead", wave: "sawtooth", wave2: "square", detune2: 6, mix2: 0.5, env: env(0.015, 0.3, 0.75, 0.25), filter: flt(4200, 2, 1.5, 0.5, 0.4), gain: 0.65 }),
    ], { mono: true, glide: 0.04, maxVoices: 3, fx: { reverb: 0.25, delay: 0.25, chorus: 0.3 } }),
    P("electronic-percussion", "Electronic Percussion", "percussion", "Pitched electronic blips and zaps across the keyboard.", [
      layer({ name: "Zap", wave: "square", drop: { semitones: 18, time: 0.05 }, env: env(0.001, 0.12, 0, 0.06), filter: flt(5000, 3, 0, 0.6, 0.2), gain: 0.55 }),
      layer({ name: "Tick", wave: "noise", env: env(0.001, 0.03, 0, 0.03), filter: flt(6000, 4, 0, 0, 0, "bandpass"), gain: 0.35 }),
    ], { maxVoices: 16, fx: { reverb: 0.15, delay: 0.2, chorus: 0 } }),
    P("one-finger-festival", "One-Finger Festival", "lead", "Huge supersaw with sub: made for one-finger chords (chord assist arrives in a later work package).", [
      supersaw("Supersaw", env(0.01, 0.35, 0.75, 0.45), 6500),
      layer({ name: "Octave", wave: "sawtooth", octave: 1, detune2: 0, env: env(0.01, 0.3, 0.6, 0.35), filter: flt(5000, 0.8, 0.5, 0.4, 0.3), gain: 0.3, pan: 0.25 }),
    ], { fx: { reverb: 0.3, delay: 0.2, chorus: 0.25 }, maxVoices: 12 }),
    P("beginner-melody", "Beginner Melody", "lead", "Friendly, forgiving lead for first melodies.", [
      layer({ name: "Lead", wave: "triangle", wave2: "sawtooth", mix2: 0.25, detune2: 5, env: env(0.012, 0.3, 0.7, 0.3), filter: flt(3800, 0.7, 0.5, 0.4, 0.2), gain: 0.65 }),
    ], { fx: { reverb: 0.25, delay: 0.12, chorus: 0.1 }, maxVoices: 8 }),
    P("beginner-chords", "Beginner Chords", "keys", "Soft, round chord sound that is hard to make clash.", [
      layer({ name: "Chord", wave: "triangle", wave2: "sine", ratio2: 2, mix2: 0.4, env: env(0.03, 0.5, 0.6, 0.55), filter: flt(2400, 0.6, 0.3, 0.4, 0.2), gain: 0.6 }),
    ], { fx: { reverb: 0.3, delay: 0.05, chorus: 0.2 }, maxVoices: 14 }),
    P("automatic-bassline", "Automatic Bassline", "bass", "Round sub bass (automatic patterns arrive in a later work package).", [
      layer({ name: "Sub", wave: "sine", wave2: "triangle", mix2: 0.3, sub: 0.4, octave: -1, env: env(0.005, 0.3, 0.7, 0.18), filter: flt(700, 1, 0.5, 0.2, 0.2), gain: 0.85 }),
    ], { mono: true, glide: 0.02, maxVoices: 4, fx: { reverb: 0, delay: 0, chorus: 0 } }),
  ];
}

export const DEFAULT_PRESET_ID = "factory.house-piano";
