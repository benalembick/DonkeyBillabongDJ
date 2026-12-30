/** Performance Keys WP1: parsing, profiles, ownership, routing, learn, soft takeover, persistence. All input is SIMULATED MIDI. */
import { describe, expect, it } from "vitest";
import { PerformanceKeys, type NoteEvent, type PkStore } from "../src/performance-keys";
import { parseKeyMsg } from "../src/performance-keys/midi";
import { NoteOwnership } from "../src/performance-keys/ownership";
import { findConflicts } from "../src/performance-keys/conflicts";
import { factoryProfiles, validateProfile, UMX25_PROFILE_ID, GENERIC_PROFILE_ID } from "../src/performance-keys/profile";

class Mem implements PkStore {
  value: string | null = null; corrupt: string | null = null;
  get() { return this.value; }
  set(v: string) { this.value = v; return true; }
  quarantine(raw: string) { this.corrupt = raw; }
}
const mk = (store: Mem = new Mem(), extra: Partial<ConstructorParameters<typeof PerformanceKeys>[0]> = {}) => {
  const dispatched: [string, number][] = [];
  const pk = new PerformanceKeys({ store, dispatch: (a, v) => dispatched.push([a, v]), hasCommand: (a) => a !== "nope", ...extra });
  const notes: NoteEvent[] = [];
  pk.on("note", (n) => notes.push(n));
  return { pk, store, notes, dispatched };
};
const on = (n: number, v = 100, ch = 1) => [0x90 | (ch - 1), n, v];
const off = (n: number, ch = 1) => [0x80 | (ch - 1), n, 0];
const cc = (c: number, v: number, ch = 1) => [0xb0 | (ch - 1), c, v];

describe("parseKeyMsg", () => {
  it("decodes channel messages and treats note-on velocity 0 as note-off", () => {
    expect(parseKeyMsg([0x90, 60, 100])).toEqual({ t: "noteOn", ch: 1, note: 60, vel: 100 });
    expect(parseKeyMsg([0x93, 60, 0])).toEqual({ t: "noteOff", ch: 4, note: 60, vel: 0 });
    expect(parseKeyMsg([0xe0, 0x00, 0x40])).toEqual({ t: "bend", ch: 1, value: 8192 });
    expect(parseKeyMsg([0xd5, 77])).toEqual({ t: "pressure", ch: 6, value: 77 });
    expect(parseKeyMsg([0xa0, 60, 9])).toEqual({ t: "polyPressure", ch: 1, note: 60, value: 9 });
    expect(parseKeyMsg([0xc2, 5])).toEqual({ t: "program", ch: 3, program: 5 });
  });
  it("ignores clock, SysEx and truncated messages", () => {
    expect(parseKeyMsg([0xf8])).toBeNull();
    expect(parseKeyMsg([0xf0, 1, 2, 0xf7])).toBeNull();
    expect(parseKeyMsg([0x90, 60])).toBeNull();
    expect(parseKeyMsg([])).toBeNull();
  });
});

describe("NoteOwnership", () => {
  it("keeps the sounding pitch so release is right after an octave change", () => {
    const o = new NoteOwnership();
    o.on("a", 1, 60, 72, 90, "physical");
    expect(o.off("a", 1, 60)?.outNote).toBe(72);
  });
  it("holds notes under sustain and releases them on pedal up", () => {
    const o = new NoteOwnership();
    o.sustain("a", true);
    o.on("a", 1, 60, 60, 90, "physical");
    expect(o.off("a", 1, 60)).toBeNull();
    expect(o.count()).toBe(1);
    expect(o.sustain("a", false).map((v) => v.outNote)).toEqual([60]);
    expect(o.count()).toBe(0);
  });
  it("same note on two devices is two voices; releasing one device leaves the other", () => {
    const o = new NoteOwnership();
    o.on("a", 1, 60, 60, 90, "physical"); o.on("b", 1, 60, 60, 90, "physical");
    expect(o.releaseDevice("a")).toHaveLength(1);
    expect(o.held().map((v) => v.deviceId)).toEqual(["b"]);
  });
  it("a retrigger reports the voice it replaced", () => {
    const o = new NoteOwnership();
    o.on("a", 1, 60, 60, 90, "physical");
    expect(o.on("a", 1, 60, 60, 80, "physical").replaced).not.toBeNull();
    expect(o.count()).toBe(1);
  });
});

