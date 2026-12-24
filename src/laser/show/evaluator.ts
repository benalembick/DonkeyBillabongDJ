/**
 * Pure show evaluator (LS3A), built on the pure effect evaluator. evaluateShow(show, seconds) → what the show asks for at that moment.
 * No history, no clocks, no rendering and no transmission: the same input gives the same output, and seeking equals playing.
 *
 * Overlap rules (deterministic, never silently merged):
 *  - Same lane: of the clips that cover the instant, the one with the LATEST start wins (ties: later array order). Others are "covered".
 *  - Across lanes: lanes with the same target are exclusive — the later lane wins entirely; parameters are never mixed between clips.
 *  - A blackout region (or a lane/clip blackout parameter) forces blackout.
 */
import { evaluateEffect, type EvalState } from "../effects/evaluator";
import { PARAM_IDS, type EffectDoc } from "../effects/model";
import type { Clip, ShowDoc } from "./model";
import { clipDurationSec, clipStartSec, secondsToBeat, showTempo } from "./timeline";

export interface ActiveClip { clipId: string; laneId: string; effectId: string; state: EvalState; covered: boolean }
export interface ShowEval {
  seconds: number;
  beat: number;
  bar: number;
  blackout: boolean;
  blackoutBy: "region" | "clip" | null;
  /** The state the (single) virtual laser should show; null when nothing is active. */
  primary: (EvalState & { clipId: string; laneId: string }) | null;
  active: ActiveClip[];
  /** Overlaps the author should resolve (covered clips, lanes competing for a target). */
  conflicts: string[];
  warnings: string[];
}

/** Effect for evaluation: the clip's snapshot with its per-clip overrides and loop applied. */
export function clipEffect(c: Clip): EffectDoc {
  const e = structuredClone(c.snapshot);
  for (const p of PARAM_IDS) if (c.overrides[p] !== undefined) e.base[p] = c.overrides[p];
  if (c.loop) e.timing.loop = c.loop;
  return e;
}

export function evaluateShow(show: ShowDoc, seconds: number): ShowEval {
  const t = showTempo(show);
  const beat = secondsToBeat(t, seconds);
  const conflicts: string[] = []; const warnings: string[] = [];
  const region = show.blackouts.some((b) => seconds >= b.start && seconds < b.end);
  const laneOrder = new Map(show.lanes.map((l, i) => [l.id, i]));
  const active: ActiveClip[] = [];
  const winners: { clip: Clip; state: EvalState; laneIdx: number; target: string }[] = [];
  for (const lane of show.lanes) {
    if (lane.muted) continue;
    const covering = show.clips.map((c, i) => ({ c, i })).filter(({ c }) => c.laneId === lane.id && !c.muted && seconds >= clipStartSec(t, c) - 1e-9 && seconds < clipStartSec(t, c) + clipDurationSec(t, c) - 1e-9);
    if (!covering.length) continue;
    covering.sort((a, b) => clipStartSec(t, a.c) - clipStartSec(t, b.c) || a.i - b.i);
    const win = covering[covering.length - 1];
    for (const { c } of covering) {
      const local = seconds - clipStartSec(t, c);
      const state = evaluateEffect(clipEffect(c), { seconds: local, beat: c.unit === "beats" ? beat - c.start : local * (t.bpm / 60), bpm: t.bpm });
      active.push({ clipId: c.id, laneId: lane.id, effectId: c.effectId, state, covered: c !== win.c });
      if (c === win.c) winners.push({ clip: c, state, laneIdx: laneOrder.get(lane.id) ?? 0, target: lane.target });
    }
    if (covering.length > 1) conflicts.push(`Lane "${lane.name}": ${covering.length} clips overlap here — the latest start wins`);
  }
  const byTarget = new Map<string, typeof winners>();
  for (const w of winners) byTarget.set(w.target, [...(byTarget.get(w.target) ?? []), w]);
  const finals: typeof winners = [];
  for (const [target, list] of byTarget) {
    list.sort((a, b) => a.laneIdx - b.laneIdx);
    if (list.length > 1) conflicts.push(`Lanes compete for "${target}" — the later lane wins; effects are not combined`);
    finals.push(list[list.length - 1]);
  }
  finals.sort((a, b) => a.laneIdx - b.laneIdx);
  const top = finals.length ? finals[finals.length - 1] : null;
  const clipBlackout = !!top && top.state.params.blackout === true;
  const blackout = region || clipBlackout;
  for (const a of active) for (const w of a.state.warnings) if (!warnings.includes(w)) warnings.push(w);
  const primary = top ? { ...top.state, params: { ...top.state.params, blackout: blackout || top.state.params.blackout }, clipId: top.clip.id, laneId: top.clip.laneId } : null;
  if (!primary && region) warnings.push("Blackout region");
  return { seconds, beat, bar: beat / 4, blackout, blackoutBy: region ? "region" : clipBlackout ? "clip" : null, primary, active, conflicts, warnings };
}

/** Total show length in seconds: the last clip/blackout end, or the associated track's duration. */
export function showDuration(show: ShowDoc): number {
  const t = showTempo(show);
  const ends = [...show.clips.map((c) => clipStartSec(t, c) + clipDurationSec(t, c)), ...show.blackouts.map((b) => b.end), show.track?.durationSec ?? 0];
  return Math.max(0, ...ends);
}
