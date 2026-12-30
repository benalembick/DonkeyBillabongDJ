import { describe, expect, it } from "vitest";
import { PadActionRegistry, type ActionContext } from "../src/controllers/launchpad/registry";
import { registerKeysActions, type PkPadControl } from "../src/controllers/launchpad/keysActions";
import { createPkPadControl } from "../src/controllers/launchpad/keysAdapter";
import { factoryProfiles, keysPerformanceProfile, profileCategory, PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { PROFILE_GUIDES } from "../src/ui/help/launchpadProfileGuides";

function fakeKeys() {
  const calls: string[] = []; const held = new Set<number>(); let smart = "traditional", drums = false;
  const k: PkPadControl = {
    noteDown: (n) => { held.add(n); calls.push(`on:${n}`); }, noteUp: (n) => { held.delete(n); calls.push(`off:${n}`); }, held: (n) => held.has(n), drumHit: (p) => calls.push(`drum:${p}`), drumsOn: () => drums, setDrums: (on) => { drums = on; calls.push(`drums:${on}`); }, fill: (id) => calls.push(`fill:${id}`),
    smartMode: () => smart, setSmartMode: (m) => { smart = m; calls.push(`smart:${m}`); }, rhythmMode: () => "off", setRhythmMode: (m) => calls.push(`rhythm:${m}`), arpMode: () => "up", setArpMode: (m) => calls.push(`arp:${m}`),
    styles: () => [{ id: "house", name: "House" }, { id: "disco", name: "Disco" }], styleId: () => "house", setStyle: (id) => calls.push(`style:${id}`),
    sample: (i) => (i < 2 ? { note: 36 + i, name: `S${i}` } : null), sessions: () => [{ id: "session.a", name: "A", active: true }], recallSession: (id) => calls.push(`session:${id}`),
    instruments: () => [{ id: "factory.x", name: "X", active: false }], selectInstrument: (id) => calls.push(`inst:${id}`), macros: () => [{ id: "macro.a", name: "A", amount: 0 }], setMacro: (id, v) => calls.push(`macro:${id}:${v}`), panic: () => calls.push("panic"), on: () => () => undefined,
  };
  const reg = new PadActionRegistry(); registerKeysActions(reg);
  const ctx = (params: Record<string, unknown>, host: object | null = { keys: k }): ActionContext => ({ host: (host ?? {}) as ActionContext["host"], params: params as ActionContext["params"], colours: {} as ActionContext["colours"], colour: null, nav: {} as ActionContext["nav"] });
  return { reg, ctx, calls, k };
}

describe("Keys pad actions", () => {
  it("note pads hold while pressed and light when held", () => {
    const { reg, ctx, calls } = fakeKeys(); const a = reg.get("pk.note")!; a.press(ctx({ note: 60 })); expect(a.feedback(ctx({ note: 60 })).colour).toBe("#00ff30"); a.release!(ctx({ note: 60 })); expect(calls).toEqual(["on:60", "off:60"]);
  });
  it("sample pads play the note of the sound set pad and report empty pads", () => {
    const { reg, ctx, calls } = fakeKeys(); const a = reg.get("pk.sample")!; a.press(ctx({ index: 2 })); a.release!(ctx({ index: 2 })); expect(calls).toEqual(["on:37", "off:37"]); expect(a.availability(ctx({ index: 9 }))).toMatch(/No sound/);
  });
  it("mode pads switch and the lit pad is the one in use", () => {
    const { reg, ctx, calls } = fakeKeys(); const a = reg.get("pk.smartmode")!; a.press(ctx({ value: "easy-play" })); expect(calls).toEqual(["smart:easy-play"]);
    expect(a.feedback(ctx({ value: "easy-play" })).mode).toBe("static"); expect(a.feedback(ctx({ value: "easy-play" })).colour).not.toBe(a.feedback(ctx({ value: "root" })).colour);
  });
  it("drum fills need the drum machine; sessions, instruments and macros call the services; panic is always available", () => {
    const { reg, ctx, calls } = fakeKeys(); expect(reg.get("pk.fill")!.availability(ctx({ fill: "fill-snare" }))).toMatch(/off/); reg.get("pk.drums")!.press(ctx({})); expect(reg.get("pk.fill")!.availability(ctx({ fill: "fill-snare" }))).toBeNull();
    reg.get("pk.session")!.press(ctx({ index: 1 })); reg.get("pk.instrument")!.press(ctx({ index: 1 })); const m = reg.get("pk.macro")!; m.press(ctx({ index: 1 })); m.release!(ctx({ index: 1 })); reg.get("pk.panic")!.press(ctx({}));
    expect(calls).toEqual(["drums:true", "session:session.a", "inst:factory.x", "macro:macro.a:1", "macro:macro.a:0", "panic"]);
  });
  it("without Performance Keys every pad is unavailable and does nothing", () => {
    const { reg, ctx, calls } = fakeKeys(); for (const id of ["pk.note", "pk.drum", "pk.sample", "pk.smartmode", "pk.session", "pk.macro", "pk.panic"]) { const a = reg.get(id)!; expect(a.availability(ctx({ note: 60, pitch: 36, index: 1, value: "up" }, null)), id).toBeTruthy(); a.press(ctx({ note: 60, pitch: 36, index: 1, value: "up" }, null)); }
    expect(calls).toEqual([]);
  });
});

describe("Keys Launchpad profile", () => {
  const reg = fakeKeys().reg; const p = keysPerformanceProfile();
  it("is a factory profile with seven pages, in its own category, with a guide", () => {
    expect(p.banks).toHaveLength(7); expect(factoryProfiles().some((x) => x.id === PROFILE_IDS.keys)).toBe(true); expect(profileCategory(p)).toBe("keys"); expect(PROFILE_GUIDES[p.id]).toBeTruthy();
    expect(p.banks.map((b) => b.name)).toEqual(["Smart Chords", "Scale Performance", "Drum Pads", "Samples", "Arp & Patterns", "Instruments & Sessions", "Macros"]);
  });
  it("every assignment is a registered action with valid choices, and every page has Panic", () => {
    for (const b of p.banks) { expect(b.pads).toHaveLength(64); expect(b.pads[56]?.action).toBe("pk.panic"); for (const a of [...b.pads, ...b.side]) { if (!a) continue; const d = reg.get(a.action); expect(d, a.action).toBeTruthy(); for (const sp of d!.params) { const v = a.params?.[sp.key]; if (sp.choices && v !== undefined) expect(sp.choices, `${a.action}.${sp.key}=${String(v)}`).toContain(v); } } }
  });
  it("never reaches lighting: no assignment is a lighting or output action", () => { for (const b of p.banks) for (const a of [...b.pads, ...b.side]) if (a) expect(a.action.startsWith("pk.")).toBe(true); });
});

describe("Keys pad adapter", () => {
  it("routes pads to the same services and tracks held notes", () => {
    const calls: string[] = []; const smartCfg = { mode: "traditional" }; const rh = { mode: "off", arpMode: "up", styleId: "house" };
    const k = createPkPadControl({
      virtualNote: (d, n) => calls.push(`${d ? "on" : "off"}:${n}`), playDrum: (p) => calls.push(`drum:${p}`), panic: () => calls.push("panic"),
      smart: { config: () => smartCfg, update: (x) => { Object.assign(smartCfg, x); }, on: () => () => undefined },
      rhythm: { config: () => rh, update: (x) => { Object.assign(rh, x); }, isDrums: () => false, setDrums: () => undefined, fill: () => true, on: () => () => undefined }, styles: () => [{ id: "house", name: "House" }],
      sampler: { active: () => ({ kind: "pitch", rootNote: 60, sampleId: "u.a", pads: [], slices: [], firstNote: 36 } as never), sampleName: () => "Vox" },
      sessions: { list: () => [], activeId: () => null, activate: () => undefined, on: () => () => undefined }, instruments: { all: () => [], activeId: () => "", select: () => undefined }, macros: { list: () => [], amountOf: () => 0, set: () => undefined, on: () => () => undefined },
    });
    k.noteDown(60); expect(k.held(60)).toBe(true); k.noteUp(60); expect(k.held(60)).toBe(false); k.setSmartMode("easy-play"); expect(k.smartMode()).toBe("easy-play");
    expect(k.sample(0)).toEqual({ note: 48, name: "Vox" }); k.noteDown(61); k.panic(); expect(k.held(61)).toBe(false); expect(calls).toEqual(["on:60", "off:60", "on:61", "panic"]);
  });
});
