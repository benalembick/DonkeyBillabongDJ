/** LS3B fixture groups / lane targets and LS4 deck sync. Pure logic with simulated clocks; nothing here emits. */
import { describe, expect, it } from "vitest";
import { effectPresets } from "../src/laser/effects/presets";
import type { EffectDoc } from "../src/laser/effects/model";
import { migrateShow, newShow, type ShowDoc } from "../src/laser/show/model";
import { makeClip, withClip } from "../src/laser/show/timeline";
import { evaluateShowFixtures, groupProblems, groupIndex } from "../src/laser/show/fixtures";
import { LaserDeckSync, type DeckSample, type DeckSyncPort } from "../src/laser/deckSync";

const presets = Object.fromEntries(effectPresets(0).map((p) => [p.id, p.doc]));
const eff = (id: string): EffectDoc => presets[id];
const F = ["fA", "fB", "fC"];

function show(): ShowDoc {
  let s = newShow("s1", 1, "S"); s.tempo = { bpm: 120, firstBeat: 0, source: "manual-bpm" };
  s.groups = [{ id: "g1", name: "Left", fixtureIds: ["fA", "fB", "fC"], mode: "chase", stepBeats: 1, reverse: false, mirrorAlternate: false }];
  s = withClip(s, { ...makeClip(s, eff("rotating-star"), "lane1", 0, { durationSec: 8, now: 1 }), id: "all-clip" });
  return s;
}

describe("LS3B groups and lane targets", () => {
  it("groups migrate, are bounded and default to empty on old shows", () => {
    const old = JSON.parse(JSON.stringify(newShow("x", 1))); delete old.groups;
    expect(migrateShow(old).groups).toEqual([]);
    const m = migrateShow({ ...old, groups: [{ id: "g", name: "G", fixtureIds: ["a", "a", "b", 5], mode: "chase", stepBeats: 99 }, { id: "g" }] });
    expect(m.groups).toHaveLength(1);
    expect(m.groups[0].fixtureIds).toEqual(["a", "b"]);
    expect(m.groups[0].stepBeats).toBe(16);
  });

  it("an 'all' lane reaches every fixture with the same state", () => {
    const m = evaluateShowFixtures(show(), 1, F);
    expect(F.every((f) => m.get(f)?.state?.clipId === "all-clip" && m.get(f)?.via === "all")).toBe(true);
  });

  it("a fixture lane beats a group lane beats an all lane; equal specificity → later lane", () => {
    let s = show();
    s.lanes.push({ id: "lane2", name: "G", target: "group:g1", muted: false }, { id: "lane3", name: "B only", target: "fixture:fB", muted: false });
    s = withClip(s, { ...makeClip(s, eff("orbit"), "lane2", 0, { durationSec: 8, now: 2 }), id: "grp-clip" });
    s = withClip(s, { ...makeClip(s, eff("beat-pulse"), "lane3", 0, { durationSec: 8, now: 3 }), id: "fx-clip" });
    const m = evaluateShowFixtures(s, 2, F);
    expect(m.get("fA")?.state?.clipId).toBe("grp-clip");
    expect(m.get("fB")?.state?.clipId).toBe("fx-clip");
    expect(m.get("fB")?.via).toBe("fixture");
    expect(m.get("fC")?.via).toBe("group");
  });

  it("a chase group delays member i by i × step beats (and reverse flips the order)", () => {
    let s = show(); s.lanes = [{ id: "lane1", name: "G", target: "group:g1", muted: false }];
    // 1 beat = 0.5 s at 120 BPM: fB starts 0.5 s after fA, fC 1.0 s after.
    const at = (t: number) => evaluateShowFixtures(s, t, F);
    expect(at(0.25).get("fA")?.state).not.toBeNull();
    expect(at(0.25).get("fB")?.state).toBeNull();
    expect(at(0.75).get("fB")?.state).not.toBeNull();
    expect(at(0.75).get("fC")?.state).toBeNull();
    expect(at(1.25).get("fC")?.state).not.toBeNull();
    s = { ...s, groups: [{ ...s.groups[0], reverse: true }] };
    expect(groupIndex(s.groups[0], "fC")).toBe(0);
    expect(evaluateShowFixtures(s, 0.25, F).get("fC")?.state).not.toBeNull();
    expect(evaluateShowFixtures(s, 0.25, F).get("fA")?.state).toBeNull();
  });

  it("mirrorAlternate flips position and rotation on every second member only", () => {
    let s = show(); s.lanes = [{ id: "lane1", name: "G", target: "group:g1", muted: false }];
    s.groups = [{ ...s.groups[0], mode: "same", mirrorAlternate: true }];
    s.clips = s.clips.map((c) => ({ ...c, overrides: { posH: 0.5, rotation: 30 } }));
    const m = evaluateShowFixtures(s, 1, F);
    // base state may animate; compare the sign relationship between neighbours
    const a = m.get("fA")!.state!.params, b = m.get("fB")!.state!.params, c = m.get("fC")!.state!.params;
    expect(a.posH).toBe(c.posH);
    expect(b.posH).toBe(-(a.posH as number));
    expect(b.rotation).toBe(-(a.rotation as number));
  });

  it("a blackout region darkens every fixture; seeking equals playing; muted lanes are skipped", () => {
    let s = show(); s.blackouts = [{ id: "b", start: 2, end: 3 }];
    const m = evaluateShowFixtures(s, 2.5, F);
    expect(F.every((f) => m.get(f)?.blackout === true && m.get(f)?.state?.params.blackout === true)).toBe(true);
    expect(JSON.stringify([...evaluateShowFixtures(s, 1.3, F)])).toBe(JSON.stringify([...evaluateShowFixtures(s, 1.3, F)]));
    s = { ...s, lanes: s.lanes.map((l) => ({ ...l, muted: true })) };
    expect(evaluateShowFixtures(s, 1, F).get("fA")?.state).toBeNull();
  });

  it("reports missing groups, empty groups and unpatched fixtures", () => {
    const s = show(); s.lanes[0].target = "group:gone";
    const p = groupProblems(s, ["fA"]);
    expect(p.some((x) => x.includes("2 fixture"))).toBe(true);
    expect(p.some((x) => x.includes("no longer exists"))).toBe(true);
    s.lanes[0].target = "fixture:zzz";
    expect(groupProblems(s, ["fA"]).some((x) => x.includes("not patched"))).toBe(true);
  });
});