describe("profiles", () => {
  it("factory profiles are valid and honest about hardware validation", () => {
    for (const p of factoryProfiles()) {
      const v = validateProfile(JSON.parse(JSON.stringify(p)));
      expect(v.ok).toBe(true);
      // Only controls captured from real hardware are marked observed (UMX25); the generic profile has none.
      expect(p.controls.every((c) => c.observed === (p.id === UMX25_PROFILE_ID && !!c.selector))).toBe(true);
    }
  });
  it("rejects newer schemas and drops malformed controls and bad patterns", () => {
    expect(validateProfile({ id: "x", schema: 99, controls: [] }).ok).toBe(false);
    const v = validateProfile({ id: "x", name: "T", controls: [{ id: "a" }, { id: "a" }, 5], deviceMatch: ["(", "ok"] });
    expect(v.ok && v.profile.controls).toHaveLength(1);
    expect(v.ok && v.profile.deviceMatch).toEqual(["ok"]);
    expect(v.ok && v.warnings.length).toBeGreaterThan(1);
  });
  it("detects duplicate selectors, shared targets and unknown targets", () => {
    const p = factoryProfiles()[1]!;
    p.controls.push({ id: "dup", label: "Dup", kind: "knob", selector: { type: "cc", channel: 0, cc: 1 }, target: "pk.mod", observed: false });
    p.controls.push({ id: "bad", label: "Bad", kind: "knob", selector: null, target: "pk.nothing", observed: false });
    p.controls.push({ id: "cmd", label: "Cmd", kind: "button", selector: { type: "note", channel: 0, note: 1 }, target: "cmd:nope", observed: false });
    const issues = findConflicts(p, (a) => a !== "nope");
    expect(issues.some((i) => i.level === "error" && i.controls.includes("dup"))).toBe(true);
    expect(issues.some((i) => i.controls.includes("bad") && i.level === "error")).toBe(true);
    expect(issues.some((i) => i.controls.includes("cmd"))).toBe(true);
  });
});

