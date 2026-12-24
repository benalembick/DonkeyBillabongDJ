/**
 * Master-renderer half of the controlled import workflow. It owns the *status* of each upload (what the remote's
 * progress bar and the master's own screen show) and hands the bytes to the main process (electron/distributed/
 * importStage.ts), which is the only code that touches disk. When a file has been verified and stored, it goes through
 * the same `addFiles` path as a file the master's operator drags in, so tag reading and analysis behave identically.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { DistBridge } from "../bridge";
import { DistError, type ErrorCode } from "../contracts";
import type { TrackIdIndex } from "../../remote/trackIds";
import type { ImportPort } from "./host";
import { IMPORT_CHUNK_BYTES, IMPORT_EXTENSIONS, MAX_IMPORT_BYTES, type ImportConfig, type ImportRow } from "./ops";

type ImportBridge = Pick<DistBridge, "importConfig" | "importBegin" | "importChunk" | "importCommit" | "importCancel">;

export interface ImporterDeps {
  bridge: ImportBridge;
  addFiles(refs: { ref: string; name: string }[]): Promise<number>;
  library: { getByRef(ref: string): TrackInfo | null; on(event: "change", cb: () => void): () => void };
  ids: TrackIdIndex;
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
  now?: () => number;
  /** How long a stored file may stay "analysing" before it is reported as done anyway (analysis continues in the background). */
  settleMs?: number;
}

interface Entry { row: ImportRow; owner: string; ref?: string; at: number }
const KEEP_ROWS = 30;

/** Errors cross the Electron IPC boundary as "<code>: <message>". */
function mapError(e: unknown): DistError {
  if (e instanceof DistError) return e;
  const m = /^(?:Error invoking remote method '[^']+': )?(?:Error: )?(invalid|unknown|too-large|unavailable|checksum|disk): (.*)$/s.exec(String((e as Error)?.message ?? e));
  if (!m) return new DistError("internal", "The import failed on the master");
  const code: ErrorCode = m[1] === "checksum" ? "invalid" : m[1] === "disk" ? "unavailable" : (m[1] as ErrorCode);
  return new DistError(code, m[2]);
}

export class ImportService implements ImportPort {
  private entries = new Map<string, Entry>();
  private cfg: ImportConfig | null = null;
  private listeners = new Set<() => void>();
  private off: () => void;

  constructor(private d: ImporterDeps) {
    // Analysis status: a stored file is "analysing" until its tags/BPM/key have been read, then "done".
    this.off = d.library.on("change", () => this.refreshAnalysis());
  }
  dispose(): void { this.off(); }
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private fire(): void { for (const l of this.listeners) { try { l(); } catch { /* UI */ } } }
  private now(): number { return (this.d.now ?? Date.now)(); }

  /** The master's approved destinations and limits, read fresh each time so a change in the master's Settings applies at once. */
  async config(): Promise<ImportConfig> {
    let c; try { c = await this.d.bridge.importConfig(); } catch { return this.cfg ?? { enabled: false, destinations: [], maxBytes: MAX_IMPORT_BYTES, chunkBytes: IMPORT_CHUNK_BYTES, extensions: IMPORT_EXTENSIONS, notes: ["The master could not read its import settings."] }; }
    this.cfg = { enabled: c.destinations.length > 0, destinations: c.destinations, maxBytes: c.maxBytes, chunkBytes: c.chunkBytes, extensions: c.extensions, notes: ["Files are checked (type, content, checksum) before they are added, and a file that is already in the library is not stored twice."] };
    return this.cfg;
  }

  status(owner: string): ImportRow[] { return [...this.entries.values()].filter((e) => e.owner === owner).map((e) => ({ ...e.row })); }
  /** The master's own view: every upload from every remote. */
  all(): (ImportRow & { owner: string })[] { return [...this.entries.values()].map((e) => ({ ...e.row, owner: e.owner })); }

