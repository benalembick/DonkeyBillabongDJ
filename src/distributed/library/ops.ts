/**
 * WP4 operation definitions for the remote library and preparation tools: browsing, searching, metadata / rating / tag
 * editing, crates and playlists, and the controlled import (upload) workflow.
 *
 * Every id that crosses the wire is opaque: tracks use the master's TrackIdIndex ids, collections use the namespaced
 * ids of src/remote/organise.ts ("c:<id>", "pl:<id>"). A file path never appears in an input or an output.
 * Everything is a validated, registered operation; revisions (`baseRev`) make shared edits optimistic and detectable.
 */
import { isFiniteNumber, type CollectionDetail, type CollectionsPage, type LibraryPage, type LibraryQuery, type TrackDetail } from "../../remote/protocol";
import type { Parsed } from "../contracts";
import type { OperationRegistry } from "../registry";
import type { OpMap } from "../service";

export const MAX_IDS = 200;
export const IMPORT_CHUNK_BYTES = 24 * 1024;
export const IMPORT_EXTENSIONS = ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "aiff", "aif"] as const;
export const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

export interface TrackRev { rev: number }
export interface CollectionsPaged extends Omit<CollectionsPage, "items"> { items: CollectionsPage["items"]; total: number; offset: number; nextOffset: number | null; /** Current revision of each editable item on this page ("c:<id>" / "pl:<id>"): send it back as `baseRev` when editing. */ revs: Record<string, number> }
export interface TagRow { id: string; name: string; category: string }
export interface ImportDestination { id: string; label: string }
export type ImportState = "uploading" | "verifying" | "queued" | "analysing" | "done" | "duplicate" | "failed" | "cancelled";
export interface ImportRow {
  id: string; name: string; size: number; received: number; state: ImportState; /** Opaque id of the new (or existing duplicate) track. */ track?: string; message?: string;
}
export interface ImportConfig { enabled: boolean; destinations: ImportDestination[]; maxBytes: number; chunkBytes: number; extensions: readonly string[]; notes: string[] }

export interface LibraryOps extends OpMap {
  "lib.search": { in: LibraryQuery; out: LibraryPage };
  "lib.collections": { in: { offset?: number; limit?: number }; out: CollectionsPaged };
  "lib.collection": { in: { id: string }; out: CollectionDetail | { gone: true } };
  "lib.track": { in: { id: string }; out: { detail: TrackDetail | null; rev: number; fields: TrackFields | null } };
  "lib.tags": { in: Record<string, never>; out: { rev: number; tags: TagRow[] } };
  "lib.rate": { in: { id: string; rating: number }; out: TrackRev };
  "lib.edit": { in: { id: string; patch: MetaPatch }; out: TrackRev };
  "lib.bulk": { in: { ids: string[]; rating?: number; addTags?: string[]; removeTags?: string[]; genre?: string }; out: { changed: number } };
  "lib.tagCreate": { in: { category: string; name: string }; out: TagRow };
  "col.create": { in: { name: string; kind?: "crate" | "folder"; parent?: string | null; tracks?: string[] }; out: { id: string; rev: number } };
  "col.rename": { in: { id: string; name: string }; out: { rev: number } };
  "col.remove": { in: { id: string }; out: { removed: true } };
  "col.move": { in: { id: string; parent: string | null; position?: number }; out: { rev: number } };
  "col.add": { in: { id: string; tracks: string[]; index?: number }; out: { added: number; rev: number } };
  "col.drop": { in: { id: string; tracks: string[] }; out: { rev: number } };
  "col.reorder": { in: { id: string; from: number; to: number }; out: { rev: number } };
  "pl.create": { in: { name: string; tracks?: string[] }; out: { id: string; rev: number } };
  "pl.add": { in: { id: string; tracks: string[]; index?: number }; out: { added: number; rev: number } };
  "pl.drop": { in: { id: string; indices: number[] }; out: { rev: number } };
  "pl.move": { in: { id: string; from: number; to: number }; out: { rev: number } };
  "pl.remove": { in: { id: string }; out: { removed: true } };
  "import.config": { in: Record<string, never>; out: ImportConfig };
  "import.status": { in: Record<string, never>; out: { items: ImportRow[] } };
  "import.begin": { in: { name: string; size: number; destination?: string }; out: { upload: string; chunkBytes: number } };
  "import.chunk": { in: { upload: string; index: number; b64: string }; out: { received: number } };
  "import.commit": { in: { upload: string; sha256: string }; out: ImportRow };
  "import.cancel": { in: { upload: string }; out: { cancelled: true } };
}