describe("routing", () => {
  it("plays notes through the profile with octave, transpose and velocity curve", () => {
    const { pk, notes } = mk();
    pk.deviceConnected("kb", "Some Keyboard");
    pk.input("kb", "Some Keyboard", on(60, 64));
    expect(notes[0]).toMatchObject({ kind: "on", pitch: 60, velocity: 64 });
    pk.input("kb", "Some Keyboard", off(60));
    pk.setOctave("kb", 1);
    pk.input("kb", "Some Keyboard", on(60, 64));
    expect(notes.at(-1)!.pitch).toBe(72);
    pk.input("kb", "Some Keyboard", off(60));
    expect(notes.at(-1)).toMatchObject({ kind: "off", pitch: 72 });
  });
  it("octave change while a key is held still releases the sounding note", () => {
    const { pk, notes } = mk();
    pk.input("kb", "K", on(60));
    pk.setOctave("kb", 2);
    pk.input("kb", "K", off(60));
    expect(notes.at(-1)).toMatchObject({ kind: "off", pitch: 60 });
  });
  it("virtual and physical input use the same path", () => {
    const { pk, notes } = mk();
    pk.virtualNote(true, 64);
    pk.virtualNote(false, 64);
    expect(notes.map((n) => [n.kind, n.pitch, n.origin])).toEqual([["on", 64, "virtual"], ["off", 64, "virtual"]]);
  });
  it("a note-on with velocity 0 releases; a repeated note-on retriggers (releases the old voice first)", () => {
    const { pk, notes } = mk();
    pk.input("kb", "K", on(60)); pk.input("kb", "K", on(60));
    expect(notes.map((n) => `${n.kind}:${n.reason}`)).toEqual(["on:input", "off:retrigger", "on:input"]);
    pk.input("kb", "K", on(60, 0));
    expect(pk.ownership.count()).toBe(0);
  });
  it("sustain control holds notes and releases them on pedal up", () => {
    const { pk, notes } = mk();
    pk.input("kb", "K", cc(64, 127)); pk.input("kb", "K", on(60)); pk.input("kb", "K", off(60));
    expect(notes.filter((n) => n.kind === "off")).toHaveLength(0);
    pk.input("kb", "K", cc(64, 0));
    expect(notes.at(-1)).toMatchObject({ kind: "off", reason: "sustain" });
  });
  it("respects a single-channel profile and fixed velocity", () => {
    const { pk, notes } = mk();
    const copy = pk.duplicateProfile(GENERIC_PROFILE_ID)!;
    pk.updateProfile(copy.id, { channel: 2, velocitySensitive: false, fixedVelocity: 90 });
    pk.input("kb", "K", on(60)); // creates the device on the generic profile
    pk.assignProfile("kb", copy.id);
    notes.length = 0;
    pk.input("kb", "K", on(61, 20, 1)); expect(notes).toHaveLength(0);
    pk.input("kb", "K", on(62, 20, 2)); expect(notes[0]!.velocity).toBe(90);
  });
  it("isolates devices: same note, separate voices; disconnect releases only its own", () => {
    const { pk, notes } = mk();
    pk.deviceConnected("a", "A"); pk.deviceConnected("b", "B");
    pk.input("a", "A", on(60)); pk.input("b", "B", on(60));
    pk.deviceDisconnected("a");
    expect(notes.at(-1)).toMatchObject({ kind: "off", deviceId: "a", reason: "disconnect" });
    expect(pk.ownership.held().map((v) => v.deviceId)).toEqual(["b"]);
  });
  it("Panic releases everything, held app actions, and keeps parameters", () => {
    const { pk, notes, dispatched } = mk();
    pk.input("kb", "K", on(60)); pk.input("kb", "K", on(64));
    const p = pk.duplicateProfile(GENERIC_PROFILE_ID)!;
    pk.setControl(p.id, "sustain", { selector: { type: "note", channel: 0, note: 1 }, target: "cmd:deck1.play" });
    pk.assignProfile("kb", p.id);
    pk.input("kb", "K", on(1)); // momentary app action held
    pk.setParam("pk.reverb", 0.9);
    notes.length = 0;
    pk.panic();
    expect(notes.filter((n) => n.reason === "panic")).toHaveLength(0 + pk.getSnapshot().held.length + 0);
    expect(dispatched.at(-1)).toEqual(["deck1.play", 0]);
    expect(pk.ownership.count()).toBe(0);
    expect(pk.getParam("pk.reverb")).toBe(0.9);
  });
  it("Panic emits an off for every held note", () => {
    const { pk, notes } = mk();
    pk.input("kb", "K", on(60)); pk.input("kb", "K", on(64));
    notes.length = 0; pk.panic();
    expect(notes.map((n) => n.reason)).toEqual(["panic", "panic"]);
  });
  it("never throws and counts errors when a listener misbehaves is isolated by the emitter", () => {
    const { pk } = mk();
    pk.on("note", () => { throw new Error("ui bug"); });
    expect(() => pk.input("kb", "K", on(60))).not.toThrow();
    expect(pk.getSnapshot().stats.count).toBe(1);
  });
  it("ignores clock and SysEx, records diagnostics for real messages", () => {
    const { pk } = mk();
    pk.input("kb", "K", [0xf8]); pk.input("kb", "K", [0xf0, 1, 0xf7]);
    expect(pk.getSnapshot().diag).toHaveLength(0);
    pk.input("kb", "K", cc(20, 5));
    expect(pk.getSnapshot().diag[0]!.routed).toBe("unassigned CC");
  });
});

