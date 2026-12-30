import os from "node:os";
import { describe, expect, it } from "vitest";
import { toolEnv } from "../electron/acquire/spotdl";
import { detectOs } from "../src/ui/DownloadDesktop";
import { frameDue } from "../src/ui/hooks";
import { migratePrefs } from "../src/ui/layout";

describe("Linux support", () => {
  it("keeps the AppImage's own libraries away from yt-dlp and Python", async () => {
    const base = { PATH: "/usr/bin", APPIMAGE: "/home/u/dj.AppImage", APPDIR: "/tmp/.mount_dj" };
    const only = await toolEnv({ ...base, LD_LIBRARY_PATH: "/tmp/.mount_dj/usr/lib" }, "linux", os.tmpdir());
    expect(only.LD_LIBRARY_PATH).toBeUndefined();
    const mixed = await toolEnv({ ...base, LD_LIBRARY_PATH: "/tmp/.mount_dj/usr/lib:/opt/cuda/lib" }, "linux", os.tmpdir());
    expect(mixed.LD_LIBRARY_PATH).toBe("/opt/cuda/lib");
    const plain = await toolEnv({ PATH: "/usr/bin", LD_LIBRARY_PATH: "/opt/x" }, "linux", os.tmpdir());
    expect(plain.LD_LIBRARY_PATH).toBe("/opt/x");
  });

  it("offers the right download, and none to Android", () => {
    expect(detectOs("Mozilla/5.0 (X11; Linux x86_64) Chrome/140")).toBe("linux");
    expect(detectOs("Mozilla/5.0 (X11; Linux aarch64) Chrome/140")).toBe("linuxArm");
    expect(detectOs("Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile")).toBe("other");
  });

  it("caps drawing at about 30 frames a second with Lite graphics only", () => {
    const frames = (lite: boolean) => {
      let last = -Infinity, n = 0;
      for (let i = 0; i < 60; i++) { const t = (i * 1000) / 60; if (frameDue(t, last, lite)) { last = t; n++; } }
      return n;
    };
    expect(frames(false)).toBe(60);
    expect(frames(true)).toBe(30);
    expect(migratePrefs({}).liteGraphics).toBe(false);
  });
});
