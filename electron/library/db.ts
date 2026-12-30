/**
 * Local library database (SQLite via Node's built-in node:sqlite — no native
 * module to rebuild). Lives in the user's app-data folder and never leaves the
 * machine. Audio files are referenced by path and never modified.
 */
import { app } from "electron";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { rmSync } from "node:fs";
import { rewriteRefs } from "./relocate";
import type { TrackPreparation, WaveformRecord } from "../../src/preparation/types";
import type { MashupRecipe } from "../../src/mashup/types";

export interface TrackRow {
  ref: string;
  title: string;
  artist: string;
  album: string;
  genre: string | null;
  year: number | null;
  duration_ms: number | null;
  isrc: string | null;
  bpm: number | null;
  key: string | null;
  tags_read: number;
  added_at: number;
  rating: number;
  artwork: string | null;
  artwork_read?: number;
  lyrics?: string | null;
}

export interface PlaylistRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  /** Ordered track refs. */
  refs: string[];
}
export interface CollectionRow {
  id: string; kind: "folder" | "crate"; name: string; parent_id: string | null; position: number;
  color: string | null; icon: string | null; description: string; pinned: number; favorite: number;
  created_at: number; updated_at: number; refs: string[];
  /** Smart Crate / saved-search definition (JSON). Null for folders and manual crates. */
  smart?: string | null;
}
export interface TrackIntelligenceRow { ref:string; genre:string|null; year:number|null; energy:number|null; danceability:number|null; familiarity:number|null; singalong:number|null; content_status:string; family_suitability:string; track_version:string|null; color:string|null; notes:string; review_notes:string; review_status:string; last_reviewed:number|null; updated_at:number; provenance:string; tag_ids:string[] }
export interface TagRow { id:string; category:string; name:string; normalized_name:string; color:string|null; description:string; favorite:number; position:number; created_at:number; updated_at:number }
export interface TrackTagRow { ref:string; tag_id:string; source:string; confidence:number|null; verified:number; assigned_at:number }

export interface MappingRow {
  key: string;
  metadata_source: string;
  metadata_track_id: string;
  audio_source: string;
  audio_track_id: string;
  isrc: string | null;
  confidence: number;
  method: string;
  user_confirmed: number;
  resolved_at: number;
}

let db: DatabaseSync | null = null;

