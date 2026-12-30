/**
 * Portable packages: gathers a playlist / crate / Smart Crate / folder / Blend Group / AI Set / Event Set together with the music
 * and everything the app knows about those tracks, and recreates it all on another machine (Windows or macOS).
 * File and zip work happens in the main process (PackageBridge); this class only decides what goes in and where it lands.
 */
import type { TrackInfo } from "../core/engine/types";
import type { PackageBridge, PackageProgress, AudioFileRef } from "../platform";
import type { Collection, CollectionStore } from "../library/CollectionStore";
import type { PlaylistStore } from "../library/PlaylistStore";
import type { IntelligenceTag, TrackIntelligenceStore, TagCategory, IntelligencePatch } from "../library/TrackIntelligenceStore";
import type { PreparationStore } from "../preparation/PreparationStore";
import type { TrackPreparation } from "../preparation/types";
import type { BlendGroupService } from "../setstudio/BlendGroups";
import { migrateSet, type SetStore } from "../setstudio/SetStore";
import { newId } from "../setstudio/editor";
import { validateEvent, type EventService } from "../library/events/EventStore";
import { validateBundle, type PkBundle, type ImportPreview as PkImportPreview, type ImportResult as PkImportResult, type ImportOptions as PkImportOptions } from "../performance-keys/packs/bundle";
import {
  audioEntryName, closure, detokenise, emptyData, mentionedIds, mentionedRefs, PACKAGE_FORMAT, PACKAGE_VERSION, parseData, parseManifest, tokenise,
  type EntityRef, type PackageData, type PackageManifest, type PackedTrack, type Selected, type World,
} from "./format";

type Rec = Record<string, unknown>;
const basename = (p: string) => p.split(/[\\/]/).pop() || p;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export interface PackageDeps {
  packages: PackageBridge | null;
  appVersion: string;
  library: { getState(): { tracks: TrackInfo[] }; getByRef(ref: string): TrackInfo | null; patchTracks(t: TrackInfo[]): void };
  persistTracks: (tracks: TrackInfo[]) => Promise<void>;
  addFiles: (refs: AudioFileRef[]) => Promise<number>;
  collections: CollectionStore;
  playlists: PlaylistStore;
  intelligence: TrackIntelligenceStore;
  preparation: PreparationStore;
  blendGroups: BlendGroupService;
  sets: SetStore;
  events: EventService;
  /** Members of a crate / Smart Crate / playlist (Smart Crate rules already applied). */
  members: () => (id: string) => ReadonlySet<string> | undefined;
  log?: (level: "info" | "warn", message: string) => void;
  /** Performance Keys resources travel with packages; absent in tests or builds without them. */
  pk?: { preview(b: PkBundle): PkImportPreview; apply(b: PkBundle, o: PkImportOptions): PkImportResult };
}

export interface ExportPlan {
  items: EntityRef[];
  selected: Selected;
  /** Local tracks the package will carry (in order). */
  refs: string[];
  missing: string[];
  streaming: number;
  bytes: number;
  warnings: string[];
  summary: { playlists: number; crates: number; smartCrates: number; folders: number; blendGroups: number; sets: number; events: number };
  defaultName: string;
}
export interface ExportResult { path: string; bytes: number; tracks: number; warnings: string[] }

export interface ImportPreview {
  path: string; manifest: PackageManifest; data: PackageData; sizeBytes: number;
  /** key → ref of a copy you already own (same audio content). */
  duplicates: Map<string, string>;
  newTracks: number; newBytes: number;
  /** Performance Keys resources in the package, with what importing them would do. */
  pk?: { bundle: PkBundle; preview: PkImportPreview };
}
export interface ImportResult { tracksAdded: number; tracksReused: number; playlists: number; crates: number; smartCrates: number; folders: number; blendGroups: number; sets: number; events: number; tagsCreated: number; warnings: string[]; /** What happened to the Performance Keys resources, when the package had any. */ pk?: PkImportResult }

const INTEL_FIELDS = ["genre", "year", "energy", "danceability", "familiarity", "singalong", "contentStatus", "familySuitability", "trackVersion", "color", "notes", "reviewNotes", "reviewStatus"] as const;

export class PackageService {
  constructor(private d: PackageDeps) {}
  get available() { return !!this.d.packages; }
  private bridge(): PackageBridge { if (!this.d.packages) throw new Error("Packages can only be exported and imported in the desktop app."); return this.d.packages; }
  onProgress(cb: (p: PackageProgress) => void): () => void { return this.d.packages?.onProgress(cb) ?? (() => undefined); }

