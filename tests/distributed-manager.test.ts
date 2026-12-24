/**
 * WP2: the whole workflow (mode, host start/stop, pairing with approval, trusted-host memory, reconnection, revocation)
 * through two DistributedManager instances talking over real TLS on loopback, with the renderer half (HostRelay +
 * HostRouter) wired in-process. Automated loopback tests, not a two-computer or LAN result.
 */
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommandBus } from "../src/core/commands";
import { Emitter } from "../src/core/events";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { HostRouter } from "../src/distributed/host";
import { HostRelay } from "../src/distributed/rendererHost";
import { createSliceExecutor } from "../src/distributed/slice";
import type { DistBridge, HostRelayEvent } from "../src/distributed/bridge";
import { DistributedManager } from "../electron/distributed/Manager";
import { DistStore, type SecureBox } from "../electron/distributed/store";

const box: SecureBox = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).reverse().toString("hex")}`), decryptString: (b) => Buffer.from(b.toString().slice(4), "hex").reverse().toString() };
class FakeEngine extends Emitter<{ state: void }> { getState() { return { decks: [{ index: 0, status: "ready", playing: true, tempo: 0, track: null }], mixer: { masterLevel: 0.5 } }; } }
const tick = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await tick(10); } };
const freePort = () => new Promise<number>((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

const dirs: string[] = [];
const mkdir = () => { const d = mkdtempSync(path.join(os.tmpdir(), "dbdj-mgr-")); dirs.push(d); return d; };
const live: DistributedManager[] = [];

function makeManager(dir: string, name: string, extra: Partial<ConstructorParameters<typeof DistributedManager>[0]> = {}) {
  let relay: ((e: HostRelayEvent) => void) | null = null;
  const m = new DistributedManager({ store: new DistStore(dir, box), interfaces: () => ({ lo: [{ address: "192.168.1.10", family: "IPv4", internal: false } as never] }), app: { version: "0.1.70", platform: name === "mac" ? "darwin" : "win32", hostName: name }, toRenderer: (e) => relay?.(e), bonjour: null, bindOverride: "127.0.0.1", clientBackoffMs: [30, 60], ...extra });
  live.push(m);
  const calls: [string, number][] = [];
  const bus = new CommandBus(); bus.handle("deck1.play", (v, c) => { calls.push([c.action, v]); });
  const playlists = new PlaylistStore(null);
  const { executor } = createSliceExecutor({ bus, playlists, engine: new FakeEngine(), deckCount: () => 2 });
  const router = new HostRouter({ executor, host: () => ({ name, platform: name === "mac" ? "darwin" : "win32", appVersion: "0.1.70", deckCount: 2 }) });
  const bridge: Pick<DistBridge, "relayReady" | "relayOut" | "relayClosed" | "onRelay"> = { relayReady: () => m.relayReady(), relayOut: (id, t) => m.relayOut(id, t), relayClosed: (id) => m.relayClosed(id), onRelay: (cb) => { relay = cb; return () => { relay = null; }; } };
  const hostRelay = new HostRelay(router, bridge);
  return { m, calls, playlists, router, startRelay: () => hostRelay.start(), hostRelay };
}

async function setupMaster(dir: string, port: number) {
  const store = new DistStore(dir, box);
  store.saveSettings({ ...store.loadSettings(), port, sessionName: "Friday night" });
  const w = makeManager(dir, "mac");
  w.startRelay();
  await w.m.setMode("master");
  return w;
}
const approveWhenPending = async (m: DistributedManager, role?: "operator" | "observer") => { await until(() => m.status().host.pending.length > 0); m.decide(m.status().host.pending[0].id, true, role); };

let masterDir: string, remoteDir: string, port: number;
beforeEach(async () => { masterDir = mkdir(); remoteDir = mkdir(); port = await freePort(); });
afterEach(async () => { for (const m of live.splice(0)) await m.shutdown(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("operating mode and master lifecycle", () => {
  it("starts and stops the master endpoint with the mode, remembers the mode, and never touches playback", async () => {
    const w = await setupMaster(masterDir, port);
    let st = w.m.status();
    expect(st.settings.mode).toBe("master");
    expect(st.host).toMatchObject({ running: true, address: { host: "127.0.0.1", port }, error: null });
    expect(st.host.fingerprintShort).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/);
    expect(w.calls).toHaveLength(0);
    await w.m.setMode("standalone");
    st = w.m.status();
    expect(st.host.running).toBe(false);
    await expect(new Promise((res, rej) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); res(true); }); s.on("error", rej); })).rejects.toBeTruthy();
    // a restart honours the remembered mode
    await w.m.setMode("master");
    await w.m.shutdown();
    const again = makeManager(masterDir, "mac"); again.startRelay();
    await again.m.init();
    expect(again.m.status().settings.mode).toBe("master");
    expect(again.m.status().host.running).toBe(true);
  });

  it("reports a busy port clearly instead of failing silently", async () => {
    const blocker = net.createServer(); await new Promise<void>((r) => blocker.listen(port, "127.0.0.1", () => r()));
    try {
      const w = await setupMaster(masterDir, port);
      expect(w.m.status().host.running).toBe(false);
      expect(w.m.status().host.error).toMatch(/already in use/);
    } finally { blocker.close(); }
  });

  it("the master identity persists across restarts, so trusted remotes keep working", async () => {
    const a = await setupMaster(masterDir, port); const fp = a.m.status().host.fingerprintShort; await a.m.shutdown();
    const b = makeManager(masterDir, "mac"); b.startRelay(); await b.m.init(); await b.m.setMode("master");
    expect(b.m.status().host.fingerprintShort).toBe(fp);
  });
});

describe("pairing, trusted hosts and reconnection", () => {
  async function pairedRemote(role?: "operator" | "observer") {
    const master = await setupMaster(masterDir, port);
    master.m.openPairing(role ?? "operator");
    const remote = makeManager(remoteDir, "pc");
    await remote.m.setMode("remote");
    const probe = await remote.m.probe(`127.0.0.1:${port}`);
    expect(probe).toMatchObject({ session: "Friday night", device: "mac", os: "darwin", compat: "compatible", pairing: true });
    expect(probe.fingerprintShort).toBe(master.m.status().host.fingerprintShort);
    const pin = master.m.status().host.pairing!.pin;
    const done = remote.m.pairWith(`127.0.0.1:${port}`, pin, "Windows PC");
    await until(() => remote.m.status().remote.pairing?.stage === "awaiting-approval");
    // the remote shows the same code the master shows: this is what the human compares
    expect(remote.m.status().remote.pairing?.fingerprintShort).toBe(master.m.status().host.fingerprintShort);
    await approveWhenPending(master.m, role);
    await done;
    return { master, remote };
  }

  it("full workflow: pair, approve, connect, negotiate, use, and see the device on the master", async () => {
    const { master, remote } = await pairedRemote();
    await until(() => remote.m.status().remote.phase === "live");
    const st = remote.m.status();
    expect(st.remote.negotiated).toMatchObject({ protocol: 2, role: "operator", hostName: "mac", hostPlatform: "darwin", hostVersion: "0.1.70" });
    expect(st.trusted).toHaveLength(1);
    expect(st.trusted[0]).toMatchObject({ name: "Friday night", remembered: true, role: "operator" });
    const svc = remote.m.remoteSession()!.adapter as unknown as { command: (o: string, i: unknown) => Promise<unknown>; query: (o: string, i: unknown) => Promise<unknown> };
    await svc.command("bus.send", { action: "deck1.play", value: 1 });
    expect(master.calls).toEqual([["deck1.play", 1]]);
    const ms = master.m.status();
    expect(ms.host.devices).toHaveLength(1);
    expect(ms.host.devices[0]).toMatchObject({ name: "Windows PC", role: "operator", connected: true, os: "win32" });
    expect(ms.host.clients).toHaveLength(1);
    expect(ms.host.pairing).toBeNull(); // single-use window is gone
  });

  it("a restarted remote reconnects from stored credentials without a new PIN, and the master survives remote shutdown", async () => {
    const { master, remote } = await pairedRemote();
    await until(() => remote.m.status().remote.phase === "live");
    await remote.m.shutdown();
    await until(() => master.m.status().host.clients.length === 0);
    master.m.status(); expect(master.m.status().host.running).toBe(true);
    const remote2 = makeManager(remoteDir, "pc");
    await remote2.m.init(); await remote2.m.setMode("remote");
    const trusted = remote2.m.status().trusted;
    expect(trusted).toHaveLength(1);
    await remote2.m.connectTrusted(trusted[0].hostId);
    await until(() => remote2.m.status().remote.phase === "live");
    expect(master.m.status().host.clients).toHaveLength(1);
  });

  it("revoking on the master cuts the connection and the remote reports it needs pairing again (no retry loop)", async () => {
    const { master, remote } = await pairedRemote();
    await until(() => remote.m.status().remote.phase === "live");
    master.m.revokeDevice(master.m.status().host.devices[0].id);
    await until(() => ["revoked", "retrying"].includes(remote.m.status().remote.phase));
    await until(() => remote.m.status().remote.phase === "revoked");
    expect(remote.m.status().remote.lastError).toMatch(/revoked|expired|Pair again/);
    expect(master.m.status().host.devices).toHaveLength(0);
  });

  it("a role change disconnects the device; it reconnects with the new role", async () => {
    const { master, remote } = await pairedRemote();
    await until(() => remote.m.status().remote.phase === "live");
    master.m.setDeviceRole(master.m.status().host.devices[0].id, "observer");
    await until(() => remote.m.status().remote.negotiated?.role === "observer" && remote.m.status().remote.phase === "live", 6000);
  });

  it("the remote can forget a host, and a master in standalone mode refuses connections", async () => {
    const { master, remote } = await pairedRemote();
    await until(() => remote.m.status().remote.phase === "live");
    await master.m.setMode("standalone");
    await until(() => ["retrying", "connecting"].includes(remote.m.status().remote.phase));
    expect(master.m.status().host.running).toBe(false);
    remote.m.forgetHost(remote.m.status().trusted[0].hostId);
    expect(remote.m.status().trusted).toEqual([]);
    expect(remote.m.status().remote.phase).toBe("idle");
  });

  it("fails clearly: bad address, wrong PIN, no pairing window, master not ready", async () => {
    const master = await setupMaster(masterDir, port);
    const remote = makeManager(remoteDir, "pc");
    await remote.m.setMode("remote");
    await expect(remote.m.probe("not a host!")).rejects.toThrow(/IP address/);
    await remote.m.pairWith(`127.0.0.1:${port}`, "123456", "PC");
    expect(remote.m.status().remote.pairing).toMatchObject({ stage: "failed", message: expect.stringMatching(/not accepting/) });
    master.m.openPairing("operator");
    const wrong = master.m.status().host.pairing!.pin === "000000" ? "111111" : "000000";
    await remote.m.pairWith(`127.0.0.1:${port}`, wrong, "PC");
    expect(remote.m.status().remote.pairing?.message).toBe("Wrong PIN.");
    await remote.m.pairWith(`127.0.0.1:${port}`, "12ab", "PC");
    expect(remote.m.status().remote.pairing?.message).toMatch(/6 digits/);
    expect(master.m.status().host.devices).toHaveLength(0);
  });

  it("a connection arriving before the renderer is ready is dropped, not left half-open", async () => {
    const store = new DistStore(masterDir, box); store.saveSettings({ ...store.loadSettings(), port });
    const w = makeManager(masterDir, "mac");                    // relay NOT started
    await w.m.setMode("master");
    w.m.openPairing("operator");
    const remote = makeManager(remoteDir, "pc"); await remote.m.setMode("remote");
    const done = remote.m.pairWith(`127.0.0.1:${port}`, w.m.status().host.pairing!.pin, "PC");
    await approveWhenPending(w.m); await done;
    await tick(300);
    expect(w.m.status().host.clients).toHaveLength(0);
    expect(remote.m.status().remote.phase).not.toBe("live");
  });
});
