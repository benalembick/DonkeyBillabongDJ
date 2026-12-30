/**
 * Pure builder: authoritative engine state -> ConsoleView. No DOM, no audio, no engine object kept. Everything it needs is passed in.
 * Rules: use the engine's own values, never invent one. A value the engine cannot provide is "unknown" / null, not a guess.
 */
import type { DeckState, EngineState } from "../../core/engine/DJEngine";
import { audibility, ON_AIR_GAIN } from "../../core/engine/audibility";
import { trackKeyOf, type AirState, type ConsoleDeck, type ConsoleView, type DeckPhase, type Tri } from "./consoleContract";

export interface ConsoleViewInput {
  engine: EngineState;
  deckMode: 2 | 4;
  /** Master level as linear gain. */
  masterGain: number;
  /** DJEngine.channelRouting(deck).outputGain, or null if it cannot be read. */
  routingGain: (deck: number) => number | null;
  /** DJEngine.getBpm(deck) (tempo-adjusted), or null. */
  bpmOf: (deck: number) => number | null;
  /** DJEngine.getPosition(deck) in seconds; used only to tell "ready" (at the start/cue) from "paused". */
  posOf: (deck: number) => number | null;
  /** Existing post-fader channel peak (0..1) from the audio engine's levels; only read for a stopped, routed deck (tail detection). null = unavailable. */
  levelOf?: (deck: number) => number | null;
  rev: number;
  at: number;
  connection?: ConsoleView["connection"];
}

const LETTERS = "ABCD";
/** Engine error text can quote a file path ("… open 'C:\\Music\\a.mp3'"): paths never enter the view. */
export function scrubPaths(s: string, max = 160): string {
  const t = s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/([A-Za-z]:[\\/]|\\\\|\/(Users|home|Volumes|mnt|var|tmp)\/)[^\s'"]*/g, "…").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}
const PAUSED_AFTER_S = 0.25;
const ENDED_WITHIN_S = 0.1;

function phaseOf(d: DeckState, pos: number | null): DeckPhase {
  if (d.status === "error") return "error";
  if (d.status === "loading") return "loading";
  if (d.status === "empty" || !d.track) return "empty";
  if (d.track.unavailableReason) return "unavailable";
  if (d.playing) return d.previewing ? "cueing" : "playing";
  // Not playing. Ended = parked at the end of the track; ready = at the start or cue point; paused = anywhere else (inferred: the engine has no pause flag).
  if (pos === null) return "ready";
  if (d.duration > 0 && pos >= d.duration - ENDED_WITHIN_S) return "ended";
  return pos > PAUSED_AFTER_S && Math.abs(pos - (d.cuePoint ?? 0)) > 0.05 ? "paused" : "ready";
}

export function buildConsoleDeck(d: DeckState, i: number, inp: ConsoleViewInput): ConsoleDeck {
  const t = d.track;
  const loaded = !!t && d.status !== "empty";
  let pos: number | null = null; try { pos = inp.posOf(i); } catch { pos = null; }
  let gain: number | null = null; try { gain = inp.routingGain(i); } catch { gain = null; }
  let bpm: number | null = null; try { bpm = inp.bpmOf(i); } catch { bpm = null; }
  let air: AirState = "na";
  if (loaded) {
    if (gain === null) air = "unknown";
    else {
      // The channel level only matters for a stopped deck that is routed to the master (is an FX tail still sounding?): read it only then.
      let level = 0;
      if (!d.playing && gain * inp.masterGain > ON_AIR_GAIN && inp.levelOf) { try { level = inp.levelOf(i) ?? 0; } catch { level = 0; } if (!Number.isFinite(level)) level = 0; }
      air = audibility({ playing: d.playing, outputGain: gain, masterGain: inp.masterGain, level });
    }
  }
  const onAir: Tri = !loaded ? "na" : air === "unknown" ? "unknown" : air === "on-air" || air === "tail" ? "yes" : "no";
  const bpmOut = typeof bpm === "number" && Number.isFinite(bpm) && bpm > 0 ? Math.round(bpm * 100) / 100 : null;
  return {
    index: i, letter: LETTERS[i] ?? String(i + 1), phase: phaseOf(d, pos),
    trackKey: t ? trackKeyOf(t.ref) : null,
    title: t ? t.title || "Untitled" : null, artist: t ? t.artist || null : null,
    bpm: loaded ? bpmOut : null,
    key: t ? t.camelot || t.key || null : null,
    durationS: loaded && Number.isFinite(d.duration) && d.duration > 0 ? Math.round(d.duration * 10) / 10 : null,
    onAir, air, sync: loaded ? (d.sync ? "yes" : "no") : "na",
    playing: d.playing === true, volume: inp.engine.mixer?.channels?.[i]?.volume ?? 0, mute: inp.engine.mixer?.channels?.[i]?.mute === true, reserved: inp.engine.reservations?.[i] ?? "manual",
    analysis: !loaded ? "na" : d.beatGrid ? "analysed" : "none",
    loadProgress: d.status === "loading" && typeof d.loadProgress === "number" ? Math.max(0, Math.min(1, d.loadProgress)) : null,
    error: d.status === "error" ? (d.error ? scrubPaths(String(d.error)) : "Load failed") : null,
    unavailableReason: t?.unavailableReason ? scrubPaths(String(t.unavailableReason)) : null,
  };
}

export function buildConsoleView(inp: ConsoleViewInput): ConsoleView {
  const n = inp.deckMode === 4 ? 4 : 2;
  const decks = inp.engine.decks.slice(0, n).map((d, i) => buildConsoleDeck(d, i, inp));
  return { v: 1, rev: inp.rev, at: inp.at, deckCount: n, decks, mixer: { crossfader: inp.engine.mixer?.crossfader ?? 0.5, master: inp.engine.mixer?.masterLevel ?? 1 }, connection: inp.connection ?? "live" };
}

/** The part of a view that is worth re-rendering for (everything but rev/at). */
export function viewSignature(v: ConsoleView): string { return JSON.stringify([v.deckCount, v.connection, v.decks, v.mixer]); }
