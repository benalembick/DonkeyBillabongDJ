/**
 * Capture from decks (WP10). Everything here is a *source-region* capture: a copy of the track's own audio (or of its
 * separated stems) before any deck fader, EQ or effect. It never reads a playing deck's output and never changes a deck.
 * Pure functions over PCM so they are tested without audio.
 */
import type { StemPart } from "../../production/stemTracks";
import { resample } from "./stretch";
import { regionToSample } from "./slicing";
import type { SampleData, SampleInfo } from "./types";

export type CaptureRegion =
  | { kind: "beats"; beats: number }            // the last N beats before the playhead
  | { kind: "bars"; bars: number }              // the last N bars
  | { kind: "loop" }                            // the deck's active loop
  | { kind: "manual"; startSec: number; durSec: number };
export interface CaptureRequest { deck: number; region: CaptureRegion; /** Absent or empty = the full mix. All four = the full mix rebuilt from stems. */ parts?: StemPart[] }
export interface ResolvedRegion { startSec: number; durSec: number; beats: number | null }
export interface DeckFacts { bpm: number | null; firstBeat: number | null; positionSec: number; loop: { start: number; end: number } | null; durationSec: number }

const I16 = 1 / 32768;
export const STEM_CHANNEL: Record<Exclude<StemPart, "instruments">, number> = { vocals: 0, drums: 2, bass: 4 };

/** Where a region starts and how long it is. Returns an error message when the request can't be met. */
export function resolveRegion(r: CaptureRegion, f: DeckFacts): ResolvedRegion | string {
  const grid = f.bpm && f.bpm > 20 && f.firstBeat !== null;
  if (r.kind === "manual") {
    if (!(r.durSec > 0.02)) return "That region is too short.";
    const start = Math.max(0, r.startSec), dur = Math.min(r.durSec, f.durationSec - start);
    if (!(dur > 0.02)) return "That region is outside the track.";
    return { startSec: start, durSec: dur, beats: grid ? (dur * f.bpm!) / 60 : null };
  }
  if (r.kind === "loop") {
    if (!f.loop) return "This deck has no active loop to capture.";
    const dur = f.loop.end - f.loop.start; if (!(dur > 0.02)) return "The loop is too short.";
    return { startSec: f.loop.start, durSec: dur, beats: grid ? (dur * f.bpm!) / 60 : null };
  }
  if (!grid) return "That track has no beat grid, so a whole number of beats can't be cut. Use a manual region or load a track with a grid.";
  const n = Math.max(1, Math.min(64, Math.round(r.kind === "bars" ? r.bars * 4 : r.beats))), spb = 60 / f.bpm!;
  const endBeat = Math.floor((f.positionSec - f.firstBeat!) / spb), startBeat = endBeat - n, start = f.firstBeat! + startBeat * spb;
  if (start < 0) return "Not enough track before this point to look back that far.";
  return { startSec: start, durSec: n * spb, beats: n };
}

/**
 * Sum the chosen stems for a region. `raw` is the cache layout: Int16 interleaved [vL vR dL dR bL bR] at `rate`.
 * "instruments" is the original minus the other three, so the four always sum back to the source.
 */
export function mixStemRegion(raw: Int16Array, rate: number, parts: StemPart[], startSec: number, durSec: number, original?: { sampleRate: number; channels: Float32Array[] }): { sampleRate: number; channels: Float32Array[] } | string {
  const frames = Math.floor(raw.length / 6);
  const a = Math.max(0, Math.round(startSec * rate)), b = Math.min(frames, Math.round((startSec + durSec) * rate)), n = b - a;
  if (n < rate * 0.02) return "The stems don't cover that region.";
  const L = new Float32Array(n), R = new Float32Array(n);
  for (const p of parts) {
    if (p === "instruments") continue;
    const c = STEM_CHANNEL[p];
    for (let i = 0; i < n; i++) { L[i] += raw[(a + i) * 6 + c]! * I16; R[i] += raw[(a + i) * 6 + c + 1]! * I16; }
  }
  if (parts.includes("instruments")) {
    if (!original || !original.channels.length) return "The original audio is needed for the instruments stem.";
    const ratio = original.sampleRate / rate;
    const conv = (ch: Float32Array) => (Math.abs(ratio - 1) < 1e-6 ? ch.slice(0, n) : resample(ch, ratio).slice(0, n));
    const oL = conv(original.channels[0]!), oR = conv(original.channels[Math.min(1, original.channels.length - 1)]!);
    for (let i = 0; i < n; i++) {
      const j = (a + i) * 6;
      L[i] += (oL[i] ?? 0) - (raw[j]! + raw[j + 2]! + raw[j + 4]!) * I16;
      R[i] += (oR[i] ?? 0) - (raw[j + 1]! + raw[j + 3]! + raw[j + 5]!) * I16;
    }
  }
  return { sampleRate: rate, channels: [L, R] };
}

export function partsLabel(parts: StemPart[] | undefined): string {
  if (!parts || !parts.length) return "Full mix";
  if (parts.length === 4) return "All stems";
  return parts.map((p) => p[0]!.toUpperCase() + p.slice(1)).join(" + ");
}

/** Build the sample for a captured region with its provenance. Never reuses the caller's buffers. */
export function captureToSample(pcm: { sampleRate: number; channels: Float32Array[] }, region: ResolvedRegion, meta: { title: string; deckLabel: string; bpm: number | null; key: string | null; parts?: StemPart[]; srcRef?: string | null }): SampleData | null {
  const what = partsLabel(meta.parts);
  const name = `${meta.title} · ${what} · ${region.beats ? `${Math.round(region.beats * 100) / 100} beats` : `${region.durSec.toFixed(1)} s`}`;
  const s = regionToSample(pcm, 0, region.durSec, { id: "cap", name, origin: `${meta.deckLabel} (source region, before faders and effects)`, bpm: meta.bpm });
  if (!s) return null;
  const info: SampleInfo = { captureKind: "source", stems: meta.parts && meta.parts.length && meta.parts.length < 4 ? [...meta.parts] : meta.parts?.length === 4 ? ["vocals", "drums", "bass", "instruments"] : undefined, key: meta.key, beats: region.beats, startSec: region.startSec, srcRef: meta.srcRef ?? null };
  return { ...s, info };
}
