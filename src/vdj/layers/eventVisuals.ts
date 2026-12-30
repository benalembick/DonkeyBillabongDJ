/**
 * Event Set ↔ VDJ visuals (WP7, limited integration). Assigns a scene or playlist to an event stage and lets the operator prepare or take it
 * when moving between stages, with a manual-override switch and "return to automation". It only READS Event Execution Plans (they stay
 * immutable), stores its own mapping, never starts anything by itself, and never touches lighting or lasers. There is no live stage clock to hook
 * into yet, so stage changes are operator-approved (Next / Previous stage).
 */
import { ID_RE } from "./types";

export const EVENT_VISUALS_KEY = "dbdj.vml.eventvisuals.v1";
export type StageVisualKind = "scene" | "playlist";
export interface StageVisual { kind: StageVisualKind; ref: string }
export type VisualMap = Record<string, Record<string, StageVisual>>;
export interface PlanView { id: string; eventId?: string; eventName: string; version: number; status: string; stages: { stageId: string; name: string; order: number }[] }
export interface VisualsTarget {
  prepareScene(id: string): void; preparePlaylist(id: string): void; takePrepared(): void;
  sceneExists(id: string): boolean; playlistExists(id: string): boolean;
  /** Live blackout state: a stage change may prepare a visual under blackout but never takes it, and never releases blackout. */
  blackoutActive?(): boolean;
}
export type FollowMode = "off" | "prepare" | "take";
const MAX_PLANS = 50, MAX_STAGES = 60;
export function sanitiseMap(x: unknown): VisualMap {
  const out: VisualMap = {}; if (!x || typeof x !== "object" || Array.isArray(x)) return out;
  for (const [pid, stages] of Object.entries(x as Record<string, unknown>).slice(0, MAX_PLANS)) {
    if (!ID_RE.test(pid) || !stages || typeof stages !== "object") continue;
    const m: Record<string, StageVisual> = {};
    for (const [sid, v] of Object.entries(stages as Record<string, unknown>).slice(0, MAX_STAGES)) {
      const o = v as { kind?: unknown; ref?: unknown };
      if (ID_RE.test(sid) && o && (o.kind === "scene" || o.kind === "playlist") && typeof o.ref === "string" && ID_RE.test(o.ref)) m[sid] = { kind: o.kind, ref: o.ref };
    }
    out[pid] = m;
  }
  return out;
}

export interface EventVisualsState { follow: FollowMode; followedStage: string | null; planId: string | null; stageIndex: number; override: boolean; active: { planId: string; stageId: string } | null; message: string | null; map: VisualMap }

