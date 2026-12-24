/**
 * WP5 operations: remote audio monitoring and local track preview.
 *
 * Monitoring reuses the master's existing WebRTC audio stream (src/remote/RemoteAudioHost.ts): the master taps its own mix
 * (master or headphone-cue bus), encodes it with Opus and sends it to the one remote that asked; nothing here generates or
 * outputs programme audio on the master, and a failing stream only closes that stream. Signalling is carried by these
 * ordinary registered operations instead of a second channel.
 *
 * Preview never touches the master's decks or output: the remote downloads the *file* (bounded, chunked, checksummed) and
 * decodes and plays it entirely on its own computer.
 */
import { parseAudioMsg, type AudioClientMsg, type AudioMode, type AudioPerm, type AudioQuality, type AudioServerMsg, type AudioSource } from "../../remote/audio";
import type { Parsed } from "../contracts";
import type { OperationRegistry } from "../registry";
import type { OpMap } from "../service";

export const PREVIEW_CHUNK_BYTES = 36 * 1024;
export const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
export type StreamId = "m" | "c";
export type DesktopSource = "master" | "cue";

export interface AudioStreamView { stream: StreamId; source: AudioSource; quality: AudioQuality; status: string; muted: boolean; bitrate: number; kbps: number; since: number }
export interface AudioStatus {
  enabled: boolean; perm: AudioPerm; sources: DesktopSource[]; mode: AudioMode; hostMuted: boolean; hostName: string; maxStreams: number; defaultQuality: AudioQuality;
  streams: AudioStreamView[]; last: Partial<Record<StreamId, AudioServerMsg>>;
}

export interface AudioOps extends OpMap {
  "audio.signal": { in: { stream: StreamId; msg: AudioClientMsg }; out: { replies: AudioServerMsg[] } };
  "audio.status": { in: Record<string, never>; out: AudioStatus };
  "preview.info": { in: { track: string }; out: { rev: string; bytes: number; chunks: number; ext: string; title: string } };
  "preview.chunk": { in: { track: string; rev: string; index: number }; out: { b64: string } };
}

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
const TRACK_ID = /^[a-z0-9]{8,24}$/;

export function defineAudioOps(reg: OperationRegistry): OperationRegistry {
  return reg
    .define<AudioOps["audio.signal"]["in"]>({
      // An offer starts or replaces a stream; it is never repeated automatically (the remote decides when to reconnect).
      id: "audio.signal", kind: "command", idempotent: false, cap: "audio.monitor",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (o.stream !== "m" && o.stream !== "c") return fail("bad stream");
        const m = parseAudioMsg(o.msg);
        if (!m.ok) return fail(m.reason);
        // Decks are never offered to a Desktop Remote: it hears the programme (master) or the cue mix, nothing else.
        if ((m.value.op === "offer" || m.value.op === "set") && m.value.source !== undefined && m.value.source !== "master" && m.value.source !== "cue") return fail("only the master or cue mix can be monitored");
        return { ok: true, value: { stream: o.stream, msg: m.value } };
      },
    })
    .define<Record<string, never>>({ id: "audio.status", kind: "query", idempotent: true, cap: "audio.monitor", parse: (raw) => (raw === undefined || obj(raw) ? { ok: true, value: {} } : fail("expected an object")) })
    .define<{ track: string }>({ id: "preview.info", kind: "query", idempotent: true, cap: "audio.monitor", parse(raw) { const o = obj(raw); return o && typeof o.track === "string" && TRACK_ID.test(o.track) ? { ok: true, value: { track: o.track } } : fail("bad track id"); } })
    .define<{ track: string; rev: string; index: number }>({
      id: "preview.chunk", kind: "query", idempotent: true, cap: "audio.monitor",
      parse(raw) {
        const o = obj(raw); if (!o || typeof o.track !== "string" || !TRACK_ID.test(o.track)) return fail("bad track id");
        if (typeof o.rev !== "string" || !/^[0-9a-f]{8}$/.test(o.rev)) return fail("bad revision");
        if (!Number.isInteger(o.index) || (o.index as number) < 0 || (o.index as number) > Math.ceil(MAX_PREVIEW_BYTES / PREVIEW_CHUNK_BYTES)) return fail("bad chunk index");
        return { ok: true, value: { track: o.track, rev: o.rev, index: o.index as number } };
      },
    });
}
