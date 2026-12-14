import { describe, expect, it } from "vitest";
import { deck, liveWorld, type LiveWorld } from "./helpers/liveWorld";
import { recommend } from "../src/library/live/recommend";
import * as S from "../src/library/live/session";
import { resolveReference, referenceKey } from "../src/library/live/reference";
import { markPlayed, playedSet, statusOf, tickPlayed, unmarkPlayed } from "../src/library/live/played";
import { defaultMeaningfulPlay, emptyPlayed } from "../src/library/live/types";
import { commandForEvent, defaultToolbar, layoutToolbar, moveAction, shortcutConflicts, toggleAction, validatePrefs, SHORTCUT_COMMANDS } from "../src/library/live/prefs";
import { interpretLive } from "../src/library/live/liveNl";
import { relatedTracks, defaultRelatedOptions } from "../src/library/live/related";
import { PROFILES, scoreTrack } from "../src/library/live/ranking";

/** A family event: approved + clean only; several music stages with rising energy; one pool holding every track. */
function familyEvent(w: LiveWorld) {
  const e = w.events.create("Scouts", "scouts-xmas");
  w.events.update(e.id, (x) => ({ ...x, restrictions: { ...x.restrictions, familyApprovedOnly: true, cleanOnly: true, excludeExplicit: true } }));
  const all = w.tracks().map((t) => t.ref);
  w.events.addPool(e.id, null, { label: "Everything", role: "candidate", source: { kind: "tracks", refs: all }, mode: "dynamic" });
  w.events.activate(e.id);
  return w.events.get(e.id)!;
}
const refsOf = (s: { items: { ref: string }[] }) => s.items.map((i) => i.ref);

describe("live context and event activation", () => {
  it("starting a session mirrors the active event and stage without changing either", () => {
    const w = liveWorld(); familyEvent(w); const active = { ...w.events.getActive() };
    const s = w.live.start();
    expect(s.eventId).toBe(active.eventId); expect(s.stageId).toBe(active.stageId); expect(w.events.getActive()).toEqual(active);
  });
  it("supports a performance without an event (library scope and reference deck)", () => {
    const w = liveWorld(); w.setDecks([deck(0, "t5")]); const s = w.live.start();
    expect(s.eventId).toBeNull(); expect(w.live.event()).toBeNull(); expect(w.live.scope().kind).toBe("library");
    const r = w.live.run("maintain"); expect(r.items.length).toBeGreaterThan(0); expect(r.scope.kind).toBe("library");
  });
});

