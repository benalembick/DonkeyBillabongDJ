/**
 * Show library + editor state (LS3A): saved shows in the DocStore ("lasershow"), templates, undo/redo, import/export, recents.
 * Every edit is an undoable whole-document step with a revision bump. Nothing here touches DMX or the audio engine.
 */
import { Emitter } from "../../core/events";
import type { DocStore } from "../../setstudio/DocStore";
import type { EffectLibrary } from "../effects/EffectLibrary";
import type { LaserStudio } from "../LaserStudio";
import { profileRef } from "../profile";
import { hardwareReadiness } from "../readiness";
import { showCompatibility, type ShowCompat } from "./compat";
import { migrateShow, newShow, type Clip, type ShowDoc } from "./model";
import { showFromTemplate, SHOW_TEMPLATES } from "./templates";

export const SHOW_BUNDLE_FORMAT = "dbdj-laser-shows";
const HISTORY = 100;
type Hist = { id: string; before: ShowDoc | null; after: ShowDoc | null };

export interface ShowQuery { text: string; category: string; tag: string; favouritesOnly: boolean; track: "all" | "with" | "without"; problems: boolean }
export const EMPTY_SHOW_QUERY: ShowQuery = { text: "", category: "", tag: "", favouritesOnly: false, track: "all", problems: false };
export interface ShowView { doc: ShowDoc; compat: ShowCompat; problems: string[] }

export class ShowLibrary extends Emitter<{ change: void }> {
  private undoStack: Hist[] = [];
  private redoStack: Hist[] = [];
  private readonly now: () => number;
  private readonly newId: () => string;
  trackAvailable: (show: ShowDoc) => boolean | null = () => null;
  constructor(private readonly opts: { store: DocStore<ShowDoc>; studio: LaserStudio; effects: EffectLibrary; now?: () => number; id?: () => string }) {
    super();
    this.now = opts.now ?? Date.now;
    this.newId = opts.id ?? (() => Math.random().toString(36).slice(2, 10));
    opts.store.on("change", () => this.emit("change", undefined));
  }
  load(): Promise<void> { return this.opts.store.load(); }
  all(): ShowDoc[] { return this.opts.store.all(); }
  get(id: string): ShowDoc | null { return this.opts.store.get(id) ?? null; }
  templates(): { id: string; name: string; description: string }[] { return SHOW_TEMPLATES.map(({ id, name, description }) => ({ id, name, description })); }

  compat(show: ShowDoc): ShowCompat {
    const studio = this.opts.studio;
    const profile = studio.selectedProfile();
    const hw = studio.hardware();
    const row = hw.fixtures.find((f) => f.profileId === profile.id) ?? null;
    const ready = hardwareReadiness({ profile, record: studio.verification(profile.id), patch: row ? { universe: row.universe, address: row.address, channelCount: row.channelCount, interface: row.interface, conflicts: row.conflicts } : null, emissionSupported: hw.emissionSupported });
    return showCompatibility(show, { profile, patternExists: this.opts.effects.patternExists, effectRevision: (id) => this.opts.effects.get(id)?.revision ?? null, trackAvailable: this.trackAvailable(show), operationBlockers: ready.tracks.operation.blockers });
  }
  /** Problems worth flagging in the library list (missing track / effects, stale profile). */
  problems(show: ShowDoc): string[] {
    const out: string[] = [];
    if (show.track && this.trackAvailable(show) === false) out.push("Missing track");
    if (show.clips.some((c) => !this.opts.effects.get(c.effectId))) out.push("Missing effect reference");
    const prof = this.opts.studio.selectedProfile();
    if (show.profileRef && (show.profileRef.baseRevision !== prof.baseRevision || show.profileRef.stateRevision !== prof.stateRevision)) out.push("Stale profile");
    return out;
  }
  views(q: ShowQuery = EMPTY_SHOW_QUERY, sort: "name" | "recent" | "updated" = "recent"): ShowView[] {
    const t = q.text.trim().toLowerCase();
    const list = this.all().filter((d) => (!q.category || d.category === q.category) && (!q.tag || d.tags.includes(q.tag)) && (!q.favouritesOnly || d.favourite) && (q.track === "all" || (q.track === "with") === !!d.track) && (!t || `${d.name} ${d.description} ${d.category} ${d.tags.join(" ")} ${d.track?.title ?? ""}`.toLowerCase().includes(t)))
      .map((doc): ShowView => ({ doc, compat: this.compat(doc), problems: this.problems(doc) })).filter((v) => !q.problems || v.problems.length > 0);
    return list.sort(sort === "name" ? (a, b) => a.doc.name.localeCompare(b.doc.name) : sort === "updated" ? (a, b) => b.doc.updatedAt - a.doc.updatedAt : (a, b) => b.doc.lastOpenedAt - a.doc.lastOpenedAt || b.doc.updatedAt - a.doc.updatedAt);
  }

