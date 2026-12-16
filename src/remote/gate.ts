/**
 * Per-connection command gate: duplicate protection, stale-command rejection and a sliding-window rate limit.
 * Pure (the clock is injected) so it is unit-tested. One instance per WebSocket connection — a reconnect starts
 * a fresh gate, so nothing queued before a drop can ever be replayed against the new connection.
 */
import type { RejectCode } from "./protocol";

export interface GateOptions {
  /** Button commands older than this (host clock, after offset correction) are refused as stale. */
  staleMs: number;
  /** Absolute (continuous) values are only superseded, never refused for age: they are idempotent. */
  dedupeWindow: number;
  maxPerSecond: number;
  now: () => number;
}
export const DEFAULT_GATE: Omit<GateOptions, "now"> = { staleMs: 2000, dedupeWindow: 256, maxPerSecond: 120 };

export type GateResult = { ok: true } | { ok: false; code: RejectCode; reason: string };

export class CommandGate {
  private seen = new Set<string>();
  private order: string[] = [];
  private lastSeq = -1;
  /** Latest seq accepted per absolute control: an older value arriving late must not win. */
  private lastAbs = new Map<string, number>();
  private offset = 0;
  private stamps: number[] = [];
  private o: GateOptions;
  constructor(o: Partial<GateOptions> & { now: () => number }) { this.o = { ...DEFAULT_GATE, ...o }; }

  /** hello handshake: host clock minus client clock, so command timestamps can be compared to the host clock. */
  setClockOffset(clientNow: number): void { this.offset = this.o.now() - clientNow; }
  /** Refined by each ping round trip (offset = serverTime − (clientSendTime + rtt/2)). */
  refineOffset(clientSent: number, rtt: number, serverTime: number): void { this.offset = serverTime - (clientSent + rtt / 2); }

  check(msg: { id: string; seq: number; ts: number }, control: string, absolute: boolean): GateResult {
    const now = this.o.now();
    this.stamps = this.stamps.filter((t) => now - t < 1000);
    if (this.stamps.length >= this.o.maxPerSecond) return { ok: false, code: "rate", reason: "Too many commands" };
    this.stamps.push(now);
    if (this.seen.has(msg.id)) return { ok: false, code: "duplicate", reason: "Duplicate command" };
    this.remember(msg.id);
    if (msg.seq <= this.lastSeq && !absolute) return { ok: false, code: "stale", reason: "Out of order" };
    if (msg.seq > this.lastSeq) this.lastSeq = msg.seq;
    if (absolute) {
      const last = this.lastAbs.get(control) ?? -1;
      if (msg.seq <= last) return { ok: false, code: "stale", reason: "Superseded by a newer value" };
      this.lastAbs.set(control, msg.seq);
      if (this.lastAbs.size > 512) this.lastAbs.clear();
    } else {
      const age = now - (msg.ts + this.offset);
      if (age > this.o.staleMs) return { ok: false, code: "stale", reason: `Command was ${Math.round(age)} ms old` };
    }
    return { ok: true };
  }
  private remember(id: string): void {
    this.seen.add(id); this.order.push(id);
    if (this.order.length > this.o.dedupeWindow) this.seen.delete(this.order.shift()!);
  }
}

/** Coalesces continuous controls: at most one send per interval, always ending with the final value on release. */
export class ParamCoalescer {
  private pending = new Map<string, number>();
  private lastSent = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private send: (control: string, value: number) => void, private intervalMs = 40, private now: () => number = Date.now) {}
  set(control: string, value: number): void {
    const last = this.lastSent.get(control) ?? -Infinity;
    if (this.now() - last >= this.intervalMs && !this.pending.size) { this.lastSent.set(control, this.now()); this.send(control, value); return; }
    this.pending.set(control, value);
    this.timer ??= setTimeout(() => this.flush(), this.intervalMs);
  }
  /** Pointer released: send the exact final value immediately. */
  release(control: string, value: number): void { this.pending.delete(control); this.lastSent.set(control, this.now()); this.send(control, value); }
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    for (const [c, v] of this.pending) { this.lastSent.set(c, this.now()); this.send(c, v); }
    this.pending.clear();
  }
  dispose(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.pending.clear(); }
}
