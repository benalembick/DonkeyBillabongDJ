/**
 * Desktop Remote side of the library tools. Everything is a registered operation on the master; this class adds what a
 * client needs around them: result caching (so paging back and forth does not re-ask), revision tracking for optimistic
 * edits, confirmation prompts for the operations the master marks as confirm-gated, and a resumable-by-chunk uploader.
 *
 * It never retries a non-idempotent command. Upload chunks and commits are idempotent by design, so those alone may be
 * re-sent (a bounded number of times) when a frame is lost; `import.begin` is never repeated.
 */
import { Emitter } from "../../core/events";
import type { CollectionDetail, LibraryPage, LibraryQuery } from "../../remote/protocol";
import { DistError } from "../contracts";
import type { RemoteLink } from "../live/client";
import { IMPORT_CHUNK_BYTES, IMPORT_EXTENSIONS, type CollectionsPaged, type ImportConfig, type ImportRow, type LibraryOps, type MetaPatch, type TagRow, type TrackFields } from "./ops";

export type LibSummary = { rev: number; tracks: number; analysed: number; crates: number; playlists: number; tags: number };
export interface TrackView { detail: LibraryOps["lib.track"]["out"]["detail"]; rev: number; fields: TrackFields | null }

const CACHE_PAGES = 40;

function bytesToB64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export type UploadState = "waiting" | "hashing" | "sending" | "verifying" | "queued" | "analysing" | "done" | "duplicate" | "failed" | "cancelled";
export interface UploadView { key: number; name: string; size: number; sent: number; state: UploadState; message?: string; track?: string }

