/**
 * DonkeyBillabongDJ Remote — embedded local web server (Electron main process).
 *
 * Responsibilities: bind one LAN interface, authenticate, relay. It owns NO DJ state: the renderer (engine,
 * library, Auto DJ) remains the single authority and publishes snapshots here; commands go back to it over IPC
 * and are validated again there. Nothing in this file touches the audio thread.
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { CommandGate } from "../../src/remote/gate";
import {
  MAX_MESSAGE_BYTES, MIN_PROTOCOL_VERSION, PROTOCOL_VERSION, commandCap, hasCap, parseClientMsg,
  type AckDetail, type Capability, type HostInfo, type LibraryQuery, type RejectCode, type RemoteCommand, type RemoteState, type ServerMsg, type DeckTick,
} from "../../src/remote/protocol";
import { PairingManager, RateLimiter, SessionStore, effectiveCaps, hostAllowed, originAllowed, parseCookie, type DeviceRecord, type PublicDevice } from "./auth";
import { chooseAddress, listAddresses, urlFor, type HostAddress } from "./net";
import { Rolling, type ClientDiag } from "../../src/remote/diag";
import { DEFAULT_AUDIO_SETTINGS, MAX_AUDIO_LISTENERS, allowedSources, hostMuted, sanitiseAudioSettings, sourceAllowed, type AudioClientMsg, type AudioPerm, type AudioServerMsg, type AudioSettings } from "../../src/remote/audio";

export const COOKIE = "dbdj_remote";
const MAX_CLIENTS = 16;
const PING_MS = 3000;
const DEAD_MS = 12_000;
/** A device may start a few listen sessions quickly (start, quality change, reconnect) but not flood the host with them. */
const OFFER_BURST = 4;
const OFFER_REFILL_MS = 3000;
/** Above this much queued data a client is "slow": ticks are dropped; far above it, the client is cut loose. */
const SLOW_BYTES = 64 * 1024;
const CUT_BYTES = 1024 * 1024;

export interface RemoteSettings {
  enabled: boolean;
  /** Start listening when the app starts. Off by default: access is never silently re-opened. */
  startOnLaunch: boolean;
  port: number;
  /** Interface name or address; null = best LAN interface. */
  iface: string | null;
  sessionDays: number;
  /** Master level changes from remote devices are refused while on. */
  protectMaster: boolean;
  /** Mixer / master / deck controls need a deliberate confirm for high-impact actions. */
  confirmHighImpact: boolean;
  /** Remote Audio Output (R2A). Off by default; the mode is always "host" after a restart. */
  audio: AudioSettings;
}
export const DEFAULT_SETTINGS: RemoteSettings = { enabled: false, startOnLaunch: false, port: 8765, iface: null, sessionDays: 30, protectMaster: false, confirmHighImpact: true, audio: { ...DEFAULT_AUDIO_SETTINGS } };

export function sanitiseSettings(raw: unknown): RemoteSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<RemoteSettings>;
  const port = Number(r.port);
  return {
    enabled: r.enabled === true,
    startOnLaunch: r.startOnLaunch === true,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_SETTINGS.port,
    iface: typeof r.iface === "string" && r.iface.length < 80 ? r.iface : null,
    sessionDays: Number.isInteger(r.sessionDays) && r.sessionDays! >= 1 && r.sessionDays! <= 365 ? r.sessionDays! : 30,
    protectMaster: r.protectMaster === true,
    confirmHighImpact: r.confirmHighImpact !== false,
    audio: sanitiseAudioSettings(r.audio),
  };
}

/** What the server needs from the rest of the app. Injected so tests can run it with no Electron. */
export interface Bridge {
  /** Deliver to the renderer (host app). */
  toRenderer(msg: RendererMsg): void;
  networkInterfaces(): NodeJS.Dict<import("node:os").NetworkInterfaceInfo[]>;
  /** Folder containing the built remote web app. */
  webRoot: string;
  /** Opaque artwork hash → JPEG bytes (hash already validated). */
  readArtwork(hash: string): Promise<Buffer | null>;
  hostName: string;
  platform: string;
  appVersion: string;
  loadDevices(): unknown;
  saveDevices(records: DeviceRecord[]): void;
  now?: () => number;
  /** Test seam: the real interface to bind when it differs from the advertised address (default: the address itself). */
  bindHost?: (addr: HostAddress) => string;
}

export type RendererMsg =
  | { type: "cmd"; client: string; id: string; caps: Capability[]; settings: { protectMaster: boolean }; cmd: RemoteCommand }
  | { type: "clients"; count: number; locked: boolean; audio: { enabled: boolean; perms: Record<string, AudioPerm> } }
  | { type: "audio"; client: string; perm: AudioPerm; a: AudioClientMsg }
  | { type: "clientGone"; client: string }
  | { type: "query"; id: string; kind: "search" | "collections" | "collection" | "track" | "waveform"; params: unknown; /** What the asking device may see; decided here (the security boundary), honoured by the host. */ perms: { events: boolean } }
  | { type: "cancel"; id: string }
  | { type: "resync" };

export type FromRenderer =
  | { type: "hostinfo"; info: Pick<HostInfo, "deckCount" | "features"> }
  | { type: "state"; state: RemoteState }
  | { type: "patch"; patch: Partial<RemoteState> }
  | { type: "tick"; decks: DeckTick[]; levels: number[]; master: number; xf: number; at: number }
  | { type: "ack"; client: string; id: string; ok: boolean; reason?: string; code?: RejectCode; detail?: AckDetail }
  | { type: "audio"; client: string; a: AudioServerMsg }
  | { type: "audioLive"; count: number }
  | { type: "queryResult"; id: string; ok: boolean; data?: unknown; error?: string };

interface Client {
  id: string;
  ws: WebSocket;
  device: DeviceRecord;
  caps: Capability[];
  gate: CommandGate;
  ip: string;
  rtt: number | null;
  lastPong: number;
  pingSent: number;
  connectedAt: number;
  hello: boolean;
  layout?: string;
  lastRev: number;
  dropped: number;
  audioMsgs: number;
  audioWindow: number;
  /** Token bucket for listen requests: each one makes the host build a WebRTC connection (R2.1 hardening). */
  offerTokens: number;
  offerAt: number;
  /** Phone-reported diagnostics (bounded), when it last arrived, and host-side command timing. */
  diag: ClientDiag | null;
  diagAt: number;
  proc: Rolling;
  cmdStart: Map<string, number>;
}

