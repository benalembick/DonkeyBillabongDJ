/**
 * Synthetic VisualAudioFrame builder for tests, the Chromium harness and offline safety assessment. Every frame is marked
 * source "demo" / live false / quality "simulated": it can never be mistaken for live music, and it never touches audio.
 */
import { SPECTRUM_BINS, VISUAL_AUDIO_VERSION, type PlaybackKind, type Quantity, type VisualAudioFrame } from "../contracts/audioFrame";

export interface SynthInput {
  t: number;
  seq?: number;
  bass?: number;
  mid?: number;
  treble?: number;
  level?: number;
  onset?: boolean;
  transient?: number;
  beatPulse?: number | null;
  bpm?: number | null;
  /** 0..1 within the beat / bar; null = no grid. */
  beatPhase?: number | null;
  barPhase?: number | null;
  beatConfidence?: number;
  silent?: boolean;
  playback?: PlaybackKind;
}
const c01 = (v: number) => Math.max(0, Math.min(1, v));
const sim = (v: number | null | undefined): Quantity => (v === null || v === undefined || !Number.isFinite(v) ? { v: null, q: "unavailable" } : { v, q: "simulated" });

/** Spectrum with three broad bands (bins ≈ 0-21 bass, 22-49 mid, 50-63 treble) and a deterministic ripple. */
export function synthSpectrum(bass: number, mid: number, treble: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < SPECTRUM_BINS; i++) {
    const band = i < 22 ? bass : i < 50 ? mid : treble;
    const edge = i < 22 ? 1 - Math.abs(i - 10) / 14 : i < 50 ? 1 - Math.abs(i - 36) / 20 : 1 - Math.abs(i - 57) / 10;
    const ripple = 0.85 + 0.15 * Math.sin(i * 1.7);
    out.push(Math.round(255 * c01(band * c01(0.45 + 0.55 * edge) * ripple)));
  }
  return out;
}

export function synthFrame(i: SynthInput): VisualAudioFrame {
  const bass = c01(i.bass ?? 0), mid = c01(i.mid ?? 0), treble = c01(i.treble ?? 0);
  const silent = i.silent ?? false;
  const level = c01(i.level ?? Math.max(bass, mid * 0.8, treble * 0.6));
  return {
    version: VISUAL_AUDIO_VERSION, seq: i.seq ?? 0, t: Math.max(0, i.t), source: "demo", live: false,
    playback: i.playback ?? (silent ? "paused" : "playing"), issue: null, silent, epoch: 0,
    level: sim(level), peak: sim(c01(level * 1.1)), bass: sim(bass), mid: sim(mid), treble: sim(treble),
    bassPeak: bass, midPeak: mid, treblePeak: treble, onset: i.onset ?? false, transient: c01(i.transient ?? 0),
    beatPulse: sim(i.beatPulse === undefined ? 0 : i.beatPulse), bpm: sim(i.bpm === undefined ? null : i.bpm),
    beatPhase: sim(i.beatPhase === undefined ? null : i.beatPhase), beatInBar: sim(null), barPhase: sim(i.barPhase === undefined ? null : i.barPhase),
    beatConfidence: c01(i.beatConfidence ?? 0), trackEnergy: sim(null),
    spectrum: synthSpectrum(bass, mid, treble),
  };
}

export type ScenarioId = "silence" | "low-energy" | "high-energy" | "bass-dominant" | "treble-dominant" | "beat-events" | "tempo-change" | "hostile-onsets" | "representative";
export const SCENARIOS: readonly ScenarioId[] = ["silence", "low-energy", "high-energy", "bass-dominant", "treble-dominant", "beat-events", "tempo-change", "hostile-onsets", "representative"];

