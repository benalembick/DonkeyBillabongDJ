/**
 * The two ways media is found and fetched: the yt-dlp adapter (YouTube, SoundCloud, Vimeo, Bandcamp) and the
 * Internet Archive's own public API (no external tool). Both return the same shapes.
 */
import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { assessEligibility, isOpenLicence } from "../../src/media-studio/policy";
import { captionArgs, collectionArgs, downloadArgs, explainYtdlp, inspectArgs, parseEntries, parseInfo, parseProgress, parseSearch, searchArgs, type CommonOptions, type ParsedInfo } from "../../src/media-studio/ytdlp";
import type { CollectionEntry, OutputChoice, ProviderId, SearchQuery, SearchResult, SourceFormat } from "../../src/media-studio/types";
import { Engine, ffmpeg, jsRuntimeEnv } from "./engine";
import { GuardProxy, guardedGet, guardedJson } from "./net";
import { run } from "./run";
import { liveStreams, type LiveStream } from "../../src/media-studio/live";

export const MAX_ENTRIES = 500;
export const SEARCH_PAGE = 20;

export interface AcquireRequest {
  provider: ProviderId;
  url: string;
  sourceId: string;
  choice: OutputChoice;
  maxSizeMB: number;
  maxDurationMin: number;
}

/** Downloaded pieces waiting to be converted: audio only, a combined file, or video plus separate audio. */
export interface Acquired {
  primary: string;
  audio: string | null;
  info: ParsedInfo;
}

type Progress = (p: { progress: number | null; speedBps: number | null; etaS: number | null }) => void;

export class Providers {
  constructor(private engine: Engine, private proxy: GuardProxy, private cacheDir: string, private rateLimit: () => number) {}

  private async tool(): Promise<{ exe: string; options: CommonOptions }> {
    const status = await this.engine.status();
    if (!status.ytdlp.available || !status.ytdlp.path) throw new Error("The download engine (yt-dlp) isn't installed. Open Settings and install it.");
    return {
      exe: status.ytdlp.path,
      options: { proxy: await this.proxy.url(), cacheDir: this.cacheDir, jsRuntime: status.jsRuntime.available ? process.execPath : null, rateLimitKBps: this.rateLimit() },
    };
  }

  private async json(args: (o: CommonOptions) => string[], signal?: AbortSignal, timeoutMs = 120_000): Promise<Record<string, unknown>> {
    const { exe, options } = await this.tool();
    const r = await run(exe, args(options), { signal, timeoutMs, env: jsRuntimeEnv(), maxStdout: 40 * 1024 * 1024 });
    if (r.code !== 0 && !r.stdout.trim().startsWith("{")) throw new Error(explainYtdlp(r.stderr));
    try {
      return JSON.parse(r.stdout) as Record<string, unknown>;
    } catch {
      throw new Error(explainYtdlp(r.stderr));
    }
  }

  async inspect(provider: ProviderId, url: string, signal?: AbortSignal): Promise<ParsedInfo> {
    if (provider === "archive") return (await this.archiveItem(url, signal)).info;
    return parseInfo(await this.json((o) => inspectArgs(o, url), signal));
  }

  async collection(provider: ProviderId, url: string, signal?: AbortSignal): Promise<{ title: string; creator: string; total: number; entries: CollectionEntry[] }> {
    if (provider === "archive") throw new Error("Internet Archive items with several files are imported from URL Import.");
    const info = await this.json((o) => collectionArgs(o, url, MAX_ENTRIES), signal, 300_000);
    const entries = parseEntries(info);
    if (!entries.length) throw new Error("No playlist items were found at that link.");
    return {
      title: typeof info.title === "string" ? info.title.slice(0, 200) : "Playlist",
      creator: typeof info.uploader === "string" ? info.uploader.slice(0, 200) : "",
      total: typeof info.playlist_count === "number" ? info.playlist_count : entries.length,
      entries,
    };
  }

  async search(q: SearchQuery, signal?: AbortSignal): Promise<{ results: SearchResult[]; hasMore: boolean }> {
    const text = q.text.trim().slice(0, 200);
    if (!text) throw new Error("Type something to search for.");
    const page = Math.max(1, Math.min(5, Math.floor(q.page) || 1));
    if (q.provider === "archive") return this.archiveSearch(text, page, q.mediaType, signal);
    const info = await this.json((o) => searchArgs(o, q.provider, text, page * SEARCH_PAGE), signal);
    const all = parseSearch(info, q.provider);
    return { results: all.slice((page - 1) * SEARCH_PAGE), hasMore: all.length >= page * SEARCH_PAGE && page < 5 };
  }