describe("session lifecycle and stage timing", () => {
  it("runs, pauses, resumes and ends with a frozen clock", () => {
    const w = liveWorld(); familyEvent(w); w.live.start();
    w.advance(60_000); expect(S.clock(w.live.session!, w.now())).toBe(60_000);
    w.live.pause(); w.advance(120_000); expect(S.clock(w.live.session!, w.now())).toBe(60_000);
    w.live.resume(); w.advance(30_000); expect(S.clock(w.live.session!, w.now())).toBe(90_000);
    w.live.end(); const end = S.clock(w.live.session!, w.now()); w.advance(999_999); expect(S.clock(w.live.session!, w.now())).toBe(end);
  });
  it("a stage timer only produces an advisory notice; it never advances the stage", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    const first = e.stages.find((s) => s.kind === "music")!;
    w.advance(first.minutes * 60_000 + 1000);
    const ns = w.live.notices(); expect(ns.some((n) => n.kind === "stage-due")).toBe(true);
    expect(w.live.session!.stageId).toBe(first.id); expect(w.events.getActive().stageId).toBe(first.id);
    w.live.dismissNotice(ns[0]!.key); expect(w.live.notices().some((n) => n.key === ns[0]!.key)).toBe(false);
  });
  it("postponed reminders return after the delay", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    w.advance(e.stages[0]!.minutes * 60_000 + 1000); const k = w.live.notices()[0]!.key;
    w.live.postponeNotice(k, 5); expect(w.live.notices().some((n) => n.key === k)).toBe(false);
    w.advance(5 * 60_000 + 1); expect(w.live.notices().some((n) => n.key === k)).toBe(true);
  });
  it("manual progression, extend/shorten, return to previous stage; the plan itself is never rewritten", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); const [a, b] = e.stages;
    w.advance(10 * 60_000); w.live.nextStage(); expect(w.live.session!.stageId).toBe(b!.id);
    w.advance(5 * 60_000); w.live.previousStage(); expect(w.live.session!.stageId).toBe(a!.id);
    expect(Math.round(S.stageElapsedMs(w.live.session!, a!.id, w.now()) / 60_000)).toBe(10);       // earlier time is kept
    w.live.extendStage(7); w.live.shortenStage(2); expect(w.live.session!.adjustments[a!.id]).toBe(5);
    const t = w.live.timing()!; expect(t.differenceMin).toBe(5); expect(t.plannedEventMin).toBe(e.stages.reduce((n, s) => n + s.minutes, 0));
    expect(w.events.get(e.id)!.stages[0]!.minutes).toBe(a!.minutes);
  });
  it("only optional stages can be skipped", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    const required = e.stages.find((s) => !s.optional)!;
    w.live.skipStage(required.id); expect(w.live.session!.skipped).toEqual([]);
    w.events.patchStage(e.id, e.stages[1]!.id, { optional: true }); w.live.skipStage(e.stages[1]!.id); expect(w.live.session!.skipped).toContain(e.stages[1]!.id);
  });
  it("finishing a stage early records the real length and moves on only because the DJ asked", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.advance(4 * 60_000); w.live.finishStageEarly();
    expect(w.live.session!.stageId).toBe(e.stages[1]!.id); expect(w.live.session!.adjustments[e.stages[0]!.id]).toBe(4 - e.stages[0]!.minutes);
  });
  it("saving timing is explicit and can target a reusable copy", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.live.extendStage(10);
    expect(w.events.get(e.id)!.stages[0]!.minutes).toBe(e.stages[0]!.minutes);
    const copy = w.live.saveTiming(true)!; expect(copy.id).not.toBe(e.id); expect(copy.stages[0]!.minutes).toBe(e.stages[0]!.minutes + 10); expect(w.events.get(e.id)!.stages[0]!.minutes).toBe(e.stages[0]!.minutes);
    w.live.saveTiming(false); expect(w.events.get(e.id)!.stages[0]!.minutes).toBe(e.stages[0]!.minutes + 10);
  });
  it("persists and recovers a session, pausing the clock for time the app was closed", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.advance(30_000); w.live.flush();
    w.advance(3 * 60 * 60_000);
    const again = w.mk(); again.load();
    expect(again.session!.id).toBe(w.live.session!.id); expect(again.session!.paused).toBe(true);
    expect(S.clock(again.session!, w.now())).toBeLessThan(60_000); expect(again.recoveryNote).toMatch(/paused/);
  });
  it("a saved session whose event was deleted is dropped; one whose event exists is restored (load only after events have loaded)", async () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.live.flush();
    const ok = w.mk(); ok.load(); expect(ok.session?.eventId).toBe(e.id);
    await w.events.remove(e.id); const gone = w.mk(); gone.load(); expect(gone.session).toBeNull();
  });
  it("a damaged saved session is dropped, not a crash", () => { const w = liveWorld(); w.sessionKv.v = "{not json"; const again = w.mk(); expect(() => again.load()).not.toThrow(); expect(again.session).toBeNull(); });
  it("feedback is per track and stage, and correctable", () => {
    const w = liveWorld(); familyEvent(w); w.live.start();
    w.live.rate("t2", 3); w.live.rate("t2", 5); expect(w.live.session!.feedback).toHaveLength(1); expect(w.live.session!.feedback[0]!.rating).toBe(5);
    w.live.undoRating(w.live.session!.feedback[0]!.id); expect(w.live.session!.feedback).toHaveLength(0);
  });
});

describe("reference deck selection", () => {
  const w = liveWorld(); const look = (r: string) => w.deps.byRef(r), intel = (r: string) => w.intel().records[r];
  const m = defaultMeaningfulPlay();
  it("auto chooses the audible playing deck, not merely a playing one", () => {
    const r = resolveReference("auto", [deck(0, "t1", { outputGain: 0 }), deck(1, "t2", { outputGain: 0.8 })], look, intel, m);
    expect(r.deck).toBe(1); expect(r.basis).toBe("auto-audible"); expect(r.audible).toBe(true);
  });
  it("a playing-but-silent deck is flagged, not assumed audible", () => {
    const r = resolveReference("auto", [deck(0, "t1", { outputGain: 0 })], look, intel, m); expect(r.basis).toBe("auto-playing-silent"); expect(r.audible).toBe(false);
  });
  it("unknown audibility is never treated as audible", () => { expect(resolveReference("auto", [deck(0, "t1", { outputGain: null })], look, intel, m).audible).toBe(false); });
  it("manual selection, empty deck and no decks give meaningful empty states", () => {
    expect(resolveReference(2, [deck(2, "t3")], look, intel, m).basis).toBe("manual");
    expect(resolveReference(3, [deck(3, null)], look, intel, m).note).toMatch(/no track/i);
    expect(resolveReference("auto", [], look, intel, m).basis).toBe("none");
  });
  it("is stable under tiny tempo movement but changes for a real one", () => {
    const base = resolveReference(0, [deck(0, "t1", { bpm: 120 })], look, intel, m);
    expect(referenceKey({ ...base, bpm: 120.4 })).toBe(referenceKey(base)); expect(referenceKey({ ...base, bpm: 126 })).not.toBe(referenceKey(base));
  });
  it("reads energy from the DJ rating, never from BPM", () => { expect(resolveReference(0, [deck(0, "t10", { bpm: 175 })], look, intel, m).energy).toBeNull(); });
});

