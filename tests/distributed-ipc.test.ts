/**
 * WP3: the path from a Desktop Remote's renderer to the master through the main process: IpcAdapter (renderer) ->
 * DistBridge channels -> ServiceRelay (main) -> RemoteAdapter -> simulated link -> master executor.
 * AUTOMATED + SIMULATED link. The Electron IPC layer itself is replaced by direct calls; the real Electron pass is separate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DistError } from "../src/distributed/contracts";
import { IpcAdapter, type IpcBridge } from "../src/distributed/ipcAdapter";
import { ServiceRelay } from "../electron/distributed/serviceRelay";
import { createRemoteLive, type RemoteLive } from "../src/distributed/live/client";
import type { DesktopOps } from "../src/distributed/live/ops";
import type { DistStatusDto } from "../src/distributed/bridge";
import type { TopicUpdate } from "../src/distributed/service";
import { master, remoteOf, tick, SECRET, type Master } from "./helpers/distLiveWorld";

function status(conn: "live" | "resyncing" | "disconnected", extra: { rttMs?: number | null; clockOffsetMs?: number | null } = {}): DistStatusDto {
  return { remote: { phase: conn === "live" ? "live" : "retrying", attempt: 0, nextRetryMs: null, lastError: null, connection: { status: conn, ...extra }, host: null, negotiated: null, pairing: null } } as unknown as DistStatusDto;
}

/** The pieces main and the renderer would each hold, joined without Electron. */
function rig(m: Master) {
  const r = remoteOf(m);
  let current: RemoteAdapterLike | null = r.svc;
  type RemoteAdapterLike = typeof r.svc;
  const statusCbs = new Set<(s: DistStatusDto) => void>(); const updateCbs = new Set<(id: string, u: TopicUpdate<unknown>) => void>();
  const relay = new ServiceRelay(() => current, (id, u) => updateCbs.forEach((cb) => cb(id, u)));
  const calls: string[] = [];
  let last: DistStatusDto = status("disconnected");
  const bridge: IpcBridge = {
    status: async () => last,
    onStatus: (cb) => { statusCbs.add(cb); return () => { statusCbs.delete(cb); }; },
    svcCall: async (kind, op, input, opts) => { calls.push(`${kind}:${op}`); return relay.call(kind, op, input, opts); },
    svcSub: (id, topic) => relay.sub(id, topic),
    svcUnsub: (id) => relay.unsub(id),
    onSvcUpdate: (cb) => { updateCbs.add(cb); return () => { updateCbs.delete(cb); }; },
  };
  // Mirror what Manager does: main's adapter state is pushed to the renderer as a status.
  r.svc.onConnection((c) => { last = status(c.status === "live" ? "live" : c.status === "resyncing" ? "resyncing" : "disconnected", { rttMs: c.rttMs, clockOffsetMs: c.clockOffsetMs }); statusCbs.forEach((cb) => cb(last)); });
  const ipc = new IpcAdapter<DesktopOps>(bridge);
  return { ...r, relay, ipc, calls, drop: () => { current = null; relay.rebind(); }, attach: (a: RemoteAdapterLike) => { current = a; relay.rebind(); } };
}

