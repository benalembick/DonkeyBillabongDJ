/**
 * Phase L5D: combined DJ + lighting recording (event timeline + semantic lighting take + sync points),
 * replay in the isolated preview, and the safety rules (no arming, no raw DMX, no blackout / arming replay).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../src/lighting/integration/DjLightingIntegration";
import { CombinedRecorder } from "../src/lighting/integration/CombinedRecorder";
import { sanitiseIntegration, sanitiseSessions } from "../src/lighting/integration/config";
import { MAX_SESSION_EVENTS, SYNC_EVERY_MS } from "../src/lighting/integration/types";

let r: LightingRig;
let shows: ShowStudio;
let dj: DjLightingIntegration;
let rec: CombinedRecorder;
let snap: AutoDjSnapshot;
let decks: DjDeckSnapshot[];
let timers: (() => void)[];
const deck = (ref: string | null, playing = !!ref): DjDeckSnapshot => ({ ready: !!ref, playing, ref, title: ref, outputGain: 1, assign: "A", hotcues: [1, null, null, null, null, null, null, null], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] });
const run = (s: number) => {
  for (let i = 0; i < Math.round(s * 40); i++) {
    r.h.timers.advance(25);
    r.tick();
    if (i % 10 === 0) timers.forEach((t) => t());
  }
};

beforeEach(async () => {
  r = await createLightingRig();
  snap = { status: "ACTIVE", deck: 0, current: "a", next: "b", transition: null, nextSeconds: 60, message: "" };
  decks = [deck("a"), deck("b", false)];
  timers = [];
  shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now() });
  dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0, masterDeck: () => snap.deck, autoDj: () => snap, trackLighting: () => null } });
  rec = new CombinedRecorder({
    dj,
    shows,
    positions: () => [12.5, null],
    bpm: () => 124,
    now: () => r.h.timers.now(),
    every: (fn) => {
      timers.push(fn);
      return () => (timers = timers.filter((t) => t !== fn));
    },
  });
});

describe("combined recording", () => {
  it("records DJ events (even with the integration and triggers OFF) + lighting actions on one timeline", () => {
    expect(dj.config().enabled).toBe(false);
    rec.start("Friday");
    expect(rec.recording()).toBe(true);
    expect(shows.recorder.recording).toBe(true); // the L4 semantic recorder runs the lighting part
    run(0.5);
    r.h.bus.send("lighting.desk.clear"); // any lighting change is captured by the L4 recorder
    r.lx.setColour("#ff0000");
    decks = [{ ...deck("a"), loop: true }, deck("b", false)];
    run(0.5);
    decks = [{ ...deck("a"), loop: true }, deck("b")]; // deck B starts
    run(0.5);
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    run(0.2);
    rec.stop();
    const s = rec.sessions()[0];
    expect(s.name).toBe("Friday");
    expect(s.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["loop.on", "track.started", "hotcue"]));
    expect(s.events.every((e, i) => i === 0 || e.at >= s.events[i - 1].at)).toBe(true);
    expect(s.events.find((e) => e.kind === "hotcue")!.beat).not.toBeNull(); // mapped to the lighting clock
    expect(s.audio).toEqual({ kind: "none" }); // documented: no DJ mix recorder exists
    expect(s.lightingShowId).toBeTruthy();
    expect(shows.show(s.lightingShowId)!.name).toBeTruthy();
    expect(s.sync[0]).toMatchObject({ bpm: 124, decks: [["a", 12.5, true], ["b", null, false]], autoDj: "ACTIVE" });
    expect(r.svc.isArmed()).toBe(false);
    expect(dj.triggers.recent().length).toBe(0); // recording never fires triggers
  });

  it("the lighting take holds semantic actions only — never DMX values, arming, blackout release or safety", () => {
    rec.start();
    run(0.2);
    r.lx.setColour("#00ff00");
    r.h.bus.send("lighting.blackout");
    r.h.bus.send("lighting.blackout");
    run(0.2);
    rec.stop();
    const s = rec.sessions()[0];
    const take = shows.config.shows.find((x) => x.id === s.lightingShowId)!.recordings![0];
    const json = JSON.stringify(take);
    expect(json).not.toMatch(/"dmx"|"universe"|"arm"|"blackout"/i);
    expect(take.actions.length).toBeGreaterThan(0);
  });

  it("Auto DJ lifecycle changes are on the timeline and force a sync point (transitions / takeovers visible)", () => {
    rec.start();
    run(0.3);
    snap = { ...snap, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.1, incoming: "b", preparedId: null } };
    run(0.3);
    snap = { ...snap, status: "ACTIVE", deck: 1, transition: null };
    run(0.3);
    rec.stop();
    const s = rec.sessions()[0];
    expect(s.events.filter((e) => e.kind.startsWith("autodj.")).map((e) => e.kind)).toEqual(["autodj.transitioning", "autodj.active"]);
    expect(s.sync.map((p) => p.autoDj)).toEqual(expect.arrayContaining(["ACTIVE", "TRANSITIONING"]));
  });

  it("pause excludes DJ events and is kept as a gap; sync points are periodic", () => {
    rec.start();
    run(0.2);
    rec.pause();
    expect(rec.paused()).toBe(true);
    decks = [{ ...deck("a"), loop: true }, deck("b", false)];
    run(0.3);
    rec.resume();
    decks = [deck("a"), deck("b", false)];
    run((SYNC_EVERY_MS / 1000) * 2 + 0.5);
    rec.stop();
    const s = rec.sessions()[0];
    expect(s.events.map((e) => e.kind)).not.toContain("loop.on");
    expect(s.events.map((e) => e.kind)).toContain("loop.off");
    expect(s.pauses).toHaveLength(1);
    expect(s.pauses[0].until).toBeGreaterThan(s.pauses[0].at);
    expect(s.sync.length).toBeGreaterThanOrEqual(3);
    expect(CombinedRecorder.syncAt(s, s.durationMs)!.at).toBe(s.sync.at(-1)!.at);
  });

  it("replay runs the lighting take in the isolated PREVIEW, never the live output, and never arms", () => {
    rec.start();
    run(0.2);
    r.lx.setColour("#0000ff");
    run(0.5);
    rec.stop();
    const s = rec.sessions()[0];
    expect(rec.replay(s.id)).toMatch(/PREVIEW/);
    expect(shows.transport).toMatchObject({ showId: s.lightingShowId, playing: true, target: "preview" });
    expect(r.svc.isArmed()).toBe(false);
  });

  it("starting while the lighting recorder is busy records the DJ timeline only (no clash)", () => {
    shows.startRecording("capture");
    expect(rec.start()).toMatch(/DJ events only/);
    rec.stop();
    expect(rec.sessions()[0].lightingShowId).toBeNull();
    expect(shows.recorder.recording).toBe(true); // the user's own recording is untouched
  });

  it("caps: events beyond the limit are dropped and flagged; sessions survive a save / load round trip", () => {
    rec.start();
    for (let i = 0; i < MAX_SESSION_EVENTS + 20; i++) dj.onCommand({ action: "deck1.beatjump.forward", value: 1, source: "midi" });
    rec.stop();
    const s = rec.sessions()[0];
    expect(s.events.length).toBe(MAX_SESSION_EVENTS);
    expect(s.truncated).toBe(true);
    const round = sanitiseIntegration(JSON.parse(JSON.stringify(r.svc.getConfig().performance.integration)));
    expect(round.sessions[0].events.length).toBe(MAX_SESSION_EVENTS);
    expect(sanitiseSessions([{ id: "x", events: [{ at: "bad" }], sync: "no" }])[0]).toMatchObject({ events: [], sync: [], audio: { kind: "none" } });
    rec.remove(s.id);
    expect(rec.sessions()).toHaveLength(0);
  });
});