describe("energy quick actions", () => {
  it("Raise / Maintain / Lower use the reference energy", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.setDecks([deck(0, "t4")]); w.live.setPrefs({ scope: { kind: "event" } });      // t4 energy 5
    const up = w.live.run("raise"), same = w.live.run("maintain"), down = w.live.run("lower");
    const e = (r: string) => w.intel().records[r]!.energy!;
    expect(up.items.length && up.items.every((i) => e(i.ref) > 5)).toBeTruthy();
    expect(same.items.length && same.items.every((i) => Math.abs(e(i.ref) - 5) <= 1)).toBeTruthy();
    expect(down.items.length && down.items.every((i) => e(i.ref) < 5)).toBeTruthy();
    expect(up.items[0]!.reasons.join(" ")).toMatch(/Energy/);
  });
  it("falls back to the stage target with no reference, and asks for input when neither exists", () => {
    const w = liveWorld(); w.live.start(); expect(w.live.run("raise").needsInput).toMatch(/Load a track/);
    const w2 = liveWorld(); familyEvent(w2); w2.live.start(); const r = w2.live.run("raise"); expect(r.needsInput).toBeNull(); expect(r.notes.join(" ")).toMatch(/stage target/);
  });
  it("tracks without energy are left out of an energy search and counted, not treated as energy 0", () => {
    const w = liveWorld(); w.setDecks([deck(0, "t4")]); w.live.start();
    const r = w.live.run("lower"); expect(r.notes.join(" ")).toMatch(/no energy rating/); expect(refsOf(r)).not.toContain("t10");
  });
  it("the configurable step moves the target (two points)", () => {
    const w = liveWorld(); w.setDecks([deck(0, "t2")]); w.live.start();          // energy 3
    const avg = (a: { items: { ref: string }[] }) => { const x = a.items.slice(0, 5).map((i) => w.intel().records[i.ref]!.energy!); return x.reduce((n, v) => n + v, 0) / x.length; };
    const one = avg(w.live.run("raise")); w.live.setPrefs({ params: { ...w.live.prefs.params, energyStep: 2 } });
    const two = w.live.run("raise"); expect(two.items.every((i) => w.intel().records[i.ref]!.energy! > 3)).toBe(true); expect(avg(two)).toBeGreaterThan(one);
  });
});

describe("floor fillers, sing-alongs, rescue floor, last song", () => {
  it("Floor Fillers needs danceability or a floor-filler tag and never claims proven crowd response", () => {
    const w = liveWorld(); w.setDecks([deck(0, "t4")]); w.live.start(); const r = w.live.run("floor");
    expect(r.items.length).toBeGreaterThan(0); expect(r.items.every((i) => (w.intel().records[i.ref]!.danceability ?? 0) >= 6)).toBe(true);
    expect(r.items[0]!.limited.join(" ")).toMatch(/no audience-response history/); expect(r.items[0]!.reasons.join(" ")).not.toMatch(/crowd|worked|proven/i);
  });
  it("Sing-Alongs filters on the sing-along rating", () => {
    const w = liveWorld(); w.live.start(); const r = w.live.run("singalong");
    expect(r.items.length).toBeGreaterThan(0); expect(r.items.every((i) => (w.intel().records[i.ref]!.singalong ?? 0) >= 6)).toBe(true);
  });
  it("Rescue Floor returns familiar, energetic tracks and can use a dedicated crate", () => {
    const w = liveWorld(); w.live.start(); const r = w.live.run("rescue");
    expect(r.items.length).toBeGreaterThan(0);
    for (const i of r.items) { const x = w.intel().records[i.ref]!; expect(x.familiarity! >= 7 && x.energy! >= 7 && x.danceability! >= 6).toBe(true); }
    w.setCollections([w.crate("c1", ["t8", "t9", "t1"])]); w.live.setPrefs({ params: { ...w.live.prefs.params, rescueCollectionId: "c1" } });
    expect(refsOf(w.live.run("rescue")).every((x) => ["t8", "t9", "t1"].includes(x))).toBe(true);
  });
  it("Last Song surfaces user-chosen final candidates, still gated by restrictions", () => {
    const w = liveWorld(); familyEvent(w); w.live.start();
    w.live.setPrefs({ params: { ...w.live.prefs.params, finalRefs: ["t8", "t7"] } });      // t8 approved+clean, t7 explicit + unreviewed
    const r = w.live.run("lastSong"); expect(refsOf(r)).toContain("t8"); expect(refsOf(r)).not.toContain("t7");
    expect(r.excluded.some((x) => x.ref === "t7")).toBe(true);
  });
});

