/**
 * WP1 vertical slice: the first registered operations and topics, chosen to prove both tiers of the architecture.
 *   live tier : `bus.send` (deck / mixer controls through the existing CommandBus and busRule allowlist) and the "live" topic
 *   data tier : `playlists.list`, `playlists.rename` (optimistic revision check) and the "playlists" topic
 * Everything else arrives in later work packages by adding definitions here (or in sibling modules); nothing is
 * reachable that is not registered.
 */
import { busRule, isFiniteNumber } from "../remote/protocol";
import type { CommandBus } from "../core/commands";
import type { PlaylistStore } from "../library/PlaylistStore";
import { DistError, type Parsed } from "./contracts";
import { OperationRegistry } from "./registry";
import { Executor, type Handlers, type OpMap, type StateSource, type Topics, type Unsubscribe } from "./service";

export interface SliceOps extends OpMap {
  "bus.send": { in: { action: string; value: number }; out: { handled: boolean } };
  "playlists.list": { in: Record<string, never>; out: { rev: number; items: PlaylistRow[] } };
  "playlists.rename": { in: { id: string; name: string }; out: { rev: number } };
}
export interface PlaylistRow { id: string; name: string; count: number; rev: number }
export interface LiveState { decks: { index: number; status: string; playing: boolean; tempo: number; title: string | null }[]; masterLevel: number }

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });

export function createSliceRegistry(): OperationRegistry {
  return definePlaylistOps(new OperationRegistry()
    .define<{ action: string; value: number }>({
      id: "bus.send", kind: "command", idempotent: false, cap: null,
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (typeof o.action !== "string" || o.action.length > 64 || !/^[a-z0-9.]+$/.test(o.action)) return fail("bad action");
        if (!isFiniteNumber(o.value) || o.value < 0 || o.value > 1) return fail("value out of range");
        return { ok: true, value: { action: o.action, value: o.value } };
      },
      // The mobile allowlist is the single source of truth for what a remote may press: no new surface is invented here.
      resolve(input, env) {
        const r = busRule(input.action, env.deckCount);
        return r ? { cap: r.cap, confirm: r.confirm, momentary: r.momentary, coalesceKey: r.kind === "absolute" ? input.action : undefined } : null;
      },
    }));
}

/** The data-tier playlist operations (shared by the WP1 slice and the full desktop registry). */
export function definePlaylistOps(reg: OperationRegistry): OperationRegistry {
  return reg
    .define<Record<string, never>>({ id: "playlists.list", kind: "query", idempotent: true, cap: "collections.browse", parse: (raw) => (raw === undefined || obj(raw) ? { ok: true, value: {} } : fail("expected an object")) })
    .define<{ id: string; name: string }>({
      id: "playlists.rename", kind: "command", idempotent: true, cap: "playlists.edit", revisioned: true,
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (typeof o.id !== "string" || o.id.length < 1 || o.id.length > 80) return fail("bad playlist id");
        // eslint-disable-next-line no-control-regex
        if (typeof o.name !== "string" || o.name.trim().length < 1 || o.name.length > 80 || /[\u0000-\u001f]/.test(o.name)) return fail("bad name");
        return { ok: true, value: { id: o.id, name: o.name.trim() } };
      },
    });
}

/** Per-playlist revisions derived from content, so a stale rename is detected without changing the store. */
export class PlaylistRevisions {
  private sig = new Map<string, string>();
  private rev = new Map<string, number>();
  private counter = 0;
  private global = 1;
  constructor(private store: PlaylistStore) { this.scan(); store.on("change", () => { this.scan(); this.global++; }); }
  private scan(): void {
    const seen = new Set<string>();
    for (const p of this.store.getState().playlists) {
      seen.add(p.id);
      const s = `${p.updatedAt}|${p.name}|${p.refs.length}`;
      if (this.sig.get(p.id) !== s) { this.sig.set(p.id, s); this.rev.set(p.id, ++this.counter); }
    }
    for (const id of [...this.sig.keys()]) if (!seen.has(id)) { this.sig.delete(id); this.rev.delete(id); }
  }
  of(id: string): number | undefined { return this.rev.get(id); }
  globalRev(): number { return this.global; }
}

