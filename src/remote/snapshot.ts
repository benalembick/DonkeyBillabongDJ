/**
 * Pure builders: engine / Auto DJ state → the compact RemoteState a phone renders. No Electron, DOM or audio
 * access; everything it needs is passed in, which keeps it unit-testable and keeps the audio thread out of it.
 */
import type { EngineState, DeckState } from "../core/engine/DJEngine";
import type { TrackInfo } from "../core/engine/types";
import type { AutoDJState } from "../autodj/AutoDJ";
import { transitionRegion } from "../autodj/transition";
import type { DeckTick, RemoteAutoDj, RemoteDeck, RemoteMixer, RemoteState } from "./protocol";
import { toRemoteTrack } from "./librarySearch";
import type { TrackIdIndex } from "./trackIds";

export interface SnapshotInput {
  /** Collection revision (see RemoteHost): lets clients refetch only what they are showing. */
  collRev?: number;
  engine: EngineState;
  deckCount: number;
  deckMode: 2 | 4;
  crossfaderAssign: readonly ("left" | "right" | "thru")[];
  lockPlayingDecks: boolean;
  protectMaster: boolean;
  tempoDownIsFaster: boolean;
  tempoSlider: (deck: number) => number;
  autoDj: AutoDJState;
  transition: { outDeck: number; inDeck: number; progress: number; seconds: number } | null;
  trackFor: (ref: string) => TrackInfo | null;
  ids: TrackIdIndex;
  audible: (deck: number) => boolean;
  automationDecks: readonly number[];
  /** R3A: revision of the host's waveform payload for the track on this deck (null = not analysed yet). */
  waveRev?: (deck: number) => string | null;
}

const DECK_LETTERS = "ABCD";
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function buildDeck(d: DeckState, i: number, inp: SnapshotInput): RemoteDeck {
  const t = d.track;
  const origBpm = d.beatGrid?.bpm ?? t?.bpm ?? null;
  const cues = d.hotcues.slice(0, 8).map((time, n) => {
    const det = d.cueDetails?.[n] ?? null;
    return { n: n + 1, time: time === null || time === undefined ? null : r3(time), name: det?.name ? String(det.name).slice(0, 24) : "", color: det?.colour ?? null };
  });
  return {
    index: i, letter: DECK_LETTERS[i] ?? String(i + 1), status: d.status, error: d.error ? String(d.error).slice(0, 120) : undefined,
    playing: d.playing, previewing: d.previewing, track: t ? toRemoteTrack(t, inp.ids) : null, duration: r3(d.duration),
    tempo: r3(d.tempo), tempoSlider: r3(inp.tempoSlider(i)), tempoRange: r3(d.tempoRange), rate: r3(d.rate), sync: d.sync, keylock: d.keylock, master: inp.engine.masterDeck === i,
    loop: d.loop && d.loop.active ? { start: r3(d.loop.start), end: r3(d.loop.end) } : null, cues,
    grid: t?.gridStatus ?? "none", beatOffset: d.beatGrid ? r3(d.beatGrid.firstBeat) : null,
    originalBpm: origBpm === null ? null : r3(origBpm), bpm: origBpm === null ? null : r3(origBpm * d.rate),
    audible: inp.audible(i), loadProgress: d.loadProgress ?? null,
    wave: t && d.status === "ready" ? inp.waveRev?.(i) ?? null : null,
    phrase: d.beatGrid?.phraseAnchor === undefined || d.beatGrid.phraseAnchor === null ? null : r3(d.beatGrid.phraseAnchor),
    gridConf: d.beatGrid ? r3(d.beatGrid.confidence) : null,
    autoOwned: (inp.autoDj.status === "ACTIVE" || inp.autoDj.status === "TRANSITIONING") && inp.automationDecks.includes(i),
  };
}

export function buildMixer(e: EngineState, assign: SnapshotInput["crossfaderAssign"], n: number): RemoteMixer {
  return {
    channels: e.mixer.channels.slice(0, n).map((c, i) => ({ gain: r3(c.gain), eqHigh: r3(c.eqHigh), eqMid: r3(c.eqMid), eqLow: r3(c.eqLow), filter: r3(c.filter), volume: r3(c.volume), cue: c.pfl, mute: c.mute, xfader: assign[i] ?? "thru" })),
    crossfader: r3(e.mixer.crossfader), master: r3(e.mixer.masterLevel), headMix: r3(e.mixer.headMix), headLevel: r3(e.mixer.headLevel),
  };
}

