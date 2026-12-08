/**
 * Phase L3 integration: the real LightingService + LightingPerformance + IntelligentLighting with fake music ports
 * (synthetic spectra, scripted decks). Checks mappings on real fixtures, overrides, blackout / preview / arming
 * safety, the Director's modes, the stopped-playback behaviour and track metadata. No hardware involved.
 */
import { describe, expect, it } from "vitest";
import { IntelligentLighting } from "../src/lighting/intelligence/IntelligentLighting";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { deckSnap, envelopes, fakePorts, music, silence, timingAt, type FakePorts } from "./helpers/musicPorts";
import { ALL_GROUP } from "../src/lighting/performance/LightingPerformance";

interface IntelRig extends LightingRig {
  ports: FakePorts;
  intel: IntelligentLighting;
  /** Advance `seconds` at 40 Hz (timers, decks, lighting tick). */
  step(seconds: number): void;
}

async function createIntelRig(opts: { stored?: unknown } = {}): Promise<IntelRig> {
  const rig = await createLightingRig(opts);
  const ports = fakePorts();
  const intel = new IntelligentLighting({ lx: rig.lx, host: rig.svc, ports, log: rig.h.log, now: () => rig.h.timers.now() });
  const step = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 40); i++) {
      rig.h.timers.advance(25);
      ports.advance(0.025);
      rig.tick();
    }
  };
  return { ...rig, ports, intel, step };
}

const playing = (r: IntelRig, spectrum = music(0, -8)) => {
  r.ports.state.decks[0] = deckSnap({ playing: true });
  r.ports.state.timing = timingAt(0, 30);
  r.ports.state.spectra.set("master", spectrum);
};
const DIM = 40; // generic dimmer at address 40

