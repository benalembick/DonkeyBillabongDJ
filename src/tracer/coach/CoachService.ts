/**
 * Track Tracer coach (T5) and reference set (T7). Keeps no project of its own: guide ticks, notes, milestones and the
 * reference set live in the production project (`project.guide`, `project.references`), edited through the studio port
 * as silent, non-undoable changes (Undo/Redo preserve them). The optional AI explanation is text-only, shown for review
 * and sent only when you press the button.
 */
import type { ProductionProject } from "../../production/types";
import type { StudioPort, TrackTracer } from "../TrackTracer";
import { planFromReference } from "../arrangement/plan";
import type { ArrangementPlan } from "../arrangement/types";
import { MAX_MILESTONES, MAX_NOTES, MAX_SET, defaultGuide, migrateGuide, migrateReferenceSet, type GuideState, type Level, type Milestone, type ReferenceRole, type ReferenceSet, type StepId, type StepStatus } from "./types";
import { GUIDE_STEPS } from "./workflow";
import { coachSuggestions, type Suggestion } from "./rules";
import { compareSummaries, dashboard, summarise, type Dashboard, type MilestoneDiffRow } from "./dashboard";
import { AI_SYSTEM, buildAiPayload, type AiPayload } from "./ai";
import { compositePlan, planFromSet, referenceMetrics, setRole as assignRole, type CompositeReport, type RefMetrics } from "../refs/refset";
import type { ReferenceDoc } from "../types";

export interface AiPort { status(): { ok: boolean; reason?: string; label: string; remote: boolean; simulated?: boolean }; complete(system: string, user: string, signal?: AbortSignal): Promise<string> }
export interface CoachDeps { tracer: TrackTracer; studio: StudioPort; ai?: AiPort }
export interface CoachState { aiBusy: boolean; aiPayload: (AiPayload & { provider: string; remote: boolean }) | null; aiReply: string | null; aiError: string | null }

export class CoachService {
  private state: CoachState = { aiBusy: false, aiPayload: null, aiReply: null, aiError: null };
  private listeners = new Set<(s: CoachState) => void>(); private abort: AbortController | null = null;
  private cachedRaw: unknown = undefined; private cachedGuide: GuideState = defaultGuide();
  constructor(private d: CoachDeps) {}
  subscribe = (l: (s: CoachState) => void): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getState = (): CoachState => this.state;
  private set(p: Partial<CoachState>): void { this.state = { ...this.state, ...p }; for (const l of this.listeners) l(this.state); }

