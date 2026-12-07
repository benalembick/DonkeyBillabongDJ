/**
 * Quantised-action scheduler (src/core/engine/scheduler.ts) with the real DJEngine, a manual wall clock and a
 * fake audio clock: boundaries, discontinuities, conflicts, ownership and execution-time validation.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, track, type Harness } from "./helpers/launchpadHarness";
import type { ActionRequest, ScheduledAction } from "../src/core/engine/scheduler";
import type { BeatGrid } from "../src/core/engine/DJEngine";

let h: Harness;
let runs: { id: string; at: number | undefined; wall: number }[];
const grid = (bpm = 120, extra: Partial<BeatGrid> = {}): BeatGrid => ({ bpm, firstBeat: 0, confidence: 2, source: "analysis", ...extra });

function req(over: Partial<ActionRequest> = {}): ActionRequest {
  const id = over.key ?? "test";
  return { type: "test", key: id, label: id, source: "test", decks: [0], quantize: "1", run: (at) => void runs.push({ id, at, wall: h.timers.now() }), audioScheduled: true, ...over };
}

/** Wall time (s, = fake audio clock) at which track time `t` on deck 0 is reached. */
const whenTrack = (t: number) => h.timers.now() / 1000 + (t - h.audio.positions[0]) / h.engine.getState().decks[0].rate;

beforeEach(async () => {
  h = await createHarness({ loadDecks: 2 });
  runs = [];
  h.engine.setBeatGrid(0, grid());
  h.engine.setBeatGrid(1, grid(120));
  h.bus.send("deck1.play");
  h.audio.positions[0] = 10.1;
});

describe("quantisation", () => {
  it("runs immediate actions straight away", () => {
    const a = h.scheduler.request(req({ quantize: "immediate" }));
    expect(a.status).toBe("completed");
    expect(runs).toHaveLength(1);
    expect(runs[0].at).toBeUndefined();
  });

  it("queues on the next beat and hands the audio engine the boundary's audio-clock time", () => {
    const expected = whenTrack(10.5); // next beat at 120 BPM
    const a = h.scheduler.request(req({ quantize: "1" }));
    expect(a.status).toBe("queued");
    expect(a.boundary).toEqual({ deck: 0, trackTime: 10.5 });
    h.play(250);
    expect(runs).toHaveLength(0); // not yet: commits ~100 ms (80 + render-ahead) before the boundary
    h.play(200);
    expect(runs).toHaveLength(1);
    expect(runs[0].at).toBeCloseTo(expected, 3);
    expect(a.status).toBe("completed");
  });

  it("bars and multiple bars land on downbeats (4/4)", () => {
    const bar = h.scheduler.request(req({ key: "bar", quantize: "1bar" }));
    const four = h.scheduler.request(req({ key: "4bars", quantize: "4bar" }));
    expect(bar.boundary?.trackTime).toBeCloseTo(12); // bars every 2 s
    expect(four.boundary?.trackTime).toBeCloseTo(16); // 16 beats
    const sixteenth = h.scheduler.request(req({ key: "16th", quantize: "1/16" }));
    expect(sixteenth.boundary?.trackTime).toBeCloseTo(10.125);
  });

  it("follows tempo changes before the boundary", () => {
    h.scheduler.request(req({ quantize: "1bar" }));
    h.play(100);
    h.engine.setRateDirect(0, 1.25);
    const expected = whenTrack(12);
    h.play(2000);
    expect(runs).toHaveLength(1);
    expect(runs[0].at).toBeCloseTo(expected, 2);
  });

  it("waits while the reference deck is paused, and runs after it resumes", () => {
    h.scheduler.request(req({ quantize: "1" }));
    h.bus.send("deck1.play"); // pause
    h.play(3000);
    expect(runs).toHaveLength(0);
    expect(h.scheduler.pending()[0].dueInMs).toBeNull();
    h.bus.send("deck1.play");
    h.play(600);
    expect(runs).toHaveLength(1);
  });
});