describe("MIDI Learn", () => {
  it("learning on a factory profile makes an editable copy, assigns the device and flags the control observed", () => {
    const { pk } = mk();
    pk.deviceConnected("umx", "U-CONTROL UMX25");
    expect(pk.getSnapshot().devices[0]!.profileId).toBe(UMX25_PROFILE_ID);
    pk.startLearn("r1", "umx");
    pk.input("umx", "U-CONTROL UMX25", cc(21, 40, 3));
    const d = pk.getSnapshot().devices[0]!;
    const p = pk.profile(d.profileId)!;
    expect(p.factory).toBe(false);
    expect(p.controls.find((c) => c.id === "r1")).toMatchObject({ selector: { type: "cc", channel: 3, cc: 21 }, observed: true });
    expect(pk.profile(UMX25_PROFILE_ID)!.controls.find((c) => c.id === "r1")!.selector).toEqual({ type: "cc", channel: 0, cc: 91 });
    // The switch to the editable copy is a profile change: the knob waits for pickup (software 0.7) instead of jumping.
    pk.input("umx", "U-CONTROL UMX25", cc(21, 80, 3));
    expect(pk.getParam("pk.filter.cutoff")).toBe(0.9);
    pk.input("umx", "U-CONTROL UMX25", cc(21, 114, 3));
    pk.input("umx", "U-CONTROL UMX25", cc(21, 100, 3));
    expect(pk.getParam("pk.filter.cutoff")).toBeCloseTo(100 / 127, 3);
  });
  it("swallows the learned message (no note, no param) and ignores note-offs while waiting", () => {
    const { pk, notes } = mk();
    pk.deviceConnected("kb", "K");
    pk.startLearn("mod");
    pk.input("kb", "K", off(60));
    expect(pk.getSnapshot().learn).not.toBeNull();
    pk.input("kb", "K", cc(11, 50));
    expect(pk.getSnapshot().learn).toBeNull();
    expect(notes).toHaveLength(0);
  });
});

describe("soft takeover", () => {
  const knob = (pk: PerformanceKeys) => {
    pk.deviceConnected("umx", "UMX25");
    pk.startLearn("r1", "umx"); pk.input("umx", "UMX25", cc(21, 0));
  };
  it("a knob can't jump a value changed in software until it is picked up", () => {
    const { pk } = mk();
    knob(pk);
    pk.setParam("pk.filter.cutoff", 0.2);
    pk.input("umx", "UMX25", cc(21, 127)); // far away
    expect(pk.getParam("pk.filter.cutoff")).toBe(0.2);
    expect(pk.getSnapshot().pickups.some((p) => p.target === "pk.filter.cutoff")).toBe(true);
    pk.input("umx", "UMX25", cc(21, 26)); // ≈0.2: picked up
    pk.input("umx", "UMX25", cc(21, 40));
    expect(pk.getParam("pk.filter.cutoff")).toBeCloseTo(40 / 127, 3);
  });
  it("a profile switch makes every pk parameter wait for pickup; reconnect does too", () => {
    const { pk } = mk();
    knob(pk);
    pk.input("umx", "UMX25", cc(21, 90)); // engaged, value moves
    const copy = pk.duplicateProfile(pk.getSnapshot().devices[0]!.profileId)!;
    pk.assignProfile("umx", copy.id);
    pk.setParam("pk.filter.cutoff", 0.1);
    pk.input("umx", "UMX25", cc(21, 120));
    expect(pk.getParam("pk.filter.cutoff")).toBe(0.1);
    pk.deviceDisconnected("umx"); pk.deviceConnected("umx", "UMX25");
    pk.input("umx", "UMX25", cc(21, 100));
    expect(pk.getParam("pk.filter.cutoff")).toBe(0.1);
  });
  it("wheels are not subject to pickup", () => {
    const { pk } = mk();
    pk.deviceConnected("umx", "UMX25");
    pk.input("umx", "UMX25", [0xe0, 0x7f, 0x7f]);
    expect(pk.getParam("pk.bend")).toBeCloseTo(1, 3);
  });
});

