/**
 * Distributed Desktop DJ — versioned wire contracts (WP1). Pure data and validation: no Electron, DOM or Node
 * APIs, so the master, a Desktop Remote and the tests all import the same definitions.
 *
 * Design rules (docs/architecture/DESKTOP_REMOTE_DR0_DISCOVERY.md):
 *  - There is no generic IPC or command execution. Every operation is registered (registry.ts), has a validator,
 *    a required capability and an explicit idempotency / confirmation / ordering policy.
 *  - The master is authoritative. Clients send commands and queries and receive revisioned snapshots and patches.
 *  - A command is never silently retried or queued while offline.
 *  - Nothing here can express laser arming, safety override or physical output (see FORBIDDEN_*).
 */
import { CAPABILITIES, type Capability } from "../remote/protocol";

/** Distributed protocol major. The mobile protocol (src/remote/protocol.ts, v1) is independent and stays frozen. */
export const DIST_PROTOCOL = 2;
export const DIST_MIN_PROTOCOL = 2;
/** Control-channel message ceiling. Bulk data (library pages, waveforms, uploads) uses separate bounded channels later. */
export const MAX_DIST_MESSAGE_BYTES = 64 * 1024;
/** Largest single frame a Desktop Remote accepts FROM its paired master (snapshots of a big library/playlist set can exceed the 64 KiB a client may send). */
export const MAX_DIST_HOST_MESSAGE_BYTES = 16 * 1024 * 1024;

// ── Permissions ────────────────────────────────────────────────────────────────

/** New capabilities on top of the mobile set. Mobile capabilities keep their meaning. */
export const DIST_EXTRA_CAPS = ["playlists.edit", "library.edit", "collections.edit", "library.import", "audio.monitor", "midi.control", "lighting.view", "stage.edit", "shows.view", "shows.edit"] as const;
export type DistCap = Capability | (typeof DIST_EXTRA_CAPS)[number];
export const ALL_DIST_CAPS: readonly DistCap[] = [...CAPABILITIES, ...DIST_EXTRA_CAPS];
export const isDistCap = (s: unknown): s is DistCap => typeof s === "string" && (ALL_DIST_CAPS as readonly string[]).includes(s);

/**
 * Capability and operation-id prefixes that can never be granted or registered, whatever a role says. This is the
 * structural guarantee behind "remote connectivity introduces no route around lighting or laser safety".
 */
export const FORBIDDEN_CAP_PREFIXES = ["laser.arm", "laser.output", "laser.safety", "dmx.output", "output.arm", "safety."] as const;
export const FORBIDDEN_OP_PREFIXES = ["laser.arm", "laser.output", "laser.safety", "dmx.", "output.", "safety.", "ipc.", "fs.", "shell."] as const;
export const isForbiddenCap = (s: string) => FORBIDDEN_CAP_PREFIXES.some((p) => s.startsWith(p));
export const isForbiddenOp = (s: string) => FORBIDDEN_OP_PREFIXES.some((p) => s.startsWith(p));

export type Role = "operator" | "library" | "lighting" | "observer";
export const ROLES: readonly Role[] = ["operator", "library", "lighting", "observer"];
export const isRole = (s: unknown): s is Role => typeof s === "string" && (ROLES as readonly string[]).includes(s);

/** Role → capabilities. Lighting is intentionally view-only for now: its operation set arrives with WP7, behind existing permissions. */
export const ROLE_CAPS: Record<Role, readonly DistCap[]> = {
  operator: ["view", "decks", "mixer", "master", "library.browse", "collections.browse", "events.view", "library.load", "queue", "autodj.view", "autodj.control", "playlists.edit", "library.edit", "collections.edit", "library.import", "audio.monitor", "midi.control", "lighting.view", "stage.edit", "shows.view", "shows.edit"],
  library: ["view", "library.browse", "collections.browse", "events.view", "queue", "autodj.view", "playlists.edit", "library.edit", "collections.edit", "library.import"],
  lighting: ["view", "library.browse", "collections.browse", "lighting.view", "stage.edit", "shows.view", "shows.edit"],
  observer: ["view", "library.browse", "collections.browse", "autodj.view", "audio.monitor", "lighting.view", "shows.view"],
};

// ── Errors ─────────────────────────────────────────────────────────────────────

export type ErrorCode =
  | "unauthorised" | "forbidden" | "invalid" | "unknown" | "duplicate" | "stale" | "rate" | "confirm"
  | "unavailable" | "disconnected" | "timeout" | "incompatible" | "too-large" | "internal";

export interface WireError { code: ErrorCode; message: string; /** Commands only: the host may or may not have executed it. Never retried automatically. */ outcomeUnknown?: boolean }

export class DistError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly outcomeUnknown = false) {
    super(message);
    this.name = "DistError";
  }
  toWire(): WireError { return { code: this.code, message: this.message, ...(this.outcomeUnknown ? { outcomeUnknown: true } : {}) }; }
  static fromWire(e: WireError): DistError { return new DistError(e.code, e.message, e.outcomeUnknown === true); }
}

// ── Capability negotiation ─────────────────────────────────────────────────────

export interface OperationInfo {
  id: string;
  kind: "command" | "query";
  idempotent: boolean;
  /** Needs `confirm: true` from the caller. */
  confirm: boolean;
  /** True when the operation's required capability depends on its input (resolved host-side). */
  dynamicCap: boolean;
  cap: DistCap | null;
}
export interface HostInfoDto { name: string; platform: string; appVersion: string; deckCount: number }
export interface Negotiated { protocol: number; session: string; role: Role; caps: DistCap[]; ops: OperationInfo[]; topics: string[]; host: HostInfoDto; serverTime: number }

