/**
 * End-to-end through the real stack minus Electron and the browser: a real HTTP + WebSocket server on loopback
 * (RemoteServer), a fake IPC pipe, the real RemoteHost, the real DJEngine / AutoDJ / library with a fake audio device.
 * Proves desktop → remote sync, hardware → remote sync, remote → desktop control, and the security boundaries.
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
import { FakeAudioEngine } from "./fakes";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

const PRIVATE_REFS = ["C:\\Users\\ben\\Music\\Secret Folder\\Alpha.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Bravo.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Charlie.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Delta.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Echo.mp3"];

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
  async cmd(c: object): Promise<{ ok: boolean; code?: string; reason?: string; detail?: import("../src/remote/protocol").AckDetail }> {
    const id = `cmd${Math.random().toString(36).slice(2, 10)}`;
    this.ws.send(JSON.stringify({ t: "cmd", id, seq: ++this.seq, ts: Date.now(), c }));
    await until(() => this.msgs.some((m) => m.t === "ack" && m.id === id));
    const a = this.msgs.find((m) => m.t === "ack" && m.id === id) as Extract<ServerMsg, { t: "ack" }>;
    return { ok: a.ok, code: a.code, reason: a.reason, detail: a.detail };
  }
  close() { this.ws.close(); }
}
const idOf = (i: number) => host.ids.idFor(PRIVATE_REFS[i]);
const rawGet = (p: string, headers: Record<string, string> = {}) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", headers }, (res) => { let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); });
  req.on("error", reject); req.end();
});

describe("transport security", () => {
  it("serves the app shell but never an API or socket without a session", async () => {
    expect((await rawGet("/")).status).toBe(200);
    for (const p of ["/api/library/search?q=a", "/api/collections", `/api/art/${"a".repeat(40)}`]) expect((await rawGet(p)).status, p).toBe(401);
    await expect(Remote.open("dbdj_remote=forged-token-forged-token-forged")).rejects.toThrow(/401/);
    await expect(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: base } }); w.on("open", () => res("open")); w.on("error", rej); w.on("unexpected-response", (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))); })).rejects.toThrow(/401/);
  });
  it("rejects a rebinding Host header and cross-origin requests", async () => {
    expect((await rawGet("/", { Host: "evil.example:80" })).status).toBe(421);
    expect((await rawGet("/", { Host: `evil.example:${port}` })).status).toBe(421);
    const cookie = await pairCookie();
    expect((await rawGet("/api/collections", { Cookie: cookie, Origin: "http://evil.example" })).status).toBe(403);
    await expect(Remote.open(cookie, "http://evil.example")).rejects.toThrow(/403/);
    await expect(Remote.open(cookie, "null")).rejects.toThrow(/403/);
  });
  it("blocks path traversal out of the web root", async () => {
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2f..%2fpackage.json", "/%2e%2e%2f%2e%2e%2fWindows/win.ini", "/..\\..\\package.json", "/assets/../../package.json", "/%00"]) {
      const r = await rawGet(p);
      expect(r.body, p).not.toContain("donkey-billabong-dj");
      expect(r.body, p).not.toContain("[fonts]");
    }
    expect((await rawGet("/index.html.map")).status).toBe(404);
  });
  it("sends hardened headers", async () => {
    const r = await fetch(`${base}/`);
    expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("pairing: wrong PIN, expired/used challenge, flood limit", async () => {
    const ch = server.newPairing()!;
    const wrong = ch.pin === "123456" ? "654321" : "123456";
    const post = (pin: string) => fetch(`${base}/api/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin, challenge: ch.challenge, name: "x" }) });
    expect((await post(wrong)).status).toBe(401);
    expect((await post(ch.pin)).status).toBe(200);
    expect((await post(ch.pin)).status).toBe(401); // replayed challenge
    let limited = false;
    for (let i = 0; i < 15; i++) if ((await post("000000")).status === 429) limited = true;
    expect(limited).toBe(true);
  });
});

describe("state sync and control", () => {
  it("sends an authoritative snapshot with opaque ids and no file paths", async () => {
    const cookie = await pairCookie();
    const r = await Remote.open(cookie);
    const w = r.msgs.find((m) => m.t === "welcome") as Extract<ServerMsg, { t: "welcome" }>;
    expect(w.host).toMatchObject({ name: "TestPC", platform: "win32", deckCount: 4 });
    expect(r.state!.decks).toHaveLength(4);
    expect(JSON.stringify(r.msgs)).not.toMatch(/Secret Folder|C:\\\\|Users/);
    r.close();
  });
  it("desktop → remote: engine changes (and hardware-originated commands) reach the phone", async () => {
    const r = await Remote.open(await pairCookie());
    bus.send("mixer.crossfader", 0.2, "midi"); // a controller moved it
    await until(() => Math.abs((r.state?.mixer.crossfader ?? 1) - 0.2) < 0.01);
    bus.send("mixer.channel1.eq.low", 0.9, "midi");
    await until(() => Math.abs((r.state?.mixer.channels[0].eqLow ?? 0) - 0.9) < 0.01);
    r.close();
  });
  it("remote → desktop: load, play, hot cue, mixer, with acks; patches reflect the result", async () => {
    const r = await Remote.open(await pairCookie());
    expect((await r.cmd({ k: "load", deck: 0, track: idOf(0) })).ok).toBe(true);
    await until(() => r.state?.decks[0].status === "ready");
    expect(r.state!.decks[0].track?.title).toBe("Alpha");
    expect((await r.cmd({ k: "bus", a: "deck1.play", v: 1 })).ok).toBe(true);
    await until(() => r.state?.decks[0].playing === true);
    expect(engine.getState().decks[0].playing).toBe(true);
    expect((await r.cmd({ k: "bus", a: "mixer.channel1.volume", v: 0.4 })).ok).toBe(true);
    expect(engine.getState().mixer.channels[0].volume).toBeCloseTo(0.4);
    audio.positions[0] = 12;
    expect((await r.cmd({ k: "bus", a: "deck1.hotcue.2", v: 1 })).ok).toBe(true);
    expect((await r.cmd({ k: "bus", a: "deck1.hotcue.2", v: 0 })).ok).toBe(true);
    await until(() => r.state?.decks[0].cues[1].time !== null);
    expect(r.state!.decks[0].cues[1].time).toBeCloseTo(12, 0);
    r.close();
  });
  it("never replaces what is playing, and Auto DJ-owned decks are protected", async () => {
    const r = await Remote.open(await pairCookie());
    const res = await r.cmd({ k: "load", deck: 0, track: idOf(1) });
    expect(res).toMatchObject({ ok: false, code: "refused" });
    expect(engine.getState().decks[0].track?.title).toBe("Alpha");
    r.close();
  });
  it("rejects unknown / unlisted actions, bad ids, and demands confirmation for eject", async () => {
    const r = await Remote.open(await pairCookie());
    expect((await r.cmd({ k: "bus", a: "deck1.jog.platter", v: 1 })).code).toBe("unknown");
    expect((await r.cmd({ k: "bus", a: "lighting.blackout", v: 1 })).code).toBe("unknown");
    expect((await r.cmd({ k: "load", deck: 1, track: "zzzzzzzzzz" })).code).toBe("unavailable");
    expect((await r.cmd({ k: "load", deck: 1, track: "C:\\Windows\\system32" })).code).toBe("invalid");
    expect((await r.cmd({ k: "bus", a: "deck1.eject", v: 1 })).code).toBe("confirm");
    expect(engine.getState().decks[0].track?.title).toBe("Alpha");
    r.close();
  });
  it("dedupes repeated command ids and rejects stale button commands", async () => {
    const r = await Remote.open(await pairCookie());
    const send = (id: string, seq: number, ts: number) => r.ws.send(JSON.stringify({ t: "cmd", id, seq, ts, c: { k: "bus", a: "mixer.channel2.cue", v: 1 } }));
    send("dupcmd001", 1, Date.now()); send("dupcmd001", 2, Date.now());
    await until(() => r.msgs.filter((m) => m.t === "ack" && m.id === "dupcmd001").length >= 2);
    const acks = r.msgs.filter((m) => m.t === "ack" && m.id === "dupcmd001") as Extract<ServerMsg, { t: "ack" }>[];
    expect(acks.map((a) => a.code ?? "ok").sort()).toEqual(["duplicate", "ok"]);
    send("stalecmd01", 3, Date.now() - 60_000);
    await until(() => r.msgs.some((m) => m.t === "ack" && m.id === "stalecmd01"));
    expect((r.msgs.find((m) => m.t === "ack" && m.id === "stalecmd01") as Extract<ServerMsg, { t: "ack" }>).code).toBe("stale");
    r.close();
  });
  it("releases a held CUE when the phone vanishes", async () => {
    const r = await Remote.open(await pairCookie());
    const events: number[] = [];
    const off = bus.on("dispatched", (c) => { if (c.action === "deck2.cue" && c.source === "remote") events.push(c.value); });
    expect((await r.cmd({ k: "bus", a: "deck2.cue", v: 1 })).ok).toBe(true);
    r.ws.terminate(); // no release ever sent
    await until(() => events.includes(0));
    expect(events).toEqual([1, 0]);
    off();
  });
  it("closes oversized and malformed messages", async () => {
    const r = await Remote.open(await pairCookie());
    r.ws.send("x".repeat(6000));
    await until(() => r.closed !== null);
    expect(r.closed).toBe(1009);
    const r2 = await Remote.open(await pairCookie());
    r2.ws.send("{not json");
    await until(() => r2.closed !== null);
    expect(r2.closed).toBe(1007);
  });
});

describe("permissions, lock and revocation (enforced on the server)", () => {
  it("a read-only device sees state but cannot control, and a profile cannot be escalated by the client", async () => {
    const r = await Remote.open(await pairCookie("Viewer", "readonly"));
    expect(r.state).not.toBeNull();
    expect((await r.cmd({ k: "bus", a: "deck3.play", v: 1 })).code).toBe("forbidden");
    expect((await r.cmd({ k: "bus", a: "mixer.crossfader", v: 0.5 })).code).toBe("forbidden");
    expect((await r.cmd({ k: "autodj", a: "stop" })).code).toBe("forbidden");
    expect((await rawGet("/api/library/search?q=a", { Cookie: (await pairCookie("V2", "readonly")) })).status).toBe(403);
    r.close();
  });
  it("lock stops all commands but not the music or the state feed; unlock restores", async () => {
    const r = await Remote.open(await pairCookie());
    const playing = engine.getState().decks[0].playing;
    server.setLocked(true);
    await until(() => r.msgs.some((m) => m.t === "locked" && m.locked));
    expect((await r.cmd({ k: "bus", a: "mixer.crossfader", v: 0.9 })).code).toBe("locked");
    expect(engine.getState().decks[0].playing).toBe(playing);
    bus.send("mixer.crossfader", 0.6, "ui");
    await until(() => Math.abs((r.state?.mixer.crossfader ?? 0) - 0.6) < 0.01);
    server.setLocked(false);
    await until(() => r.msgs.filter((m) => m.t === "locked").length >= 2);
    expect((await r.cmd({ k: "bus", a: "mixer.crossfader", v: 0.5 })).ok).toBe(true);
    r.close();
  });
  it("revoking a device cuts it off immediately and permanently", async () => {
    const cookie = await pairCookie("Doomed");
    const r = await Remote.open(cookie);
    const id = server.status().devices.find((d) => d.name === "Doomed")!.id;
    server.revokeDevice(id);
    await until(() => r.closed !== null);
    expect(r.closed).toBe(4003);
    expect((await rawGet("/api/collections", { Cookie: cookie })).status).toBe(401);
    await expect(Remote.open(cookie)).rejects.toThrow(/401/);
  });
  it("music keeps playing when every remote disconnects", async () => {
    const r = await Remote.open(await pairCookie());
    const was = engine.getState().decks[0].playing;
    server.disconnectAll();
    await until(() => r.closed !== null);
    expect(engine.getState().decks[0].playing).toBe(was);
  });
});

describe("library over HTTP", () => {
  it("searches, paginates and never exposes file paths", async () => {
    const cookie = await pairCookie();
    const r = await fetch(`${base}/api/library/search?q=a&limit=2`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toMatch(/Secret Folder|Users|\.mp3|C:/);
    const page = JSON.parse(text);
    expect(page.total).toBe(4); expect(page.items).toHaveLength(2); expect(page.nextOffset).toBe(2);
    const p2 = await (await fetch(`${base}/api/library/search?q=a&limit=2&offset=2`, { headers: { Cookie: cookie } })).json();
    expect(p2.items).toHaveLength(2); expect(p2.nextOffset).toBeNull();
    const bpm = await (await fetch(`${base}/api/library/search?bpmMin=126&genre=house`, { headers: { Cookie: cookie } })).json();
    expect(bpm.items.map((t: { title: string }) => t.title)).toEqual(["Delta"]);
    const cols = await (await fetch(`${base}/api/collections`, { headers: { Cookie: cookie } })).json();
    expect(cols).toEqual([{ id: playlistId, kind: "playlist", name: "Warm up", count: 3 }]);
  });
  it("only serves artwork by a 40-hex id and never touches the filesystem by path", async () => {
    const cookie = await pairCookie();
    for (const p of ["/api/art/../../package.json", "/api/art/..%2f..%2fpackage.json", "/api/art/xyz", "/api/art/" + "g".repeat(40), "/api/art/" + "a".repeat(40)]) expect((await rawGet(p, { Cookie: cookie })).status, p).toBe(404);
  });
});

describe("Auto DJ remote management", () => {
  it("starts from a playlist, shows the queue, and edits it safely", async () => {
    // Auto DJ needs A/B stopped.
    if (engine.getState().decks[0].playing) bus.send("deck1.play", 1, "ui");
    const r = await Remote.open(await pairCookie());
    await until(() => r.state?.decks[0].playing === false);
    expect((await r.cmd({ k: "autodj", a: "start", playlist: playlistId })).ok).toBe(true);
    await until(() => r.state?.autodj.status === "ACTIVE" && r.state.autodj.upcoming.length >= 1, 5000);
    expect(r.state!.autodj.current?.title).toBe("Alpha");
    const q0 = r.state!.autodj.upcoming;
    expect((await r.cmd({ k: "autodj", a: "queue.add", track: idOf(3) })).ok).toBe(true);
    await until(() => r.state!.autodj.upcomingTotal === q0.length + 1);
    // A stale view cannot remove the wrong entry.
    expect((await r.cmd({ k: "autodj", a: "queue.remove", index: 0, expect: idOf(3) })).code).toBe("stale");
    expect((await r.cmd({ k: "autodj", a: "queue.remove", index: r.state!.autodj.upcomingTotal - 1, expect: idOf(3) })).ok).toBe(true);
    await until(() => r.state!.autodj.upcomingTotal === q0.length);
    // Stopping live playback needs an explicit confirmation.
    expect((await r.cmd({ k: "autodj", a: "stop" })).code).toBe("confirm");
    expect((await r.cmd({ k: "autodj", a: "stop", confirm: true })).ok).toBe(true);
    await until(() => r.state?.autodj.status === "OFF");
    r.close();
  });
});

describe("R2.3 batch queue and collection permissions", () => {
  it("queue.addMany: confirms big batches, skips duplicates and unknowns with reasons, and keeps order for play-next", async () => {
    if (engine.getState().decks[0].playing) bus.send("deck1.play", 1, "ui");
    const r = await Remote.open(await pairCookie());
    if (r.state?.autodj.status !== "ACTIVE") { expect((await r.cmd({ k: "autodj", a: "start", playlist: playlistId })).ok).toBe(true); await until(() => r.state?.autodj.status === "ACTIVE" && r.state.autodj.upcoming.length >= 1, 5000); }
    const before = r.state!.autodj.upcomingTotal;
    const a = await r.cmd({ k: "autodj", a: "queue.addMany", tracks: [idOf(3), idOf(4), "zzzzzzzzzz"], next: true });
    expect(a.ok).toBe(true);
    expect(a.detail?.added).toBe(2);
    expect(a.detail?.rejected.map((x) => x.id)).toEqual(["zzzzzzzzzz"]);
    await until(() => r.state!.autodj.upcomingTotal === before + 2);
    expect(r.state!.autodj.upcoming.slice(0, 2).map((t) => t.id)).toEqual([idOf(3), idOf(4)]);
    // Already queued: skipped, not duplicated.
    const dup = await r.cmd({ k: "autodj", a: "queue.addMany", tracks: [idOf(3)] });
    expect(dup.detail?.added ?? 0).toBe(0);
    expect(dup.detail?.rejected).toHaveLength(1);
    // More than the confirmation threshold needs confirm:true.
    const many = Array.from({ length: 12 }, (_, i) => `abcdefgh${String(i).padStart(2, "0")}`);
    expect((await r.cmd({ k: "autodj", a: "queue.addMany", tracks: many })).code).toBe("confirm");
    expect((await r.cmd({ k: "autodj", a: "queue.addMany", tracks: many, confirm: true })).detail?.added).toBe(0);
    r.close();
  });
  it("a read-only device cannot browse collections, read tracks or queue", async () => {
    const cookie = await pairCookie("Spectator", "readonly");
    expect((await rawGet("/api/collections", { Cookie: cookie })).status).toBe(403);
    expect((await rawGet("/api/collections/pl:abcdef", { Cookie: cookie })).status).toBe(403);
    expect((await rawGet(`/api/track/${idOf(0)}`, { Cookie: cookie })).status).toBe(403);
    expect((await rawGet("/api/library/search?collection=pl:abcdef", { Cookie: cookie })).status).toBe(403);
    const r = await Remote.open(cookie);
    expect((await r.cmd({ k: "autodj", a: "queue.addMany", tracks: [idOf(0)] })).code).toBe("forbidden");
    r.close();
  });
});