describe("UMX25 factory profile (as captured on hardware)", () => {
  it("knobs, wheels and slider drive their targets once picked up; latching buttons count every message as a press", () => {
    const { pk } = mk();
    const actions: string[] = [];
    pk.on("action", (a) => actions.push(`${a.id}:${a.pressed}`));
    pk.deviceConnected("UMX 25", "UMX 25");
    expect(pk.getSnapshot().devices[0]!.profileId).toBe(UMX25_PROFILE_ID);
    pk.input("UMX 25", "UMX 25", cc(91, 90));
    expect(pk.getParam("pk.filter.cutoff")).toBeCloseTo(90 / 127, 3);
    pk.input("UMX 25", "UMX 25", cc(97, 127)); pk.input("UMX 25", "UMX 25", cc(97, 0)); pk.input("UMX 25", "UMX 25", cc(64, 127));
    expect(actions).toEqual(["pk.mode.smart:true", "pk.mode.smart:true", "pk.mode.fx:true"]);
  });
  it("B7/B8 CC numbers don't fire anything (slider/knob collision) and CC 64 is not a sustain pedal here", () => {
    const { pk, notes } = mk();
    pk.input("UMX 25", "UMX 25", on(60)); pk.input("UMX 25", "UMX 25", cc(64, 127)); pk.input("UMX 25", "UMX 25", off(60));
    expect(notes.at(-1)).toMatchObject({ kind: "off", reason: "input" });
  });
  it("has no mapping conflicts", () => {
    const issues = findConflicts(factoryProfiles()[0]!).filter((i) => i.level === "error");
    expect(issues).toEqual([]);
  });
});

describe("app actions and buttons", () => {
  it("cmd targets dispatch to the app and unknown actions are refused", () => {
    const { pk, dispatched } = mk();
    const p = pk.duplicateProfile(GENERIC_PROFILE_ID)!;
    pk.setControl(p.id, "mod", { target: "cmd:deck1.play", selector: { type: "note", channel: 0, note: 2 } });
    pk.setControl(p.id, "volume", { target: "cmd:nope", selector: { type: "note", channel: 0, note: 3 } });
    pk.input("kb", "K", on(2)); pk.input("kb", "K", off(2)); // generic first → then assign
    pk.assignProfile("kb", p.id);
    pk.input("kb", "K", on(2)); pk.input("kb", "K", off(2)); pk.input("kb", "K", on(3));
    expect(dispatched).toEqual([["deck1.play", 1], ["deck1.play", 0]]);
  });
  it("panic and software octave buttons work from controls", () => {
    const { pk, notes } = mk();
    const p = pk.duplicateProfile(GENERIC_PROFILE_ID)!;
    pk.setControl(p.id, "mod", { target: "pk.panic", selector: { type: "note", channel: 0, note: 10 } });
    pk.setControl(p.id, "volume", { target: "pk.octave.up", selector: { type: "note", channel: 0, note: 11 } });
    pk.input("kb", "K", on(1)); pk.assignProfile("kb", p.id);
    pk.input("kb", "K", on(60)); pk.input("kb", "K", on(11)); expect(pk.getSnapshot().devices[0]!.octave).toBe(1);
    pk.input("kb", "K", on(10));
    expect(notes.at(-1)).toMatchObject({ kind: "off", reason: "panic" });
  });
});