// ── Background jobs (contract only; producers arrive with WP4) ──────────────────

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";
export interface JobStatus { id: string; kind: string; label: string; state: JobState; /** 0..1, null = indeterminate. */ progress: number | null; message?: string; startedAt: number; updatedAt: number; cancellable: boolean; owner?: string }

// ── Wire envelopes (JSON strings over any Transport) ───────────────────────────

export type ClientEnvelope =
  | { t: "hello"; v: number; minV: number; client: { name: string; kind: "desktop" | "mobile" | "test" }; now: number }
  | { t: "cmd"; id: string; seq: number; op: string; input: unknown; baseRev?: number; confirm?: boolean }
  | { t: "qry"; id: string; op: string; input: unknown }
  | { t: "sub"; id: string; sid: string; topic: string }
  | { t: "unsub"; sid: string }
  | { t: "resync"; sid: string }
  | { t: "ping"; n: number; now: number };

export type HostEnvelope =
  | { t: "welcome"; n: Negotiated }
  | { t: "res"; id: string; ok: true; value: unknown }
  | { t: "res"; id: string; ok: false; error: WireError }
  | { t: "snap"; sid: string; rev: number; state: unknown }
  | { t: "patch"; sid: string; base: number; rev: number; patch: StatePatch }
  | { t: "pong"; n: number; now: number; serverTime: number }
  | { t: "bye"; reason: string; code: ErrorCode };

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TOPIC_RE = /^[a-z][a-z0-9.]{0,47}$/;
export const OP_RE = /^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Strict structural parse of one inbound client frame. Never throws. */
export function parseClientEnvelope(text: string): Parsed<ClientEnvelope> {
  if (typeof text !== "string") return { ok: false, reason: "not text" };
  if (text.length > MAX_DIST_MESSAGE_BYTES) return { ok: false, reason: "too large" };
  let m: Record<string, unknown>;
  try { const j = JSON.parse(text); if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, reason: "not an object" }; m = j as Record<string, unknown>; } catch { return { ok: false, reason: "bad json" }; }
  switch (m.t) {
    case "hello": {
      const c = m.client as Record<string, unknown> | undefined;
      if (!isNum(m.v) || !isNum(m.minV) || !isNum(m.now) || !c || typeof c.name !== "string" || !(c.kind === "desktop" || c.kind === "mobile" || c.kind === "test")) return { ok: false, reason: "bad hello" };
      return { ok: true, value: { t: "hello", v: m.v, minV: m.minV, now: m.now, client: { name: c.name.slice(0, 40), kind: c.kind } } };
    }
    case "cmd": {
      if (typeof m.id !== "string" || !ID_RE.test(m.id) || !Number.isInteger(m.seq) || typeof m.op !== "string" || !OP_RE.test(m.op)) return { ok: false, reason: "bad command" };
      if (m.baseRev !== undefined && !Number.isInteger(m.baseRev)) return { ok: false, reason: "bad baseRev" };
      return { ok: true, value: { t: "cmd", id: m.id, seq: m.seq as number, op: m.op, input: m.input, baseRev: m.baseRev as number | undefined, confirm: m.confirm === true } };
    }
    case "qry":
      if (typeof m.id !== "string" || !ID_RE.test(m.id) || typeof m.op !== "string" || !OP_RE.test(m.op)) return { ok: false, reason: "bad query" };
      return { ok: true, value: { t: "qry", id: m.id, op: m.op, input: m.input } };
    case "sub":
      if (typeof m.id !== "string" || !ID_RE.test(m.id) || typeof m.sid !== "string" || !ID_RE.test(m.sid) || typeof m.topic !== "string" || !TOPIC_RE.test(m.topic)) return { ok: false, reason: "bad subscribe" };
      return { ok: true, value: { t: "sub", id: m.id, sid: m.sid, topic: m.topic } };
    case "unsub": case "resync":
      return typeof m.sid === "string" && ID_RE.test(m.sid) ? { ok: true, value: { t: m.t, sid: m.sid } as ClientEnvelope } : { ok: false, reason: "bad sid" };
    case "ping":
      return isNum(m.n) && isNum(m.now) ? { ok: true, value: { t: "ping", n: m.n, now: m.now } } : { ok: false, reason: "bad ping" };
    default: return { ok: false, reason: "unknown message type" };
  }
}

export function parseHostEnvelope(text: string): Parsed<HostEnvelope> {
  try {
    const j = JSON.parse(text) as HostEnvelope;
    if (!j || typeof j !== "object" || typeof (j as { t?: unknown }).t !== "string") return { ok: false, reason: "bad frame" };
    return { ok: true, value: j };
  } catch { return { ok: false, reason: "bad json" }; }
}

/** Top-level patch: `set` keys replace, `del` keys are removed (a key whose value is null is a real value, not a delete). */
export interface StatePatch { set: Record<string, unknown>; del: string[] }

/** Shallow top-level diff (by JSON identity). Returns null when the states are not comparable objects (send a snapshot instead). */
export function shallowPatch(prev: unknown, next: unknown): StatePatch | null {
  if (!prev || !next || typeof prev !== "object" || typeof next !== "object" || Array.isArray(prev) || Array.isArray(next)) return null;
  const a = prev as Record<string, unknown>, b = next as Record<string, unknown>;
  const set: Record<string, unknown> = {}, del: string[] = [];
  for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) set[k] = b[k];
  for (const k of Object.keys(a)) if (!(k in b)) del.push(k);
  return { set, del };
}
export const isEmptyPatch = (p: StatePatch) => Object.keys(p.set).length === 0 && p.del.length === 0;
export function applyPatch<S>(state: S, patch: StatePatch): S {
  const out = { ...(state as Record<string, unknown>), ...patch.set };
  for (const k of patch.del) delete out[k];
  return out as S;
}
