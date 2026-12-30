/** The yt-dlp adapter's pure half: command-line arguments and output parsing. Process handling lives in electron/media-studio. */
import { PROVIDERS, checkUrl, assessEligibility } from "./policy";
import type { CollectionEntry, Eligibility, ProviderId, SearchResult, SourceFormat } from "./types";

/** Extractors yt-dlp may use. Everything else, including the generic extractor, is refused. */
export const EXTRACTORS = "youtube,youtube:playlist,youtube:tab,youtube:search,youtube:clip,youtube:consent,youtube:truncated_id,soundcloud,soundcloud:set,soundcloud:playlist,soundcloud:search,vimeo,vimeo:pro,Bandcamp,Bandcamp:album,archive.org";

export interface CommonOptions {
  proxy: string;
  cacheDir: string;
  /** Path of a JavaScript runtime that behaves as `node`. */
  jsRuntime: string | null;
  rateLimitKBps?: number;
}

export function commonArgs(o: CommonOptions): string[] {
  const a = [
    "--ignore-config", "--no-plugin-dirs", "--no-exec", "--no-update",
    "--use-extractors", EXTRACTORS,
    "--proxy", o.proxy,
    "--cache-dir", o.cacheDir,
    "--socket-timeout", "20",
    "--encoding", "utf-8",
  ];
  if (o.jsRuntime) a.push("--js-runtimes", `node:${o.jsRuntime}`);
  if (o.rateLimitKBps && o.rateLimitKBps > 0) a.push("--limit-rate", `${Math.round(o.rateLimitKBps)}K`);
  return a;
}

export const inspectArgs = (o: CommonOptions, url: string) => [...commonArgs(o), "--dump-single-json", "--no-playlist", "--no-warnings", "--", url];

export const collectionArgs = (o: CommonOptions, url: string, limit: number) => [...commonArgs(o), "--dump-single-json", "--flat-playlist", "--playlist-end", String(limit), "--no-warnings", "--", url];

export function searchArgs(o: CommonOptions, provider: ProviderId, text: string, count: number): string[] {
  const prefix = provider === "youtube" ? "ytsearch" : provider === "soundcloud" ? "scsearch" : null;
  if (!prefix) throw new Error(`${PROVIDERS[provider].name} has no search in yt-dlp — open the site's search instead.`);
  return [...commonArgs(o), "--dump-single-json", "--flat-playlist", "--no-warnings", "--", `${prefix}${count}:${text}`];
}

/** Subtitles only. `automatic` asks for the site's machine captions instead of uploaded ones. */
export function captionArgs(o: CommonOptions, url: string, language: string, automatic: boolean, outTemplate: string): string[] {
  const lang = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language) ? language : "en";
  // Uploaded tracks may carry a region (en-GB); automatic ones are listed in hundreds of translations, so only the original.
  const wanted = automatic ? `${lang}-orig,${lang}` : `${lang},${lang}-.*`;
  return [...commonArgs(o), "--no-playlist", "--skip-download", automatic ? "--write-auto-subs" : "--write-subs", "--sub-langs", wanted, "--sub-format", "vtt/srt/best", "--output", outTemplate, "--", url];
}

export interface DownloadArgs {
  url: string;
  format: string;
  outTemplate: string;
  ffmpeg: string;
  maxSizeMB: number;
}

export function downloadArgs(o: CommonOptions, d: DownloadArgs): string[] {
  return [
    ...commonArgs(o),
    "--no-playlist", "--no-mtime", "--no-continue",
    // yt-dlp's own HLS/DASH downloader, so every request goes through the filtering proxy.
    "--downloader", "native",
    "--ffmpeg-location", d.ffmpeg,
    "--max-filesize", `${d.maxSizeMB}M`,
    "--format", d.format,
    "--newline", "--progress",
    "--progress-template", "download:DBDJ %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s",
    "--output", d.outTemplate,
    "--", d.url,
  ];
}

export function parseProgress(line: string): { progress: number | null; speedBps: number | null; etaS: number | null } | null {
  if (!line.startsWith("DBDJ ")) return null;
  const [done, total, estimate, speed, eta] = line.slice(5).split(" ").map((x) => (x === "NA" || x === undefined ? null : Number(x)));
  const all = total || estimate;
  return { progress: done != null && all ? Math.max(0, Math.min(1, done / all)) : null, speedBps: speed || null, etaS: eta ?? null };
}

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const codec = (v: unknown) => (typeof v === "string" && v !== "none" ? v.split(".")[0] : null);
type Json = Record<string, unknown>;