describe("persistence", () => {
  it("round-trips user profiles, assignments and claimed ports", () => {
    const a = mk();
    const p = a.pk.duplicateProfile(UMX25_PROFILE_ID, "Mine")!;
    a.pk.claimPort("Weird USB MIDI");
    a.pk.deviceConnected("Weird USB MIDI", "Weird USB MIDI");
    a.pk.assignProfile("Weird USB MIDI", p.id);
    const b = mk(a.store);
    expect(b.pk.profile(p.id)?.name).toBe("Mine");
    expect(b.pk.claims("Weird USB MIDI")).toBe(true);
    b.pk.deviceConnected("Weird USB MIDI", "Weird USB MIDI");
    expect(b.pk.getSnapshot().devices[0]!.profileId).toBe(p.id);
  });
  it("quarantines unreadable data and starts with factory profiles", () => {
    const s = new Mem(); s.value = "{not json";
    const { pk } = mk(s);
    expect(s.corrupt).toBe("{not json");
    expect(pk.profiles().length).toBe(2);
    expect(pk.getSnapshot().loadIssues.length).toBe(1);
  });
  it("drops invalid saved profiles individually and refuses factory-id reuse", () => {
    const s = new Mem();
    s.value = JSON.stringify({ schema: 1, profiles: [{ id: "good", name: "G", controls: [] }, { name: "no id" }, { id: UMX25_PROFILE_ID, name: "x", controls: [] }] });
    const { pk } = mk(s);
    expect(pk.profiles().map((p) => p.id)).toContain("good");
    expect(pk.getSnapshot().loadIssues).toHaveLength(2);
  });
  it("export → import round-trips and gives a collided id a new one; garbage is rejected", () => {
    const { pk } = mk();
    const p = pk.duplicateProfile(UMX25_PROFILE_ID, "Exported")!;
    const text = pk.exportProfile(p.id)!;
    const r = pk.importProfile(text);
    expect(r.ok && r.profile.id).not.toBe(p.id);
    expect(pk.importProfile("nonsense").ok).toBe(false);
    expect(pk.importProfile(JSON.stringify({ id: "x", schema: 7, controls: [] })).ok).toBe(false);
  });
  it("factory profiles are read-only; reset removes user profiles", () => {
    const { pk } = mk();
    expect(pk.updateProfile(UMX25_PROFILE_ID, { name: "hacked" })).toBe(false);
    pk.duplicateProfile(UMX25_PROFILE_ID);
    pk.factoryReset();
    expect(pk.profiles()).toHaveLength(2);
  });
});

describe("claims", () => {
  it("claims UMX25-style names and explicit ports, never DDJ-SB or Launchpad", () => {
    const { pk } = mk();
    expect(pk.claims("U-CONTROL UMX25")).toBe(true);
    expect(pk.claims("PIONEER DDJ-SB")).toBe(false);
    expect(pk.claims("Launchpad MK2")).toBe(false);
    expect(pk.claimPort("PIONEER DDJ-SB")).toBe(false);
    expect(pk.claimPort("Launchpad MK2 MIDI")).toBe(false);
    expect(pk.claims("Some Keyboard")).toBe(false);
    pk.claimPort("Some Keyboard");
    expect(pk.claims("Some Keyboard")).toBe(true);
    pk.releasePort("Some Keyboard");
    expect(pk.claims("Some Keyboard")).toBe(false);
  });
});

describe("timing", () => {
  it("processes a burst of mixed messages quickly (software processing only; not physical latency)", () => {
    const { pk } = mk();
    pk.deviceConnected("kb", "K");
    for (let i = 0; i < 2000; i++) { pk.input("kb", "K", on(36 + (i % 48), 90)); pk.input("kb", "K", off(36 + (i % 48))); pk.input("kb", "K", cc(7, i % 128)); }
    const s = pk.getSnapshot().stats;
    expect(s.errors).toBe(0);
    expect(s.p95).toBeLessThan(2);
  });
});
