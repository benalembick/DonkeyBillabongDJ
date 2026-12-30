/** FFmpeg work for the Online Media Studio: probing (no ffprobe is bundled), saving in the chosen format, and clips. */
import path from "node:path";
import type { ClipRequest, OutputChoice } from "../../src/media-studio/types";
import { ffmpeg } from "./engine";
import { run } from "./run";

export interface Probe {
  durationS: number | null;
  acodec: string | null;
  vcodec: string | null;
}

export function parseProbe(stderr: string): Probe {
  const d = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(stderr);
  // Cover art shows up as a video stream marked "attached pic": it isn't video.
  const video = stderr.split(/\r?\n/).find((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
  return {
    durationS: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    acodec: /Stream #.*Audio: (\w+)/.exec(stderr)?.[1] ?? null,
    vcodec: video ? /Video: (\w+)/.exec(video)?.[1] ?? null : null,
  };
}

function tool(): string {
  const f = ffmpeg();
  if (!f) throw new Error("The bundled FFmpeg is unavailable.");
  return f;
}

/** Only local files are read: a playlist file can't make FFmpeg open a network address. */
const INPUT = ["-protocol_whitelist", "file,pipe,crypto,data"];

export async function probe(file: string): Promise<Probe> {
  const r = await run(tool(), ["-hide_banner", "-nostdin", ...INPUT, "-i", file], { timeoutMs: 60_000 });
  const p = parseProbe(r.stderr);
  if (!p.acodec && !p.vcodec) throw new Error("The file isn't readable audio or video.");
  return p;
}

/** Container for keeping the source's audio stream untouched. */
export function originalExtension(acodec: string | null): string {
  switch (acodec) {
    case "opus": return ".opus";
    case "aac": case "alac": return ".m4a";
    case "mp3": return ".mp3";
    case "vorbis": return ".ogg";
    case "flac": return ".flac";
    default: return acodec?.startsWith("pcm_") ? ".wav" : ".m4a";
  }
}

export function audioArgs(choice: OutputChoice, src: Probe): { args: string[]; ext: string } {
  const map = ["-map", "0:a:0", "-vn"];
  switch (choice.format) {
    case "mp3": return { args: [...map, "-c:a", "libmp3lame", "-b:a", `${choice.bitrateKbps ?? 320}k`, "-id3v2_version", "3"], ext: ".mp3" };
    case "m4a": return { args: [...map, "-c:a", "aac", "-b:a", `${choice.bitrateKbps ?? 256}k`], ext: ".m4a" };
    case "wav": return { args: [...map, "-c:a", "pcm_s24le"], ext: ".wav" };
    case "flac": return { args: [...map, "-c:a", "flac"], ext: ".flac" };
    default: {
      const ext = originalExtension(src.acodec);
      const known = ["opus", "aac", "alac", "mp3", "vorbis", "flac"].includes(src.acodec ?? "") || !!src.acodec?.startsWith("pcm_");
      return { args: [...map, "-c:a", known ? "copy" : "aac"], ext };
    }
  }
}

export function videoArgs(video: Probe, audio: Probe | null): string[] {
  // H.264 + AAC plays everywhere in the app: copy when the source already is.
  const v = video.vcodec === "h264" ? ["-c:v", "copy"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];
  const a = !(audio?.acodec ?? video.acodec) ? [] : (audio?.acodec ?? video.acodec) === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"];
  return ["-map", "0:v:0", ...(audio ? ["-map", "1:a:0"] : ["-map", "0:a:0?"]), ...v, ...a, "-movflags", "+faststart"];
}

export function metadataArgs(title: string, artist: string): string[] {
  const clean = (s: string) => s.replace(/[\u0000-\u001f]/g, " ").slice(0, 300);
  return ["-metadata", `title=${clean(title)}`, ...(artist ? ["-metadata", `artist=${clean(artist)}`] : [])];
}

export async function ffmpegRun(inputs: string[], args: string[], output: string, signal?: AbortSignal): Promise<void> {
  const r = await run(tool(), ["-hide_banner", "-nostdin", "-y", ...inputs.flatMap((i) => [...INPUT, "-i", i]), ...args, output], { signal, timeoutMs: 60 * 60_000 });
  if (r.code !== 0) throw new Error(`Conversion failed: ${r.stderr.split(/\r?\n/).filter(Boolean).slice(-2).join(" ").replaceAll(path.dirname(output), "…").slice(0, 300)}`);
}

/** Picture changes for each video preset. Crops keep the middle of the picture and even dimensions. */
const PRESET_FILTER = {
  original: null,
  vertical: "crop=trunc(min(iw\\,ih*9/16)/2)*2:trunc(ih/2)*2,scale=1080:1920,setsar=1",
  square: "crop=trunc(min(iw\\,ih)/2)*2:trunc(min(iw\\,ih)/2)*2,setsar=1",
  proxy: "scale=-2:trunc(min(720\\,ih)/2)*2",
  projection: "scale=-2:trunc(min(1080\\,ih)/2)*2",
  loop: null,
} as const;

/** A silent video whose last moments dissolve into its first, so playing it on repeat has no visible seam. */
function loopArgs(start: number, length: number): string[] {
  const f = Math.min(1, length / 4);
  const n = (v: number) => v.toFixed(3);
  const graph = [
    `[0:v]trim=start=${n(start)}:duration=${n(length)},setpts=PTS-STARTPTS,fps=30,split[a][b]`,
    `[a]trim=start=${n(f)},setpts=PTS-STARTPTS[main]`,
    `[b]trim=end=${n(f)},setpts=PTS-STARTPTS[head]`,
    `[main][head]xfade=transition=fade:duration=${n(f)}:offset=${n(Math.max(0, length - 2 * f))},format=yuv420p[v]`,
  ].join(";");
  return ["-filter_complex", graph, "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart"];
}

export function clipArgs(c: ClipRequest, src: Probe): string[] {
  const total = src.durationS ?? c.endS;
  const start = Math.max(0, Math.min(c.startS, total));
  const end = Math.max(start, Math.min(c.endS, total));
  const length = end - start;
  if (!(length >= 0.05)) throw new Error("Select a longer range.");
  if (c.format === "mp4" && !src.vcodec) throw new Error("That source has no video.");
  if (c.format !== "mp4" && !src.acodec) throw new Error("That source has no audio.");
  const fadeIn = Math.max(0, Math.min(c.fadeInS, length));
  const fadeOut = Math.max(0, Math.min(c.fadeOutS, length));
  const af: string[] = [];
  if (c.trimSilence) af.push("silenceremove=start_periods=1:start_threshold=-50dB", "areverse", "silenceremove=start_periods=1:start_threshold=-50dB", "areverse");
  // Loudness before fades, so normalising can't undo them. loudnorm resamples to 192 kHz; bring it back.
  if (c.normalise) af.push("loudnorm=I=-14:TP=-1:LRA=11", "aresample=48000");
  if (fadeIn > 0) af.push(`afade=t=in:d=${fadeIn.toFixed(3)}`);
  // Reversed fade: stays at the end even when silence trimming shortened the clip.
  if (fadeOut > 0) af.push("areverse", `afade=t=in:d=${fadeOut.toFixed(3)}`, "areverse");
  const preset = c.format === "mp4" ? c.preset ?? "original" : "original";
  if (preset === "loop") {
    if (length < 1) throw new Error("A loop needs at least one second.");
    return loopArgs(start, length);
  }
  const filters = af.length && src.acodec ? ["-af", af.join(",")] : [];
  const cut = ["-ss", start.toFixed(3), "-t", length.toFixed(3)];
  if (c.format === "mp4") {
    const vf = PRESET_FILTER[preset as keyof typeof PRESET_FILTER];
    // Projection clips are silent, with frequent key frames so they seek and restart cleanly.
    const silent = preset === "projection";
    const sound = silent ? ["-an"] : ["-map", "0:a:0?", ...filters, ...(src.acodec ? ["-c:a", "aac", "-b:a", "192k"] : [])];
    return [...cut, "-map", "0:v:0", ...sound, ...(vf ? ["-vf", vf] : []), "-c:v", "libx264", "-preset", "veryfast", "-crf", preset === "proxy" ? "27" : preset === "projection" ? "18" : "20", ...(silent ? ["-g", "30"] : []), "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  }
  const codec = c.format === "wav" ? ["-c:a", "pcm_s16le"] : c.format === "flac" ? ["-c:a", "flac"] : ["-c:a", "libmp3lame", "-b:a", "320k"];
  return [...cut, "-map", "0:a:0", "-vn", ...filters, ...codec];
}
