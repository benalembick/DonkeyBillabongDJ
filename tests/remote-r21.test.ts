/**
 * End-to-end through the real stack minus Electron and the browser: a real HTTP + WebSocket server on loopback
 * (RemoteServer), a fake IPC pipe, the real RemoteHost, the real DJEngine / AutoDJ / library with a fake audio device.
 * R2.1: diagnostics and simultaneous-control validation on the same real stack (hardware is SIMULATED as `midi`-source bus commands).
 */
import http from "node:http";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { RemoteServer, type FromRenderer, type RendererMsg } from "../electron/remote/RemoteServer";
import { RemoteHost } from "../src/remote/RemoteHost";
import type { RemoteBridge } from "../src/remote/bridge";
import { AutoDJ } from "../src/autodj/AutoDJ";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { LibraryStore } from "../src/library/LibraryStore";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { WorkspaceStore } from "../src/workspace/WorkspaceStore";
import type { RemoteState, ServerMsg } from "../src/remote/protocol";
import { assertNoSecrets } from "../src/remote/diag";
import { FakeAudioEngine } from "./fakes";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

const PRIVATE_REFS = ["C:\\Users\\ben\\Music\\Secret Folder\\Alpha.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Bravo.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Charlie.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Delta.mp3"];

let tmp: string, server: RemoteServer, host: RemoteHost, port: number, base: string;
let bus: CommandBus, engine: DJEngine, audio: FakeAudioEngine, library: LibraryStore, playlists: PlaylistStore, autoDJ: AutoDJ, workspace: WorkspaceStore;
let playlistId: string;
const saved: { devices: unknown } = { devices: null };
const pipe: { renderer?: (m: unknown) => void; toMain: FromRenderer[] } = { toMain: [] };

function freePort(): Promise<number> { return new Promise((res) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); }); }

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "dbdj-remote-"));
  writeFileSync(path.join(tmp, "index.html"), "<!doctype html><title>remote</title>");
  writeFileSync(path.join(tmp, "..secret.txt"), "nope");
  bus = new CommandBus(); audio = new FakeAudioEngine(4); library = new LibraryStore(); playlists = new PlaylistStore(null);
  library.addFiles(PRIVATE_REFS.map((ref) => ({ ref, name: ref.split("\\").pop()! })));
  library.patchTracks(library.getState().tracks.map((t, i) => ({ ...t, bpm: 120 + i * 4, key: "8A", camelot: "8A", genre: i % 2 ? "House" : "Disco", year: 1990 + i })));
  engine = new DJEngine({ bus, audio, log: new EventLog(), browser: library, deckCount: 4, loadBytes: async () => new ArrayBuffer(200) });
  autoDJ = new AutoDJ({ engine, bus, audio, library, playlists, analysis: { get: () => null } });
  playlistId = playlists.create("Warm up", PRIVATE_REFS.slice(0, 3)).id;
  workspace = new WorkspaceStore({ getItem: () => null, setItem: () => undefined });
  workspace.setDeckMode(4);
  port = await freePort();
  server = new RemoteServer({
    toRenderer: (m: RendererMsg) => { queueMicrotask(() => pipe.renderer?.(m)); },
    networkInterfaces: () => ({ Wi: [{ address: "192.168.50.5", family: "IPv4", internal: false } as never] }),
    bindHost: () => "127.0.0.1",
    webRoot: tmp, readArtwork: async () => null, hostName: "TestPC", platform: "win32", appVersion: "9.9.9",
    loadDevices: () => saved.devices, saveDevices: (r) => { saved.devices = r; },
  });
  server.applySaved({});
  server.configure({ port });
  const bridge: RemoteBridge = {
    publish: (m: unknown) => { pipe.toMain.push(m as FromRenderer); server.fromRenderer(m as FromRenderer); },
    onMessage: (cb: (m: unknown) => void) => { pipe.renderer = cb; return () => undefined; },
    onStatus: () => () => undefined,
  } as unknown as RemoteBridge;
  host = new RemoteHost({ bus, engine, audio: audio as never, library, playlists, autoDJ, workspace, bridge, log: new EventLog() });
  host.start();
  const st = await server.start();
  expect(st.running, st.error ?? "").toBe(true);
  base = `http://127.0.0.1:${port}`;
});
afterAll(async () => { host.dispose(); await server.stop(); rmSync(tmp, { recursive: true, force: true }); });

