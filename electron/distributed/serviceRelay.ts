/**
 * Lets the Desktop Remote's renderer use the master's registered operations and topics without ever holding the
 * network session: main keeps the pinned TLS connection (ClientSession / RemoteAdapter) and this class forwards
 * `command` / `query` / `subscribe` calls to it. It is NOT a generic gateway: the master validates every operation
 * again against its own registry, and this class adds nothing that could widen what a remote may do.
 *
 * Ordering: calls reach the adapter synchronously in arrival order, so command sequence numbers follow the order the
 * operator acted in. Nothing is queued here while the session is down: a call made with no live adapter fails at once.
 */
import { DistError, OP_RE } from "../../src/distributed/contracts";
import type { RemoteAdapter } from "../../src/distributed/remoteAdapter";
import type { TopicUpdate } from "../../src/distributed/service";
import type { SvcCallOpts, SvcResult } from "../../src/distributed/bridge";

const TOPIC_RE = /^[a-z][a-z0-9.]{0,47}$/;
const SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SUBS = 24;

export class ServiceRelay {
  private subs = new Map<string, { topic: string; off: (() => void) | null }>();
  constructor(private adapter: () => RemoteAdapter | null, private emit: (subId: string, u: TopicUpdate<unknown>) => void) {}

  async call(kind: unknown, op: unknown, input: unknown, opts: SvcCallOpts): Promise<SvcResult> {
    if ((kind !== "command" && kind !== "query") || typeof op !== "string" || op.length > 48 || !OP_RE.test(op)) return { ok: false, error: { code: "invalid", message: "bad operation" } };
    const a = this.adapter();
    if (!a) return { ok: false, error: { code: "disconnected", message: "Not connected to a master" } };
    const o = { confirm: opts?.confirm === true, baseRev: Number.isInteger(opts?.baseRev) ? opts.baseRev : undefined };
    try {
      const value = kind === "command" ? await a.command(op, input as never, o) : await a.query(op, input as never);
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: e instanceof DistError ? e.toWire() : { code: "internal", message: e instanceof Error ? e.message.slice(0, 160) : "failed" } };
    }
  }

  sub(subId: unknown, topic: unknown): void {
    if (typeof subId !== "string" || !SUB_RE.test(subId) || typeof topic !== "string" || !TOPIC_RE.test(topic)) return;
    if (this.subs.has(subId) || this.subs.size >= MAX_SUBS) return;
    const rec = { topic, off: null as (() => void) | null };
    this.subs.set(subId, rec);
    this.bind(subId, rec);
  }
  unsub(subId: unknown): void { if (typeof subId !== "string") return; const r = this.subs.get(subId); if (r) { r.off?.(); this.subs.delete(subId); } }

  private bind(subId: string, rec: { topic: string; off: (() => void) | null }): void {
    rec.off?.(); rec.off = null;
    const a = this.adapter(); if (!a) return;
    rec.off = a.subscribe(rec.topic, (u) => this.emit(subId, u));
  }
  /** A session opened, was replaced or closed: attach every live subscription to the current adapter (or none). */
  rebind(): void { for (const [id, rec] of this.subs) this.bind(id, rec); }
  count(): number { return this.subs.size; }
  clear(): void { for (const r of this.subs.values()) r.off?.(); this.subs.clear(); }
}
