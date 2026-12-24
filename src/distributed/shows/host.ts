/**
 * WP7B master side: serves and accepts show-design documents (see ops.ts for the allow-list and what is excluded).
 *
 * Every write is re-validated by the master's own sanitisers (the same ones used when a saved setup is loaded), so a remote
 * can never store anything the master would not accept from disk. Writing a document does not arm, start or transmit
 * anything; reactive (music-sync) mode is forced off exactly as it is after a restart.
 */
import { DistError } from "../contracts";
import type { Handlers } from "../service";
import { fnv } from "../lighting/hash";
import type { LightingConfig } from "../../lighting/LightingService";
import { migratePerformance } from "../../lighting/LightingService";
import { sanitiseStudio } from "../../lighting/show/model";
import { defaultShowStudioConfig } from "../../lighting/show/types";
import type { Doc, DocStore } from "../../setstudio/DocStore";
import { DOC_CHUNK_BYTES, LASER_DOC_KINDS, MAX_DOC_BYTES, MAX_DOC_UPLOADS, type DocMeta, type LaserDocKind, type ShowOps } from "./ops";

const b64 = (bytes: Uint8Array): string => { let t = ""; for (let i = 0; i < bytes.length; i += 8192) t += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(t); };
const unb64 = (s: string): Uint8Array => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

/** The library sections a Desktop Remote may edit. Everything else in the performance config stays master-only. */
export const LIBRARY_KEYS = ["groups", "colours", "palettes", "scenes", "effectPresets", "positionPresets", "intelligence"] as const;

export interface ShowsHostDeps {
  lighting: { getConfig(): LightingConfig; patchPerformance(patch: Partial<LightingConfig["performance"]>): void };
  laser: Record<LaserDocKind, Pick<DocStore<Doc & Record<string, unknown>>, "all" | "get" | "ingest" | "remove">>;
  log: { info(s: string, m: string): void; warn(s: string, m: string): void };
}