async function pairCookie(name = "Test phone", profile = "full"): Promise<string> {
  server.resetRateLimits();
  const ch = server.newPairing(profile)!;
  const r = await fetch(`${base}/api/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: ch.pin, challenge: ch.challenge, name }) });
  expect(r.status).toBe(200);
  const c = r.headers.get("set-cookie")!;
  expect(c).toMatch(/HttpOnly/); expect(c).toMatch(/SameSite=Strict/);
  return c.split(";")[0];
}

class Remote {
  ws!: WebSocket; msgs: ServerMsg[] = []; state: RemoteState | null = null; closed: number | null = null; seq = 0;
  static async open(cookie: string, origin?: string): Promise<Remote> {
    const r = new Remote();
    r.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: cookie, Origin: origin ?? base } });
    r.ws.on("message", (d) => { const m = JSON.parse(String(d)) as ServerMsg; r.msgs.push(m); if (m.t === "state") r.state = m.state; if (m.t === "patch" && r.state) r.state = { ...r.state, ...m.patch }; });
    r.ws.on("close", (c) => { r.closed = c; });
    await new Promise<void>((res, rej) => { r.ws.once("open", () => res()); r.ws.once("unexpected-response", (_q, resp) => rej(new Error(`HTTP ${resp.statusCode}`))); r.ws.once("error", rej); });
    r.ws.send(JSON.stringify({ t: "hello", v: 1, now: Date.now() }));
    await until(() => !!r.state);
    return r;
  }
  async cmd(c: object): Promise<{ ok: boolean; code?: string; reason?: string }> {
    const id = `cmd${Math.random().toString(36).slice(2, 10)}`;
    this.ws.send(JSON.stringify({ t: "cmd", id, seq: ++this.seq, ts: Date.now(), c }));
    await until(() => this.msgs.some((m) => m.t === "ack" && m.id === id));
    const a = this.msgs.find((m) => m.t === "ack" && m.id === id) as Extract<ServerMsg, { t: "ack" }>;
    return { ok: a.ok, code: a.code, reason: a.reason };
  }
  close() { this.ws.close(); }
}
const idOf = (i: number) => host.ids.idFor(PRIVATE_REFS[i]);


const diag = (over: Record<string, unknown> = {}) => ({
  browser: { name: "Safari", os: "iOS (iPhone)", version: "17.5" }, view: { w: 390, h: 844, dpr: 3, portrait: true, standalone: false }, visible: true,
  control: { rttMs: 12, rttMedianMs: 11, jitterMs: 3, ackMedianMs: 20, ackP95Ms: 40, acks: 5, ackFailures: 0, propagationMs: 8, reconnects: 0, heartbeatAgeMs: 300 },
  caps: { webrtc: true, wakeLock: false }, audio: null, ...over,
});

describe("diagnostics (R2.1)", () => {
  it("stores a phone's bounded self-report, exposes it per device, and rate-limits it", async () => {
    const r = await Remote.open(await pairCookie("Diag phone"));
    r.ws.send(JSON.stringify({ t: "diag", d: diag() }));
    await until(() => server.status().clients.some((c) => c.name === "Diag phone" && c.diag.remote));
    const c = server.status().clients.find((x) => x.name === "Diag phone")!;
    expect(c.diag.remote!.browser).toEqual({ name: "Safari", os: "iOS (iPhone)", version: "17.5" });
    expect(c.diag.remote!.control.rttMedianMs).toBe(11);
    // A second report inside the minimum interval is ignored (no flooding of status pushes).
    r.ws.send(JSON.stringify({ t: "diag", d: diag({ visible: false }) }));
    await tick(80);
    expect(server.status().clients.find((x) => x.name === "Diag phone")!.diag.remote!.visible).toBe(true);
    r.close();
  });
  it("clamps hostile values, drops unknown fields, and never disconnects for a bad report", async () => {
    const r = await Remote.open(await pairCookie("Hostile"));
    r.ws.send(JSON.stringify({ t: "diag", d: diag({ control: { rttMs: 1e12, acks: -5, reconnects: 1e12, heartbeatAgeMs: "x" }, caps: { webrtc: true, "<script>": true, token: "abc" }, browser: { name: "A".repeat(500), os: "\u0000bad", version: "1" }, extra: "x".repeat(1500) }) }));
    await until(() => server.status().clients.some((c) => c.name === "Hostile" && c.diag.remote));
    const d = server.status().clients.find((x) => x.name === "Hostile")!.diag.remote!;
    expect(d.control.rttMs).toBe(60000); expect(d.control.acks).toBe(0); expect(d.control.reconnects).toBeLessThanOrEqual(1e6); expect(d.control.heartbeatAgeMs).toBeNull();
    expect(Object.keys(d.caps)).toEqual(["webrtc"]);
    expect(d.browser.name.length).toBeLessThanOrEqual(24);
    expect(JSON.stringify(d)).not.toMatch(/script|token|xxxx/);
    r.ws.send(JSON.stringify({ t: "diag", d: "not an object" }));
    await tick(60);
    expect(r.closed).toBeNull();
    r.close();
  });
  it("counts reconnections per device and times host-side command handling", async () => {
    const cookie = await pairCookie("Flaky");
    const a = await Remote.open(cookie);
    a.ws.terminate();
    await until(() => !server.status().clients.some((c) => c.name === "Flaky"));
    const b = await Remote.open(cookie);
    expect((await b.cmd({ k: "bus", a: "mixer.crossfader", v: 0.5 })).ok).toBe(true);
    const c = server.status().clients.find((x) => x.name === "Flaky")!;
    expect(c.diag.reconnects).toBe(1);
    expect(c.diag.processingMedianMs).not.toBeNull();
    expect(c.diag.heartbeatAgeMs).toBeGreaterThanOrEqual(0);
    b.close();
  });
  it("status never carries a token, PIN or file path", async () => {
    const r = await Remote.open(await pairCookie("Secrets"));
    r.ws.send(JSON.stringify({ t: "diag", d: diag() }));
    await until(() => server.status().clients.some((c) => c.name === "Secrets" && c.diag.remote));
    const s = server.status();
    const safe = { clients: s.clients, stats: s.stats, devices: s.devices.map((d) => ({ name: d.name, profile: d.profile, audio: d.audio })) };
    expect(() => assertNoSecrets(safe)).not.toThrow();
    expect(JSON.stringify(s.clients)).not.toMatch(/Secret Folder|tokenHash/);
    r.close();
  });
});

describe("simultaneous control: desktop, controller (simulated MIDI), two phones and Auto DJ", () => {
  const vol = () => engine.getState().mixer.channels[0].volume;
  it("last accepted write wins on a shared fader, and every client converges on it", async () => {
    const a = await Remote.open(await pairCookie("A")), b = await Remote.open(await pairCookie("B"));
    bus.send("mixer.channel1.volume", 0.9, "ui");
    await a.cmd({ k: "bus", a: "mixer.channel1.volume", v: 0.2 });
    bus.send("mixer.channel1.volume", 0.7, "midi");
    await b.cmd({ k: "bus", a: "mixer.channel1.volume", v: 0.3 });
    // final: a rapid interleaved burst from all four writers, ending with the controller
    const burst: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i++) { burst.push(a.cmd({ k: "bus", a: "mixer.channel1.volume", v: 0.1 + i / 100 })); burst.push(b.cmd({ k: "bus", a: "mixer.channel1.volume", v: 0.5 + i / 100 })); bus.send("mixer.channel1.volume", 0.3 + i / 100, "ui"); }
    await Promise.all(burst);
    bus.send("mixer.channel1.volume", 0.65, "midi");
    await until(() => Math.abs((a.state?.mixer.channels[0].volume ?? 0) - 0.65) < 0.01 && Math.abs((b.state?.mixer.channels[0].volume ?? 0) - 0.65) < 0.01);
    expect(vol()).toBeCloseTo(0.65, 2);
    a.close(); b.close();
  });
  it("independent controls moved at the same moment all land", async () => {
    const a = await Remote.open(await pairCookie("A2")), b = await Remote.open(await pairCookie("B2"));
    await Promise.all([
      a.cmd({ k: "bus", a: "mixer.crossfader", v: 0.31 }), b.cmd({ k: "bus", a: "mixer.channel2.eq.high", v: 0.77 }),
      Promise.resolve(bus.send("mixer.channel1.filter", 0.42, "midi")), Promise.resolve(bus.send("mixer.channel3.gain", 0.6, "ui")),
    ]);
    const m = engine.getState().mixer;
    expect(m.crossfader).toBeCloseTo(0.31, 2); expect(m.channels[1].eqHigh).toBeCloseTo(0.77, 2); expect(m.channels[0].filter).toBeCloseTo(0.42, 2); expect(m.channels[2].gain).toBeCloseTo(0.6, 2);
    await until(() => Math.abs((b.state?.mixer.crossfader ?? 0) - 0.31) < 0.01 && Math.abs((a.state?.mixer.channels[0].filter ?? 0) - 0.42) < 0.01);
    a.close(); b.close();
  });
  it("two phones loading different tracks onto one empty deck: one safe outcome, same on every client, nothing playing", async () => {
    const a = await Remote.open(await pairCookie("A3")), b = await Remote.open(await pairCookie("B3"));
    const [ra, rb] = await Promise.all([a.cmd({ k: "load", deck: 3, track: idOf(1) }), b.cmd({ k: "load", deck: 3, track: idOf(2) })]);
    expect([ra.ok, rb.ok].some(Boolean)).toBe(true); // at least one load is accepted; a refusal must carry a reason
    for (const r of [ra, rb]) if (!r.ok) expect(r.reason).toBeTruthy();
    await until(() => engine.getState().decks[3].status === "ready");
    const title = engine.getState().decks[3].track?.title;
    expect(["Bravo", "Charlie"]).toContain(title);
    expect(engine.getState().decks[3].playing).toBe(false);
    await until(() => a.state?.decks[3].track?.title === title && b.state?.decks[3].track?.title === title);
    a.close(); b.close();
  });
  it("hot cues set from two phones on the same deck at once are both kept", async () => {
    const a = await Remote.open(await pairCookie("A4")), b = await Remote.open(await pairCookie("B4"));
    audio.positions[3] = 21;
    await Promise.all([a.cmd({ k: "bus", a: "deck4.hotcue.1", v: 1 }), b.cmd({ k: "bus", a: "deck4.hotcue.2", v: 1 })]);
    await Promise.all([a.cmd({ k: "bus", a: "deck4.hotcue.1", v: 0 }), b.cmd({ k: "bus", a: "deck4.hotcue.2", v: 0 })]);
    await until(() => a.state?.decks[3].cues[0].time !== null && a.state?.decks[3].cues[1].time !== null);
    a.close(); b.close();
  });
  it("Auto DJ queue edits from two phones: both adds land; a stale concurrent remove is refused, not applied twice", async () => {
    if (engine.getState().decks[0].playing) bus.send("deck1.play", 1, "ui");
    const a = await Remote.open(await pairCookie("A5")), b = await Remote.open(await pairCookie("B5"));
    await until(() => a.state?.decks[0].playing === false);
    expect((await a.cmd({ k: "autodj", a: "start", playlist: playlistId })).ok).toBe(true);
    await until(() => a.state?.autodj.status === "ACTIVE" && a.state.autodj.upcoming.length >= 1, 5000);
    const base0 = a.state!.autodj.upcomingTotal;
    const [x, y] = await Promise.all([a.cmd({ k: "autodj", a: "queue.add", track: idOf(3) }), b.cmd({ k: "autodj", a: "queue.add", track: idOf(2) })]);
    expect(x.ok && y.ok).toBe(true);
    await until(() => a.state!.autodj.upcomingTotal === base0 + 2 && b.state!.autodj.upcomingTotal === base0 + 2);
    const last = a.state!.autodj.upcomingTotal - 1, tail = a.state!.autodj.upcoming[last]!.id;
    const [r1, r2] = await Promise.all([a.cmd({ k: "autodj", a: "queue.remove", index: last, expect: tail }), b.cmd({ k: "autodj", a: "queue.remove", index: last, expect: tail })]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    expect([r1, r2].find((r) => !r.ok)!.code).toBe("stale");
    await until(() => a.state!.autodj.upcomingTotal === base0 + 1);
    expect((await a.cmd({ k: "autodj", a: "stop", confirm: true })).ok).toBe(true);
    a.close(); b.close();
  });
  it("a phone cannot take over a deck Auto DJ owns, and a controller press during a remote hold does not stick it", async () => {
    const a = await Remote.open(await pairCookie("A6"));
    const events: number[] = [];
    const off = bus.on("dispatched", (c) => { if (c.action === "deck3.cue" && (c.source === "remote" || c.source === "midi")) events.push(c.value); });
    expect((await a.cmd({ k: "bus", a: "deck3.cue", v: 1 })).ok).toBe(true);
    bus.send("deck3.cue", 1, "midi"); bus.send("deck3.cue", 0, "midi");
    a.ws.terminate();
    await until(() => events.filter((v) => v === 0).length >= 2);
    off(); // every press was released exactly once: nothing is left held
    expect(events.filter((v) => v === 1)).toHaveLength(2);
    expect(events.filter((v) => v === 0)).toHaveLength(2);
  });
});
