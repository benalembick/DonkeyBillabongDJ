/**
 * WP4 master side of the remote library. Runs in the master's renderer, next to the real stores, and binds the
 * operations of ./ops.ts to them. Nothing here owns data: every read goes through the shared read model the mobile
 * remote already uses (src/remote/organise.ts, librarySearch.ts) and every write goes through the same store method
 * the desktop UI calls, so a remote edit and a local edit are the same edit.
 *
 * Shared editing is optimistic: the caller sends the revision it last read (`baseRev`); a changed entity is refused as
 * "stale" instead of being overwritten. A revision is a hash of the entity's editable content, so it needs no storage
 * and survives a restart. Large result sets are paged and bounded; the whole library is never sent.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { LibraryStore } from "../../library/LibraryStore";
import type { PlaylistStore } from "../../library/PlaylistStore";
import type { CollectionStore, Collection } from "../../library/CollectionStore";
import type { TrackIntelligenceStore, TagCategory } from "../../library/TrackIntelligenceStore";
import type { TagPatch } from "../../library/tags";
import { buildContext } from "../../library/query/context";
import { collectionDetail, collectionRefs, listCollections, trackDetail, type OrganiseSources } from "../../remote/organise";
import { searchLibrary, toRemoteTrack } from "../../remote/librarySearch";
import type { TrackIdIndex } from "../../remote/trackIds";
import { ROLE_CAPS, DistError } from "../contracts";
import type { Handlers, HandlerCtx, StateSource } from "../service";
import type { PlaylistRevisions } from "../slice";
import { MAX_IMPORT_BYTES, type CollectionsPaged, type ImportConfig, type ImportRow, type LibraryOps, type MetaPatch, type TrackFields } from "./ops";

/** The controlled import workflow (implemented against the master's file system by ./importer.ts). */
export interface ImportPort {
  config(): Promise<ImportConfig>;
  status(owner: string): ImportRow[];
  begin(owner: string, name: string, size: number, destination: string | undefined): Promise<{ upload: string; chunkBytes: number }>;
  chunk(owner: string, upload: string, index: number, bytes: Uint8Array): Promise<number>;
  commit(owner: string, upload: string, sha256: string): Promise<ImportRow>;
  cancel(owner: string, upload: string): Promise<void>;
}