export interface EngineLike {
  getState(): { decks: readonly { index: number; status: string; playing: boolean; tempo: number; track: { title?: string } | null }[]; mixer: { masterLevel: number } };
  on(event: "state", cb: () => void): Unsubscribe;
}

export interface SliceDeps { bus: CommandBus; playlists: PlaylistStore; engine: EngineLike; deckCount: () => number; now?: () => number; audit?: ConstructorParameters<typeof Executor>[0]["audit"] }

export function createSliceExecutor(d: SliceDeps): { executor: Executor; revisions: PlaylistRevisions } {
  const revisions = new PlaylistRevisions(d.playlists);
  const handlers: Handlers = {
    "bus.send": ((input: { action: string; value: number }, ctx) => {
      const handled = d.bus.send(input.action, input.value, ctx.caller.kind === "local" ? "ui" : "remote");
      // A held control (hot cue, cue) is released if its remote vanishes: a dropped link can never leave a deck stuck.
      if (ctx.resolved.momentary && input.value > 0) ctx.onDisconnect(() => { d.bus.send(input.action, 0, "remote"); });
      return { handled };
    }) as Handlers[string],
    ...playlistHandlers(d.playlists, revisions),
  };
  const topics: Topics = { playlists: playlistTopic(d.playlists, revisions), live: liveSource(d.engine) };
  return { executor: new Executor({ registry: createSliceRegistry(), handlers, topics, env: () => ({ deckCount: d.deckCount() }), now: d.now, audit: d.audit }), revisions };
}

function liveSource(engine: EngineLike): StateSource<LiveState> {
  let rev = 1;
  return {
    cap: "view",
    get: () => { const s = engine.getState(); return { decks: s.decks.map((k) => ({ index: k.index, status: k.status, playing: k.playing, tempo: Math.round(k.tempo * 1000) / 1000, title: k.track?.title ?? null })), masterLevel: Math.round(s.mixer.masterLevel * 1000) / 1000 }; },
    rev: () => rev,
    subscribe: (cb) => engine.on("state", () => { rev++; cb(); }),
  };
}

/** Client-side ordering policy for the slice: absolute controls (faders, knobs) coalesce, everything else is sent as is. */
export function sliceCoalesceKey(op: string, input: unknown): string | null {
  if (op !== "bus.send") return null;
  const a = (input as { action?: unknown })?.action;
  if (typeof a !== "string") return null;
  const r = busRule(a, 4);
  return r?.kind === "absolute" ? `bus:${a}` : null;
}

export function playlistRows(store: PlaylistStore, revisions: PlaylistRevisions): PlaylistRow[] {
  return store.getState().playlists.map((p) => ({ id: p.id, name: p.name, count: p.refs.length, rev: revisions.of(p.id) ?? 0 }));
}

export function playlistHandlers(store: PlaylistStore, revisions: PlaylistRevisions): Handlers {
  return {
    "playlists.list": (() => ({ rev: revisions.globalRev(), items: playlistRows(store, revisions) })) as Handlers[string],
    "playlists.rename": ((input: { id: string; name: string }, ctx) => {
      const cur = revisions.of(input.id);
      if (cur === undefined) throw new DistError("unknown", "That playlist no longer exists");
      if (ctx.baseRev !== undefined && ctx.baseRev !== cur) throw new DistError("stale", "The playlist changed on the master since you loaded it; reload and retry");
      store.rename(input.id, input.name);
      return { rev: revisions.of(input.id) ?? cur };
    }) as Handlers[string],
  };
}

export function playlistTopic(store: PlaylistStore, revisions: PlaylistRevisions): StateSource {
  return { cap: "collections.browse", get: () => ({ rev: revisions.globalRev(), items: playlistRows(store, revisions) }), rev: () => revisions.globalRev(), subscribe: (cb) => store.on("change", cb) };
}
