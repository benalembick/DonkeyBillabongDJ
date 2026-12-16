/**
 * Remote library search: paginated, bounded, over the app's existing in-memory library (the same list the desktop
 * browser uses). Results are compact RemoteTracks with opaque ids — never the whole library, never file paths.
 * The haystack (lower-cased searchable text) is cached per tracks array, so a 100,000-track library is scanned
 * without per-query allocation churn.
 */
import type { TrackInfo } from "../core/engine/types";
import type { LibraryPage, LibraryQuery, RemoteTrack } from "./protocol";
import type { TrackIdIndex } from "./trackIds";

interface Prepared { hay: string[]; artist: string[]; album: string[]; genre: string[]; keyLower: string[] }
const cache = new WeakMap<readonly TrackInfo[], Prepared>();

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

export function toRemoteTrack(t: TrackInfo, ids: TrackIdIndex): RemoteTrack {
  const art = typeof t.artworkUrl === "string" ? /^dbdj-art:\/\/img\/([a-f0-9]{40})$/.exec(t.artworkUrl)?.[1] ?? null : null;
  return {
    id: ids.idFor(t.ref),
    title: t.title || "Untitled", artist: t.artist || "", album: t.album || "",
    bpm: t.bpm ?? null, key: t.key ?? null, camelot: t.camelot ?? null,
    duration: t.durationMs ? t.durationMs / 1000 : 0,
    art, year: t.year, genre: t.genre, energy: t.energy ?? null,
    available: !t.unavailableReason, unavailableReason: t.unavailableReason,
  };
}

export interface SearchSource { tracks: readonly TrackInfo[]; /** Restrict to these refs (a collection / playlist), in their order. */ only?: ReadonlySet<string> }

export function searchLibrary(src: SearchSource, q: LibraryQuery, ids: TrackIdIndex, now: () => number = () => performance.now(), cancelled: () => boolean = () => false): LibraryPage {
  const t0 = now();
  const tracks = src.tracks;
  const p = prepare(tracks);
  const terms = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const artist = q.artist?.toLowerCase(), album = q.album?.toLowerCase(), genre = q.genre?.toLowerCase(), key = q.key?.toLowerCase();
  const hits: number[] = [];
  for (let i = 0; i < tracks.length; i++) {
    if ((i & 8191) === 0 && i && cancelled()) break;
    const t = tracks[i];
    if (src.only && !src.only.has(t.ref)) continue;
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
  if (q.sort && !src.only) {
    const dir = q.dir === "desc" ? -1 : 1;
    const val = (i: number): string | number => { const t = tracks[i]; switch (q.sort) { case "artist": return p.artist[i]; case "bpm": return t.bpm ?? -1; case "added": return t.addedAt ?? 0; case "year": return t.year ?? 0; default: return (t.title ?? "").toLowerCase(); } };
    hits.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || a - b; });
  } else if (src.only) {
    // Collections keep their own order unless a sort was asked for.
    const order = new Map<string, number>(); let n = 0; for (const r of src.only) order.set(r, n++);
    if (q.sort) {
      const dir = q.dir === "desc" ? -1 : 1;
      hits.sort((a, b) => { const x = (tracks[a].title ?? "").toLowerCase(), y = (tracks[b].title ?? "").toLowerCase(); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    } else hits.sort((a, b) => (order.get(tracks[a].ref) ?? 0) - (order.get(tracks[b].ref) ?? 0));
  }
  const offset = Math.max(0, q.offset ?? 0), limit = Math.max(1, Math.min(50, q.limit ?? 30));
  const slice = hits.slice(offset, offset + limit);
  return {
    total: hits.length, offset, items: slice.map((i) => toRemoteTrack(tracks[i], ids)),
    nextOffset: offset + limit < hits.length ? offset + limit : null, tookMs: Math.round((now() - t0) * 10) / 10,
  };
}
