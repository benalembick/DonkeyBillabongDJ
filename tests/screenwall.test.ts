import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ScreenWallServer, sanitiseSaved, type WallSaved } from "../electron/screenwall/server";
import { WALL_PROTOCOL, cleanName, parseScreenMsg, type HostMsg } from "../src/screenwall/protocol";

const caps = { css: [800, 600], screen: [800, 600], pixelRatio: 2, orientation: "landscape", webrtc: true, fullscreen: true, wakeLock: false, secureContext: false, visible: true, isFullscreen: false };
let server: ScreenWallServer | null = null;
let saved: WallSaved | null = null;
const dir = mkdtempSync(path.join(os.tmpdir(), "sw-"));
writeFileSync(path.join(dir, "index.html"), "<!doctype html>screen");
const sockets: WebSocket[] = [];

/** Advertises a LAN address but binds loopback, so the tests need no network. */
async function make(seed: unknown = { port: 0 }): Promise<ScreenWallServer> {
  server = new ScreenWallServer({
    networkInterfaces: () => ({ Ethernet: [{ address: "127.0.0.1", family: "IPv4", internal: false } as never] , Lan: [{ address: "192.168.50.2", family: "IPv4", internal: false } as never] }),
    webRoot: dir, load: () => seed, save: (d) => { saved = structuredClone(d); }, bindHost: () => "127.0.0.1",
  });
  return server;
}
async function started(seed?: unknown) {
  const s = await make(seed ?? { port: await freePort() });
  const st = await s.start();
  expect(st.error).toBeNull();
  return { s, port: Number(new URL(st.url!).port), token: st.joinUrl!.split("#k=")[1]! };
}
const freePort = () => new Promise<number>((r) => { const h = http.createServer(); h.listen(0, "127.0.0.1", () => { const p = (h.address() as { port: number }).port; h.close(() => r(p)); }); });
const host = (port: number) => `192.168.50.2:${port}`;

interface Screen { ws: WebSocket; got: HostMsg[]; next(t: HostMsg["t"]): Promise<HostMsg> }
function open(port: number, headers: Record<string, string> = {}): Promise<Screen> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { host: host(port), ...headers } });
  sockets.push(ws);
  const got: HostMsg[] = [];
  const waiting: (() => void)[] = [];
  ws.on("message", (d) => { got.push(JSON.parse(d.toString()) as HostMsg); waiting.splice(0).forEach((f) => f()); });
  const next = async (t: HostMsg["t"]): Promise<HostMsg> => {
    for (;;) { const i = got.findIndex((m) => m.t === t); if (i >= 0) return got.splice(i, 1)[0]!; await new Promise<void>((r) => waiting.push(r)); }
  };
  return new Promise((resolve, reject) => { ws.on("open", () => resolve({ ws, got, next })); ws.on("error", reject); });
}
let tabs = 0;
async function joinScreen(port: number, token: string, extra: { deviceId?: string; tab?: string; name?: string } = {}) {
  const sc = await open(port);
  sc.ws.send(JSON.stringify({ t: "hello", v: WALL_PROTOCOL, token, tab: extra.tab ?? `tab-number-${++tabs}`, deviceId: extra.deviceId ?? null, name: extra.name ?? "", caps }));
  return sc;
}
const get = (port: number, url: string, hostHeader = host(port)) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: url, headers: { host: hostHeader } }, (res) => { let body = ""; res.on("data", (d) => (body += d)); res.on("end", () => resolve({ status: res.statusCode!, body })); }).on("error", reject);
});

afterEach(async () => { sockets.splice(0).forEach((w) => w.terminate()); await server?.stop(); server = null; saved = null; });

describe("screen wall protocol", () => {
  it("accepts only the messages a screen may send", () => {
    expect(parseScreenMsg('{"t":"pong","n":1}')).toEqual({ t: "pong", n: 1 });
    expect(parseScreenMsg('{"t":"cmd","cmd":"play"}')).toBeNull();
    expect(parseScreenMsg("not json")).toBeNull();
    expect(parseScreenMsg(JSON.stringify({ t: "name", name: "x".repeat(5000) }))).toBeNull();
    expect(cleanName("  <b>Kitchen\n iPad</b> ")).toBe("bKitchen iPad/b");
  });
  it("drops saved screens that are invalid or duplicated", () => {
    const s = sanitiseSaved({ port: 1, slots: [{ deviceId: "aaaaaaaaaa", number: 1, name: "A" }, { deviceId: "bbbbbbbbbb", number: 1, name: "B" }, { deviceId: "x", number: 2 }] });
    expect(s.port).toBe(8767);
    expect(s.slots).toHaveLength(1);
  });
});

