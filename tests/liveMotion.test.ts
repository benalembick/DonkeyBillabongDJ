/**
 * Live motions in the engine (reverse, brake, tape, backspin, automatic scratch) and the noise riser:
 * slip landing, refusals, and the scratch driver. Real DJEngine + FakeAudioEngine + manual clock.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { FakeAudioEngine } from "./fakes";
import { track } from "./helpers/launchpadHarness";

let bus: CommandBus;
let audio: FakeAudioEngine;
let engine: DJEngine;
let clock = 0;
const advance = (s: number) => (clock += s * 1000);
const deck = (i: number) => engine.getState().decks[i];
const moves = (d = 0) => audio.calls.filter((c) => c.fn === "scratchMove" && c.deck === d).map((c) => c.args[0] as number);

beforeEach(async () => {
  clock = 0;
  bus = new CommandBus();
  audio = new FakeAudioEngine(4);
  engine = new DJEngine({ bus, audio, log: new EventLog(), deckCount: 4, now: () => clock, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  await engine.loadTrack(0, track("t0", 120));
  engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
  bus.send("deck1.play");
  audio.positions[0] = 10;
});
afterEach(() => { engine.endMotion(0); });

describe("reverse / brake / tape", () => {
  for (const kind of ["reverse", "brake", "tape"] as const) {
    it(`${kind}: held on the worklet, and letting go lands where the track would have been`, () => {
      bus.send(`deck1.motion.${kind}`, 1);
      expect(audio.motion[0]).toBe(kind);
      expect(deck(0).slipping).toBe(true);
      expect(engine.getFeedback(`deck1.motion.${kind}`)).toBe(1);
      advance(3);
      audio.positions[0] = 8; // wherever the effect left the playhead
      bus.send(`deck1.motion.${kind}`, 0);
      expect(audio.motion[0]).toBeNull();
      expect(deck(0).slipping).toBe(false);
      expect(audio.positions[0]).toBeCloseTo(13, 1);
      expect(engine.getFeedback(`deck1.motion.${kind}`)).toBe(0);
    });
  }
  it("one motion per deck at a time: a new one replaces the old", () => {
    bus.send("deck1.motion.brake", 1);
    bus.send("deck1.motion.reverse", 1);
    expect(audio.motion[0]).toBe("reverse");
    expect(engine.getFeedback("deck1.motion.brake")).toBe(0);
  });
  it("is refused on a stopped deck, an empty deck and while Auto DJ owns the deck", () => {
    bus.send("deck1.play"); // toggles to paused
    bus.send("deck1.motion.reverse", 1);
    expect(audio.motion[0]).toBeNull();
    expect(engine.startMotion(2, "brake")).toBe(false);
    bus.send("deck1.play");
    engine.setPerformanceGuard(() => "Auto DJ is mid-transition");
    expect(engine.startMotion(0, "tape")).toBe(false);
  });
  it("the performance exit button ends it", () => {
    bus.send("deck1.motion.tape", 1);
    engine.exitPerformance(0);
    expect(audio.motion[0]).toBeNull();
    expect(deck(0).slipping).toBe(false);
  });
});

describe("backspin and automatic scratch", () => {
  it("spin throws the record backwards, slowing, then ends by itself and lands on the beat", () => {
    bus.send("deck1.motion.spin", 1);
    expect(audio.scratching[0]).toBe(true);
    for (let i = 0; i < 20; i++) { advance(0.025); engine.motionTick(0); }
    const m = moves();
    expect(m.length).toBeGreaterThan(10);
    expect(m.every((x) => x <= 0)).toBe(true);
    expect(Math.abs(m[0])).toBeGreaterThan(Math.abs(m[m.length - 1])); // slowing
    bus.send("deck1.motion.spin", 0); // letting go doesn't cut a backspin short
    expect(audio.scratching[0]).toBe(true);
    for (let i = 0; i < 30; i++) { advance(0.025); engine.motionTick(0); }
    expect(audio.scratching[0]).toBe(false);
    expect(engine.getFeedback("deck1.motion")).toBe(0);
    expect(audio.positions[0]).toBeCloseTo(10 + 1.25 + 0.025 * 0, 0); // the shadow's position (~1.1 s elapsed)
  });
  it("scratch moves the record to and fro around where it started while held", () => {
    bus.send("deck1.motion.scratch", 1);
    for (let i = 0; i < 40; i++) { advance(0.025); engine.motionTick(0); }
    const m = moves();
    expect(m.some((x) => x > 0)).toBe(true);
    expect(m.some((x) => x < 0)).toBe(true);
    const net = m.reduce((a, b) => a + b, 0);
    expect(Math.abs(net)).toBeLessThanOrEqual(0.09 + 1e-9); // never more than the stroke away from the start
    bus.send("deck1.motion.scratch", 0);
    expect(audio.scratching[0]).toBe(false);
    expect(deck(0).slipping).toBe(false);
  });
  it("stops by itself if the deck stops", () => {
    bus.send("deck1.motion.scratch", 1);
    bus.send("deck1.play"); // toggles to paused
    engine.motionTick(0);
    expect(engine.getFeedback("deck1.motion")).toBe(0);
  });
});

describe("noise riser", () => {
  it("sets the master-bus noise level and opens its high-pass as it rises", () => {
    bus.send("performance.noise", 0.2);
    const low = audio.noise;
    bus.send("performance.noise", 1);
    expect(audio.noise.level).toBe(1);
    expect(audio.noise.cutoffHz).toBeGreaterThan(low.cutoffHz * 5);
    bus.send("performance.noise", 0);
    expect(audio.noise.level).toBe(0);
    expect(engine.getNoiseRise()).toBe(0);
  });
});
