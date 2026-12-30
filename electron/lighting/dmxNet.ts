/**
 * Network DMX output/input for the main process (plain Node — no Electron APIs,
 * so it can be tested with real UDP sockets).
 *
 *  - Art-Net: ArtDmx to a node IP or broadcast (port 6454). ArtPoll every 3 s;
 *    a universe is "connected" only when a node actually answers (ArtPollReply).
 *    Optional Art-Net *input*: ArtDmx received for a universe's port-address.
 *  - sACN / E1.31: multicast 239.255.x.y:5568 (or unicast to a host). sACN has no
 *    acknowledgement, so its status is "sending", never a claimed connection.
 *
 * Frames are re-sent every second when unchanged (sACN requires a keep-alive,
 * Art-Net nodes appreciate it). zeroAll() is used for safe shutdown.
 */
import dgram from "node:dgram";
import net from "node:net";
import http from "node:http";
import os from "node:os";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { ARTNET_PORT, SACN_PORT, artDmx, artPoll, e131Data, parseArtDmx, parseArtPollReply, sacnMulticast, DMX_SLOTS } from "../../src/lighting/protocol";
import type { UniverseIo, IoStatus, ArtNode, NetInfo, ReachChecks } from "../../src/lighting/io";

type Listener = (u: number, s: IoStatus) => void;

/** Run a system tool and return what it printed ("" if it could not run). */
const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve) => execFile(cmd, args, { timeout: 2500, windowsHide: true }, (_err, out) => resolve(String(out ?? ""))));

/** One ICMP ping. Windows exits 0 for "host unreachable" too, so only a reply carrying a TTL counts. */
async function pingHost(host: string): Promise<ReachChecks["ping"]> {
  const started = Date.now();
  const args = process.platform === "win32" ? ["-n", "1", "-w", "1000", host] : process.platform === "darwin" ? ["-c", "1", "-W", "1000", host] : ["-c", "1", "-W", "1", host];
  const out = await run("ping", args);
  const time = /time[=<]\s*([\d.]+)/i.exec(out);
  return { ok: /ttl=/i.test(out), ms: time ? Math.round(Number(time[1])) : Date.now() - started };
}

async function arpMac(host: string): Promise<string | undefined> {
  const out = await run("arp", [process.platform === "win32" ? "-a" : "-n", host]);
  const line = out.split("\n").find((l) => l.split(/[\s()]+/).includes(host));
  const mac = /(?:[0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}/i.exec(line ?? "")?.[0];
  return mac?.split(/[:-]/).map((p) => p.padStart(2, "0")).join(":").toUpperCase();
}

/** The broadcast address of every local IPv4 network: a plain 255.255.255.255 only leaves by one adapter. */
function subnetBroadcasts(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) {
    if (a.family !== "IPv4" || a.internal) continue;
    const mask = a.netmask.split(".").map(Number);
    out.push(a.address.split(".").map((p, i) => Number(p) | (~mask[i]! & 255)).join("."));
  }
  return out;
}

export interface NetOptions {
  /** Local port Art-Net replies/input are received on (6454; tests use another). */
  artnetPort?: number;
  /** Port Art-Net packets are sent to (6454; tests use another so a fake node can listen). */
  artnetDestPort?: number;
  sacnPort?: number;
  pollIntervalMs?: number;
  keepAliveMs?: number;
  /** Web-page port, and how often the ping / web page / ARP checks run. */
  probePort?: number;
  probeIntervalMs?: number;
  sourceName?: string;
}

/** Timestamps within the last second, for a packets-per-second figure. */
const recent = (list: number[] | undefined, now: number) => (list ?? []).filter((t) => now - t < 1000);

export class NetDmx {
  private cfg = new Map<number, UniverseIo>();
  private last = new Map<number, Uint8Array>();
  private lastSent = new Map<number, number>();
  private seq = new Map<number, number>();
  private status = new Map<number, IoStatus>();
  private art: dgram.Socket | null = null;
  private artReady: Promise<void> | null = null;
  private artError: string | null = null;
  private sacn: dgram.Socket | null = null;
  /** Every node that has ever answered; one that goes quiet is kept and shown as offline. */
  private nodes = new Map<string, ArtNode>();
  private polledAt = 0;
  private reach = new Map<string, ReachChecks>();
  private sent = new Map<number, number[]>();
  private received = new Map<number, number[]>();
  private sendErrors = new Map<number, string>();
  private receivedFrom = new Map<number, string>();
  private pollTimer = false;
  private keepAlive = false;
  private timers: NodeJS.Timeout[] = [];
  private readonly cid = randomBytes(16);
  private readonly opts: Required<NetOptions>;
  private statusListener: Listener = () => undefined;
  private inputListener: (u: number, data: Uint8Array) => void = () => undefined;

