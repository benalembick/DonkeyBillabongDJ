/** WP4 import workflow: the master-side stage (real temp folders, AUTOMATED) and the renderer-side status service (fake bridge). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ImportStage, StageError, safeBaseName } from "../electron/distributed/importStage";
import { ImportService } from "../src/distributed/library/importer";
import { LibraryStore } from "../src/library/LibraryStore";
import { TrackIdIndex } from "../src/remote/trackIds";
import { IMPORT_CHUNK_BYTES } from "../src/distributed/library/ops";

let dir = "", extra = "", ids = 0;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-imp-")); extra = fs.mkdtempSync(path.join(os.tmpdir(), "dbdj-imp2-")); ids = 0; });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(extra, { recursive: true, force: true }); });
const stage = (maxBytes?: number) => new ImportStage({ destinations: () => [{ id: "default", label: "Default", dir }, { id: "folder", label: "Second", dir: extra }], indexFile: path.join(dir, ".hashes.json"), maxBytes, newId: () => `upload${String(++ids).padStart(4, "0")}` });
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const wav = (n: number, seed = 1) => { const b = Buffer.alloc(n, seed); b.write("RIFF", 0, "latin1"); b.write("WAVE", 8, "latin1"); return b; };
function send(s: ImportStage, owner: string, name: string, data: Buffer, dest?: string, skip: number[] = []) {
  const { upload } = s.begin(owner, name, data.length, dest);
  const n = Math.ceil(data.length / IMPORT_CHUNK_BYTES);
  for (let i = 0; i < n; i++) if (!skip.includes(i)) s.chunk(owner, upload, i, data.subarray(i * IMPORT_CHUNK_BYTES, Math.min(data.length, (i + 1) * IMPORT_CHUNK_BYTES)));
  return upload;
}
const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as StageError).code; } return "none"; };
const codeA = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { return (e as StageError).code; } return "none"; };

describe("ImportStage (real folders)", () => {
  it("stores a verified file in the chosen approved folder and leaves no partial files", async () => {
    const s = stage(); const data = wav(60_000);
    const up = send(s, "A", "My Song.wav", data, "folder");
    const r = await s.commit("A", up, sha(data));
    expect(r.kind).toBe("stored"); expect(path.dirname(r.path)).toBe(extra); expect(fs.readFileSync(r.path).equals(data)).toBe(true);
    expect(fs.readdirSync(path.join(extra, ".incoming"))).toEqual([]);
    expect(s.active()).toBe(0);
  });
  it("detects a duplicate by content and does not store it twice, even under another name", async () => {
    const s = stage(); const data = wav(30_000, 7);
    const first = await s.commit("A", send(s, "A", "one.wav", data), sha(data));
    const second = await s.commit("A", send(s, "A", "renamed copy.wav", data), sha(data));
    expect(second.kind).toBe("duplicate"); expect(second.path).toBe(first.path);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".wav"))).toHaveLength(1);
  });
  it("a same-named different file gets a unique name rather than overwriting", async () => {
    const s = stage(); const a = wav(30_000, 1), b = wav(30_000, 2);
    const r1 = await s.commit("A", send(s, "A", "same.wav", a), sha(a)), r2 = await s.commit("A", send(s, "A", "same.wav", b), sha(b));
    expect(r1.path).not.toBe(r2.path); expect(fs.readFileSync(r1.path).equals(a)).toBe(true);
  });
  it("refuses a damaged file, a wrong type, an incomplete upload, a bad size, and cleans up", async () => {
    const s = stage(100_000); const data = wav(30_000);
    expect(await codeA(() => s.commit("A", send(s, "A", "x.wav", data), sha(wav(30_000, 9))))).toBe("checksum");
    const fake = Buffer.from("MZ this is a program"); expect(await codeA(() => s.commit("A", send(s, "A", "evil.mp3", fake), sha(fake)))).toBe("invalid");
    expect(await codeA(() => s.commit("A", send(s, "A", "gap.wav", data, undefined, [0]), sha(data)))).toBe("invalid");
    expect(s.active()).toBe(1); // an incomplete upload stays open so the sender can finish it
    s.cancelAll("A");
    expect(code(() => s.begin("A", "a.exe", 10))).toBe("invalid");
    expect(code(() => s.begin("A", "a.wav", 200_000))).toBe("too-large");
    expect(code(() => s.begin("A", "a.wav", 0))).toBe("invalid");
    expect(code(() => s.begin("A", "a.wav", 10, "elsewhere"))).toBe("invalid");
    expect(fs.readdirSync(path.join(dir, ".incoming"))).toEqual([]);
    expect(fs.readdirSync(dir).filter((f) => !f.startsWith("."))).toEqual([]);
  });
  it("only ever writes inside the approved folder, whatever the name says", async () => {
    expect(safeBaseName("..\\..\\Windows\\evil.mp3")).toBe("evil.mp3");
    expect(safeBaseName("../../etc/passwd.mp3")).toBe("passwd.mp3");
    expect(safeBaseName("CON.wav")).toBe("_CON.wav");
    expect(safeBaseName("a<b>:c|d?.flac")).toBe("a_b__c_d_.flac");
    expect(safeBaseName(".hidden.mp3")).toBe("hidden.mp3");
    const s = stage(); const data = wav(30_000);
    const r = await s.commit("A", send(s, "A", "..\\..\\x.wav", data), sha(data));
    expect(path.dirname(r.path)).toBe(dir);
  });
  it("chunks are idempotent, bounds-checked and size-checked; uploads are owned", () => {
    const s = stage(); const data = wav(IMPORT_CHUNK_BYTES * 2 + 100);
    const { upload } = s.begin("A", "a.wav", data.length);
    const c0 = data.subarray(0, IMPORT_CHUNK_BYTES);
    expect(s.chunk("A", upload, 0, c0)).toBe(IMPORT_CHUNK_BYTES);
    expect(s.chunk("A", upload, 0, c0)).toBe(IMPORT_CHUNK_BYTES);
    expect(code(() => s.chunk("A", upload, 3, c0))).toBe("invalid");
    expect(code(() => s.chunk("A", upload, 1, Buffer.alloc(10)))).toBe("invalid");
    expect(code(() => s.chunk("B", upload, 1, c0))).toBe("unknown");
    expect(code(() => s.cancel("B", upload))).toBe("unknown");
  });
  it("cancel and cancelAll remove partial data; a crash's leftovers are swept; per-session upload limit", () => {
    const s = stage(); const d = wav(60_000);
    const u1 = send(s, "A", "a.wav", d, undefined, [1]), u2 = send(s, "B", "b.wav", d, undefined, [1]);
    s.cancel("A", u1); expect(s.active()).toBe(1);
    s.cancelAll("B"); expect(s.active()).toBe(0); void u2;
    expect(fs.readdirSync(path.join(dir, ".incoming"))).toEqual([]);
    fs.writeFileSync(path.join(dir, ".incoming", "ghost.part"), "x"); s.sweep();
    expect(fs.readdirSync(path.join(dir, ".incoming"))).toEqual([]);
    for (let i = 0; i < 4; i++) s.begin("A", `f${i}.wav`, 100);
    expect(code(() => s.begin("A", "f5.wav", 100))).toBe("unavailable");
    expect(code(() => s.begin("B", "f5.wav", 100))).toBe("none");
  });
});

describe("ImportService (status, analysis, duplicates)", () => {
  function rig(over: { duplicate?: boolean } = {}) {
    const library = new LibraryStore(); const ids = new TrackIdIndex(3); const added: string[] = [];
    const bridge = {
      importConfig: async () => ({ destinations: [{ id: "default", label: "Default" }], maxBytes: 1e9, chunkBytes: IMPORT_CHUNK_BYTES, extensions: ["wav"] }),
      importBegin: async () => ({ upload: "up00000001", chunkBytes: IMPORT_CHUNK_BYTES }),
      importChunk: async (_o: string, _u: string, _i: number, b: Uint8Array) => b.length,
      importCommit: async () => ({ kind: over.duplicate ? "duplicate" as const : "stored" as const, path: "C:\\Imports\\new.wav", name: "new.wav" }),
      importCancel: async () => undefined,
    };
    const svc = new ImportService({ bridge, ids, library, log: { info() {}, warn() {} }, settleMs: 0,
      addFiles: async (refs) => { added.push(...refs.map((r) => r.ref)); library.addFiles(refs); return refs.length; } });
    return { svc, library, added };
  }
  it("tracks progress, hands the stored file to the library, then reports analysis until done", async () => {
    const { svc, library, added } = rig();
    const up = await svc.begin("A", "new.wav", 100, undefined);
    await svc.chunk("A", up.upload, 0, new Uint8Array(100));
    expect(svc.status("A")[0]).toMatchObject({ state: "uploading", received: 100 });
    const row = await svc.commit("A", up.upload, "a".repeat(64));
    expect(added).toEqual(["C:\\Imports\\new.wav"]); expect(row.track).toMatch(/^[a-z0-9]+$/);
    expect(["queued", "analysing"]).toContain(svc.status("A")[0].state);
    library.patchTracks([{ ...library.getByRef("C:\\Imports\\new.wav")!, bpm: 124, key: "8A" }]);
    expect(svc.status("A")[0].state).toBe("done");
    expect(svc.status("B")).toEqual([]);
  });
  it("reports a duplicate honestly and a repeated commit as the same result", async () => {
    const { svc } = rig({ duplicate: true });
    const up = await svc.begin("A", "new.wav", 100, undefined);
    const r1 = await svc.commit("A", up.upload, "a".repeat(64)), r2 = await svc.commit("A", up.upload, "a".repeat(64));
    expect(r1.state).toBe("duplicate"); expect(r2.state).toBe("duplicate");
  });
  it("maps stage errors to protocol errors and marks a cancelled upload", async () => {
    const { svc } = rig();
    const up = await svc.begin("A", "new.wav", 100, undefined);
    await svc.cancel("A", up.upload);
    expect(svc.status("A")[0].state).toBe("cancelled");
    await expect(svc.chunk("A", up.upload, 0, new Uint8Array(1))).rejects.toMatchObject({ code: "invalid" });
    await expect(svc.chunk("B", up.upload, 0, new Uint8Array(1))).rejects.toMatchObject({ code: "unknown" });
  });
});
