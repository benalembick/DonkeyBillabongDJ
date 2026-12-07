/**
 * Phase 2C regression: the Phase 2B early-execution defect. An immediate stem change on a deck shortly before
 * a queued change on the same deck — including inside the commit/lookahead window, when the queued change has
 * already been handed to the audio engine — must not make the queued change happen early, drop it, or absorb
 * it. Also: cancellation, replacement, track changes, disconnection, discontinuities and Auto DJ ownership
 * while a change is committed but not yet heard.
 *
 * Setup: deck A plays at 120 BPM from 10.1 s, so the next bar (12.0 s) is 1.9 s away. The harness's fake
 * audio clock equals the wall clock; render-ahead is 20 ms; commit happens ≈ 100 ms before the boundary.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, track, type Harness } from "./helpers/launchpadHarness";
import { REVOKE_MARGIN_S } from "../src/core/engine/scheduler";
import type { BeatGrid } from "../src/core/engine/DJEngine";
import type { StemPerformance } from "../src/stems/StemPerformance";

let h: Harness;
const grid = (): BeatGrid => ({ bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
const gains = (d: number) => h.engine.stemGains(d);
const BOUNDARY_MS = 1900;
const queue = (op: Parameters<StemPerformance["request"]>[0], owner?: string) => h.stems.request(op, { source: "test", quantize: "1bar", owner });
const now = (op: Parameters<StemPerformance["request"]>[0]) => h.stems.request(op, { source: "test", quantize: "immediate" });
const lastSent = (d: number) => [...h.audio.calls].reverse().find((c) => c.fn === "stemsMix" && c.deck === d)!.args as [boolean, number[], { at: number; gains: number[] }[]];
const committed = (d: number) => h.engine.scheduledStemChanges(d).length;

beforeEach(async () => {
  h = await createHarness({ loadDecks: 2 });
  for (let d = 0; d < 2; d++) h.engine.setBeatGrid(d, grid());
  h.bus.send("deck1.play");
  h.audio.positions[0] = 10.1;
});

describe("immediate change before a queued change on the same deck", () => {
  // 500/150 ms: before the commit; 95/60/30 ms: committed (inside the ≈100 ms lookahead); 12 ms: committed and
  // already inside the renderer's look-ahead (can't be revoked any more — irrelevant to an unrelated change).
  it.each([500, 150, 95, 60, 30, 12])("%i ms before the boundary: the queued change happens on the boundary, the immediate one now", (before) => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" }); // vocals out on the bar
    h.play(BOUNDARY_MS - before);
    if (before <= 95) expect(committed(0)).toBe(1); // handed to the audio engine already
    now({ op: "mute", deck: 0, stem: 1, mode: "mute" }); // drums out now
    // Heard now: only the drums changed — the queued vocals mute did not come early …
    expect(gains(0)).toEqual([1, 0, 1, 1]);
    const [, sentNow, schedule] = lastSent(0);
    expect(sentNow).toEqual([1, 0, 1, 1]);
    // … and it is still in the audio timeline, on the boundary, combined with the immediate change.
    if (before <= 95) {
      expect(schedule).toHaveLength(1);
      expect(schedule[0].at).toBeCloseTo(BOUNDARY_MS / 1000, 2);
      expect(schedule[0].gains).toEqual([0, 0, 1, 1]);
    }
    expect(a.status === "queued" || a.status === "executing").toBe(true);
    h.play(before - 6);
    expect(gains(0)).toEqual([1, 0, 1, 1]); // 6 ms before the boundary: still not heard
    h.play(20);
    expect(a.status).toBe("completed");
    expect(gains(0)).toEqual([0, 0, 1, 1]);
    expect(committed(0)).toBe(0);
  });

  it("an immediate change to the SAME stem in the same conflict group replaces the committed change (explicit)", () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    expect(committed(0)).toBe(1);
    now({ op: "solo", deck: 0, stem: 0, mode: "solo" }); // group stem:0:0 — replaces the queued mute
    expect(a.status).toBe("cancelled");
    expect(a.reason).toMatch(/Replaced/);
    expect(committed(0)).toBe(0);
    expect(lastSent(0)[2]).toEqual([]); // revoked from the worklet timeline
    h.play(100);
    expect(gains(0)).toEqual([1, 0, 0, 0]); // vocals soloed, never muted
  });

  it("a stem changed immediately by another action is set to the queued value on the boundary (same result as before the commit)", () => {
    for (const before of [300, 50]) {
      h.engine.restoreStems(0);
      h.audio.positions[0] = 10.1;
      h.play(10);
      const a = queue({ op: "source", pair: "ab", stem: 1, source: "b" }); // A's drums out on the bar
      h.play(BOUNDARY_MS - 10 - before);
      h.engine.setStemState(0, { muted: [null, false] }); // e.g. the DDJ-SB stem button: drums back in now
      h.play(before + 20);
      expect(a.status).toBe("completed");
      expect(h.engine.getState().decks[0].stems.muted[1]).toBe(true);
    }
  });
});

describe("several pending actions and atomic groups", () => {
  it("queued changes on two decks keep one audio time, whatever happens immediately in between", () => {
    h.bus.send("deck2.play");
    h.audio.positions[1] = 20.1;
    const mute = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    const swap = queue({ op: "source", pair: "ab", stem: 1, source: "b" });
    h.play(BOUNDARY_MS - 40);
    expect(committed(0)).toBe(2);
    expect(committed(1)).toBe(1);
    now({ op: "mute", deck: 1, stem: 2, mode: "mute" }); // B's bass out now
    now({ op: "level", deck: 0, stem: 3, gain: 0.5 }); // A's instruments down now
    const sa = lastSent(0)[2];
    const sb = lastSent(1)[2];
    expect(sa).toHaveLength(1); // two changes on A at one time → one timeline point
    expect(sa[0].at).toBe(sb[0].at); // atomic across decks
    expect(sa[0].gains).toEqual([0, 0, 1, 0.5]);
    expect(sb[0].gains).toEqual([1, 1, 0, 1]);
    expect(gains(0)).toEqual([1, 1, 1, 0.5]);
    h.play(60);
    expect([mute.status, swap.status]).toEqual(["completed", "completed"]);
    expect(gains(0)).toEqual([0, 0, 1, 0.5]);
    expect(gains(1)).toEqual([1, 1, 0, 1]);
  });

  it("changes queued for different boundaries apply in order, each on its own boundary", () => {
    const bar = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    const beat = h.stems.request({ op: "mute", deck: 0, stem: 1, mode: "mute" }, { source: "test", quantize: "1" }); // 10.5 s
    h.play(450);
    expect(beat.status).toBe("completed");
    expect(gains(0)).toEqual([1, 0, 1, 1]);
    expect(bar.status).toBe("queued");
    h.play(BOUNDARY_MS - 450 + 20);
    expect(gains(0)).toEqual([0, 0, 1, 1]);
  });
});

describe("cancellation while committed", () => {
  it("a second press inside the lookahead takes the change back out of the audio timeline", () => {
    const op = { op: "mute", deck: 0, stem: 0, mode: "mute" } as const;
    const a = queue(op);
    h.play(BOUNDARY_MS - 60);
    expect(committed(0)).toBe(1);
    queue(op);
    expect(a.status).toBe("cancelled");
    expect(committed(0)).toBe(0);
    expect(lastSent(0)[2]).toEqual([]);
    h.play(100);
    expect(gains(0)).toEqual([1, 1, 1, 1]);
  });

  it("once the renderer is about to play it, it can no longer be taken back (it is heard)", () => {
    const op = { op: "mute", deck: 0, stem: 0, mode: "mute" } as const;
    const a = queue(op);
    // Render-ahead 20 ms + margin: inside ≈ 28 ms of the boundary the renderer may be playing it.
    h.play(BOUNDARY_MS - Math.round((0.02 + REVOKE_MARGIN_S) * 1000) + 5);
    expect(h.scheduler.cancel(a.id)).toBe(false);
    h.play(40);
    expect(a.status).toBe("completed");
    expect(gains(0)).toEqual([0, 1, 1, 1]);
  });

  it("controller disconnect revokes its committed changes", () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" }, "launchpad:hardware");
    const ui = queue({ op: "mute", deck: 0, stem: 2, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    expect(h.scheduler.cancelOwner("launchpad:hardware")).toBe(1);
    expect(a.status).toBe("cancelled");
    expect(lastSent(0)[2][0].gains).toEqual([1, 1, 0, 1]); // only the UI's change is left
    h.play(100);
    expect(ui.status).toBe("completed");
    expect(gains(0)).toEqual([1, 1, 0, 1]);
  });

  it("a track change inside the lookahead drops the committed change (never on the new track)", async () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    expect(committed(0)).toBe(1);
    h.bus.send("deck1.play"); // a playing deck refuses loads: pause, then load straight away
    await h.engine.loadTrack(0, track("next", 120));
    h.engine.setStemStatus(0, { status: "ready" });
    expect(committed(0)).toBe(0);
    expect(lastSent(0)[2]).toEqual([]);
    h.play(200);
    expect(a.status).toBe("cancelled");
    expect(h.engine.getState().decks[0].stems.muted).toEqual([false, false, false, false]);
  });
});

describe("timing and ownership changes while committed", () => {
  it("a seek inside the lookahead re-anchors: never at the old audio time, on the next valid boundary", () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    expect(committed(0)).toBe(1);
    h.audio.positions[0] -= 1; // seek back 1 s (11.95 → 10.95)
    h.play(10);
    expect(committed(0)).toBe(0); // revoked
    expect(a.status).toBe("queued");
    expect(a.boundary?.trackTime).toBeCloseTo(12);
    h.play(80);
    expect(gains(0)).toEqual([1, 1, 1, 1]); // old audio time passed: nothing
    h.play(1000);
    expect(a.status).toBe("completed");
    expect(gains(0)).toEqual([0, 1, 1, 1]);
  });

  it("a pause inside the lookahead holds the change until playback reaches the boundary", () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    h.bus.send("deck1.play"); // pause
    h.play(500);
    expect(committed(0)).toBe(0);
    expect(a.status).toBe("queued");
    expect(gains(0)).toEqual([1, 1, 1, 1]);
    h.bus.send("deck1.play");
    h.play(100);
    expect(a.status).toBe("completed");
    expect(gains(0)).toEqual([0, 1, 1, 1]);
  });

  it("Auto DJ taking the deck inside the lookahead rejects and revokes the change", () => {
    const a = queue({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    h.play(BOUNDARY_MS - 50);
    h.scheduler.setGuard((d) => (d === 0 ? "Auto DJ is mixing deck A" : null));
    h.play(10);
    expect(a.status).toBe("rejected");
    expect(a.reason).toMatch(/Auto DJ/);
    expect(committed(0)).toBe(0);
    h.play(100);
    expect(gains(0)).toEqual([1, 1, 1, 1]);
  });
});

describe("engine stem timeline", () => {
  it("queued patches are sparse, compose with immediate changes and fold in when heard", () => {
    const clock = h.timers.now() / 1000;
    h.engine.setStemState(0, { muted: [true] }, clock + 1, "x");
    expect(h.engine.stemsAt(0, clock + 1).muted).toEqual([true, false, false, false]);
    expect(h.engine.getState().decks[0].stems.muted).toEqual([false, false, false, false]);
    h.engine.setStemState(0, { volume: [null, null, 0.25] }); // immediate, another stem
    expect(lastSent(0)[2][0].gains).toEqual([0, 1, 0.25, 1]);
    h.timers.advance(1001);
    h.engine.settleStems();
    expect(h.engine.stemGains(0)).toEqual([0, 1, 0.25, 1]);
    expect(committed(0)).toBe(0);
  });

  it("cancelStemChanges revokes by tag on every deck", () => {
    const clock = h.timers.now() / 1000;
    h.engine.setStemState(0, { muted: [true] }, clock + 1, "t");
    h.engine.setStemState(1, { muted: [true] }, clock + 1, "t");
    h.engine.setStemState(1, { muted: [null, true] }, clock + 1, "other");
    expect(h.engine.cancelStemChanges("t")).toBe(2);
    expect(committed(0)).toBe(0);
    expect(h.engine.scheduledStemChanges(1)).toEqual([{ at: clock + 1, tag: "other" }]);
  });
});
