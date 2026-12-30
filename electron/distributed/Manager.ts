/**
 * Orchestrates distributed mode in the main process: the operating mode, the Master endpoint, discovery, pairing
 * and the Desktop Remote's session. Electron-free (everything it needs is injected) so the full workflow is tested over
 * real TLS sockets. ipc.ts is a thin wrapper around it.
 *
 * Switching mode never touches playback: the renderer decides whether a switch is allowed (it knows if a deck is
 * playing); main only starts or stops listeners and sessions.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NetworkInterfaceInfo } from "node:os";
import { DIST_MIN_PROTOCOL, DIST_PROTOCOL, isRole, type Role } from "../../src/distributed/contracts";
import { judge, parseManualAddress, type HostAdvert } from "../../src/distributed/discovery";
import { isOperatingMode, type OperatingMode } from "../../src/distributed/mode";
import type { DistDiscoveredDto, DistPairingStageDto, DistProbeDto, DistSettingsDto, DistStatusDto, DistTrustedHostDto, HostRelayEvent } from "../../src/distributed/bridge";
import { DesktopDeviceStore, DesktopPairing } from "./devices";
import { DesktopHost, type HostSink } from "./DesktopHost";
import { awaitApproval, probeHost, requestPairing, type Endpoint } from "./DesktopClient";
import { ClientSession, type SessionState } from "./ClientSession";
import { ServiceRelay } from "./serviceRelay";
import { ImportStage, type StageDestination } from "./importStage";
import { deskCoalesceKey } from "../../src/distributed/live/rules";
import type { TopicUpdate } from "../../src/distributed/service";
import { DiscoveryService, type BonjourFactory } from "./discoveryService";
import { fingerprintOfPem, shortFingerprint, type HostIdentity } from "./cert";
import { DistStore, sanitiseSettings, type DistSettings, type TrustedHost } from "./store";
import { chooseAddress, listAddresses } from "../remote/net";

export interface ManagerDeps {
  store: DistStore;
  interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
  app: { version: string; platform: string; hostName: string };
  toRenderer: (e: HostRelayEvent) => void;
  /** Updates for the remote renderer's subscriptions (a Desktop Remote only). */
  svcUpdate?: (subId: string, u: TopicUpdate<unknown>) => void;
  bonjour: BonjourFactory | null;
  /** Tests bind loopback instead of a LAN interface. */
  bindOverride?: string;
  clientBackoffMs?: number[];
  /** The app's own folder for uploaded files (used when the master has not chosen another). */
  importsDir?: string;
  log?: (msg: string) => void;
}

export class DistributedManager {
  private s: DistSettings;
  private identity: (HostIdentity & { keyProtected: boolean }) | null = null;
  private devices: DesktopDeviceStore;
  private pairing: DesktopPairing | null = null;
  private host: DesktopHost | null = null;
  private hostError: string | null = null;
  private bound: Endpoint | null = null;
  private discovery: DiscoveryService | null = null;
  private advertising = false;
  private sends = new Map<string, (text: string) => boolean>();
  private rendererIsReady = false;
  private session: ClientSession | null = null;
  private sessionHost: TrustedHost | null = null;
  private pairStage: DistPairingStageDto | null = null;
  private pairAbort: { aborted: boolean } | null = null;
  private cbs = new Set<(s: DistStatusDto) => void>();
  readonly svc: ServiceRelay;
  readonly imports: ImportStage;

  constructor(private d: ManagerDeps) {
    this.svc = new ServiceRelay(() => this.session?.adapter ?? null, (id, u) => this.d.svcUpdate?.(id, u));
    this.s = d.store.loadSettings();
    this.imports = new ImportStage({ destinations: () => this.importDestinations(), indexFile: path.join(d.importsDir ?? path.join(os.tmpdir(), "dbdj-imports"), ".hashes.json") });
    this.devices = new DesktopDeviceStore(Date.now, (r) => { d.store.saveDevices(r); this.push(); });
    this.devices.load(d.store.loadDevices());
    if (d.bonjour) this.discovery = new DiscoveryService(d.bonjour, { selfId: () => this.s.hostId });
    this.discovery?.onChange(() => this.push());
  }

