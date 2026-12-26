/**
 * WP2: certificate, pairing, authentication, pinned TLS and connection establishment, over REAL TLS sockets on
 * 127.0.0.1 inside one process. These are automated loopback tests: they prove the protocol and security logic, not
 * behaviour across two computers, a real LAN, firewalls or macOS.
 */
import { X509Certificate } from "node:crypto";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommandBus } from "../src/core/commands";
import { Emitter } from "../src/core/events";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { HostRouter } from "../src/distributed/host";
import { createSliceExecutor, sliceCoalesceKey, type SliceOps } from "../src/distributed/slice";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { fingerprintOfPem, generateIdentity, shortFingerprint } from "../electron/distributed/cert";
import { DesktopDeviceStore, DesktopPairing, pairProof } from "../electron/distributed/devices";
import { DesktopHost, type HostSink } from "../electron/distributed/DesktopHost";
import { awaitApproval, connectPinned, probeHost, requestPairing } from "../electron/distributed/DesktopClient";
import { ClientSession } from "../electron/distributed/ClientSession";

class FakeEngine extends Emitter<{ state: void }> {
  s = { decks: [{ index: 0, status: "ready", playing: false, tempo: 0, track: { title: "Song" } as { title: string } | null }], mixer: { masterLevel: 0.5 } };
  getState() { return this.s; }
}
const tick = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await tick(10); } };

interface Master { host: DesktopHost; devices: DesktopDeviceStore; pairing: DesktopPairing; router: HostRouter; calls: [string, number][]; playlists: PlaylistStore; port: number; fp: string; certPem: string; sessions: string[]; restart(): Promise<void> }

async function master(o: { name?: string; sweepMs?: number; now?: () => number } = {}): Promise<Master> {
  const identity = generateIdentity(o.name ?? "Test master");
  const calls: [string, number][] = [];
  const bus = new CommandBus();
  for (const a of ["deck1.play", "mixer.crossfader"]) bus.handle(a, (v, c) => { calls.push([c.action, v]); });
  const playlists = new PlaylistStore(null);
  const { executor } = createSliceExecutor({ bus, playlists, engine: new FakeEngine(), deckCount: () => 2 });
  const router = new HostRouter({ executor, host: { name: o.name ?? "Test master", platform: "darwin", appVersion: "0.1.70", deckCount: 2 } });
  const devices = new DesktopDeviceStore(o.now);
  const sessions: string[] = [];
  const pairing = new DesktopPairing({ hostFingerprint: () => identity.fingerprint, now: o.now, issue: (a) => { const { device, token } = devices.issue(a.name, a.role, a.ip, a.os, a.appVersion); return { token, deviceId: device.id, expiresAt: device.expiresAt }; } });
  const sink: HostSink = { open: (_id, session, send) => { sessions.push(`${session.name}:${session.role}`); const c = router.accept(session, send); return { receive: (t) => c.receive(t), close: (r) => c.close(r), drain: () => c.drain() }; } };
  const make = (port: number) => new DesktopHost({ identity, devices, pairing, sink, describe: () => ({ id: "host-1", session: "Friday night", device: "Studio Mac", os: "darwin", appVersion: "0.1.70" }), bind: { host: "127.0.0.1", port }, sweepMs: o.sweepMs ?? 10_000, now: o.now });
  const host = make(0);
  const { port } = await host.start();
  const out: Master = { host, devices, pairing, router, calls, playlists, port, fp: identity.fingerprint, certPem: identity.certPem, sessions,
    // A restart keeps the identity (loaded from disk in the app) and the trusted devices, and rebinds the same port.
    restart: async () => { await out.host.stop(); out.host = make(port); await out.host.start(); } };
  return out;
}

async function pair(m: Master, role: "operator" | "library" | "lighting" | "observer" = "operator", name = "Windows PC") {
  const win = m.pairing.open(role);
  const ep = { host: "127.0.0.1", port: m.port };
  const start = await requestPairing(ep, { pin: win.pin, name, os: "win32", appVersion: "0.1.70" });
  expect(m.pairing.pending()).toHaveLength(1);
  m.pairing.decide(m.pairing.pending()[0].id, true);
  const paired = await awaitApproval(ep, start, { pollMs: 20 });
  return { ep, start, paired };
}

let m: Master;
const extra: Master[] = [];
beforeEach(async () => { m = await master(); });
afterEach(async () => { await m.host.stop(); for (const e of extra.splice(0)) await e.host.stop(); });

describe("host certificate", () => {
  it("is a valid self-signed X.509 certificate with a stable fingerprint", () => {
    const id = generateIdentity("Studio Mac");
    const x = new X509Certificate(id.certPem);
    expect(x.subject).toContain("CN=Studio Mac");
    expect(x.verify(x.publicKey)).toBe(true);
    expect(new Date(x.validTo).getTime()).toBeGreaterThan(Date.now() + 9 * 365 * 86_400_000);
    expect(fingerprintOfPem(id.certPem)).toBe(id.fingerprint);
    expect(generateIdentity("Studio Mac").fingerprint).not.toBe(id.fingerprint);
    expect(shortFingerprint(id.fingerprint)).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/);
  });
});

