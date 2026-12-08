/**
 * Fake music ports for the Phase L3 tests: controllable deck snapshots, a scripted master-deck timing and synthetic
 * FFT spectra (dB per bin, 48 kHz / 2048 points like the app's analysis taps). No audio hardware involved.
 */
import type { DeckTiming } from "../../src/core/engine/timing";
import type { IntelPorts } from "../../src/lighting/intelligence/IntelligentLighting";
import type { DeckSnapshot } from "../../src/lighting/intelligence/MusicAnalysis";
import type { TapId } from "../../src/lighting/intelligence/MusicAnalysis";
import type { SpectrumRead } from "../../src/lighting/intelligence/spectrum";
import type { AnalysedSection } from "../../src/lighting/intelligence/structure";
import type { TrackLightingMeta } from "../../src/lighting/intelligence/types";
import type { StemEnvelopesLike } from "../../src/lighting/intelligence/MusicAnalysis";

export const SAMPLE_RATE = 48000;
export const FFT = 2048;
export const BIN_HZ = SAMPLE_RATE / FFT;

/** A spectrum with energy at the given frequencies (dB per bin) and everything else at −120 dB. */
export function tone(parts: readonly { hz: number; db: number; width?: number }[], rms = 0.3): SpectrumRead {
  const db = new Float32Array(FFT / 2).fill(-120);
  for (const p of parts) {
    const c = Math.round(p.hz / BIN_HZ);
    const w = p.width ?? 2;
    for (let i = Math.max(1, c - w); i <= Math.min(db.length - 1, c + w); i++) db[i] = Math.max(db[i], p.db);
  }
  return { db, binHz: BIN_HZ, rms };
}

export const silence = (): SpectrumRead => ({ db: new Float32Array(FFT / 2).fill(-120), binHz: BIN_HZ, rms: 0 });

/** Broadband "music": bass, mids and highs at the given level offset (dB). */
export const music = (offsetDb = 0, bassDb = -20): SpectrumRead =>
  tone(
    [
      { hz: 50, db: bassDb + offsetDb, width: 3 },
      { hz: 100, db: bassDb + offsetDb, width: 3 },
      { hz: 400, db: -30 + offsetDb, width: 6 },
      { hz: 1500, db: -32 + offsetDb, width: 10 },
      { hz: 5000, db: -40 + offsetDb, width: 20 },
      { hz: 10000, db: -46 + offsetDb, width: 30 },
    ],
    0.3 * Math.pow(10, offsetDb / 20),
  );

export function deckSnap(o: Partial<DeckSnapshot> = {}): DeckSnapshot {
  return {
    status: "ready",
    playing: false,
    position: 30,
    duration: 300,
    outputGain: 1,
    stemsEnabled: false,
    stemGains: [1, 1, 1, 1],
    stemMuted: [false, false, false, false],
    stemSoloed: [false, false, false, false],
    stemVolume: [1, 1, 1, 1],
    stemReadiness: "not-prepared",
    stemsAtPlayhead: false,
    phraseAnchor: null,
    gridKey: "128:0",
    ...o,
  };
}

export function timingAt(deck: number, position: number, bpm = 128, playing = true, grid: DeckTiming["grid"] = "analysed"): DeckTiming {
  const beatLength = 60 / bpm;
  const beat = position / beatLength;
  const bar = beat / 4;
  return {
    deck,
    baseBpm: bpm,
    bpm,
    beatLength,
    position,
    beat,
    phase: beat - Math.floor(beat),
    beatInBar: Math.floor(beat) % 4,
    bar,
    downbeat: Math.floor(bar) * 4 * beatLength,
    nextBeat: (Math.floor(beat) + 1) * beatLength,
    nextDownbeat: (Math.floor(bar) + 1) * 4 * beatLength,
    rate: 1,
    playing,
    grid,
    reliable: grid === "analysed" || grid === "manual",
  };
}

export interface FakePorts extends IntelPorts {
  state: {
    decks: DeckSnapshot[];
    master: number;
    timing: DeckTiming | null;
    spectra: Map<TapId, SpectrumRead | null>;
    sections: (AnalysedSection[] | null)[];
    energy: (number | null)[];
    meta: (TrackLightingMeta | null)[];
    envelopes: (StemEnvelopesLike | null)[];
    issue: string | null;
    saved: { deck: number; meta: TrackLightingMeta }[];
    prepared: number[];
    spectrumCalls: number;
  };
  /** Advance deck positions / timing of playing decks by dtS. */
  advance(dtS: number): void;
}

export function fakePorts(): FakePorts {
  const state: FakePorts["state"] = {
    decks: [deckSnap(), deckSnap(), deckSnap({ status: "empty" }), deckSnap({ status: "empty" })],
    master: 1,
    timing: null,
    spectra: new Map(),
    sections: [null, null, null, null],
    energy: [null, null, null, null],
    meta: [null, null, null, null],
    envelopes: [null, null, null, null],
    issue: null,
    saved: [],
    prepared: [],
    spectrumCalls: 0,
  };
  return {
    state,
    decks: () => state.decks,
    masterGain: () => state.master,
    timing: () => state.timing,
    spectrum: (tap) => {
      state.spectrumCalls++;
      return state.spectra.has(tap) ? state.spectra.get(tap)! : null;
    },
    stemEnvelopes: (d) => state.envelopes[d] ?? null,
    analysedSections: (d) => state.sections[d] ?? null,
    trackEnergy: (d) => state.energy[d] ?? null,
    trackLighting: (d) => state.meta[d] ?? null,
    audioIssue: () => state.issue,
    saveTrackLighting: (deck, meta) => {
      state.meta[deck] = meta;
      state.saved.push({ deck, meta });
      return null;
    },
    prepareStems: (deck) => {
      state.prepared.push(deck);
      return true;
    },
    advance(dtS: number) {
      state.decks.forEach((d) => {
        if (d.playing) d.position += dtS;
      });
      const t = state.timing;
      if (t && t.playing) state.timing = timingAt(t.deck, state.decks[t.deck].position, t.bpm, true, t.grid);
    },
  };
}

/** Stem envelopes (150 fps) with a constant level per stem, or a callback by time. */
export function envelopes(level: (stem: "vocals" | "drums" | "bass" | "instruments", t: number) => number, seconds = 400): StemEnvelopesLike {
  const hop = 1 / 150;
  const n = Math.ceil(seconds / hop);
  const mk = (s: "vocals" | "drums" | "bass" | "instruments") => Float32Array.from({ length: n }, (_, i) => level(s, i * hop));
  return { vocals: mk("vocals"), drums: mk("drums"), bass: mk("bass"), instruments: mk("instruments"), hop };
}
