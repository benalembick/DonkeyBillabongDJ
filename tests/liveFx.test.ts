/**
 * Live Performance FX: engine pitch shift, the Live FX service (targets, hold/latch, build-ups, combos) and the profile.
 */
import { describe, expect, it } from "vitest";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { filterKnobToParams } from "../src/core/engine/mixerMath";
import { FakeAudioEngine } from "./fakes";
import { LiveFx, DEFAULT_COMBOS, filterPosition, type PrefsStore } from "../src/controllers/launchpad/liveFx";
import { factoryProfile, PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { PadActionRegistry } from "../src/controllers/launchpad/registry";
import { registerDjActions } from "../src/controllers/launchpad/djActions";
import { registerLiveFxActions } from "../src/controllers/launchpad/liveFxActions";
import type { DeckView, PerformanceHost } from "../src/controllers/launchpad/types";

describe("engine pitch shift", () => {
  it("shifts a deck by semitones through the bus, holds reset, and never touches tempo", async () => {
    const bus = new CommandBus();
    const audio = new FakeAudioEngine(4);
    const engine = new DJEngine({ bus, audio, log: new EventLog(), deckCount: 4, now: () => 0, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(8), decode: async () => ({ channels: [new Float32Array(4)], sampleRate: 44100, duration: 1 }) } as never);
    engine.setPitchShift(0, 5);
    expect(audio.pitchShift[0]).toBe(5);
    expect(engine.getState().decks[0].pitchShift).toBe(5);
    expect(engine.getFeedback("deck1.pitchshift.up.5")).toBe(1);
    expect(engine.getFeedback("deck1.pitchshift.down.5")).toBe(0);
    bus.send("deck1.pitchshift.down.12", 1, "midi");
    expect(audio.pitchShift[0]).toBe(-12);
    bus.send("deck1.pitchshift.down.12", 0, "midi");
    expect(audio.pitchShift[0]).toBe(0);
    engine.setPitchShift(1, 99);
    expect(audio.pitchShift[1]).toBe(24);
    expect(engine.getState().decks[0].rate).toBe(1);
  });
});

describe("filter positions", () => {
  it("map onto the channel filter's low-pass / high-pass sides", () => {
    expect(filterKnobToParams(filterPosition("lp", 0.1)).lowpassHz).toBeGreaterThan(filterKnobToParams(filterPosition("lp", 0.75)).lowpassHz);
    expect(filterKnobToParams(filterPosition("lp", 0.5)).lowpassHz).toBeLessThan(20000);
    expect(filterKnobToParams(filterPosition("hp", 0.25)).highpassHz).toBeLessThan(filterKnobToParams(filterPosition("hp", 0.9)).highpassHz);
    expect(filterPosition("lp", 0)).toBeCloseTo(0.47);
    expect(filterPosition("hp", 1)).toBeCloseTo(1);
  });
});

// ───────── fake host ─────────
function fakeHost(over: Partial<Record<number, Partial<DeckView>>> = {}) {
  const sent: [string, number][] = [];
  const decks: Partial<DeckView>[] = [0, 1, 2, 3].map((i) => ({ status: "ready", playing: i < 2, hasBpm: true, blocked: null, pitchShift: 0, roll: null, ...over[i] }));
  const volumes: Record<string, number> = { deck1: 1, deck2: 1 };
  const host = {
    dispatch: (a: string, v: number) => { sent.push([a, v]); return true; },
    hasAction: () => true,
    deckCount: 4,
    deck: (i: number) => (decks[i] as DeckView) ?? null,
    deckInWorkspace: () => true,
    feedback: () => 0,
    samplerSlots: () => [],
    beatClock: () => ({ bpm: 120, phase: 0, beatInBar: 0, playing: true, epoch: 0 }),
    subscribe: () => () => undefined,
    mixer: { state: (id: string) => ({ values: { volume: volumes[id] ?? 1 } }) },
  } as unknown as PerformanceHost;
  return { host, sent, decks, volumes };
}
const memStore = (): PrefsStore & { v: string | null } => ({ v: null, get() { return this.v; }, set(x: string) { this.v = x; } });
const manualTimers = () => {
  const q: { at: number; fn: () => void; id: number; dead?: boolean }[] = [];
  let id = 0, now = 0;
  return {
    t: { set: (fn: () => void, ms: number) => { q.push({ at: now + ms, fn, id: ++id }); return id as never; }, clear: (h: never) => { const e = q.find((x) => x.id === (h as number)); if (e) e.dead = true; } },
    run: (ms: number) => { now += ms; for (const e of q.filter((x) => !x.dead && x.at <= now).sort((a, b) => a.at - b.at)) { e.dead = true; e.fn(); } },
  };
};
const make = (over: Partial<Record<number, Partial<DeckView>>> = {}) => {
  const f = fakeHost(over), store = memStore(), tm = manualTimers();
  return { ...f, store, tm, fx: new LiveFx(f.host, store, tm.t) };
};

describe("Live FX targeting", () => {
  it("Live picks the audible deck: the loudest playing channel", () => {
    const { fx, volumes } = make();
    expect(fx.targetDecks()).toEqual([0]);
    volumes.deck1 = 0.2; volumes.deck2 = 0.9;
    expect(fx.targetDecks()).toEqual([1]);
  });
  it("Master is every playing deck; a deck target is that deck (even when stopped)", () => {
    const { fx } = make();
    fx.setTarget("master");
    expect(fx.targetDecks()).toEqual([0, 1]);
    fx.setTarget(3);
    expect(fx.targetDecks()).toEqual([3]);
  });
  it("says why nothing can run when no deck is playing", () => {
    const { fx } = make({ 0: { playing: false }, 1: { playing: false } });
    expect(fx.press("k", "Echo", [{ kind: "effect", effect: "echo" }])).toBe(false);
    expect(fx.getMessage()).toMatch(/nothing is playing/i);
  });
  it("refuses beat rolls without a BPM, and anything on a deck Auto DJ owns", () => {
    expect(make({ 0: { hasBpm: false } }).fx.issue([{ kind: "roll", beats: 1 }])).toMatch(/no BPM/);
    expect(make({ 0: { blocked: "Auto DJ is mid-transition" } }).fx.issue([{ kind: "effect", effect: "echo" }])).toMatch(/Auto DJ/);
  });
});

describe("Live FX hold, latch and reset", () => {
  it("hold: on while pressed, off on release; latch: second press turns it off", () => {
    const { fx, sent } = make();
    fx.press("e", "Echo", [{ kind: "effect", effect: "echo" }]);
    expect(sent).toContainEqual(["deck1.fx.echo", 1]);
    fx.release("e");
    expect(sent).toContainEqual(["deck1.fx.echo", 0]);
    sent.length = 0;
    fx.setMode("latch");
    fx.press("e", "Echo", [{ kind: "effect", effect: "echo" }]);
    fx.release("e");
    expect(sent).toEqual([["deck1.fx.echo", 1]]);
    expect(fx.isActive("e")).toBe(true);
    fx.press("e", "Echo", [{ kind: "effect", effect: "echo" }]);
    expect(sent.at(-1)).toEqual(["deck1.fx.echo", 0]);
    expect(fx.isActive("e")).toBe(false);
  });
  it("remembers the deck an effect started on (the audible deck can change while held)", () => {
    const { fx, sent, volumes } = make();
    fx.press("r", "Roll", [{ kind: "roll", beats: 0.25 }]);
    volumes.deck1 = 0; volumes.deck2 = 1;
    fx.release("r");
    expect(sent).toContainEqual(["deck1.beatloop.roll.0.25", 1]);
    expect(sent).toContainEqual(["deck1.beatloop.roll.0.25", 0]);
    expect(sent.some(([a]) => a.startsWith("deck2."))).toBe(false);
  });
  it("filters set the channel filter and open it again on release", () => {
    const { fx, sent } = make();
    fx.press("f", "LP 50%", [{ kind: "filter", side: "lp", amount: 0.5 }]);
    expect(sent[0][0]).toBe("mixer.channel1.filter");
    expect(sent[0][1]).toBeCloseTo(0.235);
    fx.release("f");
    expect(sent.at(-1)).toEqual(["mixer.channel1.filter.reset", 1]);
  });
  it("a released pitch pad doesn't cancel a newer pitch pad's shift", () => {
    const { fx, sent, decks } = make();
    fx.press("p2", "+2", [{ kind: "pitch", semitones: 2 }]);
    expect(sent).toContainEqual(["deck1.pitchshift.up.2", 1]);
    decks[0].pitchShift = 7; // another pad took over
    fx.release("p2");
    expect(sent.some(([a]) => a === "deck1.pitchshift.reset")).toBe(false);
  });
  it("panic clears everything the layer did", () => {
    const { fx, sent, decks } = make();
    fx.setMode("latch");
    fx.press("e", "Echo", [{ kind: "effect", effect: "echo" }]);
    decks[0].pitchShift = 5; decks[1].roll = 1;
    fx.panic();
    expect(fx.activeLabels()).toEqual([]);
    expect(sent).toContainEqual(["deck1.pitchshift.reset", 1]);
    expect(sent).toContainEqual(["deck2.performance.exit", 1]);
    expect(sent).toContainEqual(["mixer.channel1.filter.reset", 1]);
    expect(sent).toContainEqual(["deck1.fx.off", 1]);
  });
});

describe("Live FX build-ups", () => {
  it("Sweep closes a high-pass in over the set beats, Cancel puts the filter back", () => {
    const { fx, sent, tm } = make();
    expect(fx.startBuildUp("sweep")).toBe(true);
    tm.run(4000); // 8 beats at 120 BPM = 4 s
    const filters = sent.filter(([a]) => a === "mixer.channel1.filter").map(([, v]) => v);
    expect(filters.length).toBe(32);
    expect(filters.at(-1)!).toBeGreaterThan(0.95);
    expect([...filters].sort((a, b) => a - b)).toEqual(filters);
    fx.cancelSequence();
    expect(sent.at(-1)).toEqual(["mixer.channel1.filter.reset", 1]);
  });
  it("Roll Up speeds the roll up through the quarters; Drop ends everything", () => {
    const { fx, sent, tm } = make();
    fx.startBuildUp("rollup");
    tm.run(0); tm.run(2000); tm.run(2000);
    const keys = sent.filter(([, v]) => v === 1).map(([a]) => a);
    expect(keys).toEqual(["deck1.beatloop.roll.0.5", "deck1.beatloop.roll.0.25", "deck1.beatloop.roll.0.125", "deck1.beatloop.roll.0.0625"]);
    fx.startBuildUp("drop");
    expect(fx.getSequence()).toBeNull();
    expect(sent.at(-1)).toEqual(["deck1.beatloop.roll.0.0625", 0]);
  });
  it("won't start a roll-based build-up without a BPM", () => {
    const { fx } = make({ 0: { hasBpm: false } });
    expect(fx.startBuildUp("build")).toBe(false);
  });
});

describe("Live FX combinations", () => {
  it("has the eight named factory combinations, all valid", () => {
    expect(DEFAULT_COMBOS.map((c) => c.name)).toEqual(["The Drop", "Alien Invasion", "Monster Voice", "Underwater", "Festival Build", "Time Warp", "Vocal Dream", "Goodbye"]);
    const { fx } = make();
    DEFAULT_COMBOS.forEach((c, i) => expect(fx.setCombo(i, c)).toBeNull());
  });
  it("runs every step at once and undoes them together", () => {
    const { fx, sent, decks } = make();
    fx.press("c", "Alien", fx.combo(1).steps);
    expect(sent.map(([a]) => a)).toEqual(["deck1.pitchshift.up.12", "deck1.fx.flanger", "deck1.fx.echo"]);
    decks[0].pitchShift = 12; // the engine reflects the shift
    fx.release("c");
    expect(sent.slice(3).map(([a]) => a)).toEqual(["deck1.fx.echo", "deck1.fx.flanger", "deck1.pitchshift.reset"]);
  });
  it("edits are validated and saved; reset returns the factory preset", () => {
    const { fx, store, host } = make();
    expect(fx.setCombo(0, { name: "", steps: [{ kind: "effect", effect: "echo" }] })).toMatch(/name/);
    expect(fx.setCombo(0, { name: "X", steps: [{ kind: "effect", effect: "nonsense" }] })).toMatch(/valid/);
    expect(fx.setCombo(0, { name: "X", steps: [{ kind: "pitch", semitones: 3 }] })).toMatch(/valid/);
    expect(fx.setCombo(0, { name: "Mine", steps: [{ kind: "effect", effect: "gate" }, { kind: "roll", beats: 0.5 }] })).toBeNull();
    fx.setTarget("master"); fx.setMode("latch");
    const again = new LiveFx(host, store);
    expect(again.combo(0).name).toBe("Mine");
    expect(again.getTarget()).toBe("master");
    expect(again.getMode()).toBe("latch");
    again.resetCombo(0);
    expect(again.combo(0).name).toBe("The Drop");
  });
});

describe("Live Performance FX profile", () => {
  const registry = new PadActionRegistry();
  registerDjActions(registry);
  registerLiveFxActions(registry);
  const p = factoryProfile(PROFILE_IDS.liveFx)!;
  it("is a two-bank factory profile with eight rows of pads and eight side buttons", () => {
    expect(p.name).toBe("Live Performance FX");
    expect(p.banks).toHaveLength(2);
    expect(p.banks[0].pads.filter(Boolean)).toHaveLength(64);
    expect(p.banks[0].side.filter(Boolean)).toHaveLength(8);
  });
  it("uses only registered actions with valid parameters", () => {
    for (const bank of p.banks) for (const a of [...bank.pads, ...bank.side]) {
      if (!a) continue;
      const def = registry.get(a.action);
      expect(def, a.action).toBeTruthy();
      expect(registry.validateParams(def!, a.params, { deckCount: 4, profileIds: [], commandIds: new Set() }), JSON.stringify(a)).toEqual([]);
    }
  });
  it("lays out pitch, rolls, effects, filters, build-ups, playback, stems, combos in rows 1–8", () => {
    const rowAction = (r: number) => new Set(p.banks[0].pads.slice(r * 8, r * 8 + 8).map((a) => a!.action));
    expect([...rowAction(0)]).toEqual(["livefx.pitch"]);
    expect([...rowAction(1)]).toEqual(["livefx.roll"]);
    expect(rowAction(2).has("livefx.effect")).toBe(true);
    expect([...rowAction(3)]).toEqual(["livefx.filter"]);
    expect(rowAction(4).has("livefx.buildup")).toBe(true);
    expect(rowAction(5).has("livefx.playback")).toBe(true);
    expect(rowAction(6).has("livefx.stem")).toBe(true);
    expect([...rowAction(7)]).toEqual(["livefx.combo"]);
  });
});

describe("Live FX playback tricks, noise, fade and the remaining build-ups", () => {
  it("motion steps hold a deck motion and release it; they need a playing deck", () => {
    const { fx, sent } = make();
    fx.press("m", "Reverse", [{ kind: "motion", motion: "reverse" }]);
    expect(sent).toContainEqual(["deck1.motion.reverse", 1]);
    fx.release("m");
    expect(sent).toContainEqual(["deck1.motion.reverse", 0]);
    fx.setTarget(3);
    expect(fx.issue([{ kind: "motion", motion: "brake" }])).toMatch(/isn't playing/);
  });
  it("noise is a master-bus level, set once however many decks are targeted", () => {
    const { fx, sent } = make();
    fx.setTarget("master");
    fx.press("n", "Noise", [{ kind: "noise", level: 0.6 }]);
    expect(sent.filter(([a]) => a === "performance.noise")).toEqual([["performance.noise", 0.6]]);
    fx.release("n");
    expect(sent.at(-1)).toEqual(["performance.noise", 0]);
  });
  it("fade brings the channel fader down over the build-up length and eases it back on release", () => {
    const { fx, sent, tm, volumes } = make();
    fx.setBuildBeats(4); // 2 s at 120 BPM
    fx.press("g", "Goodbye", [{ kind: "fade" }]);
    tm.run(2000);
    const vols = sent.filter(([a]) => a === "mixer.channel1.volume").map(([, v]) => v);
    expect(vols.length).toBeGreaterThanOrEqual(4);
    expect(vols.at(-1)!).toBeCloseTo(0);
    expect([...vols].sort((a, b) => b - a)).toEqual(vols);
    volumes.deck1 = 0;
    fx.release("g");
    tm.run(400);
    expect(sent.at(-1)![1]).toBeCloseTo(1); // the fader is back where it was
  });
  it("Noise build-up rises over the length and Cancel silences it; Spiral layers phaser + echo on a sweep", () => {
    const { fx, sent, tm } = make();
    fx.startBuildUp("noise");
    tm.run(4000);
    const levels = sent.filter(([a]) => a === "performance.noise").map(([, v]) => v);
    expect(levels[0]).toBeLessThan(levels.at(-1)!);
    expect(levels.at(-1)).toBeCloseTo(1);
    fx.cancelSequence();
    expect(sent.at(-1)).toEqual(["performance.noise", 0]);
    sent.length = 0;
    fx.startBuildUp("spiral");
    expect(sent.map(([a]) => a)).toEqual(["deck1.fx.phaser", "deck1.fx.echo"]);
    fx.cancelSequence();
    expect(sent.slice(2).map(([a]) => a)).toEqual(expect.arrayContaining(["deck1.fx.echo", "deck1.fx.phaser", "mixer.channel1.filter.reset"]));
  });
  it("panic also ends motions and noise", () => {
    const { fx, sent } = make();
    fx.panic();
    expect(sent).toContainEqual(["deck1.motion.off", 1]);
    expect(sent).toContainEqual(["performance.noise", 0]);
  });
  it("the factory combinations use the new effects: Festival Build has noise, Time Warp the tape stop, Goodbye the fade", () => {
    const { fx } = make();
    expect(fx.combo(4).steps.some((s) => s.kind === "noise")).toBe(true);
    expect(fx.combo(5).steps).toContainEqual({ kind: "motion", motion: "tape" });
    expect(fx.combo(7).steps).toContainEqual({ kind: "fade" });
    expect(fx.setCombo(0, { name: "Mine", steps: [{ kind: "motion", motion: "scratch" }, { kind: "noise", level: 0.4 }, { kind: "fade" }] })).toBeNull();
    expect(fx.setCombo(0, { name: "Bad", steps: [{ kind: "motion", motion: "nope" as never }] })).toMatch(/valid/);
  });
  it("vocals-only pitch is labelled V and isolates the vocal stem as well as shifting", async () => {
    const reg = new PadActionRegistry();
    registerLiveFxActions(reg);
    const def = reg.get("livefx.pitch")!;
    const ctx = (vocals: number) => ({ host: fakeHost().host, params: { semitones: 7, vocals }, colours: { decks: [], hotcues: [], stems: [] }, colour: null, nav: {} as never });
    expect(def.padLabel(ctx(0) as never)).toBe("+7");
    expect(def.padLabel(ctx(1) as never)).toBe("V+7");
  });
});

describe("the factory profile uses only real effects now", () => {
  const p = factoryProfile(PROFILE_IDS.liveFx)!;
  it("has no 'not available yet' pads, and Robot / Reverse / Brake / Spin / Scratch / Tape / Noise / Spiral / V Pitch / D Roll are all mapped", () => {
    expect(p.banks[0].pads.some((a) => a!.action === "livefx.unavailable")).toBe(false);
    const flat = p.banks[0].pads.map((a) => `${a!.action}:${a!.params ? Object.values(a!.params).join("/") : ""}`);
    for (const want of ["livefx.effect:robot", "livefx.playback:reverse", "livefx.playback:brake", "livefx.playback:spin", "livefx.playback:scratch", "livefx.playback:tape", "livefx.buildup:noise", "livefx.buildup:spiral", "livefx.stem:vpitch", "livefx.stem:droll"]) expect(flat, want).toContain(want);
  });
  it("row 1 pads carry a vocals-only modifier that validates", () => {
    const registry = new PadActionRegistry();
    registerDjActions(registry);
    registerLiveFxActions(registry);
    for (const a of p.banks[0].pads.slice(0, 8)) {
      expect(a!.modifier?.action).toBe("livefx.pitch");
      expect(a!.modifier!.params).toMatchObject({ vocals: 1 });
      expect(registry.validateParams(registry.get("livefx.pitch")!, a!.modifier!.params, { deckCount: 4, profileIds: [], commandIds: new Set() })).toEqual([]);
    }
  });
});
