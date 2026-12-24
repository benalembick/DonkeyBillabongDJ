/** WP7A: read-only lighting mirror and Virtual Stage venue sync. Automated + simulated link only; no hardware, no output. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Emitter } from "../src/core/events";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { connectLoopback } from "../src/distributed/loopback";
import { OperationRegistry } from "../src/distributed/registry";
import { Executor } from "../src/distributed/service";
import { createDesktopRegistry } from "../src/distributed/live/ops";
import { defineLightingOps, MAX_STAGE_BYTES } from "../src/distributed/lighting/ops";
import { lightingHost } from "../src/distributed/lighting/host";
import { RemoteLighting, RemoteStageSync } from "../src/distributed/lighting/client";
import { VirtualStage } from "../src/lighting/stage/VirtualStage";
import { GENERIC_FIXTURES } from "../src/lighting/fixtures";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 4000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

/** The master's lighting, as little as the host reads. Arming and output are not reachable from the host at all. */
class FakeLighting extends Emitter<{ config: unknown; status: void; tick: number }> {
  armed = false; blackout = false; master = 0.8; frames = new Map<number, Uint8Array>();
  fixtures = [{ id: "fx1", name: "Par 1", defId: GENERIC_FIXTURES[0].id, mode: 0, universe: 0, address: 1 }] as never[];
  engine = { isBlackout: () => this.blackout, isFrozen: () => false, compute: (u: number) => this.frames.get(u) ?? new Uint8Array(512) };
  defs = GENERIC_FIXTURES;
  getConfig() { return { fixtures: this.fixtures, master: this.master, universes: [{ universe: 0, output: "artnet", ip: "192.168.1.77" }], exitBehaviour: "blackout", customDefs: [] } as never; }
  isArmed() { return this.armed; }
  statusOf() { return { output: "ok", input: "disabled", detail: "Art-Net to 192.168.1.77:6454" } as never; }
  safetyNotice() { return null; }
}

