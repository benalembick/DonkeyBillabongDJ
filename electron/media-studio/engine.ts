/**
 * yt-dlp as an optional managed component: detection, signature- and hash-checked install from the official
 * GitHub releases, versioned folders, rollback and removal. Also FFmpeg and JavaScript runtime status.
 */
import { createHash } from "node:crypto";
import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import ffmpegPath from "ffmpeg-static";
import type { EngineStatus, Settings } from "../../src/media-studio/types";
import { guardedBuffer, guardedGet, guardedJson } from "./net";
import { rsaKeyFromArmored, verifyDetached } from "./pgp";
import { childEnv, run } from "./run";
import { YTDLP_PUBLIC_KEY } from "./ytdlpKey";

const REPOS = { stable: "yt-dlp/yt-dlp", nightly: "yt-dlp/yt-dlp-nightly-builds" };
const MAX_BINARY = 150 * 1024 * 1024;
const TAG = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;

export function assetName(platform = process.platform, arch = process.arch): string | null {
  if (platform === "win32") return arch === "arm64" ? "yt-dlp_arm64.exe" : "yt-dlp.exe";
  if (platform === "darwin") return "yt-dlp_macos";
  return null;
}

/** The expected SHA-256 of `name` from a verified SHA2-256SUMS file. */
export function checksumFor(sums: string, name: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m && m[2] === name) return m[1].toLowerCase();
  }
  return null;
}

