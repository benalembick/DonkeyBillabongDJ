/**
 * Projection Mapping editor state: the working project, selection, undo/redo, saved projects and the output toggles.
 * One instance for the app's lifetime, so leaving the workspace and coming back loses nothing. Output toggles are never persisted.
 */
import { DEMOS } from "./demos";
import { bounds, MAX_SURFACES, newId, newProject, sanitiseProject, translate, type MappingProject, type Reference, type Surface } from "./model";

export const PROJECTS_KEY = "dbdj.mapping.projects", DRAFT_KEY = "dbdj.mapping.draft", SAVED_AT_KEY = "dbdj.mapping.savedAt";
const HISTORY = 100;
export type Tool = "transform" | "points" | "draw" | "photo";
export type Mode = "output" | "input";
export type Align = "left" | "centre" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y";
export interface MappingState {
  project: MappingProject; selection: string[]; tool: Tool; mode: Mode; snap: boolean; blackout: boolean; frozen: boolean; overlays: boolean; fps: 15 | 30;
  dirty: boolean; canUndo: boolean; canRedo: boolean; saved: { id: string; name: string; at: number | null }[]; message: string;
}
export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void }

export class MappingStore {
  private state: MappingState;
  private past: MappingProject[] = [];
  private future: MappingProject[] = [];
  private gesture: MappingProject | null = null;
  private listeners = new Set<() => void>();
  private clipboard: Surface[] = [];
  private draftTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private storage: KeyValue | null = typeof localStorage === "undefined" ? null : localStorage) {
    const draft = this.read(DRAFT_KEY) as { project?: unknown; dirty?: boolean } | null;
    const project = sanitiseProject(draft?.project) ?? DEMOS[0]!.build();
    this.state = { project, selection: [], tool: "transform", mode: "output", snap: true, blackout: false, frozen: false, overlays: true, fps: 30, dirty: draft?.dirty === true, canUndo: false, canRedo: false, saved: this.savedList(), message: "" };
  }
  getState = (): MappingState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<MappingState>): void { this.state = { ...this.state, ...patch }; for (const l of this.listeners) l(); }
  private read(key: string): unknown { try { return JSON.parse(this.storage?.getItem(key) ?? "null"); } catch { return null; } }
  private write(key: string, v: unknown): boolean { try { this.storage?.setItem(key, JSON.stringify(v)); return !!this.storage; } catch { return false; } }
  /** Saved projects, most recently saved first. */
  savedProjects(): MappingProject[] { const at = this.savedAt(); return this.library().sort((a, b) => (at[b.id] ?? 0) - (at[a.id] ?? 0)); }
  private savedAt(): Record<string, number> { const v = this.read(SAVED_AT_KEY); return v && typeof v === "object" ? (v as Record<string, number>) : {}; }
  private stamp(id: string): void { this.write(SAVED_AT_KEY, { ...this.savedAt(), [id]: Date.now() }); }
  private library(): MappingProject[] { const v = this.read(PROJECTS_KEY); return Array.isArray(v) ? v.map(sanitiseProject).filter((p): p is MappingProject => !!p) : []; }
  private savedList() { const at = this.savedAt(); return this.library().map((p) => ({ id: p.id, name: p.name, at: at[p.id] ?? null })); }
  private scheduleDraft(): void {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.flush(), 400);
  }
  flush(): void { if (this.draftTimer) clearTimeout(this.draftTimer); this.draftTimer = null; this.write(DRAFT_KEY, { project: this.state.project, dirty: this.state.dirty }); }

  private apply(project: MappingProject, extra: Partial<MappingState> = {}): void {
    const ids = new Set(project.surfaces.map((s) => s.id));
    this.set({ project, selection: (extra.selection ?? this.state.selection).filter((i) => ids.has(i)), dirty: extra.dirty ?? true, canUndo: this.past.length > 0, canRedo: this.future.length > 0, message: extra.message ?? "" });
    this.scheduleDraft();
  }
  /** One undoable edit. Inside a gesture (a drag) the whole gesture becomes a single undo step. */
  edit(change: (p: MappingProject) => MappingProject): void {
    const next = change(this.state.project); if (next === this.state.project) return;
    if (!this.gesture) { this.past.push(this.state.project); if (this.past.length > HISTORY) this.past.shift(); this.future = []; }
    this.apply(next);
  }
  begin(): void { this.gesture ??= this.state.project; }
  end(): void {
    const before = this.gesture; this.gesture = null;
    if (before && before !== this.state.project) { this.past.push(before); if (this.past.length > HISTORY) this.past.shift(); this.future = []; this.set({ canUndo: true, canRedo: false }); }
  }
  undo(): void { const p = this.past.pop(); if (!p) return; this.future.push(this.state.project); this.apply(p); }
  redo(): void { const p = this.future.pop(); if (!p) return; this.past.push(this.state.project); this.apply(p); }

  /** A live performance change (scene launch, automatic mode): shown and kept, but not an undo step of its own. */
  perform(change: (p: MappingProject) => MappingProject): void { const next = change(this.state.project); if (next !== this.state.project) this.apply(next, { message: this.state.message }); }
  /** Remember the current state, so Undo returns to how things were before a run of live changes. */
  checkpoint(): void { this.past.push(this.state.project); if (this.past.length > HISTORY) this.past.shift(); this.future = []; this.set({ canUndo: true, canRedo: false }); }
  notify(message: string): void { this.set({ message }); }

  // ── selection and surfaces ──
  select(ids: string[]): void { this.set({ selection: ids }); }
  toggle(id: string): void { const s = this.state.selection; this.set({ selection: s.includes(id) ? s.filter((i) => i !== id) : [...s, id] }); }
  setTool(tool: Tool): void { this.set({ tool, mode: "output" }); }
  setMode(mode: Mode): void { this.set({ mode }); }
  setSnap(snap: boolean): void { this.set({ snap }); }
  /** A surface and everything grouped with it. */
  groupOf(id: string): string[] {
    const s = this.state.project.surfaces.find((x) => x.id === id);
    return s?.group ? this.state.project.surfaces.filter((x) => x.group === s.group).map((x) => x.id) : [id];
  }
  group(): void { if (this.state.selection.length < 2) return; const g = newId("g"); this.update(this.state.selection, (s) => ({ ...s, group: g })); }
  ungroup(): void { if (this.selected().some((s) => s.group)) this.update(this.state.selection, (s) => ({ ...s, group: null })); }
  /** Line up or evenly space the selected, unlocked surfaces. A group moves as one. */
  align(how: Align): void {
    const units = new Map<string, Surface[]>();
    for (const s of this.selected()) if (!s.locked) units.set(s.group ?? s.id, [...(units.get(s.group ?? s.id) ?? []), s]);
    const items = [...units.values()].map((m) => ({ ids: m.map((s) => s.id), b: bounds(m.flatMap((s) => s.points)) }));
    if (items.length < 2) return;
    const all = bounds(this.selected().filter((s) => !s.locked).flatMap((s) => s.points));
    const move = new Map<string, [number, number]>();
    if (how === "spread-x" || how === "spread-y") {
      const k = how === "spread-x" ? "x" : "y", d = how === "spread-x" ? "w" : "h";
      items.sort((a, b) => a.b[k] + a.b[d] / 2 - (b.b[k] + b.b[d] / 2));
      const first = items[0]!.b[k] + items[0]!.b[d] / 2, last = items.at(-1)!.b[k] + items.at(-1)!.b[d] / 2;
      items.forEach((it, i) => { const delta = first + ((last - first) * i) / (items.length - 1) - (it.b[k] + it.b[d] / 2); for (const id of it.ids) move.set(id, k === "x" ? [delta, 0] : [0, delta]); });
    } else for (const it of items) {
      const dx = how === "left" ? all.x - it.b.x : how === "right" ? all.x + all.w - (it.b.x + it.b.w) : how === "centre" ? all.x + all.w / 2 - (it.b.x + it.b.w / 2) : 0;
      const dy = how === "top" ? all.y - it.b.y : how === "bottom" ? all.y + all.h - (it.b.y + it.b.h) : how === "middle" ? all.y + all.h / 2 - (it.b.y + it.b.h / 2) : 0;
      for (const id of it.ids) move.set(id, [dx, dy]);
    }
    this.update([...move.keys()], (s) => ({ ...s, points: translate(s.points, ...move.get(s.id)!) }));
  }
  copy(): void { this.clipboard = this.selected(); if (this.clipboard.length) this.set({ message: `Copied ${this.clipboard.length} surface${this.clipboard.length > 1 ? "s" : ""}.` }); }
  paste(): void { this.insertCopies(this.clipboard); }
  setReference(reference: Reference | null): void { this.edit((p) => (p.reference === reference ? p : { ...p, reference })); }
  private insertCopies(from: Surface[]): void {
    const groups = new Map<string, string>();
    const copies = from.slice(0, MAX_SURFACES - this.state.project.surfaces.length).map((s) => {
      if (s.group && !groups.has(s.group)) groups.set(s.group, newId("g"));
      return { ...s, id: newId(), name: `${s.name} copy`.slice(0, 80), locked: false, group: s.group ? groups.get(s.group)! : null, points: translate(s.points, 0.03, 0.03) };
    });
    if (!copies.length) return;
    this.edit((p) => ({ ...p, surfaces: [...p.surfaces, ...copies] })); this.select(copies.map((c) => c.id));
  }
  selected(): Surface[] { const ids = new Set(this.state.selection); return this.state.project.surfaces.filter((s) => ids.has(s.id)); }
  add(surface: Surface): void {
    if (this.state.project.surfaces.length >= MAX_SURFACES) { this.set({ message: `A project holds up to ${MAX_SURFACES} surfaces.` }); return; }
    this.edit((p) => ({ ...p, surfaces: [...p.surfaces, surface] })); this.select([surface.id]);
  }
  update(ids: string[], change: (s: Surface) => Surface): void {
    const set = new Set(ids);
    this.edit((p) => (p.surfaces.some((s) => set.has(s.id)) ? { ...p, surfaces: p.surfaces.map((s) => (set.has(s.id) ? change(s) : s)) } : p));
  }
  /** Delete and nudge leave locked surfaces alone. */
  remove(ids = this.state.selection): void { const set = new Set(ids); this.edit((p) => { const keep = p.surfaces.filter((s) => !set.has(s.id) || s.locked); return keep.length === p.surfaces.length ? p : { ...p, surfaces: keep }; }); }
  nudge(dxPx: number, dyPx: number): void {
    const o = this.state.project.output, ids = this.selected().filter((s) => !s.locked).map((s) => s.id);
    if (ids.length) this.update(ids, (s) => ({ ...s, points: translate(s.points, dxPx / o.width, dyPx / o.height) }));
  }
  duplicate(): void { this.insertCopies(this.selected()); }
  /** +1 brings a surface nearer the front (top of the list), -1 sends it back. */
  reorder(id: string, by: 1 | -1): void {
    this.edit((p) => { const i = p.surfaces.findIndex((s) => s.id === id), j = i + by; if (i < 0 || j < 0 || j >= p.surfaces.length) return p; const a = p.surfaces.slice(); [a[i], a[j]] = [a[j]!, a[i]!]; return { ...p, surfaces: a }; });
  }

  // ── projects ──
  /** Opening something else is itself an undo step, so unsaved work is never lost to a mis-click. */
  private replace(project: MappingProject, message: string, dirty: boolean): void {
    this.past.push(this.state.project); if (this.past.length > HISTORY) this.past.shift();
    this.future = []; this.gesture = null; this.apply(project, { selection: [], dirty, message: `${message} Undo returns to the previous project.` });
  }
  newProject(): void { this.replace(newProject(), "New empty project.", false); }
  openDemo(id: string): void { const d = DEMOS.find((x) => x.id === id); if (d) this.replace(d.build(), `Opened demo “${d.name}”. Save it to keep your changes.`, false); }
  open(id: string): void { const p = this.library().find((x) => x.id === id); if (p) this.replace(p, `Opened “${p.name}”.`, false); }
  save(asName?: string): boolean {
    const lib = this.library();
    const project = asName ? { ...this.state.project, id: newId("p"), name: asName.slice(0, 80) } : this.state.project;
    const i = lib.findIndex((p) => p.id === project.id); if (i >= 0) lib[i] = project; else lib.push(project);
    const ok = this.write(PROJECTS_KEY, lib);
    if (ok) this.stamp(project.id);
    this.set({ project, dirty: !ok, saved: this.savedList(), message: ok ? `Saved “${project.name}”.` : "Could not save: storage is full or unavailable. Use Export." });
    this.flush(); return ok;
  }
  deleteSaved(id: string): void { this.write(PROJECTS_KEY, this.library().filter((p) => p.id !== id)); this.set({ saved: this.savedList(), message: "Deleted the saved copy." }); }
  /** Rename a saved project; the open copy of it follows, without saving its other changes. */
  renameSaved(id: string, name: string): void {
    const next = name.trim().slice(0, 80); if (!next) return;
    if (!this.write(PROJECTS_KEY, this.library().map((p) => (p.id === id ? { ...p, name: next } : p)))) { this.set({ message: "Could not rename: storage is unavailable." }); return; }
    this.set({ saved: this.savedList(), project: this.state.project.id === id ? { ...this.state.project, name: next } : this.state.project, message: `Renamed to “${next}”.` });
    this.flush();
  }
  duplicateSaved(id: string): void {
    const lib = this.library(); const from = lib.find((p) => p.id === id); if (!from) return;
    const copy = { ...from, id: newId("p"), name: `${from.name} copy`.slice(0, 80) };
    const ok = this.write(PROJECTS_KEY, [...lib, copy]); if (ok) this.stamp(copy.id);
    this.set({ saved: this.savedList(), message: ok ? `Made “${copy.name}”.` : "Could not duplicate: storage is full or unavailable." });
  }
  rename(name: string): void { this.edit((p) => (name && name !== p.name ? { ...p, name: name.slice(0, 80) } : p)); }
  exportJson(): string { return JSON.stringify(this.state.project, null, 2); }
  importJson(text: string): boolean {
    let p: MappingProject | null = null; try { p = sanitiseProject(JSON.parse(text)); } catch { /* not JSON */ }
    if (!p) { this.set({ message: "That file is not a mapping project." }); return false; }
    this.replace({ ...p, id: newId("p") }, `Imported “${p.name}”.`, true); return true;
  }

  // ── output toggles (simulated output only in this prototype) ──
  setBlackout(on: boolean): void { this.set({ blackout: on }); }
  setFrozen(on: boolean): void { this.set({ frozen: on }); }
  setOverlays(on: boolean): void { this.set({ overlays: on }); }
  setFps(fps: 15 | 30): void { this.set({ fps }); }
}

let shared: MappingStore | null = null;
export const mappingStore = (): MappingStore => (shared ??= new MappingStore());