class MemoryStorage { private d = new Map<string, string>(); getItem(k: string) { return this.d.get(k) ?? null; } setItem(k: string, v: string) { this.d.set(k, v); } removeItem(k: string) { this.d.delete(k); } clear() { this.d.clear(); } }
let lighting: FakeLighting; let masterStage: VirtualStage;
function world() {
  vi.stubGlobal("localStorage", new MemoryStorage()); lighting = new FakeLighting(); masterStage = new VirtualStage(lighting as never);
  const host = lightingHost({ lighting: lighting as never, stage: masterStage, log: { info() {}, warn() {} }, metaMs: 20, dmxMs: 20 });
  const registry = defineLightingOps(new OperationRegistry());
  const executor = new Executor({ registry, handlers: host.handlers, topics: host.topics, env: () => ({ deckCount: 2 }) });
  const router = new HostRouter({ executor, host: { name: "Master Mac", platform: "darwin", appVersion: "0.1.71", deckCount: 2 } });
  return { router };
}
async function remote(w: ReturnType<typeof world>, role: keyof typeof ROLE_CAPS = "operator", id = "sessA") {
  const session: Session = { id, name: "Windows PC", role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
  const svc = new RemoteAdapter<never>({ connect: async () => connectLoopback(w.router, session).client, client: { name: "Windows PC", kind: "desktop" } } as never);
  await svc.connect();
  const link = { service: svc, isLive: () => svc.connection().status === "live", connection: () => svc.connection(), confirmer: async () => true };
  // The remote's own stage uses separate storage keys (here the same jsdom storage, hence the prefix).
  const rl = new RemoteLighting(link as never);
  const stage = new VirtualStage(rl, { prefix: "dbdj.remote." });
  const sync = new RemoteStageSync(link as never, stage);
  return { svc, link, rl, stage, sync };
}

beforeEach(() => { world(); });
afterEach(() => vi.unstubAllGlobals());

describe("registry and roles", () => {
  it("registers the stage operations behind capabilities and nothing that can reach output", () => {
    const ids = createDesktopRegistry().ids();
    for (const id of ["stage.list", "stage.info", "stage.chunk", "stage.putBegin", "stage.putChunk", "stage.putCommit", "stage.remove"]) expect(ids).toContain(id);
    for (const id of ids) expect(id).not.toMatch(/arm|blackout|dmx|laser|output|safety|patch|desk/i);
    expect(ROLE_CAPS.operator).toEqual(expect.arrayContaining(["lighting.view", "stage.edit"]));
    expect(ROLE_CAPS.lighting).toEqual(expect.arrayContaining(["lighting.view", "stage.edit"]));
    expect(ROLE_CAPS.observer).toContain("lighting.view"); expect(ROLE_CAPS.observer).not.toContain("stage.edit");
    expect(ROLE_CAPS.library).not.toContain("lighting.view");
  });
  it("validates ids, revisions and sizes", () => {
    const reg = defineLightingOps(new OperationRegistry());
    const prep = (op: string, i: unknown, kind: "command" | "query" = "command") => reg.prepare(kind, op, i, { env: { deckCount: 2 }, caps: new Set(ROLE_CAPS.operator), confirmed: true, enforceConfirm: false });
    expect(() => prep("stage.info", { id: "../x" }, "query")).toThrow();
    expect(() => prep("stage.chunk", { id: "v1", rev: "zz", index: 0 }, "query")).toThrow();
    expect(() => prep("stage.putBegin", { id: "v1", baseRev: null, bytes: MAX_STAGE_BYTES + 1, chunks: 400 })).toThrow();
    expect(() => prep("stage.putBegin", { id: "v1", baseRev: null, bytes: 100, chunks: 5 })).toThrow();
    expect(() => prep("stage.putBegin", { id: "v1", baseRev: null, bytes: 100, chunks: 1 })).not.toThrow();
    expect(() => prep("stage.putChunk", { upload: "u123456", index: 0, b64: "***" })).toThrow();
  });
});

describe("read-only lighting mirror", () => {
  it("shows safety state and live DMX, never addresses, and has no way to control output", async () => {
    const w = world(); lighting.frames.set(0, Uint8Array.from({ length: 512 }, (_, i) => i % 256)); lighting.armed = true;
    const r = await remote(w);
    await until(() => r.rl.status()?.armed === true);
    expect(r.rl.status()).toMatchObject({ armed: true, blackout: false, controlledBy: "master" });
    expect(JSON.stringify(r.rl.status())).not.toMatch(/192\.168|6454|artnet/i);
    await until(() => r.rl.engine.compute(0)[5] === 5);
    lighting.blackout = true; lighting.emit("status", undefined);
    await until(() => r.rl.engine.isBlackout());
    expect(r.rl.getConfig().fixtures).toHaveLength(1);
    // No control surface exists on the mirror.
    for (const m of ["arm", "disarm", "setBlackout", "setMaster", "setDesk", "saveFixture", "removeFixture", "setIo", "writeLayer"]) expect((r.rl as unknown as Record<string, unknown>)[m]).toBeUndefined();
    expect(r.rl.readOnly).toBe(true);
    r.svc.disconnect();
  });
  it("a role without lighting.view gets no subscription and no data", async () => {
    const w = world(); const r = await remote(w, "library");
    await tick(100);
    expect(r.rl.status()).toBeNull();
    r.svc.disconnect();
  });
});

describe("Virtual Stage venue sync", () => {
  it("mirrors the master's venues on first connection", async () => {
    const w = world(); masterStage.create("Mobile DJ booth"); masterStage.rename("Main room");
    const r = await remote(w);
    await until(() => r.sync.state().status === "synced");
    expect(r.stage.layoutIds().sort()).toEqual(masterStage.layoutIds().sort());
    expect(r.stage.list().some((l) => l.name === "Main room")).toBe(true);
    r.svc.disconnect();
  });
  it("an edit on the remote reaches the master; an edit on the master reaches the remote", async () => {
    const w = world(); const r = await remote(w);
    await until(() => r.sync.state().status === "synced");
    r.stage.rename("Renamed on remote");
    const id = r.stage.active().id;
    await until(() => JSON.parse(masterStage.layoutJson(id)!).name === "Renamed on remote");
    // master → remote
    masterStage.select(id); masterStage.rename("Renamed on master");
    await until(() => JSON.parse(r.stage.layoutJson(id)!).name === "Renamed on master");
    r.svc.disconnect();
  });
  it("personal view state stays local: mode, view and selection do not travel", async () => {
    const w = world(); const r = await remote(w);
    await until(() => r.sync.state().status === "synced");
    r.stage.setMode("live"); r.stage.setView("top");
    await tick(150);
    expect(masterStage.mode).not.toBe("live"); expect(masterStage.view).not.toBe("top");
    r.svc.disconnect();
  });
  it("concurrent edits are never lost: the remote's version is kept as a copy", async () => {
    const w = world(); const r = await remote(w);
    await until(() => r.sync.state().status === "synced");
    const id = r.stage.active().id;
    r.svc.disconnect(); await until(() => r.sync.state().status === "offline");
    r.stage.rename("Remote offline edit");
    masterStage.select(id); masterStage.rename("Master edit");
    await r.svc.connect();
    await until(() => r.sync.state().conflicts > 0, 6000);
    const names = r.stage.list().map((l) => l.name);
    expect(names).toContain("Master edit");
    expect(names.some((n) => /\(my changes\)$/.test(n))).toBe(true);
    expect(JSON.parse(masterStage.layoutJson(id)!).name).toBe("Master edit");
    r.svc.disconnect();
  });
  it("an observer can look but its edits are not accepted by the master", async () => {
    const w = world(); const r = await remote(w, "observer");
    await until(() => r.sync.state().status === "synced");
    const id = r.stage.active().id; const before = masterStage.layoutJson(id);
    r.stage.rename("Observer edit");
    await until(() => r.sync.state().status === "error" || !!r.sync.state().notice, 4000);
    expect(masterStage.layoutJson(id)).toBe(before);
    r.svc.disconnect();
  });
  it("standalone venues are untouched: the remote uses its own storage keys", async () => {
    const w = world(); masterStage.rename("Standalone venue");
    const stored = localStorage.getItem("dbdj.virtual-stage.v1");
    const r = await remote(w);
    await until(() => r.sync.state().status === "synced");
    expect(localStorage.getItem("dbdj.remote.dbdj.virtual-stage.v1")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dbdj.virtual-stage.v1")!).layouts.length).toBe(JSON.parse(stored!).layouts.length);
    r.svc.disconnect();
  });
});