describe("discontinuities", () => {
  it("a seek / beat jump re-anchors to the next boundary instead of firing", () => {
    const a = h.scheduler.request(req({ quantize: "1bar" }));
    h.play(50);
    h.audio.positions[0] = 30.3; // jump
    h.play(20);
    expect(runs).toHaveLength(0);
    expect(a.boundary?.trackTime).toBeCloseTo(32);
  });

  it("a beat grid correction re-anchors on the corrected grid", () => {
    const a = h.scheduler.request(req({ quantize: "1" }));
    h.engine.setBeatGrid(0, grid(124, { manuallyAdjusted: true }));
    h.play(20);
    expect(a.boundary!.trackTime).toBeCloseTo(Math.ceil((h.audio.positions[0] / (60 / 124)) - 1e-9) * (60 / 124), 5);
  });

  it("a master deck change re-anchors master-clocked actions on the new master's grid", () => {
    h.bus.send("deck1.master");
    h.bus.send("deck2.play");
    h.audio.positions[1] = 40.9;
    const a = h.scheduler.request(req({ quantize: "1bar", clock: "master", decks: [0, 1] }));
    expect(a.boundary?.deck).toBe(0);
    h.bus.send("deck2.master");
    h.play(20);
    expect(a.boundary?.deck).toBe(1);
    expect(a.boundary?.trackTime).toBeCloseTo(42);
  });

  it("a track change on a target deck cancels — never runs against the new track", async () => {
    const a = h.scheduler.request(req({ quantize: "1bar" }));
    h.bus.send("deck1.play"); // pause so the load is allowed
    await h.engine.loadTrack(0, track("other", 120));
    h.play(50);
    expect(a.status).toBe("cancelled");
    expect(a.reason).toMatch(/track changed/);
    expect(runs).toHaveLength(0);
  });
});

describe("conflicts, cancellation, ownership", () => {
  it("cancels on request and never runs", () => {
    const a = h.scheduler.request(req());
    expect(h.scheduler.cancel(a.id)).toBe(true);
    h.play(1000);
    expect(a.status).toBe("cancelled");
    expect(runs).toHaveLength(0);
  });

  it("a newer request in the same conflict group replaces the queued one (or is refused with keep)", () => {
    const first = h.scheduler.request(req({ key: "one", conflictGroup: "g" }));
    const second = h.scheduler.request(req({ key: "two", conflictGroup: "g" }));
    expect(first.status).toBe("cancelled");
    expect(first.reason).toMatch(/Replaced/);
    const third = h.scheduler.request(req({ key: "three", conflictGroup: "g", onConflict: "keep" }));
    expect(third.status).toBe("rejected");
    h.play(1000);
    expect(runs.map((r) => r.id)).toEqual(["two"]);
    expect(second.status).toBe("completed");
  });

  it("runs a multi-deck action once, with one audio-clock time for all decks (atomic)", () => {
    h.bus.send("deck2.play");
    const a = h.scheduler.request(req({ decks: [0, 1], quantize: "1" }));
    h.play(600);
    expect(runs).toHaveLength(1);
    expect(a.decks).toEqual([0, 1]);
  });

  it("a disconnected controller's queued actions are cancelled; others survive", () => {
    const mine = h.scheduler.request(req({ key: "mine", owner: "launchpad:hardware" }));
    const other = h.scheduler.request(req({ key: "other", owner: null }));
    h.scheduler.cancelOwner("launchpad:hardware");
    expect(mine.status).toBe("cancelled");
    expect(other.status).toBe("queued");
  });

  it("re-validates at execution: Auto DJ taking the deck, or the action's own check", () => {
    let ok = true;
    const a = h.scheduler.request(req({ key: "v", validate: () => (ok ? null : "no longer valid") }));
    const b = h.scheduler.request(req({ key: "g", decks: [0] }));
    h.play(100);
    ok = false;
    h.engine.setPerformanceGuard((d) => (d === 0 ? "Auto DJ is mid-transition" : null));
    h.scheduler.setGuard((d) => h.engine.performanceBlocked(d));
    h.play(600);
    expect(a.status).toBe("rejected");
    expect(a.reason).toBe("Auto DJ is mid-transition");
    expect(b.status).toBe("rejected");
    expect(runs).toHaveLength(0);
  });

  it("refuses requests the guard blocks up front", () => {
    h.scheduler.setGuard(() => "Auto DJ is mid-transition");
    expect(h.scheduler.request(req()).status).toBe("rejected");
  });
});

describe("missing or unreliable timing", () => {
  it("refuses quantised actions without a beat grid, unless immediate fallback was chosen", async () => {
    h.bus.send("deck1.play");
    await h.engine.loadTrack(0, track("nogrid", null));
    const refused = h.scheduler.request(req());
    expect(refused.status).toBe("rejected");
    expect(refused.reason).toMatch(/no beat grid/);
    const fallback = h.scheduler.request(req({ key: "fb", fallbackImmediate: true }));
    expect(fallback.status).toBe("completed");
    expect(fallback.reliable).toBe(false);
  });

  it("flags an estimated grid instead of pretending it is exact", () => {
    h.engine.setBeatGrid(0, grid(120, { confidence: 0.3 }));
    const a: ScheduledAction = h.scheduler.request(req());
    expect(a.status).toBe("queued");
    expect(a.reliable).toBe(false);
  });
});
