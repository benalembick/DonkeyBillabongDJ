import type { TrackInfo } from "../../src/core/engine/types";
import type { DocKind, DocPersistence } from "../../src/setstudio/DocStore";
import type { Collection } from "../../src/library/CollectionStore";
import type { IntelligenceState, TrackIntelligence } from "../../src/library/TrackIntelligenceStore";
import { EventService, type EventDeps, type KV } from "../../src/library/events/EventStore";
import { LiveService } from "../../src/library/live/LiveService";
import type { DeckSnapshot } from "../../src/library/live/types";

export const rec = (ref: string, o: Partial<TrackIntelligence> = {}): TrackIntelligence => ({ ref, genre: null, year: null, energy: null, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 0, provenance: {}, tagIds: [], ...o });
export const trk = (i: number, o: Partial<TrackInfo> = {}): TrackInfo => ({ ref: `t${i}`, title: `Song ${i}`, artist: `Artist ${i % 5}`, album: "", source: "local", bpm: 120, key: "8A", camelot: "8A", durationMs: 200_000, energy: null, ...o } as TrackInfo);
export class MemDocs implements DocPersistence {
  data = new Map<string, Map<string, unknown>>();
  async list(k: DocKind) { return [...(this.data.get(k)?.values() ?? [])].map((x) => structuredClone(x)); }
  async save(k: DocKind, d: { id: string }) { (this.data.get(k) ?? this.data.set(k, new Map()).get(k)!).set(d.id, structuredClone(d)); }
  async remove(k: DocKind, id: string) { this.data.get(k)?.delete(id); }
}
export const memKv = (): KV & { v: string | null } => { const o = { v: null as string | null, get: () => o.v, set: (x: string) => { o.v = x; } }; return o; };

/** n tracks: energy 1–10 cycling (every 11th unrated); family-approved + clean for even i; explicit every 7th; bpm 100–159; keys cycle the wheel. */
export function liveWorld(n = 60, clockStart = 1_000_000) {
  let tracks: TrackInfo[] = Array.from({ length: n }, (_, i) => trk(i, { bpm: 100 + (i % 60), camelot: `${(i % 12) + 1}A`, key: `${(i % 12) + 1}A`, genre: i % 3 === 0 ? "Pop" : i % 3 === 1 ? "Disco" : "Rock", year: 1980 + (i % 40) }));
  const records: Record<string, TrackIntelligence> = {};
  for (let i = 0; i < n; i++) records[`t${i}`] = rec(`t${i}`, { energy: i % 11 === 10 ? null : (i % 10) + 1, danceability: (i % 9) + 1, familiarity: ((i * 3) % 10) + 1, singalong: ((i * 7) % 10) + 1, familySuitability: i % 2 === 0 ? "approved" : "unreviewed", contentStatus: i % 7 === 0 ? "explicit" : i % 2 === 0 ? "clean" : "unverified", genre: tracks[i]!.genre ?? null, year: tracks[i]!.year ?? null });
  let intel: IntelligenceState = { records, tags: [], loaded: true, revision: 1 };
  let collections: Collection[] = [], playlists: { id: string; refs: string[] }[] = [];
  const byRefMap = () => new Map(tracks.map((t) => [t.ref, t]));
  let idx = byRefMap(), idxFor = tracks;
  const deps: EventDeps = { tracks: () => tracks, byRef: (r) => { if (idxFor !== tracks) { idx = byRefMap(); idxFor = tracks; } return idx.get(r) ?? null; }, intel: () => intel, collections: () => collections, playlists: () => playlists };
  const docs = new MemDocs(), events = new EventService(docs, deps);
  let decks: DeckSnapshot[] = [], now = clockStart, autoDj = false;
  const sessionKv = memKv(), prefsKv = memKv();
  const mk = () => new LiveService({ events, env: () => events.env(), collections: () => collections, tagInfo: (id) => intel.tags.find((t) => t.id === id), decks: () => decks, autoDjRunning: () => autoDj, now: () => now }, sessionKv, prefsKv);
  const live = mk();
  const crate = (id: string, refs: string[]): Collection => ({ id, kind: "crate", name: id, parentId: null, position: 0, color: null, icon: null, description: "", pinned: false, favorite: false, refs, smart: null, createdAt: 1, updatedAt: 1 } as unknown as Collection);
  return {
    events, live, docs, deps, sessionKv, prefsKv, mk,
    setDecks: (d: DeckSnapshot[]) => { decks = d; }, advance: (ms: number) => { now += ms; }, setNow: (t: number) => { now = t; }, now: () => now, setAutoDj: (b: boolean) => { autoDj = b; },
    setIntel: (patch: Record<string, Partial<TrackIntelligence>>) => { intel = { ...intel, revision: intel.revision + 1, records: { ...intel.records, ...Object.fromEntries(Object.entries(patch).map(([r, p]) => [r, { ...intel.records[r]!, ...p }])) } }; },
    setCollections: (c: Collection[]) => { collections = c; }, setTracks: (t: TrackInfo[]) => { tracks = t; }, crate, tracks: () => tracks, intel: () => intel,
  };
}
export type LiveWorld = ReturnType<typeof liveWorld>;
export const deck = (deckIdx: number, ref: string | null, o: Partial<DeckSnapshot> = {}): DeckSnapshot => ({ deck: deckIdx, ref, playing: true, outputGain: 1, bpm: null, key: null, positionSec: 10, ...o });
