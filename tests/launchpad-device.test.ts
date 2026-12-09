/**
 * Launchpad MK2 adapter through the real ControllerManager and Web MIDI path (fake ports), alongside
 * a DDJ-SB on the same command bus. The Launchpad is the simulator in helpers/fakeMidi.ts — physical
 * verification is a separate, manual step (docs/testing/launchpad-hardware-test-checklist.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandBus, type Command } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { ControllerManager, type MonitorEntry } from "../src/controllers/ControllerManager";
import { buildDdjSbMapping } from "../src/controllers/profiles/pioneer-ddj-sb";
import { DeckLayers } from "../src/controllers/layers";
import { LaunchpadPerformance, type Timers } from "../src/controllers/launchpad/LaunchpadPerformance";
import { LaunchpadMk2Driver, planClockPulses } from "../src/controllers/launchpad/Mk2Driver";
import { createPerformanceHost } from "../src/controllers/launchpad/host";
import { PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import { TOP, padId, sideId } from "../src/controllers/launchpad/surface";
import { FakeAudioEngine } from "./fakes";
import { FakeInput, FakeMIDIAccess, FakeOutput, SimulatedLaunchpadMk2, fakeRequestMIDIAccess } from "./helpers/fakeMidi";
import { FakeSampler, FakeWorkspace, MemoryStorage, track } from "./helpers/launchpadHarness";

const timers: Timers = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };

let access: FakeMIDIAccess;
let lp: SimulatedLaunchpadMk2;
let ddjIn: FakeInput;
let ddjOut: FakeOutput;
let bus: CommandBus;
let audio: FakeAudioEngine;
let engine: DJEngine;
let perf: LaunchpadPerformance;
let controllers: ControllerManager;
let sampler: FakeSampler;
let monitor: MonitorEntry[];
let dispatched: Command[];

const deck = (i: number) => engine.getState().decks[i];
const settle = (ms = 100) => vi.advanceTimersByTimeAsync(ms);
const ddj = (...b: number[]) => ddjIn.receive(b);

async function start(opts: { refuseSysex?: boolean } = {}) {
  access = new FakeMIDIAccess(!opts.refuseSysex);
  lp = new SimulatedLaunchpadMk2();
  ddjIn = new FakeInput("ddj-in", "PIONEER DDJ-SB");
  ddjOut = new FakeOutput("ddj-out", "PIONEER DDJ-SB");
  access.inputs.set(ddjIn.id, ddjIn);
  access.outputs.set(ddjOut.id, ddjOut);
  access.inputs.set(lp.input.id, lp.input);
  access.outputs.set(lp.output.id, lp.output);
  vi.stubGlobal("navigator", { requestMIDIAccess: fakeRequestMIDIAccess(access, opts) });
  bus = new CommandBus();
  audio = new FakeAudioEngine(4);
  const log = new EventLog();
  engine = new DJEngine({ bus, audio, log, deckCount: 4, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  await engine.loadTrack(0, track("a", 120));
  await engine.loadTrack(1, track("b", 120));
  sampler = new FakeSampler();
  sampler.register(bus);
  perf = new LaunchpadPerformance({ host: createPerformanceHost({ bus, engine, production: sampler, workspace: new FakeWorkspace() }), log, storage: new MemoryStorage(), timers });
  const driver = new LaunchpadMk2Driver(perf, log, timers);
  controllers = new ControllerManager({ bus, feedback: engine, log, mappings: [buildDdjSbMapping()], layers: new DeckLayers(), drivers: [driver] });
  monitor = [];
  controllers.on("monitor", (m) => monitor.push(m));
  dispatched = [];
  bus.on("dispatched", (c) => dispatched.push(c));
  await controllers.init();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Launchpad MK2 discovery and identity", () => {
  it("confirms the identity, selects Session layout and lights the current profile", async () => {
    await start();
    expect(lp.inquiries).toBe(1);
    expect(lp.layout).toBe(0);
    const info = perf.getSnapshot().devices[0];
    expect(info).toMatchObject({ portName: "Launchpad MK2", identity: "confirmed", firmware: 171, active: true, connected: true, sysex: true, feedback: true });
    expect(lp.isLit(padId(0, 0))).toBe(true); // deck A hot cue 1 (dim: empty)
    expect(lp.isLit(padId(4, 0))).toBe(true); // deck A beat jump (Phase 2A)
    const c = controllers.getControllers().find((x) => x.portName === "Launchpad MK2");
    expect(c).toMatchObject({ driverId: "launchpad-mk2", mappingId: null, connected: true });
  });

  it("stays idle without an identity reply, and works once the port name is trusted", async () => {
    await start();
    // a second unit that never answers
    const silent = new SimulatedLaunchpadMk2("2- Launchpad MK2", "lp2");
    silent.answersIdentity = false;
    access.plug(silent.input, silent.output);
    await settle(2000);
    const info = perf.getSnapshot().devices.find((d) => d.portName === "2- Launchpad MK2");
    expect(info?.identity).toBe("unconfirmed");
    expect(info?.active).toBe(false);
    silent.tap("side", 0);
    expect(deck(0).playing).toBe(false);
  });

  it("continues without SysEx when it is refused, keeping the unit idle until trusted", async () => {
    await start({ refuseSysex: true });
    expect(lp.inquiries).toBe(0);
    expect(perf.getSnapshot().devices[0].identity).toBe("unconfirmed");
    lp.tap("side", 0);
    expect(deck(0).playing).toBe(false);
    perf.updatePrefs({ assumeMk2: true });
    await settle();
    expect(perf.getSnapshot().devices[0].identity).toBe("assumed");
    lp.tap("side", 0);
    expect(deck(0).playing).toBe(true);
    // Without SysEx, LEDs use palette notes.
    await settle();
    expect(lp.isLit(sideId(0))).toBe(true);
  });

  it("asks again when the first identity reply is lost, and confirms on a retry", async () => {
    await start();
    const late = new SimulatedLaunchpadMk2("2- Launchpad MK2", "lp2");
    late.answersIdentity = false;
    access.plug(late.input, late.output);
    await settle(400); // the first request (on connect) went unanswered
    late.answersIdentity = true;
    await settle(2000);
    expect(late.inquiries).toBeGreaterThanOrEqual(2);
    expect(perf.getSnapshot().devices.find((d) => d.portName === "2- Launchpad MK2")?.identity).toBe("confirmed");
  });

  it("macOS case: SysEx never arrives — trusted by name, the LEDs light through MIDI notes", async () => {
    await start();
    access.unplug(lp.input, lp.output);
    await settle(400);
    lp.dropsSysex = true;
    lp.leds.clear();
    const fromReplug = lp.output.sent.length;
    access.plug(lp.input, lp.output);
    await settle(2000);
    expect(perf.getSnapshot().devices[0].identity).toBe("unconfirmed");
    perf.updatePrefs({ assumeMk2: true });
    await settle();
    expect(perf.getSnapshot().devices[0]).toMatchObject({ identity: "assumed", active: true, feedback: true });
    expect(lp.isLit(sideId(0))).toBe(true); // DJ profile play button, lit by a palette note
    expect(lp.isLit(padId(0, 0))).toBe(true);
    const sysexAfterTrust = lp.output.sent.slice(fromReplug).filter((s) => s.bytes[0] === 0xf0 && s.bytes[6] === 0x0b);
    expect(sysexAfterTrust).toHaveLength(0); // no RGB SysEx sent to a unit that never answered SysEx
    lp.tap("side", 0);
    expect(deck(0).playing).toBe(true);
    await settle();
    expect(lp.led(sideId(0)).colour).not.toBe("#000000");
  });

  it("a trusted unit that later answers switches its LEDs to full RGB", async () => {
    await start();
    const slow = new SimulatedLaunchpadMk2("2- Launchpad MK2", "lp2");
    slow.answersIdentity = false;
    perf.updatePrefs({ assumeMk2: true, preferredPort: "2- Launchpad MK2" });
    access.plug(slow.input, slow.output);
    await settle(2000);
    expect(perf.getSnapshot().devices.find((d) => d.portName === "2- Launchpad MK2")).toMatchObject({ identity: "assumed", active: true });
    const before = slow.output.sent.length;
    slow.answersIdentity = true;
    const probe = perf.measureLatency();
    await settle();
    await probe;
    expect(perf.getSnapshot().devices.find((d) => d.portName === "2- Launchpad MK2")?.identity).toBe("confirmed");
    expect(slow.output.sent.slice(before).some((s) => s.bytes[0] === 0xf0 && s.bytes[6] === 0x0b)).toBe(true);
  });

  it("restores Session layout if the unit reports notes from a User layout", async () => {
    await start();
    lp.layout = 1;
    lp.input.receive([0x97, 40, 127]);
    expect(lp.layout).toBe(0);
  });
});

describe("Launchpad and DDJ-SB together", () => {
  beforeEach(async () => {
    await start();
  });

  it("both drive the same decks, and each one's LEDs follow the other", async () => {
    ddj(0x90, 0x0b, 0x7f); // DDJ-SB PLAY A
    ddj(0x90, 0x0b, 0x00);
    expect(deck(0).playing).toBe(true);
    await settle();
    expect(lp.led(sideId(0)).colour).toBe(rgb(SEMANTIC.playing));
    lp.tap("side", 0); // Launchpad pauses deck A
    expect(deck(0).playing).toBe(false);
    await settle();
    expect(lastDdjLed(0x90, 0x0b)).toBe(0x00);
  });

  it("a hot cue set on the Launchpad lights the DDJ-SB pad, and a mouse change reaches both", async () => {
    lp.tap("pad", 0, 0); // deck A hot cue 1
    expect(deck(0).hotcues[0]).not.toBeNull();
    await settle();
    expect(lastDdjLed(0x97, 0x00)).toBe(0x7f);
    bus.send("deck2.hotcue.3", 1, "ui"); // mouse
    bus.send("deck2.hotcue.3", 0, "ui");
    await settle();
    expect(lastDdjLed(0x98, 0x02)).toBe(0x7f);
    const lit = lp.led(padId(1, 2)).colour;
    bus.send("deck2.hotcue.3.clear", 1, "ui"); // delete anywhere
    await settle();
    expect(lastDdjLed(0x98, 0x02)).toBe(0x00);
    expect(lp.led(padId(1, 2)).colour).not.toBe(lit);
  });

  it("dispatches each press exactly once, even after repeated port rescans", async () => {
    access.onstatechange?.();
    access.onstatechange?.();
    await settle(400);
    dispatched = [];
    lp.tap("side", 4); // deck B play
    expect(dispatched.filter((c) => c.action === "deck2.play")).toHaveLength(1);
    expect(deck(1).playing).toBe(true);
  });

  it("never sends Launchpad notes down the raw-MIDI Sampler path", async () => {
    lp.tap("pad", 3, 3);
    const lpEntries = monitor.filter((m) => m.message.deviceName === "Launchpad MK2");
    expect(lpEntries.length).toBeGreaterThan(0);
    expect(lpEntries.every((m) => m.mapping === "Launchpad MK2")).toBe(true);
  });

  it("the virtual Launchpad drives the same engine and lights the physical unit", async () => {
    perf.input(sideId(4), true, "virtual");
    perf.input(sideId(4), false, "virtual");
    expect(deck(1).playing).toBe(true);
    await settle();
    expect(lp.led(sideId(4)).colour).toBe(rgb(SEMANTIC.playing));
  });

  it("sends only changed LEDs", async () => {
    const before = lp.output.sent.length;
    await settle(500);
    expect(lp.output.sent.length).toBe(before);
    bus.send("deck1.sync");
    await settle();
    const sent = lp.output.sent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0].bytes.length).toBe(7 + 4 + 1); // one LED in one RGB SysEx
  });
});

describe("hot-plug", () => {
  beforeEach(async () => {
    await start();
  });

  it("disconnect keeps audio playing and releases held actions; reconnect restores profile and LEDs without triggering anything", async () => {
    lp.tap("side", 0); // play deck A
    lp.top(TOP.user2, true); // Sampler Performance
    lp.top(TOP.user2, false);
    expect(perf.activeProfile().id).toBe(PROFILE_IDS.sampler);
    // hold a hot cue preview on deck B from the DJ profile via the virtual pads… then a hardware hold:
    perf.selectProfile(PROFILE_IDS.dj);
    lp.tap("pad", 1, 0); // set B hot cue 1
    audio.positions[1] = 100;
    lp.pad(1, 0, true); // hold: preview
    expect(deck(1).previewing).toBe(true);
    perf.selectProfile(PROFILE_IDS.sampler);
    const setPlayingBefore = audio.calls.filter((c) => c.fn === "setPlaying" && c.deck === 0).length;

    access.unplug(lp.input, lp.output);
    await settle(400);
    expect(deck(0).playing).toBe(true); // playback continues
    expect(deck(1).previewing).toBe(false); // momentary hold released, no stuck preview
    expect(audio.calls.filter((c) => c.fn === "setPlaying" && c.deck === 0)).toHaveLength(setPlayingBefore);
    expect(perf.getSnapshot().devices[0]).toMatchObject({ connected: false });
    expect(controllers.getControllers().find((c) => c.portName === "Launchpad MK2")?.connected).toBe(false);

    lp.leds.clear();
    dispatched = [];
    access.plug(lp.input, lp.output);
    await settle(400);
    expect(perf.getSnapshot().devices[0]).toMatchObject({ connected: true, identity: "confirmed", active: true });
    expect(perf.activeProfile().id).toBe(PROFILE_IDS.sampler);
    expect(lp.isLit(sideId(7))).toBe(true); // Sampler "stop all" LED restored
    expect(dispatched).toEqual([]); // nothing triggered by reconnecting
    expect(deck(0).playing).toBe(true);
  });
});

describe("beat-synchronised hardware lighting", () => {
  it("sends timestamped MIDI clock at the master tempo only when enabled and playing", async () => {
    await start();
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0 } as never);
    bus.send("deck1.master");
    bus.send("deck1.play");
    await settle(500);
    expect(lp.clockTicks).toBe(0);
    perf.updatePrefs({ beatLighting: "clock" });
    await settle(1000);
    expect(lp.clockTicks).toBeGreaterThan(30); // 120 BPM = 48 ticks per second
    const stamped = lp.output.sent.filter((s) => s.bytes[0] === 0xf8);
    expect(stamped.every((s) => typeof s.timestamp === "number")).toBe(true);
    perf.updatePrefs({ beatLighting: "off" });
    const n = lp.clockTicks;
    await settle(1000);
    expect(lp.clockTicks).toBe(n);
  });
});

function lastDdjLed(status: number, note: number): number | undefined {
  const m = [...ddjOut.sent].reverse().find((s) => s.bytes[0] === status && s.bytes[1] === note);
  return m?.bytes[2];
}

function rgb(hex: string): string {
  // What the simulated unit reports after the 8-bit → 6-bit → 8-bit round trip.
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round((Math.round((v / 255) * 63) / 63) * 255).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
}

describe("beat-aligned MIDI clock", () => {
  const beatMs = 500; // 120 BPM
  const tick = beatMs / 24;
  /** Distance (in pulses) from the nearest whole pulse on the beat grid. */
  const offGrid = (t: number, start: number) => { const x = (t - start) / tick; return Math.abs(x - Math.round(x)); };
  it("puts every 24th pulse on a heard beat", () => {
    // Phase 0.25: the current beat started 125 ms ago, so pulses sit at now − 125 + k·20.83 ms.
    const plan = planClockPulses(1000, { bpm: 120, phase: 0.25, epoch: 1 }, { next: null, epoch: 0 }, 120);
    const beatStart = 1000 - 125;
    for (const t of plan.times) expect(offGrid(t, beatStart)).toBeCloseTo(0, 6);
    expect(plan.times[0]).toBeGreaterThanOrEqual(1000 - 1e-6);
    expect(plan.times[1] - plan.times[0]).toBeCloseTo(tick);
  });

  it("continues without gaps or repeats, and re-derives the grid after a jump", () => {
    const a = planClockPulses(0, { bpm: 120, phase: 0, epoch: 1 }, { next: null, epoch: 0 }, 120);
    const b = planClockPulses(60, { bpm: 120, phase: 0.12, epoch: 1 }, { next: a.next, epoch: 1 }, 120);
    expect(b.times[0]).toBeCloseTo(a.next);
    // A beat jump moved the phase: new epoch → pulses realigned to the new beat start.
    const c = planClockPulses(120, { bpm: 120, phase: 0.5, epoch: 2 }, { next: b.next, epoch: 1 }, 120);
    for (const t of c.times) expect(offGrid(t, 120 - 250)).toBeCloseTo(0, 6);
  });

  it("folds tempos outside 40–240 BPM into range (half/double time)", () => {
    const fast = planClockPulses(0, { bpm: 300, phase: 0, epoch: 1 }, { next: null, epoch: 0 }, 100);
    expect(fast.times[1] - fast.times[0]).toBeCloseTo(60000 / 150 / 24);
  });
});

describe("DDJ-SB coexistence in Phase 2A", () => {
  beforeEach(async () => {
    await start();
  });

  it("a DDJ-SB unplugged mid-roll gets its release — the roll ends, nothing sticks", async () => {
    bus.send("deck1.play");
    ddj(0x97, 0x50, 0x7f); // DDJ-SB roll pad 1, deck A
    expect(deck(0).roll).not.toBeNull();
    access.unplug(ddjIn, ddjOut);
    await settle(400);
    expect(deck(0).roll).toBeNull();
    expect(deck(0).playing).toBe(true);
  });

  it("both controllers drive different decks at once and share LED state", async () => {
    engine.setBeatGrid(1, { bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" } as never);
    ddj(0x97, 0x00, 0x7f); // DDJ-SB: deck A hot cue 1
    ddj(0x97, 0x00, 0x00);
    audio.positions[1] = 20;
    lp.tap("pad", 5, 5); // Launchpad: deck B +4 beat jump
    expect(deck(0).hotcues[0]).not.toBeNull();
    expect(audio.positions[1]).toBeCloseTo(22);
    await settle();
    expect(lp.isLit(padId(0, 0))).toBe(true);
  });
});
