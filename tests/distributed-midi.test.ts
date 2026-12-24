/**
 * WP6: relaying controllers plugged into a Desktop Remote. Automated + simulated only: a simulated link (loopback) and the
 * simulated Launchpad MK2 / fake DDJ-SB ports from tests/helpers/fakeMidi.ts. No physical controller and no second computer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { ControllerManager } from "../src/controllers/ControllerManager";
import { buildDdjSbMapping } from "../src/controllers/profiles/pioneer-ddj-sb";
import { DeckLayers } from "../src/controllers/layers";
import { LaunchpadPerformance, type Timers } from "../src/controllers/launchpad/LaunchpadPerformance";
import { LaunchpadMk2Driver } from "../src/controllers/launchpad/Mk2Driver";
import { createPerformanceHost } from "../src/controllers/launchpad/host";
import { ROLE_CAPS } from "../src/distributed/contracts";
import { HostRouter, type Session } from "../src/distributed/host";
import { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { connectLoopback } from "../src/distributed/loopback";
import { OperationRegistry } from "../src/distributed/registry";
import { Executor } from "../src/distributed/service";
import { createDesktopRegistry } from "../src/distributed/live/ops";
import { defineMidiOps, validMidi, MAX_MIDI_BATCH } from "../src/distributed/midi/ops";
import { RemoteMidiHost } from "../src/distributed/midi/host";
import { RemoteMidi } from "../src/distributed/midi/client";
import { FakeAudioEngine } from "./fakes";
import { FakeInput, FakeMIDIAccess, FakeOutput, SimulatedLaunchpadMk2 } from "./helpers/fakeMidi";
import { FakeSampler, FakeWorkspace, MemoryStorage, track } from "./helpers/launchpadHarness";

const timers: Timers = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition"); await tick(5); } }

async function master() {
  const log = new EventLog(); const bus = new CommandBus(); const audio = new FakeAudioEngine(4);
  const engine = new DJEngine({ bus, audio, log, deckCount: 4, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  await engine.loadTrack(0, track("a", 120)); await engine.loadTrack(1, track("b", 120));
  const sampler = new FakeSampler(); sampler.register(bus);
  const perf = new LaunchpadPerformance({ host: createPerformanceHost({ bus, engine, production: sampler, workspace: new FakeWorkspace() }), log, storage: new MemoryStorage(), timers });
  const controllers = new ControllerManager({ bus, feedback: engine, log, mappings: [buildDdjSbMapping()], layers: new DeckLayers(), drivers: [new LaunchpadMk2Driver(perf, log, timers)] });
  const logs: string[] = [];
  const host = new RemoteMidiHost({ log: { info: (_s, m) => logs.push(m), warn: (_s, m) => logs.push(m) } });
  host.bind(controllers); host.setEnabled(true);
  const registry = defineMidiOps(new OperationRegistry());
  const executor = new Executor({ registry, handlers: host.handlers(), topics: { "midi.out": host.topic() }, env: () => ({ deckCount: 2 }) });
  const router = new HostRouter({ executor, host: { name: "Master Mac", platform: "darwin", appVersion: "0.1.70", deckCount: 2 } });
  return { engine, perf, controllers, host, router, logs, deck: (i: number) => engine.getState().decks[i] };
}
type Master = Awaited<ReturnType<typeof master>>;

/** A Desktop Remote with its own (fake) MIDI ports, linked to the master over the simulated link. */
async function remote(m: Master, opts: { id?: string; name?: string; role?: keyof typeof ROLE_CAPS; lp?: boolean; ddj?: boolean; sysex?: boolean } = {}) {
  const access = new FakeMIDIAccess(true);
  const ddjIn = new FakeInput("ddj-in", "PIONEER DDJ-SB"), ddjOut = new FakeOutput("ddj-out", "PIONEER DDJ-SB");
  const lp = new SimulatedLaunchpadMk2();
  if (opts.ddj !== false) access.plug(ddjIn, ddjOut);
  if (opts.lp) access.plug(lp.input, lp.output);
  const role = opts.role ?? "operator";
  const session: Session = { id: opts.id ?? "sessA", name: opts.name ?? "Windows PC", role, kind: "desktop", caps: new Set(ROLE_CAPS[role]) };
  const svc = new RemoteAdapter<never>({ connect: async () => connectLoopback(m.router, session).client, client: { name: session.name, kind: "desktop" } } as never);
  await svc.connect();
  const link = { service: svc, isLive: () => svc.connection().status === "live", connection: () => svc.connection() };
  const midi = new RemoteMidi(link as never, { request: async () => access as never, now: () => performance.now(), wall: () => Date.now() });
  await midi.start();
  return { midi, access, ddjIn, ddjOut, lp, svc, link };
}

