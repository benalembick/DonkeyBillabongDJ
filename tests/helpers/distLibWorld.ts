/** WP4 test world: the master's real library stores behind the registered library operations, reached over the simulated link. */
import { LibraryStore } from "../../src/library/LibraryStore";
import { PlaylistStore } from "../../src/library/PlaylistStore";
import { CollectionStore } from "../../src/library/CollectionStore";
import { TrackIntelligenceStore } from "../../src/library/TrackIntelligenceStore";
type IntelligencePersistence = ConstructorParameters<typeof TrackIntelligenceStore>[0];
import { ResolvedTrackIntelligenceService } from "../../src/library/ResolvedTrackIntelligence";
import { TrackIdIndex } from "../../src/remote/trackIds";
import type { OrganiseSources } from "../../src/remote/organise";
import { ROLE_CAPS } from "../../src/distributed/contracts";
import { HostRouter, type Session } from "../../src/distributed/host";
import { RemoteAdapter } from "../../src/distributed/remoteAdapter";
import { connectLoopback, type LoopbackOptions } from "../../src/distributed/loopback";
import { OperationRegistry } from "../../src/distributed/registry";
import { Executor } from "../../src/distributed/service";
import { PlaylistRevisions, definePlaylistOps, playlistHandlers, playlistTopic } from "../../src/distributed/slice";
import { defineLibraryOps, type LibraryOps } from "../../src/distributed/library/ops";
import { libraryHandlers, libraryTopic, type ImportPort } from "../../src/distributed/library/host";
import type { TrackInfo } from "../../src/core/engine/types";

export const PATH_A = "C:\\Users\\dj\\Music\\secret-folder\\Alpha.mp3";
class MemIntel implements IntelligencePersistence {
  rows = new Map<string, never>(); tags = new Map<string, never>();
  async load() { return { records: [], tags: [], trackTags: [] } as never; }
  async saveRecords() { /* memory */ } async saveTag() { /* memory */ } async removeTag() { /* memory */ } async mergeTags() { /* memory */ }
}

export async function libWorld(n = 120, importer?: ImportPort) {
  const library = new LibraryStore(), playlists = new PlaylistStore(null), collections = new CollectionStore(null);
  const intel = new TrackIntelligenceStore(new MemIntel() as unknown as IntelligencePersistence); await intel.load();
  library.addFiles([{ ref: PATH_A, name: "Alpha - First.mp3" }, ...Array.from({ length: n - 1 }, (_, i) => ({ ref: `C:\\Music\\secret\\t${i}.mp3`, name: `Artist ${i % 7} - Song ${String(i).padStart(3, "0")}.mp3` }))]);
  library.patchTracks(library.getState().tracks.map((t, i) => ({ ...t, bpm: i % 3 === 0 ? null : 120 + (i % 20), key: i % 3 === 0 ? null : "8A", addedAt: 1000 + i })));
  const ids = new TrackIdIndex(11);
  const resolved = new ResolvedTrackIntelligenceService({ library, preparation: { forRef: () => undefined, on: () => () => undefined } as never, intelligence: intel });
  const organise: OrganiseSources = { tracks: () => library.getState().tracks, byRef: (r) => library.getByRef(r), collections: () => collections.getState().collections, playlists: () => playlists.getState().playlists, intel: () => intel.getState(), resolved: (r) => resolved.resolve(r) };
  const revisions = new PlaylistRevisions(playlists);
  const written: { ref: string; patch: unknown }[] = [];
  const logs: string[] = [];
  const handlers = {
    ...playlistHandlers(playlists, revisions),
    ...libraryHandlers({
      library, playlists, collections, intel, organise, ids, playlistRevisions: revisions, importer, log: { info: (_s, m) => logs.push(m), warn: (_s, m) => logs.push(m) },
      edit: {
        setRating: async (ref, rating) => { library.setRating(ref, rating); },
        updateMetadata: async (ref, patch) => { written.push({ ref, patch }); const t = library.getByRef(ref)!; library.patchTracks([{ ...t, ...(patch as Partial<TrackInfo>) }]); return { ok: true }; },
      },
    }),
  };
  const audit: { op: string; ok: boolean }[] = [];
  const executor = new Executor({ registry: defineLibraryOps(definePlaylistOps(new OperationRegistry())), handlers, topics: { library: libraryTopic({ library, playlists, collections, intel }), playlists: playlistTopic(playlists, revisions) }, env: () => ({ deckCount: 2 }), audit: (e) => audit.push({ op: e.op, ok: e.ok }) });
  const router = new HostRouter({ executor, host: { name: "Master Mac", platform: "darwin", appVersion: "0.1.70", deckCount: 2 } });
  return { library, playlists, collections, intel, ids, organise, revisions, executor, router, written, logs, audit };
}
export type LibWorld = Awaited<ReturnType<typeof libWorld>>;

export function libRemote(w: LibWorld, role: keyof typeof ROLE_CAPS = "operator", id = "sessA", lo: LoopbackOptions = {}) {
  const ref: { frames: string[]; lb: ReturnType<typeof connectLoopback> | null } = { frames: [], lb: null };
  const session: Session = { id, name: "Windows PC", role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
  const svc = new RemoteAdapter<LibraryOps>({
    connect: async () => { const lb = connectLoopback(w.router, session, lo); ref.lb = lb; const inner = lb.client.onMessage.bind(lb.client); lb.client.onMessage = (cb) => inner((t) => { ref.frames.push(t); cb(t); }); return lb.client; },
    client: { name: "Windows PC", kind: "desktop" },
  });
  return { svc, ref };
}