describe("renderer -> main -> master", () => {
  let m: Master; let h: ReturnType<typeof rig>; let live: RemoteLive;
  beforeEach(async () => {
    m = await master(); h = rig(m);
    live = createRemoteLive(h.ipc); live.link.confirmer = () => true;
    await h.svc.connect(); await tick(80);
    await m.engine.loadTrack(0, m.library.getByRef(SECRET)!); await tick(80);
  });
  afterEach(() => { live.dispose(); h.ipc.dispose(); h.relay.clear(); h.svc.disconnect(); m.parts.dispose(); });

  it("the real remote console classes work unchanged through the IPC adapter: state arrives, a command round-trips", async () => {
    expect(live.engine.isStale()).toBe(false);
    expect(live.engine.getState().decks[0].track?.title).toBe("Opening Track");
    live.bus.send("deck1.play", 1); await tick(80);
    expect(m.fake.playing[0]).toBe(true);
    expect(live.engine.getState().decks[0].playing).toBe(true);
    expect(h.calls).toContain("command:bus.send");
    expect(m.calls.filter((c) => c.action === "deck1.play" && c.source === "remote")).toHaveLength(1);
  });

  it("fails at once when the link is not live: nothing is queued and nothing is replayed after it returns", async () => {
    h.svc.disconnect(); await tick(30);
    expect(h.ipc.connection().status).toBe("disconnected");
    const before = h.calls.length;
    await expect(h.ipc.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "disconnected" });
    expect(h.calls.length).toBe(before); // never even sent to main
    expect(live.bus.send("deck1.play", 1)).toBe(false);
    expect(live.engine.isStale()).toBe(true);
    await h.svc.connect(); await tick(100);
    expect(m.calls.filter((c) => c.action === "deck1.play")).toHaveLength(0);
    expect(live.engine.isStale()).toBe(false);
  });

  it("main refuses malformed calls instead of forwarding them", async () => {
    for (const [kind, op] of [["exec", "bus.send"], ["command", "../etc/passwd"], ["command", "A".repeat(80) + ".x"], ["command", 5], ["query", ""]] as const) {
      await expect(h.relay.call(kind, op, {}, {})).resolves.toMatchObject({ ok: false, error: { code: "invalid" } });
    }
    const r = await h.relay.call("command", "laser.arm", {}, {});
    expect(r).toMatchObject({ ok: false, error: { code: "unknown" } }); // the master's own registry answers: there is no such operation
    expect(m.calls).toHaveLength(0);
  });

  it("limits and validates subscriptions", () => {
    h.relay.sub("../x", "engine"); h.relay.sub("ok1", "Bad Topic"); h.relay.sub("ok2", 5);
    const n = h.relay.count();
    for (let i = 0; i < 40; i++) h.relay.sub(`s${i}`, "engine");
    expect(h.relay.count()).toBeLessThanOrEqual(24);
    expect(h.relay.count()).toBeGreaterThanOrEqual(n);
  });

  it("a reloaded renderer can reuse its subscription ids once main has cleared the old ones (a stale id would otherwise swallow the new page's subscription)", () => {
    h.relay.sub("r1", "engine");
    h.relay.clear();
    expect(h.relay.count()).toBe(0);
    h.relay.sub("r1", "engine");
    expect(h.relay.count()).toBe(1);
  });

  it("subscriptions follow a replaced session: the new master connection feeds the same renderer subscriptions", async () => {
    h.drop(); await tick(20);
    const r2 = remoteOf(m, "operator", {}, "sessZ"); await r2.svc.connect(); await tick(60);
    h.attach(r2.svc); await tick(120);
    m.fake.positions[0] = 33; await tick(150);
    expect(live.engine.getPosition(0)).toBeGreaterThan(30);
    r2.svc.disconnect();
  });

  it("an error from the master keeps its code and message across the hop", async () => {
    await expect(h.ipc.command("bus.send", { action: "deck1.eject", value: 1 })).rejects.toMatchObject({ code: "confirm" });
    await expect(h.ipc.command("deck.load", { deck: 3, track: "nope" })).rejects.toBeInstanceOf(DistError);
  });
});

describe("IpcAdapter capabilities (regression: a real Electron remote saw none, so capability-gated tabs and subscriptions never started)", () => {
  it("derives the granted capabilities from the status main reports, only while live", async () => {
    const dto = (status: string, role: string) => ({ remote: { connection: { status }, lastError: null, negotiated: { protocol: 2, role, hostName: "Master", hostPlatform: "darwin", hostVersion: "0.1.71", ops: 3, topics: ["lighting"] } } }) as unknown as DistStatusDto;
    let push: (s: DistStatusDto) => void = () => undefined;
    const bridge = { status: async () => dto("disconnected", "operator"), onStatus: (cb: (s: DistStatusDto) => void) => { push = cb; return () => undefined; }, svcCall: async () => ({ ok: true as const, value: null }), svcSub: () => undefined, svcUnsub: () => undefined, onSvcUpdate: () => () => undefined } as unknown as IpcBridge;
    const ipc = new IpcAdapter<DesktopOps>(bridge);
    await tick(10);
    expect(ipc.negotiated()).toBeNull();
    push(dto("live", "operator"));
    expect(ipc.negotiated()?.caps).toEqual(expect.arrayContaining(["lighting.view", "stage.edit", "midi.control", "audio.monitor"]));
    push(dto("live", "observer"));
    expect(ipc.negotiated()?.caps).toContain("lighting.view");
    expect(ipc.negotiated()?.caps).not.toContain("stage.edit");
    push(dto("disconnected", "observer"));
    expect(ipc.negotiated()).toBeNull();
    ipc.dispose();
  });
});
