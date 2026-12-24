/**
 * WP3 operation registry for the live tier. Every operation a Desktop Remote can run against the master's decks,
 * mixer, FX and Auto DJ is declared here with a validator, a capability and an idempotency / confirmation policy.
 * Nothing outside this file (and the data-tier definitions in slice.ts) is reachable over the network.
 */
import { FX_TYPES } from "../../core/engine/DJEngine";
import { isFiniteNumber, type LibraryPage, type LibraryQuery } from "../../remote/protocol";
import { DistError, type Parsed } from "../contracts";
import { OperationRegistry } from "../registry";
import { definePlaylistOps, type PlaylistRow } from "../slice";
import type { OpMap } from "../service";
import { deskBusRule } from "./rules";
import { defineLibraryOps, type LibraryOps } from "../library/ops";
import { defineAudioOps, type AudioOps } from "../audio/ops";
import { defineMidiOps, type MidiOps } from "../midi/ops";
import { defineLightingOps, type LightingOps } from "../lighting/ops";
import { defineShowOps, type ShowOps } from "../shows/ops";

export const WAVE_CHUNK_BYTES = 24 * 1024;

export type AutoDjVerb = "start" | "restart" | "pause" | "resume" | "stop" | "skip" | "queue.remove" | "queue.move" | "queue.playNext";
export const AUTODJ_VERBS: readonly AutoDjVerb[] = ["start", "restart", "pause", "resume", "stop", "skip", "queue.remove", "queue.move", "queue.playNext"];
export type AutoDjFlag = "shuffle" | "keyAware" | "repeat";

