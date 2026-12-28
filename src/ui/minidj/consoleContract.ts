/**
 * Mini DJ Console (S02-A): the transport-independent state contract.
 *
 * One serialisable `ConsoleView` describes what the console shows; it is built from the authoritative DJ engine and never holds an
 * engine, a deck object, a file path or a service reference. The embedded console reads it in-process today; the detached console
 * (S02-E) will receive the same JSON over a MessagePort, so `validateConsoleView` is the boundary check on the receiving side.
 * Nothing here touches audio, Electron or the network.
 *
 * Meanings (kept explicit so "unknown" is never shown as "no"):
 *   yes      the condition is true
 *   no       the condition is false
 *   unknown  the app cannot determine it right now (e.g. routing could not be read)
 *   na       not applicable (e.g. sync on an empty deck)
 */
export const CONSOLE_CONTRACT_VERSION = 1;
export const MAX_CONSOLE_DECKS = 4;

export type Tri = "yes" | "no" | "unknown" | "na";
export const TRI_VALUES: readonly Tri[] = ["yes", "no", "unknown", "na"];

/**
 * playing/cueing come straight from the engine (`playing`, `previewing`). "ended" = stopped at the end of the track. "paused" vs "ready" is
 * still an inference (the engine has no pause flag): stopped away from the start/cue point = paused. The engine has no seeking state, so none is reported.
 */
export type DeckPhase = "empty" | "loading" | "ready" | "paused" | "cueing" | "playing" | "ended" | "unavailable" | "error";
export const DECK_PHASES: readonly DeckPhase[] = ["empty", "loading", "ready", "paused", "cueing", "playing", "ended", "unavailable", "error"];

/** Audibility on the master: on-air (playing + routed), tail (stopped but an FX tail still sounds), off-air (playing but routed away), stopped, unknown, na (no track). */
export type AirState = "on-air" | "tail" | "off-air" | "stopped" | "unknown" | "na";
export const AIR_STATES: readonly AirState[] = ["on-air", "tail", "off-air", "stopped", "unknown", "na"];

/** "none" = the track is loaded but has no analysis (BPM/beat grid) yet; "na" = nothing loaded. */
export type AnalysisState = "analysed" | "none" | "na";
export type ConsoleConnection = "live" | "stale" | "disconnected";

export interface ConsoleDeck {
  index: number;
  /** A, B, C, D */
  letter: string;
  phase: DeckPhase;
  /** A short one-way hash of the track reference: lets a receiver notice a track change without ever seeing a file path. */
  trackKey: string | null;
  title: string | null;
  artist: string | null;
  /** Current (tempo-adjusted) BPM from the engine; null when the track has no BPM. */
  bpm: number | null;
  /** Camelot or musical key text from the track record; null when unknown. */
  key: string | null;
  durationS: number | null;
  /** Reaching the master output right now (playing and routed). A fading effect tail on a stopped deck is not represented. */
  onAir: Tri;
  /** The detail behind onAir (yes = on-air or tail). */
  air: AirState;
  sync: Tri;
  /** S02-B: authoritative engine `playing` (never inferred). Play/Pause buttons use this, not the phase label. */
  playing: boolean;
  /** Channel fader 0..1 and mute, straight from the mixer. */
  volume: number;
  mute: boolean;
  /** Who may drive this deck (engine reservation). */
  reserved: "automation" | "manual";
  analysis: AnalysisState;
  loadProgress: number | null;
  error: string | null;
  unavailableReason: string | null;
}

export interface ConsoleView {
  v: typeof CONSOLE_CONTRACT_VERSION;
  /** Increments only when something visible changed (never on playhead movement). */
  rev: number;
  /** Sender clock (ms) when this view was built; used to detect a silent link. */
  at: number;
  deckCount: 2 | 4;
  decks: ConsoleDeck[];
  /** Crossfader 0..1 (0 = A side) and master level fader 0..1. */
  mixer: { crossfader: number; master: number };
  connection: ConsoleConnection;
}

/** Playhead values travel separately: they change every frame and must never force the whole console to re-render. */
export interface ConsoleClock { at: number; decks: { i: number; pos: number }[] }

const LETTERS = "ABCD";
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length ? v.replace(/[\u0000-\u001f]/g, " ").slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** FNV-1a, 32 bit, hex. A change detector, not a security feature. */
export function trackKeyOf(ref: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < ref.length; i++) { h ^= ref.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** Receiving-side check for a view that arrived as JSON (future MessagePort). Returns a sanitised copy or null. */
export function validateConsoleView(x: unknown): ConsoleView | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  if (o.v !== CONSOLE_CONTRACT_VERSION) return null;
  const rev = num(o.rev), at = num(o.at);
  if (rev === null || rev < 0 || !Number.isInteger(rev) || at === null) return null;
  if (o.deckCount !== 2 && o.deckCount !== 4) return null;
  if (o.connection !== "live" && o.connection !== "stale" && o.connection !== "disconnected") return null;
  if (!Array.isArray(o.decks) || o.decks.length !== o.deckCount) return null;
  const decks: ConsoleDeck[] = [];
  for (let i = 0; i < o.decks.length; i++) {
    const d = o.decks[i] as Record<string, unknown> | null;
    if (typeof d !== "object" || d === null || d.index !== i) return null;
    if (!DECK_PHASES.includes(d.phase as DeckPhase)) return null;
    if (!AIR_STATES.includes(d.air as AirState)) return null;
    for (const k of ["onAir", "sync"] as const) if (!TRI_VALUES.includes(d[k] as Tri)) return null;
    if (d.analysis !== "analysed" && d.analysis !== "none" && d.analysis !== "na") return null;
    decks.push({
      index: i, letter: LETTERS[i] ?? String(i + 1), phase: d.phase as DeckPhase,
      trackKey: typeof d.trackKey === "string" && /^[0-9a-f]{8}$/.test(d.trackKey) ? d.trackKey : null,
      title: text(d.title, 160), artist: text(d.artist, 160), bpm: num(d.bpm), key: text(d.key, 16), durationS: num(d.durationS),
      onAir: d.onAir as Tri, air: d.air as AirState, sync: d.sync as Tri,
      playing: d.playing === true, volume: Math.max(0, Math.min(1, num(d.volume) ?? 0)), mute: d.mute === true, reserved: d.reserved === "automation" ? "automation" : "manual", analysis: d.analysis as AnalysisState, loadProgress: num(d.loadProgress),
      error: text(d.error, 160), unavailableReason: text(d.unavailableReason, 160),
    });
  }
  const mx = (typeof o.mixer === "object" && o.mixer !== null ? o.mixer : {}) as Record<string, unknown>;
  const mixer = { crossfader: Math.max(0, Math.min(1, num(mx.crossfader) ?? 0.5)), master: Math.max(0, Math.min(1, num(mx.master) ?? 1)) };
  return { v: CONSOLE_CONTRACT_VERSION, rev, at, deckCount: o.deckCount, decks, mixer, connection: o.connection };
}