describe("Mixable Now", () => {
  it("matches BPM, key or both, with half/double time and configurable tolerance", () => {
    const w = liveWorld(); w.live.start(); w.setDecks([deck(0, "t20", { bpm: 120, key: "5A" })]);
    const both = w.live.run("mixable"); expect(both.items.length).toBeGreaterThan(0);
    for (const i of both.items) { const bpm = i.track.bpm!; expect([bpm, bpm * 2, bpm / 2].some((b) => Math.abs(b - 120) / 120 <= 0.06 + 1e-9)).toBe(true); expect(["5A", "4A", "6A", "5B"]).toContain(i.track.camelot); }
    w.live.setPrefs({ params: { ...w.live.prefs.params, mixMode: "bpm", halfDouble: false, bpmTolerancePct: 1 } });
    const tight = w.live.run("mixable"); expect(tight.items.length).toBeGreaterThan(0); expect(tight.items.every((i) => Math.abs(i.track.bpm! - 120) / 120 <= 0.0101)).toBe(true);
    w.live.setPrefs({ params: { ...w.live.prefs.params, mixMode: "key" } });
    expect(w.live.run("mixable").items.every((i) => ["5A", "4A", "6A"].includes(i.track.camelot!))).toBe(true);
  });
  it("half/double-time is honoured when enabled", () => {
    const w = liveWorld(); w.setTracks([...w.tracks(), { ...w.tracks()[0]!, ref: "slow", title: "Slow", bpm: 60 }]); w.live.start(); w.setDecks([deck(0, "t20", { bpm: 120, key: null })]);
    w.live.setPrefs({ params: { ...w.live.prefs.params, mixMode: "bpm", halfDouble: true } }); expect(refsOf(w.live.run("mixable", { limit: 500 }))).toContain("slow");
    w.live.setPrefs({ params: { ...w.live.prefs.params, halfDouble: false } }); expect(refsOf(w.live.run("mixable", { limit: 500 }))).not.toContain("slow");
  });
  it("needs a reference with BPM/key", () => { const w = liveWorld(); w.live.start(); expect(w.live.run("mixable").needsInput).toMatch(/Load a track/); });
  it("uses the deck's effective tempo (pitch) rather than the file BPM when provided", () => {
    const w = liveWorld(); w.live.start(); w.setDecks([deck(0, "t0", { bpm: 140, key: "1A" })]); expect(w.live.reference().bpm).toBe(140);
  });
});

describe("genre, decade, surprise and next stage", () => {
  it("Change Genre / Decade keep the event restrictions", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.live.setPrefs({ params: { ...w.live.prefs.params, genre: "Disco", decade: "1990s" } });
    const g = w.live.run("genre"); expect(g.items.length).toBeGreaterThan(0);
    for (const i of g.items) { const r = w.intel().records[i.ref]!; expect(r.genre).toBe("Disco"); expect(r.familySuitability).toBe("approved"); expect(r.contentStatus).toBe("clean"); }
    const d = w.live.run("decade"); expect(d.items.length).toBeGreaterThan(0); for (const i of d.items) expect(Math.floor(w.intel().records[i.ref]!.year! / 10) * 10).toBe(1990);
  });
  it("asks which genre/decade when none is chosen", () => { const w = liveWorld(); w.live.start(); expect(w.live.run("genre").needsInput).toMatch(/genre/i); expect(w.live.run("decade").needsInput).toMatch(/decade/i); });
  it("Surprise Me is varied between presses and deterministic for a given seed", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "event" } });
    const a = refsOf(w.live.run("surprise")), b = refsOf(w.live.run("surprise"));
    expect(a.length).toBeGreaterThan(5); expect(a).not.toEqual(b);
    const w2 = liveWorld(); familyEvent(w2); w2.live.start(); expect(refsOf(recommend("surprise", { ...w2.live.inputs({ kind: "event" }), seed: "x" }))).toEqual(refsOf(recommend("surprise", { ...w2.live.inputs({ kind: "event" }), seed: "x" })));
  });
  it("Next Stage previews the following stage without changing the active one", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    const before = w.live.session!.stageId, r = w.live.run("nextStage");
    expect(r.notes.join(" ")).toMatch(/active stage has not changed/); expect(w.live.session!.stageId).toBe(before); expect(w.events.getActive().stageId).toBe(before);
    expect(r.items.length).toBeGreaterThan(0); expect(e.stages.length).toBeGreaterThan(1);
  });
});

describe("search scope", () => {
  it("expands stage → event → backup → library and says which scope is in use", () => {
    const w = liveWorld(); familyEvent(w); w.live.start();
    expect(w.live.scope().kind).toBe("stage"); expect(w.live.expandSearch()!.kind).toBe("event"); expect(w.live.expandSearch()!.kind).toBe("backup"); expect(w.live.expandSearch()!.kind).toBe("library"); expect(w.live.expandSearch()).toBeNull();
    expect(w.live.run("surprise").scopeLabel).toBe("Entire library");
  });
  it("widening to the whole library never relaxes mandatory restrictions", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "library" } });
    const r = w.live.run("surprise", { limit: 500 });
    expect(r.items.length).toBeGreaterThan(0);
    for (const i of r.items) { const x = w.intel().records[i.ref]!; expect(x.familySuitability).toBe("approved"); expect(x.contentStatus).toBe("clean"); }
    expect(r.excludedCount).toBeGreaterThan(0); expect(r.excluded[0]!.reasons.length).toBeGreaterThan(0);
  });
  it("supports crate and folder scopes", () => {
    const w = liveWorld(); w.live.start();
    const folder = { ...w.crate("f1", []), kind: "folder" as const }, child = { ...w.crate("c2", ["t2", "t4"]), parentId: "f1" };
    w.setCollections([w.crate("c1", ["t1", "t3"]), folder, child]);
    expect(refsOf(recommend("notPlayed", { ...w.live.inputs({ kind: "collection", id: "c1" }) })).sort()).toEqual(["t1", "t3"]);
    expect(refsOf(recommend("notPlayed", { ...w.live.inputs({ kind: "folder", id: "f1" }) })).sort()).toEqual(["t2", "t4"]);
  });
  it("backup scope uses backup pools only and says so when there are none", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "backup" } });
    expect(w.live.run("surprise").notes.join(" ")).toMatch(/no backup pools/);
    w.events.addPool(e.id, null, { label: "Backup", role: "backup", source: { kind: "tracks", refs: ["t8", "t6", "t7"] }, mode: "dynamic" });
    const r = w.live.run("notPlayed"); expect(refsOf(r).sort()).toEqual(["t6", "t8"]); expect(r.items.every((i) => i.flags.backup)).toBe(true);
  });
});

