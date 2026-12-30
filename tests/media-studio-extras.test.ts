/** Lyrics, video presets, live recording and watched sources. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clipArgs, ffmpegRun, probe } from "../electron/media-studio/convert";
import { captureStream } from "../electron/media-studio/live";
import { chooseStream, parseHls } from "../src/media-studio/live";
import type { ClipRequest, VideoPreset } from "../src/media-studio/types";
import { applyCheck, checkWatchUrl } from "../src/media-studio/watch";
import { captionArgs } from "../src/media-studio/ytdlp";
import { validateLyricFrame } from "../src/vdj/karaoke/frame";
import { KaraokeService } from "../src/vdj/karaoke/KaraokeService";
import { momentAt, parseLyrics, toLrc } from "../src/vdj/karaoke/lyrics";

const dir = mkdtempSync(path.join(os.tmpdir(), "ytd-extra-"));
const at = (n: string) => path.join(dir, n);
beforeAll(() => {
  execFileSync(ffmpegPath as unknown as string, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=6:size=640x360:rate=25", "-f", "lavfi", "-i", "sine=duration=6", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", at("v.mp4")]);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AUTO = `WEBVTT

00:00:01.000 --> 00:00:03.000 align:start position:0%
 
hello<00:00:01.500><c> there</c><00:00:02.000><c> world</c>

00:00:03.000 --> 00:00:03.010
hello there world
 

00:00:03.010 --> 00:00:05.000
hello there world
next<00:00:03.500><c> line</c>
`;

describe("lyrics", () => {
  it("reads LRC with offsets, repeated times and line ends", () => {
    const l = parseLyrics("[ti:x]\n[offset:+500]\n[00:10.00][00:30.00]Chorus\n[00:12.00]\n[00:20.50]Verse");
    expect(l.map((x) => [x.t, x.text])).toEqual([[9.5, "Chorus"], [20, "Verse"], [29.5, "Chorus"]]);
    expect(l[0].end).toBe(11.5);
  });
  it("reads SRT and drops sound descriptions", () => {
    const l = parseLyrics("1\n00:00:01,000 --> 00:00:02,500\n<i>♪ La la ♪</i>\n\n2\n00:00:03,000 --> 00:00:04,000\n[Music]\n");
    expect(l).toEqual([{ t: 1, end: 2.5, text: "La la" }]);
  });
  it("de-duplicates rolling automatic captions and keeps word times", () => {
    const l = parseLyrics(AUTO);
    expect(l.map((x) => x.text)).toEqual(["hello there world", "next line"]);
    expect(l[0].words?.map((w) => w.t)).toEqual([1, 1.5, 2]);
  });
  it("survives a round trip through LRC", () => {
    const l = parseLyrics(AUTO);
    expect(parseLyrics(toLrc(l)).map((x) => x.text)).toEqual(l.map((x) => x.text));
  });
  it("finds the line and how far through it is", () => {
    const l = parseLyrics("[00:10.00]One\n[00:14.00]Two");
    expect(momentAt(l, 5)).toEqual({ index: -1, next: 0, progress: 0 });
    expect(momentAt(l, 12)).toMatchObject({ index: 0, next: 1, progress: 0.5 });
  });
  it("shows the playing deck's lines, follows offsets and can be switched off", () => {
    const sent: unknown[] = [];
    const k = new KaraokeService({ decks: () => [{ ref: "a", title: "A", playing: false, position: 0 }, { ref: "b", title: "B", playing: true, position: 11 }], master: () => 0, send: (f) => sent.push(f), persist: null, settings: { get: () => null, set: () => undefined } });
    k.setLyrics("b", "B", "[00:10.00]One\n[00:14.00]Two");
    expect(k.getState().frame).toBeNull();
    k.set({ enabled: true });
    expect(k.getState()).toMatchObject({ deck: 1, frame: { cur: "One", next: "Two" } });
    k.setOffset("b", 3000);
    expect(k.getState().frame?.cur).toBe("Two");
    k.set({ enabled: false });
    expect(sent[sent.length - 1]).toBeNull();
    expect(() => k.setLyrics("b", "B", "no times here")).toThrow();
  });
  it("checks what the audience window is sent", () => {
    expect(validateLyricFrame(null)).toBeNull();
    expect(validateLyricFrame({ cur: 5, next: "x\u0007", size: 9, colour: "red" })).toMatchObject({ cur: "", next: "x ", size: 0.14, colour: "#ffd54a" });
  });
  it("asks only for subtitles", () => {
    const args = captionArgs({ proxy: "p", cacheDir: "c", jsRuntime: null }, "https://youtu.be/x", "en; rm", false, "subs.%(ext)s");
    expect(args).toContain("--skip-download");
    expect(args[args.indexOf("--sub-langs") + 1]).toBe("en,en-.*");
  });
});

describe("video presets", () => {
  const clip = (preset: VideoPreset): ClipRequest => ({ sourceId: "x", startS: 1, endS: 5, fadeInS: 0, fadeOutS: 0, normalise: false, trimSilence: false, format: "mp4", preset, name: "c" });
  const size = async (file: string) => {
    const { stderr } = await new Promise<{ stderr: string }>((resolve) => { import("node:child_process").then((c) => c.execFile(ffmpegPath as unknown as string, ["-hide_banner", "-i", file], (_e, _o, stderr) => resolve({ stderr }))); });
    return /Video:.*?, (\d+x\d+)/.exec(stderr)?.[1];
  };
  for (const [preset, wanted, sound, seconds] of [["original", "640x360", true, 4], ["vertical", "1080x1920", true, 4], ["square", "360x360", true, 4], ["proxy", "640x360", true, 4], ["projection", "640x360", false, 4], ["loop", "640x360", false, 3]] as const) {
    it(`exports ${preset}`, async () => {
      const src = await probe(at("v.mp4"));
      const out = at(`${preset}.mp4`);
      await ffmpegRun([at("v.mp4")], clipArgs(clip(preset), src), out);
      const done = await probe(out);
      expect(await size(out)).toBe(wanted);
      expect(!!done.acodec).toBe(sound);
      expect(done.durationS).toBeCloseTo(seconds, 0);
    }, 60_000);
  }
});

describe("live recording", () => {
  const media = "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts\n#EXT-X-ENDLIST";
  it("reads playlists and refuses encryption", () => {
    expect(parseHls("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlo.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9\nhi.m3u8", "https://h.test/m.m3u8").variant).toBe("https://h.test/hi.m3u8");
    expect(parseHls(media, "https://h.test/x/p.m3u8").segments.map((s) => [s.sequence, s.url])).toEqual([[7, "https://h.test/x/a.ts"], [8, "https://h.test/x/b.ts"]]);
    expect(() => parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"', "https://h.test/")).toThrow(/encrypted/);
  });
  it("chooses a stream with sound", () => {
    const s = [{ url: "a", height: 1440, hasVideo: true, hasAudio: true }, { url: "b", height: 720, hasVideo: true, hasAudio: true }, { url: "c", height: 0, hasVideo: false, hasAudio: true }, { url: "d", height: 1080, hasVideo: true, hasAudio: false }];
    expect(chooseStream(s, "video")?.url).toBe("b");
    expect(chooseStream(s, "audio")?.url).toBe("c");
  });
  it("records segments to the end of the stream", async () => {
    const fetch = async (url: string) => ({ data: Buffer.from(url.endsWith(".m3u8") ? media : url.slice(-4)), contentType: "" });
    const got = await captureStream("https://h.test/p.m3u8", at("cap"), { maxSeconds: 100, maxBytes: 1e6 }, () => undefined, fetch).done;
    expect(got).toMatchObject({ seconds: 4, reason: "The stream ended" });
    expect(readFileSync(got.file, "utf8")).toBe("a.tsb.ts");
  });
  it("stops at the time limit", async () => {
    const fetch = async (url: string) => ({ data: Buffer.from(url.endsWith(".m3u8") ? media : "x"), contentType: "" });
    const got = await captureStream("https://h.test/p.m3u8", at("cap2"), { maxSeconds: 2, maxBytes: 1e6 }, () => undefined, fetch).done;
    expect(got).toMatchObject({ seconds: 2, reason: "Reached the time limit" });
  });
});

describe("watched sources", () => {
  it("accepts channels and playlists only", () => {
    expect(checkWatchUrl("https://youtube.com/@someone/streams").url).toBe("https://www.youtube.com/@someone/videos");
    expect(checkWatchUrl("https://www.youtube.com/playlist?list=abc").url).toContain("list=abc");
    expect(() => checkWatchUrl("https://www.youtube.com/watch?v=abc")).toThrow();
    expect(() => checkWatchUrl("https://evil.test/@x")).toThrow();
  });
  it("reports only what is new after the first look", () => {
    const e = (id: string) => ({ index: 0, url: "u", sourceId: id, title: id, creator: "", durationS: 1, eligible: true });
    const first = applyCheck({ id: "w", provider: "youtube", url: "u", title: "t", addedAt: 0, lastCheckedAt: null, error: null, seen: [], fresh: [] }, [e("a")], 1);
    expect(first.fresh).toEqual([]);
    expect(applyCheck(first, [e("b"), e("a")], 2).fresh.map((x) => x.sourceId)).toEqual(["b"]);
  });
});
