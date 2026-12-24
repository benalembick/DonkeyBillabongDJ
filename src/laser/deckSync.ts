/**
 * Deck sync for Laser Studio shows (LS4). Follows a DJ deck's playback position and turns it into the show's clock, with explicit
 * handling of every transport edge case. It READS a deck; it never controls one, and it never touches audio.
 *
 *  - position is track time, so a tempo change (pitch slider) keeps beat-unit clips aligned: the music's beats and the show's beats move together.
 *  - jump / scrub / scratch / jog: the physical path goes dark for `holdMs` after the last disturbance (mechanical scanners can't follow jitter, D10);
 *    the virtual preview keeps following.
 *  - reverse playback: physical dark. Loop wrap at the deck's own loop boundaries is NOT a disturbance.
 *  - paused: virtual shows the paused position; physical dark unless `pausedDark` is turned off.
 *  - clock loss: a "playing" deck whose position stops moving for > `stallSec` (audio interruption) → physical dark until it moves again.
 *  - wrong track: the deck's content id differs from the show's track → nothing is sent to the physical path.
 *  - multi-deck: an explicit deck, or "auto" = a playing deck whose track matches the show; ties → the master deck, then the lowest deck.
 *  - latency offset: advances (or delays) the show relative to the audio to compensate output latency. A manual setting, not measured.
 */
export interface DeckSample {
  playing: boolean;
  /** Track seconds. */
  position: number;
  rate: number;
  trackId: string | null;
  loop: { start: number; end: number } | null;
  scratching: boolean;
  jogTouched: boolean;
}
export interface DeckSyncPort {
  /** Monotonic seconds. */
  now(): number;
  deckCount(): number;
  /** null = no usable deck (empty / loading / error). */
  sample(deck: number): DeckSample | null;
  masterDeck?(): number | null;
}
export type DeckChoice = "off" | "auto" | number;
export type SyncStatus = "off" | "no-deck" | "wrong-track" | "paused" | "playing" | "scrubbing" | "reverse" | "stalled";
export interface DeckSyncSettings { deck: DeckChoice; offsetMs: number; holdMs: number; pausedDark: boolean; stallSec: number; rateWarn: number }
export interface SyncOutput {
  status: SyncStatus;
  deck: number | null;
  /** Show time (track seconds + latency offset). Meaningful unless status is off / no-deck. */
  seconds: number;
  /** The physical (DMX) path may emit. The virtual preview ignores this. */
  physicalOk: boolean;
  rate: number;
  message: string;
  warnings: string[];
}

export const DEFAULT_SYNC: DeckSyncSettings = { deck: "off", offsetMs: 0, holdMs: 400, pausedDark: true, stallSec: 0.6, rateWarn: 0.08 };
const MSG: Record<SyncStatus, string> = {
  off: "Deck sync is off",
  "no-deck": "No playing deck loaded — waiting",
  "wrong-track": "The deck is playing a different track than this show's song",
  paused: "Deck paused",
  playing: "Following the deck",
  scrubbing: "Deck scrubbed / jumped — lasers dark briefly",
  reverse: "Deck playing in reverse — lasers dark",
  stalled: "Deck position stopped moving (audio interruption?) — lasers dark",
};

export class LaserDeckSync {
  settings: DeckSyncSettings = { ...DEFAULT_SYNC };
  private showTrackId: string | null = null;
  private prev: { deck: number; pos: number; t: number; playing: boolean } | null = null;
  private holdUntil = -Infinity;
  private lastMoved = 0;
  constructor(private readonly port: DeckSyncPort) {}

  configure(p: Partial<DeckSyncSettings>): void {
    this.settings = { ...this.settings, ...p, offsetMs: Math.max(-1000, Math.min(1000, p.offsetMs ?? this.settings.offsetMs)), holdMs: Math.max(0, Math.min(5000, p.holdMs ?? this.settings.holdMs)) };
    this.prev = null; this.holdUntil = -Infinity;
  }
  /** The show's song (content id); null = no song → any deck may drive it, flagged as unchecked. */
  setShowTrack(trackId: string | null): void { this.showTrackId = trackId; }

