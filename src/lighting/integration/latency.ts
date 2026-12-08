/**
 * Lighting output latency compensation (L5 §46).
 *
 * The user enters how late their lighting path is (per output protocol and, optionally, per universe) — measured
 * externally (camera / light sensor against the audio; see docs/architecture/dj-lighting-integration.md). The app
 * never invents fixture response numbers.
 *
 * Compensation is ADVANCE only, and only for content that is genuinely known ahead of time:
 *  - deck-followed track / set show positions (the deck's beat position is known),
 *  - Auto DJ-clock transition progress (the transition's length is known),
 *  - quantised DJ trigger starts (the boundary is known),
 *  - the calibration test pulse (the bar grid is known).
 * Live inferred events (detected sections, reactive levels, Director decisions, un-quantised triggers) can't be
 * sent before they are detected and are never advanced. DJ audio is never delayed to wait for lighting.
 *
 * One output frame is sent to every universe on the same tick, so a single advance is used: the LARGEST offset of
 * the universes that actually output. Universes with smaller offsets then run early by the difference — the
 * calibration panel reports that spread.
 */
import type { OutputKind, UniverseIo } from "../io";
import type { IntegrationConfig } from "./types";
import { NOMINAL_TICK_MS } from "../timing/TimingDiagnostics";

export const MAX_COMPENSATION_MS = 250;

export interface CompensationReport {
  /** The advance applied to known-ahead content (ms). */
  ms: number;
  perUniverse: { universe: number; output: OutputKind; ms: number }[];
  /** Largest − smallest offset among outputting universes (ms). */
  spreadMs: number;
  warning: string | null;
}

const protocolMs = (lat: IntegrationConfig["latency"], output: OutputKind): number => (output === "artnet" ? lat.artnet : output === "sacn" ? lat.sacn : output === "usb-pro" ? lat.usb : 0);

export function compensation(lat: IntegrationConfig["latency"], universes: readonly Pick<UniverseIo, "universe" | "output">[]): CompensationReport {
  const perUniverse = universes
    .filter((u) => u.output !== "none")
    .map((u) => ({ universe: u.universe, output: u.output, ms: Math.max(0, Math.min(MAX_COMPENSATION_MS, protocolMs(lat, u.output) + (lat.universes[String(u.universe)] ?? 0))) }));
  if (!perUniverse.length) return { ms: 0, perUniverse, spreadMs: 0, warning: null };
  const ms = Math.max(...perUniverse.map((u) => u.ms));
  const spreadMs = ms - Math.min(...perUniverse.map((u) => u.ms));
  const warning = spreadMs > NOMINAL_TICK_MS ? `Universes differ by ${Math.round(spreadMs)} ms — all universes share one frame, so the faster ones will run up to ${Math.round(spreadMs)} ms early` : null;
  return { ms, perUniverse, spreadMs, warning };
}

/** A beat position advanced by `ms` at `bpm` (only while playing — a paused deck is never advanced). */
export function advanceBeat(beat: number, bpm: number, ms: number, playing: boolean): number {
  return playing && ms > 0 && bpm > 0 ? beat + (ms / 60000) * bpm : beat;
}

/** Transition progress advanced by `ms` of a `seconds`-long transition (clamped to 0..1). */
export function advanceProgress(progress: number, seconds: number | null | undefined, ms: number): number {
  if (!(ms > 0) || !seconds || !(seconds > 0)) return progress;
  return Math.max(0, Math.min(1, progress + ms / 1000 / seconds));
}