export class RemoteLibrary extends Emitter<{ summary: LibSummary | null; uploads: void; rev: number }> {
  private pages = new Map<string, LibraryPage>();
  private seenRev = -1;
  private sum: LibSummary | null = null;
  private off: (() => void) | null = null;
  private jobs = new Map<number, { view: UploadView; abort: AbortController; upload?: string; file: File }>();
  private n = 0;
  private cfg: ImportConfig | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private link: RemoteLink) {
    super();
    // The topic carries counts and a revision only. A new revision drops cached pages; whoever is showing rows re-reads them.
    this.off = link.service.subscribe<LibSummary>("library", (u) => {
      if (u.stale) return;
      this.sum = u.state; this.emit("summary", u.state);
      if (u.state.rev !== this.seenRev) { this.seenRev = u.state.rev; this.pages.clear(); this.emit("rev", u.state.rev); }
    });
  }
  dispose(): void { this.off?.(); if (this.pollTimer) clearInterval(this.pollTimer); for (const j of this.jobs.values()) j.abort.abort(); }

  summary(): LibSummary | null { return this.sum; }
  private get svc() { return this.link.service; }

  // ── reads ────────────────────────────────────────────────────────────────────

  async search(q: LibraryQuery): Promise<LibraryPage> {
    const key = JSON.stringify(q);
    const hit = this.pages.get(key);
    if (hit) return hit;
    const p = await this.svc.query("lib.search", q);
    if (this.pages.size >= CACHE_PAGES) this.pages.delete(this.pages.keys().next().value as string);
    this.pages.set(key, p);
    return p;
  }
  /** All collections (pages are followed to the end; there are a few hundred at most in practice). */
  async collections(): Promise<{ items: CollectionsPaged["items"]; tags: CollectionsPaged["tags"]; notes: string[]; total: number; revs: Record<string, number> }> {
    const items: CollectionsPaged["items"] = []; const revs: Record<string, number> = {}; let tags: CollectionsPaged["tags"] = []; let notes: string[] = []; let offset: number | null = 0; let total = 0;
    while (offset !== null && items.length < 5000) {
      const p: CollectionsPaged = await this.svc.query("lib.collections", { offset, limit: 100 });
      items.push(...p.items); Object.assign(revs, p.revs); if (offset === 0) { tags = p.tags; notes = p.notes; } total = p.total; offset = p.nextOffset;
    }
    return { items, tags, notes, total, revs };
  }
  collection(id: string): Promise<CollectionDetail | { gone: true }> { return this.svc.query("lib.collection", { id }); }
  track(id: string): Promise<TrackView> { return this.svc.query("lib.track", { id }); }
  tags(): Promise<TagRow[]> { return this.svc.query("lib.tags", {}).then((r) => r.tags); }

  // ── confirmed / revisioned writes ────────────────────────────────────────────

  private async write<T>(what: string, run: (confirm: boolean) => Promise<T>, confirmText?: string): Promise<T | null> {
    try {
      if (confirmText && !(await Promise.resolve(this.link.confirmer(confirmText)))) return null;
      return await run(!!confirmText);
    } catch (e) {
      if (e instanceof DistError && e.code === "stale") { this.pages.clear(); this.link.notify("warn", `${what}: it changed on the master since you loaded it. It has been reloaded; check and try again.`); this.emit("rev", this.seenRev); }
      else this.link.explain(e, what);
      return null;
    }
  }
  rate(id: string, rating: number, rev: number) { return this.write("Rating", () => this.svc.command("lib.rate", { id, rating }, { baseRev: rev })); }
  edit(id: string, patch: MetaPatch, rev: number) { return this.write("Edit tags", (c) => this.svc.command("lib.edit", { id, patch }, { baseRev: rev, confirm: c }), "Change the title / artist / album / genre / year? This rewrites the tags inside the audio file on the master's disk."); }
  bulk(input: LibraryOps["lib.bulk"]["in"]) { return this.write("Bulk edit", (c) => this.svc.command("lib.bulk", input, { confirm: c }), input.ids.length > 25 ? `Change ${input.ids.length} tracks on the master?` : undefined); }
  createTag(category: string, name: string) { return this.write("New tag", () => this.svc.command("lib.tagCreate", { category, name })); }
  createCrate(name: string, tracks: string[] = [], parent: string | null = null, kind: "crate" | "folder" = "crate") { return this.write("New crate", () => this.svc.command("col.create", { name, kind, tracks, parent })); }
  renameCrate(id: string, name: string, rev: number) { return this.write("Rename", () => this.svc.command("col.rename", { id, name }, { baseRev: rev })); }
  removeCrate(id: string, name: string, rev: number) { return this.write("Delete crate", (c) => this.svc.command("col.remove", { id }, { baseRev: rev, confirm: c }), `Delete "${name}" on the master? Its tracks stay in the library.`); }
  addToCrate(id: string, tracks: string[], rev: number) { return this.write("Add to crate", () => this.svc.command("col.add", { id, tracks }, { baseRev: rev })); }
  dropFromCrate(id: string, tracks: string[], rev: number) { return this.write("Remove from crate", () => this.svc.command("col.drop", { id, tracks }, { baseRev: rev })); }
  reorderCrate(id: string, from: number, to: number, rev: number) { return this.write("Reorder", () => this.svc.command("col.reorder", { id, from, to }, { baseRev: rev })); }
  createPlaylist(name: string, tracks: string[] = []) { return this.write("New playlist", () => this.svc.command("pl.create", { name, tracks })); }
  addToPlaylist(id: string, tracks: string[], rev: number) { return this.write("Add to playlist", () => this.svc.command("pl.add", { id, tracks }, { baseRev: rev })); }
  dropFromPlaylist(id: string, indices: number[], rev: number) { return this.write("Remove from playlist", () => this.svc.command("pl.drop", { id, indices }, { baseRev: rev })); }
  movePlaylistItem(id: string, from: number, to: number, rev: number) { return this.write("Reorder", () => this.svc.command("pl.move", { id, from, to }, { baseRev: rev })); }
  removePlaylist(id: string, name: string, rev: number) { return this.write("Delete playlist", (c) => this.svc.command("pl.remove", { id }, { baseRev: rev, confirm: c }), `Delete playlist "${name}" on the master? Its tracks stay in the library.`); }

  // ── uploads ──────────────────────────────────────────────────────────────────

  importConfig(): Promise<ImportConfig> { return this.svc.query("import.config", {}).then((c) => (this.cfg = c)); }
  uploads(): UploadView[] { return [...this.jobs.values()].map((j) => ({ ...j.view })); }
  private touch(): void { this.emit("uploads", undefined); }

  /** Validates locally (the master validates again), then queues the transfer. Returns why a file was refused, or null. */
  enqueue(file: File, destination?: string): string | null {
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase() : "";
    if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) return `"${file.name}" is not a supported audio file (${IMPORT_EXTENSIONS.join(", ")}).`;
    if (file.size < 1) return `"${file.name}" is empty.`;
    if (this.cfg && file.size > this.cfg.maxBytes) return `"${file.name}" is larger than the master's ${Math.round(this.cfg.maxBytes / 1048576)} MB limit.`;
    const key = ++this.n;
    this.jobs.set(key, { view: { key, name: file.name, size: file.size, sent: 0, state: "waiting" }, abort: new AbortController(), file });
    this.touch();
    void this.run(key, destination);
    this.startPolling();
    return null;
  }
  cancel(key: number): void {
    const j = this.jobs.get(key); if (!j) return;
    j.abort.abort();
    if (j.upload && ["sending", "verifying", "waiting", "hashing"].includes(j.view.state)) void this.svc.command("import.cancel", { upload: j.upload }).catch(() => undefined);
    if (["waiting", "hashing", "sending", "verifying"].includes(j.view.state)) { j.view.state = "cancelled"; j.view.message = "Cancelled"; this.touch(); }
  }
  clearFinished(): void { for (const [k, j] of this.jobs) if (["done", "duplicate", "failed", "cancelled"].includes(j.view.state)) this.jobs.delete(k); this.touch(); }

  private async resend<T>(f: () => Promise<T>, signal: AbortSignal): Promise<T> {
    // Only for idempotent operations (a chunk lands at its own offset; a commit reports the first result again).
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      if (signal.aborted) throw new DistError("disconnected", "Cancelled");
      try { return await f(); } catch (e) { last = e; if (!(e instanceof DistError) || !["timeout", "disconnected", "rate"].includes(e.code) || !this.link.isLive() && i >= 1) break; await new Promise((r) => setTimeout(r, 400 * (i + 1))); }
    }
    throw last;
  }

  private async run(key: number, destination?: string): Promise<void> {
    const j = this.jobs.get(key)!; const v = j.view;
    const fail = (m: string) => { v.state = "failed"; v.message = m; this.touch(); };
    try {
      v.state = "hashing"; this.touch();
      const sha = hex(await crypto.subtle.digest("SHA-256", await j.file.arrayBuffer()));
      if (j.abort.signal.aborted) return;
      const begun = await this.svc.command("import.begin", { name: j.file.name, size: j.file.size, ...(destination ? { destination } : {}) });
      j.upload = begun.upload; v.state = "sending"; this.touch();
      const chunk = Math.min(begun.chunkBytes, IMPORT_CHUNK_BYTES), total = Math.ceil(j.file.size / chunk);
      let next = 0, done = 0, error: unknown = null;
      // A small window of chunks in flight keeps the link busy without flooding it.
      const worker = async () => {
        while (!error && !j.abort.signal.aborted) {
          const i = next++; if (i >= total) return;
          const bytes = new Uint8Array(await j.file.slice(i * chunk, Math.min(j.file.size, (i + 1) * chunk)).arrayBuffer());
          try { await this.resend(() => this.svc.command("import.chunk", { upload: begun.upload, index: i, b64: bytesToB64(bytes) }), j.abort.signal); } catch (e) { error = e; return; }
          done++; v.sent = Math.min(j.file.size, done * chunk); this.touch();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (j.abort.signal.aborted) return;
      if (error) throw error;
      v.state = "verifying"; v.sent = j.file.size; this.touch();
      const row = await this.resend(() => this.svc.command("import.commit", { upload: begun.upload, sha256: sha }), j.abort.signal);
      this.apply(v, row);
    } catch (e) {
      if (j.abort.signal.aborted) return;
      if (j.upload) void this.svc.command("import.cancel", { upload: j.upload }).catch(() => undefined);
      fail(e instanceof DistError ? (e.outcomeUnknown ? `${e.message} (the master may have received it; check Import status)` : e.message) : "Upload failed");
      this.link.explain(e, `Upload of ${j.file.name}`);
    }
  }

  private apply(v: UploadView, row: ImportRow): void {
    const map: Record<ImportRow["state"], UploadState> = { uploading: "sending", verifying: "verifying", queued: "queued", analysing: "analysing", done: "done", duplicate: "duplicate", failed: "failed", cancelled: "cancelled" };
    v.state = map[row.state]; v.message = row.message; if (row.track) v.track = row.track; this.touch();
  }

  /** While anything is analysing on the master, ask for its status so the remote's list moves from "analysing" to "done". */
  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      const open = [...this.jobs.values()].filter((j) => j.upload && ["queued", "analysing"].includes(j.view.state));
      if (!open.length) { if (![...this.jobs.values()].some((j) => ["waiting", "hashing", "sending", "verifying"].includes(j.view.state))) { clearInterval(this.pollTimer!); this.pollTimer = null; } return; }
      if (!this.link.isLive()) return;
      this.svc.query("import.status", {}).then((r) => { for (const row of r.items) for (const j of open) if (j.upload === row.id) this.apply(j.view, row); }).catch(() => undefined);
    }, 2500);
  }
}
