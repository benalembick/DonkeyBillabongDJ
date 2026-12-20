/**
 * yt-dlp adapter (https://github.com/yt-dlp/yt-dlp), run as the user's own installed
 * command-line tool: search YouTube, read a pasted link (video or playlist) and download a
 * video's audio. Audio is kept as the site sends it (YouTube: AAC in .m4a) — no re-encode.
 *
 * Runs without a shell (argument arrays only, with "--" before every URL / search so nothing
 * can be read as an option), inside a private temp folder; the caller validates and moves the
 * file like any other download. Uses the app's bundled FFmpeg when yt-dlp needs one. Pure
 * Node: the process runner is injectable for tests.
 */
import type { ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { audioFiles, killTree, nodeRunner, toolEnv, type Runner } from "./spotdl";
import type { YtItem, YtResolved, YtToolStatus } from "../../src/acquire/ytdlpTypes";

/** yt-dlp versions from this date on use an external JavaScript runtime for YouTube (EJS). */
const EJS_SINCE = "2025.11";
const MAX_SEARCH = 25;
const MAX_PLAYLIST = 500;

/** Ways yt-dlp may be installed, in the order tried. */
function launchers(platform: string): { cmd: string; pre: string[] }[] {
  const l = [{ cmd: "yt-dlp", pre: [] as string[] }];
  if (platform === "win32") l.push({ cmd: "py", pre: ["-m", "yt_dlp"] }, { cmd: "python", pre: ["-m", "yt_dlp"] });
  else l.push({ cmd: "python3", pre: ["-m", "yt_dlp"] });
  return l;
}

/** Only plain http(s) links are handed to yt-dlp. */
export function checkUrl(raw: string): string {
  const t = String(raw ?? "").trim();
  if (t.length > 2048 || /\s/.test(t)) throw new Error("That doesn't look like a link");
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new Error("That doesn't look like a link");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http(s) links can be used");
  return u.toString();
}

/** A site id that is safe inside a file name and as a reuse tag. */
export function safeId(id: unknown): string | null {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/** yt-dlp's JSON entry (flat or full) → the item shape the pane shows. */
export function toItem(e: Record<string, unknown> | null | undefined): YtItem | null {
  if (!e) return null;
  const id = safeId(e.id);
  if (!id) return null;
  const ieKey = String(e.ie_key ?? e.extractor_key ?? "");
  let url = typeof e.webpage_url === "string" ? e.webpage_url : typeof e.url === "string" ? e.url : "";
  // Flat YouTube entries sometimes carry only the id.
  if (!/^https?:\/\//i.test(url) && /^youtube/i.test(ieKey)) url = `https://www.youtube.com/watch?v=${id}`;
  if (!/^https?:\/\//i.test(url)) return null;
  const thumbs = Array.isArray(e.thumbnails) ? (e.thumbnails as { url?: unknown }[]) : [];
  const thumb = typeof e.thumbnail === "string" ? e.thumbnail : thumbs.map((t) => t?.url).find((u): u is string => typeof u === "string" && u.startsWith("https://"));
  const d = Number(e.duration);
  return {
    id,
    title: String(e.title ?? id),
    channel: String(e.channel ?? e.uploader ?? e.playlist_uploader ?? ""),
    durationS: Number.isFinite(d) && d > 0 ? Math.round(d) : null,
    url,
    thumbnail: thumb && thumb.startsWith("https://") ? thumb : undefined,
  };
}

/** Parse a `-J` dump: a playlist (search results, playlist, channel) or a single video. */
export function parseDump(json: string, limit = MAX_PLAYLIST): YtResolved {
  const d = JSON.parse(json) as Record<string, unknown>;
  if (d._type === "playlist" || Array.isArray(d.entries)) {
    const items = ((d.entries as Record<string, unknown>[] | undefined) ?? []).map(toItem).filter((x): x is YtItem => !!x).slice(0, limit);
    return { kind: "playlist", title: String(d.title ?? "Playlist"), items };
  }
  const one = toItem(d);
  if (!one) throw new Error("yt-dlp didn't return a playable item for this link");
  return { kind: "video", title: one.title, items: [one] };
}

/** "DBDJ <downloaded> <total> <estimate>" progress lines (see --progress-template). */
export function parseProgress(line: string): number | null {
  const m = /^DBDJ (\d+) (\S+) (\S+)/.exec(line);
  if (!m) return null;
  const got = Number(m[1]);
  const total = Number(m[2]) || Number(m[3]);
  return total > 0 ? Math.min(1, got / total) : null;
}

/** yt-dlp's own error, without progress lines; with a hint for the usual YouTube breakage. */
export function explainYt(tail: string[], code: number): string {
  const lines = tail.filter((t) => !/^DBDJ |^\[download\]|^Deprecated Feature/i.test(t));
  const errors = lines.filter((t) => /^ERROR|error|unavailable|private|sign in|not available|forbidden|403|429/i.test(t));
  const pick = (errors.length ? errors : lines).slice(-2).map((t) => t.replace(/\s{2,}/g, " "));
  if (pick.some((t) => /sign in to confirm|HTTP Error 403|nsig|Requested format is not available|player/i.test(t))) {
    pick.push("YouTube changed or refused — update with: pip install -U \"yt-dlp[default]\" (or yt-dlp -U), and install Deno for YouTube");
  }
  return pick.length ? `: ${pick.join(" · ")}` : code ? ` (exit code ${code})` : "";
}

/** A path an external program can open: never inside Electron's app.asar archive. */
export function unpacked(p: string): string {
  return p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
}

export class YtDlp {
  private launcher: { cmd: string; pre: string[] } | null = null;
  private jsArgs: string[] = [];
  private status: YtToolStatus | null = null;

  constructor(
    private ffmpeg: string | null,
    private runner: Runner = nodeRunner,
    private platform = process.platform,
    private home = os.homedir(),
  ) {}

  async check(force = false): Promise<YtToolStatus> {
    if (this.status && !force) return this.status;
    const env = await toolEnv(process.env, this.platform, this.home);
    let found: { cmd: string; pre: string[]; version: string } | null = null;
    for (const l of launchers(this.platform)) {
      const r = await this.runner.run(l.cmd, [...l.pre, "--version"], { timeoutMs: 45_000, env }).catch(() => null);
      const version = r && r.code === 0 ? r.stdout.trim().split(/\s+/).pop() : undefined;
      if (version && /^\d{4}\.\d{2}\.\d{2}/.test(version)) {
        found = { ...l, version };
        break;
      }
    }
    if (!found) {
      this.launcher = null;
      return (this.status = {
        available: false,
        reason: "yt-dlp isn't installed (or isn't on PATH).",
        setup:
          this.platform === "win32"
            ? "Install it with: winget install yt-dlp  (or, with Python 3: pip install -U \"yt-dlp[default]\")"
            : this.platform === "darwin"
              ? "Install it with: brew install yt-dlp  (or: pip3 install -U \"yt-dlp[default]\")"
              : "Install it with your package manager (Arch: sudo pacman -S yt-dlp, Fedora: sudo dnf install yt-dlp) or, for the newest version: pipx install \"yt-dlp[default]\"",
      });
    }
    // YouTube needs a JavaScript runtime in current yt-dlp. Deno is used by default; Node must be named.
    this.jsArgs = [];
    let jsRuntime: string | null = null;
    if (found.version >= EJS_SINCE) {
      const deno = await this.runner.run("deno", ["--version"], { timeoutMs: 15_000, env }).then((r) => r.code === 0, () => false);
      if (deno) jsRuntime = "Deno";
      else if (await this.runner.run("node", ["--version"], { timeoutMs: 15_000, env }).then((r) => r.code === 0, () => false)) {
        jsRuntime = "Node.js";
        this.jsArgs = ["--js-runtimes", "node"];
      }
    }
    this.launcher = { cmd: found.cmd, pre: found.pre };
    return (this.status = { available: true, version: found.version, jsRuntime: found.version >= EJS_SINCE ? jsRuntime : undefined });
  }

  private async ready(): Promise<{ cmd: string; pre: string[] }> {
    if (!this.launcher) {
      const s = await this.check(true);
      if (!s.available) throw new Error(`${s.reason} ${s.setup ?? ""}`.trim());
    }
    return this.launcher!;
  }

  private common(): string[] {
    return ["--ignore-config", "--no-warnings", "--no-color", ...this.jsArgs];
  }

  /** YouTube search (flat: titles, channels and lengths only, so it is quick). */
  async search(query: string, o: { limit?: number; signal?: AbortSignal } = {}): Promise<YtItem[]> {
    const q = String(query ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    if (!q) return [];
    const n = Math.max(1, Math.min(MAX_SEARCH, o.limit ?? 15));
    const out = await this.capture([...this.common(), "-J", "--flat-playlist", "--", `ytsearch${n}:${q}`], o.signal, 90_000);
    return parseDump(out, n).items;
  }

  /** Read a pasted link: one video, or a playlist's entries (flat). */
  async resolve(url: string, o: { signal?: AbortSignal } = {}): Promise<YtResolved> {
    const link = checkUrl(url);
    const out = await this.capture([...this.common(), "-J", "--flat-playlist", "--playlist-end", String(MAX_PLAYLIST), "--", link], o.signal, 5 * 60_000);
    return parseDump(out);
  }

  /**
   * Download one item's audio into `workDir` (created, private). Returns the produced file.
   * Prefers YouTube's AAC stream (.m4a, plays everywhere); otherwise the best audio, extracted
   * without re-encoding.
   */
  async download(url: string, workDir: string, o: { signal?: AbortSignal; timeoutMs?: number; onProgress?: (p: number) => void } = {}): Promise<string> {
    const link = checkUrl(url);
    const l = await this.ready();
    await fs.mkdir(workDir, { recursive: true });
    const args = [
      ...this.common(),
      "--no-playlist",
      "-f", "bestaudio[ext=m4a]/bestaudio/best",
      "-x",
      ...(this.ffmpeg ? ["--ffmpeg-location", unpacked(this.ffmpeg)] : []),
      "--newline",
      "--progress-template", "download:DBDJ %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
      // Relative: yt-dlp runs inside workDir.
      "-o", "%(id)s.%(ext)s",
      "--", link,
    ];
    const env = await toolEnv(process.env, this.platform, this.home);
    const child = this.runner.start(l.cmd, [...l.pre, ...args], { cwd: workDir, env });
    const tail: string[] = [];
    const code = await this.watch(child, tail, o.signal, o.timeoutMs ?? 20 * 60_000, (line) => {
      const p = parseProgress(line);
      if (p !== null) o.onProgress?.(p);
    });
    const files = (await audioFiles(workDir)).sort((a, b) => b.size - a.size);
    if (!files.length) throw new Error(`yt-dlp couldn't download this${explainYt(tail, code)}`);
    return files[0].p;
  }

  /** Run to completion, collecting stdout (JSON dumps can be large). */
  private async capture(args: string[], signal: AbortSignal | undefined, timeoutMs: number): Promise<string> {
    const l = await this.ready();
    const env = await toolEnv(process.env, this.platform, this.home);
    const cwd = os.tmpdir();
    const child = this.runner.start(l.cmd, [...l.pre, ...args], { cwd, env });
    const chunks: Buffer[] = [];
    child.stdout?.on("data", (b: Buffer) => chunks.push(b));
    const tail: string[] = [];
    const code = await this.watch(child, tail, signal, timeoutMs, undefined, true);
    const out = Buffer.concat(chunks).toString("utf8").trim();
    if (code !== 0 || !out.startsWith("{")) throw new Error(`yt-dlp couldn't read this${explainYt(tail, code)}`);
    return out;
  }

  private async watch(child: ChildProcess, tail: string[], signal: AbortSignal | undefined, timeoutMs: number, onLine?: (line: string) => void, stderrOnly = false): Promise<number> {
    const onData = (b: Buffer) => {
      for (const line of b.toString("utf8").split(/\r?\n|\r/)) {
        const t = line.trim();
        if (!t) continue;
        onLine?.(t);
        if (t.startsWith("DBDJ ")) continue;
        tail.push(t);
        if (tail.length > 30) tail.shift();
      }
    };
    if (!stderrOnly) child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    const kill = () => killTree(child, this.platform);
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    const code = await new Promise<number>((resolve) => {
      child.on("error", (e) => {
        tail.push(String(e.message));
        resolve(-1);
      });
      child.on("close", (c) => resolve(c ?? -1));
    });
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
    if (signal?.aborted) throw new Error("Cancelled");
    return code;
  }
}

/** Remove a work folder (best effort). */
export async function removeDir(dir: string): Promise<void> {
  await fs.rm(path.resolve(dir), { recursive: true, force: true }).catch(() => undefined);
}
