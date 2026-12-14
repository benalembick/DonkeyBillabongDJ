/**
 * Renderer-side glue between the stores and the shared query engine.
 *
 * `useQueryContext` rebuilds only when the library, collections, playlists or intelligence snapshots change (or
 * the user/refresh timer bumps the clock for relative-date rules) — never on playback/engine ticks. Smart Crate
 * counts are computed lazily (debounced, one crate per task) and shared by every list that shows them, so a library
 * with many Smart Crates is never re-evaluated in one blocking burst while music is playing.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Collection } from "../../library/CollectionStore";
import { buildContext } from "../../library/query/context";
import type { QueryContext } from "../../library/query/evaluate";
import { smartMembers, type SmartResult } from "../../library/query/smart";
import { useApp, useLibraryState } from "../context";
import { useCollections } from "../CollectionPanel";
import { usePlaylists } from "../PlaylistPanel";
import { useTrackIntelligenceState } from "../TrackIntelligence";

// ── explicit / timed refresh (relative dates such as "added in the last 30 days") ──
let clock = 0;
const clockListeners = new Set<() => void>();
export const refreshSmartCrates = () => { clock++; for (const l of clockListeners) l(); };
const useClock = () => useSyncExternalStore((cb) => { clockListeners.add(cb); return () => { clockListeners.delete(cb); }; }, () => clock);

export function useQueryContext(): QueryContext {
  const app = useApp();
  const { tracks } = useLibraryState();
  const { collections } = useCollections();
  const { playlists } = usePlaylists();
  const intel = useTrackIntelligenceState();
  const tick = useClock();
  return useMemo(() => buildContext({ tracks, collections, playlists, intel, resolved: (ref) => app.resolvedIntelligence.resolve(ref) }), [tracks, collections, playlists, intel, tick, app.resolvedIntelligence]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Members of one smart crate (memoised on the same inputs as the context). */
export function useSmartResult(crate: Collection | undefined): SmartResult | null {
  const { tracks } = useLibraryState();
  const ctx = useQueryContext();
  return useMemo(() => (crate?.smart ? smartMembers(crate.smart, tracks, ctx) : null), [crate?.smart, tracks, ctx]);
}

// ── shared lazy counts ──
interface CountStore { counts: Map<string, number>; version: number; listeners: Set<() => void>; timer: ReturnType<typeof setTimeout> | null }
const stores = new WeakMap<QueryContext, CountStore>();

export function useSmartCounts(): ReadonlyMap<string, number> {
  const { tracks } = useLibraryState();
  const { collections } = useCollections();
  const ctx = useQueryContext();
  const smart = useMemo(() => collections.filter((c) => c.smart), [collections]);
  let store = stores.get(ctx);
  if (!store) { store = { counts: new Map(), version: 0, listeners: new Set(), timer: null }; stores.set(ctx, store); }
  const s = store;
  useSyncExternalStore((cb) => { s.listeners.add(cb); return () => { s.listeners.delete(cb); }; }, () => s.version);
  useEffect(() => {
    const todo = smart.filter((c) => !s.counts.has(c.id));
    if (!todo.length || s.timer) return;
    let i = 0;
    const step = () => {
      const c = todo[i++];
      if (c) s.counts.set(c.id, smartMembers(c.smart!, tracks, ctx).tracks.length);
      s.version++; for (const l of s.listeners) l();
      s.timer = i < todo.length ? setTimeout(step, 0) : null;
    };
    s.timer = setTimeout(step, 250);
  }, [smart, tracks, ctx, s]);
  return s.counts;
}

/** Re-evaluate relative-date rules periodically while a library view is mounted. */
export function useSmartClock(minutes = 15): void {
  useEffect(() => { const t = setInterval(refreshSmartCrates, minutes * 60_000); return () => clearInterval(t); }, [minutes]);
}