  constructor(opts: NetOptions = {}) {
    this.opts = { artnetPort: ARTNET_PORT, artnetDestPort: opts.artnetPort ?? ARTNET_PORT, sacnPort: SACN_PORT, pollIntervalMs: 3000, keepAliveMs: 1000, probePort: 80, probeIntervalMs: 10_000, sourceName: "DonkeyBillabongDJ", ...opts };
  }

  onStatus(l: Listener): void {
    this.statusListener = l;
  }
  onInput(l: (u: number, data: Uint8Array) => void): void {
    this.inputListener = l;
  }

  getStatus(u: number): IoStatus {
    return this.status.get(u) ?? { output: "disabled", input: "disabled", detail: "" };
  }

  /** Apply the full set of universe I/O configurations. */
  async configure(list: UniverseIo[]): Promise<void> {
    const next = new Map(list.map((c) => [c.universe, c]));
    for (const u of [...this.cfg.keys()]) if (!next.has(u)) this.cfg.delete(u);
    for (const [u, c] of next) this.cfg.set(u, c);
    const needArt = list.some((c) => c.output === "artnet" || c.input === "artnet");
    const needSacn = list.some((c) => c.output === "sacn");
    if (needArt) await this.openArt();
    if (needSacn) this.openSacn();
    this.ensureTimers(needArt);
    for (const u of this.cfg.keys()) this.refreshStatus(u);
    // A newly entered address is checked straight away rather than at the next interval.
    if (this.pollTimer) for (const c of list) if (c.output === "artnet" && !this.reach.has(c.artnet.host?.trim() ?? "")) this.probe(c.artnet.host?.trim() ?? "");
  }

  /** A new frame for a universe (sent immediately if its output is network-based). */
  frame(u: number, data: Uint8Array): void {
    const c = this.cfg.get(u);
    const copy = new Uint8Array(DMX_SLOTS);
    copy.set(data.subarray(0, DMX_SLOTS));
    this.last.set(u, copy);
    if (c) this.send(c, copy);
  }

