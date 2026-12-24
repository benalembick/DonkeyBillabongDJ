/**
 * Master-side staging for files a Desktop Remote uploads. This is the only code that touches the master's disk for an
 * upload, and it is deliberately small and strict:
 *   - the destination is chosen from an approved list built from the master's own configuration (never a remote path);
 *   - the file name is reduced to a safe base name and an allowed extension; the content must look like that format;
 *   - bytes land in a hidden ".incoming" folder first and are moved into place only after the checksum matches;
 *   - a file whose SHA-256 is already known (imported before, and still on disk) is reported as a duplicate, not stored twice;
 *   - sessions are owned: one remote cannot read, finish or cancel another's upload.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { IMPORT_CHUNK_BYTES, IMPORT_EXTENSIONS, MAX_IMPORT_BYTES } from "../../src/distributed/library/ops";

export interface StageDestination { id: string; label: string; dir: string }
export interface StageDeps {
  /** Approved destinations, re-read on every call so a change in Settings applies at once. The first one is the default. */
  destinations(): StageDestination[];
  /** Where the checksum index lives (inside the app's own data folder). */
  indexFile: string;
  maxBytes?: number;
  newId?: () => string;
  now?: () => number;
}

export type StageResult = { kind: "stored"; path: string; name: string } | { kind: "duplicate"; path: string; name: string };
export class StageError extends Error { constructor(readonly code: "invalid" | "unknown" | "too-large" | "unavailable" | "checksum" | "disk", message: string) { super(message); } }