  /** Applies the remembered mode at startup. */
  async init(): Promise<void> {
    if (this.s.mode === "master") await this.startHost();
    else if (this.s.mode === "remote") this.discovery?.browse(this.s.iface ?? undefined);
    this.push();
  }
  async shutdown(): Promise<void> { this.session?.stop(); this.session = null; this.svc.clear(); await this.stopHost(); this.discovery?.destroy(); }

  onStatus(cb: (s: DistStatusDto) => void): () => void { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; }
  private push(): void { if (this.cbs.size === 0) return; const st = this.status(); for (const cb of this.cbs) { try { cb(st); } catch { /* UI */ } } }
  private save(): void { this.d.store.saveSettings(this.s); }

  // ── status ───────────────────────────────────────────────────────────────────

  private trustedDto(h: TrustedHost): DistTrustedHostDto { return { hostId: h.hostId, name: h.name, device: h.device, os: h.os, endpoint: h.endpoint, role: h.role, pairedAt: h.pairedAt, expiresAt: h.expiresAt, remembered: h.remembered, fingerprintShort: shortFingerprint(this.fpOfPem(h.certPem)) }; }
  private fpOfPem(pem: string): string { try { return fingerprintOfPem(pem); } catch { return "0".repeat(64); } }

  status(): DistStatusDto {
    const clients = this.host?.clients() ?? [];
    const connected = new Set(clients.map((c) => c.deviceId));
    const trusted = this.d.store.hosts();
    const disc: DistDiscoveredDto[] = (this.discovery?.list() ?? []).map((h) => ({ id: h.id, session: h.session, device: h.device, os: h.os, appVersion: h.appVersion, protoMin: h.protoMin, protoMax: h.protoMax, address: h.address ?? "", port: h.port, compat: h.compat, compatNote: h.compatNote, fp: h.fp, trusted: trusted.some((t) => t.hostId === h.id) }));
    const ss: SessionState | null = this.session?.state() ?? null;
    const neg = ss && (ss.phase === "live" || ss.phase === "resyncing") ? this.session?.adapter.negotiated() ?? null : null; // details of a link that is gone are not shown as current
    return {
      settings: this.dto(), secureStorage: this.d.store.secureAvailable(),
      interfaces: listAddresses(this.d.interfaces()).map((a) => ({ iface: a.iface, address: a.address, label: a.label, virtual: a.virtual })),
      host: {
        running: this.host?.running ?? false, error: this.hostError, address: this.bound, advertising: this.advertising,
        fingerprintShort: this.identity ? shortFingerprint(this.identity.fingerprint) : "", keyProtected: this.identity?.keyProtected ?? false,
        pairing: (() => { const w = this.pairing?.current(); return w ? { pin: w.pin, expiresAt: w.expiresAt, role: w.role } : null; })(),
        pending: (this.pairing?.pending() ?? []).map((p) => ({ id: p.id, name: p.name, ip: p.ip, os: p.os, appVersion: p.appVersion, createdAt: p.createdAt, role: p.role })),
        clients, devices: this.devices.records().map((r) => ({ id: r.id, name: r.name, role: r.role, createdAt: r.createdAt, lastSeen: r.lastSeen, expiresAt: r.expiresAt, lastIp: r.lastIp, os: r.os, appVersion: r.appVersion, connected: connected.has(r.id) })),
        counters: this.host?.counters() ?? { rejected: 0, upgrades: 0, pairRequests: 0, clients: 0 },
      },
      remote: {
        phase: ss?.phase ?? "idle", attempt: ss?.attempt ?? 0, nextRetryMs: ss?.nextRetryMs ?? null, lastError: ss?.lastError ?? null, connection: ss?.connection ?? { status: "disconnected" },
        host: this.sessionHost ? this.trustedDto(this.sessionHost) : null,
        negotiated: neg ? { protocol: neg.protocol, role: neg.role, hostName: neg.host.name, hostPlatform: neg.host.platform, hostVersion: neg.host.appVersion, ops: neg.ops.length, topics: neg.topics } : null,
        pairing: this.pairStage,
      },
      discovered: disc, trusted: trusted.map((h) => this.trustedDto(h)), hostName: this.d.app.hostName, platform: this.d.app.platform, appVersion: this.d.app.version,
    };
  }
  private dto(): DistSettingsDto { const { mode, sessionName, port, iface, askAtStartup, sessionDays, importFolder, audioMonitoring, remoteControllers } = this.s; return { mode, sessionName, port, iface, askAtStartup, sessionDays, importFolder, audioMonitoring, remoteControllers }; }