function open(): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(path.join(app.getPath("userData"), "library.sqlite"));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tracks (
      ref TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT '',
      album TEXT NOT NULL DEFAULT '',
      genre TEXT,
      year INTEGER,
      duration_ms INTEGER,
      isrc TEXT,
      bpm REAL,
      key TEXT,
      tags_read INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tracks_isrc ON tracks(isrc);
    -- (rating column is added by migrate() for databases created before it existed)
    CREATE TABLE IF NOT EXISTS track_resolutions (
      key TEXT PRIMARY KEY,
      metadata_source TEXT NOT NULL,
      metadata_track_id TEXT NOT NULL,
      audio_source TEXT NOT NULL,
      audio_track_id TEXT NOT NULL,
      isrc TEXT,
      confidence INTEGER NOT NULL,
      method TEXT NOT NULL,
      user_confirmed INTEGER NOT NULL DEFAULT 0,
      resolved_at INTEGER NOT NULL
    );
  `);
  migrate(db);
  return db;
}

/** Additive schema migrations for existing databases. */
export function migrate(d: DatabaseSync): void {
  d.exec(`CREATE TABLE IF NOT EXISTS track_preparation (track_id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS track_waveforms (track_id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mashup_recipes (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS import_jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dj_sets (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS setstudio_docs (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (kind, id));`);
  const cols = (d.prepare("PRAGMA table_info(tracks)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("rating")) d.exec("ALTER TABLE tracks ADD COLUMN rating INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("artwork_read")) d.exec("ALTER TABLE tracks ADD COLUMN artwork_read INTEGER NOT NULL DEFAULT 0");
  d.exec(`
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      ref TEXT NOT NULL,
      PRIMARY KEY (playlist_id, position)
    );
    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('folder','crate')),
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES collections(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      color TEXT,
      icon TEXT,
      description TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
      favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(parent_id IS NULL OR parent_id <> id)
    );
    CREATE INDEX IF NOT EXISTS idx_collections_parent_position ON collections(parent_id, position);
    CREATE TABLE IF NOT EXISTS collection_tracks (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      ref TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (collection_id, ref),
      UNIQUE (collection_id, position)
    );
    CREATE INDEX IF NOT EXISTS idx_collection_tracks_ref ON collection_tracks(ref);
    CREATE TABLE IF NOT EXISTS track_intelligence (
      ref TEXT PRIMARY KEY,
      genre TEXT, year INTEGER,
      energy INTEGER CHECK(energy IS NULL OR energy BETWEEN 1 AND 10),
      danceability INTEGER CHECK(danceability IS NULL OR danceability BETWEEN 1 AND 10),
      familiarity INTEGER CHECK(familiarity IS NULL OR familiarity BETWEEN 1 AND 10),
      singalong INTEGER CHECK(singalong IS NULL OR singalong BETWEEN 1 AND 10),
      content_status TEXT NOT NULL DEFAULT 'unverified' CHECK(content_status IN ('clean','explicit','unverified')),
      family_suitability TEXT NOT NULL DEFAULT 'unreviewed' CHECK(family_suitability IN ('approved','unsuitable','unreviewed')),
      track_version TEXT, color TEXT, notes TEXT NOT NULL DEFAULT '', review_notes TEXT NOT NULL DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK(review_status IN ('unreviewed','needs-review','reviewed')),
      last_reviewed INTEGER, updated_at INTEGER NOT NULL, provenance TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_intelligence_energy ON track_intelligence(energy);
    CREATE INDEX IF NOT EXISTS idx_intelligence_genre_year ON track_intelligence(genre, year);
    CREATE INDEX IF NOT EXISTS idx_intelligence_review ON track_intelligence(review_status);
    CREATE INDEX IF NOT EXISTS idx_intelligence_content ON track_intelligence(content_status, family_suitability);
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, normalized_name TEXT NOT NULL,
      color TEXT, description TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE(category, normalized_name)
    );
    CREATE TABLE IF NOT EXISTS track_tags (
      ref TEXT NOT NULL, tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'user-assigned', confidence REAL, verified INTEGER NOT NULL DEFAULT 0, assigned_at INTEGER NOT NULL,
      PRIMARY KEY(ref, tag_id)
    );
    CREATE INDEX IF NOT EXISTS idx_track_tags_tag ON track_tags(tag_id, ref);
  `);
  if (!cols.includes("artwork")) {
    d.exec("ALTER TABLE tracks ADD COLUMN artwork TEXT");
    // Re-read tags once so existing tracks pick up their embedded cover art.
    d.exec("UPDATE tracks SET tags_read = 0");
  }
  if (!cols.includes("lyrics")) d.exec("ALTER TABLE tracks ADD COLUMN lyrics TEXT");
  // Phase 3: Smart Crates and saved searches are collections with a rule definition. Additive; old rows stay NULL (manual).
  const collectionCols = (d.prepare("PRAGMA table_info(collections)").all() as { name: string }[]).map((c) => c.name);
  if (!collectionCols.includes("smart_json")) d.exec("ALTER TABLE collections ADD COLUMN smart_json TEXT");
}

export function loadTracks(): TrackRow[] {
  return open().prepare("SELECT * FROM tracks ORDER BY added_at, ref").all() as unknown as TrackRow[];
}

export function loadPreparation(): TrackPreparation[] {
  return (open().prepare("SELECT data FROM track_preparation").all() as { data: string }[]).map((r) => JSON.parse(r.data));
}
/** Same rows as loadPreparation, read in slices with a yield between them so the main process keeps answering while a large library loads. */
export async function loadPreparationChunked(sliceSize = 250): Promise<TrackPreparation[]> {
  const out: TrackPreparation[] = [];
  const stmt = open().prepare("SELECT rowid AS id, data FROM track_preparation WHERE rowid > ? ORDER BY rowid LIMIT ?");
  let after = 0;
  for (;;) {
    const rows = stmt.all(after, sliceSize) as { id: number; data: string }[];
    if (!rows.length) break;
    for (const r of rows) out.push(JSON.parse(r.data));
    after = rows[rows.length - 1].id;
    if (rows.length < sliceSize) break;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return out;
}
export function savePreparation(r: TrackPreparation): void {
  if (!r || !/^sha256:[a-f0-9]{64}$/.test(r.trackId) || r.schemaVersion !== 1) throw new Error("Invalid track preparation");
  open().prepare("INSERT INTO track_preparation(track_id,data) VALUES (?,?) ON CONFLICT(track_id) DO UPDATE SET data=excluded.data").run(r.trackId, JSON.stringify(r));
}
export function loadWaveform(trackId: string): WaveformRecord | null {
  const row = open().prepare("SELECT data FROM track_waveforms WHERE track_id=?").get(trackId) as { data: string } | undefined;
  return row ? JSON.parse(row.data) : null;
}
export function saveWaveform(r: WaveformRecord): void {
  if (!r || !/^sha256:[a-f0-9]{64}$/.test(r.trackId) || r.schemaVersion !== 1) throw new Error("Invalid waveform cache");
  open().prepare("INSERT INTO track_waveforms(track_id,data) VALUES (?,?) ON CONFLICT(track_id) DO UPDATE SET data=excluded.data").run(r.trackId, JSON.stringify(r));
}
export function loadMashupRecipes(): MashupRecipe[] { return (open().prepare("SELECT data FROM mashup_recipes").all() as { data: string }[]).map((r) => JSON.parse(r.data)); }
export function saveMashupRecipe(r: MashupRecipe): void {
  if (!r?.id || r.version !== 2) throw new Error("Invalid mashup recipe");
  open().prepare("INSERT INTO mashup_recipes(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(r.id, JSON.stringify(r));
}
export function removeMashupRecipe(id: string): void { open().prepare("DELETE FROM mashup_recipes WHERE id=?").run(id); }

/** AI Set Studio sets: one versioned JSON document per set (see docs/architecture/AI_SET_STUDIO.md). */
export function loadDjSets(): unknown[] { return (open().prepare("SELECT data FROM dj_sets ORDER BY updated_at DESC").all() as { data: string }[]).map((r) => JSON.parse(r.data)); }
export function saveDjSet(s: { id?: unknown; schemaVersion?: unknown; updatedAt?: unknown; slots?: unknown }): void {
  if (!s || typeof s.id !== "string" || !/^set_[a-z0-9_]+$/i.test(s.id) || typeof s.schemaVersion !== "number" || !Array.isArray(s.slots)) throw new Error("Invalid set");
  open().prepare("INSERT INTO dj_sets(id,data,updated_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(s.id, JSON.stringify(s), Number(s.updatedAt) || Date.now());
}
export function removeDjSet(id: string): void { open().prepare("DELETE FROM dj_sets WHERE id=?").run(id); }

/** AI Set Studio Phase 2 documents (prepared transitions, presets, blend groups, journeys). */
const DOC_KINDS = new Set(["transition", "preset", "group", "journey", "drumtx", "drummap", "aisuggestion", "aijob", "aipref", "event", "eventplan", "eventproposal", "legacyreview", "tracerref", "tracertemplate", "laserprofile", "laserpattern", "laserverify", "laserpreview", "lasereffect", "lasershow", "lyrics"]); // + Laser Studio (profile state, pattern metadata, verification records, preview configs), Track Tracer reference maps, Event Sets / immutable plans and optimisation proposals, legacy review, Drum Transcriber, AI Library Assistant
function docKind(kind: unknown): string { if (typeof kind !== "string" || !DOC_KINDS.has(kind)) throw new Error("Invalid document kind"); return kind; }
export function loadDocs(kind: string): unknown[] { return (open().prepare("SELECT data FROM setstudio_docs WHERE kind=? ORDER BY updated_at DESC").all(docKind(kind)) as { data: string }[]).map((r) => JSON.parse(r.data)); }
export function saveDoc(kind: string, d: { id?: unknown; updatedAt?: unknown }): void {
  if (!d || typeof d.id !== "string" || !(/^[a-z]+_[a-z0-9_]+$/i.test(d.id) || (/^[a-z][a-z0-9_:.#\/-]{0,127}$/i.test(d.id) && !d.id.includes("..")))) throw new Error("Invalid document");
  open().prepare("INSERT INTO setstudio_docs(kind,id,data,updated_at) VALUES (?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(docKind(kind), d.id, JSON.stringify(d), Number(d.updatedAt) || Date.now());
}
export function removeDoc(kind: string, id: string): void { open().prepare("DELETE FROM setstudio_docs WHERE kind=? AND id=?").run(docKind(kind), String(id)); }

export function upsertTracks(rows: TrackRow[]): void {
  const d = open();
  const stmt = d.prepare(`
    INSERT INTO tracks (ref, title, artist, album, genre, year, duration_ms, isrc, bpm, key, tags_read, added_at, rating, artwork, artwork_read, lyrics)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ref) DO UPDATE SET title=excluded.title, artist=excluded.artist, album=excluded.album,
      genre=excluded.genre, year=excluded.year, duration_ms=excluded.duration_ms, isrc=excluded.isrc,
      bpm=excluded.bpm, key=excluded.key, tags_read=excluded.tags_read, rating=excluded.rating, artwork=excluded.artwork, artwork_read=excluded.artwork_read, lyrics=excluded.lyrics`);
  d.exec("BEGIN");
  try {
    for (const r of rows) {
      stmt.run(r.ref, r.title, r.artist, r.album, r.genre, r.year, r.duration_ms, r.isrc, r.bpm, r.key, r.tags_read, r.added_at, r.rating ?? 0, r.artwork ?? null, r.artwork_read ?? 0, r.lyrics ?? null);
    }
    d.exec("COMMIT");
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}

/** Point everything that names the old paths at the new ones, after saving a copy of the database. */
export function relocateRefs(map: Map<string, string>): void {
  if (!map.size) return;
  const d = open(), backup = path.join(app.getPath("userData"), "library.before-file-move.sqlite");
  rmSync(backup, { force: true });
  d.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  d.exec("BEGIN");
  try { rewriteRefs(d, map); d.exec("COMMIT"); } catch (e) { d.exec("ROLLBACK"); throw e; }
}

export function removeTracks(refs: string[]): void {
  const stmt = open().prepare("DELETE FROM tracks WHERE ref = ?");
  for (const r of refs) stmt.run(r);
}

export function loadPlaylists(): PlaylistRow[] {
  const d = open();
  const lists = d.prepare("SELECT * FROM playlists ORDER BY created_at, id").all() as unknown as Omit<PlaylistRow, "refs">[];
  const tracks = d.prepare("SELECT ref FROM playlist_tracks WHERE playlist_id = ? ORDER BY position");
  return lists.map((p) => ({ ...p, refs: (tracks.all(p.id) as { ref: string }[]).map((r) => r.ref) }));
}

/** Replace one playlist (name + full ordered track list) atomically. */
export function savePlaylist(p: PlaylistRow): void {
  const d = open();
  d.exec("BEGIN");
  try {
    d.prepare(
      `INSERT INTO playlists (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    ).run(p.id, p.name, p.created_at, p.updated_at);
    d.prepare("DELETE FROM playlist_tracks WHERE playlist_id = ?").run(p.id);
    const ins = d.prepare("INSERT INTO playlist_tracks (playlist_id, position, ref) VALUES (?, ?, ?)");
    p.refs.forEach((ref, i) => ins.run(p.id, i, ref));
    d.exec("COMMIT");
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}

export function removePlaylist(id: string): void {
  const d = open();
  d.prepare("DELETE FROM playlist_tracks WHERE playlist_id = ?").run(id);
  d.prepare("DELETE FROM playlists WHERE id = ?").run(id);
}

export function loadCollections(): CollectionRow[] {
  const d = open();
  const rows = d.prepare("SELECT * FROM collections ORDER BY parent_id, position, created_at").all() as unknown as Omit<CollectionRow, "refs">[];
  const tracks = d.prepare("SELECT ref FROM collection_tracks WHERE collection_id=? ORDER BY position");
  return rows.map(({ smart_json, ...c }: Omit<CollectionRow, "refs"> & { smart_json?: string | null }) => ({ ...c, smart: smart_json ?? null, refs: (tracks.all(c.id) as { ref: string }[]).map((r) => r.ref) }));
}

/** Upsert collection metadata and its complete, de-duplicated ordered membership atomically. */
export function saveCollection(c: CollectionRow): void {
  if (!c || !/^(?:fld|crt)_[a-z0-9_]+$/i.test(c.id) || !["folder", "crate"].includes(c.kind)) throw new Error("Invalid collection");
  const d = open(), refs = [...new Set((c.refs ?? []).map(String))];
  if (c.parent_id) { const parent = d.prepare("SELECT kind FROM collections WHERE id=?").get(c.parent_id) as { kind: string } | undefined; if (!parent || parent.kind !== "folder") throw new Error("Collection parent must be a folder"); }
  if (c.kind === "folder" && refs.length) throw new Error("Folders cannot contain tracks");
  if (c.smart != null && (c.kind !== "crate" || typeof c.smart !== "string" || c.smart.length > 200_000 || refs.length)) throw new Error("Invalid smart crate definition");
  if (c.smart != null) { try { JSON.parse(c.smart); } catch { throw new Error("Smart crate definition is not valid JSON"); } }
  d.exec("BEGIN");
  try {
    d.prepare(`INSERT INTO collections(id,kind,name,parent_id,position,color,icon,description,pinned,favorite,created_at,updated_at,smart_json)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET smart_json=excluded.smart_json,name=excluded.name,parent_id=excluded.parent_id,position=excluded.position,color=excluded.color,icon=excluded.icon,description=excluded.description,pinned=excluded.pinned,favorite=excluded.favorite,updated_at=excluded.updated_at`)
      .run(c.id, c.kind, String(c.name || (c.kind === "folder" ? "Folder" : "Crate")), c.parent_id, Math.max(0, Number(c.position) || 0), c.color, c.icon, String(c.description || ""), c.pinned ? 1 : 0, c.favorite ? 1 : 0, Number(c.created_at) || Date.now(), Date.now(), c.smart ?? null);
    d.prepare("DELETE FROM collection_tracks WHERE collection_id=?").run(c.id);
    const insert = d.prepare("INSERT INTO collection_tracks(collection_id,ref,position) VALUES(?,?,?)"); refs.forEach((ref, i) => insert.run(c.id, ref, i));
    d.exec("COMMIT");
  } catch (error) { d.exec("ROLLBACK"); throw error; }
}
export function removeCollection(id: string): void { open().prepare("DELETE FROM collections WHERE id=?").run(id); }

export function loadIntelligence(): {records:TrackIntelligenceRow[];tags:TagRow[];trackTags:TrackTagRow[]} {
  const d=open(), records=d.prepare("SELECT * FROM track_intelligence").all() as unknown as TrackIntelligenceRow[], tags=d.prepare("SELECT * FROM tags ORDER BY category,position,name").all() as unknown as TagRow[], trackTags=d.prepare("SELECT * FROM track_tags").all() as unknown as TrackTagRow[];
  const byRef=new Map<string,string[]>();for(const a of trackTags)byRef.set(a.ref,[...(byRef.get(a.ref)??[]),a.tag_id]);for(const r of records)r.tag_ids=byRef.get(r.ref)??[];return{records,tags,trackTags};
}
export function saveIntelligenceRecords(rows:TrackIntelligenceRow[]):void{
  const d=open(), up=d.prepare(`INSERT INTO track_intelligence(ref,genre,year,energy,danceability,familiarity,singalong,content_status,family_suitability,track_version,color,notes,review_notes,review_status,last_reviewed,updated_at,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(ref) DO UPDATE SET genre=excluded.genre,year=excluded.year,energy=excluded.energy,danceability=excluded.danceability,familiarity=excluded.familiarity,singalong=excluded.singalong,content_status=excluded.content_status,family_suitability=excluded.family_suitability,track_version=excluded.track_version,color=excluded.color,notes=excluded.notes,review_notes=excluded.review_notes,review_status=excluded.review_status,last_reviewed=excluded.last_reviewed,updated_at=excluded.updated_at,provenance=excluded.provenance`), del=d.prepare("DELETE FROM track_tags WHERE ref=?"), ins=d.prepare("INSERT OR IGNORE INTO track_tags(ref,tag_id,source,confidence,verified,assigned_at) VALUES(?,?,?,?,?,?)");
  d.exec("BEGIN");try{for(const r of rows){for(const k of ["energy","danceability","familiarity","singalong"] as const){const value=r[k];if(value!=null&&(value<1||value>10))throw new Error(`${k} out of range`);}up.run(r.ref,r.genre,r.year,r.energy,r.danceability,r.familiarity,r.singalong,r.content_status,r.family_suitability,r.track_version,r.color,r.notes,r.review_notes,r.review_status,r.last_reviewed,r.updated_at,r.provenance);del.run(r.ref);for(const id of [...new Set(r.tag_ids??[])])ins.run(r.ref,id,"user-assigned",null,0,Date.now());}d.exec("COMMIT");}catch(e){d.exec("ROLLBACK");throw e;}
}
export function saveIntelligenceTag(t:TagRow):void{if(!t?.id||!t.name?.trim())throw new Error("Invalid tag");open().prepare(`INSERT INTO tags(id,category,name,normalized_name,color,description,favorite,position,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,name=excluded.name,normalized_name=excluded.normalized_name,color=excluded.color,description=excluded.description,favorite=excluded.favorite,position=excluded.position,updated_at=excluded.updated_at`).run(t.id,t.category,t.name,t.normalized_name,t.color,t.description,t.favorite?1:0,t.position,t.created_at||Date.now(),Date.now());}
export function removeIntelligenceTag(id:string):void{open().prepare("DELETE FROM tags WHERE id=?").run(id);}
export function mergeIntelligenceTags(fromId:string,toId:string):void{const d=open();d.exec("BEGIN");try{d.prepare("INSERT OR IGNORE INTO track_tags(ref,tag_id,source,confidence,verified,assigned_at) SELECT ref,?,source,confidence,verified,assigned_at FROM track_tags WHERE tag_id=?").run(toId,fromId);d.prepare("DELETE FROM tags WHERE id=?").run(fromId);d.exec("COMMIT");}catch(e){d.exec("ROLLBACK");throw e;}}

export function loadMappings(): MappingRow[] {
  return open().prepare("SELECT * FROM track_resolutions").all() as unknown as MappingRow[];
}

export function putMapping(m: MappingRow): void {
  open()
    .prepare(
      `INSERT OR REPLACE INTO track_resolutions (key, metadata_source, metadata_track_id, audio_source, audio_track_id, isrc, confidence, method, user_confirmed, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(m.key, m.metadata_source, m.metadata_track_id, m.audio_source, m.audio_track_id, m.isrc, m.confidence, m.method, m.user_confirmed, m.resolved_at);
}

export function removeMapping(key: string): void {
  open().prepare("DELETE FROM track_resolutions WHERE key = ?").run(key);
}

/** Spotify → Local jobs (one row per linked playlist; entries and provenance as JSON). */
export function loadImportJobs(): unknown[] {
  return (open().prepare("SELECT data FROM import_jobs ORDER BY updated_at").all() as { data: string }[]).map((r) => JSON.parse(r.data));
}
export function saveImportJob(job: { id?: unknown; entries?: unknown; updatedAt?: unknown }): void {
  if (!job || typeof job.id !== "string" || !/^job_[a-z0-9_]+$/i.test(job.id) || !Array.isArray(job.entries)) throw new Error("Invalid import job");
  open().prepare("INSERT INTO import_jobs(id,data,updated_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(job.id, JSON.stringify(job), Number(job.updatedAt) || Date.now());
}
export function removeImportJob(id: string): void {
  open().prepare("DELETE FROM import_jobs WHERE id=?").run(id);
}