describe("mandatory event restrictions", () => {
  it("are enforced on every action regardless of overrides, locks, must-play, requests or manual selection", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    const bad = "t7", st = e.stages[0]!;                                  // explicit + unreviewed
    w.events.setStageTracks(e.id, st.id, "locked", [bad], true); w.events.setStageTracks(e.id, st.id, "selected", [bad], true);
    w.events.addMustPlay(e.id, bad, { stageId: st.id }); w.events.addRequest(e.id, { song: "Song 7", ref: bad, priority: 1 });
    w.live.setPrefs({ params: { ...w.live.prefs.params, finalRefs: [bad] } });
    for (const a of ["raise", "maintain", "lower", "floor", "singalong", "rescue", "mixable", "surprise", "lastSong", "requests", "mustPlay", "notPlayed", "nextStage"] as const) {
      w.setDecks([deck(0, "t4", { bpm: 107, key: "5A" })]); const r = w.live.run(a, { limit: 1000 }); expect(refsOf(r), a).not.toContain(bad);
    }
    expect(w.live.run("mustPlay").excluded.map((x) => x.ref)).toContain(bad);       // visible as a conflict, not silently dropped
  });
  it("unknown family suitability and unverified content do not satisfy the requirements", () => {
    const w = liveWorld(); familyEvent(w); w.live.start();
    for (const i of w.live.run("surprise", { limit: 1000 }).items) { const x = w.intel().records[i.ref]!; expect(x.familySuitability).toBe("approved"); expect(x.contentStatus).toBe("clean"); }
  });
  it("a metadata change that breaks a restriction is honoured immediately (no stale eligibility)", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "event" } }); expect(refsOf(w.live.run("notPlayed", { limit: 500 }))).toContain("t8");
    w.setIntel({ t8: { contentStatus: "explicit" } }); expect(refsOf(w.live.run("notPlayed", { limit: 500 }))).not.toContain("t8");
  });
  it("do-not-play entries are honoured", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "event" } }); w.events.addDoNotPlay(e.id, { kind: "track", value: "t8" });
    expect(refsOf(w.live.run("notPlayed", { limit: 500 }))).not.toContain("t8");
  });
  it("staging is revalidated immediately before hand-off", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); expect(w.live.checkForStaging(["t8"]).allowed).toEqual(["t8"]);
    w.setIntel({ t8: { familySuitability: "unsuitable" } }); const chk = w.live.checkForStaging(["t8", "t6"]);
    expect(chk.allowed).toEqual(["t6"]); expect(chk.refused[0]!.ref).toBe("t8"); expect(chk.refused[0]!.reasons[0]).toMatch(/unsuitable/);
  });
});

