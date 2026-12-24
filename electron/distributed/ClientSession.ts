/**
 * A Desktop Remote's long-lived session with one master: owns the RemoteAdapter, reconnects with backoff after a
 * drop using the stored credential, and stops for good when the master says this computer is revoked or the
 * protocols are incompatible. It never replays a command: reconnecting only restores the link and the authoritative
 * snapshots (the adapter keeps controls disabled until those arrive).
 */
import { DistError } from "../../src/distributed/contracts";
import { RemoteAdapter, type RemoteAdapterOptions } from "../../src/distributed/remoteAdapter";
import type { ConnectionState, OpMap } from "../../src/distributed/service";
import { connectPinned, type Endpoint } from "./DesktopClient";

export type SessionPhase = "idle" | "connecting" | "live" | "resyncing" | "retrying" | "revoked" | "incompatible" | "stopped";
export interface SessionState { phase: SessionPhase; attempt: number; nextRetryMs: number | null; lastError: string | null; connection: ConnectionState }

export interface ClientSessionOptions<M extends OpMap = OpMap> {
  endpoint: Endpoint; certPem: string; token: string;
  client: { name: string };
  backoffMs?: number[]; heartbeatMs?: number;
  /** Called before each retry: return a fresh address (e.g. from mDNS after the master's IP changed), or null to keep the last one. */
  resolveEndpoint?: () => Promise<Endpoint | null>;
  adapter?: Partial<RemoteAdapterOptions>;
  _types?: M;
}

export class ClientSession<M extends OpMap = OpMap> {
  readonly adapter: RemoteAdapter<M>;
  private ep: Endpoint;
  private st: SessionState = { phase: "idle", attempt: 0, nextRetryMs: null, lastError: null, connection: { status: "disconnected" } };
  private cbs = new Set<(s: SessionState) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private running = false;

  constructor(private o: ClientSessionOptions<M>) {
    this.ep = o.endpoint;
    this.adapter = new RemoteAdapter<M>({
      connect: () => connectPinned(this.ep, o.certPem, o.token), client: { name: o.client.name, kind: "desktop" }, heartbeatMs: o.heartbeatMs ?? 4000, ...o.adapter,
    });
    this.adapter.onConnection((c) => {
      if (this.stopped) return;
      this.set({ connection: c });
      if (c.status === "live") this.set({ phase: "live", attempt: 0, lastError: null, nextRetryMs: null });
      else if (c.status === "resyncing") this.set({ phase: "resyncing" });
      else if (c.status === "incompatible") this.set({ phase: "incompatible", lastError: c.reason ?? "incompatible protocol" });
      else if (c.status === "disconnected" && !this.running && this.st.phase !== "revoked" && this.st.phase !== "incompatible") this.scheduleRetry(c.reason ?? "connection lost");
    });
  }

  state(): SessionState { return this.st; }
  onState(cb: (s: SessionState) => void): () => void { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; }
  private set(p: Partial<SessionState>): void { this.st = { ...this.st, ...p }; for (const cb of this.cbs) { try { cb(this.st); } catch { /* UI */ } } }

  async start(): Promise<void> { this.stopped = false; await this.attempt(); }
  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null; this.adapter.disconnect(); this.set({ phase: "stopped", nextRetryMs: null }); }

  private async attempt(): Promise<void> {
    if (this.stopped || this.running) return;
    this.running = true;
    this.set({ phase: "connecting", nextRetryMs: null });
    try {
      await this.adapter.connect();
    } catch (e) {
      this.running = false;
      if (this.stopped) return;
      const code = e instanceof DistError ? e.code : "disconnected";
      const msg = e instanceof Error ? e.message : "connection failed";
      if (code === "unauthorised") { this.set({ phase: "revoked", lastError: msg }); return; }
      if (code === "incompatible") { this.set({ phase: "incompatible", lastError: msg }); return; }
      this.scheduleRetry(msg); return;
    }
    this.running = false;
  }

  private scheduleRetry(why: string): void {
    if (this.stopped || this.timer) return;
    const table = this.o.backoffMs ?? [1000, 2000, 4000, 8000, 15000];
    const delay = table[Math.min(this.st.attempt, table.length - 1)];
    this.set({ phase: "retrying", attempt: this.st.attempt + 1, nextRetryMs: delay, lastError: why });
    this.timer = setTimeout(async () => {
      this.timer = null;
      try { const fresh = await this.o.resolveEndpoint?.(); if (fresh) this.ep = fresh; } catch { /* keep the last address */ }
      void this.attempt();
    }, delay);
  }
}
