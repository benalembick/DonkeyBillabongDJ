/**
 * WP7A master side. Publishes read-only lighting status + live DMX values (so a Desktop Remote can show safety state and
 * render the Virtual Stage locally) and serves the Virtual Stage venues for two-way sync.
 *
 * It has no way to arm/disarm output, change blackout, write DMX or edit the patch: none of that is exposed, so a
 * remote connection cannot be a route around the lighting or laser safety rules.
 */
import { DistError } from "../contracts";
import type { Handlers, StateSource, Unsubscribe } from "../service";
import type { LightingService } from "../../lighting/LightingService";
import type { VirtualStage } from "../../lighting/stage/VirtualStage";
import { fnv } from "./hash";
import { MAX_STAGE_BYTES, MAX_STAGE_UPLOADS, STAGE_CHUNK_BYTES, type LightingOps, type LightingStatusWire, type StageMeta } from "./ops";

const b64 = (bytes: Uint8Array): string => { let t = ""; for (let i = 0; i < bytes.length; i += 8192) t += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(t); };
const unb64 = (s: string): Uint8Array => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

export interface LightingHostDeps {
  lighting: Pick<LightingService, "getConfig" | "isArmed" | "statusOf" | "safetyNotice" | "defs" | "on"> & { engine: Pick<LightingService["engine"], "isBlackout" | "isFrozen" | "compute"> };
  stage: Pick<VirtualStage, "list" | "layoutJson" | "layoutIds" | "ingestLayout" | "remove" | "on">;
  log: { info(s: string, m: string): void; warn(s: string, m: string): void };
  /** Tests shorten these. */
  metaMs?: number; dmxMs?: number;
}

/** A topic that recomputes (throttled) only while somebody is subscribed, and only bumps its revision when the content changed. */
function throttled<S>(cap: StateSource["cap"], ms: number, compute: () => S, wire: (notify: () => void) => Unsubscribe): StateSource<S> {
  let state = compute(); let key = JSON.stringify(state); let r = 1; let dirty = false; let timer: ReturnType<typeof setTimeout> | null = null; let off: Unsubscribe | null = null;
  const subs = new Set<() => void>();
  const refresh = () => { timer = null; if (!dirty) return; dirty = false; const next = compute(); const k = JSON.stringify(next); if (k !== key) { key = k; state = next; r++; for (const s of [...subs]) s(); } };
  const mark = () => { dirty = true; if (!timer) timer = setTimeout(refresh, ms); };
  return {
    cap,
    get: () => { if (!subs.size) { state = compute(); key = JSON.stringify(state); } return state; },
    rev: () => { if (!subs.size) { const next = compute(); const k = JSON.stringify(next); if (k !== key) { key = k; state = next; r++; } } return r; },
    subscribe: (cb) => {
      subs.add(cb); if (subs.size === 1) off = wire(mark);
      return () => { subs.delete(cb); if (!subs.size) { off?.(); off = null; if (timer) { clearTimeout(timer); timer = null; } } };
    },
  };
}

