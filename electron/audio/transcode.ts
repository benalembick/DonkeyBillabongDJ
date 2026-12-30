/**
 * Converts audio Chromium can't decode (Apple Lossless, CAF…) to WAV: on macOS with the
 * system's afconvert, on Linux with the bundled FFmpeg. The renderer only
 * asks after its own decoder has failed (WebAudioEngine.setDecodeFallback).
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import { unpacked } from "../acquire/ytdlp";

const AFCONVERT = "/usr/bin/afconvert";

/** File extension hint for the converter from the container's magic bytes. */
function extensionFor(bytes: Uint8Array): string {
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (ascii(4, 4) === "ftyp") return ".m4a";
  if (ascii(0, 4) === "caff") return ".caf";
  if (ascii(0, 4) === "FORM") return ".aiff";
  if (ascii(0, 4) === "RIFF") return ".wav";
  if (ascii(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return ".mp3";
  return ".audio";
}

/** The converter and its arguments for this platform; null where there is none. */
function converter(platform: string, src: string, dst: string): { cmd: string; args: string[] } | null {
  // 32-bit float keeps 24-bit sources exact; Chromium decodes float WAV.
  if (platform === "darwin") return { cmd: AFCONVERT, args: ["-f", "WAVE", "-d", "LEF32", src, dst] };
  const ffmpeg = ffmpegStatic as unknown as string | null;
  if (platform === "linux" && ffmpeg) return { cmd: unpacked(ffmpeg), args: ["-v", "error", "-nostdin", "-i", src, "-vn", "-c:a", "pcm_f32le", "-f", "wav", dst] };
  return null;
}

export async function transcodeToWav(input: Uint8Array, platform: string = process.platform): Promise<Buffer | null> {
  if (!converter(platform, "", "")) return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dbdj-transcode-"));
  try {
    const src = path.join(dir, `in${extensionFor(input)}`);
    const dst = path.join(dir, "out.wav");
    await fs.writeFile(src, input);
    const { cmd, args } = converter(platform, src, dst)!;
    await new Promise<void>((resolve, reject) =>
      execFile(cmd, args, { timeout: 120_000 }, (err) => (err ? reject(err) : resolve())),
    );
    return await fs.readFile(dst);
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