  private trim(): void { const done = [...this.entries.values()].filter((e) => ["done", "duplicate", "failed", "cancelled"].includes(e.row.state)); for (const e of done.slice(0, Math.max(0, done.length - KEEP_ROWS))) this.entries.delete(e.row.id); }

  async begin(owner: string, name: string, size: number, destination: string | undefined): Promise<{ upload: string; chunkBytes: number }> {
    try {
      const r = await this.d.bridge.importBegin(owner, name, size, destination ?? null);
      this.entries.set(r.upload, { owner, at: this.now(), row: { id: r.upload, name, size, received: 0, state: "uploading" } });
      this.fire();
      return r;
    } catch (e) { throw mapError(e); }
  }

  async chunk(owner: string, upload: string, index: number, bytes: Uint8Array): Promise<number> {
    const e = this.entries.get(upload);
    if (!e || e.owner !== owner) throw new DistError("unknown", "No such upload (it may have been cancelled)");
    if (e.row.state !== "uploading") throw new DistError("invalid", "That upload is no longer receiving data");
    try {
      const got = await this.d.bridge.importChunk(owner, upload, index, bytes);
      e.row.received = got;
      return got;
    } catch (err) { const de = mapError(err); if (de.code === "unavailable" || de.code === "unknown") { e.row.state = "failed"; e.row.message = de.message; this.fire(); } throw de; }
  }

  async commit(owner: string, upload: string, sha256: string): Promise<ImportRow> {
    const e = this.entries.get(upload);
    if (!e || e.owner !== owner) throw new DistError("unknown", "No such upload (it may have been cancelled)");
    // Committing twice (a retried request) reports where the first one got to instead of failing.
    if (e.row.state !== "uploading") return { ...e.row };
    e.row.state = "verifying"; this.fire();
    try {
      const r = await this.d.bridge.importCommit(owner, upload, sha256);
      const rows = await this.d.addFiles([{ ref: r.path, name: r.name }]).then(() => this.d.library.getByRef(r.path));
      if (r.kind === "duplicate") {
        const known = this.d.library.getByRef(r.path);
        e.row.state = "duplicate"; e.row.message = known ? "That exact file is already in the library; it was not added again." : "That exact file was imported before; it was added back to the library.";
      } else e.row.state = "queued";
      if (rows) e.row.track = this.d.ids.idFor(rows.ref);
      e.ref = r.path; e.row.received = e.row.size;
      this.d.log.info("distributed", `Import ${r.kind === "stored" ? "stored" : "matched an existing file"}: ${r.name}`);
      if (e.row.state === "queued") this.refreshAnalysis();
      this.fire(); this.trim();
      return { ...e.row };
    } catch (err) {
      const de = mapError(err);
      e.row.state = "failed"; e.row.message = de.message; this.fire();
      throw de;
    }
  }

  async cancel(owner: string, upload: string): Promise<void> {
    const e = this.entries.get(upload);
    if (e && e.owner !== owner) throw new DistError("unknown", "No such upload");
    try { await this.d.bridge.importCancel(owner, upload); } catch { /* the stage already dropped it */ }
    if (e && (e.row.state === "uploading" || e.row.state === "verifying")) { e.row.state = "cancelled"; e.row.message = "Cancelled"; this.fire(); }
  }

  /** A stored file is done when its tags have been read; analysis of BPM/key then proceeds in the background as for any new track. */
  private refreshAnalysis(): void {
    let changed = false;
    for (const e of this.entries.values()) {
      if (!e.ref || (e.row.state !== "queued" && e.row.state !== "analysing")) continue;
      const t = this.d.library.getByRef(e.ref);
      if (!t) continue;
      if (e.row.state === "queued") { e.row.state = "analysing"; changed = true; }
      const analysed = t.bpm != null && t.key != null;
      if (analysed || (t.tagsRead && this.now() - e.at > (this.d.settleMs ?? 15_000))) { e.row.state = "done"; e.row.message = analysed ? "Analysed" : "Added; BPM and key analysis continues in the background"; changed = true; }
    }
    if (changed) this.fire();
  }
}
