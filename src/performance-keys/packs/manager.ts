/**
 * Instrument and Performance Pack manager (WP14). A pack is a PkBundle with pack metadata (id, version, licence, provenance). Installing
 * one puts its resources into the normal libraries (so every browser shows them with no special case); the manager remembers which
 * resources came from which pack, keeps the original bundle in a pack store (outside the app install) so a pack can be switched off
 * and on again, and refuses to remove anything another resource still needs unless told to.
 */
import { applyImport, cmpVersion, hashContent, previewImport, refKey, type ImportPreview, type ImportResult, type PackMeta, type PkBundle, type PkRegistry, type Resolution, type ResRef } from "./bundle";

export interface PackStore { get(id: string): Promise<string | null>; put(id: string, text: string): Promise<boolean>; delete(id: string): Promise<void> }
export interface MetaStore { get(): string | null; set(v: string): boolean }
export interface OwnedResource extends ResRef { /** Content hash when installed: a changed hash means you edited it. */ hash: string; from: string }
export interface InstalledPack { id: string; name: string; version: string; author: string; description: string; licence: PackMeta["licence"]; provenance: string; installedAt: number; enabled: boolean; resources: OwnedResource[]; bytes: number; dependsOn: { id: string; minVersion?: string }[] }
export type PackAction = "install" | "update" | "same" | "downgrade" | "incompatible" | "invalid";
export interface PackPreview { action: PackAction; pack: PackMeta | null; installed: InstalledPack | null; items: ImportPreview | null; missingPacks: { id: string; minVersion?: string }[]; licenceRequired: boolean; bytes: number; notes: string[] }
export interface InstallOptions { acceptLicence?: boolean; resolution?: Resolution }
export type InstallOutcome = { ok: true; pack: InstalledPack; result: ImportResult } | { ok: false; error: string };
export interface RemoveReport { removed: number; kept: { ref: ResRef; why: string }[]; blockedBy: { ref: ResRef; name: string }[] }

export const MAX_PACKS = 100;
const approxBytes = (s: string) => s.length;

export class PackManager {
  private packs: InstalledPack[] = []; private listeners = new Set<() => void>(); issues: string[] = [];
  constructor(private readonly reg: PkRegistry, private readonly meta: MetaStore | null, private readonly store: PackStore, private readonly appVersion: string, private readonly onChange: () => void = () => undefined) {
    try { const raw = meta?.get(); if (raw) { const j = JSON.parse(raw) as { packs?: InstalledPack[] }; this.packs = (Array.isArray(j.packs) ? j.packs : []).filter((p) => p && typeof p.id === "string" && Array.isArray(p.resources)).slice(0, MAX_PACKS); } } catch { this.issues.push("The installed pack list could not be read."); }
  }
  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  list(): InstalledPack[] { return [...this.packs]; }
  get(id: string): InstalledPack | null { return this.packs.find((p) => p.id === id) ?? null; }
  totalBytes(): number { return this.packs.reduce((n, p) => n + p.bytes, 0); }

  /** What installing this bundle would do. Nothing changes. */
  preview(b: PkBundle): PackPreview {
    const notes: string[] = []; if (!b.pack) return { action: "invalid", pack: null, installed: null, items: null, missingPacks: [], licenceRequired: false, bytes: 0, notes: ["This is a plain resource bundle, not a pack. Import it from Share and import."] };
    const installed = this.get(b.pack.id); const items = previewImport(b, this.reg, this.appVersion);
    const missingPacks = (b.pack.dependsOn ?? []).filter((d) => { const have = this.get(d.id); return !have || !have.enabled || (d.minVersion !== undefined && cmpVersion(have.version, d.minVersion) < 0); });
    let action: PackAction = "install";
    if (items.tooNew) action = "incompatible"; else if (installed) { const c = cmpVersion(b.pack.version, installed.version); action = c > 0 ? "update" : c === 0 ? "same" : "downgrade"; }
    if (missingPacks.length) notes.push(`Needs ${missingPacks.map((d) => `${d.id}${d.minVersion ? ` ${d.minVersion}+` : ""}`).join(", ")} installed and on.`);
    if (items.missing.length) notes.push(`${items.missing.length} resource(s) this pack needs are not included or installed.`);
    if (action === "downgrade") notes.push(`You have a newer version (${installed!.version}).`);
    if (items.tooNew) notes.push(`Needs app version ${b.pack.minApp} or newer.`);
    return { action, pack: b.pack, installed, items, missingPacks, licenceRequired: !!b.pack.licence && (b.pack.licence.name.length > 0 || !!b.pack.licence.text), bytes: approxBytes(JSON.stringify(b)), notes };
  }