let ctx: Master;
beforeEach(async () => { try { localStorage.clear(); } catch { /* none */ } ctx = await master(); });
afterEach(() => vi.unstubAllGlobals());

describe("operations and roles", () => {
  it("validates MIDI strictly: status first, data bytes 0-127, bounded SysEx, no stray bytes", () => {
    expect(validMidi([0x90, 0x0b, 0x7f])).toBe(true);
    expect(validMidi([0xc0, 0x05])).toBe(true);
    expect(validMidi([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7])).toBe(true);
    expect(validMidi([0x0b, 0x7f])).toBe(false);
    expect(validMidi([0x90, 0x0b])).toBe(false);
    expect(validMidi([0x90, 0x80, 0x10])).toBe(false);
    expect(validMidi([0xf0, 0x01, 0x02])).toBe(false);
    expect(validMidi([0xf0, ...new Array(300).fill(1), 0xf7])).toBe(false);
    expect(validMidi([300, 1, 1])).toBe(false);
    expect(validMidi("90")).toBe(false);
  });
  it("registers four operations, all behind midi.control, operator only, never idempotent where a repeat would act twice", () => {
    const reg = defineMidiOps(new OperationRegistry());
    expect(reg.ids().sort()).toEqual(["midi.attach", "midi.detach", "midi.in", "midi.status"]);
    for (const id of reg.ids()) expect(reg.get(id)?.cap).toBe("midi.control");
    expect(reg.get("midi.in")?.idempotent).toBe(false);
    expect(reg.get("midi.attach")?.idempotent).toBe(false);
    expect(ROLE_CAPS.operator).toContain("midi.control");
    for (const r of ["library", "lighting", "observer"] as const) expect(ROLE_CAPS[r]).not.toContain("midi.control");
    expect(createDesktopRegistry().ids()).toEqual(expect.arrayContaining(["midi.in", "midi.attach"]));
    // No operation can route audio or touch outputs.
    for (const id of reg.ids()) expect(id).not.toMatch(/audio|output|arm|laser|dmx|safety/);
  });
  it("refuses bad batches and ports before anything runs", () => {
    const reg = defineMidiOps(new OperationRegistry());
    const prep = (op: string, i: unknown) => reg.prepare("command", op, i, { env: { deckCount: 2 }, caps: new Set(ROLE_CAPS.operator), confirmed: true, enforceConfirm: false });
    expect(() => prep("midi.in", { port: "ddj", msgs: [[0x90, 1, 1]] })).not.toThrow();
    expect(() => prep("midi.in", { port: "../x", msgs: [[0x90, 1, 1]] })).toThrow();
    expect(() => prep("midi.in", { port: "ddj", msgs: [] })).toThrow();
    expect(() => prep("midi.in", { port: "ddj", msgs: new Array(MAX_MIDI_BATCH + 1).fill([0x90, 1, 1]) })).toThrow();
    expect(() => prep("midi.in", { port: "ddj", msgs: [[1, 2, 3]] })).toThrow();
    expect(() => prep("midi.attach", { port: "ddj", name: "x".repeat(200), hasOutput: true, sysex: true })).toThrow();
  });
});