  private world(): World {
    const by = <T extends { id: string }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x as unknown as Rec & { id: string }]));
    const cols = this.d.collections.getState().collections.filter((c) => c.smart?.placement !== "search").map(cleanCollection);
    return { collections: by(cols), playlists: by(this.d.playlists.getState().playlists), blendGroups: by(this.d.blendGroups.all()), sets: by(this.d.sets.getState().sets), events: by(this.d.events.all()) };
  }

  /** What would go into a package for these items — shown to the user before anything is written. */
  async plan(items: EntityRef[]): Promise<ExportPlan> {
    const w = this.world(), selected = closure(items, w);
    const local = new Map(this.d.library.getState().tracks.filter((t) => t.source === "local").map((t) => [t.ref, t]));
    const everything = new Set(this.d.library.getState().tracks.map((t) => t.ref));
    const docs = [...selected.collections, ...selected.playlists, ...selected.blendGroups, ...selected.sets, ...selected.events];
    const mentioned = mentionedRefs(docs, everything);
    const members = this.d.members(), extra = new Set<string>();
    // A Smart Crate is rules, but the person receiving it needs the matching music: include what it matches now.
    for (const c of selected.collections as unknown as Collection[]) if (c.smart && c.kind === "crate") for (const r of members(c.id) ?? []) if (everything.has(r)) extra.add(r);
    const all = [...new Set([...mentioned, ...extra])];
    const refs = all.filter((r) => local.has(r)), streaming = all.length - refs.length;
    const sizes = refs.length ? await this.bridge().stat(refs) : [];
    const missing = sizes.filter((s) => s.size === null).map((s) => s.path), bytes = sizes.reduce((n, s) => n + (s.size ?? 0), 0);
    const warnings: string[] = [];
    if (streaming) warnings.push(`${plural(streaming, "streaming track")} can't be packaged (only music files on this computer can) and will be left out.`);
    if (missing.length) warnings.push(`${plural(missing.length, "track")} couldn't be found on disk, so their audio isn't included.`);
    const cols = selected.collections as unknown as Collection[];
    const summary = {
      playlists: selected.playlists.length, folders: cols.filter((c) => c.kind === "folder").length, crates: cols.filter((c) => c.kind === "crate" && !c.smart).length,
      smartCrates: cols.filter((c) => c.smart).length, blendGroups: selected.blendGroups.length, sets: selected.sets.length, events: selected.events.length,
    };
    const first = items[0] ? (w[({ collection: "collections", playlist: "playlists", blendGroup: "blendGroups", set: "sets", event: "events" } as const)[items[0].kind]].get(items[0].id)?.name as string | undefined) : undefined;
    return { items, selected, refs, missing, streaming, bytes, warnings, summary, defaultName: items.length === 1 && first ? first : "Package" };
  }

  async export(plan: ExportPlan, opts: { pk?: PkBundle } = {}): Promise<ExportResult | null> {
    const bridge = this.bridge(), lib = new Map(this.d.library.getState().tracks.map((t) => [t.ref, t]));
    const missing = new Set(plan.missing), present = plan.refs.filter((r) => !missing.has(r));
    const knownId = (ref: string) => this.d.preparation.forRef(ref)?.trackId ?? lib.get(ref)?.trackId ?? null;
    const unknown = present.filter((r) => !knownId(r));
    const hashed = new Map((unknown.length ? await bridge.hash(unknown) : []).map((h) => [h.path, h.id]));
    const keyOf = new Map(plan.refs.map((r, i) => [r, `t${i + 1}`]));

    const state = this.d.intelligence.getState();
    const tagById = new Map(state.tags.map((t) => [t.id, t]));
    const docs = [...plan.selected.collections, ...plan.selected.playlists, ...plan.selected.blendGroups, ...plan.selected.sets, ...plan.selected.events];
    const usedTags = new Set(mentionedIds(docs, new Set(tagById.keys())));
    for (const r of plan.refs) for (const id of state.records[r]?.tagIds ?? []) if (tagById.has(id)) usedTags.add(id);
    const ids = new Set<string>([...docs.map((x) => x.id), ...usedTags]);
    const maps = { refToKey: keyOf, ids };

    const entryOf = new Map<string, string>(), files: { entry: string; src: string }[] = [];
    present.forEach((ref, i) => { const entry = audioEntryName(i, basename(ref)); entryOf.set(ref, entry); files.push({ entry, src: ref }); });

    const tracks: PackedTrack[] = plan.refs.map((ref) => {
      const t = lib.get(ref)!, { ref: _r, artworkUrl: _a, unavailableReason: _u, resolvedFrom: _rf, source: _s, trackId: _t, ...info } = t as TrackInfo & Rec;
      const rec = state.records[ref], prep = this.d.preparation.forRef(ref);
      return {
        key: keyOf.get(ref)!, originalRef: ref, file: entryOf.get(ref) ?? null, size: 0,
        trackId: knownId(ref) ?? hashed.get(ref) ?? null, info: info as Rec,
        intelligence: rec ? tokenise((({ ref: _x, ...rest }) => rest)(rec) as unknown as Rec, maps) : null,
        preparation: prep ? ({ ...prep, refs: [] } as unknown as Rec) : null,
      };
    });
    const sizes = new Map((await bridge.stat(present)).map((s) => [s.path, s.size ?? 0]));
    for (const t of tracks) t.size = sizes.get(t.originalRef) ?? 0;

    const data: PackageData = {
      ...emptyData(), tracks,
      tags: [...usedTags].map((id) => tokenise(tagById.get(id)! as unknown as Rec, maps)),
      collections: tokenise(plan.selected.collections as Rec[], maps), playlists: tokenise(plan.selected.playlists as Rec[], maps),
      blendGroups: tokenise(plan.selected.blendGroups as Rec[], maps), sets: tokenise(plan.selected.sets as Rec[], maps), events: tokenise(plan.selected.events as Rec[], maps),
      ...(opts.pk && opts.pk.resources.length ? { pk: opts.pk } : {}),
    };
    const s = plan.summary, name = plan.defaultName;
    const manifest: PackageManifest = {
      format: PACKAGE_FORMAT, version: PACKAGE_VERSION, appVersion: this.d.appVersion, createdAt: Date.now(), name,
      counts: { tracks: tracks.length, audioFiles: files.length, audioBytes: [...sizes.values()].reduce((n, x) => n + x, 0), ...s, tags: data.tags.length },
      warnings: [...plan.warnings, ...(opts.pk?.warnings ?? [])],
      ...(opts.pk && opts.pk.resources.length ? { pk: { resources: opts.pk.resources.length, names: opts.pk.resources.slice(0, 12).map((r) => r.name) } } : {}),
      items: [
        ...(plan.selected.collections as unknown as Collection[]).map((c) => ({ kind: (c.kind === "folder" ? "folder" : c.smart ? "smart" : "collection") as "folder" | "smart" | "collection", name: c.name })),
        ...plan.selected.playlists.map((p) => ({ kind: "playlist" as const, name: String(p.name) })),
        ...plan.selected.blendGroups.map((p) => ({ kind: "blendGroup" as const, name: String(p.name) })),
        ...plan.selected.sets.map((p) => ({ kind: "set" as const, name: String(p.name) })),
        ...plan.selected.events.map((p) => ({ kind: "event" as const, name: String(p.name) })),
      ],
    };
    const r = await bridge.write({ defaultName: name, manifest: JSON.stringify(manifest, null, 1), data: JSON.stringify(data), files });
    if (!r) return null;
    this.d.log?.("info", `Exported package "${name}" (${tracks.length} tracks) to ${r.path}`);
    return { path: r.path, bytes: r.bytes, tracks: tracks.length, warnings: plan.warnings };
  }

  // ── import ──────────────────────────────────────────────────────────────────────────────
  /** Opens a package (file dialog, or a known path) and works out what is new and what you already own. Nothing is changed yet. */
  async open(path?: string): Promise<ImportPreview | null> {
    const bridge = this.bridge(), raw = path ? await bridge.read(path) : await bridge.open();
    if (!raw) return null;
    const manifest = parseManifest(raw.manifest), data = parseData(raw.data);
    const owned = this.ownedByContent(), duplicates = new Map<string, string>();
    for (const t of data.tracks) { const have = t.trackId ? owned.get(t.trackId) : undefined; if (have) duplicates.set(t.key, have); }
    const fresh = data.tracks.filter((t) => t.file && !duplicates.has(t.key));
    let pk: ImportPreview["pk"];
    if (data.pk && this.d.pk) { const v = validateBundle(data.pk); if (v.ok) pk = { bundle: v.bundle, preview: this.d.pk.preview(v.bundle) }; else this.d.log?.("warn", `Package: ${v.error}`); }
    return { path: raw.path, manifest, data, sizeBytes: raw.size, duplicates, newTracks: fresh.length, newBytes: fresh.reduce((n, t) => n + (t.size || 0), 0), ...(pk ? { pk } : {}) };
  }
  pickFolder(): Promise<string | null> { return this.bridge().pickFolder(); }

  /** content id → ref of a playable copy already in the library. */
  private ownedByContent(): Map<string, string> {
    const out = new Map<string, string>(), ok = (ref: string) => { const t = this.d.library.getByRef(ref); return !!t && t.source === "local" && !t.unavailableReason; };
    for (const p of this.d.preparation.all()) { const ref = p.refs.find(ok); if (ref) out.set(p.trackId, ref); }
    for (const t of this.d.library.getState().tracks) if (t.trackId && t.source === "local" && ok(t.ref) && !out.has(t.trackId)) out.set(t.trackId, t.ref);
    return out;
  }

  async import(preview: ImportPreview, destDir: string, opts: { pk?: PkImportOptions } = {}): Promise<ImportResult> {
    const bridge = this.bridge(), { data } = preview, warnings: string[] = [];
    const result: ImportResult = { tracksAdded: 0, tracksReused: preview.duplicates.size, playlists: 0, crates: 0, smartCrates: 0, folders: 0, blendGroups: 0, sets: 0, events: 0, tagsCreated: 0, warnings };

    // 1. music: copy what you don't already have
    const fresh = data.tracks.filter((t) => t.file && !preview.duplicates.has(t.key));
    const landed = fresh.length ? await bridge.extract({ path: preview.path, destDir, entries: fresh.map((t) => t.file!) }) : [];
    const pathOf = new Map(landed.map((l) => [l.entry, l.file]));
    const keyToRef = new Map<string, string>(preview.duplicates);
    for (const t of fresh) { const p = pathOf.get(t.file!); if (p) keyToRef.set(t.key, p); }
    const noAudio = data.tracks.filter((t) => !keyToRef.has(t.key)).length;
    if (noAudio) warnings.push(`${plural(noAudio, "track")} had no audio in the package; anything that used them points at a file that isn't here.`);

    // 2. what the app knows about those tracks (before they enter the library, so analysis finds it and doesn't redo it)
    const newTracks = fresh.filter((t) => keyToRef.has(t.key));
    for (const t of newTracks) {
      if (!t.preparation) continue;
      const rec = { ...(t.preparation as unknown as TrackPreparation), refs: [keyToRef.get(t.key)!] };
      await this.d.preparation.importRecord(rec).catch((e) => warnings.push(`Cues/beat grid for ${String(t.info.title ?? t.key)} couldn't be restored: ${String(e)}`));
    }
    const refs = newTracks.map((t) => ({ ref: keyToRef.get(t.key)!, name: basename(keyToRef.get(t.key)!) }));
    if (refs.length) await this.d.addFiles(refs);
    const patched: TrackInfo[] = [];
    for (const t of newTracks) {
      const cur = this.d.library.getByRef(keyToRef.get(t.key)!); if (!cur) continue;
      const rating = typeof t.info.rating === "number" ? t.info.rating : undefined;
      patched.push({ ...cur, ...(t.trackId ? { trackId: t.trackId } : {}), ...(rating !== undefined && !cur.rating ? { rating } : {}) });
    }
    if (patched.length) { this.d.library.patchTracks(patched); await this.d.persistTracks(patched).catch((e) => warnings.push(`Library save: ${String(e)}`)); }
    result.tracksAdded = newTracks.length;

    // 3. tags: reuse yours by category + name, create the rest
    const idMap = new Map<string, string>();
    const have = this.d.intelligence.getState().tags;
    for (const raw of data.tags) {
      const tag = raw as unknown as IntelligenceTag, oldId = String(tag.id).replace(/^@@i:/, "");
      const same = have.find((x) => x.category === tag.category && x.name.trim().toLowerCase() === String(tag.name).trim().toLowerCase());
      if (same) { idMap.set(oldId, same.id); continue; }
      const made = await this.d.intelligence.createTag(tag.category as TagCategory, String(tag.name), { color: tag.color ?? null, description: tag.description ?? "", favorite: !!tag.favorite });
      idMap.set(oldId, made.id); result.tagsCreated++;
    }
    const ctx = { keyToRef, idMap, originalRef: (key: string) => data.tracks.find((t) => t.key === key)?.originalRef };
    for (const t of newTracks) {
      if (!t.intelligence) continue;
      const rec = detokenise(t.intelligence, ctx), patch: Rec = {};
      for (const f of INTEL_FIELDS) if (rec[f] !== undefined) patch[f] = rec[f];
      patch.replaceTagIds = Array.isArray(rec.tagIds) ? rec.tagIds : [];
      await this.d.intelligence.update(keyToRef.get(t.key)!, patch as IntelligencePatch).catch((e) => warnings.push(`Track details for ${String(t.info.title ?? t.key)}: ${String(e)}`));
    }

    // 4. organisation. Ids for things this side creates are made up front so documents that refer to each other stay linked.
    const docId = (d: Rec) => String(d.id).replace(/^@@i:/, "");
    const asId = (prefix: string, docs: Rec[]) => { const m = new Map<string, string>(); for (const d of docs) m.set(docId(d), newId(prefix)); return m; };
    const groupIds = asId("grp", data.blendGroups), setIds = asId("set", data.sets), eventIds = asId("evt", data.events);
    for (const m of [groupIds, setIds, eventIds]) for (const [k, v] of m) idMap.set(k, v);
    const live = (r: string) => !!this.d.library.getByRef(r);

    for (const p of data.playlists) {
      const doc = detokenise(p, ctx) as Rec, made = this.d.playlists.create(String(doc.name ?? "Imported playlist"), (Array.isArray(doc.refs) ? doc.refs as string[] : []).filter(live));
      idMap.set(docId(p), made.id); result.playlists++;
    }
    const cols = (data.collections as unknown as Rec[]).map((c) => ({ raw: c, doc: c as unknown as Collection, oldId: docId(c) }));
    const depth = (c: { doc: Collection }): number => { let n = 0, p = c.doc.parentId; const seen = new Set<string>(); while (p && !seen.has(p)) { seen.add(p); const up = cols.find((x) => x.oldId === String(p).replace(/^@@i:/, "")); if (!up) break; n++; p = up.doc.parentId; } return n; };
    const ordered = [...cols].sort((a, b) => depth(a) - depth(b) || (a.doc.position ?? 0) - (b.doc.position ?? 0));
    const smart: { id: string; raw: Rec }[] = [];
    for (const c of ordered) {
      const doc = detokenise(c.raw, ctx) as unknown as Collection;
      const parentOld = c.doc.parentId ? String(c.doc.parentId).replace(/^@@i:/, "") : null, parent = parentOld ? idMap.get(parentOld) ?? null : null;
      let made: Collection;
      if (doc.kind === "folder") { made = this.d.collections.createFolder(doc.name, parent); result.folders++; }
      else if (doc.smart) { made = this.d.collections.createSmart(doc.name, doc.smart, parent); smart.push({ id: made.id, raw: c.raw }); result.smartCrates++; }
      else { made = this.d.collections.createCrate(doc.name, (doc.refs ?? []).filter(live), parent); result.crates++; }
      idMap.set(c.oldId, made.id);
      this.d.collections.style(made.id, doc.color ?? null, doc.icon ?? null);
      if (doc.description) this.d.collections.describe(made.id, doc.description);
      if (doc.pinned) this.d.collections.pin(made.id, true);
      if (doc.favorite) this.d.collections.favorite(made.id, true);
    }
    // Smart Crate rules may name crates that were created after them: set the rules again once every id is known.
    for (const s of smart) { const doc = detokenise(s.raw, ctx) as unknown as Collection; if (doc.smart) this.d.collections.updateSmart(s.id, doc.smart); }

    for (const g of data.blendGroups) {
      const doc = detokenise(g, ctx) as Rec, id = groupIds.get(docId(g))!;
      this.d.blendGroups.create(String(doc.name ?? "Imported group"), { ...(doc as object), id, createdAt: Date.now() } as never); result.blendGroups++;
    }
    for (const s of data.sets) {
      const doc = detokenise(s, ctx) as Rec, id = setIds.get(docId(s))!, now = Date.now();
      const parentId = typeof doc.parentId === "string" ? setIds.get(doc.parentId) ?? null : null;
      this.d.sets.save(migrateSet({ ...doc, id, parentId, createdAt: now, updatedAt: now })); result.sets++;
    }
    for (const e of data.events) {
      const doc = detokenise(e, ctx) as Rec, id = eventIds.get(docId(e))!, now = Date.now();
      this.d.events.docs.save(validateEvent({ ...doc, id, createdAt: now, updatedAt: now })); result.events++;
    }
    if (preview.pk && this.d.pk) { const r = this.d.pk.apply(preview.pk.bundle, opts.pk ?? { resolution: "keep-both" }); result.pk = r; warnings.push(...r.warnings); }
    this.d.log?.("info", `Imported package "${preview.manifest.name}": ${result.tracksAdded} new tracks, ${result.tracksReused} reused`);
    return result;
  }
}

function cleanCollection(c: Collection): Collection { const { smartIssues: _i, smartRaw: _r, ...rest } = c; return rest as Collection; }
