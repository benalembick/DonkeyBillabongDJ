/**
 * Grid audit: a read-only second opinion on a track's beat grid, from its cached analysis bands.
 *
 *  - A grid set by hand is never overwritten, but nothing used to check it against the audio. If it doesn't
 *    hold across the track while the analysed grid does, the audit says so and offers the analysed grid.
 *  - The analyser doesn't correct octave errors (87 vs 174 BPM). Grids far outside the usual DJ range are
 *    tested at double / half tempo, and when that grid holds too, it is suggested.
 *
 * Nothing here changes a grid: the result is stored beside the record (`gridCheck`) and shown in the library
 * as a note; applying a suggestion is always the user's click (BeatGridService.applySuggestion).
 */
import { checkGrid, gridEnvelope, gridTrusted, GRID_FIT_VERSION } from "../analysis/gridFit";
import { gridStatus, MAX_BPM, MIN_BPM, type GridStatus } from "./beatGrid";

/** Below / above these, the other octave is worth testing (club music mostly sits between them). */
export const OCTAVE_LOW = 75, OCTAVE_HIGH = 175;

export type GridFix = "analysed" | "double" | "halve";
export type GridCheckState = "ok" | "mismatch" | "octave" | "unchecked";

/** Stored with the record; only valid while `bpm` / `firstBeat` / `manual` still match the live grid. */
export interface GridCheck {
  /** Audit version (grid-fit version it was computed with). */
  v: number;
  bpm: number; firstBeat: number; manual: boolean;
  state: GridCheckState;
  fix?: GridFix;
  /** The BPM the fix would give. */
  fixBpm?: number;
  note: string;
}

export interface AuditInput {
  low: ArrayLike<number>; mid: ArrayLike<number>; fps: number;
  grid: { bpm: number; firstBeat: number; manual: boolean };
  /** The analyser's own grid from the cached analysis (null when there isn't one). */
  analysed: { bpm: number; firstBeat: number } | null;
}

const fmt = (b: number) => (Math.round(b * 10) / 10).toString();
const same = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

export function auditGrid(i: AuditInput): GridCheck {
  const { bpm, firstBeat, manual } = i.grid;
  const base = { v: GRID_FIT_VERSION, bpm, firstBeat, manual };
  const env = gridEnvelope(i.low, i.mid);
  const here = checkGrid(env, i.fps, bpm, firstBeat);
  // `here` is null when too few windows have a clear beat near the grid: either the track has no steady beat, or this
  // grid is far enough off the beat that nothing lines up — the analysed grid (below) tells which.
  const holds = !!here && gridTrusted(here);

  // Octave: only when the tempo is outside the usual range, and the other tempo holds as well as this one.
  const alt = bpm < OCTAVE_LOW ? { fix: "double" as const, bpm: bpm * 2 } : bpm > OCTAVE_HIGH ? { fix: "halve" as const, bpm: bpm / 2 } : null;
  if (alt && alt.bpm >= MIN_BPM && alt.bpm <= MAX_BPM && alt.bpm >= OCTAVE_LOW - 5 && alt.bpm <= OCTAVE_HIGH + 5) {
    const there = checkGrid(env, i.fps, alt.bpm, firstBeat);
    if (there && gridTrusted(there)) {
      return { ...base, state: "octave", fix: alt.fix, fixBpm: Math.round(alt.bpm * 1000) / 1000,
        note: `${fmt(bpm)} BPM is unusually ${alt.fix === "double" ? "slow" : "fast"}; the beat also holds at ${fmt(alt.bpm)} BPM — it may be ${alt.fix === "double" ? "half" : "double"}-time.` };
    }
  }

  if (holds) return { ...base, state: "ok", note: manual ? "Set by hand; it holds across the track." : "Holds across the track." };

  // A grid that doesn't hold. For a hand-set grid, is the analysed grid any better?
  if (manual && i.analysed && (!same(i.analysed.bpm, bpm, 0.01) || !same(i.analysed.firstBeat, firstBeat, 0.002))) {
    const a = checkGrid(env, i.fps, i.analysed.bpm, i.analysed.firstBeat);
    if (a && gridTrusted(a)) {
      return { ...base, state: "mismatch", fix: "analysed", fixBpm: i.analysed.bpm,
        note: `Set by hand at ${fmt(bpm)} BPM, but it doesn't line up with the audio; the analysed grid (${fmt(i.analysed.bpm)} BPM) does.` };
    }
  }
  if (!here) return { ...base, state: "unchecked", note: "Not enough steady beat in the cached analysis to check this grid." };
  return { ...base, state: manual ? "unchecked" : "ok", note: manual ? "Set by hand; the audio is too uneven to confirm it either way." : "" };
}

/** What the library shows for a track's grid: status, warning, one-line note and any one-click fix. */
export function gridSummary(g: { bpm: number; firstBeat: number; confidence: number; source?: string; manuallyAdjusted?: boolean } | null | undefined, stored: GridCheck | undefined):
  { status: GridStatus; warning?: "mismatch" | "octave"; note: string; fix?: GridFix } {
  const manual = !!g?.manuallyAdjusted;
  const status = gridStatus(g ? { bpm: g.bpm, firstBeat: g.firstBeat, confidence: g.confidence, manuallyAdjusted: manual } : null);
  if (!g || status === "none") return { status, note: "No beat grid yet — open the beat grid editor to set one." };
  const c = currentCheck(stored, { bpm: g.bpm, firstBeat: g.firstBeat, manual });
  const head = status === "manual" ? "Set by hand" : status === "analysed" ? `Analysed, trusted (confidence ${g.confidence.toFixed(2)})` : `Analysed, not trusted (confidence ${g.confidence.toFixed(2)}) — Beat Mix won't use it`;
  if (c && (c.state === "mismatch" || c.state === "octave")) return { status, warning: c.state, fix: c.fix, note: `${c.note}` };
  return { status, note: c?.note && c.state === "unchecked" ? `${head}. ${c.note}` : head };
}

/** The stored check, when it still describes the live grid (otherwise it is stale and ignored). */
export function currentCheck(c: GridCheck | undefined, g: { bpm: number; firstBeat: number; manual: boolean } | null): GridCheck | null {
  if (!c || !g || c.v !== GRID_FIT_VERSION || c.manual !== g.manual || !same(c.bpm, g.bpm, 0.0005) || !same(c.firstBeat, g.firstBeat, 0.00005)) return null;
  return c;
}