describe("ranking, explanations and stability", () => {
  const sample = () => { const w = liveWorld(); familyEvent(w); w.live.start(); w.live.setPrefs({ scope: { kind: "event" } }); w.setDecks([deck(0, "t4", { bpm: 124, key: "5A" })]); return w; };
  it("is deterministic: identical inputs give identical order", () => { const w = sample(); expect(refsOf(w.live.run("maintain"))).toEqual(refsOf(w.live.run("maintain"))); });
  it("ties are broken stably (title, artist, ref)", () => {
    const w = liveWorld(); w.live.start(); const a = refsOf(w.live.run("notPlayed", { limit: 500 })), b = refsOf(w.live.run("notPlayed", { limit: 500 }));
    expect(a).toEqual(b);
  });
  it("labels fit as relative and never gives missing data a zero", () => {
    const w = liveWorld(); w.live.start(); w.setDecks([deck(0, "t4")]);
    const unrated = w.live.run("notPlayed", { limit: 500 }).items.find((i) => i.ref === "t10"); expect(unrated).toBeTruthy();
    expect(unrated!.limited.join(" ")).toMatch(/Energy is unclassified/); expect(unrated!.factors.find((f) => f.id === "energy")!.score).toBeNull();
    expect(w.live.explain(unrated!).join("\n")).toMatch(/not a prediction of audience reaction/);
  });
  it("sparse evidence is pulled toward neutral so one glowing field cannot dominate", () => {
    const w = liveWorld(); w.live.start(); const ref = w.live.reference();
    const mk = (id: string, r: object) => scoreTrack({ track: { ...w.tracks()[0]!, ref: id, bpm: null, camelot: null, key: null }, rec: { ...w.intel().records.t0!, ref: id, energy: null, danceability: null, singalong: null, genre: null, year: null, familiarity: null, ...r }, weights: PROFILES[0]!.weights, ref, target: { energy: 5, energyBasis: "test" }, stage: null, prefs: { genres: [], decades: [], mood: "", halfDouble: true }, flags: { played: false, request: null, mustPlay: false, backup: false, pinned: false, locked: false }, requestPriority: null, tagNames: [], purposePattern: null, inPool: null });
    const sparse = mk("a", { familiarity: 10 }), rich = mk("b", { familiarity: 10, danceability: 10, singalong: 10, energy: 5 });
    expect(sparse.evidence).toBeLessThan(rich.evidence); expect(sparse.fit).toBeLessThan(rich.fit);
  });
  it("explanations come from real inputs: must-play, request, pool, unplayed", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.events.addMustPlay(e.id, "t8", { stageId: e.stages[0]!.id }); w.events.addRequest(e.id, { song: "Song 8", ref: "t8", priority: 1 });
    const it = w.live.run("surprise", { limit: 500 }).items.find((i) => i.ref === "t8")!; const txt = it.reasons.join(" | ");
    expect(txt).toMatch(/must-play/i); expect(txt).toMatch(/audience request/); expect(txt).toMatch(/Not yet played/); expect(txt).not.toMatch(/crowd|audience (loved|enjoy)/i);
  });
  it("pinned tracks stay on top; dismissed ones disappear", () => {
    const w = sample(); const first = w.live.run("maintain").items, last = first[first.length - 1]!.ref;
    w.live.pin(last); expect(w.live.run("maintain").items[0]!.ref).toBe(last);
    w.live.dismiss(last); expect(refsOf(w.live.run("maintain"))).not.toContain(last);
  });
  it("stale results are detectable", () => { const w = sample(); const a = w.live.run("raise"), b = w.live.run("lower"); expect(w.live.isCurrent(a.seq)).toBe(false); expect(w.live.isCurrent(b.seq)).toBe(true); });
  it("every profile produces a ranking, including Custom", () => {
    const w = sample(); for (const p of PROFILES) { w.live.setPrefs({ profileId: p.id }); expect(w.live.run("surprise", { limit: 5 }).items.length).toBeGreaterThan(0); }
    w.live.setPrefs({ profileId: "custom", customWeights: { ...PROFILES[0]!.weights, energy: 0 } }); expect(w.live.run("notPlayed").items.length).toBeGreaterThan(0);
  });
});

describe("related tracks", () => {
  it("combines relationships with AND, reports unsupported ones, and keeps restrictions", () => {
    const w = liveWorld(); const e = familyEvent(w); const seed = w.deps.byRef("t4")!;
    const r = relatedTracks(seed, w.events.env(), () => undefined, { ...defaultRelatedOptions(), relations: ["energy", "genre"], event: e });
    expect(r.hits.length).toBeGreaterThan(0); for (const h of r.hits) { expect(h.matched).toEqual(["energy", "genre"]); expect(w.intel().records[h.track.ref]!.familySuitability).toBe("approved"); }
    expect(r.hidden).toBeGreaterThan(0);
    const none = relatedTracks(w.deps.byRef("t10")!, w.events.env(), () => undefined, { ...defaultRelatedOptions(), relations: ["energy"], event: null });
    expect(none.unsupported).toEqual(["energy"]); expect(none.hits).toEqual([]);          // never invents a relationship
  });
  it("finds alternative versions only on identical title and artist", () => {
    const w = liveWorld(); w.setTracks([...w.tracks(), { ...w.tracks()[3]!, ref: "alt3" }]);
    const r = relatedTracks(w.deps.byRef("t3")!, w.events.env(), () => undefined, { ...defaultRelatedOptions(), relations: ["version"], event: null }); expect(r.hits.map((h) => h.track.ref)).toEqual(["alt3"]);
  });
});