interface Upload { id: string; owner: string; name: string; size: number; dest: StageDestination; part: string; fd: number; got: Set<number>; bytes: number; started: number; committing: boolean }

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  mp3: (b) => (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  wav: (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE",
  flac: (b) => b.toString("latin1", 0, 4) === "fLaC",
  m4a: (b) => b.toString("latin1", 4, 8) === "ftyp",
  aac: (b) => (b[0] === 0xff && (b[1] & 0xf0) === 0xf0) || b.toString("latin1", 4, 8) === "ftyp" || b.toString("latin1", 0, 3) === "ID3",
  ogg: (b) => b.toString("latin1", 0, 4) === "OggS",
  opus: (b) => b.toString("latin1", 0, 4) === "OggS",
  aiff: (b) => b.toString("latin1", 0, 4) === "FORM",
  aif: (b) => b.toString("latin1", 0, 4) === "FORM",
};

/** A name that is safe on Windows, macOS and Linux: no separators, no reserved characters, no leading dots, bounded length. */
export function safeBaseName(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f<>:"|?*]/g, "_").replace(/^\.+/, "").replace(/[. ]+$/, "").trim();
  const dot = clean.lastIndexOf(".");
  const stem = (dot > 0 ? clean.slice(0, dot) : clean).slice(0, 120) || "track", ext = dot > 0 ? clean.slice(dot + 1).toLowerCase() : "";
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `_${stem}` : stem;
  return `${reserved}.${ext}`;
}

export class ImportStage {
  private uploads = new Map<string, Upload>();
  private id: () => string;
  constructor(private d: StageDeps) { this.id = d.newId ?? (() => crypto.randomBytes(12).toString("base64url")); }

  config() { const dests = this.d.destinations(); return { destinations: dests.map(({ id, label }) => ({ id, label })), maxBytes: this.d.maxBytes ?? MAX_IMPORT_BYTES, chunkBytes: IMPORT_CHUNK_BYTES, extensions: IMPORT_EXTENSIONS }; }

  begin(owner: string, name: string, size: number, destinationId?: string): { upload: string; chunkBytes: number } {
    const max = this.d.maxBytes ?? MAX_IMPORT_BYTES;
    if (!Number.isInteger(size) || size < 1) throw new StageError("invalid", "Bad file size");
    if (size > max) throw new StageError("too-large", `That file is larger than the ${Math.round(max / 1048576)} MB import limit`);
    const safe = safeBaseName(name), ext = safe.slice(safe.lastIndexOf(".") + 1);
    if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) throw new StageError("invalid", "That file type cannot be imported");
    const dests = this.d.destinations();
    const dest = destinationId ? dests.find((x) => x.id === destinationId) : dests[0];
    if (!dest) throw new StageError("invalid", "That destination is not approved on the master");
    if ([...this.uploads.values()].filter((u) => u.owner === owner).length >= 4) throw new StageError("unavailable", "Too many uploads in progress; finish or cancel one first");
    const incoming = path.join(dest.dir, ".incoming");
    try { fs.mkdirSync(incoming, { recursive: true }); } catch (e) { throw new StageError("disk", `The master cannot write to the import folder: ${(e as Error).message}`); }
    const free = (() => { try { const s = fs.statfsSync(dest.dir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; } })();
    if (free < size * 2 + 50 * 1048576) throw new StageError("disk", "The master does not have enough free disk space for that file");
    const id = this.id(), part = path.join(incoming, `${id}.part`);
    let fd: number;
    try { fd = fs.openSync(part, "w"); } catch (e) { throw new StageError("disk", `The master cannot create the upload file: ${(e as Error).message}`); }
    this.uploads.set(id, { id, owner, name: safe, size, dest, part, fd, got: new Set(), bytes: 0, started: (this.d.now ?? Date.now)(), committing: false });
    return { upload: id, chunkBytes: IMPORT_CHUNK_BYTES };
  }

  private mine(owner: string, id: string): Upload {
    const u = this.uploads.get(id);
    if (!u || u.owner !== owner) throw new StageError("unknown", "No such upload (it may have been cancelled)");
    return u;
  }

  /** Writes one chunk at its own offset: sending it again overwrites the same bytes. Returns the bytes received so far. */
  chunk(owner: string, id: string, index: number, bytes: Uint8Array): number {
    const u = this.mine(owner, id);
    if (u.committing) throw new StageError("invalid", "That upload is already being finished");
    const offset = index * IMPORT_CHUNK_BYTES, last = Math.ceil(u.size / IMPORT_CHUNK_BYTES) - 1;
    if (index < 0 || index > last) throw new StageError("invalid", "Chunk is outside the file");
    const want = index === last ? u.size - offset : IMPORT_CHUNK_BYTES;
    if (bytes.length !== want) throw new StageError("invalid", "Chunk has the wrong size");
    try { fs.writeSync(u.fd, bytes, 0, bytes.length, offset); } catch (e) { this.drop(u); throw new StageError("disk", `Writing failed on the master: ${(e as Error).message}`); }
    if (!u.got.has(index)) { u.got.add(index); u.bytes += bytes.length; }
    return u.bytes;
  }

  received(owner: string, id: string): number { return this.mine(owner, id).bytes; }

  async commit(owner: string, id: string, sha256: string): Promise<StageResult> {
    const u = this.mine(owner, id);
    if (u.committing) throw new StageError("invalid", "That upload is already being finished");
    const chunks = Math.ceil(u.size / IMPORT_CHUNK_BYTES);
    if (u.got.size !== chunks) throw new StageError("invalid", `Upload is incomplete (${u.got.size} of ${chunks} chunks)`);
    u.committing = true;
    try {
      fs.closeSync(u.fd);
      const actual = await hashFile(u.part);
      if (actual !== sha256.toLowerCase()) throw new StageError("checksum", "The file arrived damaged (checksum mismatch); nothing was imported");
      const ext = u.name.slice(u.name.lastIndexOf(".") + 1);
      const head = Buffer.alloc(16); const f = fs.openSync(u.part, "r"); try { fs.readSync(f, head, 0, 16, 0); } finally { fs.closeSync(f); }
      if (!MAGIC[ext]?.(head)) throw new StageError("invalid", `That file does not look like a real .${ext} file; nothing was imported`);
      const index = this.readIndex(), known = index[actual];
      if (known && fs.existsSync(known)) { fs.rmSync(u.part, { force: true }); return { kind: "duplicate", path: known, name: path.basename(known) }; }
      const final = uniquePath(u.dest.dir, u.name);
      fs.renameSync(u.part, final);
      index[actual] = final; this.writeIndex(index);
      return { kind: "stored", path: final, name: path.basename(final) };
    } catch (e) {
      fs.rmSync(u.part, { force: true });
      throw e;
    } finally { this.uploads.delete(id); }
  }

  cancel(owner: string, id: string): void {
    const u = this.uploads.get(id);
    if (!u) return;
    if (u.owner !== owner) throw new StageError("unknown", "No such upload");
    this.drop(u);
  }

  /** Abandon everything one session started (called when it disconnects) or everything (shutdown). */
  cancelAll(owner?: string): void { for (const u of [...this.uploads.values()]) if (owner === undefined || u.owner === owner) this.drop(u); }
  /** Removes partial files left by an earlier crash. */
  sweep(): void { for (const d of this.d.destinations()) { try { for (const f of fs.readdirSync(path.join(d.dir, ".incoming"))) if (f.endsWith(".part") && ![...this.uploads.values()].some((u) => u.part.endsWith(f))) fs.rmSync(path.join(d.dir, ".incoming", f), { force: true }); } catch { /* none */ } } }
  active(): number { return this.uploads.size; }

  private drop(u: Upload): void { try { fs.closeSync(u.fd); } catch { /* closed */ } fs.rmSync(u.part, { force: true }); this.uploads.delete(u.id); }
  private readIndex(): Record<string, string> { try { const j = JSON.parse(fs.readFileSync(this.d.indexFile, "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; } }
  private writeIndex(i: Record<string, string>): void { try { fs.mkdirSync(path.dirname(this.d.indexFile), { recursive: true }); fs.writeFileSync(this.d.indexFile, JSON.stringify(i)); } catch { /* duplicate detection degrades, the import itself is fine */ } }
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => { const h = crypto.createHash("sha256"); const s = fs.createReadStream(file); s.on("data", (c) => h.update(c)); s.on("error", reject); s.on("end", () => resolve(h.digest("hex"))); });
}

function uniquePath(dir: string, name: string): string {
  const dot = name.lastIndexOf("."), stem = name.slice(0, dot), ext = name.slice(dot);
  let p = path.join(dir, name), n = 1;
  while (fs.existsSync(p)) p = path.join(dir, `${stem} (${++n})${ext}`);
  return p;
}