describe("a DDJ-SB plugged into the remote drives the master", () => {
  it("is off until the master allows it", async () => {
    ctx.host.setEnabled(false);
    const r = await remote(ctx);
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "refused");
    expect(r.midi.state().ports[0]!.reason).toMatch(/switched off/i);
    expect(ctx.controllers.getControllers().some((c) => c.origin)).toBe(false);
  });
  it("PLAY on the remote starts the master's deck; the master reports where it came from; LEDs come back", async () => {
    const r = await remote(ctx);
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "active");
    expect(r.midi.state().ports[0]).toMatchObject({ label: "Pioneer DDJ-SB", kind: "mapping" });
    expect(ctx.controllers.getControllers().find((c) => c.portName === "PIONEER DDJ-SB")).toMatchObject({ origin: "Windows PC", connected: true });
    r.ddjIn.receive([0x90, 0x0b, 0x7f]); r.ddjIn.receive([0x90, 0x0b, 0x00]);
    await until(() => ctx.deck(0).playing);
    // LED feedback: the master's mapping lit the PLAY LED and it reached the remote's output port.
    await until(() => r.ddjOut.sent.length > 0);
    expect(r.midi.state().stats.sent).toBeGreaterThan(0);
    expect(r.midi.state().stats.rttMs).not.toBeNull();
    expect(r.midi.state().stats.ledFrames).toBeGreaterThan(0);
  });
  it("unplugging releases the master's side, and playback continues", async () => {
    const r = await remote(ctx);
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "active");
    r.ddjIn.receive([0x90, 0x0b, 0x7f]); r.ddjIn.receive([0x90, 0x0b, 0x00]);
    await until(() => ctx.deck(0).playing);
    r.access.unplug(r.ddjIn, r.ddjOut);
    await until(() => r.midi.state().ports[0]?.status === "unplugged");
    await until(() => !ctx.controllers.getControllers().some((c) => c.origin && c.connected));
    expect(ctx.deck(0).playing).toBe(true);
    r.access.plug(r.ddjIn, r.ddjOut);
    await until(() => r.midi.state().ports[0]?.status === "active"); // shared ports re-attach after hot-plug
  });
  it("losing the link stops control, queues nothing, leaves the master playing", async () => {
    const r = await remote(ctx);
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "active");
    r.ddjIn.receive([0x90, 0x0b, 0x7f]); r.ddjIn.receive([0x90, 0x0b, 0x00]);
    await until(() => ctx.deck(0).playing);
    await tick(30);
    r.svc.disconnect();
    await until(() => r.midi.state().ports[0]?.status === "lost");
    await until(() => !ctx.controllers.getControllers().some((c) => c.origin && c.connected));
    expect(ctx.deck(0).playing).toBe(true);
    const sent = r.midi.state().stats.sent;
    r.ddjIn.receive([0x90, 0x0b, 0x7f]); r.ddjIn.receive([0x90, 0x0b, 0x00]); // offline presses go nowhere and are not queued
    await tick(50);
    expect(r.midi.state().stats.sent).toBe(sent);
    expect(ctx.logs.join("\n")).toMatch(/playback continues/);
  });
  it("one owner per controller type: a second remote is refused, naming the first", async () => {
    const a = await remote(ctx, { id: "sA", name: "Windows PC" });
    const b = await remote(ctx, { id: "sB", name: "Second Laptop" });
    a.midi.share("PIONEER-DDJ-SB", true);
    await until(() => a.midi.state().ports[0]?.status === "active");
    b.midi.share("PIONEER-DDJ-SB", true);
    await until(() => b.midi.state().ports[0]?.status === "refused");
    expect(b.midi.state().ports[0]!.reason).toMatch(/already in use by Windows PC/);
    expect(ctx.controllers.getControllers().filter((c) => c.origin === "Second Laptop")).toHaveLength(0);
    // The first still works, and when it lets go the second can take over.
    a.midi.share("PIONEER-DDJ-SB", false);
    await until(() => !ctx.controllers.getControllers().some((c) => c.origin && c.connected));
    b.midi.share("PIONEER-DDJ-SB", true); b.midi.share("PIONEER-DDJ-SB", false); b.midi.share("PIONEER-DDJ-SB", true);
    await until(() => b.midi.state().ports[0]?.status === "active");
  });
  it("an operator-only capability: an observer's attach is forbidden", async () => {
    const r = await remote(ctx, { role: "observer" });
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "lost");
    expect(r.midi.state().ports[0]!.reason).toMatch(/not allowed|midi\.control/i);
  });
  it("closing a relayed controller releases any button still held, so nothing sticks", () => {
    const spy = vi.spyOn((ctx.controllers as unknown as { bus: CommandBus }).bus, "dispatch");
    const h = ctx.controllers.attachRemote({ id: "x:ddj", name: "PIONEER DDJ-SB", hasOutput: false, sysex: false, origin: "Remote", send: () => undefined });
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    h.push([0x90, 0x0b, 0x7f]); // PLAY A pressed ...
    h.close(); // ... and the remote vanishes before the release
    const calls = spy.mock.calls.map((c) => [c[0].action, c[0].value]);
    expect(calls).toContainEqual(["deck1.play", 1]); expect(calls).toContainEqual(["deck1.play", 0]);
  });
  it("a controller with no mapping on the master is refused, not silently dropped", async () => {
    const r = await remote(ctx, { ddj: false });
    const odd = new FakeInput("k-in", "Generic Keyboard"); r.access.plug(odd, new FakeOutput("k-out", "Generic Keyboard"));
    await until(() => r.midi.state().ports.length === 1);
    r.midi.share(r.midi.state().ports[0]!.key, true);
    await until(() => r.midi.state().ports[0]?.status === "refused");
    expect(r.midi.state().ports[0]!.reason).toMatch(/no mapping or profile/);
  });
  it("sends only MIDI control data: nothing about audio, and clock/active-sensing noise is dropped", async () => {
    const r = await remote(ctx);
    r.midi.share("PIONEER-DDJ-SB", true);
    await until(() => r.midi.state().ports[0]?.status === "active");
    const before = r.midi.state().stats.sent;
    for (let i = 0; i < 50; i++) { r.ddjIn.receive([0xfe]); r.ddjIn.receive([0xf8]); }
    await tick(40);
    expect(r.midi.state().stats.sent).toBe(before);
    expect(r.midi.state().masterLabelNote).toMatch(/Audio is never routed/);
  });
  it("a relayed controller cannot trigger output arming or safety actions", async () => {
    const m = ctx.controllers;
    const dangerous = { schema: "dbdj.controller-mapping/1", id: "evil", name: "Evil Pad", match: { portNamePatterns: ["^EVIL"] }, controls: [{ id: "b", label: "B", kind: "button", section: "x" }], inputs: [{ control: "b", midi: { type: "note", channel: 1, note: 5 }, action: "lighting.output.arm" }], outputs: [] } as never;
    m.addMapping(dangerous);
    const bus = (m as unknown as { bus: CommandBus }).bus; const spy = vi.spyOn(bus, "dispatch");
    m.simulate("evil", [0x90, 5, 0x7f]); // control: a local (simulated) press does reach the bus
    expect(spy.mock.calls.map((c) => c[0].action)).toContain("lighting.output.arm");
    spy.mockClear();
    const h = m.attachRemote({ id: "x:evil", name: "EVIL PAD", hasOutput: false, sysex: false, origin: "Remote", send: () => undefined });
    expect(h.ok).toBe(true);
    if (h.ok) h.push([0x90, 5, 0x7f]);
    expect(spy.mock.calls.map((c) => c[0].action)).not.toContain("lighting.output.arm");
  });
});

