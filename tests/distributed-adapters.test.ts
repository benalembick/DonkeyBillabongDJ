/**
 * WP1: the common service abstraction. Everything here is an AUTOMATED test over an in-process SIMULATED link
 * (src/distributed/loopback.ts). None of it is a physical network or cross-platform measurement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandBus } from "../src/core/commands";
import { Emitter } from "../src/core/events";
import { PlaylistStore } from "../src/library/PlaylistStore";
import {
  ALL_DIST_CAPS, DIST_PROTOCOL, DistError, ROLES, ROLE_CAPS, applyPatch, isForbiddenCap, parseClientEnvelope, shallowPatch,
} from "../src/distributed/contracts";
import { OperationRegistry } from "../src/distributed/registry";
import { LocalAdapter, type AppService, type TopicUpdate } from "../src/distributed/service";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter, type Transport } from "../src/distributed/remoteAdapter";
import { connectLoopback, type Loopback, type LoopbackOptions } from "../src/distributed/loopback";
import { createSliceExecutor, sliceCoalesceKey, type SliceOps } from "../src/distributed/slice";

class FakeEngine extends Emitter<{ state: void }> {
  s = { decks: [{ index: 0, status: "ready", playing: false, tempo: 0, track: { title: "Song" } as { title: string } | null }], mixer: { masterLevel: 0.5 } };
  getState() { return this.s; }
  setPlaying(p: boolean) { this.s = { ...this.s, decks: [{ ...this.s.decks[0], playing: p }] }; this.emit("state", undefined); }
}
const operator = (extra: Partial<Session> = {}): Session => ({ id: "sess1", name: "Remote PC", role: "operator", kind: "test", caps: new Set(ROLE_CAPS.operator), ...extra });
const tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));

function world(opts: { clock?: () => number; limits?: Partial<import("../src/distributed/host").HostLimits> } = {}) {
  const bus = new CommandBus();
  const calls: { action: string; value: number; source: string }[] = [];
  for (const a of ["deck1.play", "deck1.eject", "deck1.hotcue.1", "mixer.crossfader"]) bus.handle(a, (v, c) => { calls.push({ action: c.action, value: v, source: c.source }); });
  const playlists = new PlaylistStore(null);
  const engine = new FakeEngine();
  const audit: unknown[] = [];
  const { executor, revisions } = createSliceExecutor({ bus, playlists, engine, deckCount: () => 2, now: opts.clock, audit: (e) => audit.push(e) });
  const router = new HostRouter({ executor, host: { name: "Master", platform: "darwin", appVersion: "0.1.70", deckCount: 2 }, limits: opts.limits });
  return { bus, calls, playlists, engine, executor, router, revisions, audit };
}
type World = ReturnType<typeof world>;

function remote(w: World, session: Session = operator(), lo: LoopbackOptions = {}, extra: Partial<ConstructorParameters<typeof RemoteAdapter>[0]> = {}) {
  const ref: { lb: Loopback | null; opens: number } = { lb: null, opens: 0 };
  const svc = new RemoteAdapter<SliceOps>({ connect: async () => { ref.opens++; ref.lb = connectLoopback(w.router, session, lo); return ref.lb.client; }, client: { name: "Test remote", kind: "test" }, coalesceKey: sliceCoalesceKey, ...extra });
  return { svc, ref };
}

// â”€â”€ The same behavioural suite, run against both adapters â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

type Harness = { w: World; svc: AppService<SliceOps>; settle: () => Promise<void>; close: () => void };
const makers: Record<string, () => Promise<Harness>> = {
  local: async () => { const w = world(); return { w, svc: new LocalAdapter<SliceOps>(w.executor), settle: () => tick(), close: () => undefined }; },
  remote: async () => { const w = world(); const { svc } = remote(w); await svc.connect(); return { w, svc, settle: () => tick(), close: () => svc.disconnect() }; },
};

describe.each(Object.keys(makers))("service behaviour is identical: %s adapter", (kind) => {
  let h: Harness;
  beforeEach(async () => { h = await makers[kind](); });
  afterEach(() => h.close());

  it("queries return the same data shape", async () => {
    const a = h.w.playlists.create("Warm up", ["r1", "r2"]);
    const r = await h.svc.query("playlists.list", {});
    expect(r.items).toEqual([{ id: a.id, name: "Warm up", count: 2, rev: expect.any(Number) }]);
  });

  it("commands mutate the master's store and return the new revision", async () => {
    const a = h.w.playlists.create("Old");
    const out = await h.svc.command("playlists.rename", { id: a.id, name: "  New  " });
    expect(h.w.playlists.get(a.id)?.name).toBe("New");
    expect(out.rev).toBe(h.w.revisions.of(a.id));
  });

  it("rejects bad input, unknown operations and non-allowlisted bus actions with the same error codes", async () => {
    await expect(h.svc.command("bus.send", { action: "deck1.play", value: 7 })).rejects.toMatchObject({ code: "invalid" });
    await expect(h.svc.command("playlists.rename", { id: "x", name: "" })).rejects.toMatchObject({ code: "invalid" });
    await expect(h.svc.command("nope.nothing" as never, {} as never)).rejects.toMatchObject({ code: "unknown" });
    await expect(h.svc.command("bus.send", { action: "lighting.blackout", value: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(h.svc.command("bus.send", { action: "deck3.play", value: 1 })).rejects.toMatchObject({ code: "forbidden" }); // only 2 decks on this master
    expect(h.w.calls).toHaveLength(0);
  });

  it("detects a stale revision and accepts the current one", async () => {
    const a = h.w.playlists.create("A");
    const rev0 = h.w.revisions.of(a.id)!;
    await h.svc.command("playlists.rename", { id: a.id, name: "B" }, { baseRev: rev0 });
    await expect(h.svc.command("playlists.rename", { id: a.id, name: "C" }, { baseRev: rev0 })).rejects.toMatchObject({ code: "stale" });
    expect(h.w.playlists.get(a.id)?.name).toBe("B");
    await expect(h.svc.command("playlists.rename", { id: "ghost", name: "C" })).rejects.toMatchObject({ code: "unknown" });
  });

  it("routes bus controls through the real CommandBus and reports unhandled actions", async () => {
    expect(await h.svc.command("bus.send", { action: "deck1.play", value: 1 })).toEqual({ handled: true });
    expect(h.w.calls.at(-1)).toMatchObject({ action: "deck1.play", value: 1, source: kind === "local" ? "ui" : "remote" });
    expect(await h.svc.command("bus.send", { action: "deck2.play", value: 1 })).toEqual({ handled: false }); // allowed but nothing bound
  });

  it("subscriptions deliver the current state, then every change, with consistent revisions", async () => {
    const seen: TopicUpdate<{ items: { name: string }[] }>[] = [];
    const off = h.svc.subscribe<{ items: { name: string }[] }>("playlists", (u) => seen.push(u));
    await h.settle();
    expect(seen.at(-1)?.state.items).toEqual([]);
    h.w.playlists.create("One");
    await h.settle();
    expect(seen.at(-1)?.state.items.map((i) => i.name)).toEqual(["One"]);
    expect(seen.at(-1)?.stale).toBe(false);
    const rev = seen.at(-1)!.rev;
    h.w.playlists.create("Two");
    await h.settle();
    expect(seen.at(-1)!.rev).toBeGreaterThan(rev);
    expect(seen.at(-1)?.state.items.map((i) => i.name)).toEqual(["One", "Two"]);
    off();
  });

  it("live topic mirrors engine state", async () => {
    const seen: TopicUpdate<{ decks: { playing: boolean }[] }>[] = [];
    h.svc.subscribe<{ decks: { playing: boolean }[] }>("live", (u) => seen.push(u));
    await h.settle();
    expect(seen.at(-1)?.state.decks[0].playing).toBe(false);
    h.w.engine.setPlaying(true);
    await h.settle();
    expect(seen.at(-1)?.state.decks[0].playing).toBe(true);
  });

  it("every command is attributed", async () => {
    await h.svc.command("bus.send", { action: "deck1.play", value: 1 });
    expect(h.w.audit.at(-1)).toMatchObject({ op: "bus.send", ok: true, caller: { kind: kind === "local" ? "local" : "test" } });
  });
});

// â”€â”€ Remote-only: security, ordering, resilience â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("remote adapter: network-boundary rules", () => {
  it("enforces roles: an observer can read but cannot press anything", async () => {
    const w = world();
    const { svc } = remote(w, operator({ role: "observer", caps: new Set(ROLE_CAPS.observer) }));
    await svc.connect();
    await expect(svc.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.command("playlists.rename", { id: "x", name: "y" })).rejects.toMatchObject({ code: "forbidden" });
    expect(await svc.query("playlists.list", {})).toMatchObject({ items: [] });
    expect(svc.negotiated()?.ops.find((o) => o.id === "playlists.rename")).toBeUndefined(); // not even advertised
    expect(w.calls).toHaveLength(0);
  });

  it("requires explicit confirmation for high-impact actions over the network (but not locally)", async () => {
    const w = world();
    const { svc } = remote(w);
    await svc.connect();
    await expect(svc.command("bus.send", { action: "deck1.eject", value: 1 })).rejects.toMatchObject({ code: "confirm" });
    expect(w.calls).toHaveLength(0);
    await svc.command("bus.send", { action: "deck1.eject", value: 1 }, { confirm: true });
    expect(w.calls).toHaveLength(1);
    const local = new LocalAdapter<SliceOps>(w.executor);
    await local.command("bus.send", { action: "deck1.eject", value: 1 });
    expect(w.calls).toHaveLength(2);
  });

  it("negotiates the protocol and refuses an incompatible client", async () => {
    const w = world();
    const { svc } = remote(w);
    await svc.connect();
    expect(svc.negotiated()).toMatchObject({ protocol: DIST_PROTOCOL, role: "operator", host: { platform: "darwin", appVersion: "0.1.70" } });
    expect(svc.negotiated()?.topics).toEqual(expect.arrayContaining(["live", "playlists"]));
    const lb = connectLoopback(w.router, operator());
    const frames: string[] = [];
    lb.client.onMessage((t) => frames.push(t));
    lb.client.send(JSON.stringify({ t: "hello", v: 1, minV: 1, client: { name: "old", kind: "mobile" }, now: 0 }));
    await tick();
    expect(JSON.parse(frames[0])).toMatchObject({ t: "bye", code: "incompatible" });
    expect(lb.conn.isClosed).toBe(true);
  });

  it("refuses to run a duplicate command id twice and refuses out-of-order sequence numbers", async () => {
    const w = world();
    const lb = connectLoopback(w.router, operator());
    const frames: Record<string, unknown>[] = [];
    lb.client.onMessage((t) => frames.push(JSON.parse(t)));
    const send = (m: object) => lb.client.send(JSON.stringify(m));
    send({ t: "hello", v: 2, minV: 2, client: { name: "raw", kind: "test" }, now: 0 });
    send({ t: "cmd", id: "a1", seq: 1, op: "bus.send", input: { action: "deck1.play", value: 1 } });
    send({ t: "cmd", id: "a1", seq: 2, op: "bus.send", input: { action: "deck1.play", value: 1 } });
    send({ t: "cmd", id: "a3", seq: 1, op: "bus.send", input: { action: "deck1.play", value: 1 } });
    await tick();
    // Failures answer immediately; an accepted command answers after it ran. Match by id, not arrival order.
    const outcomes = (id: string) => frames.filter((f) => f.t === "res" && f.id === id).map((r) => (r.ok ? "ok" : (r.error as { code: string }).code)).sort();
    expect(outcomes("a1")).toEqual(["duplicate", "ok"]);
    expect(outcomes("a3")).toEqual(["stale"]);
    expect(w.calls).toHaveLength(1);
  });

  it("bounds frames, strikes out junk senders and rate-limits floods", async () => {
    const w = world({ limits: { burst: 5, perSecond: 0.001, maxStrikes: 3 } });
    expect(parseClientEnvelope("x".repeat(70_000))).toMatchObject({ ok: false, reason: "too large" });
    const lb = connectLoopback(w.router, operator());
    const frames: Record<string, unknown>[] = [];
    lb.client.onMessage((t) => frames.push(JSON.parse(t)));
    lb.client.send(JSON.stringify({ t: "hello", v: 2, minV: 2, client: { name: "raw", kind: "test" }, now: 0 }));
    for (let i = 0; i < 12; i++) lb.client.send(JSON.stringify({ t: "qry", id: `q${i}`, op: "playlists.list", input: {} }));
    await tick();
    const codes = frames.filter((f) => f.t === "res").map((r) => (r.ok ? "ok" : (r.error as { code: string }).code));
    expect(codes.filter((c) => c === "ok")).toHaveLength(5);
    expect(codes.filter((c) => c === "rate").length).toBe(7);
    const lb2 = connectLoopback(w.router, operator());
    lb2.client.send(JSON.stringify({ t: "hello", v: 2, minV: 2, client: { name: "raw", kind: "test" }, now: 0 }));
    for (let i = 0; i < 4; i++) lb2.client.send("{not json");
    await tick();
    expect(lb2.conn.isClosed).toBe(true);
  });

  it("a held control is released if the remote vanishes, and master playback is untouched", async () => {
    const w = world();
    const { svc, ref } = remote(w);
    await svc.connect();
    w.engine.setPlaying(true);
    await svc.command("bus.send", { action: "deck1.hotcue.1", value: 1 });
    ref.lb!.sever();
    await tick();
    expect(w.calls.map((c) => [c.action, c.value])).toEqual([["deck1.hotcue.1", 1], ["deck1.hotcue.1", 0]]);
    expect(w.calls[1].source).toBe("remote");
    expect(w.router.connections()).toBe(0);
    expect(w.engine.s.decks[0].playing).toBe(true); // no command stopped the deck
    expect(await new LocalAdapter<SliceOps>(w.executor).query("playlists.list", {})).toBeTruthy(); // master still serves itself
  });

  it("coalesces rapid fader moves: newest value wins, every caller gets an outcome", async () => {
    const w = world();
    const { svc } = remote(w);
    await svc.connect();
    const ps: Promise<unknown>[] = [];
    for (let i = 0; i < 50; i++) ps.push(svc.command("bus.send", { action: "mixer.crossfader", value: i / 49 }));
    await Promise.all(ps);
    const xf = w.calls.filter((c) => c.action === "mixer.crossfader");
    expect(xf.length).toBeLessThan(5);
    expect(xf.at(-1)!.value).toBe(1);
    // Buttons are never coalesced.
    await Promise.all([1, 2, 3].map(() => svc.command("bus.send", { action: "deck1.play", value: 1 })));
    expect(w.calls.filter((c) => c.action === "deck1.play")).toHaveLength(3);
  });

  it("while disconnected, commands fail immediately and nothing is queued; reconnect resyncs before controls return", async () => {
    const w = world();
    const { svc, ref } = remote(w);
    await svc.connect();
    const states: string[] = [];
    svc.onConnection((c) => states.push(c.status));
    const seen: TopicUpdate<{ items: unknown[] }>[] = [];
    svc.subscribe<{ items: unknown[] }>("playlists", (u) => seen.push(u));
    await tick();
    expect(seen.at(-1)?.stale).toBe(false);

    ref.lb!.sever("cable pulled");
    await tick();
    expect(svc.connection().status).toBe("disconnected");
    expect(seen.at(-1)?.stale).toBe(true); // cached data is marked stale, not hidden
    await expect(svc.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "disconnected", outcomeUnknown: false });
    w.playlists.create("Made while the remote was away");
    await svc.connect().catch(() => undefined);
    await tick();
    expect(w.calls).toHaveLength(0); // the refused command was NOT replayed after reconnect
    expect(states).toEqual(expect.arrayContaining(["disconnected", "connecting", "resyncing", "live"]));
    expect(states.indexOf("resyncing")).toBeLessThan(states.lastIndexOf("live"));
    expect(seen.at(-1)).toMatchObject({ stale: false });
    expect((seen.at(-1)!.state as { items: unknown[] }).items).toHaveLength(1); // fresh authoritative snapshot
    expect(ref.opens).toBe(2);
    await svc.command("bus.send", { action: "deck1.play", value: 1 });
    expect(w.calls).toHaveLength(1);
  });

  it("backpressure: a slow client gets one fresh snapshot instead of a backlog of patches", async () => {
    const w = world();
    const { svc } = remote(w, operator(), { hostBufferLimit: 0, latencyMs: 2 });
    await svc.connect();
    const seen: TopicUpdate<{ items: { name: string }[] }>[] = [];
    svc.subscribe<{ items: { name: string }[] }>("playlists", (u) => seen.push(u));
    await tick(20);
    const before = seen.length;
    for (let i = 0; i < 30; i++) w.playlists.create(`P${i}`);
    await tick(60);
    expect(seen.at(-1)!.state.items).toHaveLength(30);
    // A backlog would show up as intermediate states (1..29 playlists). A slow client only ever sees the old state or the fresh one.
    // (How many repeated fresh snapshots arrive depends on timer resolution, so the count itself is not asserted.)
    expect(seen.slice(before).filter((u) => u.state.items.length > 0 && u.state.items.length < 30)).toHaveLength(0);
    expect(seen.at(-1)!.stale).toBe(false);
  });
});

describe("remote adapter: timing (fake timers)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => vi.useRealTimers());

  it("a command with no answer times out as outcome-unknown and is never retried", async () => {
    const w = world();
    const { svc, ref } = remote(w, operator(), {}, { requestTimeoutMs: 1000 });
    await svc.connect();
    ref.lb!.blackholeHost(true);
    const p = svc.command("bus.send", { action: "deck1.play", value: 1 });
    const caught = p.catch((e: DistError) => e);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await caught).toMatchObject({ code: "timeout", outcomeUnknown: true });
    expect(w.calls).toHaveLength(1); // executed once on the master; the client reported it honestly and did not resend
  });

  it("heartbeat declares a silent link dead and measures RTT and clock offset", async () => {
    const w = world({ clock: () => Date.now() + 500 }); // host clock runs 500 ms ahead
    const { svc, ref } = remote(w, operator(), { latencyMs: 20 }, { heartbeatMs: 1000 });
    const p = svc.connect();
    await vi.advanceTimersByTimeAsync(100);
    await p;
    await vi.advanceTimersByTimeAsync(1200);
    const c = svc.connection();
    expect(c.status).toBe("live");
    expect(c.rttMs).toBeGreaterThanOrEqual(39);
    expect(c.rttMs).toBeLessThanOrEqual(45);
    expect(Math.abs((c.clockOffsetMs ?? 0) - 500)).toBeLessThan(15);
    ref.lb!.blackholeHost(true);
    await vi.advanceTimersByTimeAsync(4500);
    expect(svc.connection().status).toBe("disconnected");
    expect(svc.connection().reason).toMatch(/no response/);
  });

  it("latency is simulated, not free: a round trip over a 40 ms link takes about 80 ms", async () => {
    const w = world();
    const { svc } = remote(w, operator(), { latencyMs: 40 });
    const c = svc.connect();
    await vi.advanceTimersByTimeAsync(200);
    await c;
    const t0 = Date.now();
    const q = svc.query("playlists.list", {});
    await vi.advanceTimersByTimeAsync(100);
    await q;
    expect(Date.now() - t0).toBeGreaterThanOrEqual(80);
  });
});

describe("remote adapter: state mirroring against a scripted master", () => {
  function scripted() {
    let onMsg: (t: string) => void = () => undefined;
    let onClose: (r: string) => void = () => undefined;
    const sent: Record<string, unknown>[] = [];
    const t: Transport = { send: (x) => { sent.push(JSON.parse(x)); return true; }, onMessage: (cb) => { onMsg = cb; }, onClose: (cb) => { onClose = cb; }, close: () => undefined };
    const push = (m: object) => onMsg(JSON.stringify(m));
    const welcome = { protocol: 2, session: "s", role: "operator", caps: [], ops: [], topics: ["t"], host: { name: "M", platform: "win32", appVersion: "x", deckCount: 2 }, serverTime: 0 };
    return { t, sent, push, welcome, close: (r: string) => onClose(r) };
  }
  it("applies patches in order, and on a revision gap marks stale and asks for a resync instead of guessing", async () => {
    const s = scripted();
    const svc = new RemoteAdapter({ connect: async () => s.t, client: { name: "x", kind: "test" } });
    const seen: TopicUpdate<{ a: number; b?: number }>[] = [];
    svc.subscribe<{ a: number; b?: number }>("t", (u) => seen.push(u));
    const c = svc.connect();
    await tick(); s.push({ t: "welcome", n: s.welcome }); await c;
    const sub = s.sent.find((m) => m.t === "sub")!;
    s.push({ t: "snap", sid: sub.sid, rev: 5, state: { a: 1 } });
    expect(svc.connection().status).toBe("live");
    s.push({ t: "patch", sid: sub.sid, base: 5, rev: 6, patch: { set: { b: 2 }, del: [] } });
    expect(seen.at(-1)).toMatchObject({ state: { a: 1, b: 2 }, rev: 6, stale: false });
    s.push({ t: "patch", sid: sub.sid, base: 9, rev: 10, patch: { set: { a: 99 }, del: [] } }); // gap
    expect(seen.at(-1)).toMatchObject({ state: { a: 1, b: 2 }, stale: true });
    expect(s.sent.filter((m) => m.t === "resync")).toHaveLength(1);
    s.push({ t: "snap", sid: sub.sid, rev: 11, state: { a: 7 } });
    expect(seen.at(-1)).toMatchObject({ state: { a: 7 }, rev: 11, stale: false });
  });
  it("reports an incompatible master and stays disabled", async () => {
    const s = scripted();
    const svc = new RemoteAdapter({ connect: async () => s.t, client: { name: "x", kind: "test" } });
    const c = svc.connect().catch((e) => e);
    await tick(); s.push({ t: "bye", reason: "Incompatible protocol", code: "incompatible" });
    expect(await c).toMatchObject({ code: "incompatible" });
    expect(svc.connection().status).toBe("incompatible");
    await expect(svc.command("x.y" as never, {} as never)).rejects.toMatchObject({ code: "disconnected" });
  });
});

// â”€â”€ Contracts, registry and safety â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("contracts and registry safety", () => {
  it("patch helpers round-trip, distinguishing null values from deletions", () => {
    const a = { x: 1, y: null, z: 3 }; const b = { x: 2, y: null, w: 4 };
    const p = shallowPatch(a, b)!;
    expect(p).toEqual({ set: { x: 2, w: 4 }, del: ["z"] });
    expect(applyPatch(a, p)).toEqual(b);
    expect(shallowPatch([1], [2])).toBeNull();
  });
  it("no role can hold a forbidden capability, and every role capability is a known one", () => {
    for (const r of ROLES) for (const c of ROLE_CAPS[r]) { expect(isForbiddenCap(c)).toBe(false); expect(ALL_DIST_CAPS).toContain(c); }
    expect(ROLE_CAPS.observer).not.toContain("decks");
    expect(ROLE_CAPS.lighting).not.toContain("decks");
  });
  it("the registry refuses to define arming, output, IPC, filesystem or shell operations", () => {
    const base = { kind: "command" as const, idempotent: false, cap: "view" as const, parse: () => ({ ok: true as const, value: {} }) };
    for (const id of ["laser.arm.now", "laser.output.enable", "laser.safety.override", "dmx.send", "output.arm", "safety.clear", "ipc.invoke", "fs.read", "shell.run"]) {
      expect(() => new OperationRegistry().define({ ...base, id }), id).toThrow(/forbidden namespace/);
    }
    expect(() => new OperationRegistry().define({ ...base, id: "deck.play", cap: "laser.arm" as never })).toThrow();
    expect(() => new OperationRegistry().define({ ...base, id: "bad id" })).toThrow();
  });
  it("an operation cannot be registered without a bound handler", () => {
    expect(() => createSliceExecutorMissing()).toThrow(/No handler/);
  });
});

function createSliceExecutorMissing() {
  const w = world();
  const reg = new OperationRegistry().define({ id: "extra.thing", kind: "query", idempotent: true, cap: "view", parse: () => ({ ok: true, value: {} }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new (w.executor.constructor as any)({ registry: reg, handlers: {}, topics: {}, env: () => ({ deckCount: 2 }) });
}

describe("operating-mode policy", () => {
  it("a Desktop Remote owns no engine, no database and no physical output, and accepts no clients", async () => {
    const { MODE_POLICY, isOperatingMode } = await import("../src/distributed/mode");
    expect(MODE_POLICY.remote).toMatchObject({ ownsPlaybackEngine: false, ownsLibraryDatabase: false, ownsPhysicalOutput: false, acceptsClients: false, serviceAdapter: "remote" });
    expect(MODE_POLICY.standalone).toMatchObject({ ownsPlaybackEngine: true, acceptsClients: false, serviceAdapter: "local" });
    expect(MODE_POLICY.master.acceptsClients).toBe(true);
    expect(isOperatingMode("slave")).toBe(false);
  });
  it("mode switches never silently interrupt a performance", async () => {
    const { canSwitchMode } = await import("../src/distributed/mode");
    expect(canSwitchMode("master", "standalone", { playing: true, clients: 0, confirmed: false })).toMatchObject({ ok: false });
    expect(canSwitchMode("master", "standalone", { playing: false, clients: 2, confirmed: false })).toMatchObject({ ok: false });
    expect(canSwitchMode("master", "standalone", { playing: true, clients: 2, confirmed: true })).toEqual({ ok: true });
    expect(canSwitchMode("standalone", "standalone", { playing: true, clients: 0, confirmed: false })).toEqual({ ok: true });
  });
});
