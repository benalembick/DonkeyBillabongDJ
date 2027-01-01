import type {
  ProviderStatus,
  StreamingConfig,
  StreamingPlaylist,
  StreamingProviderId,
  StreamingTrack,
} from "../providers/streamingTypes";
import { createBrowserStreaming } from "../providers/browser/browserStreaming";
import type { TrackInfo } from "../core/engine/types";
import type { TagPatch, TagResult } from "../library/tags";
import type { EmbeddedCue, EmbeddedCueResult } from "../library/embeddedCues";
import { CueIoQueue } from "./CueIoQueue";
import type { MappingStorage, ResolutionMapping } from "../matching/SmartTrackResolver";
import type { SourceId } from "../matching/sources";
import type { UpdateStatus } from "./updates";
import type { SpotifyRef } from "../acquire/spotifyRef";
import type { AcquisitionCapabilities, AcquireConfig, AudioQuality, CaptureSource, ConversionProgress, ConversionRequest, ConversionResult, DownloadResult, ImportJob, SpotifySourceResult, WatchedFile, WatchStatus } from "../acquire/types";
import { LocalStorageStore } from "../providers/web";
import type { StemBridge } from "../stems/StemService";
import type { LightingBridge } from "../lighting/LightingService";
import { BrowserLibrary, browserFileRef, coverDataUrl } from "../library/BrowserLibrary";
import { BrowserPreparation } from "../preparation/BrowserPreparation";
import type { PreparationPersistence, TrackPreparation, WaveformRecord } from "../preparation/types";
import type { MashupPersistence, MashupRecipe } from "../mashup/types";
import type { DJSet, SetPersistence } from "../setstudio/types";
import { LocalStorageSets } from "../setstudio/SetStore";
import type { MixRecordingBridge } from "../recording/types";
import type { RemoteBridge } from "../remote/bridge";
import type { ScreenWallBridge } from "../screenwall/bridge";
import type { DistBridge } from "../distributed/bridge";
import { LocalStorageDocs, type DocPersistence } from "../setstudio/DocStore";

/**
 * Platform abstraction: desktop (Electron, full filesystem access) vs browser
 * (File System pickers only). Everything above this layer is platform-neutral.
 */

export interface ScannedFile {
  path: string;
  name: string;
  size: number;
}

/** Main-process streaming API (credentials stay in the main process). */
export interface StreamingBridge {
  status(id: StreamingProviderId): Promise<ProviderStatus>;
  configure(id: StreamingProviderId, cfg: StreamingConfig): Promise<ProviderStatus>;
  connect(id: StreamingProviderId): Promise<ProviderStatus>;
  disconnect(id: StreamingProviderId, forget: boolean): Promise<ProviderStatus>;
  playlists(id: StreamingProviderId): Promise<StreamingPlaylist[]>;
  playlistTracks(id: StreamingProviderId, playlistId: string): Promise<StreamingTrack[]>;
  search(id: StreamingProviderId, q: string): Promise<StreamingTrack[]>;
  /** Spotify → Local: a playlist / liked songs / track as ordered entries. */
  spotifySource?(ref: SpotifyRef): Promise<SpotifySourceResult>;
}

export interface PackageProgress { phase: string; done: number; total: number; name: string }
/** Portable-package file operations (desktop only; the zip work happens in the main process). */
export interface PackageBridge {
  stat(paths: string[]): Promise<{ path: string; size: number | null }[]>;
  /** Folder picker returning the chosen path (null when cancelled). */
  pickFolder(): Promise<string | null>;
  hash(paths: string[]): Promise<{ path: string; id: string | null }[]>;
  /** Save dialog + write. Resolves null when the user cancels. */
  write(req: { defaultName: string; manifest: string; data: string; files: { entry: string; src: string }[] }): Promise<{ path: string; bytes: number } | null>;
  /** Open dialog + read manifest and data. Resolves null when the user cancels. */
  open(): Promise<{ path: string; manifest: string; data: string; size: number } | null>;
  read(path: string): Promise<{ path: string; manifest: string; data: string; size: number }>;
  extract(req: { path: string; destDir: string; entries: string[] }): Promise<{ entry: string; file: string }[]>;
  onProgress(cb: (p: PackageProgress) => void): () => void;
}