  private project(): ProductionProject { const p = this.d.studio.getState().project; if (!p.markers || !p.tracks || !p.timeSignature) throw new Error("The production project is not available"); return p as ProductionProject; }
  // ───────────── guide state ─────────────
  /** The project's guide, validated (memoised on the stored object so React can compare it). */
  guide(): GuideState { const raw = (this.d.studio.getState().project as { guide?: unknown }).guide; if (raw !== this.cachedRaw) { this.cachedRaw = raw; this.cachedGuide = raw ? migrateGuide(raw) : defaultGuide(); } return this.cachedGuide; }
  private edit(change: (g: GuideState) => void, message: string): void {
    this.d.studio.editProject((p) => { const g = p.guide ? migrateGuide(p.guide) : defaultGuide(); change(g); p.guide = g; return p; }, message, false);
  }
  setLevel(level: Level): void { this.edit((g) => { g.level = level; }, "Coach level changed"); }
  setItem(step: StepId, item: string, done: boolean): void { this.edit((g) => { const s = g.steps[step] ?? { status: "todo" as StepStatus, items: {} }; if (done) s.items[item] = true; else delete s.items[item]; if (s.status === "done" && !done) s.status = "todo"; g.steps[step] = s; }, done ? "Guide item done" : "Guide item reopened"); }
  setStepStatus(step: StepId, status: StepStatus): void { this.edit((g) => { const s = g.steps[step] ?? { status: "todo" as StepStatus, items: {} }; s.status = status; if (status === "done") for (const i of GUIDE_STEPS.find((x) => x.id === step)!.items) s.items[i.id] = true; g.steps[step] = s; }, `Step ${status === "todo" ? "reopened" : status}`); }
  resetStep(step: StepId): void { this.edit((g) => { delete g.steps[step]; }, "Step reset"); }
  addNote(text: string, section: string | null = null): void { const t = text.trim(); if (!t) return; this.edit((g) => { g.notes = [{ id: `note_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: t.slice(0, 2000), section, at: Date.now() }, ...g.notes].slice(0, MAX_NOTES); }, "Note added"); }
  removeNote(id: string): void { this.edit((g) => { g.notes = g.notes.filter((n) => n.id !== id); }, "Note removed"); }
  dismiss(id: string): void { this.edit((g) => { if (!g.dismissed.includes(id)) g.dismissed = [...g.dismissed, id].slice(-400); }, "Suggestion dismissed"); }
  restoreSuggestions(): void { this.edit((g) => { g.dismissed = []; }, "Suggestions restored"); }
  /** Your own task in a section of the arrangement plan. */
  addPlanTask(markerId: string, text: string): void { const t = text.trim(); if (!t) return; this.d.studio.editProject((p) => { const s = p.plan?.sections.find((x) => x.markerId === markerId); if (!s) throw new Error("Create an arrangement first — tasks belong to its sections"); if (s.tasks.length >= 40) throw new Error("That section has enough tasks"); s.tasks.push({ id: `task_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: t.slice(0, 200), done: false }); return p; }, "Task added", false); }
  removePlanTask(markerId: string, taskId: string): void { this.d.studio.editProject((p) => { const s = p.plan?.sections.find((x) => x.markerId === markerId); if (s) s.tasks = s.tasks.filter((t) => t.id !== taskId); return p; }, "Task removed", false); }

  // ───────────── coach ─────────────
  plan(): ArrangementPlan | null { const d = this.d.tracer.getState().doc; return d ? planFromReference(d, { includeSuggested: true }) : null; }
  suggestions(level?: Level): Suggestion[] { return coachSuggestions({ level: level ?? this.guide().level, doc: this.d.tracer.getState().doc, plan: this.plan(), project: this.project() }); }
  dashboard(): Dashboard { return dashboard(this.project(), this.guide()); }

