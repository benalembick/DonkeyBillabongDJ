/**
 * Does the library already hold this online item? Evidence-based and cautious: a different version
 * (remix, live, extended…) is reported as such, never as the same recording. Nothing is merged or replaced.
 */
import { normalizeText, parseTitle } from "../matching/identity";
import { similarity } from "../matching/scoring";

export interface LocalTrack {
  ref: string;
  title: string;
  artist: string;
  durationMs?: number | null;
}

export interface LibraryMatch {
  state: "exact" | "strong" | "different-version" | "none";
  ref: string | null;
  evidence: string;
}

/** Upload titles usually read "Artist - Title (Official Video)". */
export function splitOnlineTitle(title: string, creator: string): { artist: string; title: string } {
  const clean = title.replace(/[([](official|lyrics?|audio|video|hd|4k|visuali[sz]er|full)[^)\]]*[)\]]/gi, "").replace(/\s+/g, " ").trim();
  const m = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(clean);
  return m ? { artist: m[1], title: m[2] } : { artist: creator.replace(/\s*-\s*topic$/i, ""), title: clean };
}

/** Index once, then ask about many items. */
export function libraryMatcher(tracks: readonly LocalTrack[]) {
  const byTitle = new Map<string, (LocalTrack & { kind: string; remixer: string; who: string })[]>();
  for (const t of tracks) {
    const p = parseTitle(t.title);
    const key = normalizeText(p.baseTitle);
    if (!key) continue;
    const list = byTitle.get(key) ?? [];
    list.push({ ...t, kind: p.version.kind, remixer: p.version.remixer ?? "", who: normalizeText(t.artist) });
    byTitle.set(key, list);
  }
  return (title: string, creator: string, durationS: number | null): LibraryMatch => {
    const online = splitOnlineTitle(title, creator);
    const p = parseTitle(online.title);
    const who = normalizeText(online.artist);
    const candidates = byTitle.get(normalizeText(p.baseTitle)) ?? [];
    let best: LibraryMatch = { state: "none", ref: null, evidence: "Nothing with this title in the library" };
    const rank = { none: 0, "different-version": 1, strong: 2, exact: 3 };
    for (const c of candidates) {
      const artist = who && c.who ? (who.includes(c.who) || c.who.includes(who) ? 1 : similarity(who, c.who)) : 0;
      if (artist < 0.7) continue;
      const gap = durationS && c.durationMs ? Math.abs(c.durationMs / 1000 - durationS) : null;
      let found: LibraryMatch;
      if (c.kind !== p.version.kind || c.remixer !== (p.version.remixer ?? "")) found = { state: "different-version", ref: c.ref, evidence: `Library has “${c.title}”` };
      else if (gap !== null && gap > 10) found = { state: "different-version", ref: c.ref, evidence: `Same title and artist, but the length differs by ${Math.round(gap)} s` };
      else if (gap !== null && gap <= 3) found = { state: "exact", ref: c.ref, evidence: `Title, artist, version and length agree (${c.title})` };
      else found = { state: "strong", ref: c.ref, evidence: `Title and artist agree${gap === null ? "; length unknown" : ""}` };
      if (rank[found.state] > rank[best.state]) best = found;
    }
    return best;
  };
}
