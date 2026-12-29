/**
 * Phase L1 lighting performance on the real LightingService / DmxEngine: fixture registry, groups, selection,
 * colours and palettes, levels, master and output limit, group darks, scenes (capture, launch, partial,
 * restore, import), existing effects, ownership / manual override, blackout, freeze, preview isolation,
 * output arming, identification, quantised launching on the shared scheduler and catalogue actions.
 *
 * Channel map (universe 1): par1 RGB+dim+strobe @1 (R1 G2 B3 D4 S5) · par2 dim+RGBW+strobe @10 (D10 R11 G12 B13 W14 S15)
 * · bar1 4×RGB @20 (no dimmer) · dim1 @40 · head1 moving head @50 (pan 50, dimmer 55, colour wheel 57).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, RIG, type LightingRig } from "./helpers/lightingHarness";
import { ALL_GROUP } from "../src/lighting/performance/LightingPerformance";
import { BUILT_IN_COLOURS, BUILT_IN_PALETTES, assignPalette } from "../src/lighting/performance/colours";
import { LIGHTING_COLOUR_IDS, LIGHTING_PALETTE_IDS, actionCatalog } from "../src/core/actions";
import { LAYER_DESK } from "../src/lighting/DmxEngine";
import type { BeatGrid } from "../src/core/engine/DJEngine";

let r: LightingRig;
const grid = (): BeatGrid => ({ bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
const frontGroup = () => {
  const g = r.lx.createGroup("Front", ["par1", "par2"]);
  if (typeof g === "string") throw new Error(g);
  return g;
};

beforeEach(async () => {
  r = await createLightingRig();
});

describe("fixture registry", () => {
  it("describes the real patch with capabilities from the definitions only", () => {
    const par = r.lx.fixture("par1")!;
    expect(par.capabilities.sort()).toEqual(["blue", "dimmer", "green", "red", "shutter"]);
    expect(par).toMatchObject({ canColour: true, canDim: true, hasDimmer: true, protocol: "artnet", enabled: true, configured: true, confirmed: false });
    const head = r.lx.fixture("head1")!;
    expect(head.capabilities).toEqual(expect.arrayContaining(["pan", "tilt", "gobo", "colourWheel", "dimmer"]));
    expect(head.canColour).toBe(false); // colour wheel only: no arbitrary colours in L1
    const bar = r.lx.fixture("bar1")!;
    expect(bar.hasDimmer).toBe(false);
    expect(bar.canDim).toBe(true); // RGB scaled
    // Never claims more than it knows: zoom / focus / prism don't exist in the definitions.
    for (const f of r.lx.fixtures()) expect(f.capabilities).not.toContain("zoom");
  });

  it("output status is the universe's link state; no fixture is ever 'confirmed'", () => {
    r.bridge.status(1, { output: "connected", input: "disabled", detail: "node answered" });
    expect(r.lx.fixture("par1")!.output).toBe("connected");
    expect(r.lx.fixtures().every((f) => f.confirmed === false)).toBe(true);
    r.svc.setIo(1, { output: "none" });
    expect(r.lx.fixture("par1")!.enabled).toBe(false);
    expect(r.lx.fixture("par1")!.warnings.join(" ")).toMatch(/no output/);
  });

  it("flags address conflicts and fixtures without a definition (excluded from control)", () => {
    r.svc.saveFixture({ id: "clash", name: "Clash", defId: "generic/dimmer", mode: "1-channel", universe: 1, address: 2, channelCount: 1 }, true);
    r.svc.saveFixture({ id: "mystery", name: "Mystery", defId: "qlc/unknown", mode: "x", universe: 1, address: 100, channelCount: 3 }, true);
    expect(r.lx.fixture("clash")!.warnings.join(" ")).toMatch(/Address conflict with Front PAR L/);
    expect(r.lx.fixture("mystery")!.excluded).toMatch(/No fixture definition/);
    r.lx.selectAll();
    expect(r.lx.targets().map((f) => f.id)).not.toContain("mystery");
  });

  it("stable ids survive edits; removing a fixture removes it from the registry and targets", () => {
    const g = frontGroup();
    r.svc.saveFixture({ ...RIG[0], name: "Renamed", address: 200 });
    expect(r.lx.fixture("par1")!.name).toBe("Renamed");
    r.svc.removeFixture("par1");
    expect(r.lx.fixture("par1")).toBeNull();
    r.lx.selectGroup(g.id);
    expect(r.lx.targets().map((f) => f.id)).toEqual(["par2"]);
  });
});

describe("groups and selection", () => {
  it("overlapping groups are deduplicated; selecting never changes the output", () => {
    const a = frontGroup();
    const b = r.lx.createGroup("Pars and bar", ["par2", "bar1"]) as { id: string };
    const before = r.svc.engine.compute(1).slice();
    r.lx.selectGroup(a.id);
    r.lx.selectGroup(b.id, "toggle");
    expect(r.lx.targets().map((f) => f.id).sort()).toEqual(["bar1", "par1", "par2"]);
    expect([...r.svc.engine.compute(1)]).toEqual([...before]);
  });

  it("create, rename, re-slot, delete safely; slots are stable and unique", () => {
    const a = frontGroup();
    const b = r.lx.createGroup("Back") as { id: string; slot: number };
    expect([a.slot, b.slot]).toEqual([1, 2]);
    expect(r.lx.updateGroup(b.id, { slot: 1 })).toMatch(/already shows/);
    expect(r.lx.updateGroup(b.id, { name: "Rear", slot: 9 })).toBeNull();
    expect(r.lx.groupBySlot(9)!.name).toBe("Rear");
    r.lx.selectGroup(a.id);
    r.lx.deleteGroup(a.id);
    expect(r.lx.selection().groups).toEqual([ALL_GROUP]); // falls back to All, never an empty dead selection
    expect(r.lx.groupBySlot(9)).not.toBeNull(); // other slots unchanged
  });

  it("persists groups in the existing lighting configuration", async () => {
    frontGroup();
    await new Promise((res) => setTimeout(res, 350));
    expect((r.bridge.saved as { performance: { groups: unknown[] } }).performance.groups).toHaveLength(1);
  });
});

describe("colours, palettes and levels", () => {
  it("a colour reaches only the RGB(W) channels, through the shared colour conversion", () => {
    const g = frontGroup();
    r.lx.selectGroup(g.id);
    expect(r.lx.setColour("red")).toBeNull();
    expect([r.out(1), r.out(2), r.out(3)]).toEqual([255, 0, 0]);
    expect(r.out(14)).toBe(0); // white = the colour's white part (none in red)
    r.lx.setColour("white");
    expect(r.out(14)).toBe(255);
    expect(r.out(5)).toBe(0); // strobe never touched
  });

  it("the performance colour beats the desk (claimed) and release gives the desk back", () => {
    r.svc.setDesk(1, 3, 255); // desk: par1 blue
    r.lx.selectAll();
    r.lx.setColour("red");
    expect([r.out(1), r.out(3)]).toEqual([255, 0]);
    r.lx.release("selection");
    expect([r.out(1), r.out(3)]).toEqual([0, 255]);
  });

  it("palette assignment order: universe, then address; colours repeat", () => {
    const plan = assignPalette(r.lx.fixtures().filter((f) => f.canColour), ["#ff0000", "#0000ff"]);
    expect([...plan.entries()]).toEqual([["par1", "#ff0000"], ["par2", "#0000ff"], ["bar1", "#ff0000"]]);
    r.lx.selectAll();
    r.svc.setDesk(1, 4, 200); // a level from the desk must survive the palette
    r.lx.setPalette("ocean");
    expect(r.out(4)).toBe(200);
    expect(r.lx.lastPaletteId()).toBe("ocean");
  });

  it("levels: dimmer channel where there is one; RGB scaled on dimmer-less fixtures", () => {
    r.lx.selectAll();
    r.lx.setColour("white");
    r.lx.setLevel(0.5);
    expect(r.out(4)).toBe(128);
    expect(r.out(40)).toBe(128);
    expect(r.out(55)).toBe(128); // moving head: its dimmer, never pan/tilt
    expect(r.out(50)).toBe(0);
    expect(r.out(20)).toBe(128); // bar: colour × level
  });

  it("a dimmer-less fixture without a colour can't take a level (says so instead of guessing a colour)", () => {
    r.lx.selectFixture("bar1");
    expect(r.lx.setLevel(0.5)).toMatch(/no dimmer — set a colour first/);
  });

  it("colours are refused on colour-wheel-only fixtures", () => {
    r.lx.selectFixture("head1");
    expect(r.lx.setColour("red")).toMatch(/can't take a colour/);
  });

  it("group fader sets every member; members that differ are reported as mixed", () => {
    const g = frontGroup();
    r.lx.setGroupLevel(g.id, 0.6);
    expect(r.lx.groupLevel(g.id)).toMatchObject({ value: 0.6, mixed: false });
    r.lx.setFixtureLevel("par1", 0.3);
    expect(r.lx.groupLevel(g.id)).toMatchObject({ value: 0.6, min: 0.3, mixed: true });
  });

  it("group dark: overlapping membership means dark if any group is dark; levels are kept", () => {
    const a = frontGroup();
    const b = r.lx.createGroup("Par 2 only", ["par2"]) as { id: string };
    r.lx.setGroupLevel(a.id, 0.8);
    r.lx.toggleGroupMute(b.id);
    expect(r.out(10)).toBe(0);
    expect(r.out(4)).toBe(204);
    r.lx.toggleGroupMute(b.id);
    expect(r.out(10)).toBe(204);
  });

  it("saved colours and palettes: create, edit, duplicate, delete (built-ins read-only)", () => {
    const c = r.lx.saveColour("Brand", "#12ab34") as { id: string };
    expect(r.lx.customColour(1)?.hex).toBe("#12ab34");
    expect(r.lx.savePalette({ id: "fire", name: "Mine", colours: ["#000000"] })).toMatch(/Built-in/);
    const p = r.lx.duplicatePalette("fire") as { id: string };
    expect(r.lx.savePalette({ id: p.id, name: "Hotter", colours: ["#ff0000"] })).toBeNull();
    expect(r.lx.customPalette(1)?.name).toBe("Hotter");
    r.lx.deleteColour(c.id);
    r.lx.deletePalette(p.id);
    expect([r.lx.customColour(1), r.lx.customPalette(1)]).toEqual([null, null]);
  });
});

describe("master and output limit", () => {
  it("effective = performance level × grand master, capped by the maximum output; stored levels untouched", () => {
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    r.svc.setSafety({ maxOutput: 0.5 });
    r.lx.setMasterLevel(1);
    expect(r.svc.getConfig().master).toBe(0.5);
    expect(r.out(40)).toBe(128);
    expect(r.lx.lookOf("dim1")?.dimmer).toBe(1);
    r.svc.setMaster(1); // even the old master action can't exceed the limit
    expect(r.out(40)).toBe(128);
  });
});

describe("scenes", () => {
  it("capture only into an empty pad; launch a full scene; restore the previous look", () => {
    r.lx.selectFixture("par1");
    r.lx.setColour("red");
    expect(r.lx.captureScene(1)).toBeNull();
    expect(r.lx.captureScene(1)).toMatch(/already holds/);
    r.lx.release("all");
    r.lx.selectFixture("par2");
    r.lx.setColour("blue");
    expect(r.lx.launchScene(1)).toBeNull();
    expect([r.out(1), r.out(13)]).toEqual([255, 0]); // full scene: par2 released
    expect(r.lx.activeSceneId()).toBe(r.lx.sceneBySlot(1)!.id);
    r.lx.restorePrevious();
    expect([r.out(1), r.out(13)]).toEqual([0, 255]);
  });

  it("a partial scene changes only what it stores", () => {
    r.lx.saveScene({ id: "s-part", slot: 5, name: "Par1 green", category: "Build", colour: "#00ff00", kind: "partial", looks: { par1: { colour: "#00ff00" } }, fadeMs: 0 });
    r.lx.selectFixture("par2");
    r.lx.setColour("blue");
    r.lx.launchScene(5);
    expect([r.out(2), r.out(13)]).toEqual([255, 255]);
  });

  it("scenes naming missing fixtures still launch the rest and report the problem", () => {
    r.lx.saveScene({ id: "s-old", slot: 2, name: "Old rig", category: "Custom", colour: "#ff0000", kind: "full", looks: { gone: { colour: "#ff0000" }, par1: { colour: "#ff0000" } }, fadeMs: 0 });
    expect(r.lx.sceneProblems(r.lx.sceneBySlot(2)!)).toEqual(["gone"]);
    r.lx.launchScene(2);
    expect(r.out(1)).toBe(255);
    expect(r.lx.recentMessages()[0]).toMatch(/no longer exist/);
  });

  it("empty pad never creates a scene by itself; delete; duplicate to a free pad", () => {
    expect(r.lx.launchScene(9)).toMatch(/empty/);
    expect(r.lx.scenes()).toHaveLength(0);
    r.lx.saveScene({ id: "s1", slot: 1, name: "A", category: "Dance", colour: "#ff0000", kind: "full", looks: { par1: { colour: "#ff0000" } }, fadeMs: 0 });
    expect(r.lx.duplicateScene("s1")).toBeNull();
    expect(r.lx.sceneBySlot(2)?.name).toBe("A copy");
    r.lx.deleteScene("s1");
    expect(r.lx.sceneBySlot(1)).toBeNull();
  });

  it("import validates: unknown fixtures dropped, bad files rejected, lights never change", () => {
    const before = r.svc.engine.compute(1).slice();
    expect(r.lx.importScenes("{nope").errors[0]).toMatch(/JSON/);
    expect(r.lx.importScenes(JSON.stringify({ scenes: [] })).errors[0]).toMatch(/Not a Donkey/);
    const res = r.lx.importScenes(JSON.stringify({ schema: "dbdj.lighting-scenes/1", scenes: [{ name: "X", looks: { par1: { colour: "#00ff00", dimmer: 7 }, ghost: { colour: "#fff" } }, fadeMs: 99999 }] }));
    expect(res.added).toBe(1);
    expect(res.errors.join(" ")).toMatch(/1 fixture reference/);
    const s = r.lx.scenes()[0];
    expect(s.looks).toEqual({ par1: { colour: "#00ff00", dimmer: 1 } });
    expect(s.fadeMs).toBe(10000);
    expect([...r.svc.engine.compute(1)]).toEqual([...before]);
  });

  it("scene fades crossfade the performance look over the fade time", () => {
    r.lx.selectFixture("dim1");
    r.lx.setLevel(0);
    r.lx.saveScene({ id: "f", slot: 3, name: "Up", category: "Build", colour: "#ffffff", kind: "partial", looks: { dim1: { dimmer: 1 } }, fadeMs: 1000 });
    r.lx.launchScene(3);
    r.h.timers.advance(500);
    r.tick();
    expect(r.out(40)).toBeGreaterThan(100);
    expect(r.out(40)).toBeLessThan(155);
    r.h.timers.advance(600);
    r.tick();
    expect(r.out(40)).toBe(255);
  });
});

describe("ownership (sound-to-light) and manual override", () => {
  beforeEach(() => r.svc.setSound({ enabled: true, fixtures: ["par1"] }));

  it("automation-owned fixtures are skipped unless MANUAL is on; releasing MANUAL hands them back", () => {
    r.lx.selectFixture("par1");
    expect(r.lx.setColour("red")).toMatch(/press MANUAL/);
    expect(r.lx.lookOf("par1")).toBeNull();
    r.lx.setManualOverride(true);
    expect(r.lx.setColour("red")).toBeNull();
    expect(r.svc.engine.claimedChannels("perform", 1)).toEqual(expect.arrayContaining([1, 2, 3]));
    r.lx.setManualOverride(false);
    expect(r.lx.lookOf("par1")).toBeNull();
    expect(r.svc.engine.claimedChannels("perform", 1)).not.toContain(1);
  });

  it("unrelated fixtures stay available while another is owned", () => {
    r.lx.selectAll();
    expect(r.lx.setColour("blue")).toBeNull();
    expect(r.lx.lookOf("par2")?.colour).toEqual({ r: 0, g: 0, b: 1 });
    expect(r.lx.lookOf("par1")).toBeNull();
  });
});

describe("existing effects", () => {
  it("toggles sound-to-light and its parts; refuses with nothing under sound control", () => {
    expect(r.lx.effect("sound")).toMatch(/No fixtures under sound control/);
    r.svc.setSound({ fixtures: ["par1"] });
    r.lx.effect("sound");
    expect(r.svc.getConfig().sound.enabled).toBe(true);
    r.lx.effect("static");
    expect(r.svc.getConfig().sound.enabled).toBe(false);
    r.lx.effect("intensityDown");
    expect(r.svc.getConfig().sound.brightness).toBe(0.9);
  });

  it("strobe is refused while rapid flashing is disabled; scenes can't bring it back", () => {
    r.svc.setSafety({ noRapidFlashing: true });
    expect(r.lx.effect("strobe", true)).toMatch(/rapid flashing is disabled/);
    r.h.bus.send("lighting.strobe");
    expect(r.svc.sound.manualStrobe).toBe(false);
  });

  it("effects can't be previewed", () => {
    r.lx.setPreview(true);
    expect(r.lx.effect("beatFlash")).toMatch(/can't be previewed/);
  });
});

describe("blackout", () => {
  beforeEach(() => {
    r.lx.selectAll();
    r.lx.setColour("white");
    r.lx.setLevel(1);
  });

  it("immediate; scenes, effects and queued actions can't bypass it; release restores the exact look", () => {
    r.h.bus.send("lighting.blackout.on");
    expect([...r.svc.engine.compute(1)].every((v) => v === 0)).toBe(true);
    r.lx.saveScene({ id: "s", slot: 1, name: "Red", category: "Peak", colour: "#ff0000", kind: "full", looks: { par1: { colour: "#ff0000", dimmer: 1 } }, fadeMs: 0 });
    r.lx.launchScene(1);
    r.svc.setDesk(1, 40, 255);
    expect([...r.svc.engine.compute(1)].every((v) => v === 0)).toBe(true);
    r.h.bus.send("lighting.blackout.off");
    expect(r.out(1)).toBe(255);
    expect(r.out(40)).toBe(255);
  });

  it("stays on across Launchpad profile changes, disconnects and reconnection; never touches the music", () => {
    r.h.bus.send("deck1.play");
    const decks = JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.rate]));
    const mixer = JSON.stringify(r.h.engine.getState().mixer);
    r.lx.control("blackout.on");
    r.lp.selectProfile("lighting-performance");
    r.lp.selectProfile("dj-performance");
    r.lp.releaseAll("hardware");
    const again = r.makeLaunchpad();
    expect(again).toBeTruthy();
    expect(r.lx.isBlackout()).toBe(true);
    expect(JSON.stringify(r.h.engine.getState().decks.map((d) => [d.playing, d.rate]))).toBe(decks);
    expect(JSON.stringify(r.h.engine.getState().mixer)).toBe(mixer);
  });
});

describe("freeze", () => {
  it("holds the look; blackout still wins; unfreezing shows the latest look", () => {
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    r.h.bus.send("lighting.freeze");
    r.lx.setLevel(0.2);
    expect(r.out(40)).toBe(255);
    r.lx.control("blackout.on");
    expect(r.out(40)).toBe(0);
    r.lx.control("blackout.off");
    r.h.bus.send("lighting.freeze");
    expect(r.out(40)).toBe(51);
  });
});

describe("preview isolation", () => {
  it("preview changes never reach the engine or the wire; leaving discards them; GO LIVE applies explicitly", () => {
    r.svc.arm();
    r.tick();
    const sent = r.bridge.frames.length;
    r.lx.setPreview(true);
    r.lx.selectAll();
    r.lx.setColour("red");
    r.lx.setLevel(1);
    expect(r.out(1)).toBe(0);
    expect(r.lx.lookOf("par1", "preview")?.colour).toEqual({ r: 1, g: 0, b: 0 });
    r.tick();
    expect(r.bridge.frames.length).toBe(sent); // nothing changed → nothing sent
    r.lx.setPreview(false);
    expect(r.out(1)).toBe(0);
    expect(r.lx.lookOf("par1")).toBeNull();
    expect(r.lx.lastColourId()).toBeNull(); // a discarded preview leaves no "last applied" mark
    r.lx.setPreview(true);
    r.lx.setColour("blue");
    r.lx.applyPreview();
    expect(r.out(3)).toBe(255);
    expect(r.lx.isPreview()).toBe(false);
  });

  it("scene preview never touches the fixtures", () => {
    r.lx.saveScene({ id: "s", slot: 1, name: "Red", category: "Peak", colour: "#ff0000", kind: "full", looks: { par1: { colour: "#ff0000" } }, fadeMs: 0 });
    r.lx.previewScene(1);
    expect(r.lx.isPreview()).toBe(true);
    expect(r.out(1)).toBe(0);
    expect(r.lx.activeSceneId()).toBeNull();
  });
});

describe("output arming", () => {
  it("a new setup starts DISARMED: nothing is transmitted until armed", () => {
    expect(r.svc.isArmed()).toBe(false);
    r.lx.selectAll();
    r.lx.setColour("red");
    r.tick();
    expect(r.bridge.frames).toHaveLength(0);
    r.lx.control("output.arm");
    r.tick();
    expect(r.bridge.frames.at(-1)!.data[0]).toBe(255);
  });

  it("disarm (exit behaviour 'blackout') sends one dark frame, then nothing", () => {
    r.svc.arm();
    r.lx.selectAll();
    r.lx.setColour("red");
    r.tick();
    r.lx.control("output.disarm");
    const dark = r.bridge.frames.at(-1)!;
    expect([...dark.data].every((v) => v === 0)).toBe(true);
    const n = r.bridge.frames.length;
    r.lx.setColour("blue");
    r.tick();
    expect(r.bridge.frames.length).toBe(n);
  });

  it("setups saved before Phase L1 keep transmitting at start (migration); profile changes and Launchpad reconnects never arm", async () => {
    const old = await createLightingRig({ stored: { version: 1, universes: [{ universe: 1, output: "artnet", input: "none" }], fixtures: RIG } });
    expect(old.svc.isArmed()).toBe(true);
    expect(old.svc.getConfig().armAtStart).toBe(true);
    expect(old.svc.getConfig().performance.groups).toEqual([]);
    r.lp.selectProfile("lighting-performance");
    r.makeLaunchpad();
    r.lp.releaseAll("hardware");
    expect(r.svc.isArmed()).toBe(false);
  });
});

describe("identification (diagnostics)", () => {
  it("refused until armed; low steady level on that fixture only; blackout refuses; stops after 15 s", () => {
    expect(r.lx.identify("par1")).toMatch(/arm the output/);
    r.svc.arm();
    expect(r.lx.identify("par1")).toBeNull();
    expect(r.out(4)).toBe(51); // 20 % dimmer
    expect(r.out(50)).toBe(0);
    expect(r.out(5)).toBe(0); // no strobe
    expect(r.out(10)).toBe(0); // others untouched
    r.h.timers.advance(16000);
    r.tick();
    expect(r.lx.identifying()).toBeNull();
    expect(r.out(4)).toBe(0);
    r.lx.control("blackout.on");
    expect(r.lx.identify("par1")).toMatch(/Blackout is on/);
  });

  it("entering diagnostics changes nothing on the rig", () => {
    const before = r.svc.engine.compute(1).slice();
    r.lp.selectProfile("lighting-diagnostics");
    r.lp.input("pad:0:0", true, "hardware");
    r.lp.input("pad:0:0", false, "hardware");
    expect(r.lx.selection().fixtures).toEqual(["par1"]);
    expect([...r.svc.engine.compute(1)]).toEqual([...before]);
  });
});

describe("quantised launching (shared scheduler)", () => {
  beforeEach(() => {
    r.h.engine.setBeatGrid(0, grid());
    r.h.bus.send("deck1.master"); // lighting times against the master deck (the shared PerformanceClock rule)
    r.h.bus.send("deck1.play");
    r.h.audio.positions[0] = 10.1;
    r.lx.setSettings({ quantize: "1bar" });
    r.lx.selectFixture("par1");
  });

  it("queues on the master deck's next bar; a second press cancels", () => {
    r.lx.setColour("red", { source: "test" });
    expect(r.lx.queuedAction("light:colour:red")).not.toBeNull();
    expect(r.out(1)).toBe(0);
    r.h.play(2000);
    expect(r.out(1)).toBe(255);
    r.lx.setColour("blue", { source: "test" });
    r.lx.setColour("blue", { source: "test" });
    r.h.play(2500);
    expect(r.out(3)).toBe(0);
  });

  it("no beat grid: refused (not run early) unless 'no grid → now' is on", async () => {
    const q = await createLightingRig();
    q.lx.setSettings({ quantize: "1bar" });
    q.lx.selectFixture("par1");
    expect(q.lx.setColour("red")).toMatch(/No timing source/);
    expect(q.out(1)).toBe(0);
    q.lx.setSettings({ fallbackImmediate: true });
    expect(q.lx.setColour("red")).toBeNull();
    expect(q.out(1)).toBe(255);
  });

  it("a scene deleted before its boundary is rejected; controller disconnect cancels its queued actions", () => {
    r.lx.saveScene({ id: "s", slot: 1, name: "Red", category: "Peak", colour: "#ff0000", kind: "full", looks: { par1: { colour: "#ff0000" } }, fadeMs: 0 });
    r.lx.launchScene(1, { source: "test" });
    r.lx.deleteScene("s");
    r.h.play(2000);
    expect(r.out(1)).toBe(0);
    r.lx.setColour("red", { source: "launchpad", owner: "launchpad:hardware" });
    r.h.scheduler.cancelOwner("launchpad:hardware");
    r.h.play(2500);
    expect(r.out(1)).toBe(0);
  });

  it("a queued change firing during blackout stays dark; disarmed output stays silent", () => {
    r.lx.setColour("red", { source: "test" });
    r.lx.control("blackout.on");
    r.h.play(2000);
    expect(r.lx.lookOf("par1")?.colour).toEqual({ r: 1, g: 0, b: 0 });
    expect(r.out(1)).toBe(0);
    r.tick();
    expect(r.bridge.frames).toHaveLength(0);
  });
});

describe("catalogue actions", () => {
  it("built-in colour / palette ids match the catalogue", () => {
    expect(LIGHTING_COLOUR_IDS.map(([id]) => id)).toEqual(BUILT_IN_COLOURS.map((c) => c.id));
    expect(LIGHTING_PALETTE_IDS.map(([id]) => id)).toEqual(BUILT_IN_PALETTES.map((p) => p.id));
    for (const id of ["lighting.blackout.on", "lighting.scene1", "lighting.group1.dimmer", "lighting.rgb.red", "lighting.colour.red"]) expect(actionCatalog().has(id)).toBe(true);
  });

  it("MIDI-learnable actions reach the same controller (group pads by slot)", () => {
    const g = frontGroup();
    r.h.bus.send("lighting.group1.select");
    expect(r.lx.selection().groups).toEqual([g.id]);
    r.h.bus.send("lighting.colour.blue");
    expect(r.out(3)).toBe(255);
    r.h.bus.send("lighting.group1.dimmer", 0.5);
    expect(r.lx.groupLevel(g.id).value).toBe(0.5);
    r.h.bus.send("lighting.rgb.red", 1);
    expect(r.out(1)).toBe(255);
    r.h.bus.send("lighting.release.all");
    expect(r.out(1)).toBe(0);
  });

  it("the desk layer is untouched by the performance controls", () => {
    r.svc.setDesk(1, 40, 77);
    r.lx.selectAll();
    r.lx.setLevel(1);
    expect(r.svc.engine.getLayerValue(LAYER_DESK, 1, 40)).toBe(77);
  });
});

describe("colour-only takeover of sound-to-light fixtures", () => {
  beforeEach(() => r.svc.setSound({ enabled: true, fixtures: ["par1"] }));
  it("without the option an owned fixture is refused (unchanged)", () => {
    expect(r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0 })).toMatch(/No fixtures/);
    expect(r.svc.engine.claimedChannels("perform", 1)).not.toContain(1);
  });
  it("colourOnly writes R/G/B only: the dimmer (4) and strobe (5) stay unclaimed for sound-to-light", () => {
    expect(r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0, colourOnly: true })).toBeNull();
    const ch = r.svc.engine.claimedChannels("perform", 1);
    expect(ch).toEqual(expect.arrayContaining([1, 2, 3])); expect(ch).not.toContain(4); expect(ch).not.toContain(5);
    expect(r.out(1)).toBe(255);
  });
  it("a dimmer written earlier (before sound took the fixture) is dropped, not left fighting sound-to-light", () => {
    r.svc.setSound({ enabled: false, fixtures: ["par1"] });
    expect(r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0 })).toBeNull();
    expect(r.svc.engine.claimedChannels("perform", 1)).toContain(4);
    r.svc.setSound({ enabled: true, fixtures: ["par1"] });
    expect(r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#00ff00" }, dimmer: 1, fadeMs: 0, colourOnly: true })).toBeNull();
    expect(r.svc.engine.claimedChannels("perform", 1)).not.toContain(4);
  });
  it("releasing hands the fixture fully back to sound-to-light", () => {
    r.lx.automate({ fixtureIds: ["par1"], colours: { par1: "#ff0000" }, dimmer: 1, fadeMs: 0, colourOnly: true });
    r.lx.releaseAutomationFor(["par1"], 0);
    expect(r.svc.engine.claimedChannels("perform", 1)).not.toContain(1);
  });
  it("a fixture with no dimmer of its own cannot be split, so it is refused", () => {
    r.svc.setSound({ enabled: true, fixtures: ["bar1"] });
    expect(r.lx.automate({ fixtureIds: ["bar1"], colours: { bar1: "#ff0000" }, dimmer: 1, fadeMs: 0, colourOnly: true })).toMatch(/No fixtures/);
  });
});
