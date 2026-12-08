/**
 * Launchpad Phase L3: Spectrum Reactive, Stem Reactive, Musical Structure, Intelligent Lighting, Reactive Mixer and
 * Reactive Performance, through the same input() as the hardware and the Virtual Launchpad, on the real lighting
 * engine with fake music ports. Safety: no profile or pad arms output; side button 8 stays blackout.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { deckSnap, fakePorts, music, timingAt, type FakePorts } from "./helpers/musicPorts";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { factoryProfile, PROFILE_IDS, profileCategory } from "../src/controllers/launchpad/profiles";
import { IntelligentLighting } from "../src/lighting/intelligence/IntelligentLighting";
import type { LaunchpadPerformance } from "../src/controllers/launchpad/LaunchpadPerformance";

const L3 = [PROFILE_IDS.spectrumReactive, PROFILE_IDS.stemReactive, PROFILE_IDS.musicalStructure, PROFILE_IDS.intelligentLighting, PROFILE_IDS.reactiveMixer, PROFILE_IDS.reactivePerformance];

let r: LightingRig;
let intel: IntelligentLighting;
let ports: FakePorts;
let lp: LaunchpadPerformance;
const press = (id: string, source: "hardware" | "virtual" = "hardware") => lp.input(id, true, source);
const release = (id: string, source: "hardware" | "virtual" = "hardware") => lp.input(id, false, source);
const tap = (id: string, source: "hardware" | "virtual" = "hardware") => {
  press(id, source);
  release(id, source);
};
const MIXER = topId(TOP.mixer);
const withMixer = (id: string) => {
  press(MIXER);
  tap(id);
  release(MIXER);
};
const led = (id: string) => {
  r.h.frame();
  return lp.getFrame()[id];
};
const step = (seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 40); i++) {
    r.h.timers.advance(25);
    ports.advance(0.025);
    r.tick();
  }
};

beforeEach(async () => {
  r = await createLightingRig();
  ports = fakePorts();
  intel = new IntelligentLighting({ lx: r.lx, host: r.svc, ports, log: r.h.log, now: () => r.h.timers.now() });
  lp = r.makeLaunchpad(intel);
  ports.state.decks[0] = deckSnap({ playing: true });
  ports.state.timing = timingAt(0, 30);
  ports.state.spectra.set("master", music());
  const g1 = r.lx.createGroup("Front", ["par1", "par2"]);
  if (typeof g1 === "string") throw new Error("group");
});

describe("the six profiles", () => {
  it("exist in the Lighting category; side button 8 is the blackout shortcut on every page", () => {
    for (const id of L3) {
      const p = factoryProfile(id)!;
      expect(p).not.toBeNull();
      expect(profileCategory(p)).toBe("lighting");
      for (const b of p.banks) expect(b.side?.[7]).toMatchObject({ action: "lighting.control", params: { control: "blackout.on" }, modifier: { action: "lighting.control", params: { control: "blackout.off" } } });
    }
  });

  it("selecting any of them never arms output, changes the Director mode or enables mappings", () => {
    for (const id of L3) {
      lp.selectProfile(id);
      step(0.1);
    }
    expect(r.svc.isArmed()).toBe(false);
    expect(intel.config.director.mode).toBe("manual");
    expect(intel.config.reactiveOn).toBe(false);
  });

  it("no pad press on any page arms output (plain presses everywhere)", () => {
    for (const id of L3) {
      lp.selectProfile(id);
      for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) tap(padId(row, col));
      for (let s = 0; s < 7; s++) tap(sideId(s));
    }
    step(0.2);
    expect(r.svc.isArmed()).toBe(false);
  });
});

describe("Spectrum Reactive", () => {
  beforeEach(() => lp.selectProfile(PROFILE_IDS.spectrumReactive));

  it("band pad selects; Mixer + band pad adds the mapping on the selection and switches reactive on", () => {
    tap(padId(0, 0));
    expect(intel.draft.band).toBe("sub");
    tap(padId(2, 2)); // hue
    expect(intel.draft.target).toBe("hue");
    withMixer(padId(0, 1)); // bass + add
    const m = intel.mappings()[0];
    expect(m).toMatchObject({ source: { kind: "band", id: "bass" }, target: "hue", groups: ["all"] });
    expect(intel.config.reactiveOn).toBe(true);
    // Pressing again toggles that mapping off.
    withMixer(padId(0, 1));
    expect(intel.mapping(m.id)!.enabled).toBe(false);
  });

  it("source row; REACT pad; LEDs show selection and active mappings", () => {
    tap(padId(6, 1)); // deck A
    expect(intel.config.source).toBe("deck0");
    expect(led(padId(6, 1)).mode).toBe("static");
    tap(padId(7, 0));
    expect(intel.config.reactiveOn).toBe(true);
    withMixer(padId(7, 0)); // Mixer: off
    expect(intel.config.reactiveOn).toBe(false);
    withMixer(padId(0, 1));
    step(0.5);
    expect(led(padId(0, 1)).mode).toBe("pulse");
  });

  it("side 8 is blackout: a plain press switches it on, Mixer + press releases it", () => {
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    withMixer(sideId(7));
    expect(r.lx.isBlackout()).toBe(false);
  });
});

describe("Reactive Mixer", () => {
  beforeEach(() => lp.selectProfile(PROFILE_IDS.reactiveMixer));

  it("dark and inert without a focused mapping", () => {
    expect(led(padId(7, 0)).colour).toBe("#000000");
    tap(padId(0, 0));
    expect(intel.mappings().length).toBe(0);
  });

  it("faders set the focused mapping; the reactive master never changes the mappings", () => {
    const m = intel.createMapping({ sensitivity: 0.5 });
    tap(padId(0, 0)); // top of column 1 = sensitivity max
    expect(intel.mapping(m.id)!.sensitivity).toBe(1);
    tap(padId(7, 1)); // bottom of intensity
    expect(intel.mapping(m.id)!.depth).toBe(0);
    const before = JSON.stringify(intel.mapping(m.id));
    tap(padId(4, 7)); // reactive master
    expect(intel.config.masterAmount).toBeLessThan(1);
    expect(JSON.stringify(intel.mapping(m.id))).toBe(before);
    // Fine: Mixer + pad = a small step.
    const s0 = intel.mapping(m.id)!.sensitivity;
    withMixer(padId(7, 0));
    expect(intel.mapping(m.id)!.sensitivity).toBeLessThan(s0);
    expect(intel.mapping(m.id)!.sensitivity).toBeGreaterThan(0.9);
  });

  it("side: focus, on / off (Mixer: remove), duplicate", () => {
    const a = intel.createMapping({ name: "A" });
    intel.createMapping({ name: "B" });
    tap(sideId(0));
    expect(intel.focused()!.id).toBe(a.id);
    tap(sideId(2));
    expect(intel.mapping(a.id)!.enabled).toBe(false);
    tap(sideId(4));
    expect(intel.mappings().length).toBe(3);
    withMixer(sideId(2));
    expect(intel.mappings().length).toBe(2);
  });
});

describe("Stem Reactive", () => {
  beforeEach(() => lp.selectProfile(PROFILE_IDS.stemReactive));

  it("latched toggle; Mixer + pad runs only while held; profile change releases a held mapping", () => {
    tap(padId(0, 0)); // drums → group 1 (Front)
    expect(intel.config.mappings.some((m) => m.source.kind === "stem" && m.source.id === "drums")).toBe(true);
    press(MIXER);
    press(padId(1, 7)); // bass → All, held
    expect(intel.mappings().some((m) => m.momentary && m.source.id === "bass")).toBe(true);
    release(padId(1, 7));
    release(MIXER);
    expect(intel.mappings().some((m) => m.momentary)).toBe(false);
    press(MIXER);
    press(padId(2, 7));
    expect(intel.mappings().some((m) => m.momentary)).toBe(true);
    lp.selectProfile(PROFILE_IDS.spectrumReactive);
    expect(intel.mappings().some((m) => m.momentary)).toBe(false);
  });

  it("stem readiness feedback: not prepared = dim (not off); preparing = amber flashing; PREP uses the existing stem service", () => {
    step(0.2);
    expect(led(padId(0, 7)).colour).not.toBe("#000000");
    ports.state.decks[0] = deckSnap({ playing: true, stemReadiness: "preparing" });
    step(0.2);
    expect(led(padId(0, 7)).mode).toBe("flash");
    tap(padId(7, 1));
    expect(ports.state.prepared).toEqual([0]);
  });
});

describe("Intelligent Lighting and Musical Structure", () => {
  it("mode pads (hardware and virtual alike) never arm output or clear blackout", () => {
    lp.selectProfile(PROFILE_IDS.intelligentLighting);
    tap(sideId(7));
    tap(padId(7, 3), "virtual");
    expect(intel.config.director.mode).toBe("automatic");
    tap(padId(7, 1), "hardware");
    expect(intel.config.director.mode).toBe("suggest");
    step(2);
    expect(r.lx.isBlackout()).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
    tap(padId(0, 2));
    expect(intel.config.director.style).toBe(intel.styles()[2].id);
    tap(padId(6, 4)); // movement permission (automatic set)
    expect(intel.config.director.automatic.movement).toBe(true);
  });

  it("section, scene assign, timing, apply", () => {
    lp.selectProfile(PROFILE_IDS.musicalStructure);
    r.lx.selectAll();
    r.lx.setColour("blue");
    r.lx.captureScene(1, { name: "Blue" });
    tap(padId(0, 3)); // build
    expect(intel.selectedSection).toBe("build");
    tap(padId(1, 0)); // scene 1 → build
    expect(intel.sectionLook("build")?.scene).toBe(r.lx.sceneBySlot(1)!.id);
    tap(padId(4, 3)); // phrase
    expect(intel.sectionLook("build")?.timing).toBe("phrase");
    tap(padId(4, 5)); // APPLY
    expect(r.lx.isAutomated("par1")).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
  });
});