export interface ClientInfo {
  id: string; deviceId: string; name: string; ip: string; rtt: number | null; quality: "good" | "fair" | "poor"; connectedSince: number; layout?: string;
  /** Diagnostics (R2.1): host-measured values plus the phone's own bounded self-report. */
  diag: { processingMedianMs: number | null; reconnects: number; heartbeatAgeMs: number | null; remote: ClientDiag | null };
}

export interface RemoteStatus {
  enabled: boolean;
  running: boolean;
  error: string | null;
  port: number;
  suggestedPort: number | null;
  address: HostAddress | null;
  url: string | null;
  addresses: HostAddress[];
  clients: ClientInfo[];
  devices: PublicDevice[];
  pairing: { pin: string; expiresAt: number; url: string; challenge: string } | null;
  approvals: { id: string; name: string; ip: string; createdAt: number }[];
  locked: boolean;
  settings: RemoteSettings;
  rendererReady: boolean;
  hostName: string;
  stats: { messagesIn: number; messagesOut: number; rejected: number; droppedTicks: number; bytesOut: number };
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".map": "application/json" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ws: wss:; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

export class RemoteServer {
  private settings: RemoteSettings = { ...DEFAULT_SETTINGS };
  private http: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private address: HostAddress | null = null;
  private error: string | null = null;
  private suggestedPort: number | null = null;
  private clients = new Map<string, Client>();
  private sessions: SessionStore;
  private pairing: PairingManager;
  private authLimit: RateLimiter;
  private httpLimit: RateLimiter;
  private locked = false;
  private state: RemoteState | null = null;
  private rev = 0;
  private hostInfo: Pick<HostInfo, "deckCount" | "features"> = { deckCount: 4, features: { decks: true, mixer: true, library: true, autodj: true, hotcues: true, headphoneCue: true, artwork: true } };
  private rendererReady = false;
  /** R3A: gzip'd waveform payloads by opaque track id + revision. Bounded; a new analysis gets a new revision, so entries never go stale. */
  private waveCache = new Map<string, Buffer>();
  private waveBytes = 0;
  private waveInflight = new Map<string, Promise<{ rev: string; body: Buffer } | null>>();
  private waveStats = { requests: 0, hits: 0, misses: 0, bytesOut: 0, hostMs: 0 };
  private audioLive = 0;
  /** Connections per device since the server started (reconnect count = connections − 1). Bounded by the device list. */
  private connectCounts = new Map<string, number>();
  private queries = new Map<string, { resolve: (v: { ok: boolean; data?: unknown; error?: string }) => void; timer: ReturnType<typeof setTimeout> }>();
  private pendingAcks = new Map<string, { client: string; id: string; timer: ReturnType<typeof setTimeout> }>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private listeners = new Set<() => void>();
  private nextClient = 1;
  private stats = { messagesIn: 0, messagesOut: 0, rejected: 0, droppedTicks: 0, bytesOut: 0 };
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private now: () => number;

  constructor(private b: Bridge) {
    this.now = b.now ?? Date.now;
    this.sessions = new SessionStore(this.now, (r) => b.saveDevices(r));
    this.sessions.load(b.loadDevices());
    this.pairing = new PairingManager(this.now);
    this.authLimit = new RateLimiter(10, 60_000, this.now);
    this.httpLimit = new RateLimiter(600, 10_000, this.now);
  }

  // ── lifecycle ────────────────────────────────────────────────────────────────