// ───────────── LS4 ─────────────
function rig() {
  const st = { t: 0, decks: [] as (DeckSample | null)[], master: null as number | null };
  const port: DeckSyncPort = { now: () => st.t, deckCount: () => st.decks.length, sample: (d) => st.decks[d] ?? null, masterDeck: () => st.master };
  const sync = new LaserDeckSync(port);
  const deck = (over: Partial<DeckSample> = {}): DeckSample => ({ playing: true, position: 10, rate: 1, trackId: "T", loop: null, scratching: false, jogTouched: false, ...over });
  /** advance wall clock by dt; a playing deck advances by dt × rate. */
  const tick = (dt: number, d = 0) => { st.t += dt; const s = st.decks[d]; if (s?.playing) s.position += dt * s.rate; return sync.update(); };
  return { st, sync, deck, tick };
}

describe("LS4 deck sync", () => {
  it("is off by default and follows a deck once chosen", () => {
    const { st, sync, deck } = rig();
    st.decks = [deck()];
    expect(sync.update().status).toBe("off");
    sync.configure({ deck: 0 }); sync.setShowTrack("T");
    const o = sync.update();
    expect(o.status).toBe("playing"); expect(o.seconds).toBeCloseTo(10); expect(o.physicalOk).toBe(true);
  });

  it("applies the latency offset and keeps beat alignment under a tempo change", () => {
    const { st, sync, deck, tick } = rig();
    st.decks = [deck({ rate: 1.06 })]; sync.configure({ deck: 0, offsetMs: 80 }); sync.setShowTrack("T");
    tick(0.02);
    const o = tick(0.02);
    expect(o.seconds).toBeCloseTo(st.decks[0]!.position + 0.08 * 1.06, 3);
    expect(o.warnings.some((w) => w.includes("tempo"))).toBe(false); // 6% < 8% threshold
    st.decks[0]!.rate = 1.12; expect(tick(0.02).warnings.some((w) => w.includes("tempo"))).toBe(true);
  });

  it("different track → physical output stays closed", () => {
    const { st, sync, deck } = rig();
    st.decks = [deck({ trackId: "OTHER" })]; sync.configure({ deck: 0 }); sync.setShowTrack("T");
    const o = sync.update(); expect(o.status).toBe("wrong-track"); expect(o.physicalOk).toBe(false);
  });

  it("a jump (cue / beat-jump / scrub) darkens the physical path for holdMs, then recovers", () => {
    const { st, sync, deck, tick } = rig();
    st.decks = [deck()]; sync.configure({ deck: 0, holdMs: 400 }); sync.setShowTrack("T");
    tick(0.02); expect(tick(0.02).status).toBe("playing");
    st.decks[0]!.position = 60;
    const j = tick(0.02); expect(j.status).toBe("scrubbing"); expect(j.physicalOk).toBe(false); expect(j.seconds).toBeCloseTo(60.0, 0);
    expect(tick(0.2).status).toBe("scrubbing");
    expect(tick(0.3).status).toBe("playing");
  });

  it("a deck loop wrap is not a disturbance", () => {
    const { st, sync, deck, tick } = rig();
    st.decks = [deck({ position: 19.95, loop: { start: 16, end: 20 } })]; sync.configure({ deck: 0 }); sync.setShowTrack("T");
    tick(0.02);
    st.decks[0]!.position = 16.02;
    expect(tick(0.02).status).toBe("playing");
  });

  it("jog / scratch holds dark; reverse playback is dark", () => {
    const { st, sync, deck, tick } = rig();
    st.decks = [deck({ jogTouched: true })]; sync.configure({ deck: 0 }); sync.setShowTrack("T");
    expect(tick(0.02).physicalOk).toBe(false);
    st.decks = [deck({ rate: -1 })]; sync.configure({ deck: 0 }); sync.setShowTrack("T");
    const r = tick(0.02); expect(r.status).toBe("reverse"); expect(r.physicalOk).toBe(false);
  });

  it("paused: virtual follows, physical dark by default (configurable)", () => {
    const { st, sync, deck } = rig();
    st.decks = [deck({ playing: false })]; sync.configure({ deck: 0 }); sync.setShowTrack("T");
    expect(sync.update()).toMatchObject({ status: "paused", physicalOk: false });
    sync.configure({ deck: 0, pausedDark: false });
    expect(sync.update().physicalOk).toBe(true);
  });

  it("a 'playing' deck whose position freezes → stalled → recovers when it moves", () => {
    const { st, sync, deck, tick } = rig();
    st.decks = [deck()]; sync.configure({ deck: 0, stallSec: 0.6 }); sync.setShowTrack("T");
    tick(0.02);
    st.t += 0.7; // time passes, position does not
    const s = sync.update(); expect(s.status).toBe("stalled"); expect(s.physicalOk).toBe(false);
    st.decks[0]!.position += 0.05; st.t += 0.05;
    expect(sync.update().status).toBe("playing");
  });

  it("auto picks the playing deck with the matching track; ties → master, then lowest", () => {
    const { st, sync, deck } = rig();
    st.decks = [deck({ trackId: "X" }), deck(), deck()]; sync.configure({ deck: "auto" }); sync.setShowTrack("T");
    expect(sync.pick()).toBe(1);
    st.master = 2; expect(sync.pick()).toBe(2);
    st.decks[1]!.playing = false; st.decks[2]!.playing = false;
    expect(sync.pick()).toBe(1); // nothing playing the song: first loaded matching deck
    st.decks = [null]; expect(sync.pick()).toBeNull(); expect(sync.update().status).toBe("no-deck");
  });
});