/** Where the planned transition sits on each deck's timeline: the canonical projection (autodj/transition.ts), not a copy of its maths. */
function planRegions(a: AutoDJState, inp: SnapshotInput): { deck: number; role: "out" | "in"; start: number; end: number }[] {
  if (!a.plan) return [];
  const out = a.deck, inn = 1 - a.deck;
  const res: { deck: number; role: "out" | "in"; start: number; end: number }[] = [];
  for (const deck of [out, inn]) {
    const d = inp.engine.decks[deck];
    if (!d || d.status !== "ready") continue;
    const r = transitionRegion(a.plan, out, deck, d.rate, d.duration);
    res.push({ deck, role: r.role, start: r3(r.start), end: r3(r.end) });
  }
  return res;
}

export function buildAutoDj(a: AutoDJState, inp: SnapshotInput): RemoteAutoDj {
  const track = (ref: string | null) => { const t = ref ? inp.trackFor(ref) : null; return t ? toRemoteTrack(t, inp.ids) : null; };
  const upcoming = a.upcoming.slice(0, 25).map((r) => track(r)).filter((t): t is NonNullable<typeof t> => !!t);
  return {
    status: a.status, message: String(a.message ?? "").slice(0, 160), deck: a.deck, current: track(a.current), upcoming, upcomingTotal: a.upcoming.length,
    playedCount: a.played.length, preparing: a.preparing, queueLocked: a.queueLocked, nextSeconds: a.nextSeconds === null ? null : Math.round(a.nextSeconds),
    transition: inp.transition ? { progress: r3(inp.transition.progress), seconds: r3(inp.transition.seconds), outDeck: inp.transition.outDeck, inDeck: inp.transition.inDeck } : null,
    plan: a.plan ? { kind: a.plan.kind, seconds: r3(a.plan.seconds), mixOut: r3(a.plan.mixOut), mixIn: r3(a.plan.mixIn), prepared: a.prepared ? String(a.prepared.name).slice(0, 40) : null, regions: planRegions(a, inp) } : null,
    mode: { shuffle: !!a.settings.shuffle, keyAware: !!a.settings.keyAware, repeat: !!a.settings.repeat },
    prepared: !!a.execution, playlistId: a.playlistId, automationDecks: [...inp.automationDecks],
  };
}

export function buildState(inp: SnapshotInput): RemoteState {
  const n = inp.deckCount;
  return {
    decks: inp.engine.decks.slice(0, n).map((d, i) => buildDeck(d, i, inp)),
    mixer: buildMixer(inp.engine, inp.crossfaderAssign, n),
    autodj: buildAutoDj(inp.autoDj, inp),
    meta: { deckMode: inp.deckMode, lockPlayingDecks: inp.lockPlayingDecks, protectMaster: inp.protectMaster, tempoDownIsFaster: inp.tempoDownIsFaster, collRev: inp.collRev ?? 0 },
  };
}

/** Which top-level sections changed (deep compare via JSON; sections are small, this runs at most ~10×/s). */
export function diffState(prev: RemoteState | null, next: RemoteState): Partial<RemoteState> | null {
  if (!prev) return next;
  const out: Partial<RemoteState> = {};
  let changed = false;
  for (const k of Object.keys(next) as (keyof RemoteState)[]) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) { (out as Record<string, unknown>)[k] = next[k]; changed = true; }
  }
  return changed ? out : null;
}

export function buildTicks(e: EngineState, n: number, position: (deck: number) => number, phase?: (deck: number) => number | null): DeckTick[] {
  return e.decks.slice(0, n).map((d, i) => {
    const ph = d.playing ? phase?.(i) : null;
    return { i, pos: Math.round(position(i) * 1000) / 1000, playing: d.playing, rate: r3(d.rate), ...(ph === null || ph === undefined ? {} : { ph: r3(ph) }) };
  });
}
