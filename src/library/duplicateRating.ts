/**
 * Scores each copy in a duplicate set out of 100, to suggest which one to keep. Weighted towards what
 * can't be got back (where you've used it, your rating and cues), then sound quality, tags and file name.
 */
import type { TrackInfo } from "../core/engine/types";
import { keepOrder, normaliseName } from "./duplicates";

export interface CopyFacts {
  crates: number;
  playlists: number;
  /** Hot cues and loops you made (or that came with the file), not automatic suggestions. */
  ownCues: number;
  handGrid: boolean;
  /** Bytes, when known. */
  fileSize: number | null;
}

export interface CopyRating {
  score: number;
  good: string[];
  bad: string[];
}

export const fileName = (ref: string): string => ref.split(/[\\/]/).pop() || ref;

const LOSSLESS = new Set(["flac", "wav", "aif", "aiff"]);
const TAGS: [string, (t: TrackInfo) => unknown][] = [
  ["title", (t) => t.title], ["artist", (t) => t.artist], ["album", (t) => t.album], ["genre", (t) => t.genre], ["year", (t) => t.year],
  ["BPM", (t) => t.bpm], ["key", (t) => t.key], ["artwork", (t) => t.artworkUrl], ["ISRC", (t) => t.isrc],
];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function rateCopy(t: TrackInfo, facts: CopyFacts): CopyRating {
  const good: string[] = [], bad: string[] = [];
  let score = 0;

  const lists = facts.crates + facts.playlists;
  if (lists) {
    score += Math.min(25, 15 + (lists - 1) * 5);
    good.push(`in ${[facts.crates && plural(facts.crates, "crate"), facts.playlists && plural(facts.playlists, "playlist")].filter(Boolean).join(" and ")}`);
  }
  if (t.rating) { score += t.rating * 3; good.push(`rated ${"★".repeat(t.rating)}`); }
  if (facts.ownCues || facts.handGrid) {
    score += 10;
    good.push([facts.ownCues && "your cues/loops", facts.handGrid && "hand-set beat grid"].filter(Boolean).join(" + "));
  }

  const ext = fileName(t.ref).split(".").pop()!.toLowerCase();
  const kbps = facts.fileSize && t.durationMs ? Math.round((facts.fileSize * 8) / t.durationMs) : null;
  if (LOSSLESS.has(ext)) { score += 20; good.push(`lossless ${ext.toUpperCase()}`); }
  else if (kbps === null) score += 8;
  else {
    score += kbps >= 310 ? 17 : kbps >= 250 ? 14 : kbps >= 190 ? 10 : kbps >= 120 ? 6 : 2;
    (kbps >= 250 ? good : bad).push(`about ${kbps} kbps ${ext.toUpperCase()}`);
  }

  const missing = TAGS.filter(([, get]) => !get(t)).map(([label]) => label);
  score += Math.round((20 * (TAGS.length - missing.length)) / TAGS.length);
  if (!missing.length) good.push("complete tags");
  else if (missing.length <= 3) good.push(`nearly complete tags (no ${missing.join(", ")})`);
  else bad.push(`missing ${missing.join(", ")}`);

  const stem = fileName(t.ref).replace(/\.[^.]+$/, "");
  let name = 10;
  if (/\(\d{1,2}\)\s*$|[-_ ]copy(\s*\d+)?\s*$|^copy of /i.test(stem)) { name -= 5; bad.push("file name looks like a copy"); }
  if (/official|lyric|video|youtube|www\.|\.com\b|kbps|\bfree\b|download/i.test(stem)) { name -= 3; bad.push("clutter in file name"); }
  if (stem.includes("_")) { name -= 2; bad.push("underscores in file name"); }
  const title = normaliseName(t.title ?? "").replace(/[()[\]]/g, " ").split(" ").filter(Boolean);
  const inName = normaliseName(stem.replace(/_/g, " "));
  if (title.length && !title.every((w) => inName.includes(w))) { name -= 3; bad.push("file name doesn't match the title"); }
  if (name === 10) good.push("clean file name");
  score += Math.max(0, name);

  return { score: Math.min(100, score), good, bad };
}

/** A set's copies with their ratings, best first. */
export function rankCopies(tracks: readonly TrackInfo[], facts: (t: TrackInfo) => CopyFacts): { track: TrackInfo; rating: CopyRating }[] {
  return tracks.map((track) => ({ track, rating: rateCopy(track, facts(track)) })).sort((a, b) => b.rating.score - a.rating.score || keepOrder(a.track, b.track));
}