  /** Safe shutdown: send zeros on every network output (a few times, UDP is lossy). */
  async zeroAll(): Promise<void> {
    const zero = new Uint8Array(DMX_SLOTS);
    for (let i = 0; i < 3; i++) {
      for (const c of this.cfg.values()) this.send(c, zero);
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  /** Laser channels and their documented dark value (Phase LS1A), set by the renderer's laser policy. */
  private laserDark: { universe: number; channel: number; value: number }[] = [];
  setLaserDark(list: { universe: number; channel: number; value: number }[]): void {
    this.laserDark = list;
  }
  hasLaserDark(): boolean {
    return this.laserDark.length > 0;
  }
  /** "Hold last look" exit: resend the held frames with every laser channel dark (a few times, UDP is lossy). */
  async darkLasers(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      for (const c of this.cfg.values()) {
        const held = this.last.get(c.universe);
        const out = new Uint8Array(DMX_SLOTS);
        if (held) out.set(held);
        for (const d of this.laserDark) if (d.universe === c.universe) out[d.channel - 1] = d.value;
        this.send(c, out);
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  close(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.pollTimer = this.keepAlive = false;
    try {
      this.art?.close();
    } catch {
      /* already closed */
    }
    try {
      this.sacn?.close();
    } catch {
      /* already closed */
    }
    this.art = this.sacn = null;
    this.artReady = null;
  }

  // ───────────────────────── internals ─────────────────────────

  private send(c: UniverseIo, data: Uint8Array): void {
    const seq = ((this.seq.get(c.universe) ?? 0) % 255) + 1;
    this.seq.set(c.universe, seq);
    this.lastSent.set(c.universe, Date.now());
    if (c.output !== "none") this.sent.set(c.universe, [...recent(this.sent.get(c.universe), Date.now()), Date.now()]);
    try {
      if (c.output === "artnet" && this.art && !this.artError) {
        this.art.send(artDmx(c.artnet.portAddress, data, seq), this.opts.artnetDestPort, c.artnet.host || "255.255.255.255", (err) => {
          if (err) this.sendErrors.set(c.universe, err.message);
          else this.sendErrors.delete(c.universe);
        });
      } else if (c.output === "sacn" && this.sacn) {
        const host = c.sacn.host?.trim() || sacnMulticast(c.sacn.universe);
        this.sacn.send(e131Data(c.sacn.universe, data, seq, this.cid, this.opts.sourceName, c.sacn.priority), this.opts.sacnPort, host);
      }
    } catch (err) {
      this.setStatus(c.universe, { ...this.getStatus(c.universe), output: "error", detail: String(err) });
    }
  }

  private openArt(): Promise<void> {
    if (this.artReady) return this.artReady;
    this.artError = null;
    this.artReady = new Promise<void>((resolve) => {
      const s = dgram.createSocket({ type: "udp4", reuseAddr: true });
      s.on("error", (err) => {
        this.artError = `Art-Net socket: ${err.message}`;
        for (const u of this.cfg.keys()) this.refreshStatus(u);
        resolve();
      });
      s.on("message", (msg, rinfo) => this.onArt(new Uint8Array(msg), rinfo.address));
      s.bind(this.opts.artnetPort, () => {
        try {
          s.setBroadcast(true);
        } catch {
          /* ignore */
        }
        resolve();
      });
      this.art = s;
    });
    return this.artReady;
  }

  private openSacn(): void {
    if (this.sacn) return;
    const s = dgram.createSocket({ type: "udp4", reuseAddr: true });
    s.on("error", (err) => {
      for (const c of this.cfg.values()) if (c.output === "sacn") this.setStatus(c.universe, { ...this.getStatus(c.universe), output: "error", detail: `sACN socket: ${err.message}` });
    });
    s.bind(0, () => {
      try {
        s.setMulticastTTL(8);
      } catch {
        /* ignore */
      }
    });
    this.sacn = s;
  }

  private onArt(b: Uint8Array, from: string): void {
    const reply = parseArtPollReply(b);
    if (reply) {
      const now = Date.now();
      this.nodes.set(from, { ip: from, name: reply.longName || reply.shortName || from, online: true, lastReplyAt: now, replyMs: this.polledAt ? Math.min(now - this.polledAt, this.opts.pollIntervalMs) : undefined, mac: reply.mac, report: reply.report, outputs: reply.outputs });
      for (const u of this.cfg.keys()) this.refreshStatus(u);
      return;
    }
    const dmx = parseArtDmx(b);
    if (!dmx) return;
    for (const c of this.cfg.values()) if (c.input === "artnet" && c.artnet.inputPortAddress === dmx.portAddress) {
      this.inputListener(c.universe, dmx.data);
      this.received.set(c.universe, [...recent(this.received.get(c.universe), Date.now()), Date.now()]);
      this.receivedFrom.set(c.universe, from);
      const st = this.getStatus(c.universe);
      if (st.input !== "connected") this.setStatus(c.universe, { ...st, input: "connected" });
      this.lastInput.set(c.universe, Date.now());
    }
  }
  private lastInput = new Map<number, number>();

  private ensureTimers(art: boolean): void {
    if (art) this.startPolling();
    if (this.keepAlive) return;
    this.keepAlive = true;
    let ticks = 0;
    const perSecond = Math.max(1, Math.round(1000 / Math.max(100, Math.floor(this.opts.keepAliveMs / 2))));
    // Keep-alive: resend unchanged frames at least once a second.
    this.timers.push(
      setInterval(() => {
        const now = Date.now();
        for (const c of this.cfg.values()) {
          const last = this.last.get(c.universe);
          if (last && now - (this.lastSent.get(c.universe) ?? 0) >= this.opts.keepAliveMs * 0.9) this.send(c, last);
          // Input goes quiet → disconnected.
          if (c.input === "artnet" && now - (this.lastInput.get(c.universe) ?? 0) > 3000) {
            const st = this.getStatus(c.universe);
            if (st.input === "connected") this.setStatus(c.universe, { ...st, input: "disconnected" });
          }
        }
        // Live figures are read after the resends, so a steady stream never shows as zero.
        if (++ticks % perSecond === 0) for (const u of this.cfg.keys()) this.refreshStatus(u);
      }, Math.max(100, Math.floor(this.opts.keepAliveMs / 2))),
    );
  }

  /** Art-Net discovery: ask who is there; a node that stops answering is marked offline. */
  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = true;
    const poll = () => {
      if (!this.art || this.artError) return;
      const hosts = new Set<string>(["255.255.255.255", ...subnetBroadcasts()]);
      for (const c of this.cfg.values()) if (c.output === "artnet" && c.artnet.host) hosts.add(c.artnet.host);
      this.polledAt = Date.now();
      for (const h of hosts) this.art.send(artPoll(), this.opts.artnetDestPort, h, () => undefined);
      const stale = Date.now() - this.opts.pollIntervalMs * 3.5;
      let changed = false;
      for (const n of this.nodes.values()) if (n.online && n.lastReplyAt < stale) {
        n.online = false;
        changed = true;
      }
      if (changed) for (const u of this.cfg.keys()) this.refreshStatus(u);
    };
    poll();
    this.timers.push(setInterval(poll, this.opts.pollIntervalMs));
    this.probeAll();
    this.timers.push(setInterval(() => this.probeAll(), this.opts.probeIntervalMs));
  }

  /** Many simple nodes never answer ArtPoll, so their address is also checked directly. Nothing here sends lighting data. */
  private probeAll(): void {
    for (const c of this.cfg.values()) if (c.output === "artnet") this.probe(c.artnet.host?.trim() ?? "");
  }

  private probe(host: string): void {
    if (!net.isIPv4(host) || host.endsWith(".255")) return;
    void Promise.all([pingHost(host), this.webCheck(host)]).then(async ([ping, web]) => {
      // ARP is read after the ping, so the entry has just been refreshed if the device is there.
      const mac = await arpMac(host);
      this.reach.set(host, { at: Date.now(), ping, web, mac });
      for (const u of this.cfg.keys()) this.refreshStatus(u);
    });
  }

  private webCheck(host: string): Promise<ReachChecks["web"]> {
    const started = Date.now();
    return new Promise((resolve) => {
      const done = (ok: boolean, answered: boolean, status?: number) => resolve({ ok, answered, ms: Date.now() - started, status });
      const req = http.get({ host, port: this.opts.probePort, path: "/", timeout: 2500, agent: false }, (res) => {
        done(true, true, res.statusCode);
        req.destroy();
      });
      req.on("timeout", () => {
        done(false, false);
        req.destroy();
      });
      req.on("error", (err: NodeJS.ErrnoException) => {
        // A refusal, or a reply too odd to parse, still means something is at that address.
        const refused = err.code === "ECONNREFUSED";
        const garbled = !!err.code?.startsWith("HPE_");
        done(garbled, refused || garbled);
      });
    });
  }

  private refreshStatus(u: number): void {
    const c = this.cfg.get(u);
    if (!c) return;
    const prev = this.getStatus(u);
    let output: IoStatus["output"] = "disabled";
    let detail = "";
    if (c.output === "artnet") {
      if (this.artError) {
        output = "error";
        detail = this.artError;
      } else {
        const host = c.artnet.host?.trim() || "255.255.255.255";
        const nodes = [...this.nodes.values()].filter((n) => n.online);
        const target = host === "255.255.255.255" || host.endsWith(".255") ? nodes : nodes.filter((n) => n.ip === host);
        output = target.length ? "connected" : "sending"; // many simple nodes never answer ArtPoll, so silence is not "disconnected"
        detail = target.length ? `Art-Net node: ${target.map((n) => `${n.name} (${n.ip})`).join(", ")}` : `Sending Art-Net to ${host} — this node has not answered ArtPoll (many nodes never do), so delivery cannot be confirmed here`;
      }
    } else if (c.output === "sacn") {
      output = "sending";
      detail = `sACN universe ${c.sacn.universe} → ${c.sacn.host?.trim() || sacnMulticast(c.sacn.universe)} (no acknowledgement in sACN)`;
    }
    const input = c.input === "artnet" ? (this.artError ? "error" : prev.input === "connected" ? "connected" : "disconnected") : "disabled";
    let net: NetInfo | undefined;
    if (c.output === "artnet" || c.input === "artnet") {
      const now = Date.now();
      const host = c.artnet.host?.trim() || "255.255.255.255";
      const all = host === "255.255.255.255" || host.endsWith(".255");
      net = {
        host,
        reach: c.output === "artnet" ? this.reach.get(host) : undefined,
        nodes: [...this.nodes.values()].filter((n) => all || n.ip === host).map((n) => ({ ...n })),
        sentPerSec: c.output === "artnet" ? recent(this.sent.get(u), now).length : 0,
        lastSentAt: c.output === "artnet" ? (this.lastSent.get(u) ?? null) : null,
        sendError: this.sendErrors.get(u),
        receivedPerSec: recent(this.received.get(u), now).length,
        receivedFrom: this.receivedFrom.get(u),
      };
    }
    this.setStatus(u, { output, input, detail, ...(net ? { net } : {}) });
  }

  private setStatus(u: number, s: IoStatus): void {
    const prev = this.status.get(u);
    if (prev && prev.output === s.output && prev.input === s.input && prev.detail === s.detail && JSON.stringify(prev.net) === JSON.stringify(s.net)) return;
    this.status.set(u, s);
    this.statusListener(u, s);
  }
}