describe("info endpoint and browser protection", () => {
  it("answers who the host is, with its certificate fingerprint, and refuses browsers", async () => {
    const { info, fingerprint } = await probeHost({ host: "127.0.0.1", port: m.port });
    expect(info).toMatchObject({ session: "Friday night", device: "Studio Mac", os: "darwin", protoMin: 2, protoMax: 2, pairing: false });
    expect(fingerprint).toBe(m.fp);
    const res = await fetch(`https://127.0.0.1:${m.port}/dist/info`, { headers: { origin: "https://evil.example" }, dispatcher: undefined } as never).catch(() => null);
    expect(res).toBeNull(); // untrusted self-signed certificate: a browser/fetch cannot even connect, and an Origin header is refused anyway
  });
  it("refuses an Origin header and unknown paths at the HTTP layer", async () => {
    const https = await import("node:https");
    const get = (path: string, headers: Record<string, string> = {}) => new Promise<number>((res, rej) => { https.get({ host: "127.0.0.1", port: m.port, path, headers, rejectUnauthorized: false }, (r) => { r.resume(); res(r.statusCode ?? 0); }).on("error", rej); });
    expect(await get("/dist/info", { origin: "https://evil.example" })).toBe(403);
    expect(await get("/nope")).toBe(404);
    expect(await get("/dist/info")).toBe(200);
  });
});

