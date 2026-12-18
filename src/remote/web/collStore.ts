/** The collection list (metadata only) shared by every Library view, refreshed when the host's collection revision changes. */
import { useEffect, useSyncExternalStore } from "react";
import type { CollectionsPage, RemoteCollection } from "../protocol";
import type { RemoteClient } from "./client";
import { useClient, useRemote } from "./ui";

interface S { page: CollectionsPage | null; error: string | null; loading: boolean; at: number }
const EMPTY: S = { page: null, error: null, loading: false, at: 0 };

class CollStore {
  private s: S = EMPTY;
  private ls = new Set<() => void>();
  private busy = false;
  subscribe = (l: () => void) => { this.ls.add(l); return () => this.ls.delete(l); };
  get = () => this.s;
  private set(p: Partial<S>) { this.s = { ...this.s, ...p }; this.ls.forEach((l) => l()); }
  async refresh(c: RemoteClient): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.set({ loading: true });
    try { this.set({ page: await c.collectionList(), error: null, at: Date.now() }); }
    catch (e) { this.set({ error: (e as Error).message }); }
    finally { this.busy = false; this.set({ loading: false }); }
  }
  reset() { this.s = EMPTY; this.ls.forEach((l) => l()); }
}
export const collStore = new CollStore();

/** The list plus helpers. Refetches (debounced) when the host says collections changed; renders nothing new when nothing did. */
export function useCollections(enabled = true) {
  const c = useClient();
  const s = useSyncExternalStore(collStore.subscribe, collStore.get);
  const rev = useRemote().remote?.meta.collRev ?? 0;
  useEffect(() => {
    if (!enabled) return;
    const stale = !s.page || s.page.rev !== rev;
    if (!stale) return;
    const t = setTimeout(() => void collStore.refresh(c), s.page ? 700 : 0);
    return () => clearTimeout(t);
  }, [c, enabled, rev, s.page]);
  const items = s.page?.items ?? [];
  const byId = new Map<string, RemoteCollection>(items.map((x) => [x.id, x]));
  return { ...s, items, byId, rev, tags: s.page?.tags ?? [], notes: s.page?.notes ?? [], reload: () => collStore.refresh(c) };
}
