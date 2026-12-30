/** Covers must survive a real FFmpeg run and be readable by the tag reader the library uses. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { parseFile } from "music-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { artFromFile, artFromUrl, withCover } from "../electron/media-studio/artwork";
import { audioArgs, ffmpegRun, metadataArgs, probe } from "../electron/media-studio/convert";

const dir = mkdtempSync(path.join(os.tmpdir(), "ytd-art-"));
const at = (n: string) => path.join(dir, n);
const make = (args: string[]) => execFileSync(ffmpegPath as unknown as string, ["-hide_banner", "-loglevel", "error", "-y", ...args]);

beforeAll(() => {
  make(["-f", "lavfi", "-i", "color=c=red:s=1280x720", "-frames:v", "1", at("cover.jpg")]);
  make(["-f", "lavfi", "-i", "sine=duration=2", "-c:a", "libopus", at("src.webm")]);
  make(["-f", "lavfi", "-i", "testsrc=duration=3:size=640x360:rate=25", "-pix_fmt", "yuv420p", at("video.mp4")]);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("artwork", () => {
  it("takes a frame from a video", async () => {
    expect(await artFromFile(at("video.mp4"), "video", 3, at("frame.jpg"))).toBe(true);
    expect(statSync(at("frame.jpg")).size).toBeGreaterThan(0);
  });

  it("saves the site's picture, and ignores what isn't a picture", async () => {
    const serve = (contentType: string) => async () => ({ data: (await import("node:fs")).readFileSync(at("cover.jpg")), contentType });
    expect(await artFromUrl("https://example.test/a.jpg", at("site.jpg"), serve("image/jpeg"))).toBe(true);
    expect(await artFromUrl("https://example.test/a", at("no.jpg"), serve("text/html"))).toBe(false);
  });

  for (const format of ["original", "mp3", "m4a", "flac"] as const) {
    it(`embeds the cover in ${format}`, async () => {
      const plan = audioArgs({ kind: "audio", format }, await probe(at("src.webm")));
      const cover = await withCover(plan, at("cover.jpg"), dir);
      const out = at(`out-${format}${plan.ext}`);
      await ffmpegRun([at("src.webm"), ...cover.inputs], [...cover.args, ...metadataArgs("Title", "Artist")], out);
      const tags = await parseFile(out);
      expect(tags.common.picture?.[0]?.data.length).toBeGreaterThan(0);
      expect(tags.common.title).toBe("Title");
      expect(tags.common.artist).toBe("Artist");
      expect((await probe(out)).acodec).toBeTruthy();
      // And it can be read back out, for items listed later.
      expect(await artFromFile(out, "audio", 2, at(`back-${format}.jpg`))).toBe(true);
    }, 60_000);
  }
});