describe("screen wall server", () => {
  it("serves the receiver page and refuses traversal and foreign hosts", async () => {
    const { port } = await started();
    expect((await get(port, "/")).body).toContain("screen");
    expect((await get(port, "/../package.json")).status).toBe(404);
    expect((await get(port, "/%2e%2e/x.html")).status).toBe(404);
    expect((await get(port, "/", "evil.example")).status).toBe(403);
    await expect(open(port, { origin: "http://evil.example" })).rejects.toThrow();
  });

  it("numbers screens and gives a returning screen its number back", async () => {
    const { s, port, token } = await started();
    const a = await joinScreen(port, token, { name: "iPad" });
    const b = await joinScreen(port, token);
    const wa = await a.next("welcome") as Extract<HostMsg, { t: "welcome" }>;
    const wb = await b.next("welcome") as Extract<HostMsg, { t: "welcome" }>;
    expect([wa.number, wa.name, wb.number]).toEqual([1, "iPad", 2]);
    a.ws.close();
    const again = await joinScreen(port, token, { deviceId: wa.deviceId });
    expect(await again.next("welcome")).toMatchObject({ number: 1, name: "iPad", deviceId: wa.deviceId });
    expect(saved!.slots).toHaveLength(2);
    expect(s.status().screens.filter((x) => x.connected)).toHaveLength(2);
  });

  it("treats a duplicated tab as a new screen and a reload as the same one", async () => {
    const { port, token } = await started();
    const a = await joinScreen(port, token, { tab: "the-first-tab" });
    const { deviceId } = await a.next("welcome") as Extract<HostMsg, { t: "welcome" }>;
    const dup = await joinScreen(port, token, { deviceId, tab: "a-second-tab" });
    expect(await dup.next("welcome")).toMatchObject({ number: 2 });
    const reload = await joinScreen(port, token, { deviceId, tab: "the-first-tab" });
    expect(await reload.next("welcome")).toMatchObject({ number: 1 });
    expect(await a.next("bye")).toMatchObject({ code: "replaced" });
  });

  it("refuses a wrong or ended join code", async () => {
    const { s, port, token } = await started();
    const bad = await joinScreen(port, "nope");
    expect(await bad.next("bye")).toMatchObject({ code: "bad-token" });
    const ok = await joinScreen(port, token);
    await ok.next("welcome");
    s.newCode();
    expect(await ok.next("bye")).toMatchObject({ code: "bad-token" });
    const old = await joinScreen(port, token);
    expect(await old.next("bye")).toMatchObject({ code: "bad-token" });
    await s.stop();
    expect((await s.start()).joinUrl).not.toContain(token);
  });

  it("locks, disconnects and removes", async () => {
    const { s, port, token } = await started();
    const a = await joinScreen(port, token);
    const { deviceId } = await a.next("welcome") as Extract<HostMsg, { t: "welcome" }>;
    s.setLocked(true);
    const late = await joinScreen(port, token);
    expect(await late.next("bye")).toMatchObject({ code: "locked" });
    s.disconnect(deviceId);
    expect(await a.next("bye")).toMatchObject({ code: "disconnected" });
    const back = await joinScreen(port, token, { deviceId });
    await back.next("welcome");
    s.remove(deviceId);
    expect(await back.next("bye")).toMatchObject({ code: "removed" });
    s.setLocked(false);
    const blocked = await joinScreen(port, token, { deviceId });
    expect(await blocked.next("bye")).toMatchObject({ code: "removed" });
    expect(s.status().screens).toEqual([]);
  });

  it("ignores anything before hello and keeps simulated screens out of saved data", async () => {
    const { s, port } = await started();
    const sc = await open(port);
    sc.ws.send('{"t":"name","name":"sneaky"}');
    await new Promise((r) => sc.ws.on("close", r));
    s.simulate("phone"); s.simulate("tv");
    expect(s.status().screens.map((x) => [x.number, x.simulated])).toEqual([[1, true], [2, true]]);
    expect(saved).toBeNull();
    await s.stop();
    expect(s.status().screens).toEqual([]);
  });
});
