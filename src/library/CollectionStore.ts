/**
 * Virtual library organisation. Collections only contain references to the
 * authoritative library track records; no operation here touches audio files.
 */
import { Emitter } from "../core/events";
import type { CollectionPersistence, CollectionRow } from "../platform";
import { parseSmart, rewriteTags, type SmartDefinition } from "./query/smart";
import type { QueryIssue } from "./query/model";

export type CollectionKind = "folder" | "crate";

export interface Collection {
  id: string;
  kind: CollectionKind;
  name: string;
  parentId: string | null;
  position: number;
  color: string | null;
  icon: string | null;
  description: string;
  pinned: boolean;
  favorite: boolean;
  refs: string[];
  /** Smart Crate / saved-search rules. Null for folders and manual crates. A smart crate is a crate whose members are derived. */
  smart: SmartDefinition | null;
  /** Why a stored definition could not be read (the crate then matches nothing rather than everything). */
  smartIssues?: QueryIssue[];
  /** Original stored text of a definition this version could not read; preserved until the user repairs it. */
  smartRaw?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CollectionState { collections: Collection[]; loaded: boolean }

export class CollectionStore extends Emitter<{ change: CollectionState }> {
  private state: CollectionState = { collections: [], loaded: false };
  private writing: Promise<void> = Promise.resolve();
  constructor(private readonly persist: CollectionPersistence | null, private readonly onError: (error: unknown) => void = () => undefined) { super(); }

  async load(): Promise<void> {
    if (!this.persist) return this.set({ loaded: true });
    try { this.set({ collections: (await this.persist.load()).map(fromRow), loaded: true }); }
    catch (error) { this.onError(error); this.set({ loaded: true }); }
  }
  getState(): CollectionState { return this.state; }
  get(id: string): Collection | undefined { return this.state.collections.find((c) => c.id === id); }
  children(parentId: string | null): Collection[] { return this.state.collections.filter((c) => c.parentId === parentId && !isSearch(c)).sort(byPosition); }
  /** Saved searches (hidden from the tree). */
  searches(): Collection[] { return this.state.collections.filter(isSearch).sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt); }
  smartCrates(): Collection[] { return this.state.collections.filter((c) => c.smart && c.smart.placement === "crate"); }
  containing(ref: string): Collection[] { return this.state.collections.filter((c) => c.kind === "crate" && c.refs.includes(ref)); }

  createFolder(name = "New Folder", parentId: string | null = null): Collection { return this.create("folder", name, parentId); }
  createCrate(name = "New Crate", refs: string[] = [], parentId: string | null = null): Collection {
    const crate = this.create("crate", name, parentId);
    if (refs.length) this.addTracks(crate.id, refs);
    return this.get(crate.id)!;
  }
  createSmart(name: string, def: SmartDefinition, parentId: string | null = null): Collection {
    const c = this.create("crate", name, def.placement === "search" ? null : parentId);
    this.patch(c.id, { smart: def });
    return this.get(c.id)!;
  }
  /** Replace the rules/overrides of a smart crate. Callers check cycles first (see wouldCycle). */
  updateSmart(id: string, def: SmartDefinition): void { if (this.get(id)?.smart) this.patch(id, { smart: def, smartIssues: undefined, smartRaw: undefined }); }
  /** "Always include" / "Always exclude" / remove override. Exclusion wins when both are somehow present. */
  setOverride(id: string, refs: string[], mode: "include" | "exclude" | "none"): void {
    const c = this.get(id); if (!c?.smart) return;
    const drop = new Set(refs), includes = c.smart.includes.filter((r) => !drop.has(r)), excludes = c.smart.excludes.filter((r) => !drop.has(r));
    if (mode === "include") includes.push(...refs);
    if (mode === "exclude") excludes.push(...refs);
    this.patch(id, { smart: { ...c.smart, includes: [...new Set(includes)], excludes: [...new Set(excludes)] } });
  }
  /** Turn a saved search into a Smart Crate in the tree (or back). */
  setPlacement(id: string, placement: "crate" | "search"): void { const c = this.get(id); if (c?.smart) this.patch(id, { smart: { ...c.smart, placement }, parentId: placement === "search" ? null : c.parentId }); }
  /** Tags merged: keep every saved rule pointing at the surviving tag. */
  rewriteTagRefs(fromId: string, toId: string): number {
    let n = 0;
    for (const c of this.state.collections) if (c.smart && JSON.stringify(c.smart.query).includes(fromId)) { this.patch(c.id, { smart: { ...c.smart, query: rewriteTags(c.smart.query, fromId, toId) } }); n++; }
    return n;
  }
  duplicate(id: string): Collection | undefined {
    const source = this.get(id);
    if (!source) return undefined;
    const copy = this.create(source.kind, `${source.name} copy`, source.parentId);
    this.patch(copy.id, { color: source.color, icon: source.icon, description: source.description, refs: [...source.refs], smart: source.smart ? structuredClone(source.smart) : null });
    return this.get(copy.id);
  }
  rename(id: string, name: string): void { if (name.trim()) this.patch(id, { name: name.trim() }); }
  describe(id: string, description: string): void { this.patch(id, { description }); }
  style(id: string, color: string | null, icon: string | null): void { this.patch(id, { color, icon }); }
  pin(id: string, pinned: boolean): void { this.patch(id, { pinned }); }
  favorite(id: string, favorite: boolean): void { this.patch(id, { favorite }); }

