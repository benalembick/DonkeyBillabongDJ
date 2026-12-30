/** Live streams (HLS): reading playlists and choosing a stream. Pure. */

export interface HlsSegment { sequence: number; url: string; seconds: number }
export interface HlsPlaylist {
  /** Set for a master playlist: the variant to follow instead. */
  variant: string | null;
  segments: HlsSegment[];
  init: string | null;
  targetSeconds: number;
  ended: boolean;
}

export function parseHls(text: string, base: string): HlsPlaylist {
  if (!text.startsWith("#EXTM3U")) throw new Error("That isn't a stream playlist.");
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const abs = (u: string) => new URL(u, base).toString();
  let sequence = 0, seconds = 0, targetSeconds = 5, init: string | null = null, ended = false;
  const segments: HlsSegment[] = [];
  let best = -1, variant: string | null = null, pendingBandwidth: number | null = null;
  for (const l of lines) {
    if (l.startsWith("#EXT-X-KEY") && !/METHOD=NONE/.test(l)) throw new Error("This stream is encrypted and can't be recorded.");
    if (l.startsWith("#EXT-X-BYTERANGE")) throw new Error("This kind of stream can't be recorded.");
    if (l.startsWith("#EXT-X-STREAM-INF")) pendingBandwidth = Number(/[:,]BANDWIDTH=(\d+)/.exec(l)?.[1] ?? 0);
    else if (l.startsWith("#EXT-X-MEDIA-SEQUENCE:")) sequence = Number(l.split(":")[1]) || 0;
    else if (l.startsWith("#EXT-X-TARGETDURATION:")) targetSeconds = Number(l.split(":")[1]) || 5;
    else if (l.startsWith("#EXT-X-MAP:")) init = abs(/URI="([^"]+)"/.exec(l)?.[1] ?? "");
    else if (l.startsWith("#EXTINF:")) seconds = parseFloat(l.slice(8)) || 0;
    else if (l === "#EXT-X-ENDLIST") ended = true;
    else if (!l.startsWith("#")) {
      if (pendingBandwidth !== null) {
        if (pendingBandwidth > best) { best = pendingBandwidth; variant = abs(l); }
        pendingBandwidth = null;
      } else segments.push({ sequence: sequence++, url: abs(l), seconds });
    }
  }
  return { variant, segments, init, targetSeconds, ended };
}

export interface LiveStream { url: string; height: number; hasVideo: boolean; hasAudio: boolean }

/** The HLS formats in yt-dlp's information for a live item. */
export function liveStreams(info: Record<string, unknown>): LiveStream[] {
  const out: LiveStream[] = [];
  for (const f of Array.isArray(info.formats) ? (info.formats as Record<string, unknown>[]) : []) {
    if (!String(f.protocol ?? "").startsWith("m3u8") || typeof f.url !== "string") continue;
    out.push({ url: f.url, height: typeof f.height === "number" ? f.height : 0, hasVideo: f.vcodec !== "none", hasAudio: f.acodec !== "none" });
  }
  return out;
}

/** One stream carrying what is wanted: video with sound up to 1080p, or for audio the smallest that has it. */
export function chooseStream(streams: LiveStream[], kind: "audio" | "video"): LiveStream | null {
  const withAudio = streams.filter((s) => s.hasAudio);
  if (kind === "audio") return withAudio.sort((a, b) => Number(a.hasVideo) - Number(b.hasVideo) || a.height - b.height)[0] ?? null;
  const both = withAudio.filter((s) => s.hasVideo).sort((a, b) => b.height - a.height);
  return both.find((s) => s.height <= 1080) ?? both[both.length - 1] ?? null;
}
