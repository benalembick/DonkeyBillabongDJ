/**
 * Playhead clock for a Desktop Remote. The master sends positions about 12 times a second, each stamped with its own
 * clock; this class extrapolates them so a waveform can be drawn at the display's frame rate without a network message
 * per frame:
 *
 *   position(now) = tickPosition + (age of the tick + time since it arrived) × rate      while the deck is playing
 *
 * "Age of the tick" is how long it spent in flight. With a measured clock offset (RemoteAdapter keeps the offset of the
 * lowest-round-trip sample) it is read from the stamp, so a tick that was delayed by the network is extrapolated
 * further; without one it is assumed to be half the round trip. A new tick that disagrees with the prediction is blended
 * in over ~150 ms instead of making the waveform jump; a disagreement over 250 ms (a seek, a loop, a hot cue) snaps.
 *
 * Nothing here is a claim of sample accuracy: the error is bounded by the clock-offset estimate (about half the round
 * trip) and the tick interval, and is reported through stats() so it can be shown and measured.
 */
import type { LiveTick } from "./model";

export const SNAP_S = 0.25;
const BLEND_MS = 150;
const MAX_AGE_MS = 1500;
/** A deck whose newest tick is older than this stops extrapolating (the link is probably gone). */
export const FREEZE_AFTER_MS = 2500;

interface DeckAnchor { pos: number; rate: number; playing: boolean; corr: number }

export interface ClockStats {
  /** Local time since the newest tick arrived, ms (null before the first). */
  tickAgeMs: number | null;
  /** Spread of the gaps between ticks, ms: a rough jitter figure. */
  jitterMs: number | null;
  /** The last correction applied when a tick disagreed with the prediction, seconds (signed, track time). */
  lastErrorS: number | null;
  /** Largest absolute correction seen in the last 100 ticks. */
  maxErrorS: number;
  offsetMs: number | null;
  rttMs: number | null;
  ticks: number;
}

export class PlayheadClock {
  private decks: DeckAnchor[] = [];
  private recvAt = 0;
  private offset: number | null = null;
  private rtt: number | null = null;
  private gaps: number[] = [];
  private errs: number[] = [];
  private lastErr: number | null = null;
  private count = 0;
  private frozen = false;
  private frozenAt = 0;
  private prevPlaying = false;

  constructor(private now: () => number = Date.now) {}

  setLink(offsetMs: number | null | undefined, rttMs: number | null | undefined): void {
    this.offset = typeof offsetMs === "number" && Number.isFinite(offsetMs) ? offsetMs : null;
    this.rtt = typeof rttMs === "number" && Number.isFinite(rttMs) ? rttMs : null;
  }

  /** Link lost or resynchronising: positions are held where they are (never run on into the unknown). */
  freeze(): void { if (this.frozen) return; this.frozenAt = this.now(); this.frozen = true; this.snapshotFrozen(); }
  private frozenPos: number[] = [];
  private snapshotFrozen(): void { this.frozenPos = this.decks.map((_, i) => this.extrapolate(i, this.frozenAt)); }

  private flight(t: LiveTick, recv: number): number {
    if (this.offset !== null) return Math.min(MAX_AGE_MS, Math.max(0, recv + this.offset - t.at));
    return Math.min(MAX_AGE_MS, Math.max(0, (this.rtt ?? 0) / 2));
  }

  private extrapolate(deck: number, at: number): number {
    const a = this.decks[deck]; if (!a) return 0;
    const since = Math.max(0, at - this.recvAt);
    if (!a.playing) return a.pos;
    const base = a.pos + ((this.lastFlight + Math.min(since, FREEZE_AFTER_MS)) / 1000) * a.rate;
    const decay = a.corr === 0 ? 0 : a.corr * Math.exp(-since / BLEND_MS);
    return Math.max(0, base + decay);
  }
  private lastFlight = 0;

  /** Feed one tick as it arrives. */
  onTick(t: LiveTick): void {
    const recv = this.now();
    const hadPrev = this.count > 0;
    const predicted = this.decks.map((_, i) => this.extrapolate(i, recv));
    // Gaps only count while something is playing: an idle master sends a keep-alive once a second, which says nothing about jitter.
    const anyPlaying = t.decks.some((d) => d.playing);
    if (hadPrev && this.prevPlaying && anyPlaying) { this.gaps.push(recv - this.recvAt); if (this.gaps.length > 60) this.gaps.shift(); }
    this.prevPlaying = anyPlaying;
    const flight = this.flight(t, recv);
    const next: DeckAnchor[] = t.decks.map((d) => ({ pos: d.pos, rate: d.rate, playing: d.playing, corr: 0 }));
    this.lastFlight = flight;
    this.decks = next; this.recvAt = recv; this.count++;
    if (this.frozen) { this.frozen = false; return; } // first tick after a resync: nothing to blend against
    t.decks.forEach((d, i) => {
      const p = predicted[i];
      if (p === undefined || !hadPrev) return;
      // The same instant, as the new tick sees it.
      const truth = d.playing ? d.pos + (flight / 1000) * d.rate : d.pos;
      const err = p - truth;
      this.lastErr = err; this.errs.push(Math.abs(err)); if (this.errs.length > 100) this.errs.shift();
      if (d.playing && Math.abs(err) < SNAP_S) next[i].corr = err;
    });
  }

  /** The deck's playhead now, in track seconds. */
  position(deck: number, at: number = this.now()): number {
    if (this.frozen) return this.frozenPos[deck] ?? 0;
    if (this.count > 0 && at - this.recvAt > FREEZE_AFTER_MS) return this.extrapolate(deck, this.recvAt + FREEZE_AFTER_MS);
    return this.extrapolate(deck, at);
  }
  playing(deck: number): boolean { return this.decks[deck]?.playing === true && !this.frozen; }
  hasTick(): boolean { return this.decks.length > 0; }
  anyPlaying(): boolean { return !this.frozen && this.decks.some((d) => d.playing); }

  stats(): ClockStats {
    const g = this.gaps;
    let jitter: number | null = null;
    if (g.length >= 3) { const m = g.reduce((a, b) => a + b, 0) / g.length; jitter = Math.sqrt(g.reduce((a, b) => a + (b - m) ** 2, 0) / g.length); }
    return { tickAgeMs: this.count > 0 ? this.now() - this.recvAt : null, jitterMs: jitter === null ? null : Math.round(jitter * 10) / 10, lastErrorS: this.lastErr, maxErrorS: this.errs.length ? Math.max(...this.errs) : 0, offsetMs: this.offset, rttMs: this.rtt, ticks: this.count };
  }
}
