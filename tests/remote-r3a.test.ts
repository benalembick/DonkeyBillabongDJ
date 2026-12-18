/**
 * R3A through the real stack minus Electron and the browser: the waveform HTTP route (auth, gzip, revision cache), the host
 * waveform query, state revisions, and the seek safeguards (confirm on a playing deck, Auto DJ ownership, permissions).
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
import { gunzipSync } from "node:zlib";
import { decodeWaveform, type WaveSource } from "../src/remote/waveform";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

const PRIVATE_REFS = ["C:\\Users\\ben\\Music\\Secret Folder\\Alpha.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Bravo.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Charlie.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Delta.mp3", "C:\\Users\\ben\\Music\\Secret Folder\\Echo.mp3"];

let tmp: string, server: RemoteServer, host: RemoteHost, port: number, base: string;
let bus: CommandBus, engine: DJEngine, audio: FakeAudioEngine, library: LibraryStore, playlists: PlaylistStore, autoDJ: AutoDJ, workspace: WorkspaceStore;
let playlistId: string;
const fakeAnalysis: (WaveSource | null)[] = [null, null, null, null];
const overviewListeners = new Set<() => void>();
function synth(seconds: number, boost = 0): WaveSource {
  const fps = 150, n = seconds * fps, low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / fps; low[i] = Math.max(0, 1 - ((t % 0.5) / 0.5) * 3) * (0.6 + boost); mid[i] = 0.2; high[i] = (t % 0.25) < 0.02 ? 0.4 : 0.05; }
  return { fps, low, mid, high, sections: [{ kind: "intro", start: 0, end: 8, confidence: 0.8 }] };
}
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
  host = new RemoteHost({ bus, engine, audio: audio as never, library, playlists, autoDJ, workspace, bridge, log: new EventLog(),
    analysis: { get: (d) => fakeAnalysis[d] ?? null, on: (_e, cb) => { overviewListeners.add(cb); return () => overviewListeners.delete(cb); } } });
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

async function getBin(p: string, cookie: string) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", headers: { Cookie: cookie, "Accept-Encoding": "gzip" } }, (res) => { const chunks: Buffer[] = []; res.on("data", (d) => chunks.push(d)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })); });
    req.on("error", reject); req.end();
  });
}

describe("R3A waveform data service", () => {
  it("is not available without a session, and a track not on a deck has none", async () => {
    expect((await rawGet(`/api/waveform/${idOf(0)}`)).status).toBe(401);
    const cookie = await pairCookie();
    expect((await getBin(`/api/waveform/${idOf(0)}`, cookie)).status).toBe(404); // nothing loaded yet
    expect((await getBin("/api/waveform/not-an-id", cookie)).status).toBe(404);
    expect((await getBin("/api/waveform/..%2f..%2fetc", cookie)).status).toBe(404);
  });

  it("publishes a revision once the host has analysed the loaded track, then serves the same payload gzip-compressed and cached", async () => {
    const cookie = await pairCookie("Waves");
    const r = await Remote.open(cookie);
    expect((await r.cmd({ k: "load", deck: 0, track: idOf(0) })).ok).toBe(true);
    await until(() => r.state!.decks[0].status === "ready");
    expect(r.state!.decks[0].wave ?? null).toBeNull(); // not analysed yet: the phone shows the progress bar
    const dur = r.state!.decks[0].duration;
    fakeAnalysis[0] = synth(Math.round(dur));
    for (const cb of overviewListeners) cb();
    await until(() => !!r.state!.decks[0].wave);
    const rev = r.state!.decks[0].wave!;
    expect(rev).toMatch(/^[a-f0-9]{8}$/);

    const before = server.waveformStats();
    const a = await getBin(`/api/waveform/${idOf(0)}?rev=${rev}`, cookie);
    expect(a.status).toBe(200);
    expect(a.headers["content-encoding"]).toBe("gzip");
    expect(a.headers["x-wave-rev"]).toBe(rev);
    expect(a.headers["cache-control"]).toMatch(/immutable/);
    const raw = gunzipSync(a.body);
    const w = decodeWaveform(new Uint8Array(raw))!;
    expect(w).not.toBeNull(); expect(w.duration).toBeCloseTo(dur, 1);
    expect(a.body.length).toBeLessThan(raw.length); // actually compressed
    expect(raw.toString("latin1")).not.toMatch(/Secret Folder|C:\\/); // no file paths
    const b = await getBin(`/api/waveform/${idOf(0)}?rev=${rev}`, cookie);
    expect(b.status).toBe(200);
    const after = server.waveformStats();
    expect(after.requests - before.requests).toBe(2);
    expect(after.hits - before.hits).toBe(1); // the second one never reached the renderer
    expect(after.cached).toBeGreaterThanOrEqual(1);

    // A stale revision still gets the current data, but is told not to cache it forever.
    const stale = await getBin(`/api/waveform/${idOf(0)}?rev=00000000`, cookie);
    expect(stale.status).toBe(200); expect(stale.headers["cache-control"]).toBe("no-store"); expect(stale.headers["x-wave-rev"]).toBe(rev);

    // Re-analysis (e.g. a corrected grid refit that changes the data) gets a new revision; the old one is not served as current.
    fakeAnalysis[0] = synth(Math.round(dur), 0.3);
    for (const cb of overviewListeners) cb();
    await until(() => !!r.state!.decks[0].wave && r.state!.decks[0].wave !== rev);
    const cur = r.state!.decks[0].wave!;
    expect((await getBin(`/api/waveform/${idOf(0)}?rev=${cur}`, cookie)).headers["x-wave-rev"]).toBe(cur);
    expect((await getBin(`/api/waveform/${idOf(0)}`, cookie)).headers["x-wave-rev"]).toBe(cur); // no rev asked: always the current one
    expect(cur).not.toBe(rev);

    // Unloading clears it.
    fakeAnalysis[0] = null; for (const cb of overviewListeners) cb();
    await until(() => !r.state!.decks[0].wave);
    r.close();
  });

  it("a read-only device may view waveforms (view is enough) but cannot seek", async () => {
    const cookie = await pairCookie("Spectator", "readonly");
    const full = await Remote.open(await pairCookie("DJ")); // the same track is still on deck A
    const id = idOf(0);
    fakeAnalysis[0] = synth(Math.round(full.state!.decks[0].duration));
    for (const cb of overviewListeners) cb();
    await until(() => !!full.state!.decks[0].wave);
    expect((await getBin(`/api/waveform/${id}`, cookie)).status).toBe(200);
    const ro = await Remote.open(cookie);
    expect((await ro.cmd({ k: "bus", a: "deck1.seek", v: 0.5 })).code).toBe("forbidden");
    ro.close(); full.close();
  });
});

describe("R3A seek safeguards", () => {
  it("seeking a stopped deck works; a playing deck needs confirmation; Auto DJ's decks are refused", async () => {
    const r = await Remote.open(await pairCookie("Seeker"));
    if (autoDJ.getState().status !== "OFF") autoDJ.stop();
    await until(() => r.state!.autodj.status === "OFF");
    if (r.state!.decks[0].status !== "ready") { await r.cmd({ k: "load", deck: 0, track: idOf(0) }); await until(() => r.state!.decks[0].status === "ready"); }
    if (engine.getState().decks[0].playing) bus.send("deck1.play", 1, "ui");
    await until(() => !r.state!.decks[0].playing);
    const seeks = () => audio.calls.filter((c) => c.fn === "seek").length;
    const n0 = seeks();
    const ok = await r.cmd({ k: "bus", a: "deck1.seek", v: 0.25 });
    expect(ok.ok).toBe(true);
    expect(seeks()).toBeGreaterThan(n0);

    bus.send("deck1.play", 1, "ui");
    await until(() => r.state!.decks[0].playing);
    const n1 = seeks();
    const needs = await r.cmd({ k: "bus", a: "deck1.seek", v: 0.5 });
    expect(needs.ok).toBe(false); expect(needs.code).toBe("confirm");
    expect(seeks()).toBe(n1); // nothing happened
    const confirmed = await r.cmd({ k: "bus", a: "deck1.seek", v: 0.5, confirm: true });
    expect(confirmed.ok).toBe(true);
    expect(seeks()).toBeGreaterThan(n1);

    // Auto DJ owns deck A/B while it runs: waveform seeking cannot override it, confirmed or not.
    bus.send("deck1.play", 1, "ui"); await until(() => !r.state!.decks[0].playing);
    const started = await r.cmd({ k: "autodj", a: "start", playlist: playlistId });
    expect(started.ok, started.reason).toBe(true);
    await until(() => r.state!.autodj.status === "ACTIVE");
    await until(() => r.state!.decks[0].autoOwned === true);
    const n2 = seeks();
    const refused = await r.cmd({ k: "bus", a: "deck1.seek", v: 0.1, confirm: true });
    expect(refused.ok).toBe(false); expect(refused.code).toBe("refused"); expect(refused.reason).toMatch(/Auto DJ/);
    expect(seeks()).toBe(n2);
    // A deck Auto DJ does not use stays seekable.
    expect((await r.cmd({ k: "bus", a: "deck3.seek", v: 0.1 })).code).not.toBe("refused");
    autoDJ.stop();
    r.close();
  });
});

describe("R3A on-screen scratch from a phone", () => {
  it("scratches through the engine, is bounded, refuses Auto DJ's decks and always ends", async () => {
    const r = await Remote.open(await pairCookie("Scratcher"));
    if (autoDJ.getState().status !== "OFF") autoDJ.stop();
    await until(() => r.state!.autodj.status === "OFF");
    if (r.state!.decks[0].status !== "ready") { await r.cmd({ k: "load", deck: 0, track: idOf(0) }); await until(() => r.state!.decks[0].status === "ready"); }
    const n = (fn: string) => audio.calls.filter((c) => c.fn === fn).length;
    const lastMove = () => audio.calls.filter((c) => c.fn === "scratchMove").pop();

    expect((await r.cmd({ k: "scratch", deck: 0, p: "move", s: 0.1 })).ok).toBe(false); // no session yet
    const b = await r.cmd({ k: "scratch", deck: 0, p: "begin" });
    expect(b.ok, b.reason).toBe(true);
    expect(audio.calls.filter((c) => c.fn === "setScratching").pop()?.args[0]).toBe(true);
    const m0 = n("scratchMove");
    expect((await r.cmd({ k: "scratch", deck: 0, p: "move", s: -0.25 })).ok).toBe(true);
    expect(n("scratchMove")).toBe(m0 + 1); expect(lastMove()?.args[0]).toBeCloseTo(-0.25);
    // a huge step is rejected at the parser, so a malicious or buggy phone cannot jump the record
    expect((await r.cmd({ k: "scratch", deck: 0, p: "move", s: 50 })).ok).toBe(false);
    expect(n("scratchMove")).toBe(m0 + 1);
    expect((await r.cmd({ k: "scratch", deck: 0, p: "end" })).ok).toBe(true);
    expect(audio.calls.filter((c) => c.fn === "setScratching").pop()?.args[0]).toBe(false);
    expect((await r.cmd({ k: "scratch", deck: 0, p: "move", s: 0.1 })).ok).toBe(false); // ended

    // a dropped phone never leaves the record held
    await r.cmd({ k: "scratch", deck: 0, p: "begin" });
    r.close();
    await until(() => audio.calls.filter((c) => c.fn === "setScratching").pop()?.args[0] === false);
    expect(engine.getState().decks[0].scratching).toBe(false);

    // Auto DJ owns decks A/B while it runs
    const r2 = await Remote.open(await pairCookie("Scratcher 2"));
    for (const i of [0, 1]) if (engine.getState().decks[i].playing) bus.send(`deck${i + 1}.play`, 1, "ui");
    await until(() => !engine.getState().decks[0].playing && !engine.getState().decks[1].playing);
    const started = await r2.cmd({ k: "autodj", a: "start", playlist: playlistId });
    expect(started.ok, started.reason).toBe(true);
    await until(() => r2.state!.decks[0].autoOwned === true);
    const refused = await r2.cmd({ k: "scratch", deck: 0, p: "begin" });
    expect(refused.ok).toBe(false); expect(refused.code).toBe("refused"); expect(refused.reason).toMatch(/Auto DJ/);
    autoDJ.stop(); r2.close();

    // read-only devices cannot scratch
    const ro = await Remote.open(await pairCookie("Viewer", "readonly"));
    expect((await ro.cmd({ k: "scratch", deck: 0, p: "begin" })).code).toBe("forbidden");
    ro.close();
  });
});