const exeName = () => (process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
export const ffmpeg = (): string | null => (typeof ffmpegPath === "string" && ffmpegPath ? ffmpegPath.replace(/app\.asar(?!\.unpacked)/, "app.asar.unpacked") : null);
/** Electron's own binary behaves as Node when ELECTRON_RUN_AS_NODE is set. */
export const jsRuntimeEnv = () => childEnv({ ELECTRON_RUN_AS_NODE: "1" });

export class Engine {
  private cache: EngineStatus | null = null;
  private busy = false;
  constructor(private binDir: string, private settings: () => Settings, private log: (m: string) => void) {}

  private async version(file: string): Promise<string | null> {
    // A first run can take a while (antivirus scanning a new executable).
    const r = await run(file, ["--ignore-config", "--version"], { timeoutMs: 90_000 }).catch(() => null);
    const v = r?.code === 0 ? r.stdout.trim() : "";
    return /^\d{4}\.\d{2}\.\d{2}/.test(v) ? v : null;
  }

  /** Installed managed versions, newest first. */
  private async managed(): Promise<string[]> {
    const names = await fs.readdir(this.binDir).catch(() => [] as string[]);
    const ok: string[] = [];
    for (const n of names) {
      if (TAG.test(n) && (await fs.stat(path.join(this.binDir, n, exeName())).catch(() => null))?.isFile()) ok.push(n);
    }
    return ok.sort().reverse();
  }

  private async active(): Promise<string | null> {
    const versions = await this.managed();
    const pinned = (await fs.readFile(path.join(this.binDir, "active"), "utf8").catch(() => "")).trim();
    return versions.includes(pinned) ? pinned : versions[0] ?? null;
  }

  /** A copy the user installed themselves: looked for on PATH, never modified. */
  private async system(): Promise<{ path: string; version: string } | null> {
    const dirs = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter);
    if (process.platform === "darwin") dirs.push("/opt/homebrew/bin", "/usr/local/bin");
    for (const dir of dirs) {
      if (!dir || !path.isAbsolute(dir)) continue;
      const file = path.join(dir, exeName());
      if (!(await fs.stat(file).catch(() => null))?.isFile()) continue;
      const version = await this.version(file);
      if (version) return { path: file, version };
    }
    return null;
  }

  async status(force = false): Promise<EngineStatus> {
    if (this.cache && !force) return this.cache;
    const versions = await this.managed();
    const tag = await this.active();
    const system = await this.system();
    const managedPath = tag ? path.join(this.binDir, tag, exeName()) : null;
    const preferred = this.settings().engineSource;
    let ytdlp: EngineStatus["ytdlp"] = { available: false, version: null, path: null, source: null };
    if (preferred === "system" && system) ytdlp = { available: true, version: system.version, path: system.path, source: "system" };
    else if (managedPath) {
      const version = await this.version(managedPath);
      ytdlp = version
        ? { available: true, version, path: managedPath, source: "managed" }
        : { available: false, version: tag, path: managedPath, source: "managed", problem: "The installed engine doesn't start. Reinstall it or roll back." };
    } else if (system) ytdlp = { available: true, version: system.version, path: system.path, source: "system" };

    const ff = ffmpeg();
    const fr = ff ? await run(ff, ["-version"], { timeoutMs: 30_000 }).catch(() => null) : null;
    const js = await run(process.execPath, ["--version"], { timeoutMs: 30_000, env: jsRuntimeEnv() }).catch(() => null);
    const node = /^v(\d+)\./.exec(js?.stdout.trim() ?? "");
    return (this.cache = {
      ytdlp,
      managedVersions: versions,
      systemFound: system,
      ffmpeg: { available: fr?.code === 0, version: /ffmpeg version (\S+)/.exec(fr?.stdout ?? "")?.[1] ?? null },
      jsRuntime: node && Number(node[1]) >= 22
        ? { available: true, description: `Built into the app (Node ${js!.stdout.trim()})` }
        : { available: false, description: "The app's JavaScript runtime couldn't be started" },
      platformAsset: assetName(),
    });
  }

  async latest(): Promise<{ tag: string; sizeBytes: number }> {
    const repo = REPOS[this.settings().channel];
    const r = await guardedJson<{ tag_name: string; assets: { name: string; size: number }[] }>(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
    if (!TAG.test(r.tag_name)) throw new Error("Unexpected release name from GitHub.");
    return { tag: r.tag_name, sizeBytes: r.assets.find((a) => a.name === assetName())?.size ?? 0 };
  }

  async install(): Promise<void> {
    const name = assetName();
    if (!name) throw new Error("Managed installation isn't available on this platform.");
    if (this.busy) throw new Error("An installation is already running.");
    this.busy = true;
    const staging = path.join(this.binDir, ".staging");
    try {
      const { tag } = await this.latest();
      const base = `https://github.com/${REPOS[this.settings().channel]}/releases/download/${tag}`;
      const sums = (await guardedBuffer(`${base}/SHA2-256SUMS`, 1024 * 1024)).data;
      const sig = (await guardedBuffer(`${base}/SHA2-256SUMS.sig`, 64 * 1024)).data;
      if (!verifyDetached(sums, sig, rsaKeyFromArmored(YTDLP_PUBLIC_KEY))) throw new Error("The release's signature doesn't match the yt-dlp signing key. Nothing was installed.");
      const expected = checksumFor(sums.toString("utf8"), name);
      if (!expected) throw new Error(`The signed checksum list has no entry for ${name}.`);

      await fs.rm(staging, { recursive: true, force: true });
      await fs.mkdir(staging, { recursive: true });
      const file = path.join(staging, exeName());
      const hash = createHash("sha256");
      let size = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _e, cb) {
          size += chunk.length;
          hash.update(chunk);
          cb(size > MAX_BINARY ? new Error("Download is larger than expected.") : null, chunk);
        },
      });
      await pipeline(await guardedGet(`${base}/${name}`, { timeoutMs: 120_000 }), meter, createWriteStream(file));
      if (hash.digest("hex") !== expected) throw new Error("The downloaded engine doesn't match the signed checksum. Nothing was installed.");
      await fs.chmod(file, 0o755);
      if (!(await this.version(file))) throw new Error("The downloaded engine didn't start. Nothing was installed.");

      const dir = path.join(this.binDir, tag);
      await fs.rm(dir, { recursive: true, force: true });
      await fs.rename(staging, dir);
      await fs.writeFile(path.join(this.binDir, "active"), tag);
      // Keep the new version and one previous version for rollback.
      for (const old of (await this.managed()).filter((v) => v !== tag).slice(1)) await fs.rm(path.join(this.binDir, old), { recursive: true, force: true });
      this.log(`Installed yt-dlp ${tag} (signature and checksum verified)`);
    } finally {
      this.busy = false;
      this.cache = null;
      await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async rollback(): Promise<void> {
    const current = await this.active();
    const other = (await this.managed()).find((v) => v !== current);
    if (!other) throw new Error("There is no other installed version to return to.");
    await fs.writeFile(path.join(this.binDir, "active"), other);
    this.cache = null;
    this.log(`Rolled back to yt-dlp ${other}`);
  }

  async remove(): Promise<void> {
    await fs.rm(this.binDir, { recursive: true, force: true });
    this.cache = null;
    this.log("Removed the managed yt-dlp");
  }
}
