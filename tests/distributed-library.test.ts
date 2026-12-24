/**
 * WP4: remote library, crates, playlists, metadata and import operations. AUTOMATED tests only: the master side is the
 * real library stores and registered operations; the link is the in-process SIMULATED transport. Not a physical network.
 */
import { describe, expect, it } from "vitest";
import { libRemote, libWorld, PATH_A, type LibWorld } from "./helpers/distLibWorld";
import { DistError } from "../src/distributed/contracts";
import { createDesktopRegistry } from "../src/distributed/live/ops";
import type { ImportPort } from "../src/distributed/library/host";
import type { ImportRow } from "../src/distributed/library/ops";

async function ready(w: LibWorld, role: Parameters<typeof libRemote>[1] = "operator", id = "sessA") { const r = libRemote(w, role, id); await r.svc.connect(); return r; }
const fails = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect((e as DistError).code).toBe(code); return; } throw new Error(`expected ${code}`); };

describe("registry", () => {
  it("registers the library operations behind capabilities, none in a forbidden namespace", () => {
    const ids = createDesktopRegistry().ids();
    for (const id of ["lib.search", "lib.collections", "lib.collection", "lib.track", "lib.rate", "lib.edit", "lib.bulk", "col.create", "pl.add", "import.begin", "import.chunk", "import.commit"]) expect(ids).toContain(id);
    expect(ids.some((i) => /^(fs|ipc|shell|dmx|laser|output|safety)\./.test(i))).toBe(false);
  });
});

describe("browse", () => {
  it("pages, sorts and filters the library without ever sending a file path", async () => {
    const w = await libWorld(120); const { svc, ref } = await ready(w);
    const p1 = await svc.query("lib.search", { sort: "title", limit: 50 });
    expect(p1.total).toBe(120); expect(p1.items).toHaveLength(50); expect(p1.nextOffset).toBe(50);
    const p3 = await svc.query("lib.search", { sort: "title", offset: 100, limit: 50 });
    expect(p3.items).toHaveLength(20); expect(p3.nextOffset).toBeNull();
    const bpm = await svc.query("lib.search", { bpmMin: 125, bpmMax: 130, analysis: "analysed" });
    expect(bpm.items.every((t) => t.bpm! >= 125 && t.bpm! <= 130)).toBe(true);
    const un = await svc.query("lib.search", { analysis: "unanalysed", limit: 50 });
    expect(un.total).toBeGreaterThan(0); expect(un.items.every((t) => t.analysed === false)).toBe(true);
    const text = await svc.query("lib.search", { q: "alpha first" });
    expect(text.items.map((t) => t.title)).toEqual(["First"]);
    expect(ref.frames.join("")).not.toMatch(/secret|C:\\\\|\\\\Users|\.mp3/i);
  });
  it("rejects oversize pages and malformed queries", async () => {
    const w = await libWorld(10); const { svc } = await ready(w);
    await fails(svc.query("lib.search", { limit: 500 }), "invalid");
    await fails(svc.query("lib.search", { sort: "path" as never }), "invalid");
    await fails(svc.query("lib.search", { collection: "../../etc" }), "invalid");
  });
  it("reports track detail with editable fields and a revision", async () => {
    const w = await libWorld(10); const { svc } = await ready(w);
    const id = (await svc.query("lib.search", { q: "alpha" })).items[0].id;
    const d = await svc.query("lib.track", { id });
    expect(d.fields).toMatchObject({ title: "First", artist: "Alpha", rating: 0 }); expect(d.rev).toBeGreaterThan(0);
    expect(JSON.stringify(d)).not.toContain("secret");
  });
  it("lists collections in pages and a crate's members come through lib.search", async () => {
    const w = await libWorld(30); const { svc } = await ready(w);
    const ids = (await svc.query("lib.search", { limit: 5 })).items.map((t) => t.id);
    const made = await svc.command("col.create", { name: "Warm Up", tracks: ids });
    const cols = await svc.query("lib.collections", {});
    expect(cols.items.some((c) => c.id === made.id && c.name === "Warm Up" && c.count === 5)).toBe(true);
    const members = await svc.query("lib.search", { collection: made.id });
    expect(members.total).toBe(5);
    expect((await svc.query("lib.collection", { id: made.id }) as { collection: { name: string } }).collection.name).toBe("Warm Up");
    expect(await svc.query("lib.collection", { id: "c:nope" })).toEqual({ gone: true });
  });
});

