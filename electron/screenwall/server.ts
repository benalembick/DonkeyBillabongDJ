/**
 * Screen Wall server (Electron-free, so it is tested over real sockets). It serves the receiver page and keeps track of the
 * screens. It is separate from Remote Access on purpose: nothing here can reach the decks, the mixer or the library.
 *
 *  - Never starts by itself. Each session has a new random join code carried in the URL fragment; ending the session voids it.
 *  - Plain HTTP on one LAN address, with Host/Origin checks (DNS rebinding and cross-site pages are refused).
 *  - A screen is identified by a random id the server gave it, never by its IP address.
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { RateLimiter, b64url, hostAllowed, originAllowed } from "../remote/auth";
import { chooseAddress, listAddresses, urlFor, type HostAddress } from "../remote/net";
import {
  DEAD_MS, DEFAULT_WALL_PORT, MAX_SCREENS, MAX_SLOTS, MAX_WALL_MESSAGE, PING_MS, WALL_PROTOCOL, cleanCaps, cleanName, limitsOf, parseScreenMsg,
  type ByeCode, type HostMsg, type ScreenCaps, type ScreenInfo, type WallStatus,
} from "../../src/screenwall/protocol";

export interface Slot { deviceId: string; number: number; name: string }
export interface WallSaved { port: number; iface: string | null; slots: Slot[] }
export interface WallBridge {
  networkInterfaces(): NodeJS.Dict<import("node:os").NetworkInterfaceInfo[]>;
  /** Folder containing the built receiver page. */
  webRoot: string;
  load(): unknown;
  save(data: WallSaved): void;
  now?: () => number;
  /** Test seam: the interface to bind when it differs from the advertised address. */
  bindHost?: (addr: HostAddress) => string;
}

export type SimKind = "phone" | "tablet" | "laptop" | "tv";
const SIMS: Record<SimKind, { name: string; caps: Partial<ScreenCaps> }> = {
  phone: { name: "Test phone", caps: { css: [390, 844], screen: [390, 844], pixelRatio: 3, fullscreen: false } },
  tablet: { name: "Test tablet", caps: { css: [1024, 768], screen: [1024, 768], pixelRatio: 2 } },
  laptop: { name: "Test laptop", caps: { css: [1440, 810], screen: [1440, 900], pixelRatio: 2 } },
  tv: { name: "Test TV", caps: { css: [1920, 1080], screen: [1920, 1080], pixelRatio: 1 } },
};

interface Conn { ws: WebSocket; tab: string; deviceId: string; caps: ScreenCaps; rtt: number | null; lastSeen: number; ping: { n: number; at: number } | null; msgs: number; since: number }

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ws:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
/** Sockets that have not yet proved they hold the join code. */
const MAX_UNKNOWN = 16;
const HELLO_MS = 5000;

export function sanitiseSaved(raw: unknown): WallSaved {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<WallSaved>;
  const port = Number(r.port);
  const slots: Slot[] = [];
  for (const s of Array.isArray(r.slots) ? r.slots : []) {
    const number = Number(s?.number);
    if (typeof s?.deviceId !== "string" || !/^[A-Za-z0-9_-]{8,40}$/.test(s.deviceId) || !Number.isInteger(number) || number < 1 || number > MAX_SLOTS) continue;
    if (slots.some((o) => o.deviceId === s.deviceId || o.number === number)) continue;
    slots.push({ deviceId: s.deviceId, number, name: cleanName(s.name) || `Screen ${number}` });
  }
  return { port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_WALL_PORT, iface: typeof r.iface === "string" && r.iface.length < 80 ? r.iface : null, slots };
}

export class ScreenWallServer {
  private saved: WallSaved;
  private http: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private address: HostAddress | null = null;
  private boundPort = 0;
  private token = "";
  private locked = false;
  private error: string | null = null;
  private suggestedPort: number | null = null;
  private conns = new Map<string, Conn>();
  private sims = new Map<string, { slot: Slot; caps: ScreenCaps }>();
  private blocked = new Set<string>();
  private unknown = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private pending: ReturnType<typeof setTimeout> | null = null;
  private now: () => number;
  private httpLimit: RateLimiter;
  private joinLimit: RateLimiter;

  constructor(private b: WallBridge) {
    this.now = b.now ?? Date.now;
    this.saved = sanitiseSaved(b.load());
    this.httpLimit = new RateLimiter(600, 10_000, this.now);
    this.joinLimit = new RateLimiter(120, 60_000, this.now);
  }

