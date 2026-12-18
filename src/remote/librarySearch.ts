/**
 * Remote library search: paginated, bounded, over the app's existing in-memory library (the same list the desktop
 * browser uses). Results are compact RemoteTracks with opaque ids — never the whole library, never file paths.
 * The haystack (lower-cased searchable text) is cached per tracks array, so a 100,000-track library is scanned
 * without per-query allocation churn.
 */
import type { TrackInfo } from "../core/engine/types";
import type { LibraryPage, LibraryQuery, RemoteTrack } from "./protocol";
import type { TrackIdIndex } from "./trackIds";
import type { ResolvedTrackIntelligence } from "../library/ResolvedTrackIntelligence";
import { emptyQuery, type Condition } from "../library/query/model";
import { filterTracks, type QueryContext } from "../library/query/evaluate";

/** Resolved Track Intelligence for richer rows (R2.3). Absent = the original compact row. */
export interface RichSource { resolved(ref: string): ResolvedTrackIntelligence }
const ORIGIN = { "user-approved": "manual", "legacy-set-override": "legacy", "audio-analysis": "analysis", imported: "imported", unknown: "none" } as const;

interface Prepared { hay: string[]; artist: string[]; album: string[]; genre: string[]; keyLower: string[] }
const cache = new WeakMap<readonly TrackInfo[], Prepared>();
const refIndexCache = new WeakMap<readonly TrackInfo[], Map<string, number>>();
/** ref → position, built once per library array, so opening a 40-track crate in a 100,000-track library does not scan the library. */
function refIndex(tracks: readonly TrackInfo[]): Map<string, number> {
  let m = refIndexCache.get(tracks);
  if (!m) { m = new Map(); for (let i = 0; i < tracks.length; i++) m.set(tracks[i].ref, i); refIndexCache.set(tracks, m); }
  return m;
}

function prepare(tracks: readonly TrackInfo[]): Prepared {
  let p = cache.get(tracks);
  if (p) return p;
  p = { hay: new Array(tracks.length), artist: new Array(tracks.length), album: new Array(tracks.length), genre: new Array(tracks.length), keyLower: new Array(tracks.length) };
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    p.artist[i] = (t.artist ?? "").toLowerCase();
    p.album[i] = (t.album ?? "").toLowerCase();
    p.genre[i] = (t.genre ?? "").toLowerCase();
    p.keyLower[i] = `${t.key ?? ""} ${t.camelot ?? ""}`.toLowerCase();
    p.hay[i] = `${t.title ?? ""} ${p.artist[i]} ${p.album[i]} ${p.genre[i]}`.toLowerCase();
  }
  cache.set(tracks, p);
  return p;
}

export function toRemoteTrack(t: TrackInfo, ids: TrackIdIndex, rich?: RichSource): RemoteTrack {
  const art = typeof t.artworkUrl === "string" ? /^dbdj-art:\/\/img\/([a-f0-9]{40})$/.exec(t.artworkUrl)?.[1] ?? null : null;
  const out: RemoteTrack = {
    id: ids.idFor(t.ref),
    title: t.title || "Untitled", artist: t.artist || "", album: t.album || "",
    bpm: t.bpm ?? null, key: t.key ?? null, camelot: t.camelot ?? null,
    duration: t.durationMs ? t.durationMs / 1000 : 0,
    art, year: t.year, genre: t.genre, energy: t.energy ?? null,
    available: !t.unavailableReason, unavailableReason: t.unavailableReason,
  };
  if (rich) {
    const r = rich.resolved(t.ref);
    // Effective DJ values with their origin. DJ danceability is the user's rating, never the audio estimate.
    out.energy = r.energy.effective.value; out.energyOrigin = ORIGIN[r.energy.effective.origin];
    out.analysed = t.bpm != null && t.key != null;
    out.rating = t.rating ? t.rating : null;
    out.dance = r.djDanceability10.value;
    out.explicit = r.contentStatus.value ?? "unverified";
    out.family = r.familySuitability.value ?? "unreviewed";
    out.tags = r.tags.slice(0, 6).map((x) => x.name);
  }
  return out;
}

/** Advanced filters expressed in the shared query model and run by the shared engine (no remote-specific semantics). */
export function advancedQuery(q: LibraryQuery) {
  const conds: Condition[] = [];
  if (q.energyMax !== undefined) conds.push({ field: "energy", operator: "lte", value: q.energyMax });
  if (q.ratingMin !== undefined) conds.push({ field: "rating", operator: "gte", value: q.ratingMin });
  if (q.tag) conds.push({ field: "tags", operator: "hasAny", value: [q.tag] });
  if (q.family) conds.push({ field: "familySuitability", operator: "equals", value: q.family });
  if (q.content) conds.push({ field: "contentStatus", operator: "equals", value: q.content });
  if (q.analysis) conds.push({ field: "analysisStatus", operator: "equals", value: q.analysis });
  return conds.length ? { ...emptyQuery(), conditions: conds } : null;
}

