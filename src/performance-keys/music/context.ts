/**
 * Shared musical context for Performance Keys. It reads deck facts (through an injected provider — it never touches
 * the audio engine) and answers: which deck am I following, what is that track's analysed key, what key is actually
 * AUDIBLE once pitch shift / tempo / key-lock are applied, and how sure are we?
 *
 * Rules from the brief this file enforces:
 *  - original analysed key, manual key, audible key and the performer's own key are kept apart and labelled;
 *  - nothing is ever invented: unknown or low confidence stays "unknown" and says so;
 *  - changing what we follow never alters a note that is already sounding (notes are mapped once, at key-down);
 *  - a change of reference can be held until the next beat, bar or phrase, or held until released;
 *  - the decks' own keys are never altered.
 */
import { Emitter } from "../../core/events";
import { keyName, parseKey, toCamelot, transposeKey, compatibleKeys, type MusicalKey } from "./theory";

export interface DeckMusicInput {
  deck: number;
  loaded: boolean;
  playing: boolean;
  /** Audible contribution 0..1 (fader × crossfader), null when unknown. */
  audibleGain: number | null;
  /** Key text exactly as stored on the track ("8A", "Am", "A minor"), null when unknown. */
  key: string | null;
  keyConfidence: number | null;
  keySource: "analysed" | "imported" | "manual" | "unknown";
  /** Playback rate multiplier (1 = original speed). */
  rate: number;
  keylock: boolean;
  /** Live pitch shift in semitones. */
  pitchShift: number;
  bpm: number | null;
  /** 0..1 confidence in the beat grid, null when unknown. */
  beatGridConfidence: number | null;
}

export type FollowMode =
  | { kind: "master" } | { kind: "deck"; deck: number } | { kind: "selected" }
  | { kind: "manual" }   // performer-chosen key (and optional tempo), nothing follows the decks
  | { kind: "free" };    // no key at all: chromatic, drums and unpitched sounds only
export type ChangeTiming = "immediate" | "beat" | "bar" | "phrase" | "hold";
export type Certainty = "known" | "low" | "unknown";
export type KeyOrigin = "analysed" | "imported" | "manual" | "performer" | "none";

export interface MusicalContext {
  mode: FollowMode["kind"];
  /** Human sentence for the screen: what is being followed and why. */
  following: string;
  deck: number | null;
  key: MusicalKey | null;
  /** The key text and wording to show: "A minor (8A)". */
  keyLabel: string;
  certainty: Certainty;
  /** Where the key came from, so inferred data is never shown as verified analysis. */
  origin: KeyOrigin;
  /** The track's own key as analysed/stored, before any shift. */
  originalKey: MusicalKey | null;
  originalConfidence: number | null;
  /** Whole semitones the audible pitch differs from the original (rate + pitch shift, key-lock aware). */
  shiftSemitones: number;
  /** Remainder in cents: when large the audio sits between two keys. */
  detuneCents: number;
  keyLock: boolean;
  bpm: number | null;
  beatGridConfidence: number | null;
  /** Why assistance may be restricted, in plain words. Empty when everything is fine. */
  warnings: string[];
  /** Keys that mix well with this one (Camelot neighbours). */
  compatible: string[];
}

export interface ContextDeps {
  decks: () => DeckMusicInput[];
  /** The deck marked master, or null when none is. */
  masterDeck: () => number | null;
  selectedDeck?: () => number;
  /** Position of a deck in beats (fractional), null when unavailable. Used only for beat/bar/phrase-timed changes. */
  beatPosition?: (deck: number) => number | null;
  deckCount: () => number;
}

/** Below this confidence the key is shown as low-confidence rather than known. */
export const LOW_CONFIDENCE = 0.5;
const BEATS = { beat: 1, bar: 4, phrase: 16 } as const;

/** Whole-semitone shift and cents remainder from tempo and pitch shift. With key-lock the tempo does not change the pitch. */
export function audibleShift(rate: number, keylock: boolean, pitchShift: number): { semitones: number; cents: number } {
  const total = (keylock ? 0 : 12 * Math.log2(rate > 0 ? rate : 1)) + (Number.isFinite(pitchShift) ? pitchShift : 0);
  const whole = Math.round(total);
  return { semitones: whole, cents: Math.round((total - whole) * 100) };
}

const letter = (d: number) => String.fromCharCode(65 + d);

