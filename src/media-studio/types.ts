/** Online Media Studio (YTD): types shared by the main process and the renderer. No imports, no side effects. */

export type ProviderId = "youtube" | "soundcloud" | "vimeo" | "bandcamp" | "archive";

export interface Eligibility {
  /** open-licence: the source declares an open licence. needs-statement: the user must confirm permission. blocked: never acquired. */
  state: "open-licence" | "needs-statement" | "blocked";
  reason: string;
  licenceUrl?: string;
}

export interface SourceFormat {
  id: string;
  kind: "audio" | "video" | "audio+video";
  ext: string;
  acodec: string | null;
  vcodec: string | null;
  height: number | null;
  fps: number | null;
  kbps: number | null;
  sampleRate: number | null;
  sizeBytes: number | null;
  sizeIsEstimate: boolean;
}

export interface Inspection {
  inspectionId: string;
  provider: ProviderId;
  sourceId: string;
  /** Canonical URL with tracking and token parameters removed. */
  url: string;
  title: string;
  creator: string;
  description: string;
  durationS: number | null;
  /** data: URL fetched by the main process, or null. */
  thumbnail: string | null;
  uploadDate: string | null;
  formats: SourceFormat[];
  chapters: { title: string; start: number; end: number }[];
  captions: string[];
  eligibility: Eligibility;
}

export interface CollectionEntry {
  index: number;
  url: string;
  sourceId: string;
  title: string;
  creator: string;
  durationS: number | null;
  eligible: boolean;
}

export interface Collection {
  collectionId: string;
  provider: ProviderId;
  title: string;
  creator: string;
  total: number;
  entries: CollectionEntry[];
  truncated: boolean;
}

export interface SearchQuery {
  provider: ProviderId;
  text: string;
  page: number;
  mediaType: "any" | "audio" | "video";
}

export interface SearchResult {
  provider: ProviderId;
  sourceId: string;
  url: string;
  title: string;
  creator: string;
  durationS: number | null;
  mediaType: "audio" | "video";
  licenceUrl: string | null;
}

export type OutputFormat = "original" | "mp3" | "m4a" | "wav" | "flac" | "mp4";

export interface OutputChoice {
  kind: "audio" | "video";
  format: OutputFormat;
  /** A format id from the inspection; absent = best available. */
  formatId?: string;
  maxHeight?: number;
  bitrateKbps?: number;
  /** Also fetch the source's subtitles in this language, as lyrics for the imported track. */
  subtitles?: string;
}

export type JobState = "queued" | "acquiring" | "converting" | "validating" | "importing" | "completed" | "deferred" | "failed" | "cancelled" | "interrupted";

export const ACTIVE_STATES: JobState[] = ["acquiring", "converting", "validating"];
export const FINISHED_STATES: JobState[] = ["completed", "failed", "cancelled", "interrupted"];

export interface Job {
  id: string;
  state: JobState;
  position: number;
  createdAt: number;
  updatedAt: number;
  provider: ProviderId;
  sourceId: string;
  url: string;
  title: string;
  creator: string;
  durationS: number | null;
  choice: OutputChoice;
  /** Library playlist to add the finished track to. */
  playlist: string | null;
  /** When the user confirmed permission; null when the source declares an open licence. */
  statementAt: number | null;
  licenceUrl: string | null;
  /** 0..1, only when the tool reports it. */
  progress: number | null;
  speedBps: number | null;
  etaS: number | null;
  error: string | null;
  outputPath: string | null;
  sizeBytes: number | null;
  sourceFormat: string | null;
  savedFormat: string | null;
  reused: boolean;
}

export interface EnqueueRequest {
  /** Either an inspection (single item) or a collection with selected entry indices. */
  inspectionId?: string;
  collectionId?: string;
  indices?: number[];
  choice: OutputChoice;
  playlist: string | null;
  rightsConfirmed: boolean;
}

export interface Settings {
  downloadDir: string;
  concurrency: number;
  /** 0 = unlimited. */
  rateLimitKBps: number;
  maxSizeMB: number;
  maxDurationMin: number;
  engineSource: "managed" | "system";
  channel: "stable" | "nightly";
  performanceAware: boolean;
  forceLive: boolean;
}

export interface EngineStatus {
  ytdlp: { available: boolean; version: string | null; path: string | null; source: "managed" | "system" | null; problem?: string };
  managedVersions: string[];
  systemFound: { path: string; version: string } | null;
  ffmpeg: { available: boolean; version: string | null };
  jsRuntime: { available: boolean; description: string };
  platformAsset: string | null;
}

export type SchedulerMode = "preparation" | "background" | "live";

export interface Activity {
  playingDecks: number;
  programLive: boolean;
  underrunEvents: number;
}

export interface QueueSnapshot {
  jobs: Job[];
  paused: boolean;
  mode: SchedulerMode;
  modeReason: string;
}

export interface ClipSource {
  id: string;
  name: string;
  kind: "audio" | "video";
}

/** A downloaded file or exported clip, as the Clip Studio browser lists it. */
export interface MediaItem {
  id: string;
  name: string;
  title: string;
  creator: string;
  kind: "audio" | "video";
  source: ProviderId | "clip" | "file";
  format: string;
  sizeBytes: number;
  durationS: number | null;
  addedAt: number;
}