  // ── mode and settings ────────────────────────────────────────────────────────

  async setMode(mode: OperatingMode): Promise<DistStatusDto> {
    if (!isOperatingMode(mode) || mode === this.s.mode) return this.status();
    // Leave the old role cleanly first. None of this touches playback.
    if (this.s.mode === "master") await this.stopHost();
    if (this.s.mode === "remote") { this.session?.stop(); this.session = null; this.sessionHost = null; this.svc.clear(); this.pairAbort && (this.pairAbort.aborted = true); this.pairStage = null; this.discovery?.stopBrowsing(); }
    this.s = { ...this.s, mode }; this.save();
    if (mode === "master") await this.startHost();
    if (mode === "remote") this.discovery?.browse(this.s.iface ?? undefined);
    this.push();
    return this.status();
  }

  async configure(patch: Partial<DistSettingsDto>): Promise<DistStatusDto> {
    const next = sanitiseSettings({ ...this.s, ...patch, mode: this.s.mode });
    const rebind = next.port !== this.s.port || next.iface !== this.s.iface;
    const renamed = next.sessionName !== this.s.sessionName;
    this.s = { ...next, hostId: this.s.hostId, lastHostId: this.s.lastHostId }; this.save();
    if (this.s.mode === "master" && (rebind || renamed)) { await this.stopHost(); await this.startHost(); }
    this.push();
    return this.status();
  }

  // ── master ───────────────────────────────────────────────────────────────────

  /** Approved upload destinations: the folder the master chose in Settings (if it still exists), then the app's own folder. */
  private importDestinations(): StageDestination[] {
    const out: StageDestination[] = [];
    const f = this.s.importFolder;
    try { if (f && path.isAbsolute(f) && fs.statSync(f).isDirectory()) out.push({ id: "folder", label: path.basename(f) || f, dir: f }); } catch { /* not there: fall back to the default */ }
    out.push({ id: "default", label: "Remote Imports (app folder)", dir: this.d.importsDir ?? path.join(os.tmpdir(), "dbdj-imports") });
    return out;
  }

  private describe() { return { id: this.s.hostId, session: this.s.sessionName || this.d.app.hostName, device: this.d.app.hostName, os: this.d.app.platform, appVersion: this.d.app.version }; }

  private sink: HostSink = {
    open: (connId, session, send) => {
      if (!this.rendererIsReady) { this.d.log?.("connection refused: renderer relay not ready"); setTimeout(() => this.host?.disconnectAll("master not ready"), 0); return { receive() { /* dropped */ }, close() { /* nothing */ } }; }
      this.sends.set(connId, send);
      this.d.toRenderer({ t: "open", connId, session: { id: session.id, name: session.name, role: session.role, kind: "desktop", caps: [...session.caps] } });
      return {
        receive: (text) => this.d.toRenderer({ t: "frame", connId, text }),
        drain: () => this.d.toRenderer({ t: "drain", connId }),
        close: () => { this.sends.delete(connId); this.d.toRenderer({ t: "close", connId }); this.push(); },
      };
    },
  };