export class MusicalContextService extends Emitter<{ change: MusicalContext }> {
  private follow: FollowMode = { kind: "master" };
  private manualKey: MusicalKey | null = null;
  private manualBpm: number | null = null;
  private timing: ChangeTiming = "immediate";
  private committed: { deck: number | null } = { deck: null };
  private pending: { deck: number | null; boundary: number; size: number } | null = null;
  private held: number | null = null;
  private last: MusicalContext | null = null;
  private lastJson = "";

  constructor(private readonly deps: ContextDeps) { super(); }

  // ───────────── configuration ─────────────
  setFollow(f: FollowMode): void { this.follow = f; this.pending = null; if (f.kind !== "manual" && f.kind !== "free") this.held = null; this.refresh(true); }
  getFollow(): FollowMode { return this.follow; }
  setManualKey(text: string | null): boolean {
    if (text === null || text.trim() === "") { this.manualKey = null; this.refresh(); return true; }
    const k = parseKey(text);
    if (!k) return false;
    this.manualKey = k; this.refresh(); return true;
  }
  getManualKey(): MusicalKey | null { return this.manualKey; }
  setManualBpm(bpm: number | null): void { this.manualBpm = bpm && bpm > 20 && bpm < 400 ? bpm : null; this.refresh(); }
  setTiming(t: ChangeTiming): void { this.timing = t; if (t === "immediate") this.pending = null; }
  getTiming(): ChangeTiming { return this.timing; }
  /** With "hold", the current context stays until the performer releases it. */
  release(): void { this.held = null; this.pending = null; this.refresh(true); }
  /** Position of a deck in beats, or null when not known. */
  beatOf(deck: number | null): number | null { return deck === null ? null : (this.deps.beatPosition?.(deck) ?? null); }
  /** Number of decks that exist in the current configuration (2 or 4): only these are offered. */
  availableDecks(): number[] { return Array.from({ length: Math.max(0, this.deps.deckCount()) }, (_, i) => i); }

  // ───────────── reading ─────────────
  /** Which deck the current setting wants to follow right now (before any beat-timed delay). */
  private wantedDeck(): number | null {
    const f = this.follow;
    if (f.kind === "manual" || f.kind === "free") return null;
    if (f.kind === "deck") return f.deck;
    if (f.kind === "selected") return this.deps.selectedDeck?.() ?? this.deps.masterDeck();
    const m = this.deps.masterDeck();
    if (m !== null) return m;
    // No master chosen: use the loudest playing deck (and say so on screen), never a guess about a silent one.
    const live = this.deps.decks().filter((x) => x.loaded && x.playing).sort((a, b) => (b.audibleGain ?? 0) - (a.audibleGain ?? 0) || a.deck - b.deck);
    return live[0]?.deck ?? null;
  }

  /** Call regularly (it is cheap). Applies a delayed reference change when its beat/bar/phrase boundary is reached. */
  tick(): MusicalContext {
    const want = this.wantedDeck();
    if (this.follow.kind === "manual" || this.follow.kind === "free") { this.committed.deck = null; this.pending = null; return this.refresh(); }
    if (this.timing === "hold") {
      if (this.held === null) this.held = want;
      this.committed.deck = this.held;
    } else if (this.timing === "immediate" || this.committed.deck === null || want === this.committed.deck) {
      this.committed.deck = want; this.pending = null;
    } else {
      const size = BEATS[this.timing as keyof typeof BEATS];
      const pos = this.deps.beatPosition?.(this.committed.deck) ?? null;
      if (pos === null) { this.committed.deck = want; this.pending = null; } // no beat information: do not stall the change forever
      else {
        if (!this.pending || this.pending.deck !== want) this.pending = { deck: want, size, boundary: (Math.floor(pos / size) + 1) * size };
        if (pos >= this.pending.boundary) { this.committed.deck = want; this.pending = null; }
      }
    }
    return this.refresh();
  }

  get(): MusicalContext { return this.last ?? this.tick(); }
  /** True while a reference change is waiting for its boundary (the screen shows "changing on next bar"). */
  pendingChange(): { toDeck: number | null; timing: ChangeTiming } | null { return this.pending ? { toDeck: this.pending.deck, timing: this.timing } : null; }

