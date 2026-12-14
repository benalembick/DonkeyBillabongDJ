/**
 * Finds tracks in the library that look like the same recording imported more than once.
 *
 * Two tracks are "the same" when their artist + title match after tidying (case, accents, punctuation,
 * "feat." clutter and spacing), AND their lengths agree to within a few seconds when both are known.
 * Bracketed words such as "(Extended Mix)" or "(Remix)" are kept, because those are genuinely different
 * versions. A same-named track of a clearly different length is also kept apart (e.g. radio edit vs album).
 */
import type { TrackInfo } from "../core/engine/types";

/** Lengths that differ by more than this are treated as different versions. */
export const DUPLICATE_LENGTH_TOLERANCE_MS = 3000;

export interface DuplicateGroup {
  /** Stable id: the normalised artist|title (plus a length bucket if the same name split by length). */
  id: string;
  /** Best candidate to keep first: highest rated, then most complete, then oldest. */
  tracks: TrackInfo[];
}

/** Lower-case, strip accents / punctuation / "feat." credits and collapse spacing. */
export function normaliseName(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\b(feat|ft|featuring)\.?\s+[^()[\]]+/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9()[\] ]+/g, " ")
    .replace(/\s+/g, " ").trim();
}

function completeness(t: TrackInfo): number {
  return (t.tagsRead ? 1 : 0) + (t.bpm ? 1 : 0) + (t.key ? 1 : 0) + (t.genre ? 1 : 0) + (t.artworkUrl ? 1 : 0) + (t.album ? 1 : 0) + (t.prepared ? 1 : 0);
}

/** Order so the first track in a group is the one you would most likely keep. */
export function keepOrder(a: TrackInfo, b: TrackInfo): number {
  return (b.rating ?? 0) - (a.rating ?? 0) || completeness(b) - completeness(a) || (a.addedAt ?? Infinity) - (b.addedAt ?? Infinity) || a.ref.localeCompare(b.ref);
}

export function findDuplicateGroups(tracks: readonly TrackInfo[]): DuplicateGroup[] {
  const byName = new Map<string, TrackInfo[]>();
  for (const t of tracks) {
    if (t.source !== "local") continue;
    const title = normaliseName(t.title ?? ""), artist = normaliseName(t.artist ?? "");
    if (!title) continue;
    const key = `${artist}|${title}`;
    const list = byName.get(key); if (list) list.push(t); else byName.set(key, [t]);
  }
  const groups: DuplicateGroup[] = [];
  for (const [key, list] of byName) {
    if (list.length < 2) continue;
    // Split by length: a track joins the first cluster whose first member is within tolerance (unknown lengths join any).
    const clusters: TrackInfo[][] = [];
    for (const t of [...list].sort((a, b) => (a.durationMs ?? 0) - (b.durationMs ?? 0))) {
      const home = clusters.find((c) => { const d = c.find((x) => x.durationMs)?.durationMs; return !t.durationMs || !d || Math.abs(d - t.durationMs) <= DUPLICATE_LENGTH_TOLERANCE_MS; });
      if (home) home.push(t); else clusters.push([t]);
    }
    clusters.filter((c) => c.length > 1).forEach((c, i) => groups.push({ id: i === 0 ? key : `${key}#${i}`, tracks: [...c].sort(keepOrder) }));
  }
  return groups.sort((a, b) => b.tracks.length - a.tracks.length || a.tracks[0].artist.localeCompare(b.tracks[0].artist) || a.tracks[0].title.localeCompare(b.tracks[0].title));
}