  /** Move/reorder a node. Folder cycles and non-folder parents are rejected. */
  move(id: string, parentId: string | null, position = Number.MAX_SAFE_INTEGER): boolean {
    const item = this.get(id), parent = parentId ? this.get(parentId) : undefined;
    if (!item || (parentId && (!parent || parent.kind !== "folder")) || id === parentId) return false;
    if (item.kind === "folder" && parentId && this.descendantIds(id).has(parentId)) return false;
    const siblings = this.children(parentId).filter((c) => c.id !== id);
    const at = Math.max(0, Math.min(siblings.length, position));
    siblings.splice(at, 0, item);
    const updates = new Map(siblings.map((c, i) => [c.id, i]));
    this.set({ collections: this.state.collections.map((c) => c.id === id ? { ...c, parentId, position: updates.get(c.id)!, updatedAt: Date.now() } : updates.has(c.id) ? { ...c, position: updates.get(c.id)! } : c) });
    for (const c of siblings) this.save(c.id);
    return true;
  }

  addTracks(id: string, refs: string[], index?: number): number {
    const crate = this.get(id); if (!crate || crate.kind !== "crate" || crate.smart) return 0;
    const fresh = [...new Set(refs)].filter((ref) => !crate.refs.includes(ref));
    if (!fresh.length) return 0;
    const at = index == null ? crate.refs.length : Math.max(0, Math.min(crate.refs.length, index));
    this.patch(id, { refs: [...crate.refs.slice(0, at), ...fresh, ...crate.refs.slice(at)] });
    return fresh.length;
  }
  removeTracks(id: string, refs: string[]): void { const drop = new Set(refs); const c = this.get(id); if (c?.kind === "crate" && !c.smart) this.patch(id, { refs: c.refs.filter((r) => !drop.has(r)) }); }
  copyTracks(fromId: string, toId: string, refs?: string[]): number { const from = this.get(fromId); return from?.kind === "crate" ? this.addTracks(toId, refs ?? from.refs) : 0; }
  moveTracks(fromId: string, toId: string, refs: string[]): number { const n = this.copyTracks(fromId, toId, refs); if (n) this.removeTracks(fromId, refs); return n; }
  reorderTrack(id: string, from: number, to: number): void {
    const c = this.get(id); if (!c || c.kind !== "crate" || c.smart || from < 0 || from >= c.refs.length) return;
    const refs = [...c.refs], [ref] = refs.splice(from, 1); refs.splice(Math.max(0, Math.min(refs.length, to)), 0, ref); this.patch(id, { refs });
  }
  /** Swap one track for another in every manual crate, keeping its place (the old entry is just dropped if the crate already has `to`). Returns how many crates changed. */
  replaceTrack(from: string, to: string): number { const hit = this.containing(from).filter((c) => !c.smart); for (const c of hit) this.patch(c.id, { refs: c.refs.includes(to) ? c.refs.filter((r) => r !== from) : c.refs.map((r) => r === from ? to : r) }); return hit.length; }
  forgetTrack(ref: string): void { for (const c of this.containing(ref)) this.removeTracks(c.id, [ref]); }