/** Shape exposed by electron/preload.ts as window.dbdjDesktop. */
export interface DesktopBridge {
  platform: string;
  /** VML: visual Media Library + scene library (main process; asset ids only, never paths). Typed in src/vdj/layers/mediaLibrary.ts. */
  media?: unknown;
  /** Detached Mini DJ Console window (desktop only). */
  console?: unknown;
  /** S01 audience output (display list, one audience window, hot-plug events). The picture itself travels over a MessagePort, not this bridge. */
  audience?: {
    displays(): Promise<{ displays: Array<{ id: number; label?: string; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number; rotation?: number; internal?: boolean; displayFrequency?: number }>; primaryId: number | null }>;
    open(req: { displayId: number; mode: "fullscreen" | "windowed"; session: string }): Promise<{ ok: true } | { ok: false; error: string }>;
    close(): Promise<void>;
    setMode(mode: "fullscreen" | "windowed"): Promise<boolean>;
    identify(): Promise<void>;
    /** Present only when the app was started with DBDJ_AUDIENCE_SIM=1 (production verification). */
    sim?(cmd: unknown): Promise<unknown>;
    onEvent(cb: (e: unknown) => void): () => void;
  };
  openAudioFiles(): Promise<string[]>;
  openFolder(): Promise<string | null>;
  scanFolder(dir: string): Promise<ScannedFile[]>;
  expandPaths(paths: string[]): Promise<ScannedFile[]>;
  getPathForFile(file: File): string;
  readAudioFile(path: string): Promise<ArrayBuffer>;
  /** Ask for microphone access (only used for the lighting microphone source). */
  requestMicrophone?(): Promise<{ granted: boolean; status: string }>;
  /** macOS: converts audio Chromium can't decode (Apple Lossless…) to WAV; null elsewhere. */
  transcodeAudio?(data: ArrayBuffer): Promise<ArrayBuffer | null>;
  saveMashupFile(name: string, data: ArrayBuffer): Promise<AudioFileRef | null>;
  openMappingFile(): Promise<string | null>;
  /** Image file picker for new track cover art: the file's own path (to embed) plus its bytes (for an immediate preview). */
  pickArtworkFile(): Promise<{ path: string; data: ArrayBuffer } | null>;
  readTextFile(path: string): Promise<string>;
  openExternal(url: string): Promise<void>;
  /** Save dialog + UTF-8 text write; resolves false when cancelled. */
  saveTextFile?(name: string, text: string, ext: string): Promise<boolean>;
  packages?: PackageBridge;
  /** Remote Access (phone companion) control + state/command relay. */
  remote?: RemoteBridge;
  /** Screen Wall: browser screens on the local network (display only). */
  screenwall?: ScreenWallBridge;
  /** Distributed Desktop DJ (Master / Desktop Remote): mode, pairing, discovery, connections. */
  distributed?: DistBridge;
  /** Save dialog + binary write of a WAV / MP3; resolves to the saved path, or null when cancelled. */
  saveAudioFile?(name: string, data: ArrayBuffer, ext: string): Promise<string | null>;
  readTags(paths: string[]): Promise<TagResult[]>;
  moveToDelete?(file: string, keep: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  fileSizes?(paths: string[]): Promise<(number | null)[]>;
  files?: Pick<LibraryFileOps, "exists" | "relink" | "transfer">;
  /** Writes title/artist/album/genre/year/artwork back into the file itself. */
  writeTags(filePath: string, patch: TagPatch): Promise<{ ok: boolean; error?: string; artworkUrl?: string | null }>;
  /** A track's own embedded hot cues (ID3v2 TXXX frame; MP3/WAV; desktop only). */
  cues: {
    read(filePath: string): Promise<EmbeddedCueResult>;
    write(filePath: string, cues: EmbeddedCue[]): Promise<{ ok: boolean; error?: string }>;
  };
  db: {
    loadPreparation(): Promise<TrackPreparation[]>;
    savePreparation(record: TrackPreparation): Promise<void>;
    loadWaveform(trackId: string): Promise<WaveformRecord | null>;
    saveWaveform(record: WaveformRecord): Promise<void>;
    loadMashupRecipes(): Promise<MashupRecipe[]>;
    saveMashupRecipe(record: MashupRecipe): Promise<void>;
    removeMashupRecipe(id: string): Promise<void>;
    /** AI Set Studio sets (absent in preloads older than the module). */
    loadDjSets?(): Promise<unknown[]>;
    saveDjSet?(set: DJSet): Promise<void>;
    removeDjSet?(id: string): Promise<void>;
    /** AI Set Studio Phase 2 documents. */
    loadDocs?(kind: string): Promise<unknown[]>;
    saveDoc?(kind: string, doc: unknown): Promise<void>;
    removeDoc?(kind: string, id: string): Promise<void>;
    loadTracks(): Promise<TrackRow[]>;
    upsertTracks(rows: TrackRow[]): Promise<void>;
    removeTracks(refs: string[]): Promise<void>;
    loadPlaylists(): Promise<PlaylistRow[]>;
    savePlaylist(p: PlaylistRow): Promise<void>;
    removePlaylist(id: string): Promise<void>;
    loadCollections?(): Promise<CollectionRow[]>;
    saveCollection?(collection: CollectionRow): Promise<void>;
    removeCollection?(id: string): Promise<void>;
    loadIntelligence?(): Promise<IntelligenceSnapshot>;
    saveIntelligenceRecords?(rows: TrackIntelligenceRow[]): Promise<void>;
    saveIntelligenceTag?(tag: TagRow): Promise<void>;
    removeIntelligenceTag?(id: string): Promise<void>;
    mergeIntelligenceTags?(fromId: string, toId: string): Promise<void>;
    loadMappings(): Promise<MappingRow[]>;
    putMapping(row: MappingRow): Promise<void>;
    removeMapping(key: string): Promise<void>;
  };
  streaming: StreamingBridge;
  stems: StemBridge;
  lighting?: LightingBridge;
  updates?: UpdateBridge;
  acquire?: AcquireBridge;
  /** AI Library Assistant provider calls (desktop; keys never leave the main process). */
  ai?: import("../library/assistant/providers").AiBridge;
  /** Native, recoverable master-output WAV writer (desktop only). */
  mixRecording?: MixRecordingBridge;
}

/** Spotify → Local desktop services (electron/acquire). */
export interface AcquireBridge {
  capabilities(): Promise<AcquisitionCapabilities>;
  pickConversionFiles(): Promise<string[]>;
  pickConversionDestination(): Promise<string | null>;
  convert(req: ConversionRequest): Promise<ConversionResult>;
  cancelConversion(id: string): Promise<void>;
  captureSources(): Promise<CaptureSource[]>;
  startRecording(sourceId: string): Promise<void>;
  stopRecording(): Promise<{ path: string; name: string } | null>;
  recordingActive(): Promise<boolean>;
  onConversionProgress(cb: (p: ConversionProgress) => void): () => void;
  config(): Promise<{ config: AcquireConfig; watch: WatchStatus; platform?: string }>;
  pickDestination(): Promise<{ config: AcquireConfig; watch: WatchStatus }>;
  pickWatchFolder(): Promise<{ config: AcquireConfig; watch: WatchStatus }>;
  setWatching(on: boolean): Promise<{ config: AcquireConfig; watch: WatchStatus }>;
  rescan(): Promise<WatchStatus>;
  download(req: { id: string; provider: string; candidateId: string; url: string; name: string; expectedDurationMs: number | null; toleranceS: number }): Promise<DownloadResult>;
  cancelDownload(id: string): Promise<void>;
  /** External download tool installed on this computer (e.g. spotDL). */
  toolStatus?(id: string, force?: boolean): Promise<{ available: boolean; version?: string; reason?: string; setup?: string }>;
  probe(path: string): Promise<{ ok: boolean; quality?: AudioQuality; error?: string }>;
  loadJobs(): Promise<ImportJob[]>;
  saveJob(job: ImportJob): Promise<void>;
  removeJob(id: string): Promise<void>;
  onFile(cb: (f: WatchedFile) => void): () => void;
  onWatchStatus(cb: (s: WatchStatus) => void): () => void;
  onProgress(cb: (id: string, p: number) => void): () => void;
}

/** App updates (electron/updater.ts). */
export interface UpdateBridge {
  status(): Promise<UpdateStatus>;
  check(): Promise<UpdateStatus>;
  /** macOS / dev: opens the new installer's download in the browser. */
  download(): Promise<void>;
  openNotes(): Promise<void>;
  /** Windows: quits and installs the downloaded update, then relaunches. */
  install(): Promise<void>;
  onStatus(cb: (s: UpdateStatus) => void): () => void;
}

/** Row shapes of the desktop SQLite database (electron/library/db.ts). */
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
  rating?: number;
  /** Cached cover art URL (dbdj-art://…). */
  artwork?: string | null;
  artwork_read?: number;
  lyrics?: string | null;
}
export interface PlaylistRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  refs: string[];
}
export interface CollectionRow {
  id: string;
  kind: "folder" | "crate";
  name: string;
  parent_id: string | null;
  position: number;
  color: string | null;
  icon: string | null;
  description: string;
  pinned: number;
  favorite: number;
  created_at: number;
  updated_at: number;
  refs: string[];
  /** Smart Crate / saved-search definition (JSON) or null for manual collections. */
  smart?: string | null;
}
export interface TrackIntelligenceRow { ref:string; genre:string|null; year:number|null; energy:number|null; danceability:number|null; familiarity:number|null; singalong:number|null; content_status:string; family_suitability:string; track_version:string|null; color:string|null; notes:string; review_notes:string; review_status:string; last_reviewed:number|null; updated_at:number; provenance:string; tag_ids:string[] }
export interface TagRow { id:string; category:string; name:string; normalized_name:string; color:string|null; description:string; favorite:number; position:number; created_at:number; updated_at:number }
export interface TrackTagRow { ref:string; tag_id:string; source:string; confidence:number|null; verified:number; assigned_at:number }
export interface IntelligenceSnapshot { records:TrackIntelligenceRow[]; tags:TagRow[]; trackTags:TrackTagRow[] }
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

