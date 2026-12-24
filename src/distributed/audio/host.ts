/**
 * WP5 master side. Binds the audio operations to the existing RemoteAudioHost (streams) and to a bounded file reader (preview).
 * Everything is best-effort and isolated: a failure here answers the caller with an error and can never reach the master's
 * playback, because the streaming path is a tap off the engine's mix, not part of it.
 */
import type { LibraryStore } from "../../library/LibraryStore";
import type { RemoteAudioHost } from "../../remote/RemoteAudioHost";
import type { AudioPerm, AudioServerMsg } from "../../remote/audio";
import { allowedSources } from "../../remote/audio";
import type { TrackIdIndex } from "../../remote/trackIds";
import { DistError } from "../contracts";
import type { Handlers } from "../service";
import { MAX_PREVIEW_BYTES, PREVIEW_CHUNK_BYTES, type AudioOps, type AudioStatus, type DesktopSource, type StreamId } from "./ops";

export interface AudioDeps {
  audioHost: Pick<RemoteAudioHost, "onDesktopMessage" | "desktopLast" | "desktopGone" | "desktopEnabledNow" | "supportsCue" | "getView">;
  library: Pick<LibraryStore, "getByRef" | "getState">;
  ids: TrackIdIndex;
  hostName: () => string;
  /** Reads a local track's file. Only ever called for library tracks of source "local". */
  readBytes(ref: string): Promise<Uint8Array>;
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
}

function fnv(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  h ^= bytes.length; h = Math.imul(h, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}
function b64(bytes: Uint8Array): string { let t = ""; for (let i = 0; i < bytes.length; i += 8192) t += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(t); }

export const permForRole = (role: string): AudioPerm => (role === "operator" ? "all" : role === "observer" ? "master" : "off");
const clientId = (session: string, stream: StreamId) => `d:${session}:${stream}`;

export function audioHandlers(d: AudioDeps): Handlers {
  // Two recently previewed files stay in memory so a download does not re-read the disk for every chunk.
  const cache: { ref: string; bytes: Uint8Array; rev: string }[] = [];
  const load = async (id: string) => {
    const ref = d.ids.refFor(id); const t = ref ? d.library.getByRef(ref) : null;
    if (!ref || !t) throw new DistError("unknown", "That track is no longer in the master's library");
    if (t.source !== "local") throw new DistError("unavailable", "Only files in the master's own library can be previewed");
    const hit = cache.find((c) => c.ref === ref); if (hit) return { ...hit, t };
    let bytes: Uint8Array;
    try { bytes = await d.readBytes(ref); } catch { throw new DistError("unavailable", "The master could not read that file"); }
    if (bytes.length > MAX_PREVIEW_BYTES) throw new DistError("too-large", `That file is larger than the ${Math.round(MAX_PREVIEW_BYTES / 1048576)} MB preview limit`);
    const entry = { ref, bytes, rev: fnv(bytes) }; cache.unshift(entry); cache.length = Math.min(cache.length, 2);
    return { ...entry, t };
  };
  return {
    "audio.signal": (async (input: AudioOps["audio.signal"]["in"], ctx) => {
      const perm = permForRole(ctx.caller.role);
      const id = clientId(ctx.caller.session, input.stream);
      if (input.msg.op === "offer") ctx.onDisconnect(() => d.audioHost.desktopGone(`d:${ctx.caller.session}:`));
      let replies: AudioServerMsg[] = [];
      try { replies = await d.audioHost.onDesktopMessage(id, ctx.caller.name, perm, input.msg); }
      catch (e) { d.log.warn("remote-audio", `Monitoring request failed: ${String((e as Error)?.message ?? e)}`); replies = [{ op: "error", code: "failed", reason: "The master could not start the stream" }]; }
      return { replies };
    }) as Handlers[string],

    "audio.status": ((_i, ctx) => {
      const view = d.audioHost.getView(); const perm = permForRole(ctx.caller.role);
      const cue = d.audioHost.supportsCue();
      const sources = allowedSources(perm, 0).filter((s): s is DesktopSource => (s === "master" || s === "cue") && (s !== "cue" || cue));
      const streams = (["m", "c"] as StreamId[]).flatMap((stream) => { const l = d.audioHost.getView().listeners.find((x) => x.client === clientId(ctx.caller.session, stream)); return l ? [{ stream, source: l.source, quality: l.quality, status: l.status, muted: l.muted, bitrate: l.bitrate, kbps: l.kbps, since: l.since }] : []; });
      const last: AudioStatus["last"] = {}; for (const s of ["m", "c"] as StreamId[]) { const m = d.audioHost.desktopLast(clientId(ctx.caller.session, s)); if (m) last[s] = m; }
      const out: AudioStatus = { enabled: d.audioHost.desktopEnabledNow(), perm, sources, mode: view.settings.mode, hostMuted: view.hostMuted, hostName: d.hostName(), maxStreams: 2, defaultQuality: view.settings.quality, streams, last };
      return out;
    }) as Handlers[string],

    "preview.info": (async (input: AudioOps["preview.info"]["in"]) => {
      const { bytes, rev, t } = await load(input.track);
      const ext = (/\.([A-Za-z0-9]{2,5})$/.exec(d.ids.refFor(input.track) ?? "")?.[1] ?? "bin").toLowerCase();
      return { rev, bytes: bytes.length, chunks: Math.ceil(bytes.length / PREVIEW_CHUNK_BYTES), ext, title: (t.title ?? "").slice(0, 120) };
    }) as Handlers[string],
    "preview.chunk": (async (input: AudioOps["preview.chunk"]["in"]) => {
      const { bytes, rev } = await load(input.track);
      if (rev !== input.rev) throw new DistError("stale", "The file changed; start the preview again");
      const start = input.index * PREVIEW_CHUNK_BYTES;
      if (start >= bytes.length) throw new DistError("invalid", "No such chunk");
      return { b64: b64(bytes.subarray(start, start + PREVIEW_CHUNK_BYTES)) };
    }) as Handlers[string],
  };
}