export class EventVisuals {
  private map: VisualMap; private planId: string | null = null; private idx = 0; private override = false; private active: EventVisualsState["active"] = null; private message: string | null = null;
  private ls = new Set<() => void>(); private cache: EventVisualsState | null = null; private follow: FollowMode = "off"; private followed: string | null = null;
  constructor(private target: VisualsTarget, private plans: () => PlanView[], private storage: Pick<Storage, "getItem" | "setItem"> | null = (() => { try { return localStorage; } catch { return null; } })()) {
    try { this.map = sanitiseMap(JSON.parse(this.storage?.getItem(EVENT_VISUALS_KEY) ?? "{}")); } catch { this.map = {}; }
  }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  private emit() { this.cache = null; this.ls.forEach((l) => l()); }
  getState = (): EventVisualsState => this.cache ??= { follow: this.follow, followedStage: this.followed, planId: this.planId, stageIndex: this.idx, override: this.override, active: this.active, message: this.message, map: this.map };
  private persist() { try { this.storage?.setItem(EVENT_VISUALS_KEY, JSON.stringify(this.map)); } catch { /* still live */ } }
  listPlans(): PlanView[] { return this.plans(); }
  private plan(): PlanView | null { return this.plans().find((p) => p.id === this.planId) ?? null; }
  selectPlan(id: string | null): void { this.planId = id; this.idx = 0; this.active = null; this.message = null; this.emit(); }
  assign(planId: string, stageId: string, v: StageVisual | null): void {
    const m = { ...(this.map[planId] ?? {}) }; if (v) m[stageId] = v; else delete m[stageId];
    this.map = sanitiseMap({ ...this.map, [planId]: m }); this.persist(); this.emit();
  }
  assignment(planId: string, stageId: string): StageVisual | null { return this.map[planId]?.[stageId] ?? null; }
  /** Why a stage's visual can't be shown ("" = fine, null = nothing assigned). */
  check(v: StageVisual | null): string | null { if (!v) return null; return (v.kind === "scene" ? this.target.sceneExists(v.ref) : this.target.playlistExists(v.ref)) ? "" : "The assigned visual no longer exists."; }
  /** Prepare (audience unchanged) or take (on air) the visual assigned to a stage. Blocked while the manual override is on. */
  activate(stageId: string, mode: "prepare" | "take"): boolean {
    const p = this.plan(); if (!p) return false;
    if (this.override) { this.message = "Manual override is on — turn it off to let stage visuals run."; this.emit(); return false; }
    const v = this.assignment(p.id, stageId); if (!v) { this.message = "No visual is assigned to that stage."; this.emit(); return false; }
    const bad = this.check(v); if (bad) { this.message = bad; this.emit(); return false; }
    if (v.kind === "scene") this.target.prepareScene(v.ref); else this.target.preparePlaylist(v.ref);
    if (mode === "take") this.target.takePrepared();
    this.active = { planId: p.id, stageId }; this.message = null; this.emit(); return true;
  }
  /** Move the stage pointer (operator-approved stage change) and prepare that stage's visual; it goes on air only with TAKE, or when `take` is set. */
  step(delta: 1 | -1, take = false): void {
    const p = this.plan(); if (!p || !p.stages.length) return;
    this.idx = Math.max(0, Math.min(p.stages.length - 1, this.idx + delta));
    this.activate(p.stages[this.idx].stageId, take ? "take" : "prepare"); this.emit();
  }
  setStage(i: number): void { this.idx = Math.max(0, i); this.emit(); }
  setOverride(on: boolean): void {
    this.override = on; this.message = on ? "Manual control: stage visuals won’t change anything until you return to automation." : null; this.emit();
  }
  /** How visuals follow the authoritative live-session stage clock: off (operator buttons only), prepare (into Next) or take (on air). Default off. */
  setFollow(m: FollowMode): void { this.follow = m === "prepare" || m === "take" ? m : "off"; this.followed = null; this.message = this.follow === "off" ? null : `Following the event stage clock (${this.follow === "take" ? "on air" : "prepare only"}). Blackout is never released and manual override always wins.`; this.emit(); }
  /**
   * Called when the live session's stage changes (the app wires this to the LiveService clock — this class never runs its own timer).
   * No-op when following is off, a manual override is on, the stage didn't change, or nothing is assigned. Never takes under blackout.
   */
  onStageClock(eventId: string | null, stageId: string | null): boolean {
    if (this.follow === "off" || !stageId || stageId === this.followed) return false;
    const plan = this.plans().filter((p) => p.eventId === eventId).sort((a, b) => b.version - a.version)[0]; if (!plan) return false;
    this.followed = stageId;
    if (this.override) { this.message = "Stage changed, but manual override is on — visuals were left alone."; this.emit(); return false; }
    const i = plan.stages.findIndex((s) => s.stageId === stageId); if (i < 0) return false;
    this.planId = plan.id; this.idx = i;
    const take = this.follow === "take" && !this.target.blackoutActive?.();
    const ok = this.activate(stageId, take ? "take" : "prepare");
    if (this.follow === "take" && !take && ok) this.message = "Stage changed under blackout: the visual was prepared but not taken.";
    this.emit(); return ok;
  }
  /** Leave manual override and re-apply the current stage's visual (prepared, not taken). */
  returnToAutomation(): void { this.override = false; const p = this.plan(); if (p?.stages[this.idx]) this.activate(p.stages[this.idx].stageId, "prepare"); this.emit(); }
}