  onStatus(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private changed(): void {
    if (this.statusTimer) return;
    this.statusTimer = setTimeout(() => { this.statusTimer = null; for (const l of this.listeners) try { l(); } catch { /* listener errors never reach the server */ } }, 100);
  }

  configure(patch: Partial<RemoteSettings>): void {
    const audio = patch.audio ? { ...this.settings.audio, ...patch.audio } : this.settings.audio;
    const before = this.settings.audio;
    this.settings = sanitiseSettings({ ...this.settings, ...patch, audio, enabled: this.settings.enabled });
    if (JSON.stringify(before) !== JSON.stringify(this.settings.audio)) this.audioChanged();
    this.changed();
  }
  /** Restores persisted settings without starting (the caller decides). */
  applySaved(raw: unknown): RemoteSettings {
    const r = sanitiseSettings(raw);
    // Never start a session with the host speakers muted: "remote only" must be chosen again each launch.
    this.settings = { ...r, enabled: r.startOnLaunch && r.enabled, audio: { ...r.audio, mode: "host" } };
    return this.settings;
  }
  getSettings(): RemoteSettings { return this.settings; }

  /** Starts listening on the selected interface. Resolves with the final status (never throws). */
  async start(): Promise<RemoteStatus> {
    await this.stop(true);
    this.error = null; this.suggestedPort = null;
    const addrs = listAddresses(this.b.networkInterfaces());
    const addr = chooseAddress(addrs, this.settings.iface);
    if (!addr) { this.error = "No local network connection found. Connect to Wi-Fi or Ethernet and try again."; this.settings.enabled = false; this.changed(); return this.status(); }
    const server = http.createServer((req, res) => { void this.onRequest(req, res); });
    server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.maxHeadersCount = 40;
    server.on("upgrade", (req, socket, head) => this.onUpgrade(req, socket, head));
    server.on("clientError", (_e, socket) => { try { socket.destroy(); } catch { /* ignore */ } });
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: this.b.bindHost?.(addr) ?? addr.address, port: this.settings.port, exclusive: true }, () => { server.off("error", reject); resolve(); });
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      this.error = code === "EADDRINUSE" ? `Port ${this.settings.port} is already in use by another program.` : code === "EACCES" ? `The system refused port ${this.settings.port}.` : `Could not start: ${String((err as Error).message ?? err)}`;
      if (code === "EADDRINUSE") this.suggestedPort = await this.findFreePort(this.b.bindHost?.(addr) ?? addr.address, this.settings.port + 1);
      this.settings.enabled = false; this.address = addr;
      this.changed();
      return this.status();
    }
    server.on("error", (e) => { this.error = `Server error: ${String(e)}`; this.changed(); });
    this.http = server; this.wss = wss; this.address = addr;
    this.settings.enabled = true;
    this.timers.push(setInterval(() => this.heartbeat(), PING_MS));
    this.notifyClients();
    this.b.toRenderer({ type: "resync" });
    this.changed();
    return this.status();
  }

  private findFreePort(host: string, from: number): Promise<number | null> {
    return new Promise((resolve) => {
      let p = from;
      const tryNext = () => {
        if (p > from + 40 || p > 65535) return resolve(null);
        const s = http.createServer();
        s.once("error", () => { p++; tryNext(); });
        s.listen({ host, port: p, exclusive: true }, () => { s.close(() => resolve(p)); });
      };
      tryNext();
    });
  }

  async stop(restarting = false): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const c of [...this.clients.values()]) this.dropClient(c, "Remote access was turned off", 1001);
    for (const q of this.queries.values()) { clearTimeout(q.timer); q.resolve({ ok: false, error: "stopped" }); }
    this.queries.clear();
    this.audioLive = 0;
    for (const p of this.pendingAcks.values()) clearTimeout(p.timer);
    this.pendingAcks.clear();
    const s = this.http, w = this.wss;
    this.http = null; this.wss = null;
    w?.close();
    if (s) await new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections?.(); });
    if (!restarting) { this.settings.enabled = false; this.pairing.cancel(); this.address = null; this.error = null; this.b.toRenderer({ type: "clients", count: 0, locked: this.locked, audio: { enabled: false, perms: {} } }); this.changed(); }
  }

  isRunning(): boolean { return !!this.http?.listening; }

  /** Interfaces or the host IP changed (sleep/wake, DHCP, Wi-Fi switch): re-bind when the old address is gone. */
  async refreshNetwork(): Promise<void> {
    if (!this.settings.enabled && !this.isRunning()) return;
    const addrs = listAddresses(this.b.networkInterfaces());
    const want = chooseAddress(addrs, this.settings.iface);
    const have = this.address;
    if (!this.isRunning() || !want || !have || want.address !== have.address) {
      if (want) { await this.start(); } else { this.error = "Network connection lost. Remote access resumes when you reconnect."; this.changed(); }
    }
  }

  // ── status ───────────────────────────────────────────────────────────────────

  status(): RemoteStatus {
    const ch = this.pairing.current();
    const url = this.address ? urlFor(this.address, this.settings.port) : null;
    return {
      enabled: this.settings.enabled, running: this.isRunning(), error: this.error, port: this.settings.port, suggestedPort: this.suggestedPort,
      address: this.address, url, addresses: listAddresses(this.b.networkInterfaces()),
      clients: [...this.clients.values()].filter((c) => c.hello).map((c) => ({
        id: c.id, deviceId: c.device.id, name: c.device.name, ip: c.ip, rtt: c.rtt, connectedSince: c.connectedAt, layout: c.layout,
        quality: c.rtt === null ? "fair" : c.rtt < 80 ? "good" : c.rtt < 250 ? "fair" : "poor",
        diag: { processingMedianMs: c.proc.median(), reconnects: Math.max(0, (this.connectCounts.get(c.device.id) ?? 1) - 1), heartbeatAgeMs: Math.max(0, this.now() - c.lastPong), remote: c.diag },
      })),
      devices: this.sessions.records().map((d) => this.publicDevice(d)),
      pairing: ch && url ? { pin: ch.pin, expiresAt: ch.expiresAt, challenge: ch.id, url: `${url}/?c=${ch.id}` } : null,
      approvals: this.pairing.pendingApprovals().map((a) => ({ id: a.id, name: a.name, ip: a.ip, createdAt: a.createdAt })),
      locked: this.locked, settings: this.settings, rendererReady: this.rendererReady, hostName: this.b.hostName, stats: { ...this.stats },
    };
  }
  private publicDevice(d: DeviceRecord): PublicDevice {
    const { tokenHash: _t, ...rest } = d;
    return { ...rest, connected: [...this.clients.values()].some((c) => c.device.id === d.id && c.hello), effectiveCaps: effectiveCaps(d) };
  }

  // ── host-side controls (from the desktop UI) ─────────────────────────────────

  /** Clears pairing / request throttles (used by tests and the "reset diagnostics" action). */
  resetRateLimits(): void { this.authLimit.reset(); this.httpLimit.reset(); }
  newPairing(profile?: string) { this.pairing.create(profile); this.changed(); return this.status().pairing; }
  cancelPairing(): void { this.pairing.cancel(); this.changed(); }
  decide(id: string, approve: boolean, profile?: string): void { this.pairing.decide(id, approve, profile); this.changed(); }
  setLocked(locked: boolean): void {
    this.locked = locked;
    this.notifyClients();
    for (const c of this.clients.values()) this.send(c, { t: "locked", locked });
    this.changed();
  }
  disconnectDevice(deviceId: string): void { for (const c of [...this.clients.values()]) if (c.device.id === deviceId) this.dropClient(c, "Disconnected by the host", 4001); this.changed(); }
  disconnectAll(): void { for (const c of [...this.clients.values()]) this.dropClient(c, "Disconnected by the host", 4001); this.changed(); }
  revokeDevice(deviceId: string): void { this.sessions.revoke(deviceId); for (const c of [...this.clients.values()]) if (c.device.id === deviceId) this.dropClient(c, "Access revoked", 4003); this.changed(); }
  revokeAll(): void { this.sessions.revokeAll(); this.disconnectAll(); this.changed(); }
  setDevice(deviceId: string, patch: { name?: string; profile?: string; caps?: Capability[] | null; audio?: AudioPerm }): void {
    const d = this.sessions.get(deviceId);
    if (!d) return;
    const audioBefore = d.audio;
    if (patch.audio !== undefined) this.sessions.setAudio(deviceId, patch.audio);
    if (patch.name) this.sessions.rename(deviceId, patch.name);
    if (patch.profile) this.sessions.setProfile(deviceId, patch.profile, patch.caps === undefined ? d.caps : patch.caps);
    for (const c of this.clients.values()) if (c.device.id === deviceId) { const nd = this.sessions.get(deviceId); if (nd) { c.device = nd; c.caps = effectiveCaps(nd); this.sendWelcome(c); } }
    if (this.sessions.get(deviceId)?.audio !== audioBefore) this.audioChanged();
    this.changed();
  }

  // ── Remote Audio Output (relay + permissions only; the stream itself is made in the renderer) ──

  private perm(c: Client): AudioPerm { return this.sessions.get(c.device.id)?.audio ?? "off"; }
  private notifyClients(): void {
    const perms: Record<string, AudioPerm> = {};
    for (const c of this.clients.values()) perms[c.id] = this.perm(c);
    this.b.toRenderer({ type: "clients", count: this.clients.size, locked: this.locked, audio: { enabled: this.settings.audio.enabled, perms } });
  }
  private availFor(c: Client): AudioServerMsg {
    const perm = this.settings.audio.enabled ? this.perm(c) : "off";
    return { op: "avail", enabled: this.settings.audio.enabled, perm, mode: this.settings.audio.mode, sources: allowedSources(perm, this.hostInfo.deckCount), hostMuted: hostMuted(this.settings.audio, this.audioLive), defaultQuality: this.settings.audio.quality };
  }
  private sendAvail(c: Client): void { if (c.hello) this.send(c, { t: "audio", a: this.availFor(c) }); }
  /** Audio settings or permissions changed: tell the renderer (it tears down listeners that lost access) and every phone. */
  private audioChanged(): void {
    this.notifyClients();
    for (const c of this.clients.values()) this.sendAvail(c);
  }
  private onAudio(c: Client, a: AudioClientMsg): void {
    const fail = (code: Extract<AudioServerMsg, { op: "error" }>["code"], reason: string) => { this.stats.rejected++; this.send(c, { t: "audio", a: { op: "error", code, reason } }); };
    if (!c.hello) return;
    if (!this.sessions.verifyId(c.device.id)) return this.dropClient(c, "Session expired", 4003);
    // Light rate limit: signalling is a handful of messages per session; 30 per 10 s is generous.
    const t = this.now();
    if (t - c.audioWindow > 10_000) { c.audioWindow = t; c.audioMsgs = 0; }
    if (++c.audioMsgs > 30) return fail("rate", "Too many audio requests");
    const perm = this.perm(c);
    if (a.op === "leave") { this.b.toRenderer({ type: "audio", client: c.id, perm, a }); return; }
    if (a.op === "report") { if (perm !== "off" && this.settings.audio.enabled) this.b.toRenderer({ type: "audio", client: c.id, perm, a }); return; }
    if (!this.settings.audio.enabled) return fail("disabled", "Remote audio is turned off on the host");
    if (perm === "off") return fail("forbidden", "This device is not allowed to listen");
    if (a.op === "offer" && !sourceAllowed(perm, a.source, this.hostInfo.deckCount)) return fail("forbidden", "This device may only listen to the master mix");
    if (a.op === "set" && a.source && !sourceAllowed(perm, a.source, this.hostInfo.deckCount)) return fail("forbidden", "This device may only listen to the master mix");
    if (!this.rendererReady) return fail("failed", "The host app is not ready");
    if (a.op === "offer") {
      c.offerTokens = Math.min(OFFER_BURST, c.offerTokens + (t - c.offerAt) / OFFER_REFILL_MS); c.offerAt = t;
      if (c.offerTokens < 1) return fail("rate", "Too many listen requests. Wait a few seconds and try again.");
      c.offerTokens -= 1;
    }
    this.b.toRenderer({ type: "audio", client: c.id, perm, a });
  }

  // ── renderer → server ────────────────────────────────────────────────────────

  fromRenderer(m: FromRenderer): void {
    switch (m.type) {
      case "hostinfo": this.hostInfo = m.info; this.rendererReady = true; this.changed(); break;
      case "state": this.state = m.state; this.rev++; this.rendererReady = true; this.broadcast({ t: "state", rev: this.rev, full: true, state: m.state }); this.changed(); break;
      case "patch": {
        if (!this.state) return;
        const base = this.rev;
        this.state = { ...this.state, ...m.patch };
        this.rev++;
        this.broadcast({ t: "patch", rev: this.rev, base, patch: m.patch });
        break;
      }
      case "tick": this.broadcast({ t: "tick", rev: this.rev, at: m.at, decks: m.decks, levels: m.levels, master: m.master, xf: m.xf }, true); break;
      case "ack": {
        const c = this.clients.get(m.client);
        this.pendingAcks.delete(`${m.client}:${m.id}`);
        if (c) { const t0 = c.cmdStart.get(m.id); if (t0 !== undefined) { c.cmdStart.delete(m.id); c.proc.push(this.now() - t0); } this.send(c, { t: "ack", id: m.id, ok: m.ok, reason: m.reason, code: m.code, detail: boundedDetail(m.detail) }); }
        break;
      }
      case "audio": { const c = this.clients.get(m.client); if (c) this.send(c, { t: "audio", a: m.a }); break; }
      case "audioLive": { const n = Math.max(0, Math.min(MAX_AUDIO_LISTENERS, Math.floor(Number(m.count) || 0))); if (n !== this.audioLive) { this.audioLive = n; for (const c of this.clients.values()) this.sendAvail(c); this.changed(); } break; }
      case "queryResult": {
        const q = this.queries.get(m.id);
        if (q) { clearTimeout(q.timer); this.queries.delete(m.id); q.resolve({ ok: m.ok, data: m.data, error: m.error }); }
        break;
      }
    }
  }

  private query(kind: "search" | "collections" | "collection" | "track" | "waveform", params: unknown, perms: { events: boolean }, signal?: AbortSignal): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    if (!this.rendererReady) return Promise.resolve({ ok: false, error: "The host app is not ready" });
    const id = `q${this.nextClient++}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.queries.delete(id); this.b.toRenderer({ type: "cancel", id }); resolve({ ok: false, error: "timeout" }); }, 8000);
      this.queries.set(id, { resolve, timer });
      signal?.addEventListener("abort", () => { if (this.queries.delete(id)) { clearTimeout(timer); this.b.toRenderer({ type: "cancel", id }); resolve({ ok: false, error: "cancelled" }); } }, { once: true });
      this.b.toRenderer({ type: "query", id, kind, params, perms });
    });
  }

  // ── HTTP ─────────────────────────────────────────────────────────────────────

  private policy() { return { addresses: this.address ? [this.address.address] : [], port: this.settings.port, names: [] as string[] }; }
  private ipOf(req: http.IncomingMessage): string { return (req.socket.remoteAddress ?? "").replace(/^::ffff:/, ""); }
  private baseHeaders(): Record<string, string> {
    return { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": CSP, "X-Frame-Options": "DENY", "Cross-Origin-Resource-Policy": "same-origin", "Permissions-Policy": "camera=(), microphone=(), geolocation=()" };
  }
  private rememberWave(key: string, body: Buffer): void {
    const old = this.waveCache.get(key); if (old) this.waveBytes -= old.length;
    this.waveCache.delete(key); this.waveCache.set(key, body); this.waveBytes += body.length;
    // ~32 tracks or 24 MB, whichever comes first (oldest out).
    while ((this.waveCache.size > 32 || this.waveBytes > 24 * 1024 * 1024) && this.waveCache.size > 1) { const k = this.waveCache.keys().next().value as string; this.waveBytes -= this.waveCache.get(k)!.length; this.waveCache.delete(k); }
  }
  waveformStats() { return { ...this.waveStats, cached: this.waveCache.size, cachedBytes: this.waveBytes }; }
  private json(res: http.ServerResponse, code: number, body: unknown, extra: Record<string, string | string[]> = {}): void {
    const data = JSON.stringify(body);
    res.writeHead(code, { ...this.baseHeaders(), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra });
    res.end(data);
  }
  private authDevice(req: http.IncomingMessage): DeviceRecord | null { return this.sessions.verify(parseCookie(req.headers.cookie, COOKIE)); }
  private setCookie(token: string): string {
    return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${this.settings.sessionDays * 86400}`;
  }
  private async readBody(req: http.IncomingMessage, max = 2048): Promise<unknown | null> {
    return new Promise((resolve) => {
      let size = 0; const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => { size += c.length; if (size > max) { resolve(null); req.destroy(); } else chunks.push(c); });
      req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { resolve(null); } });
      req.on("error", () => resolve(null));
    });
  }

  private async onRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const ip = this.ipOf(req);
      if (!hostAllowed(req.headers.host, this.policy())) { res.writeHead(421, this.baseHeaders()); res.end("Misdirected request"); this.stats.rejected++; return; }
      if (!this.httpLimit.take(ip)) { res.writeHead(429, { ...this.baseHeaders(), "Retry-After": "5" }); res.end("Too many requests"); this.stats.rejected++; return; }
      const url = new URL(req.url ?? "/", "http://x");
      const method = req.method ?? "GET";
      if (url.pathname.startsWith("/api/")) {
        // State-changing requests and all authenticated reads must be same-origin.
        if (!originAllowed(req.headers.origin as string | undefined, req.headers.host)) { this.stats.rejected++; return this.json(res, 403, { error: "cross-origin request refused" }); }
        if (method !== "GET" && method !== "POST") { res.writeHead(405, this.baseHeaders()); res.end(); return; }
        return await this.api(req, res, url, ip, method);
      }
      if (method !== "GET" && method !== "HEAD") { res.writeHead(405, this.baseHeaders()); res.end(); return; }
      await this.serveStatic(res, url.pathname, method === "HEAD");
    } catch (err) {
      try { this.json(res, 500, { error: "internal error" }); } catch { /* socket gone */ }
      void err;
    }
  }

  private async api(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ip: string, method: string): Promise<void> {
    const p = url.pathname;
    if (p === "/api/info" && method === "GET") return this.json(res, 200, { app: "DonkeyBillabongDJ Remote", protocol: PROTOCOL_VERSION, minProtocol: MIN_PROTOCOL_VERSION, locked: this.locked });
    if (p === "/api/session" && method === "GET") {
      const d = this.authDevice(req);
      if (!d) return this.json(res, 200, { paired: false });
      this.sessions.touch(d.id, ip);
      return this.json(res, 200, { paired: true, device: { id: d.id, name: d.name, profile: d.profile }, caps: effectiveCaps(d), expiresAt: d.expiresAt });
    }
    if (p === "/api/pair" && method === "POST") {
      if (!this.authLimit.take(`pair:${ip}`)) { this.stats.rejected++; return this.json(res, 429, { error: "Too many attempts. Wait a minute and try again." }); }
      const body = (await this.readBody(req)) as { pin?: unknown; challenge?: unknown; name?: unknown } | null;
      if (!body || typeof body.pin !== "string") return this.json(res, 400, { error: "A pairing PIN is required." });
      const r = this.pairing.redeem(body.pin.trim(), typeof body.challenge === "string" ? body.challenge : undefined);
      if (!r.ok) { this.stats.rejected++; this.changed(); return this.json(res, 401, { error: r.reason === "expired" ? "That pairing code has expired. Ask the host for a new one." : r.reason === "locked" ? "Too many wrong PINs. Ask the host for a new code." : r.reason === "used" ? "That code was already used." : r.reason === "stale" ? "This page came from an older QR code. On the DJ computer press “Pair a new device…” once, then scan the QR code that is showing now." : "Wrong PIN." }); }
      const { device, token } = this.sessions.issue(typeof body.name === "string" ? body.name : "Phone", r.profile, ip, String(req.headers["user-agent"] ?? ""), this.settings.sessionDays);
      this.changed();
      return this.json(res, 200, { ok: true, device: { id: device.id, name: device.name, profile: device.profile } }, { "Set-Cookie": this.setCookie(token) });
    }
    if (p === "/api/pair/request" && method === "POST") {
      if (!this.authLimit.take(`req:${ip}`)) { this.stats.rejected++; return this.json(res, 429, { error: "Too many requests." }); }
      const body = (await this.readBody(req)) as { name?: unknown } | null;
      const r = this.pairing.requestApproval(typeof body?.name === "string" ? body.name : "Phone", ip, String(req.headers["user-agent"] ?? ""));
      this.changed();
      return this.json(res, 200, { id: r.id });
    }
    if (p === "/api/pair/status" && method === "GET") {
      const id = url.searchParams.get("id") ?? "";
      const a = this.pairing.approval(id);
      if (!a) return this.json(res, 200, { status: "expired" });
      if (a.status === "pending") return this.json(res, 200, { status: "pending" });
      if (a.status === "denied") { this.pairing.consumeApproval(id); return this.json(res, 200, { status: "denied" }); }
      this.pairing.consumeApproval(id);
      const { device, token } = this.sessions.issue(a.name, a.profile, ip, a.ua, this.settings.sessionDays);
      this.changed();
      return this.json(res, 200, { status: "approved", device: { id: device.id, name: device.name } }, { "Set-Cookie": this.setCookie(token) });
    }
    if (p === "/api/logout" && method === "POST") {
      const d = this.authDevice(req);
      if (d) this.revokeDevice(d.id);
      return this.json(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
    }

    // Everything below needs a valid session.
    const dev = this.authDevice(req);
    if (!dev) { this.stats.rejected++; return this.json(res, 401, { error: "Not paired", code: "unauthorised" }); }
    this.sessions.touch(dev.id, ip);
    const caps = effectiveCaps(dev);
    if (p === "/api/library/search" && method === "GET") {
      if (!hasCap(caps, "library.browse")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const q = parseSearch(url.searchParams);
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });
      if (q.collection && !hasCap(caps, "collections.browse") && !/^[A-Za-z0-9_-]{1,64}$/.test(q.collection)) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      if (q.collection && /^[a-z]{1,3}:/.test(q.collection) && !hasCap(caps, "collections.browse")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const r = await this.query("search", q, { events: hasCap(caps, "events.view") }, ac.signal);
      if (!r.ok) return this.json(res, r.error === "cancelled" ? 499 : 503, { error: r.error ?? "unavailable" });
      return this.json(res, 200, r.data);
    }
    if (p === "/api/collections" && method === "GET") {
      if (!hasCap(caps, "collections.browse") && !hasCap(caps, "library.browse")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const r = await this.query("collections", {}, { events: hasCap(caps, "events.view") });
      return r.ok ? this.json(res, 200, r.data) : this.json(res, 503, { error: r.error ?? "unavailable" });
    }
    let pDecoded = p; try { pDecoded = decodeURIComponent(p); } catch { /* matched below as not found */ }
    const one = /^\/api\/collections\/([A-Za-z0-9:_.-]{1,220})$/.exec(pDecoded);
    if (one && method === "GET") {
      if (!hasCap(caps, "collections.browse")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const r = await this.query("collection", { id: one[1] }, { events: hasCap(caps, "events.view") });
      return r.ok ? this.json(res, 200, r.data) : this.json(res, 503, { error: r.error ?? "unavailable" });
    }
    const trk = /^\/api\/track\/([a-z0-9]{8,24})$/.exec(p);
    if (trk && method === "GET") {
      if (!hasCap(caps, "library.browse")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const r = await this.query("track", { id: trk[1] }, { events: hasCap(caps, "events.view") });
      return r.ok ? this.json(res, 200, r.data) : this.json(res, 503, { error: r.error ?? "unavailable" });
    }
    const wav = /^\/api\/waveform\/([a-z0-9]{8,24})$/.exec(p);
    if (wav && method === "GET") {
      if (!hasCap(caps, "view")) return this.json(res, 403, { error: "Not permitted", code: "forbidden" });
      const want = /^[a-f0-9]{8}$/.test(url.searchParams.get("rev") ?? "") ? url.searchParams.get("rev")! : "";
      this.waveStats.requests++;
      const hit = want ? this.waveCache.get(`${wav[1]}:${want}`) : undefined;
      let got: { rev: string; body: Buffer } | null;
      if (hit) { this.waveStats.hits++; got = { rev: want, body: hit }; }
      else {
        this.waveStats.misses++;
        const k = wav[1];
        let pending = this.waveInflight.get(k);
        if (!pending) {
          if (this.waveInflight.size >= 6) return this.json(res, 429, { error: "Busy" }, { "Retry-After": "1" });
          const t0 = this.now();
          pending = this.query("waveform", { id: k }, { events: false }).then(async (r) => {
            this.waveStats.hostMs += this.now() - t0;
            const d = r.data as { rev?: string; b64?: string; gone?: boolean } | undefined;
            if (!r.ok || !d?.rev || !d.b64 || !/^[a-f0-9]{8}$/.test(d.rev)) return null;
            const body = await promisify(gzip)(Buffer.from(d.b64, "base64"));
            this.rememberWave(`${k}:${d.rev}`, body);
            return { rev: d.rev, body };
          }).finally(() => this.waveInflight.delete(k));
          this.waveInflight.set(k, pending);
        }
        got = await pending;
      }
      if (!got) { res.writeHead(404, { ...this.baseHeaders(), "Cache-Control": "no-store" }); res.end(); return; }
      this.waveStats.bytesOut += got.body.length;
      const exact = got.rev === want;
      res.writeHead(200, { ...this.baseHeaders(), "Content-Type": "application/octet-stream", "Content-Encoding": "gzip", "Content-Length": String(got.body.length), "X-Wave-Rev": got.rev, "Cache-Control": exact ? "private, max-age=31536000, immutable" : "no-store", Vary: "Accept-Encoding" });
      res.end(got.body);
      return;
    }
    const art = /^\/api\/art\/([a-f0-9]{40})$/.exec(p);
    if (art && method === "GET") {
      if (!hasCap(caps, "library.browse") && !hasCap(caps, "view")) return this.json(res, 403, { error: "Not permitted" });
      const data = await this.b.readArtwork(art[1]);
      if (!data) { res.writeHead(404, this.baseHeaders()); res.end(); return; }
      res.writeHead(200, { ...this.baseHeaders(), "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" });
      res.end(data);
      return;
    }
    return this.json(res, 404, { error: "Not found" });
  }

  private async serveStatic(res: http.ServerResponse, pathname: string, headOnly: boolean): Promise<void> {
    let rel: string;
    try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400, this.baseHeaders()); res.end(); return; }
    if (rel.includes("\0") || rel.includes("\\")) { res.writeHead(400, this.baseHeaders()); res.end(); return; }
    if (rel === "/" || rel === "") rel = "/index.html";
    const root = path.resolve(this.b.webRoot);
    const full = path.resolve(root, "." + rel);
    // Path traversal: the resolved file must stay inside the web root.
    if (full !== root && !full.startsWith(root + path.sep)) { res.writeHead(403, this.baseHeaders()); res.end(); return; }
    try {
      const st = await fs.stat(full);
      if (!st.isFile()) throw new Error("not a file");
      const ext = path.extname(full).toLowerCase();
      if (ext === ".map") { res.writeHead(404, this.baseHeaders()); res.end(); return; }
      const immutable = /\/assets\//.test(rel);
      res.writeHead(200, { ...this.baseHeaders(), "Content-Type": MIME[ext] ?? "application/octet-stream", "Content-Length": String(st.size), "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
      if (headOnly) return void res.end();
      res.end(await fs.readFile(full));
    } catch {
      // Single-page app: unknown paths without an extension fall back to the shell.
      if (!path.extname(rel) && rel !== "/index.html") return this.serveStatic(res, "/index.html", headOnly);
      res.writeHead(404, this.baseHeaders()); res.end("Not found");
    }
  }

  // ── WebSocket ────────────────────────────────────────────────────────────────

  private onUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const refuse = (code: number, text: string) => { try { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ } socket.destroy(); this.stats.rejected++; };
    const ip = this.ipOf(req);
    if (!hostAllowed(req.headers.host, this.policy())) return refuse(421, "Misdirected Request");
    // Browsers always send Origin on WebSocket; a mismatch is a cross-site WebSocket hijack attempt.
    if (!originAllowed(req.headers.origin as string | undefined, req.headers.host)) return refuse(403, "Forbidden");
    if (!this.httpLimit.take(ip)) return refuse(429, "Too Many Requests");
    if (new URL(req.url ?? "/", "http://x").pathname !== "/ws") return refuse(404, "Not Found");
    const device = this.authDevice(req);
    if (!device) return refuse(401, "Unauthorized");
    if (this.clients.size >= MAX_CLIENTS) return refuse(503, "Service Unavailable");
    const wss = this.wss;
    if (!wss) return refuse(503, "Service Unavailable");
    wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, device, ip));
  }

  private onConnection(ws: WebSocket, device: DeviceRecord, ip: string): void {
    const id = `c${this.nextClient++}`;
    const c: Client = { id, ws, device, caps: effectiveCaps(device), gate: new CommandGate({ now: this.now }), ip, rtt: null, lastPong: this.now(), pingSent: 0, connectedAt: this.now(), hello: false, lastRev: 0, dropped: 0, audioMsgs: 0, audioWindow: 0, offerTokens: OFFER_BURST, offerAt: this.now(), diag: null, diagAt: 0, proc: new Rolling(30), cmdStart: new Map() };
    this.clients.set(id, c);
    const seen = this.connectCounts.get(device.id) ?? 0;
    this.connectCounts.set(device.id, seen + 1);
    this.sessions.touch(device.id, ip);
    ws.on("message", (data, isBinary) => { if (isBinary) return this.dropClient(c, "binary frames are not supported", 1003); this.onMessage(c, data.toString("utf8")); });
    ws.on("pong", () => { const t = this.now(); c.rtt = c.pingSent ? Math.max(0, t - c.pingSent) : c.rtt; c.lastPong = t; });
    ws.on("close", () => this.onClose(c));
    ws.on("error", () => this.onClose(c));
    this.notifyClients();
    this.changed();
  }

  private onClose(c: Client): void {
    if (!this.clients.delete(c.id)) return;
    for (const k of [...this.pendingAcks.keys()]) if (k.startsWith(`${c.id}:`)) { clearTimeout(this.pendingAcks.get(k)!.timer); this.pendingAcks.delete(k); }
    // Held momentary buttons are released by the renderer; no queued command survives the connection.
    this.b.toRenderer({ type: "clientGone", client: c.id });
    this.notifyClients();
    this.changed();
  }

  private dropClient(c: Client, reason: string, code = 1000): void {
    try { this.send(c, { t: "bye", reason }); c.ws.close(code, reason.slice(0, 100)); } catch { /* already closed */ }
    this.onClose(c);
    try { c.ws.terminate(); } catch { /* ignore */ }
  }

  private heartbeat(): void {
    const t = this.now();
    for (const c of [...this.clients.values()]) {
      // Re-check the session on every beat: revoked or expired devices are cut off even mid-connection.
      if (!this.sessions.verifyId(c.device.id)) { this.dropClient(c, "Session expired", 4003); continue; }
      if (t - c.lastPong > DEAD_MS) { this.dropClient(c, "Connection timed out", 1001); continue; }
      c.pingSent = t;
      try { c.ws.ping(); } catch { /* closing */ }
    }
    this.changed();
  }

  private send(c: Client, m: ServerMsg): void {
    if (c.ws.readyState !== c.ws.OPEN) return;
    const data = JSON.stringify(m);
    this.stats.messagesOut++; this.stats.bytesOut += data.length;
    c.ws.send(data);
  }

  private broadcast(m: ServerMsg, droppable = false): void {
    if (!this.clients.size) return;
    const data = JSON.stringify(m);
    for (const c of this.clients.values()) {
      if (!c.hello || c.ws.readyState !== c.ws.OPEN) continue;
      const q = c.ws.bufferedAmount;
      if (q > CUT_BYTES) { this.dropClient(c, "Connection too slow", 1013); continue; }
      if (droppable && q > SLOW_BYTES) { c.dropped++; this.stats.droppedTicks++; continue; }
      if (m.t === "patch" && q > SLOW_BYTES * 4 && this.state) { this.sendFull(c); continue; } // never let a slow client fall behind on patches
      this.stats.messagesOut++; this.stats.bytesOut += data.length;
      c.ws.send(data);
    }
  }

  private sendWelcome(c: Client): void {
    const info: HostInfo = { name: this.b.hostName, platform: this.b.platform, appVersion: this.b.appVersion, deckCount: this.hostInfo.deckCount, features: this.hostInfo.features };
    const t = this.now();
    this.send(c, { t: "welcome", v: PROTOCOL_VERSION, session: c.device.id, caps: c.caps, profile: c.device.profile, host: info, now: t, serverTime: t, locked: this.locked });
  }
  private sendFull(c: Client): void { if (this.state) this.send(c, { t: "state", rev: this.rev, full: true, state: this.state }); }

  private onMessage(c: Client, text: string): void {
    this.stats.messagesIn++;
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return this.dropClient(c, "malformed message", 1007); }
    const m = parseClientMsg(raw);
    if (!m.ok) {
      this.stats.rejected++;
      if (raw && typeof raw === "object" && (raw as { t?: unknown }).t === "cmd" && typeof (raw as { id?: unknown }).id === "string") return this.send(c, { t: "ack", id: String((raw as { id: string }).id).slice(0, 64), ok: false, reason: m.reason, code: "invalid" });
      return;
    }
    const msg = m.value;
    switch (msg.t) {
      case "hello":
        if (msg.v < MIN_PROTOCOL_VERSION) return this.dropClient(c, "Update the remote app: protocol too old", 4000);
        c.gate.setClockOffset(msg.now); c.hello = true; c.layout = msg.layout;
        this.sendWelcome(c); this.sendFull(c); this.sendAvail(c); this.changed();
        return;
      case "ping": {
        const t = this.now();
        this.send(c, { t: "pong", n: msg.n, now: msg.now, serverTime: t });
        return;
      }
      case "resync": this.sendFull(c); return;
      case "audio": return this.onAudio(c, msg.a);
      case "diag": { const t = this.now(); if (c.hello && t - c.diagAt >= 1500) { c.diagAt = t; c.diag = msg.d; this.changed(); } return; }
      case "cmd": return this.onCommand(c, msg);
    }
  }

  private onCommand(c: Client, msg: { id: string; seq: number; ts: number; c: RemoteCommand }): void {
    const reject = (code: RejectCode, reason: string) => { this.stats.rejected++; this.send(c, { t: "ack", id: msg.id, ok: false, reason, code }); };
    if (!c.hello) return reject("invalid", "Say hello first");
    if (!this.sessions.verifyId(c.device.id)) return this.dropClient(c, "Session expired", 4003);
    if (this.locked) return reject("locked", "Remote control is locked by the host");
    const need = commandCap(msg.c, this.hostInfo.deckCount);
    if (!need) return reject("unknown", "That control is not available remotely");
    if (!hasCap(c.caps, need.cap) || (need.cap === "master" && this.settings.protectMaster)) return reject("forbidden", need.cap === "master" && this.settings.protectMaster ? "Master level is protected by the host" : "This device is not allowed to do that");
    const control = msg.c.k === "bus" ? msg.c.a : msg.c.k === "load" ? `load${msg.c.deck}` : msg.c.k === "scratch" ? `scratch${msg.c.deck}` : `autodj.${msg.c.a}`;
    const g = c.gate.check(msg, control, need.absolute);
    if (!g.ok) return reject(g.code, g.reason);
    if (need.confirm && this.settings.confirmHighImpact && !(msg.c as { confirm?: boolean }).confirm) return reject("confirm", "Confirmation required");
    const key = `${c.id}:${msg.id}`;
    this.pendingAcks.set(key, { client: c.id, id: msg.id, timer: setTimeout(() => { this.pendingAcks.delete(key); this.send(c, { t: "ack", id: msg.id, ok: false, reason: "The host did not respond", code: "unavailable" }); }, 4000) });
    if (c.cmdStart.size >= 64) c.cmdStart.clear(); // bounded even if the renderer never answers
    c.cmdStart.set(msg.id, this.now());
    this.b.toRenderer({ type: "cmd", client: c.id, id: msg.id, caps: c.caps, settings: { protectMaster: this.settings.protectMaster }, cmd: msg.c });
  }
}