  async remove(id: string): Promise<void> {
    const ids = this.descendantIds(id); ids.add(id);
    this.set({ collections: this.state.collections.filter((c) => !ids.has(c.id)) });
    this.writing = this.writing.then(() => this.persist?.remove(id)).catch(this.onError); await this.writing;
  }
  async flush(): Promise<void> { await this.writing; }

  private create(kind: CollectionKind, name: string, parentId: string | null): Collection {
    if (parentId && this.get(parentId)?.kind !== "folder") parentId = null;
    const now = Date.now(), siblings = this.children(parentId);
    const c: Collection = { id: `${kind === "folder" ? "fld" : "crt"}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`, kind, name: uniqueName(name.trim() || (kind === "folder" ? "New Folder" : "New Crate"), siblings), parentId, position: siblings.length, color: null, icon: null, description: "", pinned: false, favorite: false, refs: [], smart: null, createdAt: now, updatedAt: now };
    this.set({ collections: [...this.state.collections, c] }); this.save(c.id); return c;
  }
  private patch(id: string, patch: Partial<Collection>): void {
    let changed = false;
    const collections = this.state.collections.map((c) => c.id === id ? (changed = true, { ...c, ...patch, id: c.id, kind: c.kind, updatedAt: Date.now() }) : c);
    if (changed) { this.set({ collections }); this.save(id); }
  }
  private descendantIds(id: string): Set<string> { const out = new Set<string>(), visit = (p: string) => { for (const c of this.state.collections) if (c.parentId === p && !out.has(c.id)) { out.add(c.id); visit(c.id); } }; visit(id); return out; }
  private save(id: string): void { const c = this.get(id); if (!c || !this.persist) return; const row = toRow(c); this.writing = this.writing.then(() => this.persist!.save(row)).catch(this.onError); }
  private set(patch: Partial<CollectionState>): void { this.state = { ...this.state, ...patch }; this.emit("change", this.state); }
}

const isSearch = (c: Collection) => c.smart?.placement === "search";
const byPosition = (a: Collection, b: Collection) => a.position - b.position || a.createdAt - b.createdAt;
const uniqueName = (name: string, siblings: Collection[]) => { const names = new Set(siblings.map((c) => c.name)); if (!names.has(name)) return name; for (let n = 2; ; n++) if (!names.has(`${name} ${n}`)) return `${name} ${n}`; };
/** An unreadable stored rule becomes a crate that matches nothing (never everything) and keeps its raw text so it can be repaired. */
function readSmart(raw: string | null | undefined): Pick<Collection, "smart" | "smartIssues" | "smartRaw"> {
  if (raw == null) return { smart: null };
  const { def, issues } = parseSmart(raw);
  if (def) return { smart: def, smartIssues: issues.length ? issues : undefined };
  return { smart: { v: 1, query: { version: 1, operator: "AND", conditions: [], negate: true }, includes: [], excludes: [], placement: "crate" }, smartIssues: issues, smartRaw: raw };
}
const fromRow = (r: CollectionRow): Collection => ({ id: r.id, kind: r.kind, name: r.name, parentId: r.parent_id, position: r.position, color: r.color, icon: r.icon, description: r.description, pinned: !!r.pinned, favorite: !!r.favorite, refs: r.refs, ...readSmart(r.smart), createdAt: r.created_at, updatedAt: r.updated_at });
const toRow = (c: Collection): CollectionRow => ({ id: c.id, kind: c.kind, name: c.name, parent_id: c.parentId, position: c.position, color: c.color, icon: c.icon, description: c.description, pinned: c.pinned ? 1 : 0, favorite: c.favorite ? 1 : 0, refs: c.refs, smart: c.smartRaw ?? (c.smart ? JSON.stringify(c.smart) : null), created_at: c.createdAt, updated_at: c.updatedAt });