  private async startHost(): Promise<void> {
    this.d.log?.("starting master listener");
    await this.stopHost();
    try {
      this.identity = this.d.store.loadIdentity(this.s.sessionName || this.d.app.hostName);
      const addr = this.d.bindOverride ? { address: this.d.bindOverride, iface: "override" } : chooseAddress(listAddresses(this.d.interfaces()), this.s.iface);
      if (!addr) throw new Error("No private network address was found. Connect to a network (Wi-Fi or Ethernet) and try again.");
      this.pairing = new DesktopPairing({
        hostFingerprint: () => this.identity!.fingerprint,
        issue: (a) => { const { device, token } = this.devices.issue(a.name, a.role, a.ip, a.os, a.appVersion, this.s.sessionDays); return { token, deviceId: device.id, expiresAt: device.expiresAt }; },
      });
      const host = new DesktopHost({ identity: this.identity, devices: this.devices, pairing: this.pairing, sink: this.sink, describe: () => this.describe(), bind: { host: addr.address, port: this.s.port }, log: this.d.log });
      const b = await host.start();
      this.host = host; this.bound = { host: b.host, port: b.port }; this.hostError = null;
      if (this.discovery) {
        const a: HostAdvert = { ...this.describe(), session: this.describe().session, protoMin: DIST_MIN_PROTOCOL, protoMax: DIST_PROTOCOL, fp: this.identity.fingerprint.slice(0, 16), port: b.port };
        try { this.discovery.advertise({ id: a.id, session: a.session, device: a.device, os: a.os, appVersion: a.appVersion, protoMin: a.protoMin, protoMax: a.protoMax, fp: a.fp, port: a.port }, addr.address); this.advertising = true; } catch (e) { this.d.log?.(`mDNS advertise failed: ${String(e)}`); this.advertising = false; }
      }
    } catch (e) {
      this.hostError = (e as NodeJS.ErrnoException).code === "EADDRINUSE" ? `Port ${this.s.port} is already in use. Choose another port in Settings.` : e instanceof Error ? e.message : "Could not start the master";
      this.host = null; this.bound = null; this.d.log?.(`master listener failed: ${this.hostError}`);
    }
    if (this.host) this.d.log?.(`master listening on ${this.bound?.host}:${this.bound?.port}`);
    this.push();
  }

  private async stopHost(): Promise<void> {
    this.discovery?.stopAdvertising(); this.advertising = false;
    this.imports.cancelAll();
    const h = this.host; this.host = null; this.bound = null; this.pairing?.close();
    if (h) await h.stop();
    this.sends.clear();
  }

  openPairing(role: Role): DistStatusDto { if (this.pairing && isRole(role)) { this.pairing.open(role); this.push(); } return this.status(); }
  closePairing(): DistStatusDto { this.pairing?.close(); this.push(); return this.status(); }
  decide(id: string, approve: boolean, role?: Role): DistStatusDto { this.pairing?.decide(id, approve, role); this.push(); return this.status(); }
  revokeDevice(id: string): DistStatusDto { this.devices.revoke(id); this.host?.disconnectDevice(id, "this device was revoked on the master"); this.push(); return this.status(); }
  revokeAll(): DistStatusDto { for (const r of this.devices.records()) this.host?.disconnectDevice(r.id, "revoked"); this.devices.revokeAll(); this.push(); return this.status(); }
  setDeviceRole(id: string, role: Role): DistStatusDto { if (this.devices.setRole(id, role)) this.host?.disconnectDevice(id, "role changed; reconnect to apply it"); this.push(); return this.status(); }
  disconnectDevice(id: string): DistStatusDto { this.host?.disconnectDevice(id); this.push(); return this.status(); }

  // renderer relay
  relayReady(): void { this.rendererIsReady = true; this.d.log?.("renderer relay ready"); }
  relayOut(connId: string, text: string): void { const f = this.sends.get(connId); if (f && typeof text === "string") f(text); }
  relayClosed(connId: string): void { /* renderer closed its side: drop the socket */ const l = this.host?.clients().find((c) => c.connId === connId); if (l) this.host?.disconnectDevice(l.deviceId, "closed by the master"); }

  // ── remote ───────────────────────────────────────────────────────────────────

  rescan(): DistStatusDto { this.discovery?.stopBrowsing(); this.discovery?.browse(this.s.iface ?? undefined); this.push(); return this.status(); }

  async probe(address: string): Promise<DistProbeDto> {
    const ep = parseManualAddress(address);
    if (!ep) throw new Error("Enter an IP address or host name, optionally with :port");
    const { info, fingerprint } = await probeHost(ep);
    const j = judge({ id: info.id, session: info.session, device: info.device, os: info.os, appVersion: info.appVersion, protoMin: info.protoMin, protoMax: info.protoMax, fp: info.fingerprint.slice(0, 16), port: ep.port });
    return { id: info.id, session: info.session, device: info.device, os: info.os, appVersion: info.appVersion, protoMin: info.protoMin, protoMax: info.protoMax, fingerprintShort: shortFingerprint(fingerprint), compat: j.compat, compatNote: j.compatNote, pairing: info.pairing, address: ep };
  }