  /** The deck that drives the show under the current choice. */
  pick(): number | null {
    const c = this.settings.deck;
    if (c === "off") return null;
    if (typeof c === "number") return this.port.sample(c) ? c : null;
    const cands: number[] = [];
    for (let d = 0; d < this.port.deckCount(); d++) {
      const s = this.port.sample(d);
      if (s && s.playing && (this.showTrackId === null || s.trackId === this.showTrackId)) cands.push(d);
    }
    if (cands.length === 0) { // nothing playing the right song: fall back to any loaded matching deck (paused), else none
      for (let d = 0; d < this.port.deckCount(); d++) { const s = this.port.sample(d); if (s && (this.showTrackId === null || s.trackId === this.showTrackId)) return d; }
      return null;
    }
    const m = this.port.masterDeck?.() ?? null;
    return m !== null && cands.includes(m) ? m : cands[0];
  }

  update(): SyncOutput {
    const now = this.port.now();
    const out = (status: SyncStatus, deck: number | null, seconds: number, physicalOk: boolean, rate: number, warnings: string[] = [], message = MSG[status]): SyncOutput => ({ status, deck, seconds, physicalOk, rate, message, warnings });
    if (this.settings.deck === "off") { this.prev = null; return out("off", null, 0, false, 1); }
    const deck = this.pick();
    const s = deck === null ? null : this.port.sample(deck);
    if (deck === null || !s) { this.prev = null; return out("no-deck", deck, 0, false, 1); }
    const warnings: string[] = [];
    if (Math.abs(s.rate - 1) > this.settings.rateWarn) warnings.push(`Deck tempo is ${(s.rate * 100 - 100).toFixed(1)}% — beat-unit clips stay aligned to the music; check any time-unit clips`);
    if (this.showTrackId === null) warnings.push("The show has no associated song, so the deck's track is not checked");
    const seconds = Math.max(0, s.position + (this.settings.offsetMs / 1000) * (s.rate || 1));
    if (this.showTrackId !== null && s.trackId !== this.showTrackId) { this.prev = { deck, pos: s.position, t: now, playing: s.playing }; return out("wrong-track", deck, seconds, false, s.rate, warnings); }

    // disturbance detection against the previous sample of the SAME deck
    let disturbed = s.scratching || s.jogTouched;
    let reverse = s.rate < 0;
    const p = this.prev;
    if (p && p.deck === deck) {
      const dt = Math.max(0, now - p.t);
      if (p.playing && s.playing) {
        const expected = p.pos + dt * s.rate;
        const delta = s.position - p.pos;
        const tol = 0.15 + dt * 0.25;
        const wrap = !!s.loop && p.pos >= s.loop.end - 0.3 - dt && s.position <= s.loop.start + 0.3 + dt * 2;
        if (Math.abs(delta) > 1e-3 && Math.abs(s.position - expected) > tol && !wrap) {
          // moving backwards slowly = reverse play; otherwise a jump
          if (delta < -0.01 && Math.abs(delta) < dt * Math.max(4, Math.abs(s.rate)) + 0.05) reverse = true; else disturbed = true;
        }
        if (Math.abs(delta) > 1e-4) this.lastMoved = now;
      } else if (p.playing !== s.playing || Math.abs(s.position - p.pos) > 0.15) {
        // start/stop is not a disturbance; a seek while paused (cue, jog, beat-jump) is
        if (Math.abs(s.position - p.pos) > 0.15 && !s.playing) disturbed = true;
        this.lastMoved = now;
      }
    } else this.lastMoved = now;
    this.prev = { deck, pos: s.position, t: now, playing: s.playing };

    if (disturbed) this.holdUntil = now + this.settings.holdMs / 1000;
    if (reverse) return out("reverse", deck, seconds, false, s.rate, warnings);
    if (now < this.holdUntil) return out("scrubbing", deck, seconds, false, s.rate, warnings);
    if (!s.playing) return out("paused", deck, seconds, !this.settings.pausedDark, s.rate, warnings);
    if (now - this.lastMoved > this.settings.stallSec) return out("stalled", deck, seconds, false, s.rate, warnings);
    return out("playing", deck, seconds, true, s.rate, warnings);
  }
}