describe("pairing", () => {
  it("PIN + explicit approval issues a role-bound session; it connects over pinned TLS and works end to end", async () => {
    const { ep, start, paired } = await pair(m);
    expect(start.fingerprint).toBe(m.fp);
    expect(paired.role).toBe("operator");
    const svc = new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "Windows PC", kind: "desktop" }, coalesceKey: sliceCoalesceKey });
    await svc.connect();
    expect(svc.negotiated()).toMatchObject({ protocol: 2, role: "operator", host: { platform: "darwin" } });
    m.playlists.create("Opening set");
    expect((await svc.query("playlists.list", {})).items.map((i) => i.name)).toEqual(["Opening set"]);
    await svc.command("bus.send", { action: "deck1.play", value: 1 });
    expect(m.calls).toEqual([["deck1.play", 1]]);
    expect(m.sessions).toEqual(["Windows PC:operator"]);
    svc.disconnect();
  });

  it("a master with a large library/playlist set (frames over 64 KiB) still connects, and the client is not cut with 1009", async () => {
    const { ep, start, paired } = await pair(m);
    for (let i = 0; i < 900; i++) m.playlists.create(`Playlist ${i} ${"x".repeat(120)}`);
    const svc = new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "Windows PC", kind: "desktop" }, coalesceKey: sliceCoalesceKey });
    await svc.connect();
    let rows = 0; const off = svc.subscribe<{ items?: unknown[] } | null>("playlists", (u) => { rows = u.state?.items?.length ?? 0; });
    await until(() => rows >= 900, 5000);
    expect(JSON.stringify(m.playlists.getState()).length).toBeGreaterThan(64 * 1024);
    expect(svc.connection().status).toBe("live");
    off(); svc.disconnect();
  });

  it("the pairing window is single-use: a second device with the same PIN is refused", async () => {
    const win = m.pairing.open();
    const ep = { host: "127.0.0.1", port: m.port };
    await requestPairing(ep, { pin: win.pin, name: "A", os: "win32", appVersion: "x" });
    await expect(requestPairing(ep, { pin: win.pin, name: "B", os: "win32", appVersion: "x" })).rejects.toMatchObject({ message: expect.stringMatching(/not accepting/) });
  });

  it("wrong PINs are counted and lock the window; no window means no pairing", async () => {
    const ep = { host: "127.0.0.1", port: m.port };
    await expect(requestPairing(ep, { pin: "123456", name: "A", os: "win32", appVersion: "x" })).rejects.toMatchObject({ message: expect.stringMatching(/not accepting/) });
    const win = m.pairing.open();
    const wrong = win.pin === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) await expect(requestPairing(ep, { pin: wrong, name: "A", os: "win32", appVersion: "x" })).rejects.toMatchObject({ message: "Wrong PIN." });
    await expect(requestPairing(ep, { pin: wrong, name: "A", os: "win32", appVersion: "x" })).rejects.toMatchObject({ message: expect.stringMatching(/Too many wrong/) });
    await expect(requestPairing(ep, { pin: win.pin, name: "A", os: "win32", appVersion: "x" })).rejects.toBeTruthy(); // even the right PIN is locked out now
    expect(m.devices.records()).toHaveLength(0);
  });

  it("a PIN proof for a different certificate is refused without burning an attempt (interception signal)", async () => {
    const win = m.pairing.open();
    const r = m.pairing.request({ name: "X", ip: "1.2.3.4", os: "win32", appVersion: "x", nonce: "abcdefghijkl", proof: pairProof(win.pin, "a".repeat(64), "abcdefghijkl"), seenFingerprint: "a".repeat(64) });
    expect(r).toEqual({ ok: false, reason: "identity-mismatch" });
    expect(m.pairing.current()?.attempts).toBe(0);
  });

  it("the operator can decline, and the requester is told", async () => {
    const win = m.pairing.open();
    const ep = { host: "127.0.0.1", port: m.port };
    const start = await requestPairing(ep, { pin: win.pin, name: "A", os: "win32", appVersion: "x" });
    m.pairing.decide(m.pairing.pending()[0].id, false);
    await expect(awaitApproval(ep, start, { pollMs: 20 })).rejects.toMatchObject({ code: "forbidden" });
    expect(m.devices.records()).toHaveLength(0);
  });

  it("an unapproved request stays pending and expires; the token is handed out only once", async () => {
    let t = 1_000_000;
    const mm = await master({ now: () => t }); extra.push(mm);
    const win = mm.pairing.open();
    const ep = { host: "127.0.0.1", port: mm.port };
    const start = await requestPairing(ep, { pin: win.pin, name: "A", os: "win32", appVersion: "x" });
    mm.pairing.decide(mm.pairing.pending()[0].id, true);
    await awaitApproval(ep, start, { pollMs: 10 });
    await expect(awaitApproval(ep, start, { pollMs: 10, timeoutMs: 300 })).rejects.toBeTruthy(); // already collected
    const w2 = mm.pairing.open();
    const s2 = await requestPairing(ep, { pin: w2.pin, name: "B", os: "win32", appVersion: "x" });
    t += 3 * 60_000;
    await expect(awaitApproval(ep, s2, { pollMs: 10, timeoutMs: 300 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("the master picks the role at approval time", async () => {
    const win = m.pairing.open("operator");
    const ep = { host: "127.0.0.1", port: m.port };
    const start = await requestPairing(ep, { pin: win.pin, name: "A", os: "win32", appVersion: "x" });
    m.pairing.decide(m.pairing.pending()[0].id, true, "observer");
    expect((await awaitApproval(ep, start, { pollMs: 10 })).role).toBe("observer");
  });

  it("rate-limits pairing requests from one address", async () => {
    const ep = { host: "127.0.0.1", port: m.port };
    const codes: string[] = [];
    for (let i = 0; i < 16; i++) await requestPairing(ep, { pin: "000000", name: "A", os: "w", appVersion: "x" }).catch((e) => codes.push(String(e.code)));
    expect(codes).toContain("rate");
  });
});

describe("authentication and trust", () => {
  it("refuses a missing, wrong or revoked token", async () => {
    const { ep, start, paired } = await pair(m);
    await expect(connectPinned(ep, start.certPem, "x".repeat(43))).rejects.toMatchObject({ code: "unauthorised" });
    const svc = new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "PC", kind: "desktop" } });
    await svc.connect();
    m.devices.revoke(paired.deviceId);
    await expect(connectPinned(ep, start.certPem, paired.token)).rejects.toMatchObject({ code: "unauthorised" });
    svc.disconnect();
  });

  it("revocation cuts a live connection, and the master keeps playing", async () => {
    await m.host.stop(); m = await master({ sweepMs: 40 });
    const { ep, start, paired } = await pair(m);
    const svc = new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "PC", kind: "desktop" } });
    await svc.connect();
    expect(m.host.clients()).toHaveLength(1);
    m.devices.revoke(paired.deviceId);
    await until(() => svc.connection().status === "disconnected");
    expect(m.host.clients()).toHaveLength(0);
    expect(m.router.connections()).toBe(0);
  });

  it("an expired session no longer authenticates", async () => {
    let t = 5_000_000;
    const mm = await master({ now: () => t }); extra.push(mm);
    const { ep, start, paired } = await pair(mm);
    t += 31 * 86_400_000;
    await expect(connectPinned(ep, start.certPem, paired.token)).rejects.toMatchObject({ code: "unauthorised" });
  });

  it("PINS the certificate: a different master at the same address is refused during the handshake, before the token is sent", async () => {
    const { start, paired } = await pair(m);
    const impostor = await master({ name: "Impostor" }); extra.push(impostor);
    impostor.devices.load([]);
    await expect(connectPinned({ host: "127.0.0.1", port: impostor.port }, start.certPem, paired.token)).rejects.toMatchObject({ message: expect.stringMatching(/certificate/i) });
    expect(impostor.host.counters().upgrades).toBe(0);
    expect(impostor.host.counters().rejected).toBe(0); // it never even received the request carrying the token
    await expect(probeHost({ host: "127.0.0.1", port: impostor.port }, start.certPem)).rejects.toBeTruthy();
  });

  it("enforces the role over the real wire: an observer can read but not control", async () => {
    const { ep, start, paired } = await pair(m, "observer", "Tablet");
    const svc = new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "Tablet", kind: "desktop" } });
    await svc.connect();
    await expect(svc.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "forbidden" });
    expect(await svc.query("playlists.list", {})).toMatchObject({ items: [] });
    expect(m.calls).toHaveLength(0);
    svc.disconnect();
  });

  it("negotiates protocol compatibility: an old client is told so and dropped; oversize frames close the connection", async () => {
    const { start, paired, ep } = await pair(m);
    const open = () => new Promise<WebSocket>((res, rej) => { const ws = new WebSocket(`wss://127.0.0.1:${ep.port}/dist/ws`, { ca: start.certPem, checkServerIdentity: () => undefined, headers: { authorization: `Bearer ${paired.token}` } } as unknown as WebSocket.ClientOptions); ws.on("open", () => res(ws)); ws.on("error", rej); });
    const a = await open(); const got: string[] = [];
    a.on("message", (d) => got.push(d.toString()));
    a.send(JSON.stringify({ t: "hello", v: 1, minV: 1, client: { name: "old", kind: "mobile" }, now: 0 }));
    await until(() => got.length > 0);
    expect(JSON.parse(got[0])).toMatchObject({ t: "bye", code: "incompatible" });
    a.close();
    await until(() => m.host.clients().length === 0);
    const b = await open(); let closeCode = 0;
    b.on("close", (c) => { closeCode = c; });
    b.send(JSON.stringify({ t: "hello", v: 2, minV: 2, client: { name: "x", kind: "desktop" }, now: 0 }));
    b.send("x".repeat(70_000));
    await until(() => closeCode !== 0);
    expect(closeCode).toBeGreaterThan(0);
  });

  it("a second connection from the same device replaces the first", async () => {
    const { ep, start, paired } = await pair(m);
    const mk = () => new RemoteAdapter<SliceOps>({ connect: () => connectPinned(ep, start.certPem, paired.token), client: { name: "PC", kind: "desktop" } });
    const a = mk(), b = mk();
    await a.connect(); await b.connect();
    await until(() => a.connection().status === "disconnected");
    expect(m.host.clients()).toHaveLength(1);
    expect(b.connection().status).toBe("live");
    b.disconnect();
  });
});