/** A batch result from the renderer, re-bounded here before it reaches a phone. */
function boundedDetail(d: unknown): AckDetail | undefined {
  if (!d || typeof d !== "object") return undefined;
  const x = d as Partial<AckDetail>;
  if (!Number.isInteger(x.added) || !Array.isArray(x.rejected)) return undefined;
  return { added: Math.max(0, Math.min(1000, x.added as number)), queueLength: Number.isInteger(x.queueLength) ? x.queueLength : undefined, rejected: x.rejected.slice(0, 50).map((r) => ({ id: String(r?.id ?? "").slice(0, 24), reason: String(r?.reason ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 100) })) };
}

/** Query string → typed, bounded library query (never trusts the caller). */
export function parseSearch(sp: URLSearchParams): LibraryQuery {
  const s = (k: string, max = 80) => { const v = sp.get(k); return v ? v.slice(0, max) : undefined; };
  const n = (k: string) => { const v = sp.get(k); if (v === null || v === "") return undefined; const x = Number(v); return Number.isFinite(x) ? x : undefined; };
  const sort = sp.get("sort");
  const out: LibraryQuery = {
    q: s("q"), artist: s("artist"), album: s("album"), genre: s("genre"), key: s("key", 8), collection: s("collection"),
    bpmMin: n("bpmMin"), bpmMax: n("bpmMax"), yearMin: n("yearMin"), yearMax: n("yearMax"), energyMin: n("energyMin"),
    sort: sort === "title" || sort === "artist" || sort === "bpm" || sort === "added" || sort === "year" ? sort : undefined,
    dir: sp.get("dir") === "desc" ? "desc" : "asc",
    energyMax: n("energyMax"), ratingMin: n("ratingMin"), tag: sp.get("tag") && /^[A-Za-z0-9_-]{1,64}$/.test(sp.get("tag")!) ? sp.get("tag")! : undefined,
    family: ["approved", "unsuitable", "unreviewed"].includes(sp.get("family") ?? "") ? (sp.get("family") as LibraryQuery["family"]) : undefined,
    content: ["clean", "explicit", "unverified"].includes(sp.get("content") ?? "") ? (sp.get("content") as LibraryQuery["content"]) : undefined,
    analysis: ["analysed", "unanalysed"].includes(sp.get("analysis") ?? "") ? (sp.get("analysis") as LibraryQuery["analysis"]) : undefined,
    offset: Math.max(0, Math.min(1_000_000, Math.floor(n("offset") ?? 0))),
    limit: Math.max(1, Math.min(50, Math.floor(n("limit") ?? 30))),
  };
  return out;
}
