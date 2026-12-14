/** Builds a QueryContext from the live stores' plain data. Smart Crate members are evaluated lazily and memoised per context. */
import type { TrackInfo } from "../../core/engine/types";
import type { Collection } from "../CollectionStore";
import type { IntelligenceState, TagCategory } from "../TrackIntelligenceStore";
import type { ResolvedTrackIntelligence } from "../ResolvedTrackIntelligence";
import type { QueryContext } from "./evaluate";
import { smartMembers } from "./smart";

export interface ContextSources { tracks: readonly TrackInfo[]; collections: readonly Collection[]; playlists: readonly { id: string; refs: string[] }[]; intel: IntelligenceState; resolved?: (ref: string) => ResolvedTrackIntelligence; now?: number }

export function buildContext(src: ContextSources): QueryContext {
  const now = src.now ?? Date.now();
  const cols = new Map(src.collections.map((c) => [c.id, c])), lists = new Map(src.playlists.map((p) => [p.id, p]));
  const tagCat = new Map(src.intel.tags.map((t) => [t.id, t.category as TagCategory]));
  const memo = new Map<string, ReadonlySet<string> | undefined>(), visiting = new Set<string>();
  const ctx: QueryContext = {
    now, intel: (ref) => src.intel.records[ref], resolved: src.resolved, tagCategory: (id) => tagCat.get(id),
    members: (id) => {
      if (memo.has(id)) return memo.get(id);
      let out: ReadonlySet<string> | undefined;
      const c = cols.get(id), p = lists.get(id);
      if (c?.smart) {
        if (visiting.has(id)) return undefined;           // defensive: cycles are rejected on save, never recurse forever
        visiting.add(id);
        out = new Set(smartMembers(c.smart, src.tracks, ctx).tracks.map((t) => t.ref));
        visiting.delete(id);
      } else if (c) out = new Set(c.refs);
      else if (p) out = new Set(p.refs);
      memo.set(id, out);
      return out;
    },
  };
  return ctx;
}
