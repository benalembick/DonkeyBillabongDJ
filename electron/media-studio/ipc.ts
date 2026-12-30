/**
 * Online Media Studio IPC: one channel, one operation name, everything validated here. The renderer never
 * supplies a path to read, a command argument or a download URL that isn't checked again.
 */
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, promises as fs, rmSync } from "node:fs";
import path from "node:path";
import { finalizeFile, safeJoin, sanitizeFileName } from "../acquire/fileOps";
import { checkUrl, PROVIDERS } from "../../src/media-studio/policy";
import type { Activity, ClipRequest, ClipSource, CollectionEntry, EnqueueRequest, Inspection, Job, MediaItem, MediaStudioApi, MediaStudioOp, OutputChoice, ProviderId, SearchQuery, Settings, StorageUsage } from "../../src/media-studio/types";
import { artFile, artFromFile, artFromUrl } from "./artwork";
import { clipArgs, ffmpegRun, probe } from "./convert";
import { Engine } from "./engine";
import { JobQueue } from "./jobs";
import { GuardProxy, guardedBuffer } from "./net";
import { Providers } from "./providers";
import { killAll } from "./run";
import { mergeSettings, Store } from "./store";
import { LiveRecorder } from "./liveRecorder";
import { Watching } from "./watching";

const CHANNEL = "dbdj:media-studio";
const AUDIO = ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff"];
const VIDEO = ["mp4", "webm", "mov", "m4v", "mkv", "ogv"];
const MAX_CLIP_SOURCE = 400 * 1024 * 1024;

const newId = (p: string) => `${p}_${randomBytes(6).toString("hex")}`;
const remember = <T>(map: Map<string, T>, key: string, value: T) => {
  map.set(key, value);
  while (map.size > 50) map.delete(map.keys().next().value!);
};

export function parseChoice(raw: unknown): OutputChoice {
  const c = (raw ?? {}) as Record<string, unknown>;
  const kind = c.kind === "video" ? "video" : "audio";
  const format = kind === "video" ? "mp4" : (["original", "mp3", "m4a", "wav", "flac"] as const).find((f) => f === c.format) ?? "original";
  const out: OutputChoice = { kind, format };
  if (typeof c.formatId === "string" && /^[A-Za-z0-9._+-]{1,80}$/.test(c.formatId)) out.formatId = c.formatId;
  if (typeof c.maxHeight === "number" && c.maxHeight >= 144 && c.maxHeight <= 4320) out.maxHeight = Math.round(c.maxHeight);
  if (typeof c.subtitles === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(c.subtitles)) out.subtitles = c.subtitles;
  if (typeof c.bitrateKbps === "number" && c.bitrateKbps >= 96 && c.bitrateKbps <= 320) out.bitrateKbps = Math.round(c.bitrateKbps);
  return out;
}

