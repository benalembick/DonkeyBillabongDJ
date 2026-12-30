/**
 * Music signals for mapping (pure). Audio features come from the app's shared analysis through a VisualAudioAdapter; beat,
 * bar and phrase come from the master deck's beat grid. "Phrase" is COUNTED (16 beats from the deck's phrase anchor or grid
 * start), not detected musical structure.
 */
import type { React, Surface } from "./model";

export interface MusicInput {
  /** 0..1 processed levels; zero when nothing is heard. */
  bass: number; mid: number; treble: number; level: number;
  onsetPulse: number; spectrum: number[]; energy: number | null; silent: boolean;
  /** Beats since the grid start, or null when there is no reliable playing grid. */
  beat: number | null; bpm: number | null;
}
export const SILENT: MusicInput = { bass: 0, mid: 0, treble: 0, level: 0, onsetPulse: 0, spectrum: [], energy: null, silent: true, beat: null, bpm: null };

export const BEATS_PER_BAR = 4, BARS_PER_PHRASE = 4;
export interface Clock { beat: number; bpm: number; synced: boolean; beatIndex: number; bar: number; beatInBar: number; phrase: number; barInPhrase: number }
/** The working clock: the grid when there is one, otherwise a free 120 BPM so effects keep moving (marked unsynced). */
export function clockAt(m: Pick<MusicInput, "beat" | "bpm">, previousBeat: number, dt: number, phraseAnchorBeat = 0): Clock {
  const synced = m.beat !== null && m.bpm !== null;
  const bpm = synced ? m.bpm! : 120;
  const beat = synced ? m.beat! : previousBeat + (dt * bpm) / 60;
  const beatIndex = Math.floor(beat), rel = beatIndex - phraseAnchorBeat;
  const bar = Math.floor(beatIndex / BEATS_PER_BAR);
  const len = BEATS_PER_BAR * BARS_PER_PHRASE;
  return { beat, bpm, synced, beatIndex, bar, beatInBar: ((beatIndex % 4) + 4) % 4, phrase: Math.floor(rel / len), barInPhrase: Math.floor((((rel % len) + len) % len) / 4) };
}

export interface Signals { bass: number; mid: number; treble: number; level: number; beat: number; bar: number; phrase: number }
export const ZERO_SIGNALS: Signals = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0, bar: 0, phrase: 0 };

const clamp01 = (v: number) => (v > 0 ? Math.min(1, v) : 0);
/**
 * One smoothing step. Attack is quick, release follows the smoothing setting (80–600 ms), so nothing snaps off between beats
 * and brightness changes are never instantaneous.
 */
export function followSignals(prev: Signals, m: MusicInput, clock: Clock, dt: number, sensitivity: number, smoothing: number): Signals {
  const beatPos = clock.beat - Math.floor(clock.beat);
  const pulse = m.silent ? 0 : clock.synced ? Math.pow(1 - beatPos, 2) : m.onsetPulse;
  const target: Signals = {
    bass: m.bass, mid: m.mid, treble: m.treble, level: m.level, beat: pulse,
    bar: clock.synced && clock.beatInBar === 0 ? pulse : 0,
    phrase: clock.synced && clock.beatInBar === 0 && clock.barInPhrase === 0 ? pulse : 0,
  };
  const up = 1 - Math.exp(-dt / (0.02 + smoothing * 0.06)), down = 1 - Math.exp(-dt / (0.08 + smoothing * 0.52));
  const out = {} as Signals;
  for (const k of Object.keys(target) as (keyof Signals)[]) {
    const t = clamp01(target[k] * sensitivity);
    out[k] = prev[k] + (t - prev[k]) * (t > prev[k] ? up : down);
  }
  return out;
}

export interface Modulation { bright: number; alpha: number; zoom: number; hue: number }
export const NEUTRAL: Modulation = { bright: 1, alpha: 1, zoom: 1, hue: 0 };
/** Brightness and visibility never dip below half, so a reacting surface cannot strobe to black. */
export function modulate(react: React, sig: Signals, intensity: number): Modulation {
  if (react.band === "off") return NEUTRAL;
  const amount = clamp01(react.amount) * clamp01(intensity);
  const v = clamp01(sig[react.band]);
  if (react.target === "brightness") return { ...NEUTRAL, bright: 1 + amount * 0.5 * (v * 2 - 1) };
  if (react.target === "visibility") return { ...NEUTRAL, alpha: 1 - amount * 0.5 * (1 - v) };
  if (react.target === "zoom") return { ...NEUTRAL, zoom: 1 + amount * 0.25 * v };
  return { ...NEUTRAL, hue: amount * 0.25 * v };
}
export const modulationFor = (s: Surface, sig: Signals, intensity: number): Modulation => modulate(s.react, sig, intensity);