export interface LibraryDeps {
  library: Pick<LibraryStore, "getState" | "getByRef" | "on">;
  playlists: PlaylistStore;
  collections: CollectionStore;
  intel: TrackIntelligenceStore;
  organise: OrganiseSources;
  ids: TrackIdIndex;
  playlistRevisions: PlaylistRevisions;
  edit: {
    setRating(ref: string, rating: number): Promise<void>;
    updateMetadata(ref: string, patch: TagPatch): Promise<{ ok: boolean; error?: string }>;
  };
  importer?: ImportPort;
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function trackFields(t: TrackInfo, intel: TrackIntelligenceStore): TrackFields {
  const rec = intel.getState().records[t.ref];
  const analysed = t.bpm != null && t.key != null;
  return {
    title: t.title ?? "", artist: t.artist ?? "", album: t.album ?? "", genre: t.genre ?? rec?.genre ?? "", year: t.year ?? rec?.year ?? null, rating: t.rating ?? 0,
    tagIds: [...(rec?.tagIds ?? [])].sort(), analysed, analysis: analysed ? "analysed" : t.bpm == null && t.key == null ? "unanalysed" : "partial", added: t.addedAt ?? null,
  };
}
/** What a track's revision covers: the fields an editor can change. */
export const trackRev = (t: TrackInfo, intel: TrackIntelligenceStore): number => { const f = trackFields(t, intel); return fnv(JSON.stringify([f.title, f.artist, f.album, f.genre, f.year, f.rating, f.tagIds])); };
export const collectionRev = (c: Collection): number => fnv(`${c.id}|${c.updatedAt}|${c.name}|${c.parentId ?? ""}|${c.position}|${c.refs.length}|${c.smart ? "s" : ""}`);

const PAGE_DEFAULT = 100;

export function libraryHandlers(d: LibraryDeps): Handlers {
  const perms = (ctx: HandlerCtx) => ({ events: (ROLE_CAPS[ctx.caller.role] as readonly string[]).includes("events.view") });
  let indexed = false;
  const refOf = (id: string): string => {
    let ref = d.ids.refFor(id);
    // After a restart the id map is empty until something lists the library; rebuild it once, then the id either resolves or is truly gone.
    if (!ref && !indexed) { d.ids.index(d.library.getState().tracks); indexed = true; ref = d.ids.refFor(id); }
    if (!ref || !d.library.getByRef(ref)) throw new DistError("unknown", "That track is no longer in the master's library");
    return ref;
  };
  const refsOf = (ids: string[]): string[] => { const out: string[] = []; for (const id of ids) { const r = d.ids.refFor(id) ?? (indexed ? null : (d.ids.index(d.library.getState().tracks), indexed = true, d.ids.refFor(id))); if (r && d.library.getByRef(r)) out.push(r); } return [...new Set(out)]; };
  const stale = (what: string) => new DistError("stale", `${what} changed on the master since you loaded it; reload and try again`);
  const checkRev = (ctx: HandlerCtx, cur: number, what: string) => { if (ctx.baseRev !== undefined && ctx.baseRev !== cur) throw stale(what); };
  const stored = (id: string): Collection => { const c = d.collections.get(id); if (!c) throw new DistError("unknown", "That crate no longer exists"); return c; };
  const manual = (id: string): Collection => { const c = stored(id); if (c.kind !== "crate" || c.smart) throw new DistError("invalid", "Only a manual crate holds a fixed list of tracks"); return c; };
  const plRev = (id: string): number => { const r = d.playlistRevisions.of(id); if (r === undefined) throw new DistError("unknown", "That playlist no longer exists"); return r; };
  const importer = (): ImportPort => { if (!d.importer) throw new DistError("unavailable", "Importing files is not available on this master"); return d.importer; };

  const h: Handlers = {
    "lib.search": ((q: LibraryOps["lib.search"]["in"], ctx) => {
      const org = d.organise, p = perms(ctx);
      let only: Set<string> | undefined;
      const context = () => buildContext({ tracks: org.tracks(), collections: org.collections(), playlists: org.playlists(), intel: org.intel(), resolved: org.resolved });
      if (q.collection) {
        const r = collectionRefs(org, q.collection, p, context());
        if (!r.found) return { total: 0, offset: 0, items: [], nextOffset: null, tookMs: 0, gone: true };
        only = new Set(r.refs);
      }
      return searchLibrary({ tracks: d.library.getState().tracks, only }, { ...q, limit: Math.min(50, q.limit ?? 30) }, d.ids, undefined, undefined, { rich: org, ctx: context, rev: d.library.getState().tracks.length });
    }) as Handlers[string],

    "lib.collections": ((input: LibraryOps["lib.collections"]["in"], ctx) => {
      const page = listCollections(d.organise, perms(ctx), 0);
      const offset = input.offset ?? 0, limit = input.limit ?? PAGE_DEFAULT;
      const items = page.items.slice(offset, offset + limit);
      const revs: Record<string, number> = {};
      for (const it of items) {
        if (it.id.startsWith("pl:")) { const r = d.playlistRevisions.of(it.id.slice(3)); if (r !== undefined) revs[it.id] = r; }
        else if (it.id.startsWith("c:")) { const c = d.collections.get(it.id.slice(2)); if (c) revs[it.id] = collectionRev(c); }
      }
      const notes = [...page.notes.filter((n) => !/cannot create, rename, delete or reorder/.test(n)), "Crates and playlists can be created and edited from here. Smart crates, saved searches, blends, journeys, sets and events are shown read-only; edit those on the master."];
      const out: CollectionsPaged = { ...page, notes, revs, items, total: page.items.length, offset, nextOffset: offset + limit < page.items.length ? offset + limit : null, tags: offset === 0 ? page.tags.slice(0, 150) : [] };
      return out;
    }) as Handlers[string],

    "lib.collection": ((input: LibraryOps["lib.collection"]["in"], ctx) => collectionDetail(d.organise, input.id, perms(ctx), 0, d.ids) ?? { gone: true as const }) as Handlers[string],

    "lib.track": ((input: LibraryOps["lib.track"]["in"], ctx) => {
      const ref = d.ids.refFor(input.id) ?? (indexed ? null : (d.ids.index(d.library.getState().tracks), indexed = true, d.ids.refFor(input.id)));
      const t = ref ? d.library.getByRef(ref) : null;
      if (!ref || !t) return { detail: null, rev: 0, fields: null };
      return { detail: trackDetail(d.organise, ref, (x) => toRemoteTrack(x, d.ids, d.organise), perms(ctx)), rev: trackRev(t, d.intel), fields: trackFields(t, d.intel) };
    }) as Handlers[string],

    "lib.tags": (() => ({ rev: d.intel.getState().revision, tags: d.intel.getState().tags.slice(0, 400).map((t) => ({ id: t.id, name: t.name.slice(0, 40), category: String(t.category) })) })) as Handlers[string],

    "lib.rate": (async (input: LibraryOps["lib.rate"]["in"], ctx) => {
      const ref = refOf(input.id), t = d.library.getByRef(ref)!;
      checkRev(ctx, trackRev(t, d.intel), "This track");
      await d.edit.setRating(ref, input.rating);
      return { rev: trackRev(d.library.getByRef(ref) ?? t, d.intel) };
    }) as Handlers[string],

    "lib.edit": (async (input: LibraryOps["lib.edit"]["in"], ctx) => {
      const ref = refOf(input.id), t = d.library.getByRef(ref)!;
      checkRev(ctx, trackRev(t, d.intel), "This track");
      const patch: MetaPatch = input.patch;
      const res = await d.edit.updateMetadata(ref, patch as TagPatch);
      if (!res.ok) throw new DistError("unavailable", res.error ?? "The master could not write the tags (the file may be in use or read-only)");
      d.log.info("distributed", `Remote edit of tags on 1 track by ${ctx.caller.name}`);
      return { rev: trackRev(d.library.getByRef(ref) ?? t, d.intel) };
    }) as Handlers[string],

    "lib.bulk": (async (input: LibraryOps["lib.bulk"]["in"], ctx) => {
      const refs = refsOf(input.ids);
      if (!refs.length) throw new DistError("unknown", "None of those tracks are in the master's library any more");
      const known = new Set(d.intel.getState().tags.map((t) => t.id));
      for (const id of [...(input.addTags ?? []), ...(input.removeTags ?? [])]) if (!known.has(id)) throw new DistError("unknown", "One of those tags no longer exists");
      if (input.rating !== undefined) for (const r of refs) await d.edit.setRating(r, input.rating);
      if (input.addTags?.length || input.removeTags?.length || input.genre !== undefined) {
        await d.intel.bulkUpdate(refs, { ...(input.addTags?.length ? { addTagIds: input.addTags } : {}), ...(input.removeTags?.length ? { removeTagIds: input.removeTags } : {}), ...(input.genre !== undefined ? { genre: input.genre || null } : {}) });
      }
      d.log.info("distributed", `Remote bulk edit of ${refs.length} track(s) by ${ctx.caller.name}`);
      return { changed: refs.length };
    }) as Handlers[string],

    "lib.tagCreate": (async (input: LibraryOps["lib.tagCreate"]["in"]) => {
      const tag = await d.intel.createTag(input.category as TagCategory, input.name);
      return { id: tag.id, name: tag.name, category: String(tag.category) };
    }) as Handlers[string],

    // ── crates ─────────────────────────────────────────────────────────────────
    "col.create": ((input: LibraryOps["col.create"]["in"]) => {
      const parent = input.parent ? rawId(input.parent) : null;
      if (parent && d.collections.get(parent)?.kind !== "folder") throw new DistError("invalid", "The parent must be a folder");
      const refs = input.tracks ? refsOf(input.tracks) : [];
      const c = input.kind === "folder" ? d.collections.createFolder(input.name, parent) : d.collections.createCrate(input.name, refs, parent);
      return { id: `c:${c.id}`, rev: collectionRev(d.collections.get(c.id)!) };
    }) as Handlers[string],
    "col.rename": ((input: LibraryOps["col.rename"]["in"], ctx) => { const c = stored(rawId(input.id)); checkRev(ctx, collectionRev(c), "This crate"); d.collections.rename(c.id, input.name); return { rev: collectionRev(stored(c.id)) }; }) as Handlers[string],
    "col.remove": (async (input: LibraryOps["col.remove"]["in"], ctx) => { const c = d.collections.get(rawId(input.id)); if (!c) return { removed: true as const }; checkRev(ctx, collectionRev(c), "This crate"); await d.collections.remove(c.id); return { removed: true as const }; }) as Handlers[string],
    "col.move": ((input: LibraryOps["col.move"]["in"], ctx) => {
      const c = stored(rawId(input.id)); checkRev(ctx, collectionRev(c), "This crate");
      if (!d.collections.move(c.id, input.parent ? rawId(input.parent) : null, input.position)) throw new DistError("invalid", "That move is not allowed (folders cannot go inside themselves, and only folders hold other items)");
      return { rev: collectionRev(stored(c.id)) };
    }) as Handlers[string],
    "col.add": ((input: LibraryOps["col.add"]["in"], ctx) => { const c = manual(rawId(input.id)); checkRev(ctx, collectionRev(c), "This crate"); const added = d.collections.addTracks(c.id, refsOf(input.tracks), input.index); return { added, rev: collectionRev(stored(c.id)) }; }) as Handlers[string],
    "col.drop": ((input: LibraryOps["col.drop"]["in"], ctx) => { const c = manual(rawId(input.id)); checkRev(ctx, collectionRev(c), "This crate"); d.collections.removeTracks(c.id, refsOf(input.tracks)); return { rev: collectionRev(stored(c.id)) }; }) as Handlers[string],
    "col.reorder": ((input: LibraryOps["col.reorder"]["in"], ctx) => { const c = manual(rawId(input.id)); checkRev(ctx, collectionRev(c), "This crate"); if (input.from >= c.refs.length) throw new DistError("invalid", "No such position"); d.collections.reorderTrack(c.id, input.from, input.to); return { rev: collectionRev(stored(c.id)) }; }) as Handlers[string],

    // ── playlists ──────────────────────────────────────────────────────────────
    "pl.create": ((input: LibraryOps["pl.create"]["in"]) => { const p = d.playlists.create(input.name, input.tracks ? refsOf(input.tracks) : []); return { id: `pl:${p.id}`, rev: d.playlistRevisions.of(p.id) ?? 0 }; }) as Handlers[string],
    "pl.add": ((input: LibraryOps["pl.add"]["in"], ctx) => { const id = rawId(input.id); checkRev(ctx, plRev(id), "This playlist"); const added = d.playlists.addTracks(id, refsOf(input.tracks), input.index); return { added, rev: d.playlistRevisions.of(id) ?? 0 }; }) as Handlers[string],
    "pl.drop": ((input: LibraryOps["pl.drop"]["in"], ctx) => {
      const id = rawId(input.id); checkRev(ctx, plRev(id), "This playlist");
      const p = d.playlists.get(id)!; if (input.indices.some((i) => i >= p.refs.length)) throw new DistError("invalid", "No such position");
      d.playlists.removeAt(id, input.indices); return { rev: d.playlistRevisions.of(id) ?? 0 };
    }) as Handlers[string],
    "pl.move": ((input: LibraryOps["pl.move"]["in"], ctx) => { const id = rawId(input.id); checkRev(ctx, plRev(id), "This playlist"); const p = d.playlists.get(id)!; if (input.from >= p.refs.length) throw new DistError("invalid", "No such position"); d.playlists.move(id, input.from, input.to); return { rev: d.playlistRevisions.of(id) ?? 0 }; }) as Handlers[string],
    "pl.remove": (async (input: LibraryOps["pl.remove"]["in"], ctx) => { const id = rawId(input.id); if (d.playlists.get(id)) { checkRev(ctx, plRev(id), "This playlist"); await d.playlists.remove(id); } return { removed: true as const }; }) as Handlers[string],

    // ── import (upload) ────────────────────────────────────────────────────────
    "import.config": (() => importer().config()) as Handlers[string],
    "import.status": ((_i, ctx) => ({ items: importer().status(ctx.caller.session) })) as Handlers[string],
    "import.begin": (async (input: LibraryOps["import.begin"]["in"], ctx) => {
      if (input.size > MAX_IMPORT_BYTES) throw new DistError("too-large", "That file is too large to import");
      const r = await importer().begin(ctx.caller.session, input.name, input.size, input.destination);
      // A transfer that loses its sender is abandoned, never left half-written in the library folder.
      ctx.onDisconnect(() => { void d.importer?.cancel(ctx.caller.session, r.upload).catch(() => undefined); });
      return r;
    }) as Handlers[string],
    "import.chunk": (async (input: LibraryOps["import.chunk"]["in"], ctx) => importer().chunk(ctx.caller.session, input.upload, input.index, b64ToBytes(input.b64)).then((received) => ({ received }))) as Handlers[string],
    "import.commit": ((input: LibraryOps["import.commit"]["in"], ctx) => importer().commit(ctx.caller.session, input.upload, input.sha256)) as Handlers[string],
    "import.cancel": (async (input: LibraryOps["import.cancel"]["in"], ctx) => { await importer().cancel(ctx.caller.session, input.upload); return { cancelled: true as const }; }) as Handlers[string],
  };
  return h;
}

/** "c:<id>" / "pl:<id>" → the store's own id (also accepts a bare id). */
function rawId(id: string): string { const m = /^(?:c|pl):(.+)$/.exec(id); return m ? m[1] : id; }

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A tiny topic: it carries counts and a revision, never rows. A client re-reads the pages it is showing when `rev` moves. */
export function libraryTopic(d: Pick<LibraryDeps, "library" | "playlists" | "collections" | "intel">): StateSource<{ rev: number; tracks: number; analysed: number; crates: number; playlists: number; tags: number }> {
  let rev = 1, cache: { rev: number; v: { rev: number; tracks: number; analysed: number; crates: number; playlists: number; tags: number } } | null = null;
  return {
    cap: "library.browse",
    get() {
      if (cache && cache.rev === rev) return cache.v;
      const tracks = d.library.getState().tracks;
      let analysed = 0; for (const t of tracks) if (t.bpm != null && t.key != null) analysed++;
      const v = { rev, tracks: tracks.length, analysed, crates: d.collections.getState().collections.filter((c) => c.kind === "crate" && !c.smart?.placement?.startsWith("search")).length, playlists: d.playlists.getState().playlists.length, tags: d.intel.getState().tags.length };
      cache = { rev, v }; return v;
    },
    rev: () => rev,
    subscribe(cb) {
      let t: ReturnType<typeof setTimeout> | null = null;
      const bump = () => { if (t) return; t = setTimeout(() => { t = null; rev++; cb(); }, 250); };
      const offs = [d.library.on("change", bump), d.playlists.on("change", bump), d.collections.on("change", bump), d.intel.on("change", bump)];
      return () => { offs.forEach((o) => o()); if (t) clearTimeout(t); };
    },
  };
}
