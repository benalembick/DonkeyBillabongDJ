/**
 * MusicBrainz enrichment (optional, off by default). Pure matching and mapping — the network call lives in the Electron main
 * process. A lookup sends only the artist and title. A result becomes a *suggestion* (never a direct change) and only when the
 * recording matches the track's title and artist closely; anything ambiguous is dropped rather than guessed.
 */
import { canonicalGenre, type Evidence } from "./classify";
import type { AssistantField, SuggestionItem } from "./types";

export interface MbRecording { score: number; title: string; artist: string; year: number | null; tags: { name: string; count: number }[] }
export const MB_MODEL = "musicbrainz-text-1";
export const MB_MIN_SCORE = 90;

type Draft = Pick<SuggestionItem, "field" | "kind" | "suggested" | "strength" | "source" | "explanation" | "evidence" | "deterministic">;

const VARIANT = /\b(remix|mix|live|acoustic|cover|karaoke|instrumental|edit|dub|version|demo)\b/;
const NOISE = /\b(remaster(ed)?|feat|featuring|ft|official|video|audio|lyrics?|hd|hq|explicit|clean|radio|single|album)\b|\b(19|20)\d\d\b/g;
export const normaliseTitle = (s: string) => s.toLowerCase().replace(/[\[(][^\])]*[\])]/g, (m) => (VARIANT.test(m) ? m : " ")).replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").replace(NOISE, " ").replace(/\s+/g, " ").trim();
const variantsOf = (s: string) => new Set((s.toLowerCase().match(new RegExp(VARIANT, "g")) ?? []).filter((v) => v !== "version" && v !== "mix"));
const words = (s: string) => new Set(s.toLowerCase().replace(/\bthe\b/g, " ").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w && w !== "and"));

export function sameTitle(a: string, b: string): boolean {
  const na = normaliseTitle(a), nb = normaliseTitle(b);
  if (!na || na !== nb) return false;
  const va = variantsOf(a), vb = variantsOf(b);
  return va.size === vb.size && [...va].every((v) => vb.has(v));
}
export function sameArtist(a: string, b: string): boolean {
  const wa = words(a), wb = words(b);
  if (!wa.size || !wb.size) return false;
  const [small, big] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  return [...small].every((w) => big.has(w));
}

/** Recordings that are confidently the same song. */
export const matching = (e: Pick<Evidence, "title" | "artist">, recs: MbRecording[]) => recs.filter((r) => r.score >= MB_MIN_SCORE && sameTitle(e.title, r.title) && sameArtist(e.artist, r.artist));

/** Draft suggestions for the wanted fields. Empty when nothing matches confidently. */
const baseNorm = (s: string) => normaliseTitle(s.replace(/[\[(][^\])]*[\])]/g, " "));
/** Same song once mix text is ignored (a remix or extended edit of a track MusicBrainz lists under its base title). */
export const looselyMatching = (e: Pick<Evidence, "title" | "artist">, recs: MbRecording[]) => recs.filter((r) => r.score >= MB_MIN_SCORE && sameArtist(e.artist, r.artist) && baseNorm(e.title) !== "" && baseNorm(e.title) === baseNorm(r.title));

export function enrichDrafts(e: Evidence, recs: MbRecording[], fields: ReadonlySet<AssistantField>, thisYear = new Date().getFullYear(), artistTags?: { name: string; count: number }[]): Draft[] {
  const exact = matching(e, recs), ok = exact.length ? exact : looselyMatching(e, recs);
  if (!ok.length) return [];
  const out: Draft[] = [], label = `MusicBrainz match “${ok[0].artist} – ${ok[0].title}” (search score ${ok[0].score})${exact.length ? "" : " — same song, different mix"}`;
  if (fields.has("genre")) {
    const tally = (tags: { name: string; count: number }[]) => {
      const votes = new Map<string, number>();
      for (const t of tags) { const c = canonicalGenre(t.name); if (c) votes.set(c.genre, (votes.get(c.genre) ?? 0) + Math.max(1, t.count)); }
      return [...votes].sort((a, b) => b[1] - a[1]);
    };
    let ranked = tally(ok.flatMap((r) => r.tags)), from = "this recording", tagList = ok[0].tags;
    if (!ranked.length && artistTags?.length) { ranked = tally(artistTags); from = "this artist"; tagList = artistTags; }
    if (ranked.length) {
      const [genre, n] = ranked[0], second = ranked[1]?.[1] ?? 0;
      out.push({ field: "genre", kind: "scalar", suggested: genre, source: "enrichment", deterministic: false,
        strength: from === "this artist" || !exact.length || (second > 0 && second >= n * 0.8) ? "limited" : n >= 3 ? "moderate" : "limited",
        explanation: `Community tags on MusicBrainz for ${from}${exact.length ? "" : " (a different mix of the same song)"} map to “${genre}”. Tags are crowd-sourced${from === "this artist" ? " and an artist's genre may not fit every track" : ""}, so check it.`, evidence: [label, `${from === "this artist" ? "Artist tags" : "Tags"}: ${tagList.slice(0, 5).map((t) => t.name).join(", ") || "—"}`] });
    }
  }
  if (fields.has("year")) {
    const years = ok.map((r) => r.year).filter((y): y is number => y !== null && y >= 1900 && y <= thisYear);
    if (years.length) {
      const y = Math.min(...years);
      out.push({ field: "year", kind: "scalar", suggested: y, source: "enrichment", deterministic: false, strength: "moderate",
        explanation: `MusicBrainz lists the earliest release of this recording in ${y}. A remaster or compilation may carry a later year in your file.`, evidence: [label, `First release date: ${y}`] });
    }
  }
  return out;
}