/** Ready-made video outputs. "loop" crossfades the end into the start so it repeats without a jump. */
export type VideoPreset = "original" | "vertical" | "square" | "proxy" | "projection" | "loop";

export interface LiveInfo {
  inspectionId: string;
  title: string;
  creator: string;
  hasVideo: boolean;
}

export interface LiveStatus {
  state: "idle" | "recording" | "saving" | "done" | "failed";
  title: string;
  seconds: number;
  bytes: number;
  message: string | null;
}

export interface Watch {
  id: string;
  provider: ProviderId;
  url: string;
  title: string;
  addedAt: number;
  lastCheckedAt: number | null;
  error: string | null;
  /** Ids already known, newest first. */
  seen: string[];
  /** Found since the user last dealt with this watch. */
  fresh: CollectionEntry[];
}

export interface WatchList { watches: Omit<Watch, "seen">[]; auto: boolean }

export interface ClipRequest {
  sourceId: string;
  startS: number;
  endS: number;
  fadeInS: number;
  fadeOutS: number;
  normalise: boolean;
  trimSilence: boolean;
  format: "wav" | "mp3" | "flac" | "mp4";
  /** MP4 only. */
  preset?: VideoPreset;
  name: string;
}

export interface ClipResult {
  id: string;
  path: string;
  name: string;
}

export interface StorageUsage {
  stagingBytes: number;
  downloadBytes: number;
  cacheBytes: number;
  engineBytes: number;
  freeBytes: number | null;
}

/** Every operation the renderer may request. Main validates all arguments again. */
export interface MediaStudioApi {
  engineStatus: { in: { force?: boolean }; out: EngineStatus };
  engineCheckUpdate: { in: null; out: { latest: string; installed: string | null; updateAvailable: boolean; sizeBytes: number } };
  engineInstall: { in: null; out: EngineStatus };
  engineRollback: { in: null; out: EngineStatus };
  engineRemove: { in: null; out: EngineStatus };
  inspect: { in: { url: string }; out: Inspection };
  cancelInspect: { in: null; out: null };
  collection: { in: { url: string }; out: Collection };
  search: { in: SearchQuery; out: { results: SearchResult[]; hasMore: boolean } };
  cancelSearch: { in: null; out: null };
  openExternal: { in: { url: string }; out: null };
  openSearchPage: { in: { provider: ProviderId; text: string }; out: null };
  queue: { in: null; out: QueueSnapshot };
  enqueue: { in: EnqueueRequest; out: { added: number; skipped: number } };
  jobAction: { in: { id: string; action: "cancel" | "retry" | "remove" | "up" | "down" }; out: null };
  setPaused: { in: { paused: boolean }; out: null };
  clearFinished: { in: null; out: null };
  imported: { in: { id: string; error?: string }; out: null };
  activity: { in: Activity; out: null };
  history: { in: null; out: Job[] };
  removeHistory: { in: { id: string }; out: null };
  reveal: { in: { id: string }; out: null };
  settings: { in: null; out: Settings };
  saveSettings: { in: Partial<Settings>; out: Settings };
  pickDownloadDir: { in: null; out: Settings };
  usage: { in: null; out: StorageUsage };
  clearCache: { in: null; out: StorageUsage };
  logs: { in: null; out: string[] };
  media: { in: null; out: MediaItem[] };
  /** data: URL of the item's artwork, made on first request. */
  mediaArt: { in: { id: string }; out: string | null };
  mediaReveal: { in: { id: string }; out: null };
  /** Moves the file to the Recycle Bin / Trash and forgets it. */
  mediaDelete: { in: { id: string }; out: null };
  pickClipSource: { in: null; out: ClipSource | null };
  /** Subtitles of one video as SRT/VTT text. */
  captions: { in: { url: string; language: string }; out: { text: string; language: string; automatic: boolean } };
  liveInspect: { in: { url: string }; out: LiveInfo };
  liveStart: { in: { inspectionId: string; kind: "audio" | "video"; rightsConfirmed: boolean }; out: LiveStatus };
  /** keep = save what was recorded; otherwise discard it. */
  liveStop: { in: { keep: boolean }; out: null };
  liveStatus: { in: null; out: LiveStatus };
  watches: { in: null; out: WatchList };
  watchAdd: { in: { url: string }; out: WatchList };
  watchRemove: { in: { id: string }; out: WatchList };
  /** Without an id, checks every watch. */
  watchCheck: { in: { id?: string }; out: WatchList };
  /** Clears one new item, or all of a watch's when no sourceId is given. */
  watchDismiss: { in: { id: string; sourceId?: string }; out: WatchList };
  watchAuto: { in: { on: boolean }; out: WatchList };
  clipData: { in: { id: string }; out: Uint8Array };
  exportClip: { in: ClipRequest; out: ClipResult };
}

export type MediaStudioOp = keyof MediaStudioApi;

export interface MediaStudioBridge {
  call<K extends MediaStudioOp>(op: K, arg: MediaStudioApi[K]["in"]): Promise<MediaStudioApi[K]["out"]>;
  onQueue(cb: (s: QueueSnapshot) => void): () => void;
}