describe("meaningful-play detection", () => {
  const ctx = (now: number, o = {}) => ({ now, stageId: "s", eventId: "e", autoDjRunning: false, durationOf: () => 200, threshold: defaultMeaningfulPlay(), ...o });
  const run = (decks: ReturnType<typeof deck>[], secs: number, state = emptyPlayed()) => { let st = state, last: number | null = null; for (let k = 0; k <= secs; k++) { st = tickPlayed(st, decks, last, ctx(k * 1000)).state; last = k * 1000; } return st; };
  it("counts only after audible playing time, not on load or brief audition", () => {
    expect(playedSet(run([deck(0, "a")], 10)).has("a")).toBe(false); expect(playedSet(run([deck(0, "a")], 61)).has("a")).toBe(true);
  });
  it("muted / silent / unknown-audibility playback is not counted automatically", () => {
    expect(playedSet(run([deck(0, "a", { outputGain: 0 })], 300)).has("a")).toBe(false);
    const unk = run([deck(0, "a", { outputGain: null })], 300); expect(playedSet(unk).has("a")).toBe(false); expect(statusOf(unk, "a")).toBe("unconfirmed");
  });
  it("a loaded but stopped deck (cue / preview) accrues nothing", () => { expect(playedSet(run([deck(0, "a", { playing: false })], 300)).size).toBe(0); });
  it("short tracks use a fraction of their length", () => {
    let st = emptyPlayed(), last: number | null = null; for (let k = 0; k <= 15; k++) { st = tickPlayed(st, [deck(0, "s")], last, ctx(k * 1000, { durationOf: () => 40 })).state; last = k * 1000; }
    expect(playedSet(st).has("s")).toBe(true);
  });
  it("a long stall (sleep) is capped rather than counted as play time", () => {
    let st = tickPlayed(emptyPlayed(), [deck(0, "a")], null, ctx(0)).state; st = tickPlayed(st, [deck(0, "a")], 0, ctx(3_600_000)).state; expect(playedSet(st).has("a")).toBe(false);
  });
  it("manual mark and undo override the automatic result", () => {
    let st = run([deck(0, "a")], 61); expect(playedSet(st).has("a")).toBe(true);
    st = unmarkPlayed(st, "a"); expect(playedSet(st).has("a")).toBe(false); st = markPlayed(st, "a"); expect(statusOf(st, "a")).toBe("manual");
  });
  it("records whether Auto DJ was driving", () => { expect(tickPlayed(emptyPlayed(), [deck(0, "a")], 0, ctx(1000, { autoDjRunning: true })).state.obs[0]!.mode).toBe("auto-dj"); });
  it("the service counts a track once and completes ONE matching request (undoable)", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    w.events.addRequest(e.id, { song: "Song 8", ref: "t8", priority: 2 }); w.events.addRequest(e.id, { song: "Song 8", ref: "t8", priority: 3 });
    w.setDecks([deck(0, "t8")]); for (let k = 0; k < 70; k++) { w.advance(1000); w.live.tick(); }
    expect(w.live.played().has("t8")).toBe(true);
    const reqs = w.events.get(e.id)!.requests; expect(reqs.filter((r) => r.status === "completed")).toHaveLength(1); expect(reqs.filter((r) => r.status === "matched")).toHaveLength(1);
    expect(w.live.undoRequestChange()).toBe(true); expect(w.events.get(e.id)!.requests.every((r) => r.status === "matched")).toBe(true);
  });
  it("a paused session accrues nothing", () => {
    const w = liveWorld(); w.live.start(); w.live.pause(); w.setDecks([deck(0, "t8")]); for (let k = 0; k < 120; k++) { w.advance(1000); w.live.tick(); } expect(w.live.played().size).toBe(0);
  });
  it("previewing never marks played; hiding / only / deprioritise follow the session", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.setDecks([deck(0, "t8", { playing: false })]); for (let k = 0; k < 120; k++) { w.advance(1000); w.live.tick(); }
    expect(w.live.played().size).toBe(0);
    w.live.setPrefs({ scope: { kind: "event" } }); w.live.markPlayed("t8"); w.live.setPrefs({ playedPolicy: "hide" }); expect(refsOf(w.live.run("surprise", { limit: 500 }))).not.toContain("t8");
    w.live.setPrefs({ playedPolicy: "only" }); expect(refsOf(w.live.run("surprise", { limit: 500 }))).toEqual(["t8"]);
    w.live.setPrefs({ playedPolicy: "deprioritise" }); const sing = w.live.run("singalong", { limit: 500 }).items; expect(sing.find((i) => i.ref === "t8")!.flags.played).toBe(true); expect(sing.findIndex((i) => i.ref === "t8")).toBeGreaterThan(sing.findIndex((i) => !i.flags.played));
  });
  it("played filtering leaves the underlying collections untouched", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.setCollections([w.crate("c1", ["t8", "t6"])]); w.live.markPlayed("t8"); w.live.setPrefs({ playedPolicy: "hide", scope: { kind: "collection", id: "c1" } });
    expect(refsOf(w.live.run("notPlayed"))).toEqual(["t6"]); expect(w.deps.collections()[0]!.refs).toEqual(["t8", "t6"]);
  });
  it("session state (played, pins) survives a restart", () => {
    const w = liveWorld(); familyEvent(w); w.live.start(); w.live.markPlayed("t8"); w.live.pin("t6"); w.live.flush();
    const again = w.mk(); again.load(); expect(again.played().has("t8")).toBe(true); expect(again.session!.pinned).toEqual(["t6"]);
  });
});