  private commit(before: ShowDoc | null, after: ShowDoc | null): void {
    const id = (after ?? before)!.id;
    if (after) this.opts.store.save(after); else void this.opts.store.remove(id);
    this.undoStack.push({ id, before: before ? structuredClone(before) : null, after: after ? structuredClone(after) : null });
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.emit("change", undefined);
  }
  create(name = "New show"): ShowDoc {
    const s = newShow(`show-${this.newId()}`, this.now(), name);
    s.profileRef = profileRef(this.opts.studio.selectedProfile());
    this.commit(null, s);
    return s;
  }
  createFromTemplate(templateId: string): ShowDoc | null {
    const s = showFromTemplate(templateId, `show-${this.newId()}`, this.now());
    if (!s) return null;
    s.profileRef = profileRef(this.opts.studio.selectedProfile());
    this.commit(null, s);
    return s;
  }
  duplicate(id: string, name?: string): ShowDoc | null {
    const src = this.get(id); if (!src) return null;
    const t = this.now();
    const copy: ShowDoc = { ...structuredClone(src), id: `show-${this.newId()}`, name: (name ?? `${src.name} copy`).slice(0, 80), revision: 1, favourite: false, source: { kind: "user" }, createdAt: t, updatedAt: t, lastOpenedAt: 0 };
    this.commit(null, copy);
    return copy;
  }
  /** Save as: a new show from a (possibly unsaved) document state. */
  saveAs(doc: ShowDoc, name: string): ShowDoc {
    const t = this.now();
    const copy: ShowDoc = { ...structuredClone(doc), id: `show-${this.newId()}`, name: name.slice(0, 80) || "Untitled show", revision: 1, createdAt: t, updatedAt: t, lastOpenedAt: t, source: { kind: "user" } };
    this.commit(null, copy);
    return copy;
  }
  update(id: string, edit: (s: ShowDoc) => void): string | null {
    const cur = this.get(id);
    if (!cur) return "Unknown show";
    const next = structuredClone(cur);
    edit(next);
    const checked = migrateShow({ ...next, id: cur.id, revision: cur.revision + 1, createdAt: cur.createdAt, updatedAt: this.now(), lastOpenedAt: cur.lastOpenedAt });
    if (JSON.stringify({ ...checked, revision: 0, updatedAt: 0 }) === JSON.stringify({ ...cur, revision: 0, updatedAt: 0 })) return null;
    this.commit(cur, checked);
    return null;
  }
  /** Replace the whole document (the editor applies a drag/resize result as ONE undo step). */
  replace(id: string, next: ShowDoc): string | null { return this.update(id, (s) => Object.assign(s, structuredClone(next), { id })); }
  markOpened(id: string): void { const s = this.get(id); if (s) this.opts.store.save({ ...s, lastOpenedAt: this.now() }); }
  setFavourite(id: string, fav: boolean): void { const s = this.get(id); if (s) this.commit(s, { ...s, favourite: fav, updatedAt: this.now() }); }
  remove(id: string): string | null { const s = this.get(id); if (!s) return "Unknown show"; this.commit(s, null); return null; }
  /** Refresh a clip's snapshot from the library ON PURPOSE (never automatic). */
  updateClipFromLibrary(showId: string, clipId: string): string | null {
    return this.update(showId, (s) => { const c = s.clips.find((x) => x.id === clipId); const e = c ? this.opts.effects.get(c.effectId) : null; if (!c || !e) return; c.snapshot = structuredClone(e); c.effectRevision = e.revision; });
  }
  canUndo = (): boolean => this.undoStack.length > 0;
  canRedo = (): boolean => this.redoStack.length > 0;
  undo(): void { const h = this.undoStack.pop(); if (!h) return; this.apply(h.before, h.id); this.redoStack.push(h); this.emit("change", undefined); }
  redo(): void { const h = this.redoStack.pop(); if (!h) return; this.apply(h.after, h.id); this.undoStack.push(h); this.emit("change", undefined); }
  private apply(doc: ShowDoc | null, id: string): void { if (doc) this.opts.store.save(structuredClone(doc)); else void this.opts.store.remove(id); }

  exportShows(ids?: string[]): string {
    const list = ids ? ids.map((i) => this.get(i)).filter((s): s is ShowDoc => !!s) : this.all();
    return JSON.stringify({ format: SHOW_BUNDLE_FORMAT, schema: 1, exportedAt: new Date(this.now()).toISOString(), shows: list.map((s) => ({ ...s, track: s.track ? { ...s.track, ref: s.track.ref.replace(/^.*[\\/]/, "") } : null })) }, null, 1);
  }
  importShows(text: string): { ok: boolean; error?: string; imported: number; skipped: number } {
    let p: { format?: unknown; shows?: unknown };
    try { p = JSON.parse(text); } catch { return { ok: false, error: "Not valid JSON", imported: 0, skipped: 0 }; }
    if (!p || p.format !== SHOW_BUNDLE_FORMAT || !Array.isArray(p.shows)) return { ok: false, error: "Not a Laser Studio shows bundle", imported: 0, skipped: 0 };
    let imported = 0, skipped = 0;
    for (const raw of p.shows.slice(0, 200)) {
      try { const s = migrateShow(raw); const t = this.now(); this.commit(null, { ...s, id: `show-${this.newId()}`, revision: 1, profileRef: null, source: { kind: "import" }, createdAt: t, updatedAt: t, lastOpenedAt: 0 }); imported++; } catch { skipped++; }
    }
    return { ok: true, imported, skipped };
  }
}
export type { Clip };