export function parseFormats(info: Json): SourceFormat[] {
  const list = Array.isArray(info.formats) ? (info.formats as Json[]) : info.url ? [info] : [];
  const out: SourceFormat[] = [];
  for (const f of list) {
    const id = str(f.format_id, 80) || "0";
    if (!/^[A-Za-z0-9._+-]+$/.test(id) || f.ext === "mhtml") continue; // storyboards are not media
    let acodec = codec(f.acodec);
    const vcodec = codec(f.vcodec);
    // Some sites report no codecs at all: treat a known audio extension as audio.
    if (!acodec && !vcodec) {
      if (f.acodec === "none" && f.vcodec === "none") continue;
      acodec = str(f.ext, 10) || "unknown";
    }
    const size = num(f.filesize);
    out.push({
      id,
      kind: vcodec ? (acodec ? "audio+video" : "video") : "audio",
      ext: str(f.ext, 10) || "?",
      acodec,
      vcodec,
      height: num(f.height),
      fps: num(f.fps),
      kbps: num(f.tbr) ?? num(f.abr),
      sampleRate: num(f.asr),
      sizeBytes: size ?? num(f.filesize_approx),
      sizeIsEstimate: size == null,
    });
  }
  return out;
}

export interface ParsedInfo {
  sourceId: string;
  title: string;
  creator: string;
  description: string;
  durationS: number | null;
  thumbnailUrl: string | null;
  uploadDate: string | null;
  formats: SourceFormat[];
  chapters: { title: string; start: number; end: number }[];
  captions: string[];
  eligibility: Eligibility;
}

export function parseInfo(info: Json): ParsedInfo {
  const formats = parseFormats(info);
  const chapters = (Array.isArray(info.chapters) ? (info.chapters as Json[]) : []).slice(0, 200).map((c) => ({ title: str(c.title, 200), start: num(c.start_time) ?? 0, end: num(c.end_time) ?? 0 }));
  const licence = str(info.license);
  // YouTube reports the licence as words, not a link.
  const licenceUrl = /creative commons attribution/i.test(licence) ? "https://creativecommons.org/licenses/by/3.0/" : /^https?:/.test(licence) ? licence : null;
  return {
    sourceId: str(info.id, 200),
    title: str(info.track) || str(info.title) || "Untitled",
    creator: str(info.artist) || str(info.uploader) || str(info.channel) || str(info.creator),
    description: str(info.description, 2000),
    durationS: num(info.duration),
    thumbnailUrl: str(info.thumbnail, 2000) || null,
    uploadDate: str(info.upload_date, 8) || null,
    formats,
    chapters,
    captions: Object.keys((info.subtitles as Json | undefined) ?? {}).slice(0, 60),
    eligibility: assessEligibility({
      licenceUrl,
      availability: str(info.availability, 40) || null,
      isLive: info.is_live === true || info.live_status === "is_upcoming",
      hasDrm: info._has_drm === true && formats.length === 0,
      formatCount: formats.length,
    }),
  };
}

function entryUrl(e: Json): string | null {
  for (const raw of [e.webpage_url, e.url]) {
    if (typeof raw !== "string") continue;
    try {
      return checkUrl(raw).url;
    } catch {
      /* not a supported link */
    }
  }
  return null;
}

export function parseEntries(info: Json): CollectionEntry[] {
  const list = Array.isArray(info.entries) ? (info.entries as (Json | null)[]) : [];
  const out: CollectionEntry[] = [];
  for (const e of list) {
    if (!e) continue;
    const url = entryUrl(e);
    if (!url) continue;
    const title = str(e.title) || decodeURIComponent(url.split("/").pop() ?? "").replace(/[-_]+/g, " ");
    const eligible = !/^\[(private|deleted) video\]$/i.test(title) && !/^(private|premium_only|subscriber_only|needs_auth)$/.test(str(e.availability, 40));
    out.push({ index: out.length, url, sourceId: str(e.id, 200), title, creator: str(e.uploader) || str(e.channel), durationS: num(e.duration), eligible });
  }
  return out;
}

export function parseSearch(info: Json, provider: ProviderId): SearchResult[] {
  return parseEntries(info).map((e) => ({ provider, sourceId: e.sourceId, url: e.url, title: e.title, creator: e.creator, durationS: e.durationS, mediaType: provider === "soundcloud" ? "audio" : "video", licenceUrl: null }));
}

/** yt-dlp's error text without URLs' query strings, traceback noise or update nagging. */
export function explainYtdlp(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => l.startsWith("ERROR:"));
  const text = (errors.length ? errors : lines).slice(-2).join(" ").replace(/^ERROR:\s*/, "");
  const clean = text.replace(/\?[^\s'"]+/g, "?…").slice(0, 400);
  if (/no suitable extractor/i.test(clean)) return "That link isn't a supported item on this source.";
  if (/sign in|confirm your age|log ?in|private video/i.test(clean)) return `The source requires a sign-in for this item. (${clean})`;
  return clean || "The download engine failed without a message.";
}