async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? await folderSize(p) : (await fs.stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

export function registerMediaStudioIpc(getMain: () => BrowserWindow | null): void {
  const root = path.join(app.getPath("userData"), "media-studio");
  const dirs = { bin: path.join(root, "bin"), staging: path.join(root, "staging"), cache: path.join(root, "cache"), art: path.join(root, "art") };
  let services: ReturnType<typeof create> | null = null;

  const logLines: string[] = [];
  const log = (m: string) => {
    logLines.push(`${new Date().toLocaleTimeString()} ${m.replace(/\?[^\s'")]+/g, "?…").replace(/\/\/[^\s/@]+@/g, "//…@")}`);
    if (logLines.length > 300) logLines.shift();
  };
  const send = (s: unknown) => {
    const w = getMain();
    if (w && !w.isDestroyed()) w.webContents.send(`${CHANNEL}:queue`, s);
  };

  /** Created on first use, so the app is unaffected until the Online Media Studio is opened. */
  function create() {
    rmSync(dirs.staging, { recursive: true, force: true });
    for (const d of [root, ...Object.values(dirs)]) mkdirSync(d, { recursive: true });
    const store = new Store(root);
    const recovered = store.recover();
    if (recovered) log(`${recovered} job(s) were interrupted by the last shutdown`);
    const engine = new Engine(dirs.bin, () => store.settings, log);
    const proxy = new GuardProxy();
    const providers = new Providers(engine, proxy, dirs.cache, () => store.settings.rateLimitKBps);
    const queue = new JobQueue(store, providers, dirs.staging, send, log, dirs.art);
    const watching = new Watching(path.join(root, "watches.json"), providers, log);
    const watchTimer = setInterval(() => { if (queue.snapshot().mode !== "live") void watching.checkDue(6 * 3600_000); }, 30 * 60_000);
    watchTimer.unref?.();
    setTimeout(() => void watching.checkDue(6 * 3600_000), 60_000).unref?.();
    const pumpTimer = setInterval(() => queue.pump(), 5000);
    pumpTimer.unref?.();
    const live = new LiveRecorder(store, providers, queue, path.join(root, "captures"), dirs.art, log);
    return { store, engine, proxy, providers, queue, watching, live };
  }
  const S = () => (services ??= create());

  app.on("before-quit", () => {
    services?.queue.stop();
    services?.live.abandon();
    services?.proxy.close();
    killAll();
  });

  const inspections = new Map<string, Inspection>();
  const collections = new Map<string, { provider: ProviderId; entries: CollectionEntry[] }>();
  const clipFiles = new Map<string, string>();
  let inspecting: AbortController | null = null;
  let searching: AbortController | null = null;
  let exporting = false;

  async function thumbnail(url: string | null): Promise<string | null> {
    if (!url) return null;
    try {
      const r = await guardedBuffer(url.replace(/^http:/, "https:"), 3 * 1024 * 1024, { timeoutMs: 15_000 });
      const type = /^image\/(jpeg|png|webp|gif)/.exec(r.contentType)?.[0];
      return type ? `data:${type};base64,${r.data.toString("base64")}` : null;
    } catch {
      return null;
    }
  }

  /** Already waiting or running, or already imported with its file still on disk. */
  function alreadyQueued(provider: ProviderId, sourceId: string, choice: OutputChoice): boolean {
    const same = (j: Job) => j.provider === provider && j.sourceId === sourceId && j.choice.kind === choice.kind && j.choice.format === choice.format;
    return (
      S().store.queue().some((j) => same(j) && !["failed", "cancelled", "interrupted", "completed"].includes(j.state)) ||
      S().store.history().some((j) => same(j) && j.state === "completed" && !!j.outputPath && existsSync(j.outputPath))
    );
  }

  function enqueue(q: EnqueueRequest): { added: number; skipped: number } {
    const { queue } = S();
    const choice = parseChoice(q.choice);
    const playlist = typeof q.playlist === "string" && q.playlist.trim() ? q.playlist.trim().slice(0, 100) : null;
    const confirmed = q.rightsConfirmed === true;
    let added = 0, skipped = 0;
    if (q.inspectionId) {
      const i = inspections.get(String(q.inspectionId));
      if (!i) throw new Error("Inspect the link again.");
      if (i.eligibility.state === "blocked") throw new Error(i.eligibility.reason);
      if (i.eligibility.state === "needs-statement" && !confirmed) throw new Error("Confirm that you have permission to download this item.");
      if (choice.formatId && !i.formats.some((f) => f.id === choice.formatId)) throw new Error("That format isn't offered.");
      if (alreadyQueued(i.provider, i.sourceId, choice)) return { added: 0, skipped: 1 };
      queue.add({ provider: i.provider, sourceId: i.sourceId, url: i.url, title: i.title, creator: i.creator, durationS: i.durationS, choice, playlist, statementAt: i.eligibility.state === "needs-statement" ? Date.now() : null, licenceUrl: i.eligibility.licenceUrl ?? null });
      added = 1;
    } else if (q.collectionId) {
      const c = collections.get(String(q.collectionId));
      if (!c) throw new Error("Open the playlist again.");
      if (!confirmed) throw new Error("Confirm that you have permission to download these items.");
      const { formatId: _ignored, ...preset } = choice;
      for (const n of Array.isArray(q.indices) ? q.indices : []) {
        const e = c.entries[Number(n)];
        if (!e || !e.eligible || alreadyQueued(c.provider, e.sourceId, preset)) {
          skipped++;
          continue;
        }
        queue.add({ provider: c.provider, sourceId: e.sourceId, url: e.url, title: e.title, creator: e.creator, durationS: e.durationS, choice: preset, playlist, statementAt: Date.now(), licenceUrl: null });
        added++;
      }
    } else throw new Error("Nothing to add.");
    queue.pump();
    send(queue.snapshot());
    return { added, skipped };
  }

  const clipKind = (file: string): "audio" | "video" | null => {
    const ext = path.extname(file).slice(1).toLowerCase();
    return AUDIO.includes(ext) ? "audio" : VIDEO.includes(ext) ? "video" : null;
  };
  function clipSource(id: string, file: string): ClipSource {
    remember(clipFiles, id, file);
    return { id, name: path.basename(file), kind: clipKind(file) ?? "audio" };
  }

  async function exportClip(q: ClipRequest) {
    const input = clipFiles.get(String(q.sourceId));
    if (!input) throw new Error("Choose the source file again.");
    if (exporting) throw new Error("Another clip is being exported.");
    if (q.format !== "wav" && q.format !== "mp3" && q.format !== "flac" && q.format !== "mp4") throw new Error("Unsupported format.");
    for (const n of [q.startS, q.endS, q.fadeInS, q.fadeOutS]) if (!Number.isFinite(n)) throw new Error("Invalid time.");
    if (S().queue.snapshot().mode === "live") throw new Error("Clip export waits while you're performing (Live Performance mode).");
    exporting = true;
    const dir = path.join(S().store.settings.downloadDir, "clips");
    await fs.mkdir(dir, { recursive: true });
    const part = safeJoin(dir, `.${newId("clip")}.${q.format}`);
    try {
      const src = await probe(input);
      await ffmpegRun([input], clipArgs(q, src), part);
      const done = await probe(part);
      if (!done.durationS) throw new Error("The clip came out empty.");
      const final = await finalizeFile(part, dir, sanitizeFileName(String(q.name || "clip"), 100), `.${q.format}`);
      const id = newId("clip");
      clipSource(id, final.path);
      return { id, path: final.path, name: path.basename(final.path) };
    } finally {
      exporting = false;
      await fs.rm(part, { force: true }).catch(() => undefined);
    }
  }

  /** What was last listed. Only these files can be previewed, shown or deleted by id. */
  const media = new Map<string, { file: string; item: MediaItem; job: Job | null }>();

  async function listMedia(): Promise<MediaItem[]> {
    media.clear();
    const seen = new Set<string>();
    const add = async (id: string, file: string, job: Job | null) => {
      const kind = clipKind(file);
      if (!kind || seen.has(file)) return;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) return;
      seen.add(file);
      const name = path.basename(file);
      const item: MediaItem = { id, name, title: job?.title ?? name.replace(/\.[^.]+$/, ""), creator: job?.creator ?? "", kind, source: job?.provider ?? "clip", format: path.extname(file).slice(1).toLowerCase(), sizeBytes: stat.size, durationS: job?.durationS ?? null, addedAt: job?.updatedAt ?? stat.mtimeMs };
      media.set(id, { file, item, job });
      clipFiles.set(id, file);
    };
    for (const j of S().store.history()) if (j.outputPath) await add(j.id, j.outputPath, j);
    const clips = path.join(S().store.settings.downloadDir, "clips");
    for (const n of await fs.readdir(clips).catch(() => [] as string[])) {
      if (!n.startsWith(".")) await add(`clip_${createHash("sha1").update(n).digest("hex").slice(0, 16)}`, path.join(clips, n), null);
    }
    return [...media.values()].map((m) => m.item);
  }

  function listedFile(id: string): string {
    const found = media.get(String(id));
    if (!found) throw new Error("That item is no longer listed. Refresh the list.");
    return found.file;
  }

  // One at a time: a long list must not start dozens of FFmpeg processes.
  let artQueue: Promise<unknown> = Promise.resolve();
  function mediaArt(id: string): Promise<string | null> {
    const next = artQueue.then(async () => {
      const found = media.get(id);
      if (!found) return null;
      const out = artFile(dirs.art, id);
      if (!existsSync(out)) {
        if (S().queue.snapshot().mode === "live") return null;
        const { job, item, file } = found;
        // Items downloaded before artwork was saved: these sites' pictures have fixed addresses.
        const site = job?.provider === "youtube" ? `https://i.ytimg.com/vi/${encodeURIComponent(job.sourceId)}/hqdefault.jpg` : job?.provider === "archive" ? `https://archive.org/services/img/${encodeURIComponent(job.sourceId)}` : null;
        if (!(await artFromUrl(site, out)) && !(await artFromFile(file, item.kind, item.durationS, out))) return null;
      }
      return `data:image/jpeg;base64,${(await fs.readFile(out)).toString("base64")}`;
    });
    artQueue = next.catch(() => undefined);
    return next.catch(() => null);
  }

  async function usage(): Promise<StorageUsage> {
    const downloadDir = S().store.settings.downloadDir;
    const stat = await fs.statfs(root).catch(() => null);
    return { stagingBytes: await folderSize(dirs.staging), downloadBytes: await folderSize(downloadDir), cacheBytes: await folderSize(dirs.cache), engineBytes: await folderSize(dirs.bin), freeBytes: stat ? stat.bavail * stat.bsize : null };
  }

  function historyFile(id: string): { job: Job; file: string } {
    const job = S().store.get(String(id));
    if (!job?.outputPath) throw new Error("That item has no saved file.");
    return { job, file: job.outputPath };
  }

  type Handlers = { [K in MediaStudioOp]: (arg: MediaStudioApi[K]["in"], e: IpcMainInvokeEvent) => Promise<MediaStudioApi[K]["out"]> | MediaStudioApi[K]["out"] };
  const handlers: Handlers = {
    engineStatus: (a) => S().engine.status(a?.force === true),
    engineCheckUpdate: async () => {
      const [latest, status] = [await S().engine.latest(), await S().engine.status()];
      const installed = status.ytdlp.source === "managed" ? status.ytdlp.version : null;
      return { latest: latest.tag, installed, updateAvailable: installed !== latest.tag, sizeBytes: latest.sizeBytes };
    },
    engineInstall: async () => {
      if (S().queue.snapshot().mode === "live") throw new Error("The engine isn't installed or updated while you're performing.");
      await S().engine.install();
      return S().engine.status(true);
    },
    engineRollback: async () => { await S().engine.rollback(); return S().engine.status(true); },
    engineRemove: async () => { await S().engine.remove(); return S().engine.status(true); },

    inspect: async ({ url }) => {
      const checked = checkUrl(url);
      if (checked.isCollection) throw new Error("That's a playlist link — open it on the Playlists tab.");
      inspecting?.abort();
      const ctl = (inspecting = new AbortController());
      const info = await S().providers.inspect(checked.provider, checked.url, ctl.signal);
      const { thumbnailUrl, ...rest } = info;
      const inspection: Inspection = { ...rest, inspectionId: newId("insp"), provider: checked.provider, url: checked.url, sourceId: info.sourceId || checked.url, thumbnail: await thumbnail(thumbnailUrl) };
      remember(inspections, inspection.inspectionId, inspection);
      return inspection;
    },
    cancelInspect: () => { inspecting?.abort(); return null; },
    collection: async ({ url }) => {
      const checked = checkUrl(url);
      inspecting?.abort();
      const ctl = (inspecting = new AbortController());
      const c = await S().providers.collection(checked.provider, checked.url, ctl.signal);
      const collectionId = newId("coll");
      remember(collections, collectionId, { provider: checked.provider, entries: c.entries });
      return { collectionId, provider: checked.provider, ...c, truncated: c.total > c.entries.length };
    },
    search: async (q: SearchQuery) => {
      if (!PROVIDERS[q.provider]?.search) throw new Error("This source can't be searched here — use “Search on the site”.");
      searching?.abort();
      const ctl = (searching = new AbortController());
      return S().providers.search(q, ctl.signal);
    },
    cancelSearch: () => { searching?.abort(); return null; },
    openExternal: async ({ url }) => { await shell.openExternal(checkUrl(url).url); return null; },
    openSearchPage: async ({ provider, text }) => {
      const p = PROVIDERS[provider];
      if (!p) throw new Error("Unknown source.");
      await shell.openExternal(p.searchPage(encodeURIComponent(String(text).slice(0, 200))));
      return null;
    },

    queue: () => S().queue.snapshot(),
    enqueue: (q) => enqueue(q),
    jobAction: ({ id, action }) => { if (["cancel", "retry", "remove", "up", "down"].includes(action)) S().queue.action(String(id), action); return null; },
    setPaused: ({ paused }) => { S().queue.setPaused(paused === true); return null; },
    clearFinished: () => { S().queue.clearFinished(); return null; },
    imported: ({ id, error }) => { S().queue.imported(String(id), error ? String(error) : undefined); return null; },
    activity: (a: Activity) => {
      const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
      // Don't create anything just because playback is reported before the workspace has been used.
      services?.queue.setActivity({ playingDecks: n(a?.playingDecks), programLive: a?.programLive === true, underrunEvents: n(a?.underrunEvents) });
      return null;
    },
    history: () => S().store.history(),
    removeHistory: ({ id }) => {
      const j = S().store.get(String(id));
      if (j && ["completed", "failed", "cancelled", "interrupted"].includes(j.state)) {
        S().store.delete(j.id);
        rmSync(artFile(dirs.art, j.id), { force: true });
      }
      send(S().queue.snapshot());
      return null;
    },
    reveal: async ({ id }) => {
      if (id === "downloads") { await fs.mkdir(S().store.settings.downloadDir, { recursive: true }); await shell.openPath(S().store.settings.downloadDir); }
      else shell.showItemInFolder(historyFile(id).file);
      return null;
    },

    settings: () => S().store.settings,
    saveSettings: async (patch: Partial<Settings>) => {
      await S().store.saveSettings(mergeSettings(S().store.settings, patch ?? {}));
      await S().engine.status(true);
      S().queue.pump();
      send(S().queue.snapshot());
      return S().store.settings;
    },
    pickDownloadDir: async (_a, e) => {
      const w = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: "Folder for Online Media Studio downloads", properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      if (!r.canceled && r.filePaths[0]) await S().store.saveSettings({ ...S().store.settings, downloadDir: r.filePaths[0] });
      return S().store.settings;
    },
    usage: () => usage(),
    clearCache: async () => {
      await fs.rm(dirs.cache, { recursive: true, force: true });
      await fs.mkdir(dirs.cache, { recursive: true });
      return usage();
    },
    logs: () => logLines.slice(-200),

    media: () => listMedia(),
    mediaArt: ({ id }) => mediaArt(String(id)),
    mediaReveal: ({ id }) => { shell.showItemInFolder(listedFile(id)); return null; },
    mediaDelete: async ({ id }) => {
      const file = listedFile(id);
      if (existsSync(file)) await shell.trashItem(file);
      for (const j of S().store.history()) {
        if (j.outputPath !== file) continue;
        S().store.delete(j.id);
        rmSync(artFile(dirs.art, j.id), { force: true });
      }
      rmSync(artFile(dirs.art, String(id)), { force: true });
      media.delete(String(id));
      clipFiles.delete(String(id));
      send(S().queue.snapshot());
      return null;
    },
    pickClipSource: async (_a, e) => {
      const w = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: "Choose audio or video to cut a clip from", properties: ["openFile"] as ["openFile"], filters: [{ name: "Audio and video", extensions: [...AUDIO, ...VIDEO] }] };
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      const file = r.canceled ? null : r.filePaths[0];
      return file && clipKind(file) ? clipSource(newId("file"), file) : null;
    },
    captions: async ({ url, language }) => {
      const checked = checkUrl(url);
      if (checked.isCollection || checked.provider === "archive" || checked.provider === "bandcamp") throw new Error("Subtitles can be taken from a single YouTube, Vimeo or SoundCloud item.");
      return S().providers.captions(checked.url, String(language), path.join(dirs.staging, newId("subs")));
    },
    liveInspect: ({ url }) => S().live.inspect(url),
    liveStart: (a) => {
      if (S().store.settings.forceLive) throw new Error("Recording isn't started in Live Performance mode.");
      return S().live.start(String(a?.inspectionId), a?.kind === "audio" ? "audio" : "video", a?.rightsConfirmed === true);
    },
    liveStop: ({ keep }) => { S().live.stop(keep === true); return null; },
    liveStatus: () => S().live.status(),
    watches: () => S().watching.list(),
    watchAdd: ({ url }) => S().watching.add(String(url)),
    watchRemove: ({ id }) => S().watching.remove(String(id)),
    watchCheck: ({ id }) => S().watching.check(id ? String(id) : undefined),
    watchDismiss: ({ id, sourceId }) => S().watching.dismiss(String(id), sourceId ? String(sourceId) : undefined),
    watchAuto: ({ on }) => S().watching.setAuto(on === true),
    clipData: async ({ id }) => {
      const file = clipFiles.get(String(id));
      if (!file) throw new Error("Choose the source file again.");
      if ((await fs.stat(file)).size > MAX_CLIP_SOURCE) throw new Error("That file is too large to preview (400 MB limit).");
      return new Uint8Array(await fs.readFile(file));
    },
    exportClip: (q) => exportClip(q),
  };

  ipcMain.handle(CHANNEL, async (e, op: unknown, arg: unknown) => {
    const main = getMain();
    if (!main || e.sender !== main.webContents) throw new Error("Not allowed.");
    if (typeof op !== "string" || !Object.hasOwn(handlers, op)) throw new Error("Unknown operation.");
    const handler = handlers[op as MediaStudioOp] as (a: unknown, e: IpcMainInvokeEvent) => unknown;
    return handler(arg ?? {}, e);
  });
}
