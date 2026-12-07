/**
 * Shared performance timing — the one place that turns a deck's beat grid + playhead into musical time
 * (beat, bar, downbeat, phase, quantise boundaries) and picks the application's clock source.
 *
 * There is no separate clock: the master deck's audio playhead (AudioWorklet position, extrapolated by
 * the audio engine) and its beat grid ARE the clock. Everything here is a pure read of that state, so the
 * Launchpad LEDs, MIDI clock output, beat jumps, rolls and future quantised launching (Sampler, Looper,
 * sequencer, clips) all agree with what the decks play. See docs/architecture/launchpad-performance-integration.md §Timing.
 *
 * Grids are constant-tempo (bpm + firstBeat, where firstBeat is a downbeat — the Beat grid editor's
 * "Set downbeat here" moves it), so bar maths assumes 4/4, as the rest of the app does.
 */
import { gridStatus, type GridStatus } from "../../preparation/beatGrid";

export const BEATS_PER_BAR = 4;

export interface GridInfo {
  bpm: number;
  firstBeat: number;
  confidence: number;
  manual?: boolean;
  manuallyAdjusted?: boolean;
}

/** Musical position of one deck. Times are track seconds unless named `...Ms` (wall clock). */
export interface DeckTiming {
  deck: number;
  /** Grid BPM (track tempo). */
  baseBpm: number;
  /** Heard BPM (grid BPM × playback rate). */
  bpm: number;
  /** One beat in track seconds. */
  beatLength: number;
  position: number;
  /** Beats since the grid's first downbeat (fractional; negative before it). */
  beat: number;
  /** 0 … < 1 within the current beat. */
  phase: number;
  /** 0 … 3: beat within the bar. */
  beatInBar: number;
  /** Bars since the first downbeat (fractional). */
  bar: number;
  /** Track time of the current bar's downbeat. */
  downbeat: number;
  nextBeat: number;
  nextDownbeat: number;
  rate: number;
  playing: boolean;
  grid: GridStatus;
  /** Set by hand, or confidently analysed: safe to present beat-exact actions as reliable. */
  reliable: boolean;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Musical position for a grid at `position`. Null without a usable grid. */
export function deckTiming(deck: number, grid: GridInfo | null | undefined, position: number, rate: number, playing: boolean): DeckTiming | null {
  if (!grid || !(grid.bpm > 0) || !Number.isFinite(position)) return null;
  const beatLength = 60 / grid.bpm;
  const beat = (position - grid.firstBeat) / beatLength;
  const whole = Math.floor(beat + 1e-9);
  const barStart = Math.floor(whole / BEATS_PER_BAR) * BEATS_PER_BAR;
  const status = gridStatus(grid);
  return {
    deck,
    baseBpm: grid.bpm,
    bpm: grid.bpm * rate,
    beatLength,
    position,
    beat,
    phase: mod(beat, 1),
    beatInBar: mod(whole, BEATS_PER_BAR),
    bar: beat / BEATS_PER_BAR,
    downbeat: grid.firstBeat + barStart * beatLength,
    nextBeat: grid.firstBeat + (whole + 1) * beatLength,
    nextDownbeat: grid.firstBeat + (barStart + BEATS_PER_BAR) * beatLength,
    rate,
    playing,
    grid: status,
    reliable: status === "manual" || status === "analysed",
  };
}

export type QuantizeUnit = number; // in beats: 0.25, 0.5, 1, 4 (bar) …

/**
 * The quantise boundary for `unit` beats at or after (`"next"`) / nearest to (`"nearest"`) the position,
 * aligned to the grid's downbeats (so a 4-beat unit lands on bar lines). Track seconds.
 */
export function quantizeBoundary(t: Pick<DeckTiming, "position" | "beatLength" | "beat">, unit: QuantizeUnit, mode: "next" | "nearest" = "next"): number {
  const u = Math.max(1e-6, unit);
  const k = mode === "next" ? Math.ceil(t.beat / u - 1e-9) : Math.round(t.beat / u);
  return t.position + (k * u - t.beat) * t.beatLength;
}

/** Wall-clock milliseconds until a track time is reached at the deck's rate (null when paused or behind). */
export function msUntil(t: Pick<DeckTiming, "position" | "rate" | "playing">, trackTime: number): number | null {
  if (!t.playing || !(t.rate > 0)) return null;
  const ms = ((trackTime - t.position) / t.rate) * 1000;
  return ms >= 0 ? ms : null;
}

export type ClockSource = "master-deck" | "none";

export interface ClockSnapshot {
  source: ClockSource;
  deck: number | null;
  timing: DeckTiming | null;
  transport: "playing" | "stopped";
  /** Bumped on every discontinuity (master change, seek/jump, loop wrap, grid edit, stop/start). */
  epoch: number;
}

/** What the clock needs from the DJ engine (implemented by DJEngine). */
export interface ClockEngine {
  getState(): { masterDeck: number | null; decks: { status: string; playing: boolean; rate: number; beatGrid: GridInfo | null }[] };
  getPosition(deck: number): number;
}

/**
 * Master performance clock: the master deck's timing plus discontinuity detection. Discontinuities are
 * found by comparing each read with where the previous read predicted the playhead would be, so seeks,
 * beat jumps, loop wraps, rolls and slip returns are all caught without the engine having to report them.
 */
export class PerformanceClock {
  private epoch = 0;
  private last: { deck: number | null; position: number; at: number; rate: number; playing: boolean; firstBeat: number; bpm: number } | null = null;

  constructor(
    private readonly engine: ClockEngine,
    private readonly now: () => number = () => performance.now(),
    /**
     * Extra seconds between the engine playhead and what is heard. DJEngine.getPosition() is ALREADY the heard
     * position (WebAudioEngine extrapolates on the output timestamp), so the app passes nothing; this is for
     * sources whose position is a render position.
     */
    private readonly outputLatency: () => number = () => 0,
  ) {}

  /** Timing for any deck at its heard position (DJEngine.getPosition() already is the heard position). */
  deck(deck: number): DeckTiming | null {
    const d = this.engine.getState().decks[deck];
    if (!d || d.status !== "ready") return null;
    const lag = d.playing ? this.outputLatency() * d.rate : 0;
    return deckTiming(deck, d.beatGrid, this.engine.getPosition(deck) - lag, d.rate, d.playing);
  }

  snapshot(): ClockSnapshot {
    const state = this.engine.getState();
    const m = state.masterDeck;
    const timing = m === null ? null : this.deck(m);
    const at = this.now();
    if (timing && m !== null) {
      const l = this.last;
      const firstBeat = state.decks[m].beatGrid!.firstBeat;
      if (!l || l.deck !== m || l.playing !== timing.playing || l.bpm !== timing.baseBpm || l.firstBeat !== firstBeat) {
        if (l) this.epoch++;
      } else {
        const expected = l.position + ((at - l.at) / 1000) * (l.playing ? l.rate : 0);
        // More than 30 ms (track time) off the prediction = a jump, not drift or sync phase correction.
        if (Math.abs(timing.position - expected) > 0.03 + Math.abs(timing.rate - l.rate) * 0.1) this.epoch++;
      }
      this.last = { deck: m, position: timing.position, at, rate: timing.rate, playing: timing.playing, firstBeat, bpm: timing.baseBpm };
    } else if (this.last) {
      this.last = null;
      this.epoch++;
    }
    return { source: timing ? "master-deck" : "none", deck: timing ? m : null, timing, transport: timing?.playing ? "playing" : "stopped", epoch: this.epoch };
  }
}