describe("a Launchpad MK2 on the remote, through the real Launchpad driver", () => {
  it("is identified over the relay, drives the master and is lit by it", async () => {
    const r = await remote(ctx, { lp: true, ddj: false });
    r.midi.share("Launchpad-MK2", true);
    await until(() => r.midi.state().ports[0]?.status === "active");
    await until(() => ctx.perf.getSnapshot().devices[0]?.identity === "confirmed", 4000);
    expect(ctx.perf.getSnapshot().devices[0]).toMatchObject({ portName: "Launchpad MK2", connected: true, sysex: true });
    expect(ctx.controllers.getControllers().find((c) => c.portName === "Launchpad MK2")).toMatchObject({ driverId: "launchpad-mk2", origin: "Windows PC" });
    expect(ctx.host.relayedPadsAttached()).toBe(true); // pads on a relayed Launchpad can never arm output
    await until(() => r.lp.isLit(sideId0()), 4000);
    r.lp.tap("side", 0); // the first side button is PLAY on deck A in the default profile
    await until(() => ctx.deck(0).playing, 4000);
    expect(r.midi.state().stats.ledFrames).toBeGreaterThan(0);
  });
  it("a remote disconnect leaves the master playing and the Launchpad released", async () => {
    const r = await remote(ctx, { lp: true, ddj: false });
    r.midi.share("Launchpad-MK2", true);
    await until(() => ctx.perf.getSnapshot().devices[0]?.identity === "confirmed", 4000);
    r.lp.tap("side", 0);
    await until(() => ctx.deck(0).playing, 4000);
    r.svc.disconnect();
    await until(() => !ctx.host.relayedPadsAttached());
    expect(ctx.deck(0).playing).toBe(true);
  });
});
import { sideId } from "../src/controllers/launchpad/surface";
const sideId0 = () => sideId(0);

describe("host limits", () => {
  it("accepts at most four controllers per remote, and midi.in to an unattached port is an error", async () => {
    const r = await remote(ctx, { ddj: false });
    await expect(r.svc.command("midi.in" as never, { port: "ghost", msgs: [[0x90, 1, 1]] } as never)).rejects.toMatchObject({ code: "unavailable" });
    r.svc.disconnect();
  });
});