export interface MetaPatch { title?: string; artist?: string; album?: string; genre?: string; year?: number }
/** The editable fields of a track as the editor shows them, with the revision they were read at. */
export interface TrackFields { title: string; artist: string; album: string; genre: string; year: number | null; rating: number; tagIds: string[]; analysed: boolean; analysis: "analysed" | "unanalysed" | "partial"; added: number | null }

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
const TRACK_ID = /^[a-z0-9]{8,24}$/;
const COL_ID = /^(?:(?:c|pl):)?[A-Za-z0-9_-]{1,80}$/;
const TAG_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f]/;
const text = (v: unknown, max: number, min = 0): string | null => (typeof v === "string" && v.length <= max && v.trim().length >= min && !CTRL.test(v) ? v.trim() : null);
const idList = (v: unknown, max = MAX_IDS): string[] | null => (Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && TRACK_ID.test(x)) ? (v as string[]) : null);
const tagList = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === "string" && TAG_ID.test(x)) ? (v as string[]) : null);
const posInt = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const trackId = (v: unknown): v is string => typeof v === "string" && TRACK_ID.test(v);
const colId = (v: unknown): v is string => typeof v === "string" && COL_ID.test(v);

export function parseLibraryQuery(raw: unknown): Parsed<LibraryQuery> {
  const o = obj(raw) ?? {};
  const q: LibraryQuery = {};
  for (const k of ["q", "artist", "album", "genre", "key"] as const) if (o[k] !== undefined) { const t = text(o[k], 80); if (t === null) return fail(`bad ${k}`); q[k] = t; }
  for (const k of ["bpmMin", "bpmMax", "yearMin", "yearMax", "energyMin", "energyMax", "ratingMin"] as const) if (o[k] !== undefined) { if (!isFiniteNumber(o[k]) || Math.abs(o[k] as number) > 100_000) return fail(`bad ${k}`); q[k] = o[k] as number; }
  if (o.sort !== undefined) { if (!["title", "artist", "bpm", "added", "year"].includes(o.sort as string)) return fail("bad sort"); q.sort = o.sort as LibraryQuery["sort"]; }
  if (o.dir !== undefined) { if (o.dir !== "asc" && o.dir !== "desc") return fail("bad direction"); q.dir = o.dir; }
  if (o.offset !== undefined) { if (!posInt(o.offset, 5_000_000)) return fail("bad offset"); q.offset = o.offset; }
  if (o.limit !== undefined) { if (!Number.isInteger(o.limit) || (o.limit as number) < 1 || (o.limit as number) > 50) return fail("limit must be 1 to 50"); q.limit = o.limit as number; }
  if (o.collection !== undefined) { if (typeof o.collection !== "string" || !/^[a-z]{1,3}:[A-Za-z0-9_.-]{1,100}(:[A-Za-z0-9_.-]{1,100})?$/.test(o.collection)) return fail("bad collection"); q.collection = o.collection; }
  if (o.tag !== undefined) { if (typeof o.tag !== "string" || !TAG_ID.test(o.tag)) return fail("bad tag"); q.tag = o.tag; }
  if (o.family !== undefined) { if (!["approved", "unsuitable", "unreviewed"].includes(o.family as string)) return fail("bad family"); q.family = o.family as LibraryQuery["family"]; }
  if (o.content !== undefined) { if (!["clean", "explicit", "unverified"].includes(o.content as string)) return fail("bad content"); q.content = o.content as LibraryQuery["content"]; }
  if (o.analysis !== undefined) { if (o.analysis !== "analysed" && o.analysis !== "unanalysed") return fail("bad analysis filter"); q.analysis = o.analysis; }
  return { ok: true, value: q };
}