export interface LiveOps extends OpMap {
  "bus.send": { in: { action: string; value: number }; out: { handled: boolean } };
  "deck.load": { in: { deck: number; track: string }; out: { loading: boolean } };
  "deck.setBeatJump": { in: { deck: number; beats: number }; out: { beats: number } };
  "fx.setSlotType": { in: { unit: number; slot: number; type: string }; out: { type: string } };
  "scratch.step": { in: { deck: number; phase: "begin" | "move" | "end"; s?: number }; out: { active: boolean } };
  "autodj.do": { in: { verb: AutoDjVerb; playlist?: string; index?: number; to?: number; expect?: string }; out: { ok: true } };
  "autodj.set": { in: { flag: AutoDjFlag; value: boolean }; out: { value: boolean } };
  "workspace.setDeckMode": { in: { mode: 2 | 4 }; out: { mode: 2 | 4 } };
  "library.find": { in: { q?: string; sort?: LibraryQuery["sort"]; dir?: "asc" | "desc"; offset?: number; limit?: number }; out: LibraryPage };
  "wave.info": { in: { deck: number }; out: { rev: string | null; bytes: number; chunks: number; track: string | null } };
  "wave.chunk": { in: { deck: number; rev: string; index: number }; out: { b64: string } };
}
export interface DesktopOps extends LiveOps, LibraryOps, AudioOps, MidiOps, LightingOps, ShowOps {
  "playlists.list": { in: Record<string, never>; out: { rev: number; items: PlaylistRow[] } };
  "playlists.rename": { in: { id: string; name: string }; out: { rev: number } };
}

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
const deckIx = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function createDesktopRegistry(): OperationRegistry {
  const reg = new OperationRegistry()
    .define<{ action: string; value: number }>({
      id: "bus.send", kind: "command", idempotent: false, cap: null,
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (typeof o.action !== "string" || o.action.length > 64 || !/^[a-z0-9.]+$/.test(o.action)) return fail("bad action");
        if (!isFiniteNumber(o.value) || o.value < 0 || o.value > 1) return fail("value out of range");
        return { ok: true, value: { action: o.action, value: o.value } };
      },
      resolve(input, env) {
        const r = deskBusRule(input.action, env.deckCount);
        return r ? { cap: r.cap, confirm: r.confirm, momentary: r.momentary, coalesceKey: r.kind === "absolute" ? input.action : undefined } : null;
      },
    })
    .define<{ deck: number; track: string }>({
      id: "deck.load", kind: "command", idempotent: false, cap: "library.load",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (!deckIx(o.deck)) return fail("bad deck");
        if (typeof o.track !== "string" || !ID.test(o.track)) return fail("bad track id");
        return { ok: true, value: { deck: o.deck, track: o.track } };
      },
    })
    .define<{ deck: number; beats: number }>({
      id: "deck.setBeatJump", kind: "command", idempotent: true, cap: "decks",
      parse(raw) {
        const o = obj(raw); if (!o || !deckIx(o.deck)) return fail("bad deck");
        if (!isFiniteNumber(o.beats) || o.beats < 0.125 || o.beats > 64) return fail("beats out of range");
        return { ok: true, value: { deck: o.deck, beats: o.beats } };
      },
    })
    .define<{ unit: number; slot: number; type: string }>({
      id: "fx.setSlotType", kind: "command", idempotent: true, cap: "mixer",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (o.unit !== 0 && o.unit !== 1) return fail("bad FX unit");
        if (!Number.isInteger(o.slot) || (o.slot as number) < 0 || (o.slot as number) > 2) return fail("bad FX slot");
        if (typeof o.type !== "string" || !(FX_TYPES as string[]).includes(o.type)) return fail("unknown effect");
        return { ok: true, value: { unit: o.unit, slot: o.slot as number, type: o.type } };
      },
    })
    .define<{ deck: number; phase: "begin" | "move" | "end"; s?: number }>({
      id: "scratch.step", kind: "command", idempotent: false, cap: "decks",
      parse(raw) {
        const o = obj(raw); if (!o || !deckIx(o.deck)) return fail("bad deck");
        if (o.phase !== "begin" && o.phase !== "move" && o.phase !== "end") return fail("bad phase");
        if (o.s !== undefined && (!isFiniteNumber(o.s) || Math.abs(o.s) > 2)) return fail("scratch step too large");
        return { ok: true, value: { deck: o.deck, phase: o.phase, ...(o.s === undefined ? {} : { s: o.s }) } };
      },
    })
    .define<LiveOps["autodj.do"]["in"]>({
      id: "autodj.do", kind: "command", idempotent: false, cap: null,
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (typeof o.verb !== "string" || !(AUTODJ_VERBS as readonly string[]).includes(o.verb)) return fail("unknown Auto DJ verb");
        if (o.playlist !== undefined && (typeof o.playlist !== "string" || o.playlist.length > 80)) return fail("bad playlist");
        if (o.index !== undefined && (!Number.isInteger(o.index) || (o.index as number) < 0 || (o.index as number) > 5000)) return fail("bad index");
        if (o.to !== undefined && (!Number.isInteger(o.to) || (o.to as number) < 0 || (o.to as number) > 5000)) return fail("bad position");
        if (o.expect !== undefined && (typeof o.expect !== "string" || !ID.test(o.expect))) return fail("bad expectation");
        return { ok: true, value: { verb: o.verb as AutoDjVerb, ...(o.playlist === undefined ? {} : { playlist: o.playlist as string }), ...(o.index === undefined ? {} : { index: o.index as number }), ...(o.to === undefined ? {} : { to: o.to as number }), ...(o.expect === undefined ? {} : { expect: o.expect as string }) } };
      },
      resolve: (input) => ({ cap: "autodj.control", confirm: input.verb === "stop" }),
    })
    .define<{ flag: AutoDjFlag; value: boolean }>({
      id: "autodj.set", kind: "command", idempotent: true, cap: "autodj.control",
      parse(raw) {
        const o = obj(raw); if (!o) return fail("expected an object");
        if (o.flag !== "shuffle" && o.flag !== "keyAware" && o.flag !== "repeat") return fail("unknown Auto DJ setting");
        if (typeof o.value !== "boolean") return fail("expected true or false");
        return { ok: true, value: { flag: o.flag, value: o.value } };
      },
    })
    .define<{ mode: 2 | 4 }>({
      id: "workspace.setDeckMode", kind: "command", idempotent: true, cap: "decks", confirm: true,
      parse(raw) { const o = obj(raw); return o && (o.mode === 2 || o.mode === 4) ? { ok: true, value: { mode: o.mode } } : fail("mode must be 2 or 4"); },
    })
    .define<LiveOps["library.find"]["in"]>({
      id: "library.find", kind: "query", idempotent: true, cap: "library.browse",
      parse(raw) {
        const o = obj(raw) ?? {};
        if (o.q !== undefined && (typeof o.q !== "string" || o.q.length > 80)) return fail("bad search text");
        if (o.sort !== undefined && !["title", "artist", "bpm", "added", "year"].includes(o.sort as string)) return fail("bad sort");
        if (o.dir !== undefined && o.dir !== "asc" && o.dir !== "desc") return fail("bad direction");
        if (o.offset !== undefined && (!Number.isInteger(o.offset) || (o.offset as number) < 0 || (o.offset as number) > 1_000_000)) return fail("bad offset");
        if (o.limit !== undefined && (!Number.isInteger(o.limit) || (o.limit as number) < 1 || (o.limit as number) > 50)) return fail("limit must be 1 to 50");
        return { ok: true, value: { ...(o.q === undefined ? {} : { q: o.q as string }), ...(o.sort === undefined ? {} : { sort: o.sort as LibraryQuery["sort"] }), ...(o.dir === undefined ? {} : { dir: o.dir as "asc" | "desc" }), ...(o.offset === undefined ? {} : { offset: o.offset as number }), ...(o.limit === undefined ? {} : { limit: o.limit as number }) } };
      },
    })
    .define<{ deck: number }>({
      id: "wave.info", kind: "query", idempotent: true, cap: "view",
      parse(raw) { const o = obj(raw); return o && deckIx(o.deck) ? { ok: true, value: { deck: o.deck } } : fail("bad deck"); },
    })
    .define<{ deck: number; rev: string; index: number }>({
      id: "wave.chunk", kind: "query", idempotent: true, cap: "view",
      parse(raw) {
        const o = obj(raw); if (!o || !deckIx(o.deck)) return fail("bad deck");
        if (typeof o.rev !== "string" || !/^[0-9a-f]{8}$/.test(o.rev)) return fail("bad revision");
        if (!Number.isInteger(o.index) || (o.index as number) < 0 || (o.index as number) > 4096) return fail("bad chunk index");
        return { ok: true, value: { deck: o.deck, rev: o.rev, index: o.index as number } };
      },
    });
  return defineShowOps(defineLightingOps(defineMidiOps(defineAudioOps(defineLibraryOps(definePlaylistOps(reg))))));
}

/** Thrown by handlers for refusals that are the master's policy rather than a malformed request. */
export const refuse = (message: string) => new DistError("unavailable", message);