  async install(b: PkBundle, o: InstallOptions = {}): Promise<InstallOutcome> {
    const pv = this.preview(b); if (!b.pack || pv.action === "invalid") return { ok: false, error: pv.notes[0] ?? "That is not a pack." };
    if (pv.action === "incompatible") return { ok: false, error: pv.notes.find((n) => n.startsWith("Needs app")) ?? "This pack needs a newer app." };
    if (pv.missingPacks.length) return { ok: false, error: pv.notes[0]! };
    if (pv.licenceRequired && !o.acceptLicence) return { ok: false, error: "Read and accept the licence first." };
    if (pv.action === "same") return { ok: false, error: "This version is already installed." };
    if (!pv.installed && this.packs.length >= MAX_PACKS) return { ok: false, error: "The pack limit was reached." };
    const text = JSON.stringify(b); const saved = await this.store.put(b.pack.id, text); if (!saved) return { ok: false, error: "The pack could not be stored. Is there room on this disk?" };
    // An update first takes away what this pack installed before (anything you edited stays and the new copy is kept alongside it),
    // then installs the new version, so ids the pack owns stay the same and sessions that use them keep working.
    if (pv.installed) this.removeOwned(pv.installed, true, true);
    const result = applyImport(b, this.reg, { resolution: o.resolution ?? "keep-both" });
    const owned: OwnedResource[] = result.installed.map((i) => ({ kind: i.kind, id: i.id, from: i.from, hash: hashContent(this.reg.get({ kind: i.kind, id: i.id })?.data ?? null) }));
    const p = b.pack; const rec: InstalledPack = { id: p.id, name: p.name, version: p.version, author: p.author, description: p.description, licence: p.licence, provenance: p.provenance, installedAt: Date.now(), enabled: true, resources: owned, bytes: text.length, dependsOn: p.dependsOn ?? [] };
    const i = this.packs.findIndex((x) => x.id === rec.id); if (i >= 0) this.packs[i] = rec; else this.packs.push(rec);
    this.persist(); return { ok: true, pack: rec, result };
  }

  /** Switch a pack off (its resources leave every browser; the pack stays stored) or back on. Edited resources are left alone. */
  async setEnabled(id: string, on: boolean): Promise<{ ok: boolean; message: string }> {
    const p = this.get(id); if (!p) return { ok: false, message: "No such pack." }; if (p.enabled === on) return { ok: true, message: on ? "Already on." : "Already off." };
    if (!on) { const rep = this.removeOwned(p, false); if (rep.blockedBy.length) return { ok: false, message: `${rep.blockedBy.map((b) => `“${b.name}”`).join(", ")} still use it. Remove or change those first.` }; this.removeOwned(p, true); p.enabled = false; p.resources = p.resources.filter((r) => rep.kept.some((k) => refKey(k.ref) === refKey(r))); this.persist(); return { ok: true, message: rep.kept.length ? `Switched off. ${rep.kept.length} edited resource(s) were kept.` : "Switched off." }; }
    const text = await this.store.get(id); if (!text) return { ok: false, message: "The stored pack is missing. Install it again." };
    const parsed = JSON.parse(text) as PkBundle; const res = applyImport(parsed, this.reg, { resolution: "keep-both" });
    p.resources = res.installed.map((i) => ({ kind: i.kind, id: i.id, from: i.from, hash: hashContent(this.reg.get({ kind: i.kind, id: i.id })?.data ?? null) })); p.enabled = true; this.persist(); return { ok: true, message: "Switched on." };
  }

  /** What removing would do, then (unless `dryRun`) does it. Anything you edited, or that something else needs, is kept unless `force`. */
  async remove(id: string, force = false): Promise<RemoveReport & { ok: boolean }> {
    const p = this.get(id); if (!p) return { ok: false, removed: 0, kept: [], blockedBy: [] };
    const dry = this.removeOwned(p, false); if (dry.blockedBy.length && !force) return { ok: false, ...dry, removed: 0 };
    const real = this.removeOwned(p, true, force); this.packs = this.packs.filter((x) => x.id !== id); await this.store.delete(id); this.persist(); return { ok: true, ...real };
  }

  /** Resources outside this pack that still need something in it. */
  private dependants(p: InstalledPack): { ref: ResRef; name: string }[] {
    const mine = new Set(p.resources.map(refKey)); const out: { ref: ResRef; name: string }[] = [];
    for (const item of this.reg.list()) { if (item.builtin || mine.has(refKey(item))) continue; const r = this.reg.get(item); if (r?.requires.some((q) => mine.has(refKey(q)))) out.push({ ref: { kind: item.kind, id: item.id }, name: item.name }); }
    return out;
  }
  private removeOwned(p: InstalledPack, doIt: boolean, force = false): RemoveReport {
    const kept: RemoveReport["kept"] = []; let removed = 0; const blockedBy = this.dependants(p).map((d) => ({ ref: d.ref, name: d.name }));
    for (const r of p.resources) {
      const cur = this.reg.get(r); if (!cur) continue;
      if (hashContent(cur.data) !== r.hash) { kept.push({ ref: r, why: "you changed it" }); continue; }
      if (blockedBy.length && !force) continue;
      if (doIt) { this.reg.remove(r); removed++; } else removed++;
    }
    return { removed, kept, blockedBy };
  }
  private persist(): void { try { this.meta?.set(JSON.stringify({ packs: this.packs })); } catch { this.issues.push("Could not save the pack list."); } this.onChange(); for (const l of this.listeners) l(); }
}

/** IndexedDB pack store (outside the app install, in the user's data). */
export function indexedDbPackStore(name = "dbdj-pk-packs"): PackStore | null {
  if (typeof indexedDB === "undefined") return null;
  const open = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore("packs"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const run = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => { const db = await open(); try { return await new Promise<T>((res, rej) => { const t = db.transaction("packs", mode); const q = fn(t.objectStore("packs")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } finally { db.close(); } };
  return {
    get: async (id) => { try { return ((await run("readonly", (s) => s.get(id))) as string | undefined) ?? null; } catch { return null; } },
    put: async (id, text) => { try { await run("readwrite", (s) => s.put(text, id)); return true; } catch { return false; } },
    delete: async (id) => { try { await run("readwrite", (s) => s.delete(id)); } catch { /* ok */ } },
  };
}
export function memoryPackStore(): PackStore & { map: Map<string, string> } { const map = new Map<string, string>(); return { map, get: async (id) => map.get(id) ?? null, put: async (id, t) => { map.set(id, t); return true; }, delete: async (id) => { map.delete(id); } }; }
