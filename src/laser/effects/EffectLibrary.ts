/**
 * Effect library (LS2A): user effects in the DocStore ("lasereffect") plus the built-in editable presets. Presets are read-only code;
 * "Edit a copy" duplicates one into the user's library. Undo/redo covers library edits. Nothing here touches DMX.
 */
import { Emitter } from "../../core/events";
import type { DocStore } from "../../setstudio/DocStore";
import type { LaserStudio } from "../LaserStudio";
import { profileRef } from "../profile";
import { VIRTUAL_DEFS } from "../patterns";
import { effectCompatibility, type EffectCompat } from "./compat";
import { migrateEffect, newEffect, type EffectDoc } from "./model";
import { effectPresets, type EffectPreset } from "./presets";

export const EFFECT_BUNDLE_FORMAT = "dbdj-laser-effects";
const HISTORY = 100;
type Hist = { id: string; before: EffectDoc | null; after: EffectDoc | null };

export interface EffectQuery { text: string; category: string; tag: string; favouritesOnly: boolean; source: "all" | "preset" | "user"; compat: "all" | "virtual-only" | "provisional" | "verified" | "review" }
export const EMPTY_EFFECT_QUERY: EffectQuery = { text: "", category: "", tag: "", favouritesOnly: false, source: "all", compat: "all" };
export type EffectSort = "name" | "category" | "recent" | "used" | "updated";
export interface EffectView { doc: EffectDoc; preset: boolean; compat: EffectCompat }

export class EffectLibrary extends Emitter<{ change: void }> {
  private presets: EffectPreset[];
  private undoStack: Hist[] = [];
  private redoStack: Hist[] = [];
  private readonly now: () => number;
  private readonly newId: () => string;
  private recentIds: string[] = [];

  constructor(private readonly opts: { store: DocStore<EffectDoc>; studio: LaserStudio; now?: () => number; id?: () => string }) {
    super();
    this.now = opts.now ?? Date.now;
    this.newId = opts.id ?? (() => Math.random().toString(36).slice(2, 10));
    this.presets = effectPresets(0);
    opts.store.on("change", () => this.emit("change", undefined));
    opts.studio.on("change", () => this.emit("change", undefined));
  }
  load(): Promise<void> { return this.opts.store.load(); }
  isPreset = (id: string): boolean => this.presets.some((p) => p.doc.id === id);
  get(id: string): EffectDoc | null { return this.presets.find((p) => p.doc.id === id)?.doc ?? this.opts.store.get(id) ?? null; }
  all(): EffectDoc[] { return [...this.presets.map((p) => p.doc), ...this.opts.store.all()]; }
  user(): EffectDoc[] { return this.opts.store.all(); }

  patternExists = (ref: string): boolean => {
    if (ref.startsWith("virtual/")) return VIRTUAL_DEFS.some((d) => `virtual/${d.id}` === ref);
    const [profileId] = ref.split("#");
    return this.opts.studio.entries(profileId).some((e) => e.id === ref);
  };
  compat(e: EffectDoc): EffectCompat { return effectCompatibility(e, { profile: this.opts.studio.selectedProfile(), patternExists: this.patternExists }); }

