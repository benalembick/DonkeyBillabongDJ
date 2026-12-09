/**
 * Phase 2C mixer engine: native channel pan (maths, engine state, DSP wiring and smoothing), the shared
 * mixer channel registry over the real DJEngine (volume, EQ, filter, mute, PFL, master protection, studio
 * channels), Auto DJ ownership, FX unit reset/ownership and DDJ-SB soft-takeover coexistence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness, type Harness } from "./helpers/launchpadHarness";
import { describePanKnob, faderToGain, panGains, stepPan, stepVolume } from "../src/core/engine/mixerMath";
import { SoftTakeover } from "../src/controllers/softTakeover";
import { FakeAudioContext, FakeWorkletNode, downstream, type FakeNode } from "./helpers/fakeAudioContext";

let h: Harness;
const ch = (d: number) => h.engine.getState().mixer.channels[d];

beforeEach(async () => {
  h = await createHarness({ loadDecks: 2 });
});

describe("pan law (stereo balance)", () => {
  it("centre is exactly unity on both sides (stereo image and level untouched)", () => {
    expect(panGains(0.5)).toEqual([1, 1]);
    expect(panGains(0.51)).toEqual([1, 1]); // ±2 % centre detent, like the EQ knobs
  });

  it("full left / full right silence the other side; the near side stays at unity", () => {
    expect(panGains(0)).toEqual([1, 0]);
    expect(panGains(1)).toEqual([0, 1]);
  });

  it("never adds gain anywhere in its travel (no clipping that wasn't there) and is monotonic", () => {
    let prevR = -1;
    for (let i = 0; i <= 100; i++) {
      const [l, r] = panGains(i / 100);
      expect(l).toBeLessThanOrEqual(1);
      expect(r).toBeLessThanOrEqual(1);
      expect(Math.max(l, r)).toBe(1);
      expect(r).toBeGreaterThanOrEqual(prevR);
      prevR = r;
    }
  });

  it("halfway is −3 dB on the far side (cosine law)", () => {
    const [l] = panGains(0.75);
    expect(20 * Math.log10(l)).toBeCloseTo(-3.01, 1);
  });

  it("mono material (L = R) moves across the field without phase effects: outputs are plain scalings", () => {
    // Balance never mixes channels: out = (L·gL, R·gR). For L = R = 1, the outputs are just the gains.
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      const [l, r] = panGains(v);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(r).toBeGreaterThanOrEqual(0);
    }
  });

  it("readout and stepping", () => {
    expect(describePanKnob(0.5)).toBe("Centre");
    expect(describePanKnob(0)).toBe("100% left (right silent)");
    expect(describePanKnob(0.75)).toBe("50% right");
    expect(stepPan(0.5, 1)).toBeCloseTo(4 / 6, 12); // the same positions as the virtual fader's pads
    expect(stepPan(0.5625, -1)).toBe(0.5); // crossing the centre lands on it
    expect(stepPan(0.45, 1)).toBe(0.5);
    expect(stepPan(1, 1)).toBe(1);
    expect(stepPan(0, -1)).toBe(0);
  });
});

describe("channel pan in the engine", () => {
  it("is part of the channel state, starts centred and reaches the DSP as balance gains", () => {
    expect(ch(0).pan).toBe(0.5);
    expect(h.audio.channels[0].panL).toBe(1);
    h.bus.send("mixer.channel1.pan", 0);
    expect(ch(0).pan).toBe(0);
    expect([h.audio.channels[0].panL, h.audio.channels[0].panR]).toEqual([1, 0]);
    h.bus.send("mixer.channel1.pan.reset");
    expect([h.audio.channels[0].panL, h.audio.channels[0].panR]).toEqual([1, 1]);
  });

  it("is independent per channel and leaves volume, EQ and PFL alone", () => {
    const before = { ...ch(1) };
    h.bus.send("mixer.channel1.pan", 1);
    expect(ch(1)).toEqual(before);
    expect(h.audio.channels[0].outputGain).toBe(h.audio.channels[1].outputGain);
    expect(h.audio.channels[0].pfl).toBe(false);
  });

  it("pan buttons step between the virtual fader's positions and land on the centre", () => {
    h.bus.send("mixer.channel1.pan.right");
    expect(ch(0).pan).toBeCloseTo(4 / 6, 12);
    h.bus.send("mixer.channel1.pan.left");
    expect(ch(0).pan).toBe(0.5);
  });

  it("soft takeover can read it (DDJ-SB / MIDI Learn pickup)", () => {
    h.bus.send("mixer.channel2.pan", 0.25);
    expect(h.engine.getActionValue("mixer.channel2.pan")).toBe(0.25);
  });

  it("manual mashup setups saved before pan existed restore centred", () => {
    h.bus.send("mixer.channel1.pan", 0);
    const setup = h.engine.captureManualMashupSetup();
    for (const c of setup.channels) delete (c as { pan?: number }).pan;
    h.engine.restoreManualMashupSetup(setup);
    expect(ch(0).pan).toBe(0.5);
  });
});

describe("pan in the Web Audio graph", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", class extends FakeWorkletNode {
      constructor(ctx: FakeAudioContext, name: string) {
        super(ctx, name);
      }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function engine() {
    const { WebAudioEngine } = await import("../src/audio/WebAudioEngine");
    const audio = new WebAudioEngine(2);
    await audio.start();
    return { audio, ctx: FakeAudioContext.last! };
  }

  it("post-fader balance: post → splitter → L/R gains → merger → fader; PFL taken before it; mono up-mixed", async () => {
    const { ctx } = await engine();
    const worklets = ctx.nodes.filter((n) => n.kind === "worklet");
    // Two deck processors plus the post-master recording tap. The tap is not in the cue graph.
    expect(worklets).toHaveLength(3);
    const splitters = ctx.nodes.filter((n) => n.kind === "splitter");
    // One balance splitter per deck feeds two gains that meet in a merger.
    const balance = splitters.filter((s) => s.out.length === 2 && s.out.every((c) => c.to.kind === "gain" && c.to.out[0]?.to.kind === "merger"));
    expect(balance).toHaveLength(2);
    for (const s of balance) {
      expect(s.out.map((c) => c.output).sort()).toEqual([0, 1]); // left → one gain, right → the other
      const post = ctx.nodes.find((n) => n.out.some((c) => c.to === s))!;
      expect(post.channelCount).toBe(2);
      expect(post.channelCountMode).toBe("explicit"); // a mono source plays on both sides first
      // The PFL send branches from the same node, so the cue never follows the pan.
      expect(post.out.length).toBe(2);
      const merger = s.out[0].to.out[0].to;
      expect(merger.out[0].to.kind).toBe("gain"); // the channel fader
    }
  });

  it("pan changes are smoothed with the same short ramp as every mixer parameter", async () => {
    const { audio, ctx } = await engine();
    audio.setChannel(0, { trimGain: 1, eqLowDb: 0, eqMidDb: 0, eqHighDb: 0, filter: { lowpassHz: 20000, highpassHz: 10 }, outputGain: 1, pfl: false, panL: 1, panR: 0.5 });
    const balance = ctx.nodes.find((n) => n.kind === "splitter" && n.out.length === 2 && n.out[0].to.out[0]?.to.kind === "merger")!;
    const [gl, gr] = balance.out.sort((a, b) => a.output - b.output).map((c) => c.to);
    expect(gr.gain.calls.at(-1)).toMatchObject({ fn: "setTargetAtTime", value: 0.5, tc: 0.008 });
    expect(gl.gain.calls.at(-1)).toMatchObject({ fn: "setTargetAtTime", value: 1, tc: 0.008 });
  });

  it("studio returns: each tag sums at unity into the master with its own meter", async () => {
    const { audio, ctx } = await engine();
    const studio = await audio.createProductionOutput();
    const looper = await audio.createProductionOutput("looper");
    const again = await audio.createProductionOutput("looper");
    const sumOf = (input: unknown) => (input as FakeNode).out[0].to;
    expect(sumOf(looper.input)).toBe(sumOf(again.input)); // one shared looper bus
    expect(sumOf(studio.input)).not.toBe(sumOf(looper.input));
    for (const sum of [sumOf(studio.input), sumOf(looper.input)]) {
      expect(sum.gain.value).toBe(1);
      expect(sum.out.map((c) => c.to.kind).sort()).toEqual(["analyser", "gain"]);
      (sum.out.find((c) => c.to.kind === "analyser")!.to as FakeNode).level = 0.5;
    }
    expect(audio.getLevels().buses).toEqual({ studio: 0.5, looper: 0.5 });
    // Master gain is downstream of both.
    expect(downstream(sumOf(studio.input)).some((n) => n.kind === "waveshaper")).toBe(true);
    expect(ctx.nodes.length).toBeGreaterThan(0);
  });
});

describe("mixer channel registry over the real engine", () => {
  it("lists the real channels with honest capabilities", () => {
    const ids = h.mixer.channels().map((c) => c.id);
    expect(ids.slice(0, 7)).toEqual(["deck1", "deck2", "deck3", "deck4", "master", "headphones", "crossfader"]);
    expect(ids).toEqual(expect.arrayContaining(["sampler", "looper", "vocal", "looper.track1"]));
    const deck = h.mixer.channel("deck1")!;
    expect(Object.keys(deck.params).sort()).toEqual(["eq.high", "eq.low", "eq.mid", "filter", "gain", "pan", "volume"]);
    expect(deck.toggles).not.toContain("solo"); // the DJ mixer has no channel solo
    expect(h.mixer.channel("master")!.toggles).toEqual([]); // never muted or soloed
    expect(Object.keys(h.mixer.channel("sampler")!.params)).toEqual(["volume"]);
    expect(h.mixer.channel("sampler")!.note).toMatch(/one output/);
  });

  it("volume, trim, EQ, filter and pan go through the same bus actions as the DDJ-SB", () => {
    const seen: string[] = [];
    h.bus.on("dispatched", (c) => seen.push(c.action));
    expect(h.mixer.set("deck1", "volume", 0.5)).toBeNull();
    expect(h.mixer.set("deck1", "eq.low", 0)).toBeNull();
    expect(h.mixer.set("deck1", "filter", 0.2)).toBeNull();
    expect(h.mixer.set("deck1", "pan", 0.3)).toBeNull();
    expect(seen).toEqual(["mixer.channel1.volume", "mixer.channel1.eq.low", "mixer.channel1.filter", "mixer.channel1.pan"]);
    expect(ch(0)).toMatchObject({ volume: 0.5, eqLow: 0, filter: 0.2, pan: 0.3 });
  });

  it("EQ reset, band reset, kills and mute", () => {
    h.mixer.set("deck2", "eq.high", 0.9);
    h.mixer.toggle("deck2", "kill.low");
    h.mixer.toggle("deck2", "mute");
    expect(ch(1)).toMatchObject({ killLow: true, mute: true });
    expect(h.mixer.reset("deck2", "eq.high")).toBeNull();
    expect(ch(1).eqHigh).toBe(0.5);
    expect(ch(1).killLow).toBe(true);
    h.mixer.reset("deck2", "eq");
    expect(ch(1)).toMatchObject({ eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, killHigh: false, killMid: false, killLow: false });
  });

  it("'channel sound to neutral' resets EQ, filter and pan but never volume or mute", () => {
    h.mixer.set("deck1", "volume", 0.3);
    h.mixer.toggle("deck1", "mute");
    h.mixer.set("deck1", "pan", 0);
    h.mixer.set("deck1", "filter", 0.9);
    h.mixer.reset("deck1", "all");
    expect(ch(0)).toMatchObject({ volume: 0.3, mute: true, pan: 0.5, filter: 0.5 });
  });

  it("PFL only with 4-output routing; the master output is never used instead", () => {
    expect(h.mixer.toggle("deck1", "pfl")).toMatch(/4-output/);
    expect(ch(0).pfl).toBe(false);
    expect(h.mixer.state("headphones")!.unavailable).toMatch(/never used instead/);
    h.audio.routing = "quad";
    expect(h.mixer.toggle("deck1", "pfl")).toBeNull();
    expect(ch(0).pfl).toBe(true);
    expect(h.mixer.state("headphones")!.unavailable).toBeNull();
  });

  it("master gain protection: no channel or master goes above unity from the registry", () => {
    h.mixer.set("master", "volume", 7);
    expect(h.engine.getState().mixer.masterLevel).toBe(1);
    expect(faderToGain(h.engine.getState().mixer.masterLevel)).toBe(1);
    h.mixer.set("sampler", "volume", 1.4);
    expect(h.studios.padVolume).toBe(1);
    h.mixer.set("looper", "volume", 3);
    expect(h.studios.looperOutput.level).toBe(1);
  });

  it("decks C/D are unavailable in 2 DECK mode", () => {
    expect(h.mixer.set("deck3", "volume", 0)).toMatch(/2 DECK/);
    expect(ch(2).volume).toBe(1);
    h.workspace.setDeckMode(4);
    expect(h.mixer.set("deck3", "volume", 0)).toBeNull();
  });

  it("studio channels: Looper output and tracks, Sampler pad volume, Vocal monitor (never switched ON)", () => {
    expect(h.mixer.toggle("looper", "mute")).toBeNull();
    expect(h.studios.looperOutput.muted).toBe(true);
    expect(h.mixer.set("looper.track2", "volume", 1)).toBeNull();
    expect(h.studios.tracks[1].volume).toBe(1);
    expect(h.mixer.toggle("looper.track1", "solo")).toBeNull();
    expect(h.studios.tracks[0].solo).toBe(true);
    expect(h.mixer.state("looper.track5")!.unavailable).toMatch(/No loop track/);
    // Vocal: unavailable without an input; monitoring can be switched off, never on.
    expect(h.mixer.set("vocal", "volume", 0.5)).toMatch(/microphone/);
    h.studios.vocal = { ...h.studios.vocal, input: { open: true } };
    expect(h.mixer.toggle("vocal", "mute")).toMatch(/switch it on in Vocal Studio/);
    expect(h.studios.vocal.settings.monitor).toBe(false);
    h.studios.vocal = { ...h.studios.vocal, settings: { monitor: true, monitorLevel: 0.8 } };
    expect(h.mixer.toggle("vocal", "mute")).toBeNull();
    expect(h.studios.vocal.settings.monitor).toBe(false);
    h.bus.send("mixer.vocal.monitor.off");
    expect(h.studios.vocal.settings.monitor).toBe(false);
  });

  it("catalogue actions reach the studio channels (MIDI Learn / keyboard)", () => {
    h.bus.send("mixer.sampler.volume", 0.25);
    expect(h.studios.padVolume).toBe(0.25);
    h.bus.send("mixer.looper.mute");
    expect(h.studios.looperOutput.muted).toBe(true);
  });

  it("levels come from the existing meters: decks post-fader, master, studio returns, Vocal input", () => {
    h.audio.levels = { channels: [0.5, 0.25, 0, 0], master: 0.75, buses: { studio: 0.1, looper: 0.2 } };
    expect(h.mixer.level("deck1")).toBe(0.5);
    expect(h.mixer.level("master")).toBe(0.75);
    expect(h.mixer.level("sampler")).toBe(0.1);
    expect(h.mixer.level("looper")).toBe(0.2);
    expect(h.mixer.level("vocal")).toBeNull(); // no input
  });
});

describe("Auto DJ ownership", () => {
  beforeEach(() => {
    h.autoDj.transitioning = true;
  });

  it("the crossfader is refused while Auto DJ moves it (no override)", () => {
    expect(h.mixer.set("crossfader", "position", 0)).toMatch(/Auto DJ is moving the crossfader/);
    expect(h.mixer.set("crossfader", "position", 0, { override: true })).toMatch(/Auto DJ/);
    expect(h.engine.getState().mixer.crossfader).toBe(0.5);
  });

  it("Auto EQ bands need an explicit override; it uses the existing takeover", () => {
    expect(h.mixer.set("deck1", "eq.low", 0)).toMatch(/hold the Mixer modifier/);
    expect(ch(0).eqLow).toBe(0.5);
    expect(h.mixer.set("deck1", "eq.low", 0, { override: true })).toBeNull();
    expect(ch(0).eqLow).toBe(0);
    expect(h.engine.getState().autoEq[0].lowActive).toBe(false); // taken over for this transition
    expect(h.mixer.state("deck1")!.owners["eq.low"]).toBeUndefined();
  });

  it("controls outside the transition stay free: volume, pan, filter on A/B; everything on C/D", () => {
    h.workspace.setDeckMode(4);
    expect(h.mixer.set("deck1", "pan", 0.2)).toBeNull();
    expect(h.mixer.set("deck1", "filter", 0.2)).toBeNull();
    expect(h.mixer.set("deck1", "volume", 0.9)).toBeNull();
    expect(h.mixer.set("deck3", "eq.low", 0)).toBeNull();
  });
});

describe("FX units", () => {
  it("reset releases performance effects first (borrowed slot restored), then all off at defaults", () => {
    const fx = () => h.engine.getState().fx[0];
    const before = fx().slots.map((s) => s.type);
    expect(before).not.toContain("gate");
    expect(h.bus.send("deck1.fx.gate", 1)).toBe(true); // held: no slot holds a gate, so one is borrowed
    expect(fx().slots.map((s) => s.type)).toContain("gate");
    expect(fx().slots.some((s) => s.on)).toBe(true);
    h.bus.send("fx.unit1.slot1.param", 0.9);
    h.bus.send("fx.unit1.mix", 0.9);
    h.bus.send("fx.unit1.reset");
    expect(fx().slots.map((s) => s.type)).toEqual(before);
    expect(fx().slots.every((s) => !s.on && s.param === 0.5)).toBe(true);
    expect(fx().mix).toBe(0.5);
  });
});

describe("DDJ-SB coexistence (soft takeover)", () => {
  it("a Launchpad volume change makes the DDJ-SB fader wait for pickup instead of jumping", () => {
    const t = new SoftTakeover((k) => h.engine.getActionValue(k));
    t.prime(["mixer.channel1.volume"]);
    expect(t.process("mixer.channel1.volume", "fader", 1)).toBe(1); // DDJ fader at the top, in sync
    t.commit("mixer.channel1.volume");
    h.mixer.set("deck1", "volume", 0.3); // Launchpad pad
    expect(t.process("mixer.channel1.volume", "fader", 0.99)).toBeNull(); // no jump back up
    expect(ch(0).volume).toBe(0.3);
  });

  it("the volume step buttons use the 8-step scale and never exceed unity", () => {
    expect(stepVolume(1, 1)).toBe(1);
    h.bus.send("mixer.channel1.volume.down");
    expect(20 * Math.log10(faderToGain(ch(0).volume))).toBeCloseTo(-3, 5);
    h.bus.send("mixer.channel1.volume.up");
    expect(ch(0).volume).toBe(1);
  });
});
