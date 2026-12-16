import type { EventDoc, EventEnergyPlan, EventEnergyPoint, PreparationImpact, Stage } from "./types";

export interface ScheduledStage { stage: Stage; index: number; startMin: number; endMin: number; gapBeforeMin: number; overlapBeforeMin: number }

const clampEnergy = (n: number) => Math.max(1, Math.min(10, Number.isFinite(n) ? n : 5));
const clampX = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

export function normalizeEnergyPlan(plan: Partial<EventEnergyPlan> | null | undefined, now = Date.now()): EventEnergyPlan {
  const raw = Array.isArray(plan?.points) ? plan!.points : [];
  const points = raw.map((p, i) => ({ id: typeof p.id === "string" ? p.id : `ep_${i}`, x: clampX(Number(p.x)), energy: clampEnergy(Number(p.energy)) }))
    .sort((a, b) => a.x - b.x);
  if (!points.length) points.push({ id: "ep_start", x: 0, energy: 3 }, { id: "ep_end", x: 1, energy: 7 });
  if (points[0]!.x > 0) points.unshift({ id: "ep_start", x: 0, energy: points[0]!.energy });
  if (points.at(-1)!.x < 1) points.push({ id: "ep_end", x: 1, energy: points.at(-1)!.energy });
  return { points, updatedAt: Number(plan?.updatedAt) || now };
}

export function energyAt(plan: EventEnergyPlan, fraction: number): number {
  const pts = normalizeEnergyPlan(plan).points, x = clampX(fraction);
  const hi = pts.findIndex((p) => p.x >= x);
  if (hi <= 0) return pts[0]!.energy;
  const a = pts[hi - 1]!, b = pts[hi] ?? a, span = b.x - a.x;
  return span <= 0 ? b.energy : a.energy + ((x - a.x) / span) * (b.energy - a.energy);
}

export function schedule(event: Pick<EventDoc, "stages">): ScheduledStage[] {
  let cursor = 0;
  return event.stages.map((stage, index) => {
    const startMin = stage.startOffsetMin == null ? cursor : Math.max(0, stage.startOffsetMin);
    const gapBeforeMin = Math.max(0, startMin - cursor), overlapBeforeMin = Math.max(0, cursor - startMin);
    const endMin = startMin + Math.max(0, stage.minutes);
    cursor = endMin;
    return { stage, index, startMin, endMin, gapBeforeMin, overlapBeforeMin };
  });
}

export function inheritedEnergy(event: Pick<EventDoc, "stages" | "targetMinutes" | "energyPlan">, stageId: string): { min: number; target: number; max: number } {
  const rows = schedule(event), row = rows.find((x) => x.stage.id === stageId);
  const midpoint = row ? (row.startMin + row.endMin) / 2 : 0;
  const denominator = Math.max(1, event.targetMinutes, ...rows.map((x) => x.endMin));
  const target = clampEnergy(energyAt(event.energyPlan, midpoint / denominator));
  return { min: clampEnergy(Math.floor(target - 1)), target: Math.round(target * 10) / 10, max: clampEnergy(Math.ceil(target + 1)) };
}

export function effectiveEnergy(event: Pick<EventDoc, "stages" | "targetMinutes" | "energyPlan">, stage: Stage) {
  return stage.energyMode === "inherited" ? inheritedEnergy(event, stage.id) : stage.energy;
}

/** Planning-only projection used to decide whether editable preparation has become stale. */
function eventWideProjection(e: EventDoc) {
  return { targetMinutes: e.targetMinutes, restrictions: e.restrictions, pools: e.pools, mustPlay: e.mustPlay, doNotPlay: e.doNotPlay, energyPlan: e.energyPlan, repeatExceptions: e.repeatExceptions };
}
function stageProjection(s: Stage) {
  return { id: s.id, kind: s.kind, optional: s.optional, minutes: s.minutes, minMinutes: s.minMinutes, maxMinutes: s.maxMinutes, energy: s.energy, energyMode: s.energyMode, startOffsetMin: s.startOffsetMin, timingMode: s.timingMode, familyOnly: s.familyOnly, restrictions: s.restrictions, pools: s.pools, selected: s.selected, locked: s.locked, excluded: s.excluded, playlistId: s.playlistId, setProjectId: s.setProjectId };
}

export function preparationImpact(before: EventDoc, after: EventDoc, at = Date.now()): PreparationImpact | null {
  const reasons: string[] = [], stageIds = new Set<string>();
  if (JSON.stringify(eventWideProjection(before)) !== JSON.stringify(eventWideProjection(after))) {
    reasons.push("Event-wide planning objectives, constraints, sources or energy journey changed");
    after.stages.forEach((s) => stageIds.add(s.id));
  }
  const old = new Map(before.stages.map((s) => [s.id, s]));
  const next = new Map(after.stages.map((s) => [s.id, s]));
  for (const id of new Set([...old.keys(), ...next.keys()])) if (JSON.stringify(old.get(id) && stageProjection(old.get(id)!)) !== JSON.stringify(next.get(id) && stageProjection(next.get(id)!))) stageIds.add(id);
  if (before.stages.map((s) => s.id).join() !== after.stages.map((s) => s.id).join()) reasons.push("Stage order or membership changed");
  else if (stageIds.size && !reasons.length) reasons.push("Stage planning inputs changed");
  return stageIds.size || reasons.length ? { revision: before.planningRevision + 1, at, stageIds: [...stageIds], reasons } : null;
}

export function setEnergyPoint(points: EventEnergyPoint[], point: EventEnergyPoint): EventEnergyPoint[] {
  return normalizeEnergyPlan({ points: [...points.filter((p) => p.id !== point.id), point], updatedAt: Date.now() }).points;
}
