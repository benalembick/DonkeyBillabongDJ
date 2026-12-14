/** Energy-journey maths and pure stage edits. Everything here is a pure function of the stage list so the UI, tests and AI proposals share it. */
import { stageFrom, clampE, type StageSpec } from "./templates";
import { newId, type Stage } from "./types";

export interface Segment { stage: Stage; startMin: number; endMin: number; index: number }
export function layout(stages: readonly Stage[]): Segment[] {
  let t = 0; return stages.map((stage, index) => { const s: Segment = { stage, startMin: t, endMin: t + stage.minutes, index }; t += stage.minutes; return s; });
}
export const totalMinutes = (stages: readonly Stage[]) => stages.reduce((n, s) => n + s.minutes, 0);
export const musicMinutes = (stages: readonly Stage[]) => stages.filter((s) => s.kind === "music").reduce((n, s) => n + s.minutes, 0);
export const segmentAt = (stages: readonly Stage[], minute: number) => layout(stages).find((s) => minute >= s.startMin && minute < s.endMin) ?? null;
/** Planned target energy at an elapsed minute (non-music stages hold the previous target so the line doesn't dive to 1 for an announcement). */
export function targetAt(stages: readonly Stage[], minute: number): number | null {
  let last: number | null = null;
  for (const s of layout(stages)) { if (s.stage.kind === "music") last = s.stage.energy.target; if (minute >= s.startMin && minute < s.endMin) return s.stage.kind === "music" ? s.stage.energy.target : last; }
  return last;
}
export function clock(start: string, addMin: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(start); if (!m) return "";
  const t = (+m[1]! * 60 + +m[2]! + Math.round(addMin)) % 1440; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Energy values: clamped to 1–10 and kept ordered (min ≤ target ≤ max). `changed` says which field the user touched so the others yield to it. */
export function normaliseEnergy(e: { min: number; target: number; max: number }, changed: "min" | "target" | "max" = "target") {
  let { min, target, max } = { min: clampE(e.min), target: clampE(e.target), max: clampE(e.max) };
  if (changed === "min") { max = Math.max(max, min); target = Math.min(max, Math.max(min, target)); }
  else if (changed === "max") { min = Math.min(min, max); target = Math.min(max, Math.max(min, target)); }
  else { min = Math.min(min, target); max = Math.max(max, target); }
  return { min, target, max };
}
export function patchStage(stages: Stage[], id: string, patch: Partial<Stage>): Stage[] {
  return stages.map((s) => {
    if (s.id !== id) return s;
    const n = { ...s, ...patch };
    n.minutes = Math.max(0, Math.round(Number.isFinite(n.minutes) ? n.minutes : s.minutes));
    if (patch.energy) n.energy = normaliseEnergy(patch.energy);
    return n;
  });
}
export function setEnergy(stages: Stage[], id: string, field: "min" | "target" | "max", value: number): Stage[] {
  return stages.map((s) => (s.id === id ? { ...s, energy: normaliseEnergy({ ...s.energy, [field]: value }, field) } : s));
}
export function moveStage(stages: Stage[], from: number, to: number): Stage[] {
  if (from === to || from < 0 || from >= stages.length) return stages;
  const a = stages.slice(); const [s] = a.splice(from, 1); a.splice(Math.min(Math.max(0, to), a.length), 0, s!); return a;
}
/** Move the boundary after stage `i` by `delta` minutes: stage i grows, stage i+1 shrinks (total unchanged). Neither goes below 0. */
export function moveBoundary(stages: Stage[], i: number, delta: number): Stage[] {
  const a = stages[i], b = stages[i + 1]; if (!a || !b) return stages;
  const d = Math.max(-a.minutes, Math.min(b.minutes, Math.round(delta)));
  return stages.map((s, k) => (k === i ? { ...s, minutes: s.minutes + d } : k === i + 1 ? { ...s, minutes: s.minutes - d } : s));
}
export function duplicateStage(stages: Stage[], id: string): Stage[] {
  const i = stages.findIndex((s) => s.id === id); if (i < 0) return stages;
  const src = stages[i]!;
  const copy: Stage = { ...structuredClone(src), id: newId("stg"), name: `${src.name} (copy)`, playlistId: null, setProjectId: null, pools: src.pools.map((p) => ({ ...structuredClone(p), id: newId("pool") })) };
  const a = stages.slice(); a.splice(i + 1, 0, copy); return a;
}
export const removeStage = (stages: Stage[], id: string) => stages.filter((s) => s.id !== id);
export const addStage = (stages: Stage[], spec: Partial<StageSpec> & { name: string }, at: number = stages.length): Stage[] => { const a = stages.slice(); a.splice(Math.min(at, a.length), 0, stageFrom(spec)); return a; };
/** Recovery and extra-peak helpers (the journey need not rise continuously). */
export const recoveryStage = (): Partial<StageSpec> & { name: string } => ({ name: "Energy Recovery", minutes: 15, min: 4, target: 5, max: 6, color: "#4aa3df", icon: "≈" });
export const peakStage = (): Partial<StageSpec> & { name: string } => ({ name: "Second Peak", minutes: 20, min: 8, target: 9, max: 10, color: "#ff5d73", icon: "🔥" });
/** Scale all stage lengths so the journey totals `target` minutes (rounding drift goes to the longest stage). */
export function fitToDuration(stages: Stage[], target: number): Stage[] {
  const total = totalMinutes(stages); if (!total || target <= 0) return stages;
  const out = stages.map((s) => ({ ...s, minutes: Math.round((s.minutes * target) / total) }));
  const drift = target - totalMinutes(out); if (drift) { const i = out.reduce((b, s, k) => (s.minutes > out[b]!.minutes ? k : b), 0); out[i] = { ...out[i]!, minutes: out[i]!.minutes + drift }; }
  return out;
}
export function stageIssues(s: Stage): string[] {
  const out: string[] = [];
  if (s.minMinutes != null && s.minutes < s.minMinutes) out.push(`Shorter than its minimum (${s.minMinutes} min)`);
  if (s.maxMinutes != null && s.minutes > s.maxMinutes) out.push(`Longer than its maximum (${s.maxMinutes} min)`);
  return out;
}
