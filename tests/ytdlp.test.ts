/**
 * yt-dlp adapter with a fake process runner: no real tool is run and nothing is downloaded.
 */
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Runner } from "../electron/acquire/spotdl";
import { checkUrl, explainYt, parseDump, parseProgress, unpacked, YtDlp } from "../electron/acquire/ytdlp";
import { isLink } from "../src/acquire/ytdlpTypes";

const VIDEO = "https://www.youtube.com/watch?v=DGTFqaQh26w";

let home: string;
let work: string;
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "dbdj-ytdlp-home-"));
  work = path.join(home, "work");
});
afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

interface Call {
  cmd: string;
  args: string[];
}

const SEARCH_DUMP = JSON.stringify({
  _type: "playlist",
  id: "royalty free",
  title: "royalty free",
  entries: [
    { _type: "url", ie_key: "Youtube", id: "DGTFqaQh26w", url: VIDEO, title: "Jazz Cafe", channel: "Unwind Station", duration: 7516, thumbnails: [{ url: "https://i.ytimg.com/vi/DGTFqaQh26w/hq.jpg" }] },
    { _type: "url", ie_key: "Youtube", id: "AIiELJ_gvGg", title: "Only an id", uploader: "Drost", duration: 398.4 },
    { _type: "url", ie_key: "Youtube", id: "../../etc", url: "https://x", title: "bad id" },
  ],
});

/** Fake runner: `installed` launchers answer --version; start() answers -J dumps or writes `produce`. */
function fakeRunner(o: { installed?: string[]; version?: string; deno?: boolean; node?: boolean; dump?: string; produce?: string | null; failWith?: string[]; hang?: boolean } = {}) {
  const calls: Call[] = [];
  const runner: Runner = {
    run: async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "deno") return { code: o.deno ? 0 : -1, stdout: "deno 2.5.0", stderr: "" };
      if (cmd === "node") return { code: o.node ? 0 : -1, stdout: "v24.0.0", stderr: "" };
      const key = [cmd, ...args.slice(0, -1)].join(" ");
      return o.installed?.includes(key) ? { code: 0, stdout: `${o.version ?? "2026.10.21"}\n`, stderr: "" } : { code: -1, stdout: "", stderr: "not found" };
    },
    start: (cmd, args, so) => {
      calls.push({ cmd, args });
      const child = new EventEmitter() as ChildProcess & EventEmitter;
      const stdout = new EventEmitter();
      const stderr = new EventEmitter();
      Object.assign(child, { stdout, stderr, pid: 4242, exitCode: null, kill: () => { child.emit("close", null); return true; } });
      setTimeout(async () => {
        if (o.hang) return;
        if (o.failWith) {
          stderr.emit("data", Buffer.from(o.failWith.join("\n")));
          child.emit("close", 1);
          return;
        }
        if (args.includes("-J")) {
          stdout.emit("data", Buffer.from(o.dump ?? SEARCH_DUMP));
          child.emit("close", 0);
          return;
        }
        stdout.emit("data", Buffer.from("DBDJ 512 2048 NA\nDBDJ 2048 2048 NA\n"));
        if (o.produce) await fs.writeFile(path.join(so.cwd, o.produce), Buffer.alloc(2048, 1));
        child.emit("close", 0);
      }, 5);
      return child;
    },
  };
  return { runner, calls };
}

describe("yt-dlp detection", () => {
  it("explains how to install it when missing (per platform)", async () => {
    const { runner } = fakeRunner();
    expect(await new YtDlp(null, runner, "win32", home).check()).toMatchObject({ available: false, setup: expect.stringMatching(/winget install yt-dlp/) });
    expect(await new YtDlp(null, runner, "linux", home).check()).toMatchObject({ available: false, setup: expect.stringMatching(/pacman -S yt-dlp/) });
  });
  it("finds `py -m yt_dlp` on Windows and prefers Deno for YouTube", async () => {
    const { runner } = fakeRunner({ installed: ["py -m yt_dlp"], deno: true, node: true });
    expect(await new YtDlp(null, runner, "win32", home).check()).toEqual({ available: true, version: "2026.10.21", jsRuntime: "Deno" });
  });
  it("names Node.js as the runtime when there is no Deno", async () => {
    const { runner, calls } = fakeRunner({ installed: ["yt-dlp"], node: true });
    const yt = new YtDlp(null, runner, "linux", home);
    expect(await yt.check()).toMatchObject({ jsRuntime: "Node.js" });
    await yt.search("lofi");
    expect(calls.at(-1)!.args).toEqual(expect.arrayContaining(["--js-runtimes", "node"]));
  });
  it("reports no runtime (null) on current versions, and doesn't ask on old ones", async () => {
    expect(await new YtDlp(null, fakeRunner({ installed: ["yt-dlp"] }).runner, "linux", home).check()).toMatchObject({ jsRuntime: null });
    const old = fakeRunner({ installed: ["yt-dlp"], version: "2024.08.06" });
    expect(await new YtDlp(null, old.runner, "linux", home).check()).toEqual({ available: true, version: "2024.08.06", jsRuntime: undefined });
    expect(old.calls.some((c) => c.cmd === "deno")).toBe(false);
  });
});