export function lightingHost(d: LightingHostDeps): { handlers: Handlers; topics: Record<string, StateSource> } {
  const L = d.lighting;
  const metas = (): Record<string, StageMeta> => {
    const o: Record<string, StageMeta> = {};
    for (const id of d.stage.layoutIds()) { const j = d.stage.layoutJson(id); if (!j) continue; const p = JSON.parse(j) as { name?: string; updatedAt?: number }; o[id] = { name: String(p.name ?? id).slice(0, 80), rev: fnv(j), bytes: j.length, updatedAt: Number(p.updatedAt) || 0 }; }
    return o;
  };
  const status = (): LightingStatusWire => {
    const cfg = L.getConfig();
    return {
      armed: L.isArmed(), blackout: L.engine.isBlackout(), frozen: L.engine.isFrozen(), master: cfg.master, exitBehaviour: cfg.exitBehaviour,
      universes: cfg.universes.map((u) => ({ output: L.statusOf(u.universe).output })), notice: L.safetyNotice(),
      fixtures: cfg.fixtures, customDefs: cfg.customDefs, controlledBy: "master",
    };
  };
  const patched = () => [...new Set(L.getConfig().fixtures.map((f) => f.universe))];
  const dmx = (): Record<string, string> => { const o: Record<string, string> = {}; for (const u of patched()) o[`u${u}`] = b64(L.engine.compute(u)); return o; };
  const statusTopic = throttled<LightingStatusWire>("lighting.view", d.metaMs ?? 250, status, (n) => { const a = L.on("status", n), b = L.on("config", n); return () => { a(); b(); }; });
  const stageTopic = throttled<Record<string, StageMeta>>("lighting.view", d.metaMs ?? 400, metas, (n) => d.stage.on("change", n));
  // Live values have no event: a timer drives them, only while a remote is subscribed.
  const dmxTopic = (() => {
    let state = dmx(); let r = 1; const subs = new Set<() => void>(); let t: ReturnType<typeof setInterval> | null = null;
    const step = () => { const next = dmx(); if (JSON.stringify(next) !== JSON.stringify(state)) { state = next; r++; for (const s of [...subs]) s(); } };
    const src: StateSource<Record<string, string>> = {
      cap: "lighting.view", get: () => state, rev: () => r,
      subscribe: (cb) => { subs.add(cb); if (!t) t = setInterval(step, d.dmxMs ?? 80); return () => { subs.delete(cb); if (!subs.size && t) { clearInterval(t); t = null; } }; },
    };
    return src;
  })();

  // ── venue transfer ────────────────────────────────────────────────────────────
  const cache: { id: string; rev: string; bytes: Uint8Array }[] = [];
  const bytesOf = (id: string): { rev: string; bytes: Uint8Array } => {
    const j = d.stage.layoutJson(id); if (!j) throw new DistError("unknown", "That venue no longer exists");
    const rev = fnv(j); const hit = cache.find((c) => c.id === id && c.rev === rev); if (hit) return hit;
    const bytes = new TextEncoder().encode(j); cache.unshift({ id, rev, bytes }); cache.length = Math.min(cache.length, 3); return { rev, bytes };
  };
  interface Up { session: string; id: string; baseRev: string | null; bytes: number; chunks: (Uint8Array | undefined)[]; at: number }
  const ups = new Map<string, Up>(); let n = 0;
  const dropSession = (session: string) => { for (const [k, u] of ups) if (u.session === session) ups.delete(k); };
  const currentRev = (id: string): string | null => { const j = d.stage.layoutJson(id); return j ? fnv(j) : null; };

  const handlers: Handlers = {
    "stage.list": (() => ({ items: Object.entries(metas()).map(([id, m]) => ({ id, ...m })) })) as Handlers[string],
    "stage.info": ((i: LightingOps["stage.info"]["in"]) => { const { rev, bytes } = bytesOf(i.id); if (bytes.length > MAX_STAGE_BYTES) throw new DistError("too-large", "That venue is too large to sync"); return { rev, bytes: bytes.length, chunks: Math.ceil(bytes.length / STAGE_CHUNK_BYTES) }; }) as Handlers[string],
    "stage.chunk": ((i: LightingOps["stage.chunk"]["in"]) => {
      const { rev, bytes } = bytesOf(i.id); if (rev !== i.rev) throw new DistError("stale", "The venue changed; fetch it again");
      const s = i.index * STAGE_CHUNK_BYTES; if (s >= bytes.length) throw new DistError("invalid", "No such chunk");
      return { b64: b64(bytes.subarray(s, s + STAGE_CHUNK_BYTES)) };
    }) as Handlers[string],
    "stage.putBegin": ((i: LightingOps["stage.putBegin"]["in"], ctx) => {
      const session = ctx.caller.session;
      if ([...ups.values()].filter((u) => u.session === session).length >= MAX_STAGE_UPLOADS) throw new DistError("rate", "Too many venue uploads in progress");
      const cur = currentRev(i.id);
      if (cur !== null && i.baseRev !== cur) throw new DistError("stale", "The venue was changed on the master; fetch it before saving");
      if (cur === null && i.baseRev !== null) throw new DistError("stale", "The venue no longer exists on the master");
      const upload = `u${(++n).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      ups.set(upload, { session, id: i.id, baseRev: i.baseRev, bytes: i.bytes, chunks: new Array(i.chunks), at: Date.now() });
      ctx.onDisconnect(() => dropSession(session));
      return { upload };
    }) as Handlers[string],
    "stage.putChunk": ((i: LightingOps["stage.putChunk"]["in"], ctx) => {
      const u = ups.get(i.upload); if (!u || u.session !== ctx.caller.session) throw new DistError("unknown", "No such upload");
      if (i.index >= u.chunks.length) throw new DistError("invalid", "No such chunk");
      u.chunks[i.index] = unb64(i.b64); return { ok: true };
    }) as Handlers[string],
    "stage.putCommit": ((i: LightingOps["stage.putCommit"]["in"], ctx) => {
      const u = ups.get(i.upload); if (!u || u.session !== ctx.caller.session) throw new DistError("unknown", "No such upload");
      ups.delete(i.upload);
      if (u.chunks.some((c) => !c)) throw new DistError("invalid", "The venue upload is incomplete");
      const all = new Uint8Array(u.chunks.reduce((a, c) => a + c!.length, 0)); let o = 0; for (const c of u.chunks) { all.set(c!, o); o += c!.length; }
      if (all.length !== u.bytes) throw new DistError("invalid", "The venue upload is the wrong size");
      const cur = currentRev(u.id);
      if (cur !== null && u.baseRev !== cur) throw new DistError("stale", "The venue was changed on the master while you were saving");
      let raw: { id?: unknown };
      try { raw = JSON.parse(new TextDecoder().decode(all)); } catch { throw new DistError("invalid", "That is not a venue"); }
      if (raw?.id !== u.id) throw new DistError("invalid", "The venue id does not match");
      const placed = d.stage.ingestLayout(raw); if (!placed) throw new DistError("invalid", "That venue could not be read");
      d.log.info("lighting", `Virtual Stage venue "${placed.name}" updated from ${ctx.caller.name}`);
      return { id: placed.id, rev: currentRev(placed.id) ?? "00000000" };
    }) as Handlers[string],
    "stage.remove": ((i: LightingOps["stage.remove"]["in"], ctx) => {
      const cur = currentRev(i.id); if (cur === null) return { ok: true };
      if (cur !== i.baseRev) throw new DistError("stale", "The venue was changed on the master; it was not removed");
      if (!d.stage.remove(i.id)) throw new DistError("invalid", "The master must keep at least one venue");
      d.log.info("lighting", `Virtual Stage venue removed by ${ctx.caller.name}`);
      return { ok: true };
    }) as Handlers[string],
  };
  return { handlers, topics: { lighting: statusTopic, stage: stageTopic, dmx: dmxTopic } };
}