/** Deterministic audio for a scenario at time t seconds. `hostile-onsets` is the worst case: full-scale onsets every 120 ms alternating bass/treble (offline/synthetic only). */
export function scenarioFrame(id: ScenarioId, tS: number, seq = 0): VisualAudioFrame {
  const tm = tS * 1000;
  const beatAt = (bpm: number) => { const b = (tS * bpm) / 60; return { phase: b - Math.floor(b), pulse: Math.pow(Math.max(0, 1 - (b - Math.floor(b)) * 3), 2) }; };
  switch (id) {
    case "silence": return synthFrame({ t: tm, seq, silent: true });
    case "low-energy": return synthFrame({ t: tm, seq, bass: 0.15 + 0.03 * Math.sin(tS), mid: 0.12, treble: 0.08, beatPulse: 0.05 });
    case "high-energy": return synthFrame({ t: tm, seq, bass: 0.9, mid: 0.85, treble: 0.8, beatPulse: 0.8, bpm: 140, beatPhase: beatAt(140).phase, barPhase: (tS * 140 / 240) % 1, beatConfidence: 0.9 });
    case "bass-dominant": { const b = beatAt(128); return synthFrame({ t: tm, seq, bass: 0.35 + 0.6 * b.pulse, mid: 0.2, treble: 0.1, beatPulse: b.pulse, bpm: 128, beatPhase: b.phase, barPhase: (tS * 128 / 240) % 1, beatConfidence: 0.9, onset: b.phase < 0.04 }); }
    case "treble-dominant": return synthFrame({ t: tm, seq, bass: 0.1, mid: 0.25, treble: 0.5 + 0.4 * Math.abs(Math.sin(tS * 9)), beatPulse: 0.2, transient: 0.3 });
    case "beat-events": { const b = beatAt(128); return synthFrame({ t: tm, seq, bass: 0.3 + 0.5 * b.pulse, mid: 0.3 + 0.3 * b.pulse, treble: 0.25, beatPulse: b.pulse, bpm: 128, beatPhase: b.phase, barPhase: (tS * 128 / 240) % 1, beatConfidence: 0.95, onset: b.phase < 0.04, transient: b.pulse }); }
    case "tempo-change": { const bpm = tS < 1.5 ? 100 : 160; const b = beatAt(bpm); return synthFrame({ t: tm, seq, bass: 0.3 + 0.5 * b.pulse, mid: 0.3, treble: 0.25, beatPulse: b.pulse, bpm, beatPhase: b.phase, barPhase: (tS * bpm / 240) % 1, beatConfidence: 0.8, onset: b.phase < 0.04 }); }
    case "hostile-onsets": { const k = Math.floor(tS / 0.12); const on = (tS / 0.12 - k) < 0.5; return synthFrame({ t: tm, seq, bass: on && k % 2 === 0 ? 1 : 0.05, mid: 0.5, treble: on && k % 2 === 1 ? 1 : 0.05, beatPulse: on ? 1 : 0, onset: on, transient: on ? 1 : 0, bpm: 400, beatPhase: (tS / 0.12) % 1, barPhase: (tS / 0.48) % 1, beatConfidence: 1 }); }
    default: { const b = beatAt(124); const w = 0.5 + 0.5 * Math.sin(tS * 0.4); return synthFrame({ t: tm, seq, bass: 0.25 + 0.55 * b.pulse * (0.6 + 0.4 * w), mid: 0.3 + 0.25 * Math.sin(tS * 1.3) ** 2, treble: 0.2 + 0.3 * Math.abs(Math.sin(tS * 5.1)), beatPulse: b.pulse, bpm: 124, beatPhase: b.phase, barPhase: (tS * 124 / 240) % 1, beatConfidence: 0.9, onset: b.phase < 0.04, transient: b.pulse * 0.7 }); }
  }
}

/**
 * S01 assessment: the same synthetic audio as the legacy frame, delivered the way the production default delivers it — with the calibrated stream (`cal`) present, so
 * the runtime's automatic-sensitivity path is the one exercised. The calibrated values are the frame's own 0..1 bands (a calibrator cannot output more than full scale),
 * so the worst-case scenarios (full-scale hostile onsets) are unchanged in magnitude. Simulated and clearly marked as such by the frame's source/quality.
 */
export function withCalibration(f: VisualAudioFrame): VisualAudioFrame {
  const silent = f.silent;
  const bass = f.bass.v ?? 0, mid = f.mid.v ?? 0, treble = f.treble.v ?? 0, level = f.level.v ?? 0;
  return {
    ...f,
    cal: {
      bass, mid, treble, level, rawBass: bass, rawMid: mid, rawTreble: treble, energy: level, rangeDb: silent ? null : 30, gainDb: 0,
      onset: f.onset, transient: f.transient, onsetSens: 1, beatPulse: f.beatPulse.v ?? 0, status: silent ? "silence" : "calibrated", silent, spectrum: f.spectrum.slice(),
    },
  };
}
