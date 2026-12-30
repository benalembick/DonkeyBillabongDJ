/**
 * VML-2 (renderer side): the Media Library store. The main process owns files, hashes and the database; this class mirrors the asset list,
 * runs the *probe* for new assets (Chromium itself decides what is decodable: it measures dimensions/duration and renders the thumbnail),
 * and exposes query/import/edit operations to the UI. Without the desktop bridge (browser mode) the library is empty and import is unavailable.
 */
import { DEFAULT_MEDIA_QUERY, queryAssets, type MediaAsset, type MediaQuery } from "./mediaTypes";
import { mediaUrl } from "./mediaRuntime";

export interface ImportResult { added: MediaAsset[]; duplicates: MediaAsset[]; rejected: { name: string; reason: string }[] }
export interface SceneRecord { id: string; name: string; composition: unknown; tags: string[]; favourite: boolean; collection: string | null; template: string | null; updatedAt: number; hasThumb: boolean; missingAssets: string[] }
export interface MediaBridge {
  list(): Promise<{ assets: MediaAsset[]; collections: string[] }>;
  importFiles(o: { managed: boolean; collection: string | null }): Promise<ImportResult>;
  importFolder(o: { managed: boolean; collection: string | null }): Promise<ImportResult>;
  importPaths(paths: string[], o: { managed: boolean; collection: string | null }): Promise<ImportResult>;
  relinkFolder(): Promise<{ ok: boolean; relinked: number; stillMissing: number; error?: string }>;
  importData?(name: string, bytes: Uint8Array): Promise<ImportResult>;
  setMeta(id: string, meta: Record<string, unknown>, thumb: Uint8Array | null): Promise<boolean>;
  update(id: string, patch: Record<string, unknown>): Promise<boolean>;
  remove(id: string, force?: boolean): Promise<{ ok: boolean; usedBy?: string[] }>;
  relink(id: string): Promise<{ ok: boolean; error?: string }>;
  collection(op: "create" | "rename" | "delete", name: string, to?: string): Promise<boolean>;
  scenes: { list(): Promise<SceneRecord[]>; save(s: unknown): Promise<{ ok: boolean; id?: string; error?: string }>; remove(id: string): Promise<boolean>; setThumb(id: string, t: Uint8Array): Promise<boolean>; export(id: string): Promise<boolean>; import(): Promise<{ ok: boolean; id?: string; error?: string }> };
}
export const bridge = (): MediaBridge | null => ((globalThis as unknown as { dbdjDesktop?: { media?: MediaBridge } }).dbdjDesktop?.media ?? null);

const THUMB_W = 256;
/** Render a source (image / video frame) to a JPEG thumbnail of at most THUMB_W px wide. */
export async function thumbOf(src: CanvasImageSource, w: number, h: number): Promise<Uint8Array | null> {
  const k = Math.min(1, THUMB_W / Math.max(1, w)); const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  const g = cv.getContext("2d"); if (!g) return null;
  g.fillStyle = "#101018"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(src, 0, 0, cv.width, cv.height);
  const blob: Blob | null = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.8)); if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

/** Ask Chromium to decode the asset: returns metadata + thumbnail, or an "unsupported" verdict (never throws). */
export async function probeAsset(a: MediaAsset, timeoutMs = 15000): Promise<{ meta: Record<string, unknown>; thumb: Uint8Array | null }> {
  const url = mediaUrl(a.id);
  const fail = (note: string) => ({ meta: { status: "unsupported", statusNote: note }, thumb: null as Uint8Array | null });
  try {
    if (a.kind === "image") {
      const img = new Image(); img.crossOrigin = "anonymous"; img.decoding = "async"; img.src = url;
      await Promise.race([img.decode(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs))]);
      const w = img.naturalWidth || 300, h = img.naturalHeight || 150;   // SVG without intrinsic size: 300x150 default
      return { meta: { status: "ok", width: w, height: h, format: a.ext.slice(1) }, thumb: await thumbOf(img, w, h) };
    }
    const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.crossOrigin = "anonymous"; v.playsInline = true;
    const ready = new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error("decode")); setTimeout(() => rej(new Error("timeout")), timeoutMs); });
    v.src = url; await ready;
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    try { v.currentTime = Math.min(1, dur / 4); await new Promise<void>((res) => { v.onseeked = () => res(); setTimeout(res, 2000); }); } catch { /* keep first frame */ }
    const w = v.videoWidth, h = v.videoHeight;
    if (!w || !h) { v.removeAttribute("src"); v.load(); return fail("This video has no picture track this app can play"); }
    const thumb = await thumbOf(v, w, h);
    v.pause(); v.removeAttribute("src"); v.load();
    return { meta: { status: "ok", width: w, height: h, duration: dur, format: a.ext.slice(1) }, thumb };
  } catch (e) {
    return fail(a.kind === "video" ? "This video format or codec cannot be played here (try MP4/H.264 or WebM)" : `This image cannot be decoded (${e instanceof Error ? e.message : "error"})`);
  }
}

