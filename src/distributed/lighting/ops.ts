/**
 * WP7A operations: read-only lighting status / patch / live DMX values (for local rendering and safety display) and
 * two-way synchronisation of Virtual Stage venues (design data only).
 *
 * Nothing here can arm, disarm, blackout, transmit or change a patch: those stay on the master. There is deliberately no
 * operation in this file whose name or effect touches physical output (the registry also refuses any such id).
 */
import type { Parsed } from "../contracts";
import type { OperationRegistry } from "../registry";
import type { OpMap } from "../service";
import type { PatchedFixture, FixtureDef } from "../../lighting/fixtures";

export const STAGE_CHUNK_BYTES = 36 * 1024;
export const MAX_STAGE_BYTES = 12 * 1024 * 1024;
export const MAX_STAGE_UPLOADS = 2;

export interface StageMeta { name: string; rev: string; bytes: number; updatedAt: number }
export interface LightingStatusWire {
  armed: boolean; blackout: boolean; frozen: boolean; master: number; exitBehaviour: string;
  /** Per universe: only the link state (never addresses, ports or device names). */
  universes: { output: string }[]; notice: string | null; fixtures: PatchedFixture[]; customDefs: FixtureDef[];
  /** Physical outputs are armed and controlled on the master only; a Desktop Remote can never change this. */
  controlledBy: "master";
}

export interface LightingOps extends OpMap {
  "stage.list": { in: Record<string, never>; out: { items: (StageMeta & { id: string })[] } };
  "stage.info": { in: { id: string }; out: { rev: string; bytes: number; chunks: number } };
  "stage.chunk": { in: { id: string; rev: string; index: number }; out: { b64: string } };
  "stage.putBegin": { in: { id: string; baseRev: string | null; bytes: number; chunks: number }; out: { upload: string } };
  "stage.putChunk": { in: { upload: string; index: number; b64: string }; out: { ok: boolean } };
  "stage.putCommit": { in: { upload: string }; out: { id: string; rev: string } };
  "stage.remove": { in: { id: string; baseRev: string }; out: { ok: boolean } };
}

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const fail = <T>(reason: string): Parsed<T> => ({ ok: false, reason });
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const REV = /^[0-9a-f]{8}$/;
const UP = /^u[a-z0-9]{6,20}$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function defineLightingOps(reg: OperationRegistry): OperationRegistry {
  const intIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
  return reg
    .define<Record<string, never>>({ id: "stage.list", kind: "query", idempotent: true, cap: "lighting.view", parse: (raw) => (raw === undefined || obj(raw) ? { ok: true, value: {} } : fail("expected an object")) })
    .define<{ id: string }>({ id: "stage.info", kind: "query", idempotent: true, cap: "lighting.view", parse(raw) { const o = obj(raw); return o && typeof o.id === "string" && ID.test(o.id) ? { ok: true, value: { id: o.id } } : fail("bad venue id"); } })
    .define<{ id: string; rev: string; index: number }>({
      id: "stage.chunk", kind: "query", idempotent: true, cap: "lighting.view",
      parse(raw) { const o = obj(raw); if (!o || typeof o.id !== "string" || !ID.test(o.id)) return fail("bad venue id"); if (typeof o.rev !== "string" || !REV.test(o.rev)) return fail("bad revision"); if (!intIn(o.index, 0, 1 << 16)) return fail("bad index"); return { ok: true, value: { id: o.id, rev: o.rev, index: o.index as number } }; },
    })
    .define<LightingOps["stage.putBegin"]["in"]>({
      id: "stage.putBegin", kind: "command", idempotent: false, cap: "stage.edit",
      parse(raw) {
        const o = obj(raw); if (!o || typeof o.id !== "string" || !ID.test(o.id)) return fail("bad venue id");
        if (o.baseRev !== null && (typeof o.baseRev !== "string" || !REV.test(o.baseRev))) return fail("bad revision");
        if (!intIn(o.bytes, 2, MAX_STAGE_BYTES)) return fail("bad size"); if (!intIn(o.chunks, 1, Math.ceil(MAX_STAGE_BYTES / STAGE_CHUNK_BYTES))) return fail("bad chunk count");
        if (Math.ceil((o.bytes as number) / STAGE_CHUNK_BYTES) !== o.chunks) return fail("size and chunk count disagree");
        return { ok: true, value: { id: o.id, baseRev: o.baseRev as string | null, bytes: o.bytes as number, chunks: o.chunks as number } };
      },
    })
    .define<LightingOps["stage.putChunk"]["in"]>({
      id: "stage.putChunk", kind: "command", idempotent: true, cap: "stage.edit",
      parse(raw) { const o = obj(raw); if (!o || typeof o.upload !== "string" || !UP.test(o.upload)) return fail("bad upload id"); if (!intIn(o.index, 0, 1 << 16)) return fail("bad index"); if (typeof o.b64 !== "string" || o.b64.length > Math.ceil(STAGE_CHUNK_BYTES / 3) * 4 + 4 || !B64.test(o.b64)) return fail("bad chunk"); return { ok: true, value: { upload: o.upload, index: o.index as number, b64: o.b64 } }; },
    })
    .define<{ upload: string }>({ id: "stage.putCommit", kind: "command", idempotent: false, cap: "stage.edit", parse(raw) { const o = obj(raw); return o && typeof o.upload === "string" && UP.test(o.upload) ? { ok: true, value: { upload: o.upload } } : fail("bad upload id"); } })
    .define<{ id: string; baseRev: string }>({ id: "stage.remove", kind: "command", idempotent: false, cap: "stage.edit", confirm: true, parse(raw) { const o = obj(raw); return o && typeof o.id === "string" && ID.test(o.id) && typeof o.baseRev === "string" && REV.test(o.baseRev) ? { ok: true, value: { id: o.id, baseRev: o.baseRev } } : fail("bad request"); } });
}
