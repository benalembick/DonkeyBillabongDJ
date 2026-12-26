/**
 * Master-side network endpoint for Desktop Remotes (Electron main process, but Electron-free so it is tested over real
 * TLS on loopback). It owns transport security and authentication only; it holds NO DJ state. Authenticated
 * connections are handed to a `HostSink` (in the app: relayed to the renderer, where the engine and stores live and
 * where the HostRouter enforces roles, ordering and rate limits).
 *
 *   HTTPS (TLS 1.3, pinned self-signed certificate)
 *     GET  /dist/info            public: who and what version (never anything about the session's content)
 *     POST /dist/pair            PIN proof -> pending approval on the master
 *     GET  /dist/pair/:id        poll for the decision (secret in X-Pair-Secret); the token is handed out once
 *     WSS  /dist/ws              Authorization: Bearer <session token>
 *
 * It is never reachable from a browser (any Origin header is refused) and binds only the interface it is told to.
 */
import https from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { DIST_MIN_PROTOCOL, DIST_PROTOCOL, MAX_DIST_MESSAGE_BYTES, ROLE_CAPS, type Role } from "../../src/distributed/contracts";
import type { Session } from "../../src/distributed/host";
import { RateLimiter } from "../remote/auth";
import type { DesktopDeviceStore, DesktopPairing } from "./devices";
import type { HostIdentity } from "./cert";

export interface SinkConnection { receive(text: string): void; close(reason?: string): void; drain?(): void }
export interface HostSink { open(connId: string, session: Session, send: (text: string) => boolean): SinkConnection }
export interface HostDescriptor { id: string; session: string; device: string; os: string; appVersion: string }
export interface DesktopHostOptions {
  identity: HostIdentity; devices: DesktopDeviceStore; pairing: DesktopPairing; sink: HostSink; describe: () => HostDescriptor;
  bind: { host: string; port: number }; maxClients?: number; now?: () => number; log?: (msg: string) => void;
  /** Test hooks. */
  pingMs?: number; deadMs?: number; sweepMs?: number;
}
export interface DesktopClientInfo { connId: string; deviceId: string; name: string; role: Role; ip: string; since: number }

const MAX_BODY = 2048;
const SLOW_BYTES = 256 * 1024;
const CUT_BYTES = 4 * 1024 * 1024;

interface Live { connId: string; deviceId: string; ws: WebSocket; conn: SinkConnection; ip: string; since: number; name: string; role: Role; behind: boolean; alive: number; timer: ReturnType<typeof setInterval> | null }

export class DesktopHost {
  private server: https.Server | null = null;
  private wss: WebSocketServer | null = null;
  private live = new Map<string, Live>();
  private sweeper: ReturnType<typeof setInterval> | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private infoLimit: RateLimiter; private pairLimit: RateLimiter; private pollLimit: RateLimiter; private wsLimit: RateLimiter;
  private counter = 0;
  private stats = { rejected: 0, upgrades: 0, pairRequests: 0 };

  constructor(private o: DesktopHostOptions) {
    const now = o.now ?? Date.now;
    this.infoLimit = new RateLimiter(60, 60_000, now); this.pairLimit = new RateLimiter(12, 60_000, now);
    this.pollLimit = new RateLimiter(240, 60_000, now); this.wsLimit = new RateLimiter(30, 60_000, now);
  }