  onStatus(cb: () => void): () => void { this.listeners.add(cb); return () => void this.listeners.delete(cb); }
  private changed(): void {
    if (this.pending) return;
    this.pending = setTimeout(() => { this.pending = null; for (const l of this.listeners) try { l(); } catch { /* a listener never reaches the server */ } }, 80);
  }
  private persist(): void { this.b.save(this.saved); }

  isRunning(): boolean { return !!this.http?.listening; }

  async start(): Promise<WallStatus> {
    if (this.isRunning()) return this.status();
    this.error = null; this.suggestedPort = null;
    const addr = chooseAddress(listAddresses(this.b.networkInterfaces()), this.saved.iface);
    if (!addr) { this.error = "No local network connection found. Connect to Wi-Fi or Ethernet and try again."; this.changed(); return this.status(); }
    const server = http.createServer((req, res) => { void this.onRequest(req, res); });
    server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.maxHeadersCount = 40;
    server.on("upgrade", (req, socket, head) => this.onUpgrade(req, socket, head));
    server.on("clientError", (_e, socket) => { try { socket.destroy(); } catch { /* gone */ } });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: this.b.bindHost?.(addr) ?? addr.address, port: this.saved.port, exclusive: true }, () => { server.off("error", reject); resolve(); });
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      this.error = code === "EADDRINUSE" ? `Port ${this.saved.port} is already in use by another program.` : `Could not start: ${String((err as Error).message ?? err)}`;
      this.suggestedPort = code === "EADDRINUSE" && this.saved.port < 65535 ? this.saved.port + 1 : null;
      this.changed();
      return this.status();
    }
    server.on("error", (e) => { this.error = `Server error: ${String(e)}`; this.changed(); });
    this.http = server;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WALL_MESSAGE, perMessageDeflate: false });
    this.address = addr;
    const bound = server.address();
    this.boundPort = typeof bound === "object" && bound ? bound.port : this.saved.port;
    this.token = b64url(18);
    this.locked = false;
    this.blocked.clear();
    this.timer = setInterval(() => this.heartbeat(), PING_MS);
    this.changed();
    return this.status();
  }

  /** Ends the session: every screen is told, and the join code stops working. */
  async stop(): Promise<WallStatus> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const c of [...this.conns.values()]) this.drop(c, "ended", "The wall session has ended.");
    this.sims.clear();
    this.token = "";
    const s = this.http, w = this.wss;
    this.http = null; this.wss = null; this.address = null; this.error = null;
    w?.clients.forEach((c) => c.terminate());
    w?.close();
    if (s) await new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections?.(); });
    this.changed();
    return this.status();
  }

  /** Port or network interface; takes effect at once when running (a new join code is issued). */
  async configure(patch: { port?: unknown; iface?: unknown }): Promise<WallStatus> {
    const next = sanitiseSaved({ ...this.saved, ...("port" in patch ? { port: patch.port } : {}), ...("iface" in patch ? { iface: patch.iface } : {}) });
    const moved = next.port !== this.saved.port || next.iface !== this.saved.iface;
    this.saved = next; this.persist();
    if (moved && this.isRunning()) { await this.stop(); return this.start(); }
    this.changed();
    return this.status();
  }

  /** The machine's address changed (Wi-Fi switch, sleep). */
  async refreshNetwork(): Promise<void> {
    if (!this.isRunning()) return;
    const want = chooseAddress(listAddresses(this.b.networkInterfaces()), this.saved.iface);
    if (want && want.address !== this.address?.address) { await this.stop(); await this.start(); }
    else if (!want && !this.error) { this.error = "Network connection lost."; this.changed(); }
  }

  setLocked(locked: boolean): void { this.locked = locked; this.changed(); }

  /** A new join code: everyone is disconnected and must scan again. */
  newCode(): void {
    if (!this.isRunning()) return;
    for (const c of [...this.conns.values()]) this.drop(c, "bad-token", "The join code changed. Scan the new one.");
    this.token = b64url(18);
    this.blocked.clear();
    this.changed();
  }

  /** Drop the connection but keep the screen's number; the person can rejoin. */
  disconnect(deviceId: string): void { const c = this.conns.get(deviceId); if (c) this.drop(c, "disconnected", "Disconnected by the host."); }

  /** Forget the screen, and refuse it for the rest of this session. */
  remove(deviceId: string): void {
    if (this.sims.delete(deviceId)) { this.changed(); return; }
    const c = this.conns.get(deviceId);
    if (c) this.drop(c, "removed", "Removed by the host.");
    this.blocked.add(deviceId);
    this.saved.slots = this.saved.slots.filter((s) => s.deviceId !== deviceId);
    this.persist();
    this.changed();
  }

  rename(deviceId: string, name: unknown): void {
    const slot = this.sims.get(deviceId)?.slot ?? this.saved.slots.find((s) => s.deviceId === deviceId);
    const clean = cleanName(name);
    if (!slot || !clean) return;
    slot.name = clean;
    if (!this.sims.has(deviceId)) this.persist();
    const c = this.conns.get(deviceId);
    if (c) this.send(c.ws, { t: "you", number: slot.number, name: slot.name });
    this.changed();
  }

  /** Makes one screen, or all of them, show itself. */
  identify(deviceId?: string): void { for (const c of this.conns.values()) if (!deviceId || c.deviceId === deviceId) this.send(c.ws, { t: "identify" }); }

  /** Pretend screens for trying the app without hardware. They are not saved and end with the session. */
  simulate(kind: SimKind): void {
    const sim = SIMS[kind];
    if (!sim || this.sims.size >= 12) return;
    const number = this.freeNumber();
    if (number === null) return;
    const deviceId = `sim-${b64url(6)}`;
    this.sims.set(deviceId, { slot: { deviceId, number, name: `${sim.name} ${number}` }, caps: cleanCaps({ webrtc: true, fullscreen: true, ...sim.caps }) });
    this.changed();
  }
  clearSimulated(): void { this.sims.clear(); this.changed(); }

  status(): WallStatus {
    const url = this.isRunning() && this.address ? urlFor(this.address, this.boundPort) : null;
    const screens: ScreenInfo[] = [
      ...this.saved.slots.map((s) => {
        const c = this.conns.get(s.deviceId);
        return { deviceId: s.deviceId, number: s.number, name: s.name, connected: !!c, simulated: false, rttMs: c?.rtt ?? null, caps: c?.caps ?? null, limits: c ? limitsOf(c.caps) : [] };
      }),
      ...[...this.sims.values()].map((s) => ({ deviceId: s.slot.deviceId, number: s.slot.number, name: s.slot.name, connected: true, simulated: true, rttMs: null, caps: s.caps, limits: [] })),
    ].sort((a, b) => a.number - b.number);
    return {
      running: this.isRunning(), error: this.error, port: this.saved.port, suggestedPort: this.suggestedPort, iface: this.saved.iface,
      addresses: listAddresses(this.b.networkInterfaces()).map((a) => ({ iface: a.iface, address: a.address, label: a.label })),
      url, joinUrl: url ? `${url}/#k=${this.token}` : null, locked: this.locked, screens,
    };
  }

  // ── http ───────────────────────────────────────────────────────────────────

  private allowedRequest(req: http.IncomingMessage): boolean {
    if (!this.address) return false;
    const host = req.headers.host;
    return hostAllowed(host, { addresses: [this.address.address], port: this.boundPort, names: [] }) && originAllowed(req.headers.origin, host);
  }

  private async onRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (code: number, body: string | Buffer, type = "text/plain; charset=utf-8") => {
      res.writeHead(code, { "content-type": type, "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" });
      res.end(body);
    };
    if (!this.httpLimit.take(req.socket.remoteAddress ?? "?")) return send(429, "Too many requests");
    if (!this.allowedRequest(req)) return send(403, "Forbidden");
    if (req.method !== "GET") return send(405, "Not allowed");
    const url = (req.url ?? "/").split("?")[0]!;
    const rel = url === "/" ? "index.html" : url.slice(1);
    // Only plain names inside the built page folder: no "..", no backslashes, no drive letters, no encoded anything.
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_./-]*$/.test(rel) || rel.split("/").some((p) => p === "" || p.startsWith("."))) return send(404, "Not found");
    const type = MIME[path.extname(rel)];
    if (!type) return send(404, "Not found");
    try { send(200, await fs.readFile(path.join(this.b.webRoot, rel)), type); }
    catch { send(404, rel === "index.html" ? "The screen page has not been built. Run: npm run build" : "Not found"); }
  }

  // ── sockets ────────────────────────────────────────────────────────────────

  private onUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const refuse = (code: number) => { socket.write(`HTTP/1.1 ${code} Refused\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (!this.wss || req.url !== "/ws" || !this.allowedRequest(req)) return refuse(403);
    if (this.unknown >= MAX_UNKNOWN || !this.joinLimit.take(req.socket.remoteAddress ?? "?")) return refuse(429);
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onSocket(ws));
  }

  private send(ws: WebSocket, m: HostMsg): void { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); }
  private bye(ws: WebSocket, code: ByeCode, reason: string): void { this.send(ws, { t: "bye", code, reason }); ws.close(1000); }
  private drop(c: Conn, code: ByeCode, reason: string): void {
    this.conns.delete(c.deviceId);
    this.bye(c.ws, code, reason);
    this.changed();
  }

  private freeNumber(): number | null {
    const used = new Set([...this.saved.slots, ...[...this.sims.values()].map((s) => s.slot)].map((s) => s.number));
    for (let n = 1; n <= MAX_SLOTS; n++) if (!used.has(n)) return n;
    return null;
  }

  private onSocket(ws: WebSocket): void {
    this.unknown++;
    let counted = true;
    const known = () => { if (counted) { counted = false; this.unknown--; } };
    let conn: Conn | null = null;
    const giveUp = setTimeout(() => ws.terminate(), HELLO_MS);
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      clearTimeout(giveUp); known();
      if (conn && this.conns.get(conn.deviceId) === conn) { this.conns.delete(conn.deviceId); this.changed(); }
    });
    ws.on("message", (data, binary) => {
      const m = binary ? null : parseScreenMsg(data.toString());
      if (!conn) {
        if (!m || m.t !== "hello") return ws.terminate();
        clearTimeout(giveUp); known();
        conn = this.join(ws, m);
        return;
      }
      if (this.conns.get(conn.deviceId) !== conn) return;
      if (++conn.msgs > 60) return this.drop(conn, "rate", "Too many messages.");
      conn.lastSeen = this.now();
      if (!m) return;
      if (m.t === "caps") { conn.caps = m.caps; this.changed(); }
      else if (m.t === "name") this.rename(conn.deviceId, m.name);
      else if (m.t === "pong" && conn.ping?.n === m.n) {
        const rtt = Math.max(0, this.now() - conn.ping.at);
        conn.ping = null;
        if (conn.rtt === null || Math.abs(conn.rtt - rtt) > 5) this.changed();
        conn.rtt = rtt;
      }
    });
  }

  private join(ws: WebSocket, m: Extract<ReturnType<typeof parseScreenMsg>, { t: "hello" }>): Conn | null {
    const refuse = (code: ByeCode, reason: string): null => { this.bye(ws, code, reason); return null; };
    if (m.v !== WALL_PROTOCOL) return refuse("version", "Reload this page: the app has been updated.");
    if (!this.token || m.token !== this.token) return refuse("bad-token", "This join link is no longer valid. Scan the code on the DJ computer.");
    let slot = m.deviceId ? this.saved.slots.find((s) => s.deviceId === m.deviceId) : undefined;
    if (m.deviceId && this.blocked.has(m.deviceId)) return refuse("removed", "Removed by the host.");
    const live = slot ? this.conns.get(slot.deviceId) : undefined;
    // The same tab reconnecting takes its place back. A second tab with a copied id is a new screen.
    if (live && live.tab === m.tab) this.drop(live, "replaced", "Opened again.");
    else if (live) slot = undefined;
    if (this.conns.size >= MAX_SCREENS) return refuse("full", `The wall is full (${MAX_SCREENS} screens).`);
    if (!slot) {
      if (this.locked) return refuse("locked", "The wall is locked against new screens.");
      // Make room by forgetting the longest-remembered screen that is not connected.
      if (this.saved.slots.length >= MAX_SLOTS || this.freeNumber() === null) {
        const old = this.saved.slots.findIndex((s) => !this.conns.has(s.deviceId));
        if (old >= 0) this.saved.slots.splice(old, 1);
      }
      const number = this.freeNumber();
      if (number === null) return refuse("full", "The wall is full.");
      slot = { deviceId: b64url(12), number, name: m.name || `Screen ${number}` };
      this.saved.slots.push(slot);
      this.persist();
    } else if (m.name && m.name !== slot.name) { slot.name = m.name; this.persist(); }
    const conn: Conn = { ws, tab: m.tab, deviceId: slot.deviceId, caps: m.caps, rtt: null, lastSeen: this.now(), ping: null, msgs: 0, since: this.now() };
    this.conns.set(slot.deviceId, conn);
    this.send(ws, { t: "welcome", deviceId: slot.deviceId, number: slot.number, name: slot.name });
    this.ping(conn);
    this.changed();
    return conn;
  }

  private ping(c: Conn): void { const n = (c.ping?.n ?? 0) + 1; c.ping = { n, at: this.now() }; this.send(c.ws, { t: "ping", n }); }

  private heartbeat(): void {
    for (const c of [...this.conns.values()]) {
      if (this.now() - c.lastSeen > DEAD_MS) { this.conns.delete(c.deviceId); c.ws.terminate(); this.changed(); continue; }
      c.msgs = 0;
      this.ping(c);
    }
  }
}
