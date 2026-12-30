/** Pure timeline maths and clip operations (LS3A). Constant tempo, 4/4 — the same limits as the rest of the app. */
import type { EffectDoc } from "../effects/model";
import { BEATS_PER_UNIT } from "../effects/model";
import { migrateClip, type Clip, type ShowDoc, type SnapMode } from "./model";

export interface Tempo { bpm: number; firstBeat: number }
export const secondsPerBeat = (t: Tempo): number => 60 / t.bpm;
export const beatToSeconds = (t: Tempo, beat: number): number => t.firstBeat + beat * secondsPerBeat(t);
export const secondsToBeat = (t: Tempo, sec: number): number => (sec - t.firstBeat) / secondsPerBeat(t);
export const clipStartSec = (t: Tempo, c: Pick<Clip, "unit" | "start">): number => (c.unit === "beats" ? beatToSeconds(t, c.start) : c.start);
export const clipDurationSec = (t: Tempo, c: Pick<Clip, "unit" | "duration">): number => (c.unit === "beats" ? c.duration * secondsPerBeat(t) : c.duration);
export const clipEndSec = (t: Tempo, c: Clip): number => clipStartSec(t, c) + clipDurationSec(t, c);
export const showTempo = (s: ShowDoc): Tempo => ({ bpm: s.tempo.bpm, firstBeat: s.tempo.firstBeat });

/** Snap a time (seconds) to the show's grid. */
export function snapSeconds(t: Tempo, mode: SnapMode, timeStep: number, sec: number): number {
  if (mode === "off") return sec;
  if (mode === "time") return Math.round(sec / timeStep) * timeStep;
  const beat = secondsToBeat(t, sec);
  const step = mode === "bar" ? 4 : 1;
  return beatToSeconds(t, Math.round(beat / step) * step);
}

/** The natural length of an effect in beats (null for time-based effects) — used when dropping from the library. */
export function effectBeats(e: EffectDoc): number | null { const per = BEATS_PER_UNIT[e.timing.mode]; return per === null ? null : e.timing.duration * per; }

export interface Overlap { laneId: string; a: string; b: string }
/** Clips on the SAME lane that overlap in time. Resolution is deterministic (latest start wins; ties: later array order) — see evaluator. */
export function findOverlaps(show: ShowDoc): Overlap[] {
  const t = showTempo(show); const out: Overlap[] = [];
  for (const lane of show.lanes) {
    const cs = show.clips.filter((c) => c.laneId === lane.id).map((c) => ({ id: c.id, a: clipStartSec(t, c), b: clipEndSec(t, c) })).sort((x, y) => x.a - y.a);
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length && cs[j].a < cs[i].b - 1e-9; j++) out.push({ laneId: lane.id, a: cs[i].id, b: cs[j].id });
  }
  return out;
}

let counter = 0;
const uid = (p: string, now: number) => `${p}${now.toString(36)}${(++counter).toString(36)}`;

export function makeClip(show: ShowDoc, effect: EffectDoc, laneId: string, startSec: number, opts: { durationSec?: number; now?: number; unit?: "time" | "beats" } = {}): Clip {
  const t = showTempo(show);
  const beats = effectBeats(effect);
  const unit = opts.unit ?? (beats === null ? "time" : "beats");
  const durSec = opts.durationSec ?? (beats !== null ? beats * secondsPerBeat(t) : effect.timing.duration);
  return { id: uid("c", opts.now ?? Date.now()), laneId, effectId: effect.id, effectRevision: effect.revision, snapshot: structuredClone(effect), unit, start: unit === "beats" ? secondsToBeat(t, startSec) : startSec, duration: unit === "beats" ? durSec / secondsPerBeat(t) : durSec, overrides: {}, loop: null, muted: false, label: "" };
}
export const withClip = (show: ShowDoc, clip: Clip): ShowDoc => ({ ...show, clips: [...show.clips, clip] });
export const removeClips = (show: ShowDoc, ids: string[]): ShowDoc => ({ ...show, clips: show.clips.filter((c) => !ids.includes(c.id)) });
export function moveClip(show: ShowDoc, id: string, startSec: number, laneId?: string): ShowDoc {
  const t = showTempo(show);
  return { ...show, clips: show.clips.map((c) => (c.id === id ? { ...c, laneId: laneId ?? c.laneId, start: Math.max(0, c.unit === "beats" ? secondsToBeat(t, Math.max(0, startSec)) : Math.max(0, startSec)) } : c)) };
}
/** Resize by setting the clip's end (seconds). Minimum length 1/16 beat. */
export function resizeClip(show: ShowDoc, id: string, endSec: number): ShowDoc {
  const t = showTempo(show);
  return { ...show, clips: show.clips.map((c) => { if (c.id !== id) return c; const st = clipStartSec(t, c); const durSec = Math.max(secondsPerBeat(t) / 16, endSec - st); return { ...c, duration: c.unit === "beats" ? durSec / secondsPerBeat(t) : durSec }; }) };
}
export function duplicateClips(show: ShowDoc, ids: string[], offsetSec: number, now = Date.now()): { show: ShowDoc; created: string[] } {
  const t = showTempo(show); const created: string[] = [];
  const copies = show.clips.filter((c) => ids.includes(c.id)).map((c) => { const k = { ...structuredClone(c), id: uid("c", now) }; k.start = Math.max(0, k.unit === "beats" ? secondsToBeat(t, clipStartSec(t, c) + offsetSec) : c.start + offsetSec); created.push(k.id); return k; });
  return { show: { ...show, clips: [...show.clips, ...copies] }, created };
}
/** Clipboard payload for copy/paste (JSON text, so it also works between shows). */
export const copyClips = (show: ShowDoc, ids: string[]): string => JSON.stringify({ format: "dbdj-laser-clips", clips: show.clips.filter((c) => ids.includes(c.id)) });
export function pasteClips(show: ShowDoc, text: string, atSec: number, laneId: string, now = Date.now()): { show: ShowDoc; created: string[] } | null {
  let p: { format?: string; clips?: unknown };
  try { p = JSON.parse(text); } catch { return null; }
  if (p?.format !== "dbdj-laser-clips" || !Array.isArray(p.clips) || !p.clips.length) return null;
  const t = showTempo(show);
  const src = (p.clips as unknown[]).map((c, i) => migrateClip(c, i)).filter((c): c is Clip => !!c);
  if (!src.length) return null;
  const first = Math.min(...src.map((c) => clipStartSec(t, c)));
  const created: string[] = [];
  const copies = src.map((c) => { const k = { ...structuredClone(c), id: uid("c", now), laneId }; const s = Math.max(0, atSec + (clipStartSec(t, c) - first)); k.start = k.unit === "beats" ? secondsToBeat(t, s) : s; created.push(k.id); return k; });
  return { show: { ...show, clips: [...show.clips, ...copies] }, created };
}
