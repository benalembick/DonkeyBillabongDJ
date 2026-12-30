import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { clipArgs, parseProbe, originalExtension } from "../electron/media-studio/convert";
import { assetName, checksumFor } from "../electron/media-studio/engine";
import { GuardProxy, guardedGet } from "../electron/media-studio/net";
import { rsaKeyFromArmored, verifyDetached } from "../electron/media-studio/pgp";
import { childEnv } from "../electron/media-studio/run";
import { mergeSettings, defaultSettings } from "../electron/media-studio/store";
import { YTDLP_PUBLIC_KEY } from "../electron/media-studio/ytdlpKey";
import { libraryMatcher } from "../src/media-studio/match";
import { assessEligibility, checkUrl, isPrivateAddress } from "../src/media-studio/policy";
import { jobsToStart, schedulerMode } from "../src/media-studio/queue";
import type { Job } from "../src/media-studio/types";
import { downloadArgs, explainYtdlp, parseEntries, parseInfo, parseProgress, searchArgs } from "../src/media-studio/ytdlp";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/ytd/${n}`, import.meta.url));

describe("links", () => {
  it("canonicalises and drops tracking parameters", () => {
    expect(checkUrl("https://www.youtube.com/watch?v=abc&si=TOKEN&list=x")).toMatchObject({ provider: "youtube", url: "https://www.youtube.com/watch?v=abc", isCollection: false });
    expect(checkUrl("https://youtube.com/playlist?list=PL1").isCollection).toBe(true);
    expect(checkUrl("https://soundcloud.com/a/sets/b?utm=1")).toMatchObject({ isCollection: true, url: "https://soundcloud.com/a/sets/b" });
  });
  it.each(["http://youtube.com/watch?v=a", "file:///c:/x", "https://user:pw@youtube.com/x", "https://youtube.com:8443/x", "https://youtube.com.evil.test/x", "https://127.0.0.1/x", "https://example.com/a", "--exec=calc"])("rejects %s", (u) => {
    expect(() => checkUrl(u)).toThrow();
  });
  it("recognises private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:192.168.0.1"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "207.241.224.2", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe("eligibility", () => {
  it("needs a statement unless a licence is open, and blocks restricted items", () => {
    expect(assessEligibility({ formatCount: 1 }).state).toBe("needs-statement");
    expect(assessEligibility({ formatCount: 1, licenceUrl: "http://creativecommons.org/licenses/by/4.0/" }).state).toBe("open-licence");
    for (const f of [{ hasDrm: true }, { isLive: true }, { availability: "subscriber_only" }, { formatCount: 0 }]) expect(assessEligibility({ formatCount: 1, ...f }).state).toBe("blocked");
  });
});

describe("yt-dlp adapter", () => {
  const o = { proxy: "http://127.0.0.1:1", cacheDir: "c", jsRuntime: "C:/App Folder/app.exe" };
  it("builds locked-down arguments with the link last", () => {
    const a = downloadArgs(o, { url: "https://youtube.com/watch?v=a", format: "bestaudio", outTemplate: "media.%(ext)s", ffmpeg: "ff", maxSizeMB: 100 });
    for (const flag of ["--ignore-config", "--no-plugin-dirs", "--no-exec", "--use-extractors", "--proxy"]) expect(a).toContain(flag);
    expect(a.slice(-2)).toEqual(["--", "https://youtube.com/watch?v=a"]);
    expect(a).toContain("node:C:/App Folder/app.exe");
    expect(searchArgs(o, "youtube", "--exec x", 20).at(-1)).toBe("ytsearch20:--exec x");
    expect(() => searchArgs(o, "vimeo", "x", 20)).toThrow();
  });
  it("parses details, formats, progress and playlists", () => {
    const info = parseInfo({ id: "v", title: "T", uploader: "U", duration: 61, formats: [{ format_id: "sb0", ext: "mhtml" }, { format_id: "251", ext: "webm", acodec: "opus", vcodec: "none", filesize: 5 }, { format_id: "137", ext: "mp4", vcodec: "avc1.64", acodec: "none", height: 1080, filesize_approx: 9 }] });
    expect(info.formats.map((f) => [f.id, f.kind])).toEqual([["251", "audio"], ["137", "video"]]);
    expect(info.formats[1].sizeIsEstimate).toBe(true);
    expect(info.eligibility.state).toBe("needs-statement");
    expect(parseProgress("DBDJ 50 100 NA 10 5")).toEqual({ progress: 0.5, speedBps: 10, etaS: 5 });
    expect(parseProgress("DBDJ 50 NA NA NA NA")).toEqual({ progress: null, speedBps: null, etaS: null });
    const entries = parseEntries({ entries: [{ url: "https://www.youtube.com/watch?v=1", title: "A" }, { url: "https://evil.test/x" }, { url: "https://www.youtube.com/watch?v=2", title: "[Private video]" }] });
    expect(entries.map((e) => e.eligible)).toEqual([true, false]);
  });
  it("redacts query strings in errors", () => {
    expect(explainYtdlp("WARNING: x\nERROR: failed https://a.test/v?sig=SECRET")).not.toContain("SECRET");
  });
});

describe("scheduler", () => {
  const idle = { playingDecks: 0, programLive: false, underrunEvents: 0 };
  const opts = { forceLive: false, performanceAware: true, lastUnderrunAt: 0, now: 100_000 };
  const job = (id: string, state: Job["state"], position: number) => ({ id, state, position }) as Job;
  it("chooses a mode from activity", () => {
    expect(schedulerMode(idle, opts).mode).toBe("preparation");
    expect(schedulerMode({ ...idle, playingDecks: 1 }, opts).mode).toBe("background");
    expect(schedulerMode({ ...idle, playingDecks: 2 }, opts).mode).toBe("live");
    expect(schedulerMode({ ...idle, programLive: true }, opts).mode).toBe("live");
    expect(schedulerMode(idle, { ...opts, lastUnderrunAt: 90_000 }).mode).toBe("live");
    expect(schedulerMode({ ...idle, playingDecks: 4 }, { ...opts, performanceAware: false }).mode).toBe("preparation");
  });
  it("starts jobs in order within the limit", () => {
    const jobs = [job("b", "queued", 2), job("a", "queued", 1), job("c", "deferred", 3)];
    expect(jobsToStart(jobs, "preparation", false, 2).map((j) => j.id)).toEqual(["a", "b"]);
    expect(jobsToStart(jobs, "background", false, 3).map((j) => j.id)).toEqual(["a"]);
    expect(jobsToStart([...jobs, job("x", "acquiring", 0)], "background", false, 3)).toEqual([]);
    expect(jobsToStart(jobs, "live", false, 3)).toEqual([]);
    expect(jobsToStart(jobs, "preparation", true, 3)).toEqual([]);
  });
});

describe("library match", () => {
  const match = libraryMatcher([{ ref: "1", artist: "Daft Punk", title: "One More Time", durationMs: 320_000 }]);
  it("separates the same recording from other versions", () => {
    expect(match("Daft Punk - One More Time (Official Video)", "x", 321).state).toBe("exact");
    expect(match("Daft Punk - One More Time (Live)", "x", 321).state).toBe("different-version");
    expect(match("Daft Punk - One More Time", "x", 500).state).toBe("different-version");
    expect(match("Somebody Else - One More Time", "x", 320).state).toBe("none");
  });
});

describe("conversion", () => {
  it("reads codecs and ignores cover art", () => {
    const p = parseProbe("Duration: 00:01:02.50, start\n  Stream #0:0: Audio: mp3, 44100 Hz\n  Stream #0:1: Video: mjpeg (attached pic)\n");
    expect(p).toEqual({ durationS: 62.5, acodec: "mp3", vcodec: null });
    expect(originalExtension("opus")).toBe(".opus");
  });
  it("clamps clip ranges and rejects impossible ones", () => {
    const req = { sourceId: "s", startS: -5, endS: 999, fadeInS: 1, fadeOutS: 1, normalise: true, trimSilence: false, format: "wav" as const, name: "n" };
    const a = clipArgs(req, { durationS: 10, acodec: "mp3", vcodec: null });
    expect(a.slice(0, 4)).toEqual(["-ss", "0.000", "-t", "10.000"]);
    expect(a.join(" ")).toContain("loudnorm");
    expect(() => clipArgs({ ...req, format: "mp4" }, { durationS: 10, acodec: "mp3", vcodec: null })).toThrow();
    expect(() => clipArgs({ ...req, startS: 5, endS: 5 }, { durationS: 10, acodec: "mp3", vcodec: null })).toThrow();
  });
});

describe("engine integrity", () => {
  const key = rsaKeyFromArmored(YTDLP_PUBLIC_KEY);
  it("accepts the real signed checksum list and rejects a changed one", () => {
    const sums = fixture("SHA2-256SUMS"), sig = fixture("SHA2-256SUMS.sig");
    expect(verifyDetached(sums, sig, key)).toBe(true);
    const bad = Buffer.from(sums);
    bad[0] ^= 1;
    expect(verifyDetached(bad, sig, key)).toBe(false);
    expect(checksumFor(sums.toString(), "yt-dlp.exe")).toMatch(/^[a-f0-9]{64}$/);
    expect(assetName("win32", "x64")).toBe("yt-dlp.exe");
    expect(assetName("linux", "x64")).toBeNull();
  });
  it("gives children a small environment and settings stay bounded", () => {
    expect(childEnv({}, { PATH: "p", GITHUB_TOKEN: "t", HTTP_PROXY: "x" })).not.toHaveProperty("GITHUB_TOKEN");
    const s = mergeSettings(defaultSettings("r"), { concurrency: 50, downloadDir: "C:/Windows", engineSource: "x" as never });
    expect(s).toMatchObject({ concurrency: 3, engineSource: "managed" });
    expect(s.downloadDir).not.toBe("C:/Windows");
  });
});

describe("network guard", () => {
  const proxy = new GuardProxy();
  afterAll(() => proxy.close());
  const auth = async () => {
    const u = new URL(await proxy.url());
    return { port: Number(u.port), header: `Basic ${Buffer.from(`${u.username}:${u.password}`).toString("base64")}` };
  };
  const connect = async (target: string, withPassword = true) => {
    const { port, header } = await auth();
    return new Promise<string>((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${withPassword ? `Proxy-Authorization: ${header}\r\n` : ""}\r\n`));
      s.once("data", (d) => { resolve(d.toString().split("\r\n")[0]); s.destroy(); });
    });
  };
  it("needs its password", async () => {
    expect(await connect("example.com:443", false)).toContain("407");
  });
  it("refuses private destinations and unusual ports", async () => {
    for (const target of ["127.0.0.1:443", "192.168.1.1:443", "localhost:443", "[::1]:443", "8.8.8.8:22"]) expect(await connect(target), target).toContain("403");
  });
  it("refuses a plain request to this computer", async () => {
    const { port, header } = await auth();
    const status = await new Promise<number>((resolve) => http.get({ host: "127.0.0.1", port, path: "http://127.0.0.1/secret", headers: { "Proxy-Authorization": header } }, (r) => { r.resume(); resolve(r.statusCode!); }));
    expect(status).toBe(403);
  });
  it("checks app fetches too", async () => {
    await expect(guardedGet("https://localhost/x")).rejects.toThrow(/private/);
    await expect(guardedGet("http://archive.org/x")).rejects.toThrow(/https/);
  });
});
