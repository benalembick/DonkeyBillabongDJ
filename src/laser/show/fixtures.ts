/**
 * Per-fixture show evaluation (LS3B). Pure and deterministic, built on the same clip/effect evaluation as evaluateShow.
 *
 * For each patched fixture, every unmuted lane whose target reaches it is a candidate:
 *   "all" (specificity 0) < `group:<id>` containing the fixture (1) < `fixture:<id>` (2).
 * The highest specificity wins; at equal specificity the later lane wins. Effects are never merged between lanes.
 * Group "chase" delays member i by i × stepBeats (reversed order when `reverse`); `mirrorAlternate` mirrors every second member.
 * Blackout regions darken every fixture at the real (undelayed) time.
 */
import { evaluateEffect, type EvalState } from "../effects/evaluator";
import type { FixtureGroup, ShowDoc } from "./model";
import { clipEffect } from "./evaluator";
import { clipDurationSec, clipStartSec, secondsToBeat, showTempo } from "./timeline";

export type FixtureState = EvalState & { clipId: string; laneId: string };
export interface FixtureEval { fixtureId: string; state: FixtureState | null; blackout: boolean; via: "all" | "group" | "fixture" | null; groupId: string | null }

export const laneTargetOf = (t: string): { kind: "all" } | { kind: "group"; id: string } | { kind: "fixture"; id: string } =>
  t.startsWith("group:") ? { kind: "group", id: t.slice(6) } : t.startsWith("fixture:") ? { kind: "fixture", id: t.slice(8) } : { kind: "all" };

/** Position of a fixture in a group's play order (0-based), honouring `reverse`; -1 when not a member. */
export function groupIndex(g: FixtureGroup, fixtureId: string): number {
  const i = g.fixtureIds.indexOf(fixtureId);
  return i < 0 ? -1 : g.reverse ? g.fixtureIds.length - 1 - i : i;
}

export function evaluateShowFixtures(show: ShowDoc, seconds: number, fixtureIds: readonly string[]): Map<string, FixtureEval> {
  const t = showTempo(show);
  const region = show.blackouts.some((b) => seconds >= b.start && seconds < b.end);
  const groups = new Map(show.groups.map((g) => [g.id, g]));
  const out = new Map<string, FixtureEval>();
  for (const fid of fixtureIds) {
    let best = null as { spec: number; laneIdx: number; state: FixtureState; via: FixtureEval["via"]; groupId: string | null } | null;
    for (const [laneIdx, lane] of show.lanes.entries()) {
      if (lane.muted) continue;
      const tg = laneTargetOf(lane.target);
      let spec = 0; let offset = 0; let mirror = false; let groupId: string | null = null;
      if (tg.kind === "fixture") { if (tg.id !== fid) continue; spec = 2; }
      else if (tg.kind === "group") {
        const g = groups.get(tg.id); if (!g) continue;
        const idx = groupIndex(g, fid); if (idx < 0) continue;
        spec = 1; groupId = g.id;
        if (g.mode === "chase") offset = idx * g.stepBeats * 60 / t.bpm;
        mirror = g.mirrorAlternate && idx % 2 === 1;
      }
      const sh = seconds - offset;
      let c: (typeof show.clips)[number] | null = null;
      let ci = -1;
      for (const [i, k] of show.clips.entries()) {
        if (k.laneId !== lane.id || k.muted) continue;
        const a = clipStartSec(t, k);
        if (sh < a - 1e-9 || sh >= a + clipDurationSec(t, k) - 1e-9) continue;
        if (!c || a >= clipStartSec(t, c)) { c = k; ci = i; }
      }
      if (!c || ci < 0) continue;
      const beat = secondsToBeat(t, sh);
      const local = sh - clipStartSec(t, c);
      const st = evaluateEffect(clipEffect(c), { seconds: local, beat: c.unit === "beats" ? beat - c.start : local * (t.bpm / 60), bpm: t.bpm });
      const params = { ...st.params };
      if (mirror) { if (typeof params.posH === "number") params.posH = -params.posH; if (typeof params.rotation === "number") params.rotation = -params.rotation; }
      const cand = { spec, laneIdx, state: { ...st, params, clipId: c.id, laneId: lane.id } as FixtureState, via: (spec === 2 ? "fixture" : spec === 1 ? "group" : "all") as FixtureEval["via"], groupId };
      if (!best || spec > best.spec || (spec === best.spec && laneIdx > best.laneIdx)) best = cand;
    }
    const b = best;
    const clipBlackout = !!b && b.state.params.blackout === true;
    out.set(fid, { fixtureId: fid, state: b ? { ...b.state, params: { ...b.state.params, blackout: region || clipBlackout } } : null, blackout: region || clipBlackout, via: b?.via ?? null, groupId: b?.groupId ?? null });
  }
  return out;
}

/** Problems with the group/lane layout against the currently patched fixtures (for the compatibility report). */
export function groupProblems(show: ShowDoc, patched: readonly string[]): string[] {
  const have = new Set(patched);
  const out: string[] = [];
  for (const g of show.groups) {
    if (g.fixtureIds.length === 0) out.push(`Group "${g.name}" has no fixtures`);
    const missing = g.fixtureIds.filter((f) => !have.has(f));
    if (missing.length) out.push(`Group "${g.name}": ${missing.length} fixture(s) are not patched any more`);
  }
  const gids = new Set(show.groups.map((g) => g.id));
  for (const l of show.lanes) {
    const tg = laneTargetOf(l.target);
    if (tg.kind === "group" && !gids.has(tg.id)) out.push(`Lane "${l.name}" targets a group that no longer exists`);
    if (tg.kind === "fixture" && !have.has(tg.id)) out.push(`Lane "${l.name}" targets a fixture that is not patched`);
  }
  return out;
}