  private async archiveSearch(text: string, page: number, mediaType: SearchQuery["mediaType"], signal?: AbortSignal): Promise<{ results: SearchResult[]; hasMore: boolean }> {
    const types = mediaType === "audio" ? "audio OR etree" : mediaType === "video" ? "movies" : "audio OR etree OR movies";
    // Keywords only: quote-strip so the user's text can't change the query's structure.
    const words = text.replace(/[^\p{L}\p{N}\s'-]/gu, " ").trim();
    const u = new URL("https://archive.org/advancedsearch.php");
    u.searchParams.set("q", `(${words}) AND mediatype:(${types})`);
    for (const f of ["identifier", "title", "creator", "licenseurl", "mediatype"]) u.searchParams.append("fl[]", f);
    u.searchParams.set("rows", String(SEARCH_PAGE));
    u.searchParams.set("page", String(page));
    u.searchParams.set("output", "json");
    const r = await guardedJson<{ response?: { numFound: number; docs: { identifier: string; title?: string; creator?: string | string[]; licenseurl?: string; mediatype?: string }[] } }>(u.toString(), { signal });
    const docs = r.response?.docs ?? [];
    return {
      results: docs.map((d) => ({
        provider: "archive" as const,
        sourceId: d.identifier,
        url: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
        title: String(d.title ?? d.identifier).slice(0, 300),
        creator: [d.creator ?? ""].flat().join(", ").slice(0, 200),
        durationS: null,
        mediaType: d.mediatype === "movies" ? ("video" as const) : ("audio" as const),
        licenceUrl: d.licenseurl ?? null,
      })),
      hasMore: page < 5 && page * SEARCH_PAGE < (r.response?.numFound ?? 0),
    };
  }

  /** One Internet Archive item. Each downloadable media file becomes a selectable format. */
  private async archiveItem(url: string, signal?: AbortSignal): Promise<{ info: ParsedInfo; files: Map<string, { name: string; size: number }>; id: string }> {
    const m = /^https:\/\/(?:www\.)?archive\.org\/(?:details|download)\/([A-Za-z0-9._-]+)/.exec(url);
    if (!m) throw new Error("Use an archive.org item link (archive.org/details/…).");
    const id = m[1];
    const item = await guardedJson<{ metadata?: Record<string, unknown>; files?: { name: string; format?: string; size?: string; length?: string; height?: string; title?: string; private?: string }[] }>(`https://archive.org/metadata/${id}`, { signal });
    if (!item.metadata) throw new Error("That Internet Archive item doesn't exist.");
    const files = new Map<string, { name: string; size: number }>();
    const formats: SourceFormat[] = [];
    let durationS: number | null = null;
    for (const f of item.files ?? []) {
      const ext = path.extname(f.name).slice(1).toLowerCase();
      const audio = ["mp3", "flac", "ogg", "wav", "m4a", "opus", "aiff"].includes(ext);
      const video = ["mp4", "webm", "ogv", "m4v", "mov", "mpeg", "avi"].includes(ext);
      if ((!audio && !video) || f.private === "true") continue;
      const fid = `a${formats.length}`;
      const size = Number(f.size) || 0;
      const length = f.length?.includes(":") ? f.length.split(":").reduce((n, x) => n * 60 + Number(x), 0) : Number(f.length) || 0;
      if (length && !durationS) durationS = length;
      files.set(fid, { name: f.name, size });
      formats.push({ id: fid, kind: video ? "audio+video" : "audio", ext, acodec: audio ? ext : null, vcodec: video ? ext : null, height: Number(f.height) || null, fps: null, kbps: null, sampleRate: null, sizeBytes: size || null, sizeIsEstimate: false });
      if (formats.length >= 200) break;
    }
    const meta = item.metadata;
    const one = (v: unknown) => String([v ?? ""].flat()[0] ?? "");
    const licenceUrl = one(meta.licenseurl);
    const restricted = one(meta["access-restricted-item"]) === "true";
    return {
      id,
      files,
      info: {
        sourceId: id,
        title: one(meta.title).slice(0, 300) || id,
        creator: one(meta.creator).slice(0, 200),
        description: one(meta.description).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 2000),
        durationS,
        thumbnailUrl: `https://archive.org/services/img/${id}`,
        uploadDate: one(meta.publicdate).slice(0, 10).replaceAll("-", "") || null,
        formats,
        chapters: [],
        captions: [],
        eligibility: assessEligibility({ licenceUrl: isOpenLicence(licenceUrl) ? licenceUrl : null, availability: restricted ? "private" : null, formatCount: formats.length }),
      },
    };
  }

  async acquire(q: AcquireRequest, staging: string, onProgress: Progress, signal: AbortSignal): Promise<Acquired> {
    await fs.mkdir(staging, { recursive: true });
    return q.provider === "archive" ? this.acquireArchive(q, staging, onProgress, signal) : this.acquireYtdlp(q, staging, onProgress, signal);
  }

  private checkLimits(q: AcquireRequest, info: ParsedInfo): void {
    if (info.eligibility.state === "blocked") throw new Error(info.eligibility.reason);
    if (info.durationS && info.durationS > q.maxDurationMin * 60) throw new Error(`This item is longer than the ${q.maxDurationMin} minute limit (Settings).`);
  }

  private async acquireArchive(q: AcquireRequest, staging: string, onProgress: Progress, signal: AbortSignal): Promise<Acquired> {
    const item = await this.archiveItem(q.url, signal);
    this.checkLimits(q, item.info);
    const wantVideo = q.choice.kind === "video";
    const usable = item.info.formats.filter((f) => (wantVideo ? f.kind !== "audio" : true));
    // "Best" for audio: lossless original first, then the usual playable files.
    const rank = (f: SourceFormat) => (wantVideo ? (f.ext === "mp4" ? 2 : 1) * 1e12 + (f.sizeBytes ?? 0) : (["flac", "wav", "mp3", "m4a", "opus", "ogg"].indexOf(f.ext) + 1 || 99) * -1e12 + (f.sizeBytes ?? 0));
    const format = q.choice.formatId ? usable.find((f) => f.id === q.choice.formatId) : [...usable].filter((f) => !q.choice.maxHeight || !f.height || f.height <= q.choice.maxHeight).sort((a, b) => rank(b) - rank(a))[0];
    if (!format) throw new Error("No suitable file in this item.");
    const file = item.files.get(format.id)!;
    const limit = q.maxSizeMB * 1024 * 1024;
    if (file.size > limit) throw new Error(`The file is larger than the ${q.maxSizeMB} MB limit (Settings).`);
    const out = path.join(staging, `media.${format.ext}`);
    const res = await guardedGet(`https://archive.org/download/${item.id}/${file.name.split("/").map(encodeURIComponent).join("/")}`, { signal, timeoutMs: 120_000 });
    let got = 0, last = 0;
    const started = Date.now();
    const rateLimit = this.rateLimit() * 1024;
    const meter = new Transform({
      transform(chunk: Buffer, _e, cb) {
        got += chunk.length;
        if (got > limit) return cb(new Error("The file is larger than the size limit."));
        const now = Date.now();
        if (now - last > 300) {
          last = now;
          const speed = got / Math.max(0.001, (now - started) / 1000);
          onProgress({ progress: file.size ? Math.min(1, got / file.size) : null, speedBps: speed, etaS: file.size ? Math.round((file.size - got) / speed) : null });
        }
        const wait = rateLimit ? (got / rateLimit) * 1000 - (now - started) : 0;
        if (wait > 5) setTimeout(() => cb(null, chunk), wait);
        else cb(null, chunk);
      },
    });
    await pipeline(res, meter, createWriteStream(out), { signal });
    if (file.size && got !== file.size) throw new Error("The download was incomplete.");
    return { primary: out, audio: null, info: item.info };
  }

  /** A live item's streams. Only for items that are live right now. */
  async live(url: string, signal?: AbortSignal): Promise<{ title: string; creator: string; thumbnailUrl: string | null; streams: LiveStream[] }> {
    const info = await this.json((o) => inspectArgs(o, url), signal);
    if (info.is_live !== true) throw new Error("That item isn't live right now. Use URL Import for ordinary videos.");
    if (/^(private|premium_only|subscriber_only|needs_auth)$/.test(String(info.availability ?? ""))) throw new Error("This stream is private, paid or needs a sign-in.");
    const parsed = parseInfo(info);
    const streams = liveStreams(info);
    if (!streams.length) throw new Error("This stream can't be recorded.");
    // yt-dlp appends the current date and time to a live title.
    return { title: parsed.title.replace(/ \d{4}-\d\d-\d\d \d\d:\d\d$/, ""), creator: parsed.creator, thumbnailUrl: parsed.thumbnailUrl, streams };
  }

  /** The newest entries of a channel or playlist. */
  async latest(url: string, count: number, signal?: AbortSignal): Promise<{ title: string; entries: CollectionEntry[] }> {
    const info = await this.json((o) => collectionArgs(o, url, count), signal);
    return { title: String(info.title ?? info.uploader ?? "").slice(0, 200), entries: parseEntries(info) };
  }

  /** Uploaded subtitles if there are any, otherwise the site's automatic ones. */
  async captions(url: string, language: string, scratch: string, signal?: AbortSignal): Promise<{ text: string; language: string; automatic: boolean }> {
    await fs.mkdir(scratch, { recursive: true });
    try {
      for (const automatic of [false, true]) {
        const { exe, options } = await this.tool();
        const r = await run(exe, captionArgs(options, url, language, automatic, "subs.%(ext)s"), { cwd: scratch, signal, timeoutMs: 120_000, env: jsRuntimeEnv() });
        const found = (await fs.readdir(scratch)).filter((n) => /^subs\..*\.(vtt|srt)$/i.test(n)).sort((a, b) => a.length - b.length)[0];
        if (found) {
          const file = path.join(scratch, found);
          if ((await fs.stat(file)).size > 2 * 1024 * 1024) throw new Error("The subtitle file is unexpectedly large.");
          return { text: await fs.readFile(file, "utf8"), language: found.split(".").slice(-2)[0], automatic };
        }
        if (r.code !== 0) throw new Error(explainYtdlp(r.stderr));
      }
      throw new Error("That video has no subtitles in this language.");
    } finally {
      await fs.rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async fetchFormat(q: AcquireRequest, selector: string, staging: string, stem: string, onProgress: Progress, signal: AbortSignal): Promise<string> {
    const { exe, options } = await this.tool();
    const args = downloadArgs(options, { url: q.url, format: selector, outTemplate: `${stem}.%(ext)s`, ffmpeg: ffmpeg() ?? "ffmpeg", maxSizeMB: q.maxSizeMB });
    const r = await run(exe, args, { cwd: staging, signal, timeoutMs: 2 * 60 * 60_000, env: jsRuntimeEnv(), onLine: (line) => { const p = parseProgress(line); if (p) onProgress(p); } });
    const file = (await fs.readdir(staging)).find((n) => n.startsWith(`${stem}.`) && !/\.(part|ytdl|temp)$/i.test(n));
    if (r.code !== 0 || !file) {
      if (/larger than max-filesize/i.test(r.stdout + r.stderr)) throw new Error(`The file is larger than the ${q.maxSizeMB} MB limit (Settings).`);
      const message = explainYtdlp(r.stderr);
      const { ytdlp } = await this.engine.status();
      // Seen with an older copy installed on the computer: the site refuses its downloads, a current one works.
      if (/HTTP Error 403/i.test(message) && ytdlp.source === "system") {
        throw new Error(`The site refused the download (403). This used the yt-dlp already on your computer (${ytdlp.version}), which may be out of date. Choose Install yt-dlp in Settings, then Retry.`);
      }
      throw new Error(message);
    }
    return path.join(staging, file);
  }

  private async acquireYtdlp(q: AcquireRequest, staging: string, onProgress: Progress, signal: AbortSignal): Promise<Acquired> {
    // Re-inspected at run time: eligibility may have changed since it was queued.
    const info = await this.inspect(q.provider, q.url, signal);
    this.checkLimits(q, info);
    const chosen = q.choice.formatId ? info.formats.find((f) => f.id === q.choice.formatId) : undefined;
    if (q.choice.formatId && !chosen) throw new Error("The chosen format is no longer offered. Inspect the link again.");
    const h = q.choice.maxHeight ? `[height<=${Math.round(q.choice.maxHeight)}]` : "";
    let primary: string, audio: string | null = null;
    if (q.choice.kind === "audio") {
      primary = await this.fetchFormat(q, chosen?.id ?? "bestaudio/best", staging, "media", onProgress, signal);
    } else {
      primary = await this.fetchFormat(q, chosen?.id ?? `bestvideo[vcodec^=avc1]${h}/bestvideo${h}/best${h}`, staging, "media", onProgress, signal);
      const combined = chosen ? chosen.kind === "audio+video" : info.formats.every((f) => f.kind !== "video");
      if (!combined && info.formats.some((f) => f.kind === "audio")) audio = await this.fetchFormat(q, "bestaudio[acodec^=mp4a]/bestaudio", staging, "sound", onProgress, signal);
    }
    return { primary, audio, info };
  }
}
