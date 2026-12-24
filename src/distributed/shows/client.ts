/**
 * Desktop Remote: show-design documents (WP7B). On demand and revision-checked: nothing is pushed implicitly, and a save is
 * refused (never merged silently) when the master's copy changed since it was fetched. Documents are plain design data.
 */
import { Emitter } from "../../core/events";
import { DistError } from "../contracts";
import type { RemoteLink } from "../live/client";
import { DOC_CHUNK_BYTES, MAX_DOC_BYTES, type DocMeta } from "./ops";

const unb64 = (s: string): Uint8Array => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const b64 = (bytes: Uint8Array): string => { let t = ""; for (let i = 0; i < bytes.length; i += 8192) t += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(t); };

export type SaveResult = { ok: true; rev: string } | { ok: false; reason: "stale" | "forbidden" | "invalid" | "error"; message: string };

export class RemoteShows extends Emitter<{ change: void }> {
  private metas: DocMeta[] = [];
  private notice: string | null = null;
  constructor(private readonly link: RemoteLink) { super(); }
  items(): DocMeta[] { return this.metas; }
  lastNotice(): string | null { return this.notice; }

  async refresh(): Promise<DocMeta[]> {
    try { this.metas = (await this.link.service.query("doc.list", {})).items; this.notice = null; }
    catch (e) { this.notice = e instanceof DistError ? e.message : "Could not read the master's documents"; }
    this.emit("change", undefined); return this.metas;
  }

  async fetch(key: string): Promise<{ rev: string; text: string }> {
    const svc = this.link.service;
    for (let attempt = 0; attempt < 3; attempt++) {
      const info = await svc.query("doc.info", { key });
      if (info.bytes > MAX_DOC_BYTES) throw new DistError("too-large", "That document is too large to sync");
      const out = new Uint8Array(info.bytes); let stale = false;
      for (let i = 0; i < info.chunks && !stale; i++) {
        try { out.set(unb64((await svc.query("doc.chunk", { key, rev: info.rev, index: i })).b64), i * DOC_CHUNK_BYTES); }
        catch (e) { if (e instanceof DistError && e.code === "stale") stale = true; else throw e; }
      }
      if (!stale) return { rev: info.rev, text: new TextDecoder().decode(out) };
    }
    throw new DistError("stale", "The document keeps changing on the master; try again");
  }

  /** Save `text` over the revision you fetched. A stale revision is refused with a message; nothing is overwritten. */
  async save(key: string, baseRev: string | null, text: string): Promise<SaveResult> {
    let parsed: unknown; try { parsed = JSON.parse(text); } catch { return { ok: false, reason: "invalid", message: "That is not valid JSON." }; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "invalid", message: "A document must be a JSON object." };
    const bytes = new TextEncoder().encode(JSON.stringify(parsed));
    if (bytes.length > MAX_DOC_BYTES) return { ok: false, reason: "invalid", message: "That document is too large to send (over 4 MB)." };
    const svc = this.link.service; const chunks = Math.ceil(bytes.length / DOC_CHUNK_BYTES);
    try {
      const { upload } = await svc.command("doc.putBegin", { key, baseRev, bytes: bytes.length, chunks });
      for (let i = 0; i < chunks; i++) await svc.command("doc.putChunk", { upload, index: i, b64: b64(bytes.subarray(i * DOC_CHUNK_BYTES, (i + 1) * DOC_CHUNK_BYTES)) });
      const r = await svc.command("doc.putCommit", { upload });
      await this.refresh(); return { ok: true, rev: r.rev };
    } catch (e) {
      if (e instanceof DistError) return { ok: false, reason: e.code === "stale" ? "stale" : e.code === "forbidden" ? "forbidden" : e.code === "invalid" ? "invalid" : "error", message: e.message };
      return { ok: false, reason: "error", message: "The save did not complete." };
    }
  }

  async remove(key: string, baseRev: string): Promise<SaveResult> {
    try { await this.link.service.command("doc.remove", { key, baseRev }, { confirm: true }); await this.refresh(); return { ok: true, rev: "" }; }
    catch (e) { return e instanceof DistError ? { ok: false, reason: e.code === "stale" ? "stale" : e.code === "forbidden" ? "forbidden" : "error", message: e.message } : { ok: false, reason: "error", message: "The removal did not complete." }; }
  }
}