  views(q: EffectQuery = EMPTY_EFFECT_QUERY, sort: EffectSort = "name"): EffectView[] {
    const t = q.text.trim().toLowerCase();
    const out = this.all().map((doc): EffectView => ({ doc, preset: this.isPreset(doc.id), compat: this.compat(doc) }))
      .filter((v) => (q.source === "all" || (q.source === "preset") === v.preset)
        && (!q.category || v.doc.category === q.category) && (!q.tag || v.doc.tags.includes(q.tag)) && (!q.favouritesOnly || v.doc.favourite)
        && (q.compat === "all" || (q.compat === "review" ? v.compat.requiresReview : v.compat.level === q.compat))
        && (!t || `${v.doc.name} ${v.doc.description} ${v.doc.category} ${v.doc.tags.join(" ")}`.toLowerCase().includes(t)));
    const by: Record<EffectSort, (a: EffectView, b: EffectView) => number> = {
      name: (a, b) => a.doc.name.localeCompare(b.doc.name), category: (a, b) => a.doc.category.localeCompare(b.doc.category) || a.doc.name.localeCompare(b.doc.name),
      recent: (a, b) => this.recentIds.indexOf(a.doc.id) - this.recentIds.indexOf(b.doc.id), used: (a, b) => b.doc.lastUsedAt - a.doc.lastUsedAt, updated: (a, b) => b.doc.updatedAt - a.doc.updatedAt,
    };
    if (sort === "recent") return out.sort((a, b) => { const ia = this.recentIds.indexOf(a.doc.id), ib = this.recentIds.indexOf(b.doc.id); return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib); });
    return out.sort(by[sort]);
  }
  categories(): string[] { return [...new Set(this.all().map((e) => e.category).filter(Boolean))].sort(); }
  tags(): string[] { return [...new Set(this.all().flatMap((e) => e.tags))].sort(); }

  // ───── edits (all undoable) ─────
  private commit(before: EffectDoc | null, after: EffectDoc | null): void {
    const id = (after ?? before)!.id;
    if (after) this.opts.store.save(after); else void this.opts.store.remove(id);
    this.undoStack.push({ id, before: before ? structuredClone(before) : null, after: after ? structuredClone(after) : null });
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.emit("change", undefined);
  }
  create(name = "New effect"): EffectDoc {
    const e = newEffect(`fx-${this.newId()}`, this.now(), name);
    const prof = this.opts.studio.selectedProfile();
    e.profileRef = profileRef(prof);
    this.commit(null, e);
    return e;
  }
  /** Copy any effect (including a built-in preset) into the user's library. */
  duplicate(id: string, name?: string): EffectDoc | null {
    const src = this.get(id);
    if (!src) return null;
    const t = this.now();
    const copy: EffectDoc = { ...structuredClone(src), id: `fx-${this.newId()}`, name: (name ?? `${src.name} copy`).slice(0, 80), revision: 1, source: this.isPreset(id) ? { kind: "preset", presetId: src.source.presetId } : { kind: "user" }, createdAt: t, updatedAt: t, lastUsedAt: 0, favourite: false };
    this.commit(null, copy);
    return copy;
  }
  /** Edit a USER effect in place (presets cannot be edited — duplicate first). Bumps the revision. Returns an error string or null. */
  update(id: string, edit: (e: EffectDoc) => void): string | null {
    const cur = this.opts.store.get(id);
    if (!cur) return this.isPreset(id) ? "Built-in presets are read-only — use Edit a copy" : "Unknown effect";
    const next = structuredClone(cur);
    edit(next);
    const checked = migrateEffect({ ...next, id: cur.id, revision: cur.revision + 1, createdAt: cur.createdAt, updatedAt: this.now(), lastUsedAt: cur.lastUsedAt });
    if (JSON.stringify({ ...checked, revision: 0, updatedAt: 0 }) === JSON.stringify({ ...cur, revision: 0, updatedAt: 0 })) return null;
    this.commit(cur, checked);
    return null;
  }
  setFavourite(id: string, fav: boolean): void { const e = this.opts.store.get(id); if (e) this.commit(e, { ...e, favourite: fav, updatedAt: this.now() }); }
  markUsed(id: string): void { this.recentIds = [id, ...this.recentIds.filter((x) => x !== id)].slice(0, 24); const e = this.opts.store.get(id); if (e) this.opts.store.save({ ...e, lastUsedAt: this.now() }); else this.emit("change", undefined); }
  remove(id: string): string | null { const e = this.opts.store.get(id); if (!e) return "Only your own effects can be deleted"; this.commit(e, null); return null; }
  canUndo = (): boolean => this.undoStack.length > 0;
  canRedo = (): boolean => this.redoStack.length > 0;
  undo(): void { const h = this.undoStack.pop(); if (!h) return; this.apply(h.before, h.id); this.redoStack.push(h); this.emit("change", undefined); }
  redo(): void { const h = this.redoStack.pop(); if (!h) return; this.apply(h.after, h.id); this.undoStack.push(h); this.emit("change", undefined); }
  private apply(doc: EffectDoc | null, id: string): void { if (doc) this.opts.store.save(structuredClone(doc)); else void this.opts.store.remove(id); }

  // ───── import / export ─────
  exportEffects(ids?: string[]): string {
    const list = (ids ? ids.map((i) => this.get(i)).filter((e): e is EffectDoc => !!e) : this.user());
    return JSON.stringify({ format: EFFECT_BUNDLE_FORMAT, schema: 1, exportedAt: new Date(this.now()).toISOString(), effects: list }, null, 1);
  }
  importEffects(text: string): { ok: boolean; error?: string; imported: number; skipped: number } {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return { ok: false, error: "Not valid JSON", imported: 0, skipped: 0 }; }
    const p = parsed as { format?: unknown; effects?: unknown };
    if (!p || p.format !== EFFECT_BUNDLE_FORMAT || !Array.isArray(p.effects)) return { ok: false, error: "Not a Laser Studio effects bundle", imported: 0, skipped: 0 };
    let imported = 0, skipped = 0;
    for (const raw of p.effects.slice(0, 500)) {
      try {
        const e = migrateEffect(raw);
        const t = this.now();
        // Imports always get a fresh id and never overwrite; they are marked as imported and have no profile reference until reviewed.
        this.commit(null, { ...e, id: `fx-${this.newId()}`, revision: 1, source: { kind: "import" }, profileRef: null, createdAt: t, updatedAt: t, lastUsedAt: 0 });
        imported++;
      } catch { skipped++; }
    }
    return { ok: true, imported, skipped };
  }
}
