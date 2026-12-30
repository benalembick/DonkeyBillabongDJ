/**
 * WP3 wire model: what the master publishes about its live engine, and the pure functions that build it. No Electron,
 * DOM or audio access; everything is passed in, which keeps the audio thread out of it and makes it testable.
 *
 * Three topics:
 *   "engine"  revisioned snapshot of the whole live state (decks, mixer, FX, ownership, settings). Changes on events.
 *   "clock"   fast values (positions, levels) stamped with the master's clock, ~12 per second. A remote renders its
 *             playheads locally between ticks, so no network message is needed per animation frame.
 *   "autodj"  Auto DJ status, queue and mode, with opaque track ids.
 *
 * Privacy: file paths never leave the master. A track's `ref` (a path on desktop) becomes an opaque id, artwork and
 * lyrics are not sent, and free text is scrubbed of anything that looks like a path.
 */
import type { DeckState, EngineSettings, EngineState } from "../../core/engine/DJEngine";
import type { AudioStatus, TrackInfo } from "../../core/engine/types";
import { scrubText } from "../../remote/protocol";

export const MAX_WIRE_DECKS = 4;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The part of a beat grid a remote needs to draw and sync against. The per-beat position list is large and never sent. */
export interface WireGrid { bpm: number; firstBeat: number; confidence: number; source: "analysis" | "metadata" | "none"; offset?: number; manuallyAdjusted?: boolean; phraseAnchor?: number | null }

export interface WireDeck extends Omit<DeckState, "track" | "beatGrid"> {
  track: TrackInfo | null;
  beatGrid: WireGrid | null;
  /** The tempo slider's own position (0..1) as the master stores it. */
  tempoSlider: number;
  /** Is this deck reaching the room right now (playing, with a non-zero path to the master)? */
  audible: boolean;
  /** Revision of this deck's waveform payload (null = none yet). Fetch with wave.info / wave.chunk. */
  wave: string | null;
}

export interface WireAudio { routing: AudioStatus["routing"]; state: AudioStatus["state"]; sampleRate: number; baseLatency: number; outputLatency: number; error?: string }

export interface LiveEngineWire {
  /** Number of decks this master exposes to a remote (2 or 4, from the master's own deck mode). */
  deckCount: number;
  decks: WireDeck[];
  mixer: EngineState["mixer"];
  fx: EngineState["fx"];
  masterDeck: number | null;
  autoEq: EngineState["autoEq"];
  tempoLeadInActive: boolean[];
  reservations: EngineState["reservations"];
  settings: EngineSettings;
  routing: { assign: "left" | "right" | "thru"; crossfaderGain: number; outputGain: number }[];
  audio: WireAudio;
}

export interface LiveTickDeck { i: number; pos: number; playing: boolean; rate: number; /** Beat-phase error against the master deck, in this deck's beats. */ ph?: number }
/** `at` is the MASTER's clock when the values were read; a remote corrects it with its measured clock offset. */
export interface LiveTick { at: number; decks: LiveTickDeck[]; levels: number[]; master: number; xf: number }

export function sanitiseTrack(t: TrackInfo, idFor: (ref: string) => string): TrackInfo {
  const id = idFor(t.ref);
  const out: TrackInfo = {
    ref: id, trackId: id, title: scrubText(t.title || "Untitled", 120), artist: scrubText(t.artist || "", 120), album: scrubText(t.album || "", 120),
    source: t.source, bpm: t.bpm ?? null, key: t.key ?? null, camelot: t.camelot ?? null, energy: t.energy ?? null,
  };
  if (t.durationMs) out.durationMs = t.durationMs;
  if (t.gridStatus) out.gridStatus = t.gridStatus;
  if (t.gridWarning) out.gridWarning = t.gridWarning;
  if (t.gridNote) out.gridNote = scrubText(t.gridNote, 160);
  if (t.gridFix) out.gridFix = t.gridFix;
  if (t.hotCueCount !== undefined) out.hotCueCount = t.hotCueCount;
  if (t.savedLoopCount !== undefined) out.savedLoopCount = t.savedLoopCount;
  if (t.prepared !== undefined) out.prepared = t.prepared;
  if (t.genre) out.genre = scrubText(t.genre, 60);
  if (t.year) out.year = t.year;
  if (t.rating) out.rating = t.rating;
  if (t.unavailableReason) out.unavailableReason = scrubText(t.unavailableReason, 120);
  return out;
}

