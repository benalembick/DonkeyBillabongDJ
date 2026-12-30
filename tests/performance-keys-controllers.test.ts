/** Performance Keys through the real ControllerManager with simulated Web MIDI: DDJ-SB + two keyboards, no cross-triggering. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandBus, type Command } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { ControllerManager } from "../src/controllers/ControllerManager";
import { buildDdjSbMapping } from "../src/controllers/profiles/pioneer-ddj-sb";
import { DeckLayers } from "../src/controllers/layers";
import { PerformanceKeys, PerformanceKeysDriver, type NoteEvent } from "../src/performance-keys";
import { FakeAudioEngine } from "./fakes";
import { FakeInput, FakeMIDIAccess, FakeOutput, fakeRequestMIDIAccess } from "./helpers/fakeMidi";

let access: FakeMIDIAccess, ddj: FakeInput, umx: FakeInput, generic: FakeInput, controllers: ControllerManager, pk: PerformanceKeys, notes: NoteEvent[], dispatched: Command[], bus: CommandBus, mem: string | null;
const settle = (ms = 400) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  mem = null;
  access = new FakeMIDIAccess(true);
  ddj = new FakeInput("ddj", "PIONEER DDJ-SB"); access.inputs.set("ddj", ddj); access.outputs.set("ddj-o", new FakeOutput("ddj-o", "PIONEER DDJ-SB"));
  umx = new FakeInput("umx", "U-CONTROL UMX25"); access.inputs.set("umx", umx);
  generic = new FakeInput("gen", "Generic USB Keyboard"); access.inputs.set("gen", generic);
  vi.stubGlobal("navigator", { requestMIDIAccess: fakeRequestMIDIAccess(access, {}) });
  bus = new CommandBus();
  const log = new EventLog();
  const engine = new DJEngine({ bus, audio: new FakeAudioEngine(4), log, deckCount: 4, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  let reapply = () => {};
  pk = new PerformanceKeys({ store: { get: () => mem, set: (v) => { mem = v; return true; } }, dispatch: (a, v) => bus.dispatch({ action: a, value: v, source: "midi" }), onClaimsChanged: () => reapply() });
  controllers = new ControllerManager({ bus, feedback: engine, log, mappings: [buildDdjSbMapping()], layers: new DeckLayers(), drivers: [new PerformanceKeysDriver(pk)] });
  reapply = () => controllers.reapplyPorts();
  notes = []; pk.on("note", (n) => notes.push(n));
  dispatched = []; bus.on("dispatched", (c) => dispatched.push(c));
  await controllers.init();
  await settle();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Performance Keys on the shared MIDI layer", () => {
  it("claims the UMX25 by name, leaves an unknown keyboard monitor-only until claimed, never touches the DDJ-SB", () => {
    const info = controllers.getControllers();
    expect(info.find((c) => c.portName === "U-CONTROL UMX25")?.driverId).toBe("performance-keys");
    expect(info.find((c) => c.portName === "PIONEER DDJ-SB")?.driverId).toBeNull();
    expect(info.find((c) => c.portName === "Generic USB Keyboard")?.driverId).toBeNull();
    generic.receive([0x90, 60, 100]);
    expect(notes).toHaveLength(0);
    pk.claimPort("Generic USB Keyboard");
    expect(controllers.getControllers().find((c) => c.portName === "Generic USB Keyboard")?.driverId).toBe("performance-keys");
    generic.receive([0x90, 60, 100]);
    expect(notes).toHaveLength(1);
  });
  it("the same MIDI note from different devices never cross-triggers", () => {
    umx.receive([0x90, 0x0b, 100]); // DDJ-SB PLAY A is note 0x0b on ch1
    expect(dispatched.some((c) => c.action === "deck1.play")).toBe(false);
    expect(notes).toHaveLength(1);
    umx.receive([0x80, 0x0b, 0]);
    ddj.receive([0x90, 0x0b, 0x7f]); ddj.receive([0x90, 0x0b, 0]);
    expect(dispatched.some((c) => c.action === "deck1.play")).toBe(true);
    expect(notes).toHaveLength(2); // only the UMX25's own on/off
  });
  it("hot-unplug releases held notes and replug keeps the device profile; the DDJ-SB keeps working", async () => {
    pk.claimPort("Generic USB Keyboard");
    umx.receive([0x90, 60, 100]); generic.receive([0x90, 62, 100]);
    access.unplug(umx, null); await settle();
    expect(notes.at(-1)).toMatchObject({ kind: "off", reason: "disconnect", pitch: 60 });
    expect(pk.ownership.held().map((v) => v.outNote)).toEqual([62]);
    access.plug(umx, null); await settle();
    umx.receive([0x90, 64, 100]);
    expect(pk.ownership.count()).toBe(2);
    ddj.receive([0x90, 0x0b, 0x7f]);
    expect(dispatched.some((c) => c.action === "deck1.play")).toBe(true);
  });
  it("a keyboard without a mapping no longer reaches the raw-MIDI fallback once claimed (driver ports report a mapping name)", () => {
    const seen: (string | undefined)[] = [];
    controllers.on("monitor", (m) => seen.push(m.mapping));
    umx.receive([0x90, 60, 100]);
    expect(seen[0]).toBe("Performance Keys keyboard");
  });
});