describe("yt-dlp search and links", () => {
  it("searches with `--` before the query, flat, and keeps only safe ids", async () => {
    const { runner, calls } = fakeRunner({ installed: ["yt-dlp"] });
    const items = await new YtDlp(null, runner, "linux", home).search("royalty free\n--exec rm");
    const run = calls.at(-1)!;
    expect(run.args.slice(-2)).toEqual(["--", "ytsearch15:royalty free --exec rm"]);
    expect(run.args).toEqual(expect.arrayContaining(["-J", "--flat-playlist", "--ignore-config"]));
    expect(items).toEqual([
      { id: "DGTFqaQh26w", title: "Jazz Cafe", channel: "Unwind Station", durationS: 7516, url: VIDEO, thumbnail: "https://i.ytimg.com/vi/DGTFqaQh26w/hq.jpg" },
      { id: "AIiELJ_gvGg", title: "Only an id", channel: "Drost", durationS: 398, url: "https://www.youtube.com/watch?v=AIiELJ_gvGg", thumbnail: undefined },
    ]);
  });
  it("reads a single video link", () => {
    const r = parseDump(JSON.stringify({ id: "DGTFqaQh26w", title: "Jazz Cafe", webpage_url: VIDEO, channel: "Unwind", duration: 60, extractor_key: "Youtube" }));
    expect(r).toMatchObject({ kind: "video", title: "Jazz Cafe", items: [{ id: "DGTFqaQh26w", url: VIDEO }] });
  });
  it("only hands http(s) links to yt-dlp", async () => {
    const { runner } = fakeRunner({ installed: ["yt-dlp"] });
    const yt = new YtDlp(null, runner, "linux", home);
    for (const bad of ["file:///etc/passwd", "--exec=calc", "javascript:alert(1)", `${VIDEO} --exec calc`]) {
      await expect(yt.resolve(bad)).rejects.toThrow(/link/);
    }
    expect(checkUrl(` ${VIDEO} `)).toBe(VIDEO);
    expect(isLink(VIDEO)).toBe(true);
    expect(isLink("daft punk around the world")).toBe(false);
  });
  it("reports yt-dlp's error and an update hint", async () => {
    const { runner } = fakeRunner({ installed: ["yt-dlp"], failWith: ["Deprecated Feature: Python 3.10", "ERROR: [youtube] abc: Sign in to confirm you're not a bot"] });
    await expect(new YtDlp(null, runner, "linux", home).search("x")).rejects.toThrow(/couldn't read this: ERROR: \[youtube\] abc: Sign in to confirm.*yt-dlp -U/);
  });
});

describe("yt-dlp downloads", () => {
  it("downloads audio without a shell, inside its own folder, with the bundled FFmpeg", async () => {
    const { runner, calls } = fakeRunner({ installed: ["yt-dlp"], deno: true, produce: "DGTFqaQh26w.m4a" });
    const yt = new YtDlp(path.join("C:", "App", "resources", "app.asar", "node_modules", "ffmpeg-static", "ffmpeg.exe"), runner, "win32", home);
    await yt.check();
    const seen: number[] = [];
    const file = await yt.download(VIDEO, work, { onProgress: (p) => seen.push(p) });
    expect(file).toBe(path.join(work, "DGTFqaQh26w.m4a"));
    const run = calls.at(-1)!;
    expect(run.cmd).toBe("yt-dlp");
    expect(run.args.slice(-2)).toEqual(["--", VIDEO]);
    expect(run.args).toEqual(expect.arrayContaining(["--no-playlist", "-x", "-f", "bestaudio[ext=m4a]/bestaudio/best", "-o", "%(id)s.%(ext)s"]));
    expect(run.args[run.args.indexOf("--ffmpeg-location") + 1]).toContain("app.asar.unpacked");
    expect(seen).toEqual([0.25, 1]);
  });
  it("fails with yt-dlp's reason when nothing was produced", async () => {
    const { runner } = fakeRunner({ installed: ["yt-dlp"], failWith: ["ERROR: [youtube] abc: Video unavailable"] });
    await expect(new YtDlp(null, runner, "linux", home).download(VIDEO, work)).rejects.toThrow(/couldn't download this: ERROR: \[youtube\] abc: Video unavailable/);
  });
  it("can be cancelled", async () => {
    const { runner } = fakeRunner({ installed: ["yt-dlp"], hang: true });
    const yt = new YtDlp(null, runner, "linux", home);
    const ctl = new AbortController();
    const p = yt.download(VIDEO, work, { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 20);
    await expect(p).rejects.toThrow(/Cancelled/);
  });
});

describe("yt-dlp helpers", () => {
  it("parses the progress template", () => {
    expect(parseProgress("DBDJ 50 100 NA")).toBe(0.5);
    expect(parseProgress("DBDJ 50 NA 200")).toBe(0.25);
    expect(parseProgress("DBDJ 50 NA NA")).toBeNull();
    expect(parseProgress("[download] 50%")).toBeNull();
  });
  it("keeps paths outside app.asar unchanged", () => {
    expect(unpacked("/usr/lib/node_modules/ffmpeg-static/ffmpeg")).toBe("/usr/lib/node_modules/ffmpeg-static/ffmpeg");
    expect(explainYt([], 0)).toBe("");
  });
});