  // ───────────── milestones ─────────────
  saveMilestone(name: string): Milestone { const m: Milestone = { id: `ms_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: name.trim().slice(0, 80) || "Milestone", at: Date.now(), summary: summarise(this.project(), this.guide()) }; this.edit((g) => { g.milestones = [m, ...g.milestones].slice(0, MAX_MILESTONES); }, "Milestone saved"); return m; }
  deleteMilestone(id: string): void { this.edit((g) => { g.milestones = g.milestones.filter((m) => m.id !== id); }, "Milestone deleted"); }
  compareMilestone(id: string, other?: string): MilestoneDiffRow[] { const g = this.guide(); const a = g.milestones.find((m) => m.id === id); if (!a) return []; const b = other ? g.milestones.find((m) => m.id === other)?.summary : summarise(this.project(), g); return b ? compareSummaries(a.summary, b) : []; }

  // ───────────── reference set (T7) ─────────────
  referenceSet(): ReferenceSet { return migrateReferenceSet((this.d.studio.getState().project as { references?: unknown }).references) ?? { items: [] }; }
  private editSet(change: (s: ReferenceSet) => ReferenceSet, message: string): void { this.d.studio.editProject((p) => { const cur = migrateReferenceSet(p.references) ?? { items: [] }; const next = change(cur); if (next.items.length) p.references = next; else delete p.references; return p; }, message, false); }
  /** Adds the open reference to this production's set. */
  addCurrentToSet(): void {
    const d = this.d.tracer.getState().doc; if (!d) throw new Error("Open a reference first"); const set = this.referenceSet(); if (set.items.some((i) => i.docId === d.id)) throw new Error("That reference is already in the set"); if (set.items.length >= MAX_SET) throw new Error(`A set holds up to ${MAX_SET} references`);
    this.editSet((s) => ({ items: [...s.items, { docId: d.id, hash: d.hash, ref: d.ref, title: d.title, artist: d.artist, role: s.items.length ? "other" : "primary", addedAt: Date.now() }] }), "Reference added to the set");
  }
  removeFromSet(docId: string): void { this.editSet((s) => ({ items: s.items.filter((i) => i.docId !== docId) }), "Reference removed from the set"); }
  setRole(docId: string, role: ReferenceRole): void { this.editSet((s) => assignRole(s, docId, role), "Reference role changed"); }
  /** Opens a reference from the set as the one being traced (its audio is read from the library again). */
  async openFromSet(docId: string): Promise<void> { const i = this.referenceSet().items.find((x) => x.docId === docId); if (!i) return; await this.d.tracer.open({ ref: i.ref, trackId: i.hash || undefined, title: i.title, artist: i.artist }); }
  setDocs(): Map<string, ReferenceDoc> { const m = new Map<string, ReferenceDoc>(); for (const i of this.referenceSet().items) { const d = this.d.tracer.savedReference(i.docId); if (d) m.set(i.docId, d); } return m; }
  /** Per-reference numbers for the comparison view; references whose saved map is missing are listed as unavailable. */
  setMetrics(includeSuggested = true): { item: ReferenceSet["items"][number]; metrics: RefMetrics | null }[] { const docs = this.setDocs(); return this.referenceSet().items.map((item) => ({ item, metrics: docs.has(item.docId) ? referenceMetrics(docs.get(item.docId)!, includeSuggested) : null })); }
  composite(includeSuggested = true): { plan: ArrangementPlan; report: CompositeReport } | null { const docs = this.setDocs(); return compositePlan(this.referenceSet().items.flatMap((i) => docs.has(i.docId) ? [{ title: i.title, plan: planFromReference(docs.get(i.docId)!, { includeSuggested }) }] : [])); }
  /** The plan to build from when a set exists (arrangement reference's structure, energy reference's shape). */
  setPlan(includeSuggested = true): ArrangementPlan | null { return planFromSet(this.setDocs(), this.referenceSet(), includeSuggested); }

  // ───────────── optional AI explanation ─────────────
  aiStatus(): { available: boolean; reason?: string; label: string; remote: boolean } { const s = this.d.ai?.status(); return s ? { available: s.ok, reason: s.reason, label: s.label, remote: s.remote } : { available: false, reason: "AI is not available in this build.", label: "None", remote: false }; }
  /** Builds exactly what would be sent. Nothing is sent until `sendAi`. */
  prepareAi(question: string): void {
    const s = this.d.ai?.status(); if (!s) { this.set({ aiError: "AI is not available in this build." }); return; }
    const level = this.guide().level; const payload = buildAiPayload(level, this.plan(), this.project(), this.suggestions(level).filter((x) => !this.guide().dismissed.includes(x.id)), question);
    this.set({ aiPayload: { ...payload, provider: s.label, remote: s.remote }, aiReply: null, aiError: null });
  }
  async sendAi(): Promise<void> {
    const ai = this.d.ai, p = this.state.aiPayload; if (!ai || !p || this.state.aiBusy) return;
    const s = ai.status(); if (!s.ok) { this.set({ aiError: s.reason ?? "AI is not available." }); return; }
    const ctl = new AbortController(); this.abort = ctl; this.set({ aiBusy: true, aiError: null });
    try { const text = await ai.complete(AI_SYSTEM, p.user, ctl.signal); if (!ctl.signal.aborted) this.set({ aiReply: text.trim().slice(0, 4000) }); }
    catch (e) { if (!ctl.signal.aborted) this.set({ aiError: e instanceof Error ? e.message : String(e) }); }
    finally { this.abort = null; this.set({ aiBusy: false }); }
  }
  cancelAi(): void { this.abort?.abort(); this.abort = null; this.set({ aiBusy: false }); }
  clearAi(): void { this.cancelAi(); this.set({ aiPayload: null, aiReply: null, aiError: null }); }
}