export function showsHost(d: ShowsHostDeps): { handlers: Handlers } {
  const perf = () => d.lighting.getConfig().performance;
  const libraryJson = (): string => { const p = perf() as unknown as Record<string, unknown>; const o: Record<string, unknown> = {}; for (const k of LIBRARY_KEYS) if (p[k] !== undefined) o[k] = p[k]; return JSON.stringify(o); };
  const showsJson = (): string => JSON.stringify(perf().shows ?? defaultShowStudioConfig());
  const titleOf = (doc: Record<string, unknown>) => String(doc.name ?? doc.title ?? doc.id ?? "").slice(0, 80);
  const laserParts = (key: string): { kind: LaserDocKind; id: string } | null => { const m = /^laser:([a-z]+):(.+)$/.exec(key); return m && (LASER_DOC_KINDS as readonly string[]).includes(m[1]) ? { kind: m[1] as LaserDocKind, id: m[2] } : null; };

  const read = (key: string): string | null => {
    if (key === "lighting:shows") return showsJson();
    if (key === "lighting:library") return libraryJson();
    const l = laserParts(key); const doc = l && d.laser[l.kind].get(l.id);
    return doc ? JSON.stringify(doc) : null;
  };
  const metas = (): DocMeta[] => {
    const out: DocMeta[] = [];
    const add = (key: string, title: string, json: string, updatedAt: number) => out.push({ key, title, rev: fnv(json), bytes: json.length, updatedAt });
    add("lighting:shows", "Lighting shows, patterns and chains", showsJson(), 0);
    add("lighting:library", "Lighting colours, palettes, scenes, presets and music-sync", libraryJson(), 0);
    for (const kind of LASER_DOC_KINDS) for (const doc of d.laser[kind].all()) add(`laser:${kind}:${doc.id}`, titleOf(doc), JSON.stringify(doc), Number(doc.updatedAt) || 0);
    return out;
  };

  const write = (key: string, raw: unknown): void => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new DistError("invalid", "That is not a document");
    if (key === "lighting:shows") { d.lighting.patchPerformance({ shows: sanitiseStudio(raw) }); return; }
    if (key === "lighting:library") {
      // Re-run the master's own loader over (current config + the picked library sections) and apply only those sections back.
      const clean = migratePerformance({ ...perf(), ...Object.fromEntries(LIBRARY_KEYS.filter((k) => (raw as Record<string, unknown>)[k] !== undefined).map((k) => [k, (raw as Record<string, unknown>)[k]])) }) as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const k of LIBRARY_KEYS) if ((raw as Record<string, unknown>)[k] !== undefined) patch[k] = clean[k];
      d.lighting.patchPerformance(patch as Partial<LightingConfig["performance"]>);
      return;
    }
    const l = laserParts(key); if (!l) throw new DistError("invalid", "Unknown document");
    if ((raw as { id?: unknown }).id !== l.id) throw new DistError("invalid", "The document id does not match its key");
    try { d.laser[l.kind].ingest(raw); } catch { throw new DistError("invalid", "That document could not be read"); }
  };

  const cache: { key: string; rev: string; bytes: Uint8Array }[] = [];
  const bytesOf = (key: string): { rev: string; bytes: Uint8Array } => {
    const j = read(key); if (j === null) throw new DistError("unknown", "That document no longer exists");
    const rev = fnv(j); const hit = cache.find((c) => c.key === key && c.rev === rev); if (hit) return hit;
    const bytes = new TextEncoder().encode(j); cache.unshift({ key, rev, bytes }); cache.length = Math.min(cache.length, 4); return { rev, bytes };
  };
  const currentRev = (key: string): string | null => { const j = read(key); return j === null ? null : fnv(j); };

  interface Up { session: string; key: string; baseRev: string | null; bytes: number; chunks: (Uint8Array | undefined)[] }
  const ups = new Map<string, Up>(); let n = 0;
  const dropSession = (session: string) => { for (const [k, u] of ups) if (u.session === session) ups.delete(k); };
  // Singleton documents always exist; "no base" is only valid for a laser document that does not exist yet.
  const exists = (key: string) => currentRev(key) !== null;

  const handlers: Handlers = {
    "doc.list": (() => ({ items: metas() })) as Handlers[string],
    "doc.info": ((i: ShowOps["doc.info"]["in"]) => { const { rev, bytes } = bytesOf(i.key); if (bytes.length > MAX_DOC_BYTES) throw new DistError("too-large", "That document is too large to sync"); return { rev, bytes: bytes.length, chunks: Math.ceil(bytes.length / DOC_CHUNK_BYTES) }; }) as Handlers[string],
    "doc.chunk": ((i: ShowOps["doc.chunk"]["in"]) => {
      const { rev, bytes } = bytesOf(i.key); if (rev !== i.rev) throw new DistError("stale", "The document changed; fetch it again");
      const s = i.index * DOC_CHUNK_BYTES; if (s >= bytes.length) throw new DistError("invalid", "No such chunk");
      return { b64: b64(bytes.subarray(s, s + DOC_CHUNK_BYTES)) };
    }) as Handlers[string],
    "doc.putBegin": ((i: ShowOps["doc.putBegin"]["in"], ctx) => {
      const session = ctx.caller.session;
      if ([...ups.values()].filter((u) => u.session === session).length >= MAX_DOC_UPLOADS) throw new DistError("rate", "Too many uploads in progress");
      const cur = currentRev(i.key);
      if (cur !== null && i.baseRev !== cur) throw new DistError("stale", "The document was changed on the master; fetch it before saving");
      if (cur === null && i.baseRev !== null) throw new DistError("stale", "The document no longer exists on the master");
      const upload = `u${(++n).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      ups.set(upload, { session, key: i.key, baseRev: i.baseRev, bytes: i.bytes, chunks: new Array(i.chunks) });
      ctx.onDisconnect(() => dropSession(session));
      return { upload };
    }) as Handlers[string],
    "doc.putChunk": ((i: ShowOps["doc.putChunk"]["in"], ctx) => {
      const u = ups.get(i.upload); if (!u || u.session !== ctx.caller.session) throw new DistError("unknown", "No such upload");
      if (i.index >= u.chunks.length) throw new DistError("invalid", "No such chunk");
      u.chunks[i.index] = unb64(i.b64); return { ok: true };
    }) as Handlers[string],
    "doc.putCommit": ((i: ShowOps["doc.putCommit"]["in"], ctx) => {
      const u = ups.get(i.upload); if (!u || u.session !== ctx.caller.session) throw new DistError("unknown", "No such upload");
      ups.delete(i.upload);
      if (u.chunks.some((c) => !c)) throw new DistError("invalid", "The upload is incomplete");
      const all = new Uint8Array(u.chunks.reduce((a, c) => a + c!.length, 0)); let o = 0; for (const c of u.chunks) { all.set(c!, o); o += c!.length; }
      if (all.length !== u.bytes) throw new DistError("invalid", "The upload is the wrong size");
      const cur = currentRev(u.key);
      if (cur !== null && u.baseRev !== cur) throw new DistError("stale", "The document was changed on the master while you were saving");
      let raw: unknown; try { raw = JSON.parse(new TextDecoder().decode(all)); } catch { throw new DistError("invalid", "That is not a document"); }
      write(u.key, raw);
      d.log.info("shows", `Document ${u.key} updated from ${ctx.caller.name}`);
      return { key: u.key, rev: currentRev(u.key) ?? "00000000" };
    }) as Handlers[string],
    "doc.remove": ((i: ShowOps["doc.remove"]["in"], ctx) => {
      const l = laserParts(i.key); if (!l) throw new DistError("forbidden", "Only laser creative documents can be removed remotely");
      if (!exists(i.key)) return { ok: true };
      if (currentRev(i.key) !== i.baseRev) throw new DistError("stale", "The document was changed on the master; it was not removed");
      void d.laser[l.kind].remove(l.id);
      d.log.info("shows", `Document ${i.key} removed by ${ctx.caller.name}`);
      return { ok: true };
    }) as Handlers[string],
  };
  return { handlers };
}