describe("requests and must-play", () => {
  it("requests: add quickly, change status with undo, ineligible ones surface as exclusions", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    const ev = w.live.addRequest("Song 8", "Artist 3", { ref: "t8", priority: 1 })!, id = ev.requests[0]!.id;
    w.live.addRequest("Song 7", "", { ref: "t7" });
    const r = w.live.run("requests"); expect(refsOf(r)).toEqual(["t8"]); expect(r.excluded.map((x) => x.ref)).toEqual(["t7"]);
    w.live.setRequestStatus(id, "declined"); expect(w.events.get(e.id)!.requests[0]!.status).toBe("declined"); expect(refsOf(w.live.run("requests"))).toEqual([]);
    expect(w.live.undoRequestChange()).toBe(true); expect(w.events.get(e.id)!.requests[0]!.status).toBe("matched");
  });
  it("must-play: outstanding only; conflicts and unavailable tracks raise advisory notices", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start();
    w.events.addMustPlay(e.id, "t8", { stageId: e.stages[0]!.id }); w.events.addMustPlay(e.id, "t7"); w.events.addMustPlay(e.id, "gone");
    expect(refsOf(w.live.run("mustPlay"))).toEqual(["t8"]);
    const kinds = w.live.notices().map((n) => n.kind); expect(kinds).toContain("must-play-conflict"); expect(kinds).toContain("must-play-unavailable");
    w.live.markPlayed("t8"); expect(refsOf(w.live.run("mustPlay"))).toEqual([]);
  });
  it("must-play reminder when the preferred stage is ending; none after the session ends", () => {
    const w = liveWorld(); const e = familyEvent(w); w.live.start(); w.events.addMustPlay(e.id, "t8", { stageId: e.stages[0]!.id });
    w.advance((e.stages[0]!.minutes - 3) * 60_000); expect(w.live.notices().some((n) => n.kind === "must-play-stage-ending")).toBe(true);
    w.live.end(); expect(w.live.notices()).toEqual([]);
  });
  it("requests/must-play need an active event", () => { const w = liveWorld(); w.live.start(); expect(w.live.run("requests").needsInput).toMatch(/active event/); });
});

describe("toolbar, shortcuts and offline natural language", () => {
  it("toolbar: show/hide, reorder, favourites, overflow and reset", () => {
    let t = defaultToolbar(); const L = () => layoutToolbar(t);
    expect(L().inline.length).toBe(8); expect(L().overflow.length).toBe(7);
    t = toggleAction(t, "raise"); expect(L().inline).not.toContain("raise"); expect(L().overflow).not.toContain("raise");
    t = moveAction(t, "surprise", -1); t = { ...t, favourites: ["surprise"] }; expect(L().inline[0]).toBe("surprise");
    expect(validatePrefs({ toolbar: { order: ["nope", "raise"], hidden: ["zzz"], mode: "weird" } }).toolbar.order.length).toBe(15);
    expect(validatePrefs({}).toolbar).toEqual(defaultToolbar());
  });
  it("default shortcuts do not collide with deck, mixer, workspace or each other", () => {
    expect(shortcutConflicts({})).toEqual([]); expect(shortcutConflicts({ "live.refresh": "Ctrl+Alt+KeyR" }).length).toBeGreaterThan(0); expect(shortcutConflicts({ "live.refresh": "Space" }).length).toBe(1);
  });
  it("shortcuts never fire while typing", () => {
    const ev = (target: unknown) => ({ code: "KeyR", ctrlKey: true, altKey: true, shiftKey: false, target });
    expect(commandForEvent(ev({ tagName: "INPUT" }), {})).toBeNull(); expect(commandForEvent(ev({ tagName: "TEXTAREA" }), {})).toBeNull(); expect(commandForEvent(ev({ tagName: "DIV", isContentEditable: true }), {})).toBeNull();
    expect(commandForEvent(ev({ tagName: "DIV" }), {})).toBe("live.action.requests"); expect(SHORTCUT_COMMANDS.length).toBeGreaterThanOrEqual(11);
  });
  it("interprets common requests locally with visible chips and never invents an interpretation", () => {
    expect(interpretLive("give me something more energetic").action).toBe("raise");
    expect(interpretLive("find a familiar sing-along").action).toBe("singalong");
    const nineties = interpretLive("find something from the 90s that fits this stage"); expect(nineties.paramsPatch.decade).toBe("1990s"); expect(nineties.action).toBe("decade");
    expect(interpretLive("show me an alternative closing song").action).toBe("lastSong");
    expect(interpretLive("find something different without dropping the energy").action).toBe("maintain");
    expect(interpretLive("a family-approved track compatible with Deck A").chips.join(" ")).toMatch(/EVENT setting/);
    const none = interpretLive("flurble wibble"); expect(none.action).toBeNull(); expect(none.unmatched).toEqual(["flurble wibble"]);
  });
});

describe("safety: the live module is read-only toward playback", () => {
  it("has no import path to engine, Auto DJ, mixer, recording or lighting writers", async () => {
    const fs = await import("node:fs"), path = await import("node:path"); const dir = path.resolve(__dirname, "../src/library/live");
    for (const f of fs.readdirSync(dir)) { const src = fs.readFileSync(path.join(dir, f), "utf8"); expect(src, f).not.toMatch(/from "\.\.\/\.\.\/(autodj\/AutoDJ|lighting|recording|controllers|app)/); expect(src, f).not.toMatch(/\b(engine|decks?|mixer|autoDj|app|lighting)\.(loadTrack|play|pause|stop|setTempo|setEq|arm|start|load)\(/i); }
  });
});