  get running(): boolean { return this.server !== null; }
  clients(): DesktopClientInfo[] { return [...this.live.values()].map((l) => ({ connId: l.connId, deviceId: l.deviceId, name: l.name, role: l.role, ip: l.ip, since: l.since })); }
  counters() { return { ...this.stats, clients: this.live.size }; }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server) await this.stop();
    const server = https.createServer({ key: this.o.identity.keyPem, cert: this.o.identity.certPem, minVersion: "TLSv1.3" }, (req, res) => { void this.onRequest(req, res); });
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_DIST_MESSAGE_BYTES, perMessageDeflate: false });
    server.on("upgrade", (req, socket, head) => this.onUpgrade(req, socket, head));
    server.on("clientError", (e, socket) => { this.o.log?.(`clientError: ${String((e as Error)?.message ?? e)}`); try { socket.destroy(); } catch { /* gone */ } });
    server.on("tlsClientError", (e) => this.o.log?.(`tlsClientError: ${String((e as Error)?.message ?? e)}`));
    server.on("error", (e) => this.o.log?.(`server error: ${String((e as Error)?.message ?? e)}`));
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen({ host: this.o.bind.host, port: this.o.bind.port, exclusive: true }, () => { server.off("error", reject); resolve(); }); });
    this.server = server; this.wss = wss;
    this.sweeper = setInterval(() => this.sweep(), this.o.sweepMs ?? 10_000);
    this.pinger = setInterval(() => this.pingAll(), this.o.pingMs ?? 5000);
    const a = server.address();
    return { host: this.o.bind.host, port: typeof a === "object" && a ? a.port : this.o.bind.port };
  }

  async stop(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper); if (this.pinger) clearInterval(this.pinger);
    this.sweeper = this.pinger = null;
    for (const l of [...this.live.values()]) this.drop(l, "host stopped", 1001);
    const s = this.server; this.server = null; this.wss = null;
    if (s) await new Promise<void>((r) => { s.close(() => r()); (s as https.Server).closeAllConnections?.(); });
  }

  /** Revocation / role change: cut every live connection of a device immediately. */
  disconnectDevice(deviceId: string, reason = "disconnected by the master"): number {
    let n = 0;
    for (const l of [...this.live.values()]) if (l.deviceId === deviceId) { this.drop(l, reason, 4001); n++; }
    return n;
  }
  disconnectAll(reason = "disconnected by the master"): void { for (const l of [...this.live.values()]) this.drop(l, reason, 4001); }

  // ── HTTP ─────────────────────────────────────────────────────────────────────

  private ip(req: IncomingMessage): string { return (req.socket.remoteAddress ?? "").replace(/^::ffff:/, ""); }
  private json(res: ServerResponse, code: number, body: unknown): void {
    const s = JSON.stringify(body);
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(s) });
    res.end(s);
  }
  private refuse(res: ServerResponse, code: number, reason: string): void { this.stats.rejected++; this.json(res, code, { error: reason }); }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.headers.origin !== undefined) return this.refuse(res, 403, "browsers are not permitted");
      const ip = this.ip(req);
      const url = new URL(req.url ?? "/", "https://x");
      if (req.method === "GET" && url.pathname === "/dist/info") {
        if (!this.infoLimit.take(ip)) return this.refuse(res, 429, "rate");
        const d = this.o.describe();
        return this.json(res, 200, { ...d, protoMin: DIST_MIN_PROTOCOL, protoMax: DIST_PROTOCOL, fingerprint: this.o.identity.fingerprint, pairing: this.o.pairing.current() !== null });
      }
      if (req.method === "POST" && url.pathname === "/dist/pair") {
        if (!this.pairLimit.take(ip)) return this.refuse(res, 429, "rate");
        const body = await this.readBody(req); if (body === null) return this.refuse(res, 413, "too large");
        let j: Record<string, unknown>;
        try { j = JSON.parse(body); } catch { return this.refuse(res, 400, "bad json"); }
        if (!j || typeof j !== "object") return this.refuse(res, 400, "bad request");
        this.stats.pairRequests++;
        const r = this.o.pairing.request({ name: String(j.name ?? ""), ip, os: String(j.os ?? ""), appVersion: String(j.appVersion ?? ""), nonce: String(j.nonce ?? ""), proof: String(j.proof ?? ""), seenFingerprint: String(j.seenFingerprint ?? "") });
        if (!r.ok) { this.o.log?.(`pairing refused from ${ip}: ${r.reason}`); return this.json(res, r.reason === "wrong-pin" || r.reason === "locked" ? 401 : 409, { error: r.reason }); }
        return this.json(res, 202, { id: r.id, secret: r.secret });
      }
      const m = /^\/dist\/pair\/([A-Za-z0-9_-]{8,40})$/.exec(url.pathname);
      if (req.method === "GET" && m) {
        if (!this.pollLimit.take(ip)) return this.refuse(res, 429, "rate");
        const secret = String(req.headers["x-pair-secret"] ?? "");
        return this.json(res, 200, this.o.pairing.poll(m[1], secret));
      }
      return this.refuse(res, 404, "not found");
    } catch { try { this.refuse(res, 500, "error"); } catch { /* socket gone */ } }
  }

  private readBody(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      let n = 0; const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => { n += c.length; if (n > MAX_BODY) { resolve(null); req.destroy(); } else parts.push(c); });
      req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      req.on("error", () => resolve(null));
    });
  }

  // ── WebSocket ────────────────────────────────────────────────────────────────

  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const refuse = (code: number, text: string) => { this.stats.rejected++; try { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ } socket.destroy(); };
    const ip = this.ip(req);
    if (req.headers.origin !== undefined) return refuse(403, "Forbidden");
    if (!this.wsLimit.take(ip)) return refuse(429, "Too Many Requests");
    if (new URL(req.url ?? "/", "https://x").pathname !== "/dist/ws") return refuse(404, "Not Found");
    const h = String(req.headers.authorization ?? "");
    const device = h.startsWith("Bearer ") ? this.o.devices.verify(h.slice(7).trim()) : null;
    if (!device) return refuse(401, "Unauthorized");
    if (this.live.size >= (this.o.maxClients ?? 8)) return refuse(503, "Service Unavailable");
    const wss = this.wss; if (!wss) return refuse(503, "Service Unavailable");
    this.o.devices.touch(device.id, ip);
    wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, device.id, device.name, device.role, ip));
  }

  private onConnection(ws: WebSocket, deviceId: string, name: string, role: Role, ip: string): void {
    this.stats.upgrades++;
    this.o.log?.(`ws open from ${ip} as "${name}" (${role})`);
    // One live connection per device: a reconnect replaces a half-dead old one.
    for (const old of [...this.live.values()]) if (old.deviceId === deviceId) this.drop(old, "replaced by a newer connection", 4000);
    const connId = `dc${++this.counter}`;
    const session: Session = { id: deviceId, name, role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
    const L: Live = { connId, deviceId, ws, ip, since: (this.o.now ?? Date.now)(), name, role, behind: false, alive: Date.now(), timer: null, conn: null as unknown as SinkConnection };
    const send = (text: string): boolean => {
      if (ws.readyState !== ws.OPEN) return false;
      // Judge the backlog from BEFORE this frame: one large snapshot must not mark a healthy client "behind" (that would resend it forever).
      const before = ws.bufferedAmount;
      if (before > CUT_BYTES) { this.drop(L, "client too slow", 4002); return false; }
      ws.send(text);
      if (before > SLOW_BYTES) { L.behind = true; this.watchDrain(L); return false; }
      return true;
    };
    try { L.conn = this.o.sink.open(connId, session, send); } catch (e) { this.o.log?.(`sink.open threw: ${String((e as Error)?.stack ?? e)}`); try { ws.close(1011, "master error"); } catch { /* gone */ } return; }
    this.live.set(connId, L);
    ws.on("message", (data, isBinary) => { L.alive = Date.now(); if (isBinary) { this.drop(L, "binary frames are not accepted", 1003); return; } try { L.conn.receive(data.toString("utf8")); } catch (e) { this.o.log?.(`receive threw: ${String((e as Error)?.stack ?? e)}`); this.drop(L, "master error", 1011); } });
    ws.on("pong", () => { L.alive = Date.now(); });
    ws.on("close", (c, r) => { this.o.log?.(`ws close from ${ip}: code ${c} ${r.toString()}`); this.drop(L, "closed", 1000, true); });
    ws.on("error", (e) => { this.o.log?.(`ws error from ${ip}: ${String((e as Error)?.message ?? e)}`); this.drop(L, "socket error", 1011, true); });
  }

  private watchDrain(L: Live): void {
    if (L.timer) return;
    L.timer = setInterval(() => { if (L.ws.bufferedAmount < SLOW_BYTES / 4) { clearInterval(L.timer!); L.timer = null; L.behind = false; L.conn.drain?.(); } }, 200);
  }

  private drop(L: Live, reason: string, code: number, fromSocket = false): void {
    if (!this.live.delete(L.connId)) return;
    this.o.log?.(`drop ${L.connId} ${L.name}: ${reason} (code ${code}, ${fromSocket ? "by peer" : "by master"}, up ${Math.round(((this.o.now ?? Date.now)() - L.since) / 1000)}s)`);
    if (L.timer) { clearInterval(L.timer); L.timer = null; }
    try { L.conn.close(reason); } catch { /* sink must not break teardown */ }
    if (!fromSocket) { try { L.ws.close(code, reason.slice(0, 100)); } catch { /* gone */ } setTimeout(() => { try { L.ws.terminate(); } catch { /* gone */ } }, 500).unref?.(); }
  }

  private pingAll(): void {
    const dead = this.o.deadMs ?? 15_000;
    for (const l of [...this.live.values()]) {
      if (Date.now() - l.alive > dead) { this.o.log?.(`no heartbeat from ${l.ip} for ${Math.round((Date.now() - l.alive) / 1000)}s`); this.drop(l, "no heartbeat", 1006); try { l.ws.terminate(); } catch { /* gone */ } continue; }
      try { l.ws.ping(); } catch { /* closing */ }
    }
  }
  /** Revoked or expired sessions are cut off even if the device is still connected. */
  private sweep(): void {
    for (const l of [...this.live.values()]) {
      const d = this.o.devices.verifyId(l.deviceId);
      if (!d) this.drop(l, "session revoked or expired", 4001);
      else if (d.role !== l.role) this.drop(l, "role changed; reconnect to apply it", 4003); // capabilities are fixed per connection
    }
  }
}