  /** Pair with a master the user chose (manual address or "ip:port" from the discovered list). Resolves when the attempt ends. */
  async pairWith(address: string, pin: string, name: string): Promise<DistStatusDto> {
    const ep = parseManualAddress(address);
    const fail = (message: string) => { this.pairStage = { stage: "failed", host: address, fingerprintShort: this.pairStage?.fingerprintShort ?? null, message }; this.push(); return this.status(); };
    if (!ep) return fail("Enter an IP address or host name, optionally with :port");
    if (!/^\d{6}$/.test(pin)) return fail("The PIN is 6 digits.");
    if (this.pairAbort) this.pairAbort.aborted = true;
    const abort = { aborted: false }; this.pairAbort = abort;
    this.pairStage = { stage: "probing", host: address, fingerprintShort: null, message: "Contacting the master…" }; this.push();
    try {
      const info = await probeHost(ep);
      const j = judge({ id: info.info.id, session: info.info.session, device: info.info.device, os: info.info.os, appVersion: info.info.appVersion, protoMin: info.info.protoMin, protoMax: info.info.protoMax, fp: "", port: ep.port });
      if (j.compat !== "compatible") return fail(j.compatNote);
      const start = await requestPairing(ep, { pin, name: name || this.d.app.hostName, os: this.d.app.platform, appVersion: this.d.app.version });
      this.pairStage = { stage: "awaiting-approval", host: info.info.session, fingerprintShort: shortFingerprint(start.fingerprint), message: `Waiting for the operator on “${info.info.session}” to approve. Check that the master shows the same code: ${shortFingerprint(start.fingerprint)}` }; this.push();
      const paired = await awaitApproval(ep, start, { signal: abort });
      if (abort.aborted) return fail("Pairing cancelled.");
      const rec: Omit<TrustedHost, "remembered"> = { hostId: info.info.id, name: info.info.session, device: info.info.device, os: info.info.os, certPem: start.certPem, endpoint: ep, role: paired.role, pairedAt: Date.now(), expiresAt: paired.expiresAt };
      this.d.store.saveHost(rec, paired.token);
      this.pairStage = { stage: "done", host: info.info.session, fingerprintShort: shortFingerprint(start.fingerprint), message: null };
      await this.openSession({ ...rec, remembered: false }, paired.token);
    } catch (e) { return fail(e instanceof Error ? e.message : "Pairing failed"); }
    this.push();
    return this.status();
  }
  cancelPairing(): DistStatusDto { if (this.pairAbort) this.pairAbort.aborted = true; this.pairStage = null; this.push(); return this.status(); }

  async connectTrusted(hostId: string): Promise<DistStatusDto> {
    const h = this.d.store.hosts().find((x) => x.hostId === hostId);
    const token = h ? this.d.store.token(hostId) : null;
    if (!h) return this.status();
    if (!token) { this.pairStage = { stage: "failed", host: h.name, fingerprintShort: null, message: "This computer could not keep the pairing in secure storage. Pair again." }; this.push(); return this.status(); }
    await this.openSession(h, token);
    return this.status();
  }

  private async openSession(h: TrustedHost, token: string): Promise<void> {
    this.session?.stop();
    this.sessionHost = h; this.s = { ...this.s, lastHostId: h.hostId }; this.save();
    const s = new ClientSession({
      endpoint: h.endpoint, certPem: h.certPem, token, client: { name: this.d.app.hostName }, backoffMs: this.d.clientBackoffMs, adapter: { coalesceKey: deskCoalesceKey },
      // The master's address can change (DHCP, Wi-Fi switch): follow it through discovery, and remember the new one.
      resolveEndpoint: async () => { const f = this.discovery?.find(h.hostId); if (f?.address) { const ep = { host: f.address, port: f.port }; this.d.store.updateEndpoint(h.hostId, ep); return ep; } return null; },
    });
    this.session = s;
    s.onState(() => this.push());
    this.svc.rebind();
    this.push();
    await s.start();
  }

  disconnectRemote(): DistStatusDto { this.session?.stop(); this.session = null; this.sessionHost = null; this.svc.rebind(); this.push(); return this.status(); }
  forgetHost(hostId: string): DistStatusDto { if (this.sessionHost?.hostId === hostId) this.disconnectRemote(); this.d.store.forgetHost(hostId); this.push(); return this.status(); }

  /** Test/diagnostic access to the remote session's adapter. */
  remoteSession(): ClientSession | null { return this.session; }
}