describe("shared editing is optimistic", () => {
  it("rate: a stale revision is refused, the right one is applied", async () => {
    const w = await libWorld(10); const a = await ready(w, "operator", "A"), b = await ready(w, "operator", "B");
    const id = (await a.svc.query("lib.search", { q: "alpha" })).items[0].id;
    const seenA = await a.svc.query("lib.track", { id }), seenB = await b.svc.query("lib.track", { id });
    await a.svc.command("lib.rate", { id, rating: 4 }, { baseRev: seenA.rev });
    expect(w.library.getByRef(PATH_A)!.rating).toBe(4);
    await fails(b.svc.command("lib.rate", { id, rating: 1 }, { baseRev: seenB.rev }), "stale");
    expect(w.library.getByRef(PATH_A)!.rating).toBe(4);
    const fresh = await b.svc.query("lib.track", { id });
    await b.svc.command("lib.rate", { id, rating: 2 }, { baseRev: fresh.rev });
    expect(w.library.getByRef(PATH_A)!.rating).toBe(2);
  });
  it("metadata edits rewrite file tags, so they need confirmation, and validate fields", async () => {
    const w = await libWorld(10); const { svc } = await ready(w);
    const id = (await svc.query("lib.search", { q: "alpha" })).items[0].id;
    const rev = (await svc.query("lib.track", { id })).rev;
    await fails(svc.command("lib.edit", { id, patch: { title: "Renamed" } }, { baseRev: rev }), "confirm");
    expect(w.written).toHaveLength(0);
    await fails(svc.command("lib.edit", { id, patch: { title: "" } }, { confirm: true, baseRev: rev }), "invalid");
    await fails(svc.command("lib.edit", { id, patch: { path: "x" } as never }, { confirm: true, baseRev: rev }), "invalid");
    const out = await svc.command("lib.edit", { id, patch: { title: "Renamed", year: 1999 } }, { confirm: true, baseRev: rev });
    expect(w.library.getByRef(PATH_A)!.title).toBe("Renamed"); expect(out.rev).not.toBe(rev);
    await fails(svc.command("lib.edit", { id, patch: { title: "Again" } }, { confirm: true, baseRev: rev }), "stale");
  });
  it("bulk edit: tags and ratings through the master's store; many tracks need confirmation; unknown tags refused", async () => {
    const w = await libWorld(60); const { svc } = await ready(w);
    const ids = (await svc.query("lib.search", { limit: 50 })).items.map((t) => t.id);
    const tag = await svc.command("lib.tagCreate", { category: "mood", name: "Peak" });
    await svc.command("lib.bulk", { ids: ids.slice(0, 5), addTags: [tag.id], rating: 5 });
    expect(w.intel.getState().tags.find((t) => t.id === tag.id)).toBeTruthy();
    expect(Object.values(w.intel.getState().records).filter((r) => r.tagIds.includes(tag.id))).toHaveLength(5);
    expect(w.library.getState().tracks.filter((t) => t.rating === 5)).toHaveLength(5);
    const tagged = await svc.query("lib.search", { tag: tag.id }); expect(tagged.total).toBe(5);
    await fails(svc.command("lib.bulk", { ids, rating: 1 }), "confirm");
    await svc.command("lib.bulk", { ids, rating: 1 }, { confirm: true });
    expect(w.library.getState().tracks.filter((t) => t.rating === 1)).toHaveLength(50);
    await fails(svc.command("lib.bulk", { ids: ids.slice(0, 2), addTags: ["tag_missing"] }), "unknown");
    await fails(svc.command("lib.bulk", { ids: [], rating: 1 }), "invalid");
    await fails(svc.command("lib.bulk", { ids: ids.slice(0, 2) }), "invalid");
  });
  it("crates: add / drop / reorder / rename / move / remove, each guarded by the crate's revision", async () => {
    const w = await libWorld(20); const a = await ready(w, "operator", "A"), b = await ready(w, "operator", "B");
    const ids = (await a.svc.query("lib.search", { limit: 6 })).items.map((t) => t.id);
    const folder = await a.svc.command("col.create", { name: "Sets", kind: "folder" });
    const crate = await a.svc.command("col.create", { name: "Crate", parent: folder.id, tracks: ids.slice(0, 2) });
    const items = (await a.svc.query("lib.collections", {})).items; const row = items.find((c) => c.id === crate.id)!;
    expect(row.parent).toBe(folder.id);
    const add = await a.svc.command("col.add", { id: crate.id, tracks: ids.slice(2, 5) }, { baseRev: crate.rev });
    expect(add.added).toBe(3);
    await fails(b.svc.command("col.drop", { id: crate.id, tracks: [ids[0]] }, { baseRev: crate.rev }), "stale");
    const r2 = await a.svc.command("col.reorder", { id: crate.id, from: 0, to: 4 }, { baseRev: add.rev });
    const order = (await a.svc.query("lib.search", { collection: crate.id })).items.map((t) => t.id);
    expect(order[4]).toBe(ids[0]);
    const r3 = await a.svc.command("col.rename", { id: crate.id, name: "Crate 2" }, { baseRev: r2.rev });
    await a.svc.command("col.drop", { id: crate.id, tracks: [ids[1]] }, { baseRev: r3.rev });
    expect(w.collections.get(crate.id.slice(2))!.refs).toHaveLength(4);
    await fails(a.svc.command("col.remove", { id: crate.id }), "confirm");
    await a.svc.command("col.remove", { id: crate.id }, { confirm: true });
    expect(w.collections.get(crate.id.slice(2))).toBeUndefined();
    await fails(a.svc.command("col.add", { id: folder.id, tracks: ids }), "invalid");
  });
  it("playlists: positions are only trusted at the revision they were read", async () => {
    const w = await libWorld(20); const a = await ready(w, "operator", "A"), b = await ready(w, "operator", "B");
    const ids = (await a.svc.query("lib.search", { limit: 5 })).items.map((t) => t.id);
    const pl = await a.svc.command("pl.create", { name: "Friday", tracks: ids });
    const added = await a.svc.command("pl.add", { id: pl.id, tracks: [(await a.svc.query("lib.search", { offset: 10, limit: 1 })).items[0].id] }, { baseRev: pl.rev });
    await fails(b.svc.command("pl.drop", { id: pl.id, indices: [0] }, { baseRev: pl.rev }), "stale");
    expect(w.playlists.get(pl.id.slice(3))!.refs).toHaveLength(6);
    const mv = await a.svc.command("pl.move", { id: pl.id, from: 5, to: 0 }, { baseRev: added.rev });
    await a.svc.command("pl.drop", { id: pl.id, indices: [1, 2] }, { baseRev: mv.rev });
    expect(w.playlists.get(pl.id.slice(3))!.refs).toHaveLength(4);
    await fails(a.svc.command("pl.remove", { id: pl.id }), "confirm");
  });
});