  private refresh(force = false): MusicalContext {
    const ctx = this.compute();
    const json = JSON.stringify(ctx);
    if (force || json !== this.lastJson) { this.lastJson = json; this.last = ctx; this.emit("change", ctx); } else this.last = ctx;
    return ctx;
  }

  private compute(): MusicalContext {
    const base: MusicalContext = {
      mode: this.follow.kind, following: "", deck: null, key: null, keyLabel: "No key", certainty: "unknown", origin: "none", originalKey: null, originalConfidence: null,
      shiftSemitones: 0, detuneCents: 0, keyLock: false, bpm: this.manualBpm, beatGridConfidence: null, warnings: [], compatible: [],
    };
    const label = (k: MusicalKey) => `${keyName(k)} (${toCamelot(k)})`;

    if (this.follow.kind === "free") return { ...base, following: "Free performance: no musical key is applied", warnings: ["Free performance: every note is allowed. Scale and chord assistance are off."] };

    if (this.follow.kind === "manual" || (this.deck() === null)) {
      if (this.follow.kind === "manual") {
        if (!this.manualKey) return { ...base, following: "Your own key: none chosen yet", warnings: ["Choose a key to turn Smart Play on."] };
        return { ...base, following: `Your own key: ${keyName(this.manualKey)} (set by you, not detected)`, key: this.manualKey, keyLabel: label(this.manualKey), certainty: "known", origin: "performer", compatible: compatibleKeys(this.manualKey).map(toCamelot) };
      }
    }

    const deckNo = this.committed.deck ?? this.wantedDeck();
    const d = deckNo === null ? undefined : this.deps.decks().find((x) => x.deck === deckNo);
    const name = deckNo === null ? "no deck" : `Deck ${letter(deckNo)}`;
    const how = this.follow.kind === "master" ? (this.deps.masterDeck() === null ? "loudest playing deck (no master is set)" : "master deck") : this.follow.kind === "selected" ? "selected deck" : "chosen deck";
    if (deckNo === null) return { ...base, following: `Following ${how}: nothing is playing`, warnings: ["No deck is playing or marked master, so there is no key to follow. Pick a key yourself or use Free performance."] };
    if (!d || !d.loaded) {
      return { ...base, deck: deckNo, following: `Following ${how}: ${name} has no track`, warnings: [`${name} has no track loaded: there is no key to follow. Pick a key yourself or use Free performance.`], bpm: this.manualBpm };
    }
    const original = parseKey(d.key);
    const conf = d.keyConfidence;
    const source: KeyOrigin = d.keySource === "unknown" ? "none" : d.keySource;
    const shift = audibleShift(d.rate, d.keylock, d.pitchShift);
    const warnings: string[] = [];
    let certainty: Certainty = "known";
    if (!original) { certainty = "unknown"; warnings.push(`${name} has no known key. Nothing is guessed: pick a key yourself or play in Free mode.`); }
    else if (conf !== null && conf < LOW_CONFIDENCE && d.keySource !== "manual") { certainty = "low"; warnings.push(`The detected key of ${name} has low confidence (${Math.round(conf * 100)}%). Check it by ear or set it yourself.`); }
    if (original && Math.abs(shift.cents) > 30) { certainty = certainty === "unknown" ? "unknown" : "low"; warnings.push(`${name} is playing about ${Math.abs(shift.cents)} cents ${shift.cents > 0 ? "sharp" : "flat"} of a whole note, so it sits between two keys.`); }
    if (d.beatGridConfidence !== null && d.beatGridConfidence < 0.5) warnings.push("The beat grid is uncertain: beat-timed features may drift.");
    const key = original ? transposeKey(original, shift.semitones) : null;
    return {
      ...base, deck: deckNo, following: `Following ${how}: ${name}${d.playing ? "" : " (paused)"}`,
      key, keyLabel: key ? label(key) : "Unknown key", certainty, origin: original ? source : "none",
      originalKey: original, originalConfidence: conf, shiftSemitones: shift.semitones, detuneCents: shift.cents, keyLock: d.keylock,
      bpm: this.manualBpm ?? (d.bpm !== null ? d.bpm * (d.rate > 0 ? d.rate : 1) : null), beatGridConfidence: d.beatGridConfidence, warnings,
      compatible: key ? compatibleKeys(key).map(toCamelot) : [],
    };
  }
  private deck(): number | null { return this.follow.kind === "manual" || this.follow.kind === "free" ? null : (this.committed.deck ?? this.wantedDeck()); }
}
