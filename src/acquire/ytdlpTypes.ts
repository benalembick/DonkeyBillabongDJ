/** Shapes shared by the yt-dlp source (electron/acquire/ytdlp.ts) and its pane (src/ui/YtDlpPane.tsx). */

/** One video / track yt-dlp can download. */
export interface YtItem {
  /** The site's own id (YouTube: 11 characters). */
  id: string;
  title: string;
  /** Channel or uploader. */
  channel: string;
  durationS: number | null;
  /** Page link handed back to yt-dlp to download. */
  url: string;
  thumbnail?: string;
}

/** A pasted link: one video, or a playlist / channel / album with its entries. */
export interface YtResolved {
  kind: "video" | "playlist";
  title: string;
  items: YtItem[];
}

export interface YtToolStatus {
  available: boolean;
  version?: string;
  /** A JavaScript runtime yt-dlp can use for YouTube (Deno, or Node). */
  jsRuntime?: string | null;
  reason?: string;
  setup?: string;
}

export interface YtDownloadRequest {
  /** Progress / cancel id (the renderer's). */
  id: string;
  url: string;
  /** The item's site id, used to name the file and reuse an earlier download. */
  itemId: string;
  title: string;
}

/** Search terms vs links: anything that parses as an http(s) URL is a link. */
export function isLink(text: string): boolean {
  const t = text.trim();
  if (!/^https?:\/\//i.test(t) || /\s/.test(t)) return false;
  try {
    new URL(t);
    return true;
  } catch {
    return false;
  }
}
