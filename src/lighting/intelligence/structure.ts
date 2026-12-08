/**
 * Musical timing and structure for intelligent lighting (Phase L3).
 *
 * Timing reuses the shared scheduler's master-deck timing (DeckTiming: beat grid incl. hand corrections). Phrases:
 * the beat grid's hand-marked phrase anchor (8-bar phrases from it — "user"), otherwise an ESTIMATED grid of the
 * configured length counted from the first downbeat (labelled "estimated"; tracks don't all phrase alike).
 * 4/4 is assumed (bars of four beats) — the app has no time-signature information.
 *
 * Sections, in order of trust: user-confirmed sections (stored on the track's preparation record) › analysed
 * sections (the existing track analysis, with its confidence) › none ("unknown"). Live inference never becomes a
 * section; it is reported as an event (energy.ts).
 */
import type { DeckTiming } from "../../core/engine/timing";
import type { SectionInfo, SectionLabel, StructureFrame, TimingFrame, UserSection } from "./types";

/** Analysed section kinds → L3 labels ("section" = unknown). */
export function labelOfKind(kind: string): SectionLabel {
  switch (kind) {
    case "intro":
    case "verse":
    case "breakdown":
    case "build":
    case "drop":
    case "chorus":
    case "outro":
      return kind;
    default:
      return "unknown";
  }
}

export interface AnalysedSection {
  kind: string;
  start: number;
  end: number;
  confidence: number;
}

/** Sections for a track: user-confirmed ones win where they exist; analysed ones fill the rest. Sorted by start. */
export function trackSections(user: readonly UserSection[] | null | undefined, analysed: readonly AnalysedSection[] | null | undefined): SectionInfo[] {
  const mine: SectionInfo[] = (user ?? []).map((s) => ({ label: s.label, start: s.start, end: s.end, confidence: 1, source: "user" as const }));
  const out: SectionInfo[] = [...mine];
  for (const s of analysed ?? []) {
    // The parts of an analysed section that no user section covers (pieces shorter than 1 s are dropped).
    let pieces: [number, number][] = [[s.start, s.end]];
    for (const u of mine) {
      const next: [number, number][] = [];
      for (const [a, b] of pieces) {
        if (u.end! <= a || u.start! >= b) next.push([a, b]);
        else {
          if (u.start! > a) next.push([a, u.start!]);
          if (u.end! < b) next.push([u.end!, b]);
        }
      }
      pieces = next;
    }
    for (const [a, b] of pieces) if (b - a >= 1) out.push({ label: labelOfKind(s.kind), start: a, end: b, confidence: Math.max(0, Math.min(1, s.confidence)), source: "analysed" });
  }
  return out.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

/** The structure at a playback position. */
export function structureAt(deck: number | null, sections: readonly SectionInfo[], position: number | null, bpm: number | null): StructureFrame {
  if (deck === null || position === null || !sections.length) return { deck, current: null, next: null, barsToNext: null, progress: null };
  let current: SectionInfo | null = null;
  let next: SectionInfo | null = null;
  for (const s of sections) {
    if (s.start !== null && s.end !== null && position >= s.start && position < s.end) current = s;
    else if (s.start !== null && s.start > position && (!next || s.start < (next.start ?? Infinity))) next = s;
  }
  const barS = bpm ? (4 * 60) / bpm : null;
  const barsToNext = next?.start != null && barS ? (next.start - position) / barS : null;
  const progress = current?.start != null && current.end != null && current.end > current.start ? (position - current.start) / (current.end - current.start) : null;
  return { deck, current, next, barsToNext, progress };
}

/** Phrase of a bar index: anchor bar (from the hand-marked phrase start) or the estimated grid from bar 0. */
export function phraseOf(bar: number, phraseBars: number, anchorBar: number | null): { phrase: number; pos: number } {
  const base = anchorBar ?? 0;
  const rel = (bar - base) / phraseBars;
  return { phrase: Math.floor(rel), pos: rel - Math.floor(rel) };
}

/** Tracks the master-deck timing across frames: crossings, discontinuities (jumps / loops / grid edits), confidence. */
export class TimingTracker {
  private lastBeat: number | null = null;
  private lastPhrase: number | null = null;
  private lastDeck: number | null = null;
  private lastGrid: string | null = null;
  private discontinuities = 0;
  private lastBpm: number | null = null;

  reset(): void {
    this.lastBeat = this.lastPhrase = this.lastDeck = null;
    this.lastGrid = null;
  }

  update(t: DeckTiming | null, dtS: number, opts: { phraseBars: number; phraseAnchor: number | null; gridKey: string | null }): TimingFrame {
    if (!t) {
      this.lastBeat = this.lastPhrase = null;
      return { bpm: this.lastBpm, beat: null, phase: 0, beatInBar: 0, bar: null, beatCrossed: false, downbeatCrossed: false, phraseCrossed: false, phraseBars: opts.phraseBars, phrasePos: 0, phrase: null, phraseSource: "unavailable", masterDeck: null, confidence: 0, discontinuity: false, discontinuities: this.discontinuities, playing: false };
    }
    this.lastBpm = t.bpm;
    const expected = (dtS * t.bpm) / 60;
    let discontinuity = false;
    if (this.lastDeck !== null && this.lastDeck !== t.deck) discontinuity = true; // master deck changed
    if (this.lastGrid !== null && opts.gridKey !== this.lastGrid) discontinuity = true; // beat grid edited
    if (this.lastBeat !== null && t.playing) {
      const real = t.beat - this.lastBeat;
      if (real < -0.05 || real > expected * 3 + 0.5) discontinuity = true; // jump, loop, seek
    }
    if (discontinuity) this.discontinuities++;
    const anchorBar = opts.phraseAnchor !== null ? Math.round((opts.phraseAnchor - (t.position - t.beat * t.beatLength)) / t.beatLength / 4) : null;
    const phraseBars = opts.phraseAnchor !== null ? 8 : opts.phraseBars;
    const ph = phraseOf(t.bar, phraseBars, anchorBar);
    const crossed = !discontinuity && this.lastBeat !== null && t.playing && Math.floor(t.beat) > Math.floor(this.lastBeat);
    const downbeatCrossed = crossed && Math.floor(t.beat) % 4 === 0;
    const phraseCrossed = !discontinuity && t.playing && this.lastPhrase !== null && ph.phrase !== this.lastPhrase;
    this.lastBeat = t.beat;
    this.lastPhrase = ph.phrase;
    this.lastDeck = t.deck;
    this.lastGrid = opts.gridKey;
    return {
      bpm: t.bpm,
      beat: t.beat,
      phase: t.phase,
      beatInBar: t.beatInBar,
      bar: t.bar,
      beatCrossed: crossed,
      downbeatCrossed,
      phraseCrossed,
      phraseBars,
      phrasePos: ph.pos,
      phrase: ph.phrase,
      phraseSource: opts.phraseAnchor !== null ? "user" : "estimated",
      masterDeck: t.deck,
      confidence: t.grid === "none" ? 0 : t.reliable ? 0.95 : 0.6,
      discontinuity,
      discontinuities: this.discontinuities,
      playing: t.playing,
    };
  }
}