export interface SearchSource { tracks: readonly TrackInfo[]; /** Restrict to these refs (a collection / playlist), in their order. */ only?: ReadonlySet<string> }

export interface SearchExtras { rich?: RichSource; /** Context for the shared query engine; needed only when an advanced filter is set. */ ctx?: () => QueryContext; rev?: number }

export function searchLibrary(src: SearchSource, q: LibraryQuery, ids: TrackIdIndex, now: () => number = () => performance.now(), cancelled: () => boolean = () => false, extras: SearchExtras = {}): LibraryPage {
  const t0 = now();
  const tracks = src.tracks;
  const p = prepare(tracks);
  const terms = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const artist = q.artist?.toLowerCase(), album = q.album?.toLowerCase(), genre = q.genre?.toLowerCase(), key = q.key?.toLowerCase();
  const hits: number[] = [];
  let scan: number[] | null = null;
  if (src.only) { const ix = refIndex(tracks); scan = []; for (const r of src.only) { const i = ix.get(r); if (i !== undefined) scan.push(i); } }
  const n = scan ? scan.length : tracks.length;
  for (let k = 0; k < n; k++) {
    if ((k & 8191) === 0 && k && cancelled()) break;
    const i = scan ? scan[k] : k;
    const t = tracks[i];
    if (terms.length) { let ok = true; for (const w of terms) if (!p.hay[i].includes(w)) { ok = false; break; } if (!ok) continue; }
    if (artist && !p.artist[i].includes(artist)) continue;
    if (album && !p.album[i].includes(album)) continue;
    if (genre && !p.genre[i].includes(genre)) continue;
    if (key && !p.keyLower[i].split(" ").includes(key)) continue;
    if (q.bpmMin !== undefined || q.bpmMax !== undefined) {
      if (t.bpm == null) continue;
      if (q.bpmMin !== undefined && t.bpm < q.bpmMin) continue;
      if (q.bpmMax !== undefined && t.bpm > q.bpmMax) continue;
    }
    if (q.yearMin !== undefined || q.yearMax !== undefined) {
      if (t.year == null) continue;
      if (q.yearMin !== undefined && t.year < q.yearMin) continue;
      if (q.yearMax !== undefined && t.year > q.yearMax) continue;
    }
    if (q.energyMin !== undefined && (t.energy == null || t.energy < q.energyMin)) continue;
    hits.push(i);
  }
  const adv = advancedQuery(q);
  if (adv && extras.ctx && hits.length) {
    const ok = new Set(filterTracks(adv, hits.map((i) => tracks[i]), extras.ctx()).map((t) => t.ref));
    for (let k = hits.length - 1; k >= 0; k--) if (!ok.has(tracks[hits[k]].ref)) hits.splice(k, 1);
  }
  if (q.sort && !src.only) {
    const dir = q.dir === "desc" ? -1 : 1;
    const val = (i: number): string | number => { const t = tracks[i]; switch (q.sort) { case "artist": return p.artist[i]; case "bpm": return t.bpm ?? -1; case "added": return t.addedAt ?? 0; case "year": return t.year ?? 0; default: return (t.title ?? "").toLowerCase(); } };
    hits.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || a - b; });
  } else if (src.only) {
    // Collections keep their own order unless a sort was asked for.
    const order = new Map<string, number>(); let n = 0; for (const r of src.only) order.set(r, n++);
    if (q.sort) {
      // A temporary view order: the stored order of the collection is never changed.
      const dir = q.dir === "desc" ? -1 : 1;
      const val = (i: number): string | number => { const t = tracks[i]; switch (q.sort) { case "artist": return p.artist[i]; case "bpm": return t.bpm ?? -1; case "added": return t.addedAt ?? 0; case "year": return t.year ?? 0; default: return (t.title ?? "").toLowerCase(); } };
      hits.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (order.get(tracks[a].ref) ?? 0) - (order.get(tracks[b].ref) ?? 0); });
    } else hits.sort((a, b) => (order.get(tracks[a].ref) ?? 0) - (order.get(tracks[b].ref) ?? 0));
  }
  const offset = Math.max(0, q.offset ?? 0), limit = Math.max(1, Math.min(50, q.limit ?? 30));
  const slice = hits.slice(offset, offset + limit);
  return {
    total: hits.length, offset, items: slice.map((i) => toRemoteTrack(tracks[i], ids, extras.rich)), rev: extras.rev,
    nextOffset: offset + limit < hits.length ? offset + limit : null, tookMs: Math.round((now() - t0) * 10) / 10,
  };
}
