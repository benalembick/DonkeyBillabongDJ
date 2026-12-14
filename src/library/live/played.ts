/**
 * Session played-track detection (a lightweight, session-only mechanism — NOT Phase 8 history).
 *
 * A track counts as played only after it has been AUDIBLE on a deck for a meaningful time. Loading, cueing, headphone preview, the
 * Preparation Queue and playlists never count: only a deck that is playing with a non-trivial `outputGain` (channel fader ×
 * crossfader × mute) accumulates time. Where the engine cannot report audibility (`outputGain === null`) the observation stays
 * “unconfirmed” and is NOT counted automatically — the DJ can still use Mark as Played. Time jumps (suspend / long stalls) are capped.
 */
import type { DeckSnapshot, MeaningfulPlay, PlayObservation, PlayedState } from "./types";

const MAX_TICK_MS = 5_000;
const MAX_OBS = 400;

export interface TickContext { now: number; stageId: string | null; eventId: string | null; autoDjRunning: boolean; durationOf: (ref: string) => number | null; threshold: MeaningfulPlay }

/** Seconds of audible play required for this track. */
export const requiredAudibleSec = (durationSec: number | null, t: MeaningfulPlay) => durationSec && durationSec > 0 ? Math.max(5, Math.min(t.minAudibleSec, durationSec * t.fractionOfTrack)) : t.minAudibleSec;

/** Advance observations by one engine tick. Returns the new state and the refs newly counted on this tick. */
export function tickPlayed(state: PlayedState, decks: readonly DeckSnapshot[], lastTick: number | null, ctx: TickContext): { state: PlayedState; newlyCounted: string[] } {
  const dt = lastTick == null ? 0 : Math.max(0, Math.min(MAX_TICK_MS, ctx.now - lastTick));
  let obs = state.obs, counted = state.counted; const newly: string[] = [];
  for (const d of decks) {
    if (!d.ref || !d.playing) continue;
    let idx = -1; for (let i = obs.length - 1; i >= 0; i--) if (obs[i]!.deck === d.deck && obs[i]!.ref === d.ref) { idx = i; break; }
    let o: PlayObservation = idx >= 0 ? obs[idx]! : { ref: d.ref, deck: d.deck, startedAt: ctx.now, playingMs: 0, audibleMs: 0, audibilityKnown: true, stageId: ctx.stageId, eventId: ctx.eventId, mode: ctx.autoDjRunning ? "auto-dj" : "manual", counted: false, countedAt: null };
    const audible = d.outputGain != null && d.outputGain >= ctx.threshold.minAudibleGain;
    o = { ...o, playingMs: o.playingMs + dt, audibleMs: o.audibleMs + (audible ? dt : 0), audibilityKnown: o.audibilityKnown && d.outputGain != null };
    if (!o.counted && o.audibilityKnown && o.audibleMs / 1000 >= requiredAudibleSec(ctx.durationOf(d.ref), ctx.threshold)) { o = { ...o, counted: true, countedAt: ctx.now }; if (!counted.includes(d.ref)) { counted = [...counted, d.ref]; newly.push(d.ref); } }
    obs = idx >= 0 ? obs.map((x, i) => (i === idx ? o : x)) : [...obs, o].slice(-MAX_OBS);
  }
  return { state: { ...state, obs, counted }, newlyCounted: newly };
}

/** A track unloaded or stopped ends that observation; a later start is a new one (a new play). */
export function closeStopped(state: PlayedState, decks: readonly DeckSnapshot[]): PlayedState {
  const live = new Set(decks.filter((d) => d.ref && d.playing).map((d) => `${d.deck}|${d.ref}`));
  const obs = state.obs.filter((o) => o.counted || live.has(`${o.deck}|${o.ref}`) || o.audibleMs >= 1000);
  return obs.length === state.obs.length ? state : { ...state, obs };
}

export function playedSet(state: PlayedState): Set<string> {
  const s = new Set(state.counted); for (const r of state.manualPlayed) s.add(r); for (const r of state.manualUnplayed) s.delete(r); return s;
}
export const markPlayed = (state: PlayedState, ref: string): PlayedState => ({ ...state, manualPlayed: [...new Set([...state.manualPlayed, ref])], manualUnplayed: state.manualUnplayed.filter((r) => r !== ref) });
/** Undo Played: overrides an automatic count too (the DJ knows better, e.g. a muted soundcheck). */
export const unmarkPlayed = (state: PlayedState, ref: string): PlayedState => ({ ...state, manualPlayed: state.manualPlayed.filter((r) => r !== ref), manualUnplayed: [...new Set([...state.manualUnplayed, ref])] });

/** Per-track status for display. */
export type PlayStatus = "played" | "manual" | "playing" | "unconfirmed" | "unplayed";
export function statusOf(state: PlayedState, ref: string): PlayStatus {
  if (state.manualUnplayed.includes(ref)) return "unplayed";
  if (state.manualPlayed.includes(ref)) return "manual";
  if (state.counted.includes(ref)) return "played";
  const o = [...state.obs].reverse().find((x) => x.ref === ref);
  if (o && o.playingMs > 0) return o.audibilityKnown && o.audibleMs > 0 ? "playing" : "unconfirmed";
  return "unplayed";
}