describe("permissions", () => {
  it("an observer can browse but not edit or import; a library role may", async () => {
    const w = await libWorld(10); const o = await ready(w, "observer", "O");
    const id = (await o.svc.query("lib.search", { limit: 1 })).items[0].id;
    await fails(o.svc.command("lib.rate", { id, rating: 3 }), "forbidden");
    await fails(o.svc.command("col.create", { name: "x" }), "forbidden");
    await fails(o.svc.command("pl.create", { name: "x" }), "forbidden");
    await fails(o.svc.query("import.config", {}), "forbidden");
    const l = await ready(w, "library", "L");
    await l.svc.command("lib.rate", { id, rating: 3 });
    expect(w.library.getState().tracks.filter((t) => t.rating === 3)).toHaveLength(1);
  });
  it("without an importer the import operations say so rather than failing obscurely", async () => {
    const w = await libWorld(5); const { svc } = await ready(w);
    await fails(svc.query("import.config", {}), "unavailable");
  });
});

describe("import operations (status, ownership, cleanup)", () => {
  function fakePort() {
    const rows = new Map<string, ImportRow & { owner: string }>(); const cancelled: string[] = []; let n = 0;
    const port: ImportPort = {
      config: async () => ({ enabled: true, destinations: [{ id: "default", label: "Imports" }], maxBytes: 1e9, chunkBytes: 24576, extensions: ["mp3"], notes: [] }),
      status: (owner) => [...rows.values()].filter((r) => r.owner === owner),
      begin: async (owner, name, size) => { const id = `up${String(++n).padStart(8, "0")}`; rows.set(id, { id, name, size, received: 0, state: "uploading", owner }); return { upload: id, chunkBytes: 24576 }; },
      chunk: async (owner, id, _i, bytes) => { const r = rows.get(id); if (!r || r.owner !== owner) throw new DistError("unknown", "no"); r.received += bytes.length; return r.received; },
      commit: async (owner, id) => { const r = rows.get(id); if (!r || r.owner !== owner) throw new DistError("unknown", "no"); r.state = "done"; return { ...r }; },
      cancel: async (_o, id) => { cancelled.push(id); const r = rows.get(id); if (r) r.state = "cancelled"; },
    };
    return { port, rows, cancelled };
  }
  it("runs begin → chunk → commit, validates inputs, and shows each remote only its own uploads", async () => {
    const f = fakePort(); const w = await libWorld(5, f.port); const a = await ready(w, "operator", "A"), b = await ready(w, "operator", "B");
    expect((await a.svc.query("import.config", {})).enabled).toBe(true);
    await fails(a.svc.command("import.begin", { name: "../evil.mp3", size: 10 }), "invalid");
    await fails(a.svc.command("import.begin", { name: "a.exe", size: 10 }), "invalid");
    await fails(a.svc.command("import.begin", { name: "a.mp3", size: 0 }), "invalid");
    await fails(a.svc.command("import.begin", { name: "a.mp3", size: 5e9 }), "invalid");
    const up = await a.svc.command("import.begin", { name: "a.mp3", size: 100 });
    await fails(a.svc.command("import.chunk", { upload: up.upload, index: 0, b64: "***" }), "invalid");
    expect((await a.svc.command("import.chunk", { upload: up.upload, index: 0, b64: btoa("x".repeat(100)) })).received).toBe(100);
    expect((await a.svc.query("import.status", {})).items).toHaveLength(1);
    expect((await b.svc.query("import.status", {})).items).toHaveLength(0);
    await fails(b.svc.command("import.chunk", { upload: up.upload, index: 0, b64: btoa("y") }), "unknown");
    expect((await a.svc.command("import.commit", { upload: up.upload, sha256: "a".repeat(64) })).state).toBe("done");
  });
  it("abandons a transfer whose sender disconnects", async () => {
    const f = fakePort(); const w = await libWorld(5, f.port); const a = await ready(w);
    const up = await a.svc.command("import.begin", { name: "a.mp3", size: 100 });
    a.ref.lb!.sever?.();
    await new Promise((r) => setTimeout(r, 30));
    expect(f.cancelled).toContain(up.upload);
  });
});
