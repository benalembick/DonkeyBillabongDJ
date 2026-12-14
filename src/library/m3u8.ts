import type { TrackInfo } from "../core/engine/types";

export interface M3U8Result { text: string; missing: string[] }

/** Build a UTF-8 extended playlist without moving or modifying audio files. */
export function crateToM3U8(refs: string[], resolve: (ref: string) => TrackInfo | undefined): M3U8Result {
  const lines = ["#EXTM3U"], missing: string[] = [];
  for (const ref of refs) {
    const track = resolve(ref);
    if (!track || track.source !== "local" || track.unavailableReason) { missing.push(ref); continue; }
    const seconds = track.durationMs ? Math.round(track.durationMs / 1000) : -1;
    lines.push(`#EXTINF:${seconds},${clean(track.artist)} - ${clean(track.title)}`, ref);
  }
  return { text: `\uFEFF${lines.join("\n")}\n`, missing };
}

export const safePlaylistName = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120) || "crate";
const clean = (value: string) => value.replace(/[\r\n]/g, " ").trim();
