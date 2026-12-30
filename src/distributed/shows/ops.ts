/**
 * WP7B operations: revisioned show-design documents.
 *
 * A "document" is JSON design data: the Show Studio (shows, patterns, chains), the lighting libraries (colours, palettes,
 * scenes, effect and position presets, groups, music-sync settings) and the Laser Studio creative documents (effects,
 * shows, saved virtual previews, pattern catalogue). Keys are an allow-list, never a path:
 *   lighting:shows | lighting:library | laser:<kind>:<id>   (kind = lasereffect | lasershow | laserpreview | laserpattern)
 *
 * Deliberately NOT reachable: universes / network outputs, the patch, safety settings, arming, laser profiles and laser
 * verification records, movement calibration, DJ-lighting integration triggers. Editing a document never starts output.
 */
import type { Parsed } from "../contracts";
import type { OperationRegistry } from "../registry";
import type { OpMap } from "../service";

export const DOC_CHUNK_BYTES = 36 * 1024;
export const MAX_DOC_BYTES = 4 * 1024 * 1024;
export const MAX_DOC_UPLOADS = 3;
export const LASER_DOC_KINDS = ["lasereffect", "lasershow", "laserpreview", "laserpattern"] as const;
export type LaserDocKind = (typeof LASER_DOC_KINDS)[number];

export interface DocMeta { key: string; title: string; rev: string; bytes: number; updatedAt: number }

export interface ShowOps extends OpMap {
  "doc.list": { in: Record<string, never>; out: { items: DocMeta[] } };
  "doc.info": { in: { key: string }; out: { rev: string; bytes: number; chunks: number } };
  "doc.chunk": { in: { key: string; rev: string; index: number }; out: { b64: string } };
  "doc.putBegin": { in: { key: string; baseRev: string | null; bytes: number; chunks: number }; out: { upload: string } };
  "doc.putChunk": { in: { upload: string; index: number; b64: string }; out: { ok: boolean } };
  "doc.putCommit": { in: { upload: string }; out: { key: string; rev: string } };
  "doc.remove": { in: { key: string; baseRev: string }; out: { ok: boolean } };
}

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
export const DOC_KEY = /^(lighting:(shows|library)|laser:(lasereffect|lasershow|laserpreview|laserpattern):[A-Za-z0-9._-]{1,64})$/;
const REV = /^[0-9a-f]{8}$/;
const UP = /^u[a-z0-9]{6,20}$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const intIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

export function defineShowOps(reg: OperationRegistry): OperationRegistry {
  const key = (o: Record<string, unknown>) => typeof o.key === "string" && DOC_KEY.test(o.key);
  return reg
    .define<Record<string, never>>({ id: "doc.list", kind: "query", idempotent: true, cap: "shows.view", parse: (raw) => (raw === undefined || obj(raw) ? { ok: true, value: {} } : fail("expected an object")) })
    .define<{ key: string }>({ id: "doc.info", kind: "query", idempotent: true, cap: "shows.view", parse(raw) { const o = obj(raw); return o && key(o) ? { ok: true, value: { key: o.key as string } } : fail("bad document key"); } })
    .define<{ key: string; rev: string; index: number }>({
      id: "doc.chunk", kind: "query", idempotent: true, cap: "shows.view",
      parse(raw) { const o = obj(raw); if (!o || !key(o)) return fail("bad document key"); if (typeof o.rev !== "string" || !REV.test(o.rev)) return fail("bad revision"); if (!intIn(o.index, 0, 1 << 12)) return fail("bad index"); return { ok: true, value: { key: o.key as string, rev: o.rev, index: o.index as number } }; },
    })
    .define<ShowOps["doc.putBegin"]["in"]>({
      id: "doc.putBegin", kind: "command", idempotent: false, cap: "shows.edit",
      parse(raw) {
        const o = obj(raw); if (!o || !key(o)) return fail("bad document key");
        if (o.baseRev !== null && (typeof o.baseRev !== "string" || !REV.test(o.baseRev))) return fail("bad revision");
        if (!intIn(o.bytes, 2, MAX_DOC_BYTES)) return fail("bad size"); if (!intIn(o.chunks, 1, Math.ceil(MAX_DOC_BYTES / DOC_CHUNK_BYTES))) return fail("bad chunk count");
        if (Math.ceil((o.bytes as number) / DOC_CHUNK_BYTES) !== o.chunks) return fail("size and chunk count disagree");
        return { ok: true, value: { key: o.key as string, baseRev: o.baseRev as string | null, bytes: o.bytes as number, chunks: o.chunks as number } };
      },
    })
    .define<ShowOps["doc.putChunk"]["in"]>({
      id: "doc.putChunk", kind: "command", idempotent: true, cap: "shows.edit",
      parse(raw) { const o = obj(raw); if (!o || typeof o.upload !== "string" || !UP.test(o.upload)) return fail("bad upload id"); if (!intIn(o.index, 0, 1 << 12)) return fail("bad index"); if (typeof o.b64 !== "string" || o.b64.length > Math.ceil(DOC_CHUNK_BYTES / 3) * 4 + 4 || !B64.test(o.b64)) return fail("bad chunk"); return { ok: true, value: { upload: o.upload, index: o.index as number, b64: o.b64 } }; },
    })
    .define<{ upload: string }>({ id: "doc.putCommit", kind: "command", idempotent: false, cap: "shows.edit", parse(raw) { const o = obj(raw); return o && typeof o.upload === "string" && UP.test(o.upload) ? { ok: true, value: { upload: o.upload } } : fail("bad upload id"); } })
    .define<{ key: string; baseRev: string }>({ id: "doc.remove", kind: "command", idempotent: false, cap: "shows.edit", confirm: true, parse(raw) { const o = obj(raw); return o && key(o) && typeof o.baseRev === "string" && REV.test(o.baseRev) ? { ok: true, value: { key: o.key as string, baseRev: o.baseRev } } : fail("bad request"); } });
}