describe("reactive mappings on real fixtures", () => {
  it("nothing reactive runs at start-up, whatever was saved", async () => {
    const first = await createIntelRig();
    first.intel.update({ reactiveOn: true });
    first.intel.setMode("automatic");
    await new Promise((res) => setTimeout(res, 350)); // the lighting setup is saved shortly after a change
    const saved = first.bridge.saved;
    expect((saved as { performance: { intelligence: { reactiveOn: boolean } } }).performance.intelligence.reactiveOn).toBe(true);
    const again = await createIntelRig({ stored: saved });
    expect(again.intel.config.reactiveOn).toBe(false);
    expect(again.intel.config.director.mode).toBe("manual");
    expect(again.svc.isArmed()).toBe(false);
  });

  it("bass → brightness follows the music; output is never armed by it", async () => {
    const r = await createIntelRig();
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    r.step(0.2);
    expect(r.out(DIM)).toBe(255);
    playing(r, silence());
    r.intel.createMapping({ source: { kind: "band", id: "bass", audio: null }, target: "dimmer", groups: [], fixtures: ["dim1"], outMin: 0.2, attackMs: 0, releaseMs: 0 });
    r.intel.setReactive(true);
    r.step(2);
    expect(r.out(DIM)).toBeLessThan(80);
    r.ports.state.spectra.set("master", music(0, -8));
    r.step(2);
    expect(r.out(DIM)).toBeGreaterThan(180);
    expect(r.svc.isArmed()).toBe(false);
    // Off again: back to the static level.
    r.intel.setReactive(false);
    r.step(0.5);
    expect(r.out(DIM)).toBe(255);
  });

  it("a manual change overrides that parameter until released; blackout always wins", async () => {
    const r = await createIntelRig();
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    playing(r, silence());
    r.intel.createMapping({ source: { kind: "band", id: "bass", audio: null }, target: "dimmer", groups: [], fixtures: ["dim1"], outMin: 0.1, attackMs: 0, releaseMs: 0 });
    r.intel.setReactive(true);
    r.step(1);
    expect(r.out(DIM)).toBeLessThan(60);
    r.lx.setLevel(0.5); // manual, while automation is active → dimmer override on dim1
    r.step(0.5);
    expect(r.lx.hasOverride("dim1", "dimmer")).toBe(true);
    expect(Math.abs(r.out(DIM) - 128)).toBeLessThanOrEqual(1);
    expect(r.intel.ownership("dim1").join(" ")).toMatch(/Manual override: dimmer/);
    r.lx.releaseOverrides(["dim1"]);
    r.step(0.5);
    expect(r.out(DIM)).toBeLessThan(40);
    r.lx.control("blackout.on");
    r.ports.state.spectra.set("master", music(0, -8));
    r.step(1);
    expect(r.out(DIM)).toBe(0);
  });

  it("preview-only mappings never reach the fixtures", async () => {
    const r = await createIntelRig();
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    playing(r, silence());
    const m = r.intel.createMapping({ target: "dimmer", groups: [], fixtures: ["dim1"], outMin: 0, attackMs: 0, releaseMs: 0, previewOnly: true });
    r.intel.setReactive(true);
    r.lx.control("preview");
    r.step(1);
    expect(r.lx.isPreview()).toBe(true);
    expect(r.out(DIM)).toBe(255);
    expect(r.lx.resolvedLook("dim1", "preview")?.dimmer ?? 1).toBeLessThan(0.2);
    expect(m.previewOnly).toBe(true);
  });

  it("stem mappings: held = momentary, released with the pad / owner", async () => {
    const r = await createIntelRig();
    playing(r);
    r.ports.state.decks[0] = deckSnap({ playing: true, stemsEnabled: true, stemReadiness: "ready", stemsAtPlayhead: true });
    r.ports.state.envelopes[0] = envelopes(() => 0.7);
    r.intel.setReactive(true);
    expect(r.intel.stemPad("drums", ALL_GROUP, { hold: true, owner: "launchpad:hardware" })).toBeNull();
    expect(r.intel.mappings().some((m) => m.momentary && m.owner === "launchpad:hardware")).toBe(true);
    // Momentary mappings are never saved.
    expect(r.intel.config.mappings.some((m) => m.momentary)).toBe(false);
    r.intel.releaseOwner("launchpad:hardware");
    expect(r.intel.mappings().some((m) => m.momentary)).toBe(false);
  });

  it("presets add mappings to the selection without enabling output", async () => {
    const r = await createIntelRig();
    r.lx.clearSelection();
    expect(r.intel.applyPreset(r.intel.presets()[0].id)).toMatch(/Select/);
    expect(r.intel.applyPreset("nope")).toMatch(/no longer exists/);
    r.lx.selectAll();
    const before = r.intel.config.mappings.length;
    const id = r.intel.presets()[0].id;
    expect(r.intel.applyPreset(id)).toBeNull();
    expect(r.intel.config.mappings.length).toBeGreaterThan(before);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("import / export round-trips presets and styles, rejecting junk", async () => {
    const r = await createIntelRig();
    r.lx.selectAll();
    r.intel.createMapping({ name: "Mine" });
    expect(r.intel.saveFocusedAsPreset("My preset")).toBeNull();
    const text = r.intel.exportPresets();
    const r2 = await createIntelRig();
    expect(r2.intel.importPresets(text).added).toBe(1);
    expect(r2.intel.importPresets("{nope").errors[0]).toMatch(/JSON/);
    const s = r.intel.duplicateStyle("builtin:club", "Club copy");
    expect(typeof s).toBe("object");
    expect(r2.intel.importStyles(r.intel.exportStyles()).added).toBe(1);
    expect(r.intel.saveStyle({ ...r.intel.style("builtin:club") })).toMatch(/Built-in/);
  });
});

describe("Lighting Director", () => {
  it("modes: Manual does nothing; Automatic applies looks without arming, leaving preview or clearing blackout", async () => {
    const r = await createIntelRig();
    playing(r);
    r.step(1);
    expect(r.intel.currentLook()).toBeNull();
    r.lx.control("blackout.on");
    r.intel.setMode("automatic");
    r.step(3);
    expect(r.intel.currentLook()).not.toBeNull();
    expect(r.intel.decisionLog().some((d) => d.applied && /Applied/.test(d.text))).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
    expect(r.lx.isBlackout()).toBe(true);
    for (let i = 1; i <= 120; i++) expect(r.out(i)).toBe(0);
    r.lx.control("blackout.off");
    r.step(2);
    expect([...r.svc.engine.compute(1)].some((v) => v > 0)).toBe(true);
  });

  it("Suggest proposes; accept applies; reject and next give alternatives", async () => {
    const r = await createIntelRig();
    playing(r);
    r.intel.setMode("suggest");
    r.step(2);
    const s = r.intel.suggestion();
    expect(s).not.toBeNull();
    expect(r.lx.isAutomated("par1")).toBe(false);
    expect(r.intel.nextSuggestion()).toBeNull();
    expect(r.intel.suggestion()!.label).not.toBe("");
    expect(r.intel.acceptSuggestion()).toBeNull();
    expect(r.lx.isAutomated("par1")).toBe(true);
    expect(r.intel.rejectSuggestion()).toMatch(/No suggestion/);
  });

  it("Assisted only changes what its permissions allow (colour + effects by default, not brightness)", async () => {
    const r = await createIntelRig();
    r.lx.selectFixture("dim1");
    r.lx.setLevel(0.4);
    playing(r);
    r.intel.setMode("assisted");
    r.step(3);
    expect(Math.abs(r.out(DIM) - 102)).toBeLessThanOrEqual(2);
  });

  it("hold freezes; release stops the Director's effects; changing mode never arms", async () => {
    const r = await createIntelRig();
    playing(r);
    r.intel.setMode("automatic");
    r.step(3);
    r.intel.setHold(true);
    const key = r.intel.currentLook()?.key;
    r.ports.state.spectra.set("master", silence());
    r.step(10);
    expect(r.intel.currentLook()?.key).toBe(key);
    r.intel.setHold(false);
    r.intel.releaseAutomation();
    expect(r.lx.directorEffects().length).toBe(0);
    for (const m of ["manual", "suggest", "assisted", "automatic"] as const) r.intel.setMode(m);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("a track can opt out of automation", async () => {
    const r = await createIntelRig();
    playing(r);
    r.ports.state.meta[0] = { automation: false };
    r.intel.setMode("automatic");
    r.step(3);
    expect(r.intel.currentLook()).toBeNull();
    expect(r.lx.isAutomated("par1")).toBe(false);
  });

  it("section looks: assign, apply and confirm a section (saved with the track's preparation data)", async () => {
    const r = await createIntelRig();
    playing(r);
    r.ports.state.sections[0] = [{ kind: "intro", start: 0, end: 60, confidence: 0.7 }];
    r.step(1);
    r.lx.selectAll();
    r.lx.setColour("blue");
    expect(r.lx.captureScene(1, { name: "Blue" })).toBeNull();
    const scene = r.lx.sceneBySlot(1)!;
    r.intel.selectedSection = "verse";
    r.intel.assignSection("verse", { scene: scene.id });
    expect(r.intel.sectionLook("verse")?.scene).toBe(scene.id);
    expect(r.intel.applySectionLook("verse")).toBeNull();
    expect(r.intel.confirmSection("verse")).toBeNull();
    expect(r.ports.state.saved[0].meta.sections?.[0].label).toBe("verse");
    r.step(0.2);
    expect(r.intel.analysis.frame?.structure.current?.source).toBe("user");
    // Assigning the same scene again clears it.
    r.intel.assignSection("verse", { scene: scene.id });
    expect(r.intel.sectionLook("verse")).toBeNull();
  });
});

describe("stopped playback and silence", () => {
  it("default (last tempo) never blacks out; 'blackout' engages and releases only its own blackout", async () => {
    const r = await createIntelRig();
    playing(r);
    r.intel.setMode("automatic");
    r.step(2);
    r.ports.state.decks[0].playing = false;
    r.ports.state.timing = timingAt(0, r.ports.state.decks[0].position, 128, false);
    r.step(4);
    expect(r.intel.isStopped()).toBe(true);
    expect(r.lx.isBlackout()).toBe(false);
    // Blackout behaviour (explicit choice).
    r.intel.update({ stopped: { ...r.intel.config.stopped, behaviour: "blackout" } });
    r.ports.state.decks[0].playing = true;
    r.step(2);
    expect(r.intel.isStopped()).toBe(false);
    r.ports.state.decks[0].playing = false;
    r.step(4);
    expect(r.lx.isBlackout()).toBe(true);
    r.ports.state.decks[0].playing = true;
    r.step(2);
    expect(r.lx.isBlackout()).toBe(false);
  });

  it("brief silence, loading and device failures don't count as stopped", async () => {
    const r = await createIntelRig();
    playing(r);
    r.intel.setMode("automatic");
    r.step(2);
    r.ports.state.spectra.set("master", silence());
    r.step(1.5); // shorter than the silence grace
    expect(r.intel.isStopped()).toBe(false);
    r.ports.state.issue = "Audio output device lost";
    r.step(5);
    expect(r.intel.analysis.frame?.playback).toBe("device-failure");
    expect(r.intel.isStopped()).toBe(false);
  });

  it("low brightness dims only while stopped", async () => {
    const r = await createIntelRig();
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    playing(r);
    r.intel.update({ stopped: { ...r.intel.config.stopped, behaviour: "low", lowLevel: 0.3, fadeMs: 200 } });
    r.intel.setMode("assisted");
    r.step(2);
    expect(r.out(DIM)).toBe(255);
    r.ports.state.decks[0].playing = false;
    r.step(4);
    expect(Math.abs(r.out(DIM) - 77)).toBeLessThanOrEqual(3);
    r.ports.state.decks[0].playing = true;
    r.step(2);
    expect(r.out(DIM)).toBe(255);
  });
});

describe("catalogue actions (MIDI Learn / keyboard)", () => {
  it("bus actions reach the same controller", async () => {
    const r = await createIntelRig();
    r.intel.registerBusActions(r.h.bus);
    const cmd = (action: string) => r.h.bus.dispatch({ action, value: 1, source: "keyboard" });
    cmd("lighting.reactive.toggle");
    expect(r.intel.config.reactiveOn).toBe(true);
    cmd("lighting.director.mode.suggest");
    expect(r.intel.config.director.mode).toBe("suggest");
    cmd("lighting.director.style3");
    expect(r.intel.config.director.style).toBe(r.intel.styles()[2].id);
    r.lx.clearSelection();
    cmd("lighting.reactive.preset1");
    expect(r.intel.recentMessages()[0]).toMatch(/Select/);
    expect(r.svc.isArmed()).toBe(false);
  });
});

describe("rapid-flashing protection with reactive lighting (transmitted frames, fake bridge)", () => {
  /** Flashes (pairs of opposite swings ≥ 20 %) in the worst 1 s window of a channel's transmitted values. */
  const worstRate = (values: number[]) => {
    const thr = 51;
    let worst = 0;
    for (let s = 0; s + 40 <= values.length; s += 4) {
      let dir = 0;
      let peak = values[s];
      let turns = 0;
      for (const v of values.slice(s, s + 40)) {
        if (dir === 0) {
          if (Math.abs(v - peak) >= thr) (dir = Math.sign(v - peak)), (peak = v);
        } else if ((dir > 0 && v > peak) || (dir < 0 && v < peak)) peak = v;
        else if (Math.abs(v - peak) >= thr) (dir = -dir), (peak = v), turns++;
      }
      worst = Math.max(worst, turns / 2);
    }
    return worst;
  };

  it("a bass mapping pulsing at 8 Hz is limited below 3 flashes a second when rapid flashing is disabled", async () => {
    const r = await createIntelRig();
    r.svc.setSafety({ noRapidFlashing: true });
    r.svc.arm(); // fake bridge only — nothing leaves the test
    r.lx.selectFixture("dim1");
    r.lx.setLevel(1);
    r.ports.state.decks[0] = deckSnap({ playing: true });
    r.ports.state.timing = timingAt(0, 30);
    let k = 0;
    const loud = music(0, -6);
    const quiet = silence();
    r.ports.spectrum = (tap) => (tap === "master" ? (Math.floor(k++ / 2.5) % 2 ? loud : quiet) : null);
    r.intel.createMapping({ target: "dimmer", groups: [], fixtures: ["dim1"], outMin: 0, attackMs: 0, releaseMs: 0, smoothing: 0, sensitivity: 1 });
    r.intel.update({ bands: { ...r.intel.config.bands, attackMs: 0, releaseMs: 0, smoothing: 0 } });
    r.intel.setReactive(true);
    // What the fixture receives on every 40 Hz tick (the bridge only records changed frames: hold the last one).
    const sent: number[] = [];
    let last = 255;
    for (let i = 0; i < 240; i++) {
      const before = r.bridge.frames.length;
      r.step(0.025);
      const fresh = r.bridge.frames.slice(before).filter((f) => f.universe === 1);
      if (fresh.length) last = fresh[fresh.length - 1].data[DIM - 1];
      sent.push(last);
    }
    expect(Math.max(...sent) - Math.min(...sent)).toBeGreaterThan(51); // it does react
    expect(worstRate(sent)).toBeLessThan(3);
  });
});