export interface LibraryState { assets: MediaAsset[]; collections: string[]; query: MediaQuery; busy: string | null; message: string | null; available: boolean; rev: number }

export class MediaLibrary {
  private st: LibraryState = { assets: [], collections: [], query: { ...DEFAULT_MEDIA_QUERY }, busy: null, message: null, available: !!bridge(), rev: 0 };
  private ls = new Set<() => void>();
  private probing = new Set<string>();
  onAssetChanged?: (assetId: string) => void;
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  getState = (): LibraryState => this.st;
  private set(p: Partial<LibraryState>): void { this.st = { ...this.st, ...p, rev: this.st.rev + 1 }; this.ls.forEach((l) => l()); }
  visible(): MediaAsset[] { return queryAssets(this.st.assets, this.st.query); }
  byId(id: string | null): MediaAsset | null { return id ? this.st.assets.find((a) => a.id === id) ?? null : null; }
  setQuery(p: Partial<MediaQuery>): void { this.set({ query: { ...this.st.query, ...p } }); }

  async refresh(): Promise<void> {
    const b = bridge(); if (!b) { this.set({ available: false }); return; }
    const r = await b.list();
    this.set({ assets: r.assets, collections: r.collections, available: true });
    for (const a of r.assets) if (a.status === "pending" && !a.missing) void this.probe(a);
  }
  private async probe(a: MediaAsset): Promise<void> {
    const b = bridge(); if (!b || this.probing.has(a.id)) return;
    this.probing.add(a.id);
    try { const p = await probeAsset(a); await b.setMeta(a.id, p.meta, p.thumb); } finally { this.probing.delete(a.id); }
    await this.refresh();
  }
  async import(kind: "files" | "folder", managed: boolean): Promise<ImportResult | null> {
    const b = bridge(); if (!b) return null;
    this.set({ busy: "Importing…", message: null });
    try {
      const opts = { managed, collection: this.st.query.collection !== "all" && this.st.query.collection !== "none" ? this.st.query.collection : null };
      const r = await (kind === "files" ? b.importFiles(opts) : b.importFolder(opts));
      const parts = [`${r.added.length} added`]; if (r.duplicates.length) parts.push(`${r.duplicates.length} already in the library`); if (r.rejected.length) parts.push(`${r.rejected.length} skipped (${r.rejected[0].reason})`);
      await this.refresh();
      this.set({ busy: null, message: r.added.length || r.duplicates.length || r.rejected.length ? parts.join(" · ") : null });
      return r;
    } catch { this.set({ busy: null, message: "Import failed" }); return null; }
  }
  /** OS drag-and-drop of files and folders (paths come from the preload's getPathForFile). */
  async importDropped(paths: string[], managed = false): Promise<ImportResult | null> {
    const b = bridge(); if (!b || !paths.length) return null;
    this.set({ busy: "Importing…", message: null });
    try {
      const col = this.st.query.collection !== "all" && this.st.query.collection !== "none" ? this.st.query.collection : null;
      const r = await b.importPaths(paths, { managed, collection: col }); await this.refresh();
      const parts = [`${r.added.length} added`]; if (r.duplicates.length) parts.push(`${r.duplicates.length} already in the library`); if (r.rejected.length) parts.push(`${r.rejected.length} skipped (${r.rejected[0].reason})`);
      this.set({ busy: null, message: parts.join(" · ") }); return r;
    } catch { this.set({ busy: null, message: "Import failed" }); return null; }
  }
  /** Choose the folder the files were moved to; every missing asset found there by name is relinked. */
  async relinkFolder(): Promise<{ ok: boolean; relinked: number; stillMissing: number } | null> {
    const b = bridge(); if (!b) return null;
    const wasMissing = this.st.assets.filter((a) => a.missing).map((a) => a.id);
    const r = await b.relinkFolder(); await this.refresh();
    if (r.ok) { this.set({ message: `${r.relinked} relinked · ${r.stillMissing} still missing` }); for (const id of wasMissing) this.onAssetChanged?.(id); }
    return r;
  }
  async update(id: string, patch: Record<string, unknown>): Promise<void> { await bridge()?.update(id, patch); await this.refresh(); }
  async remove(id: string, force = false): Promise<{ ok: boolean; usedBy?: string[] }> { const r = (await bridge()?.remove(id, force)) ?? { ok: false }; await this.refresh(); if (r.ok) this.onAssetChanged?.(id); return r; }
  async relink(id: string): Promise<{ ok: boolean; error?: string }> { const r = (await bridge()?.relink(id)) ?? { ok: false }; if (r.ok) this.onAssetChanged?.(id); await this.refresh(); return r; }
  async collection(op: "create" | "rename" | "delete", name: string, to?: string): Promise<void> { await bridge()?.collection(op, name, to); await this.refresh(); }
}
