/**
 * Phase 2A engine features: beat jump, slip mode, beat rolls, performance FX, the Auto DJ guard and the
 * shared performance timing (src/core/engine/timing.ts). Real DJEngine + FakeAudioEngine + manual clock.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { CommandBus } from "../src/core/commands";
import { DJEngine, type BeatGrid } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { PerformanceClock, deckTiming, quantizeBoundary, msUntil } from "../src/core/engine/timing";
import { FakeAudioEngine } from "./fakes";
import { track } from "./helpers/launchpadHarness";

let bus: CommandBus;
let audio: FakeAudioEngine;
let engine: DJEngine;
let log: EventLog;
let clock = 0;
const advance = (s: number) => (clock += s * 1000);
const deck = (i: number) => engine.getState().decks[i];
const grid = (bpm = 120, firstBeat = 0, extra: Partial<BeatGrid> = {}): BeatGrid => ({ bpm, firstBeat, confidence: 2, source: "analysis", ...extra });
const tap = (action: string) => {
  bus.send(action, 1, "midi");
  bus.send(action, 0, "midi");
};
const warnings = () => log.all().filter((e) => e.level === "warn").map((e) => e.message);

beforeEach(async () => {
  clock = 0;
  bus = new CommandBus();
  audio = new FakeAudioEngine(4);
  log = new EventLog();
  engine = new DJEngine({ bus, audio, log, deckCount: 4, now: () => clock, browser: { moveSelection: () => {}, getSelected: () => null }, loadBytes: async () => new ArrayBuffer(300) });
  for (let i = 0; i < 4; i++) {
    await engine.loadTrack(i, track(`t${i}`, 120));
    engine.setBeatGrid(i, grid());
  }
});

describe("beat jump", () => {
  it("jumps forward and back by whole beats while paused, keeping the phase", () => {
    audio.positions[0] = 10.1;
    tap("deck1.beatjump.forward.4");
    expect(audio.positions[0]).toBeCloseTo(12.1);
    tap("deck1.beatjump.back.16");
    expect(audio.positions[0]).toBeCloseTo(4.1);
    tap("deck1.beatjump.forward.1");
    expect(audio.positions[0]).toBeCloseTo(4.6);
  });

  it("works while playing and leaves rate, key lock and sync alone", () => {
    bus.send("deck2.sync");
    bus.send("deck1.play");
    bus.send("deck1.keylock");
    engine.setRateDirect(0, 1.04);
    audio.positions[0] = 20;
    tap("deck1.beatjump.forward.32");
    expect(audio.positions[0]).toBeCloseTo(36);
    expect(deck(0)).toMatchObject({ playing: true, keylock: true, rate: 1.04 });
    expect(deck(1).sync).toBe(true);
  });

  it("lands on the earliest same-phase beat before the start, and refuses to jump past the end", () => {
    audio.positions[0] = 1.25;
    tap("deck1.beatjump.back.16");
    expect(audio.positions[0]).toBeCloseTo(0.25);
    audio.positions[0] = 298;
    tap("deck1.beatjump.forward.8");
    expect(audio.positions[0]).toBe(298);
  });

  it("moves an active loop with the playhead", () => {
    audio.positions[0] = 10;
    bus.send("deck1.beatloop.4");
    expect(deck(0).loop).toMatchObject({ start: 10, end: 12, active: true });
    audio.positions[0] = 10.5;
    tap("deck1.beatjump.forward.8");
    expect(deck(0).loop).toMatchObject({ start: 14, end: 16, active: true });
    expect(audio.positions[0]).toBeCloseTo(14.5);
    expect(audio.loops[0]).toEqual({ start: 14, end: 16 });
  });

  it("uses a corrected (hand-set) grid", () => {
    engine.setBeatGrid(0, grid(125, 0.1, { manuallyAdjusted: true }));
    audio.positions[0] = 10;
    tap("deck1.beatjump.forward.8");
    expect(audio.positions[0]).toBeCloseTo(10 + 8 * (60 / 125));
    expect(engine.getFeedback("deck1.grid.reliable")).toBe(1);
  });

  it("refuses without any BPM, and warns (once) when the grid isn't reliable", async () => {
    await engine.loadTrack(2, track("nobpm", null));
    audio.positions[2] = 10;
    tap("deck3.beatjump.forward.4");
    expect(audio.positions[2]).toBe(10);
    expect(warnings().some((w) => /no BPM yet/.test(w))).toBe(true);
    engine.setBeatGrid(0, grid(120, 0, { confidence: 0.5 }));
    expect(engine.getFeedback("deck1.grid.reliable")).toBe(0);
    tap("deck1.beatjump.forward.4");
    tap("deck1.beatjump.forward.4");
    expect(warnings().filter((w) => /unreliable beat grid/.test(w))).toHaveLength(1);
  });

  it("size-based jump and size halve/double", () => {
    audio.positions[0] = 10;
    tap("deck1.beatjump.size.double"); // 4 â†’ 8
    tap("deck1.beatjump.forward");
    expect(audio.positions[0]).toBeCloseTo(14);
    tap("deck1.beatjump.size.halve");
    tap("deck1.beatjump.size.halve"); // 2
    tap("deck1.beatjump.back");
    expect(audio.positions[0]).toBeCloseTo(13);
  });

  it("decks are independent", () => {
    audio.positions = [10, 10, 10, 10];
    tap("deck3.beatjump.forward.4");
    expect(audio.positions).toEqual([10, 10, 12, 10]);
  });
});

describe("slip mode", () => {
  beforeEach(() => {
    bus.send("deck1.slip");
    bus.send("deck1.play");
    audio.positions[0] = 10;
  });

  it("a loop on a playing deck returns to where the track would have been", () => {
    bus.send("deck1.beatloop.1");
    expect(deck(0).slipping).toBe(true);
    advance(3);
    audio.positions[0] = 10.2; // looping inside 10â€“10.5
    expect(engine.getSlipPosition(0)).toBeCloseTo(13);
    bus.send("deck1.beatloop.1"); // exit
    expect(audio.positions[0]).toBeCloseTo(13);
    expect(deck(0).slipping).toBe(false);
  });

  it("follows the playback rate and stops while paused", () => {
    engine.setRateDirect(0, 1.5);
    bus.send("deck1.beatloop.2");
    advance(2); // +3 s of track
    bus.send("deck1.play"); // pause
    advance(5); // nothing
    bus.send("deck1.play");
    advance(1); // +1.5
    expect(engine.getSlipPosition(0)).toBeCloseTo(14.5);
  });

  it("hot cue jumps are temporary while held", () => {
    engine.setRateDirect(0, 1);
    audio.positions[0] = 50;
    tap("deck1.hotcue.1"); // set at 50 (playing deck: sets at playhead)
    audio.positions[0] = 10;
    bus.send("deck1.hotcue.1", 1, "midi");
    expect(audio.positions[0]).toBe(50);
    advance(2);
    bus.send("deck1.hotcue.1", 0, "midi");
    expect(audio.positions[0]).toBeCloseTo(12);
    expect(deck(0).hotcues[0]).toBe(50); // the cue itself is untouched
  });

  it("an explicit seek, a track load or switching SLIP off ends it without jumping", async () => {
    bus.send("deck1.beatloop.1");
    engine.seekTo(0, 100);
    expect(deck(0).slipping).toBe(false);
    bus.send("deck1.beatloop.1");
    bus.send("deck1.beatloop.1");
    bus.send("deck1.slip"); // off mid-loop
    expect(deck(0).slipping).toBe(false);
    expect(deck(0).slip).toBe(false);
    bus.send("deck1.slip");
    bus.send("deck1.beatloop.1");
    bus.send("deck1.play"); // pause: a playing deck refuses loads
    expect(deck(0).slipping).toBe(true);
    await engine.loadTrack(0, track("other", 120));
    expect(deck(0).slipping).toBe(false);
    expect(deck(0).slip).toBe(true); // the mode survives loads, like key lock
  });

  it("beat jumps are only temporary when configured", () => {
    tap("deck1.beatjump.forward.8");
    expect(deck(0).slipping).toBe(false);
    expect(audio.positions[0]).toBeCloseTo(14);
    engine.updateSettings({ slipBeatJump: true });
    audio.positions[0] = 10;
    bus.send("deck1.beatjump.forward.8", 1, "midi");
    expect(audio.positions[0]).toBeCloseTo(14);
    advance(1);
    bus.send("deck1.beatjump.forward.8", 0, "midi");
    expect(audio.positions[0]).toBeCloseTo(11);
  });

  it("slip state is per deck and never touches hot cues or saved loops", () => {
    bus.send("deck1.beatloop.1");
    expect(deck(1).slipping).toBe(false);
    expect(deck(1).slip).toBe(false);
    expect(deck(0).savedLoops.every((l) => l.slot === 0)).toBe(true);
  });
});

describe("slip follows the real playback rate", () => {
  it("integrates SYNC's phase corrections, not just the tempo fader", () => {
    // Deck A master playing; deck B synced but 30 ms off the beat → the phase lock speeds B up slightly.
    bus.send("deck1.master");
    bus.send("deck1.play");
    bus.send("deck2.play");
    bus.send("deck2.sync");
    audio.positions[0] = 20;
    audio.positions[1] = 20 - 0.03;
    bus.send("deck2.slip");
    bus.send("deck2.beatloop.4"); // slip loop on B
    let expected = engine.getSlipPosition(1)!;
    for (let i = 0; i < 25; i++) {
      engine.tick(); // phase lock: sets B's audio rate (fader rate ± correction)
      const rate = audio.rates[1];
      advance(0.04);
      expected += 0.04 * rate;
      audio.positions[0] += 0.04;
    }
    expect(audio.rates[1]).not.toBe(deck(1).rate); // a correction was really applied
    expect(engine.getSlipPosition(1)).toBeCloseTo(expected, 6);
  });
});

describe("beat rolls", () => {
  beforeEach(() => {
    bus.send("deck1.play");
    audio.positions[0] = 10;
  });

  it("rolls while held and resumes the underlying position on release (SLIP not needed)", () => {
    bus.send("deck1.beatloop.roll.1", 1, "midi");
    expect(deck(0)).toMatchObject({ roll: 1, slipping: true });
    expect(deck(0).loop).toMatchObject({ beats: 1, active: true });
    advance(2);
    bus.send("deck1.beatloop.roll.1", 0, "midi");
    expect(audio.positions[0]).toBeCloseTo(12);
    expect(deck(0)).toMatchObject({ roll: null, slipping: false });
    expect(deck(0).loop?.active ?? false).toBe(false);
  });

  it("handles overlapping sizes: newest plays, releasing it falls back, last release ends", () => {
    bus.send("deck1.beatloop.roll.1", 1, "midi");
    bus.send("deck1.beatloop.roll.0.25", 1, "midi");
    expect(deck(0).roll).toBe(0.25);
    bus.send("deck1.beatloop.roll.0.25", 0, "midi");
    expect(deck(0).roll).toBe(1);
    advance(1);
    bus.send("deck1.beatloop.roll.1", 0, "midi");
    expect(deck(0).roll).toBeNull();
    expect(audio.positions[0]).toBeCloseTo(11);
  });

  it("starts on the grid with QUANTIZE on, at the playhead with it off", () => {
    audio.positions[0] = 10.3;
    bus.send("deck1.beatloop.roll.1", 1, "midi");
    expect(deck(0).loop?.start).toBeCloseTo(10);
    bus.send("deck1.beatloop.roll.1", 0, "midi");
    bus.send("deck1.quantize");
    audio.positions[0] = 10.3;
    bus.send("deck1.beatloop.roll.1", 1, "midi");
    expect(deck(0).loop?.start).toBeCloseTo(10.3);
  });

  it("performance exit ends a held roll (safety net), and the late release is harmless", () => {
    bus.send("deck1.beatloop.roll.2", 1, "midi");
    advance(1);
    bus.send("deck1.performance.exit");
    expect(deck(0).roll).toBeNull();
    expect(audio.positions[0]).toBeCloseTo(11);
    bus.send("deck1.beatloop.roll.2", 0, "midi");
    expect(audio.positions[0]).toBeCloseTo(11);
  });

  it("a roll inside a slip loop returns to the slip shadow", () => {
    bus.send("deck1.slip");
    bus.send("deck1.beatloop.4");
    advance(1);
    bus.send("deck1.beatloop.roll.0.5", 1, "midi");
    advance(1);
    bus.send("deck1.beatloop.roll.0.5", 0, "midi");
    expect(audio.positions[0]).toBeCloseTo(12);
  });
});

describe("performance effects", () => {
  it("uses the slot that already holds the effect, momentary on/off", () => {
    bus.send("deck1.fx.echo", 1, "midi");
    expect(engine.getState().fx[0].slots[0]).toMatchObject({ type: "echo", on: true });
    expect(engine.getFeedback("deck1.fx.echo")).toBe(1);
    bus.send("deck1.fx.echo", 0, "midi");
    expect(engine.getState().fx[0].slots[0].on).toBe(false);
  });

  it("borrows a slot for an effect that isn't loaded and puts it back, never changing saved FX settings", () => {
    const saved = JSON.stringify(engine.getSettings().fxAssign);
    bus.send("deck2.fx.gate", 1, "midi");
    const u = engine.getState().fx[1];
    expect(u.slots.some((s) => s.type === "gate" && s.on)).toBe(true);
    bus.send("deck2.fx.gate", 0, "midi");
    expect(engine.getState().fx[1].slots.map((s) => s.type)).toEqual(["echo", "reverb", "flanger"]);
    expect(JSON.stringify(engine.getSettings().fxAssign)).toBe(saved);
  });

  it("routes the unit to deck C/D temporarily and restores the routing", () => {
    bus.send("deck3.fx.reverb.toggle");
    expect(engine.getState().fx[0].decks[2]).toBe(true);
    expect(engine.getFeedback("deck3.fx.reverb")).toBe(1);
    bus.send("deck3.fx.reverb.toggle");
    expect(engine.getState().fx[0].decks[2]).toBe(false);
  });

  it("FX off switches everything on the deck's units off", () => {
    bus.send("deck1.fx.echo.toggle");
    bus.send("fx.unit1.slot2.toggle"); // reverb from the FX bar / DDJ-SB
    bus.send("deck1.fx.off");
    expect(engine.getState().fx[0].slots.every((s) => !s.on)).toBe(true);
  });
});

describe("Auto DJ ownership guard", () => {
  it("refuses time-moving actions while the guard says so, with one visible message", () => {
    engine.setPerformanceGuard((d) => (d < 2 ? "Auto DJ is mixing decks A and B" : null));
    audio.positions[0] = 10;
    tap("deck1.beatjump.forward.4");
    bus.send("deck1.beatloop.roll.1", 1, "midi");
    bus.send("deck1.fx.echo", 1, "midi");
    expect(audio.positions[0]).toBe(10);
    expect(deck(0).roll).toBeNull();
    expect(engine.getState().fx[0].slots[0].on).toBe(false);
    expect(warnings().filter((w) => /Auto DJ is mixing/.test(w))).toHaveLength(1);
    expect(engine.getFeedback("deck1.performance.blocked")).toBe(1);
    audio.positions[2] = 10;
    tap("deck3.beatjump.forward.4");
    expect(audio.positions[2]).toBeCloseTo(12);
  });
});

describe("performance timing", () => {
  it("derives beat, bar, downbeat and phase from the grid", () => {
    const t = deckTiming(0, grid(120, 0.2), 0.2 + 5.25 * 0.5, 1, true)!;
    expect(t.beat).toBeCloseTo(5.25);
    expect(t.phase).toBeCloseTo(0.25);
    expect(t.beatInBar).toBe(1);
    expect(t.downbeat).toBeCloseTo(0.2 + 4 * 0.5);
    expect(t.nextBeat).toBeCloseTo(0.2 + 6 * 0.5);
    expect(t.nextDownbeat).toBeCloseTo(0.2 + 8 * 0.5);
    expect(t.reliable).toBe(true);
    expect(deckTiming(0, grid(120, 0, { confidence: 0.3 }), 1, 1, true)!.reliable).toBe(false);
    expect(deckTiming(0, null, 1, 1, true)).toBeNull();
  });

  it("finds quantise boundaries and wall-clock delays", () => {
    const t = deckTiming(0, grid(120, 0), 10.1, 1.25, true)!;
    expect(quantizeBoundary(t, 1)).toBeCloseTo(10.5);
    expect(quantizeBoundary(t, 4)).toBeCloseTo(12);
    expect(quantizeBoundary(t, 1, "nearest")).toBeCloseTo(10);
    expect(msUntil(t, 10.5)).toBeCloseTo(320);
  });

  it("the master clock reports transport and bumps its epoch on jumps, not on normal playback", () => {
    const pc = new PerformanceClock(engine, () => clock);
    expect(pc.snapshot().source).toBe("none");
    bus.send("deck1.master");
    bus.send("deck1.play");
    audio.positions[0] = 10;
    const a = pc.snapshot();
    expect(a).toMatchObject({ source: "master-deck", deck: 0, transport: "playing" });
    advance(1);
    audio.positions[0] = 11;
    expect(pc.snapshot().epoch).toBe(a.epoch);
    tap("deck1.beatjump.forward.8");
    advance(0.01);
    expect(pc.snapshot().epoch).toBe(a.epoch + 1);
  });
});