describe("reconnection (ClientSession)", () => {
  it("reconnects after the master restarts with the same identity, resyncs before controls return, and replays nothing", async () => {
    const { ep, start, paired } = await pair(m);
    const session = new ClientSession<SliceOps>({ endpoint: ep, certPem: start.certPem, token: paired.token, client: { name: "PC" }, backoffMs: [30, 60], heartbeatMs: 0 });
    const phases: string[] = [];
    session.onState((s) => phases.push(s.phase));
    await session.start();
    const seen: { stale: boolean; n: number }[] = [];
    session.adapter.subscribe<{ items: unknown[] }>("playlists", (u) => seen.push({ stale: u.stale, n: (u.state as { items: unknown[] }).items.length }));
    await until(() => seen.length > 0);
    expect(session.state().phase).toBe("live");
    m.host.disconnectAll();                                   // the link drops (host restart, cable, sleep...)
    await until(() => ["retrying", "connecting"].includes(session.state().phase));
    await expect(session.adapter.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "disconnected" });
    m.playlists.create("Added while the remote was away");
    await m.restart();
    await until(() => session.state().phase === "live");
    await until(() => seen.at(-1)?.n === 1);
    expect(seen.at(-1)?.stale).toBe(false);                   // fresh authoritative snapshot
    expect(phases).toEqual(expect.arrayContaining(["retrying", "resyncing", "live"]));
    expect(m.calls).toHaveLength(0);                          // the refused command was never replayed
    await session.adapter.command("bus.send", { action: "deck1.play", value: 1 });
    expect(m.calls).toHaveLength(1);
    session.stop();
  });

  it("stops retrying and reports 'revoked' when the master no longer accepts this computer", async () => {
    const { ep, start, paired } = await pair(m);
    const session = new ClientSession<SliceOps>({ endpoint: ep, certPem: start.certPem, token: paired.token, client: { name: "PC" }, backoffMs: [20], heartbeatMs: 0 });
    await session.start();
    m.devices.revoke(paired.deviceId);
    m.host.disconnectDevice(paired.deviceId);
    await until(() => session.state().phase === "revoked");
    expect(session.state().lastError).toMatch(/revoked|expired|Pair again/);
    session.stop();
  });
});