export interface PlaylistPersistence {
  load(): Promise<PlaylistRow[]>;
  save(p: PlaylistRow): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface CollectionPersistence {
  load(): Promise<CollectionRow[]>;
  save(collection: CollectionRow): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface IntelligencePersistence { load():Promise<IntelligenceSnapshot>; saveRecords(rows:TrackIntelligenceRow[]):Promise<void>; saveTag(tag:TagRow):Promise<void>; removeTag(id:string):Promise<void>; mergeTags(fromId:string,toId:string):Promise<void> }

class LocalStorageCollections implements CollectionPersistence {
  private key = "dbdj.collections.v1";
  private read(): CollectionRow[] { try { return JSON.parse(localStorage.getItem(this.key) ?? "[]"); } catch { return []; } }
  async load(): Promise<CollectionRow[]> { return this.read(); }
  async save(collection: CollectionRow): Promise<void> { const rows = this.read(), at = rows.findIndex((c) => c.id === collection.id); if (at < 0) rows.push(collection); else rows[at] = collection; localStorage.setItem(this.key, JSON.stringify(rows)); }
  async remove(id: string): Promise<void> { const rows = this.read(), drop = new Set([id]); let changed = true; while (changed) { changed = false; for (const c of rows) if (c.parent_id && drop.has(c.parent_id) && !drop.has(c.id)) { drop.add(c.id); changed = true; } } localStorage.setItem(this.key, JSON.stringify(rows.filter((c) => !drop.has(c.id)))); }
}
class LocalStorageIntelligence implements IntelligencePersistence {
  private key="dbdj.trackIntelligence.v1";
  private read():IntelligenceSnapshot{try{return JSON.parse(localStorage.getItem(this.key)??'{"records":[],"tags":[],"trackTags":[]}')}catch{return{records:[],tags:[],trackTags:[]}}}
  private write(s:IntelligenceSnapshot){localStorage.setItem(this.key,JSON.stringify(s));}
  async load(){return this.read();}
  async saveRecords(rows:TrackIntelligenceRow[]){const s=this.read(),m=new Map(s.records.map(r=>[r.ref,r]));for(const r of rows)m.set(r.ref,r);s.records=[...m.values()];const refs=new Set(rows.map(r=>r.ref));s.trackTags=s.trackTags.filter(a=>!refs.has(a.ref));for(const r of rows)for(const tag_id of r.tag_ids)s.trackTags.push({ref:r.ref,tag_id,source:"user-assigned",confidence:null,verified:0,assigned_at:Date.now()});this.write(s);}
  async saveTag(tag:TagRow){const s=this.read(),i=s.tags.findIndex(t=>t.id===tag.id);if(i<0)s.tags.push(tag);else s.tags[i]=tag;this.write(s);}
  async removeTag(id:string){const s=this.read();s.tags=s.tags.filter(t=>t.id!==id);s.trackTags=s.trackTags.filter(a=>a.tag_id!==id);this.write(s);}
  async mergeTags(fromId:string,toId:string){const s=this.read();s.tags=s.tags.filter(t=>t.id!==fromId);s.trackTags=s.trackTags.map(a=>a.tag_id===fromId?{...a,tag_id:toId}:a).filter((a,i,x)=>x.findIndex(b=>b.ref===a.ref&&b.tag_id===a.tag_id)===i);this.write(s);}
}

/** Browser: playlists in localStorage (track files must be re-added after a reload, but names/order survive). */
class LocalStoragePlaylists implements PlaylistPersistence {
  private read(): Record<string, PlaylistRow> { return JSON.parse(localStorage.getItem("dbdj.playlists.all") ?? "{}"); }
  async load(): Promise<PlaylistRow[]> {
    return Object.values(this.read()).sort((a, b) => a.created_at - b.created_at);
  }
  async save(p: PlaylistRow): Promise<void> {
    const all = this.read();
    all[p.id] = { ...p, updated_at: Date.now() };
    localStorage.setItem("dbdj.playlists.all", JSON.stringify(all));
  }
  async remove(id: string): Promise<void> {
    const all = this.read();
    delete all[id];
    localStorage.setItem("dbdj.playlists.all", JSON.stringify(all));
  }
}

class LocalStorageMashups implements MashupPersistence {
  private key = "dbdj.mashup.recipes.v2";
  async list(): Promise<MashupRecipe[]> { try { return JSON.parse(localStorage.getItem(this.key) || "[]"); } catch { return []; } }
  async save(recipe: MashupRecipe): Promise<void> { const rows = await this.list(), at = rows.findIndex((r) => r.id === recipe.id); if (at < 0) rows.push(recipe); else rows[at] = recipe; localStorage.setItem(this.key, JSON.stringify(rows)); }
  async remove(id: string): Promise<void> { localStorage.setItem(this.key, JSON.stringify((await this.list()).filter((r) => r.id !== id))); }
}

/** Persistent local library (desktop only; browser file references don't survive a reload). */
export interface LibraryPersistence {
  load(): Promise<TrackInfo[]>;
  save(tracks: TrackInfo[]): Promise<void>;
  remove(refs: string[]): Promise<void>;
}

declare global {
  interface Window {
    dbdjDesktop?: DesktopBridge;
  }
}

/** A reference to an audio file the platform can read later. */
export interface AudioFileRef {
  ref: string;
  name: string;
}

export interface LibraryFileOps {
  exists(refs: string[]): Promise<boolean[]>;
  /** Point library references at files that have already been moved. */
  relink(links: { from: string; to: string }[]): Promise<void>;
  /** `record`: also update library references (false for files not yet in the library). */
  transfer(items: { from: string; subfolder?: string }[], folder: string, mode: "copy" | "move", record: boolean): Promise<{ from: string; to?: string; error?: string; warning?: string }[]>;
  pickFolder(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  scan(folder: string): Promise<{ path: string; name: string; size: number }[]>;
  artists(refs: string[]): Promise<(string | null)[]>;
}

export interface Platform {
  preparation: PreparationPersistence;
  mashups: MashupPersistence;
  kind: "desktop" | "browser";
  os: string;
  pickAudioFiles(): Promise<AudioFileRef[]>;
  pickFolder(): Promise<AudioFileRef[]>;
  /** Files/folders dropped from the OS file manager → audio file refs (folders are scanned on desktop). */
  refsFromDrop(files: File[]): Promise<AudioFileRef[]>;
  readAudio(ref: string): Promise<ArrayBuffer>;
  saveMashup(name: string, data: ArrayBuffer): Promise<AudioFileRef | null>;
  pickTextFile(accept: string): Promise<{ name: string; text: string } | null>;
  openExternal(url: string): void;
  /** Null in browser mode: streaming accounts need the desktop app. */
  streaming: StreamingBridge | null;
  /** Read embedded tags (ISRC, duration, BPM, key…) for local refs. */
  readTags(refs: string[]): Promise<TagResult[]>;
  /** Writes title/artist/album/genre/year/artwork back into the file itself (desktop only: the browser can't write back to a picked file). */
  writeTags: ((ref: string, patch: TagPatch) => Promise<{ ok: boolean; error?: string; artworkUrl?: string | null }>) | null;
  /** Moves a rejected duplicate's file into the "ToDelete" folder (desktop only). */
  moveToDelete?(ref: string, keepRef: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  fileSizes?(refs: string[]): Promise<(number | null)[]>;
  /** Moving, finding and gathering library files (desktop only). */
  readonly libraryFiles?: LibraryFileOps;
  /** Lets the user pick an image file for new cover art (desktop only); returns its path and bytes. */
  pickArtworkFile: (() => Promise<{ path: string; data: ArrayBuffer } | null>) | null;
  /** A track's own embedded hot cues (desktop only: the browser can't write back to a picked file). */
  embeddedCues: {
    read(ref: string): Promise<EmbeddedCueResult>;
    write(ref: string, cues: EmbeddedCue[]): Promise<{ ok: boolean; error?: string }>;
  } | null;
  library: LibraryPersistence | null;
  /** Playlists: SQLite on desktop, localStorage in the browser. */
  playlists: PlaylistPersistence;
  /** Virtual folders/crates: SQLite on desktop, localStorage in the browser. */
  collections: CollectionPersistence;
  trackIntelligence: IntelligencePersistence;
  mappingStorage: MappingStorage;
  /** Spotify → Local jobs: SQLite on desktop, localStorage in the browser. */
  importJobs: ImportJobPersistence;
  /** AI Set Studio sets: SQLite on desktop, localStorage in the browser. */
  djSets: SetPersistence;
  /** AI Set Studio Phase 2 documents (prepared transitions, presets, blend groups). */
  setStudioDocs: DocPersistence;
  /** AI Library Assistant provider bridge, or null in the browser build. */
  ai: import("../library/assistant/providers").AiBridge | null;
  /** Portable package export/import, or null in the browser build. */
  packages: PackageBridge | null;
  /** Save a text file (save dialog on desktop, a download in the browser). Resolves false when cancelled. */
  saveTextFile(name: string, text: string, ext: string): Promise<boolean>;
  /**
   * Save an audio file (WAV / MP3): a Save dialog on desktop, a download in the browser. Resolves to where it
   * went (the path, or the file name for a download), or null when cancelled.
   */
  saveAudioFile(name: string, data: ArrayBuffer, ext: "wav" | "mp3"): Promise<string | null>;
  /** Recoverable streaming mix recorder. Null in browser mode. */
  mixRecording: MixRecordingBridge | null;
}

/** Browser download of a text file (also the desktop fallback for older preloads). */
function downloadText(name: string, text: string): boolean {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Browser download of an audio file (also the desktop fallback for older preloads). */
function downloadAudio(name: string, data: ArrayBuffer, ext: "wav" | "mp3"): string {
  const url = URL.createObjectURL(new Blob([data], { type: ext === "mp3" ? "audio/mpeg" : "audio/wav" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

export interface ImportJobPersistence {
  load(): Promise<ImportJob[]>;
  save(job: ImportJob): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Browser: jobs in localStorage (file references don't survive a reload; links and matches do). */
class LocalStorageImportJobs implements ImportJobPersistence {
  private key = "dbdj.spotifyLocal.jobs.v1";
  private read(): Record<string, ImportJob> {
    try { return JSON.parse(localStorage.getItem(this.key) ?? "{}"); } catch { return {}; }
  }
  async load(): Promise<ImportJob[]> { return Object.values(this.read()).sort((a, b) => a.createdAt - b.createdAt); }
  async save(job: ImportJob): Promise<void> { const all = this.read(); all[job.id] = job; localStorage.setItem(this.key, JSON.stringify(all)); }
  async remove(id: string): Promise<void> { const all = this.read(); delete all[id]; localStorage.setItem(this.key, JSON.stringify(all)); }
}

function rowToTrack(r: TrackRow): TrackInfo {
  return {
    ref: r.ref,
    title: r.title,
    artist: r.artist,
    album: r.album,
    source: "local",
    bpm: r.bpm,
    key: r.key,
    durationMs: r.duration_ms ?? undefined,
    isrc: r.isrc,
    genre: r.genre ?? undefined,
    year: r.year ?? undefined,
    tagsRead: !!r.tags_read,
    artworkRead: !!r.artwork_read,
    rating: r.rating ?? 0,
    addedAt: r.added_at,
    artworkUrl: r.artwork ?? undefined,
    lyrics: r.lyrics ?? undefined,
  };
}

function trackToRow(t: TrackInfo): TrackRow {
  return {
    ref: t.ref,
    title: t.title,
    artist: t.artist,
    album: t.album,
    genre: t.genre ?? null,
    year: t.year ?? null,
    duration_ms: t.durationMs ?? null,
    isrc: t.isrc ?? null,
    bpm: t.bpm,
    key: t.key,
    tags_read: t.tagsRead ? 1 : 0,
    artwork_read: t.artworkRead ? 1 : 0,
    added_at: t.addedAt ?? Date.now(),
    rating: t.rating ?? 0,
    artwork: t.artworkUrl?.startsWith("dbdj-art://") ? t.artworkUrl : null,
    lyrics: t.lyrics ?? null,
  };
}

const rowToMapping = (r: MappingRow): ResolutionMapping => ({
  key: r.key,
  metadataSource: r.metadata_source,
  metadataTrackId: r.metadata_track_id,
  audioSource: r.audio_source as SourceId,
  audioTrackId: r.audio_track_id,
  isrc: r.isrc,
  confidence: r.confidence,
  method: r.method as ResolutionMapping["method"],
  userConfirmed: !!r.user_confirmed,
  resolvedAt: r.resolved_at,
});

const mappingToRow = (m: ResolutionMapping): MappingRow => ({
  key: m.key,
  metadata_source: m.metadataSource,
  metadata_track_id: m.metadataTrackId,
  audio_source: m.audioSource,
  audio_track_id: m.audioTrackId,
  isrc: m.isrc,
  confidence: m.confidence,
  method: m.method,
  user_confirmed: m.userConfirmed ? 1 : 0,
  resolved_at: m.resolvedAt,
});

/** Browser: mappings in localStorage (desktop uses SQLite). */
class LocalStorageMappings implements MappingStorage {
  private store = new LocalStorageStore("dbdj.matching.");
  async loadAll(): Promise<ResolutionMapping[]> {
    return Object.values((await this.store.get<Record<string, ResolutionMapping>>("mappings")) ?? {});
  }
  async put(m: ResolutionMapping): Promise<void> {
    const all = (await this.store.get<Record<string, ResolutionMapping>>("mappings")) ?? {};
    all[m.key] = m;
    await this.store.set("mappings", all);
  }
  async remove(key: string): Promise<void> {
    const all = (await this.store.get<Record<string, ResolutionMapping>>("mappings")) ?? {};
    delete all[key];
    await this.store.set("mappings", all);
  }
}

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

const AUDIO_NAME = /\.(mp3|wav|m4a|aac|mp4|flac|ogg|opus|aiff?)$/i;

class DesktopPlatform implements Platform {
  readonly kind = "desktop" as const;
  readonly os: string;
  private readonly bridge: DesktopBridge;
  constructor(bridge: DesktopBridge) {
    this.bridge = bridge;
    this.os = bridge.platform;
  }
  get mixRecording(): MixRecordingBridge | null { return this.bridge.mixRecording ?? null; }
  async pickAudioFiles(): Promise<AudioFileRef[]> {
    const paths = await this.bridge.openAudioFiles();
    return paths.map((p) => ({ ref: p, name: basename(p) }));
  }
  async pickFolder(): Promise<AudioFileRef[]> {
    const dir = await this.bridge.openFolder();
    if (!dir) return [];
    const files = await this.bridge.scanFolder(dir);
    return files.map((f) => ({ ref: f.path, name: f.name }));
  }
  async refsFromDrop(files: File[]): Promise<AudioFileRef[]> {
    const paths = files.map((f) => this.bridge.getPathForFile(f)).filter(Boolean);
    if (paths.length === 0) return [];
    const scanned = await this.bridge.expandPaths(paths);
    return scanned.map((f) => ({ ref: f.path, name: f.name }));
  }
  readAudio(ref: string): Promise<ArrayBuffer> {
    return this.bridge.readAudioFile(ref);
  }
  saveMashup(name: string, data: ArrayBuffer) {
    if (typeof this.bridge.saveMashupFile !== "function") return Promise.reject(new Error("Restart DonkeyBillabongDJ to enable MP3 export"));
    return this.bridge.saveMashupFile(name, data);
  }
  openExternal(url: string): void {
    void this.bridge.openExternal(url).catch(() => undefined);
  }
  get streaming(): StreamingBridge {
    return this.bridge.streaming;
  }
  readTags(refs: string[]): Promise<TagResult[]> {
    return this.bridge.readTags(refs);
  }
  writeTags(ref: string, patch: TagPatch): Promise<{ ok: boolean; error?: string; artworkUrl?: string | null }> {
    return this.bridge.writeTags(ref, patch);
  }
  async moveToDelete(ref: string, keepRef: string): Promise<{ ok: boolean; path?: string; error?: string }> {
    return this.bridge.moveToDelete ? this.bridge.moveToDelete(ref, keepRef) : { ok: false, error: "Restart the app to finish updating, then try again." };
  }
  get libraryFiles(): LibraryFileOps | undefined {
    const b = this.bridge, f = b.files;
    if (!f) return undefined;
    return {
      ...f,
      pickFolder: () => b.openFolder(),
      pickFile: async () => (await b.openAudioFiles())[0] ?? null,
      scan: (folder) => b.scanFolder(folder),
      artists: async (refs) => { const tags = await b.readTags(refs); return refs.map((ref) => tags.find((t) => t.ref === ref)?.artist ?? null); },
    };
  }
  async fileSizes(refs: string[]): Promise<(number | null)[]> {
    return this.bridge.fileSizes ? this.bridge.fileSizes(refs) : refs.map(() => null);
  }
  pickArtworkFile(): Promise<{ path: string; data: ArrayBuffer } | null> {
    return this.bridge.pickArtworkFile();
  }
  private readonly cueQueue = new CueIoQueue();
  get embeddedCues() {
    const bridge = this.bridge.cues;
    return {
      read: (ref: string) => this.cueQueue.run(ref, () => bridge.read(ref)),
      write: (ref: string, cues: EmbeddedCue[]) => this.cueQueue.run(ref, () => bridge.write(ref, cues)),
    };
  }
  get library(): LibraryPersistence {
    const db = this.bridge.db;
    return {
      load: async () => (await db.loadTracks()).map(rowToTrack),
      save: (tracks) => db.upsertTracks(tracks.filter((t) => t.source === "local").map(trackToRow)),
      remove: (refs) => db.removeTracks(refs),
    };
  }
  get playlists(): PlaylistPersistence {
    const db = this.bridge.db;
    return { load: () => db.loadPlaylists(), save: (p) => db.savePlaylist(p), remove: (id) => db.removePlaylist(id) };
  }
  get collections(): CollectionPersistence {
    const db = this.bridge.db;
    if (typeof db.loadCollections !== "function" || typeof db.saveCollection !== "function" || typeof db.removeCollection !== "function") return new LocalStorageCollections();
    return { load: () => db.loadCollections!(), save: (c) => db.saveCollection!(c), remove: (id) => db.removeCollection!(id) };
  }
  get trackIntelligence(): IntelligencePersistence {
    const db=this.bridge.db;
    if(typeof db.loadIntelligence!=="function"||typeof db.saveIntelligenceRecords!=="function"||typeof db.saveIntelligenceTag!=="function"||typeof db.removeIntelligenceTag!=="function"||typeof db.mergeIntelligenceTags!=="function")return new LocalStorageIntelligence();
    return{load:()=>db.loadIntelligence!(),saveRecords:r=>db.saveIntelligenceRecords!(r),saveTag:t=>db.saveIntelligenceTag!(t),removeTag:id=>db.removeIntelligenceTag!(id),mergeTags:(a,b)=>db.mergeIntelligenceTags!(a,b)};
  }
  get preparation(): PreparationPersistence {
    const db = this.bridge.db;
    return { list: () => db.loadPreparation(), save: (r) => db.savePreparation(r), loadWaveform: (id) => db.loadWaveform(id), saveWaveform: (r) => db.saveWaveform(r) };
  }
  get mashups(): MashupPersistence {
    const db = this.bridge.db, fallback = new LocalStorageMashups();
    return { list: () => typeof db.loadMashupRecipes === "function" ? db.loadMashupRecipes() : fallback.list(), save: (r) => typeof db.saveMashupRecipe === "function" ? db.saveMashupRecipe(r) : fallback.save(r), remove: (id) => typeof db.removeMashupRecipe === "function" ? db.removeMashupRecipe(id) : fallback.remove(id) };
  }
  get djSets(): SetPersistence {
    const db = this.bridge.db;
    if (typeof db.loadDjSets !== "function" || typeof db.saveDjSet !== "function" || typeof db.removeDjSet !== "function") return new LocalStorageSets();
    return { list: () => db.loadDjSets!(), save: (s) => db.saveDjSet!(s), remove: (id) => db.removeDjSet!(id) };
  }
  get ai() { return this.bridge.ai ?? null; }
  get packages() { return this.bridge.packages ?? null; }
  get setStudioDocs(): DocPersistence {
    const db = this.bridge.db;
    if (typeof db.loadDocs !== "function" || typeof db.saveDoc !== "function" || typeof db.removeDoc !== "function") return new LocalStorageDocs();
    return { list: (k) => db.loadDocs!(k), save: (k, d) => db.saveDoc!(k, d), remove: (k, id) => db.removeDoc!(k, id) };
  }
  async saveTextFile(name: string, text: string, ext: string): Promise<boolean> {
    return typeof this.bridge.saveTextFile === "function" ? this.bridge.saveTextFile(name, text, ext) : downloadText(name, text);
  }
  async saveAudioFile(name: string, data: ArrayBuffer, ext: "wav" | "mp3"): Promise<string | null> {
    if (typeof this.bridge.saveAudioFile !== "function") return downloadAudio(name, data, ext);
    try { return await this.bridge.saveAudioFile(name, data, ext); }
    catch (err) {
      // A reloaded window gets the new preload while the main process still runs the old build (no handler yet):
      // fall back to a download, which Electron also saves through a Save dialog.
      if (/No handler registered/i.test(String(err))) return downloadAudio(name, data, ext);
      throw err;
    }
  }
  get importJobs(): ImportJobPersistence {
    const a = this.bridge.acquire;
    if (!a) return new LocalStorageImportJobs();
    return { load: () => a.loadJobs(), save: (j) => a.saveJob(j), remove: (id) => a.removeJob(id) };
  }
  get mappingStorage(): MappingStorage {
    const db = this.bridge.db;
    return {
      loadAll: async () => (await db.loadMappings()).map(rowToMapping),
      put: (m) => db.putMapping(mappingToRow(m)),
      remove: (key) => db.removeMapping(key),
    };
  }
  async pickTextFile(): Promise<{ name: string; text: string } | null> {
    const p = await this.bridge.openMappingFile();
    if (!p) return null;
    return { name: basename(p), text: await this.bridge.readTextFile(p) };
  }
}

const AUDIO_ACCEPT = ".mp3,.wav,.m4a,.aac,.mp4,.flac,.ogg,.opus,.aif,.aiff,audio/*";

class BrowserPlatform implements Platform {
  readonly kind = "browser" as const;
  readonly os = typeof navigator !== "undefined" ? navigator.platform : "unknown";
  private files = new Map<string, File>();

  private pick(opts: { accept?: string; multiple?: boolean; directory?: boolean }): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      if (opts.accept) input.accept = opts.accept;
      input.multiple = !!opts.multiple;
      if (opts.directory) input.setAttribute("webkitdirectory", "");
      input.onchange = () => resolve(input.files ? [...input.files] : []);
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  readonly streaming: StreamingBridge = createBrowserStreaming();
  readonly library = new BrowserLibrary();
  readonly preparation = new BrowserPreparation();
  readonly mashups: MashupPersistence = new LocalStorageMashups();
  readonly mappingStorage: MappingStorage = new LocalStorageMappings();
  readonly playlists: PlaylistPersistence = new LocalStoragePlaylists();
  readonly collections: CollectionPersistence = new LocalStorageCollections();
  readonly trackIntelligence: IntelligencePersistence = new LocalStorageIntelligence();
  readonly importJobs: ImportJobPersistence = new LocalStorageImportJobs();
  readonly djSets: SetPersistence = new LocalStorageSets();
  readonly setStudioDocs: DocPersistence = new LocalStorageDocs();
  readonly ai = null;
  readonly packages = null;
  readonly mixRecording = null;
  async saveTextFile(name: string, text: string): Promise<boolean> { return downloadText(name, text); }
  async saveAudioFile(name: string, data: ArrayBuffer, ext: "wav" | "mp3"): Promise<string | null> { return downloadAudio(name, data, ext); }
  /** The browser can't write back to a file picked via <input type=file>. */
  readonly embeddedCues = null;
  readonly writeTags = null;
  readonly pickArtworkFile = null;

  async readTags(refs: string[]): Promise<TagResult[]> {
    const { parseBlob, selectCover } = await import("music-metadata");
    const out: TagResult[] = [];
    for (const ref of refs) {
      const f = this.files.get(ref);
      if (!f) {
        out.push({ ref, ok: false, error: "file no longer available" });
        continue;
      }
      try {
        const m = await parseBlob(f, { skipCovers: false, duration: false });
        const c = m.common;
        const cover = selectCover(c.picture);
        out.push({
          artworkUrl: cover ? await coverDataUrl(cover.data, cover.format) : undefined,
          ref,
          ok: true,
          title: c.title,
          artist: c.artists?.length ? c.artists.join(", ") : c.artist,
          album: c.album,
          isrc: c.isrc?.[0],
          durationMs: m.format.duration ? Math.round(m.format.duration * 1000) : undefined,
          bpm: c.bpm,
          key: c.key,
          genre: c.genre?.[0],
          year: c.year,
          lyrics: c.lyrics?.filter(Boolean).join("\n\n"),
        });
      } catch (err) {
        out.push({ ref, ok: false, error: String(err) });
      }
    }
    return out;
  }

  openExternal(url: string): void {
    window.open(url, "_blank", "noopener");
  }

  async refsFromDrop(files: File[]): Promise<AudioFileRef[]> {
    return this.register(files);
  }

  private register(files: File[]): AudioFileRef[] {
    return files
      .filter((f) => AUDIO_NAME.test(f.name))
      .map((f) => {
        const ref = browserFileRef(f);
        this.files.set(ref, f);
        return { ref, name: f.name };
      });
  }

  async pickAudioFiles(): Promise<AudioFileRef[]> {
    return this.register(await this.pick({ accept: AUDIO_ACCEPT, multiple: true }));
  }
  async pickFolder(): Promise<AudioFileRef[]> {
    return this.register(await this.pick({ directory: true }));
  }
  async readAudio(ref: string): Promise<ArrayBuffer> {
    const f = this.files.get(ref);
    if (!f) throw new Error("File is no longer available in this browser session");
    return f.arrayBuffer();
  }
  async saveMashup(name: string, data: ArrayBuffer): Promise<AudioFileRef | null> {
    const file = new File([data], name, { type: "audio/mpeg", lastModified: Date.now() });
    const [row] = this.register([file]); const url = URL.createObjectURL(file), a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); return row ?? null;
  }
  async pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
    const [f] = await this.pick({ accept });
    return f ? { name: f.name, text: await f.text() } : null;
  }
}

export function createPlatform(): Platform {
  if (typeof window !== "undefined" && window.dbdjDesktop) return new DesktopPlatform(window.dbdjDesktop);
  return new BrowserPlatform();
}