export function defineLibraryOps(reg: OperationRegistry): OperationRegistry {
  const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
  return reg
    .define<LibraryQuery>({ id: "lib.search", kind: "query", idempotent: true, cap: "library.browse", parse: parseLibraryQuery })
    .define<{ offset?: number; limit?: number }>({
      id: "lib.collections", kind: "query", idempotent: true, cap: "collections.browse",
      parse(raw) {
        const o = obj(raw) ?? {};
        if (o.offset !== undefined && !posInt(o.offset, 100_000)) return fail("bad offset");
        if (o.limit !== undefined && (!Number.isInteger(o.limit) || (o.limit as number) < 1 || (o.limit as number) > 200)) return fail("limit must be 1 to 200");
        return ok({ ...(o.offset === undefined ? {} : { offset: o.offset as number }), ...(o.limit === undefined ? {} : { limit: o.limit as number }) });
      },
    })
    .define<{ id: string }>({
      id: "lib.collection", kind: "query", idempotent: true, cap: "collections.browse",
      parse(raw) { const o = obj(raw); return o && typeof o.id === "string" && /^[a-z]{1,3}:[A-Za-z0-9_.-]{1,100}(:[A-Za-z0-9_.-]{1,100})?$/.test(o.id) ? ok({ id: o.id }) : fail("bad collection id"); },
    })
    .define<{ id: string }>({ id: "lib.track", kind: "query", idempotent: true, cap: "library.browse", parse(raw) { const o = obj(raw); return o && trackId(o.id) ? ok({ id: o.id }) : fail("bad track id"); } })
    .define<Record<string, never>>({ id: "lib.tags", kind: "query", idempotent: true, cap: "library.browse", parse: (raw) => (raw === undefined || obj(raw) ? ok({}) : fail("expected an object")) })
    .define<{ id: string; rating: number }>({
      id: "lib.rate", kind: "command", idempotent: true, cap: "library.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !trackId(o.id)) return fail("bad track id"); if (!Number.isInteger(o.rating) || (o.rating as number) < 0 || (o.rating as number) > 5) return fail("rating must be 0 to 5"); return ok({ id: o.id, rating: o.rating as number }); },
    })
    .define<{ id: string; patch: MetaPatch }>({
      // Changes the tags inside the audio file on the master's disk, so it is always confirmed.
      id: "lib.edit", kind: "command", idempotent: true, cap: "library.edit", revisioned: true, confirm: true,
      parse(raw) {
        const o = obj(raw); if (!o || !trackId(o.id)) return fail("bad track id");
        const p = obj(o.patch); if (!p) return fail("expected a patch");
        const out: MetaPatch = {};
        for (const k of ["title", "artist", "album", "genre"] as const) if (p[k] !== undefined) { const t = text(p[k], 200, k === "title" ? 1 : 0); if (t === null) return fail(`bad ${k}`); out[k] = t; }
        if (p.year !== undefined) { if (!Number.isInteger(p.year) || (p.year as number) < 1000 || (p.year as number) > 2200) return fail("bad year"); out.year = p.year as number; }
        if (Object.keys(p).some((k) => !["title", "artist", "album", "genre", "year"].includes(k))) return fail("unknown field");
        if (!Object.keys(out).length) return fail("nothing to change");
        return ok({ id: o.id, patch: out });
      },
    })
    .define<LibraryOps["lib.bulk"]["in"]>({
      id: "lib.bulk", kind: "command", idempotent: true, cap: "library.edit",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        const ids = idList(o.ids); if (!ids || !ids.length) return fail("1 to 200 track ids");
        const out: LibraryOps["lib.bulk"]["in"] = { ids };
        if (o.rating !== undefined) { if (!Number.isInteger(o.rating) || (o.rating as number) < 0 || (o.rating as number) > 5) return fail("rating must be 0 to 5"); out.rating = o.rating as number; }
        if (o.addTags !== undefined) { const t = tagList(o.addTags); if (!t) return fail("bad tags"); out.addTags = t; }
        if (o.removeTags !== undefined) { const t = tagList(o.removeTags); if (!t) return fail("bad tags"); out.removeTags = t; }
        if (o.genre !== undefined) { const g = text(o.genre, 80); if (g === null) return fail("bad genre"); out.genre = g; }
        if (out.rating === undefined && !out.addTags?.length && !out.removeTags?.length && out.genre === undefined) return fail("nothing to change");
        return ok(out);
      },
      // Changing many tracks at once is the one place a slip is expensive: ask first.
      resolve: (input) => ({ cap: "library.edit", confirm: input.ids.length > 25 }),
    })
    .define<{ category: string; name: string }>({
      id: "lib.tagCreate", kind: "command", idempotent: true, cap: "library.edit",
      parse(raw) { const o = obj(raw); if (!o) return fail("expected an object"); const n = text(o.name, 40, 1); if (n === null) return fail("bad tag name"); if (typeof o.category !== "string" || !/^[a-z]{3,20}$/.test(o.category)) return fail("bad category"); return ok({ category: o.category, name: n }); },
    })
    .define<LibraryOps["col.create"]["in"]>({
      id: "col.create", kind: "command", idempotent: false, cap: "collections.edit",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        const name = text(o.name, 80, 1); if (name === null) return fail("bad name");
        if (o.kind !== undefined && o.kind !== "crate" && o.kind !== "folder") return fail("bad kind");
        if (o.parent !== undefined && o.parent !== null && !colId(o.parent)) return fail("bad parent");
        const tracks = o.tracks === undefined ? undefined : idList(o.tracks); if (tracks === null) return fail("bad tracks");
        return ok({ name, ...(o.kind ? { kind: o.kind as "crate" | "folder" } : {}), ...(o.parent !== undefined ? { parent: o.parent as string | null } : {}), ...(tracks ? { tracks } : {}) });
      },
    })
    .define<{ id: string; name: string }>({
      id: "col.rename", kind: "command", idempotent: true, cap: "collections.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); const n = text(o.name, 80, 1); return n === null ? fail("bad name") : ok({ id: o.id, name: n }); },
    })
    .define<{ id: string }>({ id: "col.remove", kind: "command", idempotent: true, cap: "collections.edit", confirm: true, revisioned: true, parse(raw) { const o = obj(raw); return o && colId(o.id) ? ok({ id: o.id }) : fail("bad id"); } })
    .define<{ id: string; parent: string | null; position?: number }>({
      id: "col.move", kind: "command", idempotent: true, cap: "collections.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); if (o.parent !== null && !colId(o.parent)) return fail("bad parent"); if (o.position !== undefined && !posInt(o.position, 100_000)) return fail("bad position"); return ok({ id: o.id, parent: o.parent as string | null, ...(o.position === undefined ? {} : { position: o.position as number }) }); },
    })
    .define<{ id: string; tracks: string[]; index?: number }>({
      id: "col.add", kind: "command", idempotent: true, cap: "collections.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); const t = idList(o.tracks); if (!t || !t.length) return fail("1 to 200 track ids"); if (o.index !== undefined && !posInt(o.index, 1_000_000)) return fail("bad index"); return ok({ id: o.id, tracks: t, ...(o.index === undefined ? {} : { index: o.index as number }) }); },
    })
    .define<{ id: string; tracks: string[] }>({
      id: "col.drop", kind: "command", idempotent: true, cap: "collections.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); const t = idList(o.tracks); return t && t.length ? ok({ id: o.id, tracks: t }) : fail("1 to 200 track ids"); },
    })
    .define<{ id: string; from: number; to: number }>({
      id: "col.reorder", kind: "command", idempotent: false, cap: "collections.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); return posInt(o.from, 1_000_000) && posInt(o.to, 1_000_000) ? ok({ id: o.id, from: o.from as number, to: o.to as number }) : fail("bad position"); },
    })
    .define<{ name: string; tracks?: string[] }>({
      id: "pl.create", kind: "command", idempotent: false, cap: "playlists.edit",
      parse(raw) { const o = obj(raw); if (!o) return fail("expected an object"); const n = text(o.name, 80, 1); if (n === null) return fail("bad name"); const t = o.tracks === undefined ? undefined : idList(o.tracks); if (t === null) return fail("bad tracks"); return ok({ name: n, ...(t ? { tracks: t } : {}) }); },
    })
    .define<{ id: string; tracks: string[]; index?: number }>({
      id: "pl.add", kind: "command", idempotent: false, cap: "playlists.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); const t = idList(o.tracks); if (!t || !t.length) return fail("1 to 200 track ids"); if (o.index !== undefined && !posInt(o.index, 1_000_000)) return fail("bad index"); return ok({ id: o.id, tracks: t, ...(o.index === undefined ? {} : { index: o.index as number }) }); },
    })
    .define<{ id: string; indices: number[] }>({
      // Indices are positions, so a stale revision (the list shifted) must be refused rather than removing the wrong rows.
      id: "pl.drop", kind: "command", idempotent: false, cap: "playlists.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); if (!Array.isArray(o.indices) || !o.indices.length || o.indices.length > MAX_IDS || !o.indices.every((x) => posInt(x, 1_000_000))) return fail("1 to 200 positions"); return ok({ id: o.id, indices: o.indices as number[] }); },
    })
    .define<{ id: string; from: number; to: number }>({
      id: "pl.move", kind: "command", idempotent: false, cap: "playlists.edit", revisioned: true,
      parse(raw) { const o = obj(raw); if (!o || !colId(o.id)) return fail("bad id"); return posInt(o.from, 1_000_000) && posInt(o.to, 1_000_000) ? ok({ id: o.id, from: o.from as number, to: o.to as number }) : fail("bad position"); },
    })
    .define<{ id: string }>({ id: "pl.remove", kind: "command", idempotent: true, cap: "playlists.edit", confirm: true, revisioned: true, parse(raw) { const o = obj(raw); return o && colId(o.id) ? ok({ id: o.id }) : fail("bad id"); } })
    .define<Record<string, never>>({ id: "import.config", kind: "query", idempotent: true, cap: "library.import", parse: (raw) => (raw === undefined || obj(raw) ? ok({}) : fail("expected an object")) })
    .define<Record<string, never>>({ id: "import.status", kind: "query", idempotent: true, cap: "library.import", parse: (raw) => (raw === undefined || obj(raw) ? ok({}) : fail("expected an object")) })
    .define<{ name: string; size: number; destination?: string }>({
      id: "import.begin", kind: "command", idempotent: false, cap: "library.import",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        const name = text(o.name, 200, 1); if (name === null || /[\\/:*?"<>|]/.test(name)) return fail("bad file name");
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
        if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) return fail(`only ${IMPORT_EXTENSIONS.join(", ")} files can be imported`);
        if (!Number.isInteger(o.size) || (o.size as number) < 1 || (o.size as number) > MAX_IMPORT_BYTES) return fail("bad file size");
        if (o.destination !== undefined && (typeof o.destination !== "string" || !/^[a-z0-9-]{1,32}$/.test(o.destination))) return fail("bad destination");
        return ok({ name, size: o.size as number, ...(o.destination === undefined ? {} : { destination: o.destination as string }) });
      },
    })
    .define<{ upload: string; index: number; b64: string }>({
      // Same index = same bytes at the same offset, so a chunk is safe to send again.
      id: "import.chunk", kind: "command", idempotent: true, cap: "library.import",
      parse(raw) {
        const o = obj(raw); if (!o || typeof o.upload !== "string" || !/^[A-Za-z0-9_-]{8,40}$/.test(o.upload)) return fail("bad upload");
        if (!posInt(o.index, 100_000)) return fail("bad chunk index");
        if (typeof o.b64 !== "string" || o.b64.length === 0 || o.b64.length > Math.ceil((IMPORT_CHUNK_BYTES * 4) / 3) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(o.b64)) return fail("bad chunk data");
        return ok({ upload: o.upload, index: o.index as number, b64: o.b64 });
      },
    })
    .define<{ upload: string; sha256: string }>({
      id: "import.commit", kind: "command", idempotent: true, cap: "library.import",
      parse(raw) { const o = obj(raw); if (!o || typeof o.upload !== "string" || !/^[A-Za-z0-9_-]{8,40}$/.test(o.upload)) return fail("bad upload"); if (typeof o.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(o.sha256)) return fail("bad checksum"); return ok({ upload: o.upload, sha256: o.sha256 }); },
    })
    .define<{ upload: string }>({ id: "import.cancel", kind: "command", idempotent: true, cap: "library.import", parse(raw) { const o = obj(raw); return o && typeof o.upload === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(o.upload) ? ok({ upload: o.upload }) : fail("bad upload"); } });
}