export interface EngineWireInput {
  engine: EngineState;
  settings: EngineSettings;
  deckCount: number;
  tempoSlider: (deck: number) => number;
  routing: (deck: number) => { assign: "left" | "right" | "thru"; crossfaderGain: number; outputGain: number };
  audio: AudioStatus;
  idFor: (ref: string) => string;
  waveRev: (deck: number) => string | null;
}

export function buildDeckWire(d: DeckState, i: number, inp: EngineWireInput): WireDeck {
  const g = d.beatGrid;
  const grid: WireGrid | null = g ? { bpm: r3(g.bpm), firstBeat: r3(g.firstBeat), confidence: r3(g.confidence), source: g.source, ...(g.offset !== undefined ? { offset: g.offset } : {}), ...(g.manuallyAdjusted ? { manuallyAdjusted: true } : {}), ...(g.phraseAnchor !== undefined ? { phraseAnchor: g.phraseAnchor } : {}) } : null;
  const route = inp.routing(i);
  const masterGain = Math.max(0, Math.min(1, inp.engine.mixer.masterLevel));
  const { track, beatGrid: _bg, ...rest } = d; void _bg;
  return {
    ...rest,
    track: track ? sanitiseTrack(track, inp.idFor) : null,
    error: d.error ? scrubText(String(d.error), 160) : undefined,
    loadMessage: d.loadMessage ? scrubText(String(d.loadMessage), 120) : undefined,
    beatGrid: grid,
    tempoSlider: r3(inp.tempoSlider(i)),
    audible: d.playing && route.outputGain * masterGain > 0.01,
    wave: track && d.status === "ready" ? inp.waveRev(i) : null,
  };
}

export function buildEngineWire(inp: EngineWireInput): LiveEngineWire {
  const n = Math.min(MAX_WIRE_DECKS, Math.max(2, inp.deckCount));
  const e = inp.engine;
  return {
    deckCount: n,
    decks: e.decks.slice(0, MAX_WIRE_DECKS).map((d, i) => buildDeckWire(d, i, inp)),
    mixer: e.mixer, fx: e.fx, masterDeck: e.masterDeck, autoEq: e.autoEq, tempoLeadInActive: e.tempoLeadInActive, reservations: e.reservations,
    settings: inp.settings,
    routing: e.decks.slice(0, MAX_WIRE_DECKS).map((_, i) => inp.routing(i)),
    audio: { routing: inp.audio.routing, state: inp.audio.state, sampleRate: inp.audio.sampleRate, baseLatency: r3(inp.audio.baseLatency), outputLatency: r3(inp.audio.outputLatency), ...(inp.audio.error ? { error: scrubText(inp.audio.error, 120) } : {}) },
  };
}

/** Rebuild the engine state the existing UI reads from a wire snapshot. The shapes match by construction (WireDeck extends DeckState). */
export function wireToEngineState(w: LiveEngineWire): EngineState {
  return {
    decks: w.decks as unknown as DeckState[], mixer: w.mixer, fx: w.fx, masterDeck: w.masterDeck, autoEq: w.autoEq,
    tempoLeadInActive: w.tempoLeadInActive, reservations: w.reservations,
  };
}

export function buildTick(now: number, engine: EngineState, n: number, position: (deck: number) => number, levels: { channels: number[]; master: number }, phase?: (deck: number) => number | null): LiveTick {
  const r2 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100;
  const count = Math.min(MAX_WIRE_DECKS, Math.max(2, n));
  return {
    at: now,
    decks: engine.decks.slice(0, count).map((d, i) => {
      const ph = d.playing ? phase?.(i) : null;
      return { i, pos: Math.round(position(i) * 1000) / 1000, playing: d.playing, rate: r3(d.rate), ...(ph === null || ph === undefined ? {} : { ph: r3(ph) }) };
    }),
    levels: levels.channels.slice(0, count).map(r2), master: r2(levels.master), xf: r3(engine.mixer.crossfader),
  };
}
