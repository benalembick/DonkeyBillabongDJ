import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../src/core/engine/types";
import type { DocKind, DocPersistence } from "../src/setstudio/DocStore";
import type { Collection } from "../src/library/CollectionStore";
import type { IntelligenceState, TrackIntelligence } from "../src/library/TrackIntelligenceStore";
import { newSmart } from "../src/library/query/smart";
import { emptyQuery } from "../src/library/query/model";
import { validateQuery } from "../src/library/query/validate";
import { EventService, validateEvent, type EventDeps } from "../src/library/events/EventStore";
import { EVENT_TEMPLATES, eventFromTemplate } from "../src/library/events/templates";
import { fitToDuration, layout, moveBoundary, moveStage, normaliseEnergy, setEnergy, targetAt, totalMinutes } from "../src/library/events/journey";
import { makeEvaluator } from "../src/library/events/eligibility";
import { matchRequest } from "../src/library/events/readiness";
import { applyProposal, draftFromDescription, proposeForEvent } from "../src/library/events/proposals";
import { explainCandidate } from "../src/library/events/pools";

const rec = (ref: string, o: Partial<TrackIntelligence> = {}): TrackIntelligence => ({ ref, genre: null, year: null, energy: null, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 1, provenance: {}, tagIds: [], ...o });
const trk = (i: number, o: Partial<TrackInfo> = {}): TrackInfo => ({ ref: `t${i}`, title: `Song ${i}`, artist: `Artist ${i % 5}`, album: "", source: "local", bpm: 120, key: "8A", durationMs: 200_000, energy: null, ...o } as TrackInfo);

class MemDocs implements DocPersistence {
  data = new Map<string, Map<string, unknown>>();
  async list(k: DocKind) { return [...(this.data.get(k)?.values() ?? [])].map((x) => structuredClone(x)); }
  async save(k: DocKind, d: { id: string }) { (this.data.get(k) ?? this.data.set(k, new Map()).get(k)!).set(d.id, structuredClone(d)); }
  async remove(k: DocKind, id: string) { this.data.get(k)?.delete(id); }
}

/** 40 tracks: energy 1–10 cycling; approved+clean for i%2==0; explicit for i%7==0; a few unrated. */
function world(n = 40) {
  let tracks: TrackInfo[] = Array.from({ length: n }, (_, i) => trk(i));
  const records: Record<string, TrackIntelligence> = {};
  for (let i = 0; i < n; i++) records[`t${i}`] = rec(`t${i}`, { energy: i % 11 === 10 ? null : (i % 10) + 1, familySuitability: i % 2 === 0 ? "approved" : "unreviewed", contentStatus: i % 7 === 0 ? "explicit" : i % 2 === 0 ? "clean" : "unverified", genre: i % 3 ? "Pop" : "Disco", year: 1980 + i });
  let intel: IntelligenceState = { records, tags: [], loaded: true, revision: 1 };
  let collections: Collection[] = [], playlists: { id: string; refs: string[] }[] = [];
  const deps: EventDeps = { tracks: () => tracks, byRef: (r) => tracks.find((t) => t.ref === r) ?? null, intel: () => intel, collections: () => collections, playlists: () => playlists };
  const docs = new MemDocs();
  const svc = new EventService(docs, deps);
  const setIntel = (patch: Record<string, Partial<TrackIntelligence>>) => { intel = { ...intel, revision: intel.revision + 1, records: { ...intel.records, ...Object.fromEntries(Object.entries(patch).map(([r, p]) => [r, { ...intel.records[r]!, ...p }])) } }; };
  const crate = (id: string, refs: string[]): Collection => ({ id, kind: "crate", name: id, parentId: null, position: 0, color: null, icon: null, description: "", pinned: false, favorite: false, refs, smart: null, createdAt: 1, updatedAt: 1 } as unknown as Collection);
  return { svc, docs, deps, setIntel, setCollections: (c: Collection[]) => { collections = c; }, setPlaylists: (p: typeof playlists) => { playlists = p; }, setTracks: (t: TrackInfo[]) => { tracks = t; }, crate, tracks: () => tracks };
}
const scouts = (w: ReturnType<typeof world>) => w.svc.create("Scouts", "scouts-xmas");

describe("events: creation, templates, lifecycle", () => {
  it("creates events from every template without creating crates, pools or tracks", () => {
    expect(EVENT_TEMPLATES.length).toBe(20);
    const w = world();
    for (const t of EVENT_TEMPLATES) { const e = w.svc.create(t.name, t.id); expect(e.pools).toEqual([]); expect(e.stages.every((s) => !s.pools.length && !s.selected.length)).toBe(true); expect(e.status).toBe("draft"); }
  });
  it("the Scouts Christmas template matches the specification and does not approve anything", () => {
    const e = eventFromTemplate("x", "scouts-xmas");
    expect(e.targetMinutes).toBe(120); expect(totalMinutes(e.stages)).toBe(120);
    expect(e.stages.map((s) => [s.minutes, s.energy.min, s.energy.max, s.suggestedCount])).toEqual([[15, 2, 4, 12], [20, 4, 6, 15], [25, 6, 8, 18], [25, 8, 10, 20], [20, 6, 9, 15], [15, 4, 8, 10]]);
    expect(e.restrictions.familyApprovedOnly && e.restrictions.cleanOnly).toBe(true);
    expect(e.profile.minAge).toBe(5); expect(e.profile.maxAge).toBe(18);
  });
  it("edits, duplicates (fresh ids, nothing staged), archives, restores and deletes without touching tracks", async () => {
    const w = world(); const e = scouts(w);
    w.svc.update(e.id, (x) => ({ ...x, profile: { ...x.profile, venue: "Hall" } }));
    w.svc.addMustPlay(e.id, "t2", { stageId: e.stages[0]!.id });
    const d = w.svc.duplicate(e.id)!;
    expect(d.id).not.toBe(e.id); expect(d.profile.venue).toBe("Hall"); expect(d.stages[0]!.id).not.toBe(e.stages[0]!.id);
    expect(d.mustPlay[0]!.stageId).toBe(d.stages[0]!.id);
    w.svc.archive(e.id); expect(w.svc.get(e.id)!.status).toBe("archived"); w.svc.restore(e.id); expect(w.svc.get(e.id)!.status).toBe("draft");
    await w.svc.remove(e.id); expect(w.svc.get(e.id)).toBeUndefined(); expect(w.tracks().length).toBe(40);
  });
  it("persists across a restart and migrates a sparse historical document", async () => {
    const w = world(); const e = scouts(w); w.svc.favorite(e.id, true); await w.svc.flush();
    const again = new EventService(w.docs, w.deps); await again.load();
    expect(again.get(e.id)!.favorite).toBe(true); expect(again.get(e.id)!.stages.length).toBe(6);
    const old = validateEvent({ id: "evt_old", name: "Old", stages: [{ id: "s1", name: "A", minutes: 10 }] });
    expect(old.restrictions.excludeExplicit).toBe(true); expect(old.stages[0]!.energy).toEqual({ min: 1, target: 5, max: 10 }); expect(old.coverageMultiplier).toBe(2.5);
    expect(() => validateEvent({ id: "bad" })).toThrow();
  });
});

describe("events: immutable Set Studio snapshots", () => {
  it("captures eligible candidates and versions refreshes without changing the original", () => {
    const w = world(); const e = scouts(w); const stage = e.stages[2]!;
    w.setCollections([w.crate("dance", ["t2", "t4", "t5"])]);
    w.svc.addPool(e.id, stage.id, { label: "Dance", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "dance" } });
    const first = w.svc.createStageSnapshot(e.id, stage.id)!;
    expect(first.version).toBe(1); expect(first.durationMinutes).toBe(stage.minutes);
    expect(first.candidates.some((c) => c.ref === "t5" && !c.eligible)).toBe(true);
    const frozenRefs = first.candidates.map((c) => c.ref);
    w.setCollections([w.crate("dance", ["t2", "t4", "t6"])]);
    const diff = w.svc.compareStageSnapshot(first)!;
    expect(diff.stale).toBe(true); expect(diff.addedEligible).toContain("t6"); expect(diff.removed).toContain("t5");
    expect(first.candidates.map((c) => c.ref)).toEqual(frozenRefs);
    expect(diff.current.version).toBe(2);
  });

  it("detects planning and mandatory restriction changes separately", () => {
    const w = world(); const e = scouts(w); const stage = e.stages[0]!;
    w.svc.setStageTracks(e.id, stage.id, "selected", ["t2"], true);
    const first = w.svc.createStageSnapshot(e.id, stage.id)!;
    w.svc.patchStage(e.id, stage.id, { minutes: stage.minutes + 10, energy: { min: 3, target: 5, max: 7 } });
    w.svc.update(e.id, (x) => ({ ...x, restrictions: { ...x.restrictions, excludedArtists: ["Artist 2"] } }));
    const diff = w.svc.compareStageSnapshot(first)!;
    expect(diff).toMatchObject({ stale: true, planningChanged: true, durationChanged: true, energyChanged: true, restrictionsChanged: true, eligibilityChanged: true });
  });
});

describe("events: journey maths", () => {
  it("stage durations, boundaries, reordering and non-music stages", () => {
    const e = eventFromTemplate("x", "wedding");
    const total = totalMinutes(e.stages); const segs = layout(e.stages);
    expect(segs.at(-1)!.endMin).toBe(total);
    const moved = moveBoundary(e.stages, 0, 10); expect(totalMinutes(moved)).toBe(total); expect(moved[0]!.minutes).toBe(e.stages[0]!.minutes + 10);
    expect(moveBoundary(e.stages, 0, -9999)[0]!.minutes).toBe(0);
    const re = moveStage(e.stages, 0, 3); expect(re[3]!.id).toBe(e.stages[0]!.id); expect(totalMinutes(re)).toBe(total);
    const ann = e.stages.find((s) => s.kind === "announcement")!; expect(ann.kind).toBe("announcement");
    const idx = e.stages.findIndex((s) => s.id === ann.id); const mid = layout(e.stages)[idx]!.startMin + 1;
    expect(targetAt(e.stages, mid)).toBe(e.stages[idx - 1]!.energy.target);   // an announcement holds the previous target
    expect(totalMinutes(fitToDuration(e.stages, 100))).toBe(100);
  });
  it("energy values stay ordered and within 1–10; multiple peaks are allowed", () => {
    expect(normaliseEnergy({ min: 8, target: 3, max: 2 })).toEqual({ min: 3, target: 3, max: 3 });
    expect(normaliseEnergy({ min: 0, target: 99, max: 99 })).toEqual({ min: 1, target: 10, max: 10 });
    const e = eventFromTemplate("x", "club"); expect(e.stages.filter((s) => s.energy.target >= 8).length).toBeGreaterThanOrEqual(2);
    const s = setEnergy(e.stages, e.stages[0]!.id, "min", 9); expect(s[0]!.energy.max).toBeGreaterThanOrEqual(9);
  });
  it("changing a stage duration immediately changes the planned total and the readiness plan", () => {
    const w = world(); const e = scouts(w); const before = w.svc.readiness(e.id)!.plannedMin;
    w.svc.patchStage(e.id, e.stages[0]!.id, { minutes: 45 });
    expect(w.svc.readiness(e.id)!.plannedMin).toBe(before + 30);
  });
});

describe("events: mandatory restrictions and eligibility", () => {
  it("family approval and verified-clean are required; unknown never passes; overrides, must-play, locks and selection do not bypass", () => {
    const w = world(); const e = scouts(w); const st = e.stages[2]!;     // Get Them Dancing 6–8
    const smart = { ...w.crate("smart1", []), kind: "crate", smart: newSmart({ ...emptyQuery(), conditions: [{ field: "energy", operator: "gte", value: 1 }] }, "crate", { includes: ["t1", "t3"] }) } as unknown as Collection;
    w.setCollections([smart]);
    w.svc.addPool(e.id, st.id, { label: "Smart", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "smart1" } });
    w.svc.setStageTracks(e.id, st.id, "locked", ["t1"], true);       // t1: unreviewed family
    w.svc.setStageTracks(e.id, st.id, "selected", ["t3"], true);
    w.svc.addMustPlay(e.id, "t5", { stageId: st.id });
    const res = w.svc.stageResults(e.id)[2]!;
    for (const ref of ["t1", "t3", "t5"]) { const c = res.candidates.find((x) => x.ref === ref)!; expect(c.eligible).toBe(false); expect(c.conflict).toBe(true); }
    expect(res.candidates.find((c) => c.ref === "t1")!.reasons.map((r) => r.code)).toContain("family-unreviewed");
    expect(res.eligible.every((c) => w.deps.intel().records[c.ref]!.familySuitability === "approved" && w.deps.intel().records[c.ref]!.contentStatus === "clean")).toBe(true);
    expect(w.svc.readiness(e.id)!.status).toBe("blocked");           // unresolved mandatory conflicts block readiness
  });
  it("approving metadata makes a track eligible, and the change is reflected without editing the event", () => {
    const w = world(); const e = scouts(w); const st = e.stages[2]!;
    w.svc.setStageTracks(e.id, st.id, "selected", ["t1"], true);
    expect(w.svc.stageResults(e.id)[2]!.candidates.find((c) => c.ref === "t1")!.eligible).toBe(false);
    w.setIntel({ t1: { familySuitability: "approved", contentStatus: "clean" } });
    expect(w.svc.stageResults(e.id)[2]!.candidates.find((c) => c.ref === "t1")!.eligible).toBe(true);
  });
  it("explicit, excluded artist/genre, do-not-play and unavailable files are excluded with explanations", () => {
    const w = world(); const e = w.svc.create("x", "blank");
    w.svc.update(e.id, (x) => ({ ...x, restrictions: { ...x.restrictions, excludedArtists: ["Artist 1"], excludedGenres: ["Disco"], cleanOnly: false } }));
    w.svc.addDoNotPlay(e.id, { kind: "track", value: "t4" });
    w.setTracks(w.tracks().map((t) => (t.ref === "t8" ? { ...t, unavailableReason: "missing" } : t)));
    const ev = makeEvaluator(w.svc.get(e.id)!, w.svc.env().ctx), codes = (i: number) => ev(w.deps.byRef(`t${i}`)!, w.deps.intel().records[`t${i}`]).map((r) => r.code);
    expect(codes(7)).toContain("content-explicit"); expect(codes(1)).toContain("excluded-artist"); expect(codes(3)).toContain("excluded-genre"); expect(codes(4)).toContain("do-not-play"); expect(codes(8)).toContain("unavailable");
  });
  it("a stage can tighten family approval but an event rule is never loosened", () => {
    const w = world(); const e = w.svc.create("x", "blank");
    w.svc.addStage(e.id, { name: "Kids", minutes: 10, min: 1, target: 5, max: 10 }); const st = w.svc.get(e.id)!.stages[0]!;
    w.svc.patchStage(e.id, st.id, { familyOnly: true });
    const ev = makeEvaluator(w.svc.get(e.id)!, w.svc.env().ctx, w.svc.get(e.id)!.stages[0]);
    expect(ev(w.deps.byRef("t1")!, w.deps.intel().records["t1"]).map((r) => r.code)).toContain("family-unreviewed");
  });
  it("must-play and do-not-play contradictions are reported, not silently resolved", () => {
    const w = world(); const e = scouts(w);
    w.svc.addMustPlay(e.id, "t2"); w.svc.addDoNotPlay(e.id, { kind: "track", value: "t2" });
    const rep = w.svc.readiness(e.id)!;
    expect(rep.items.find((i) => i.id === "mp-dnp")!.count).toBe(1); expect(rep.status).toBe("blocked");
    expect(w.svc.get(e.id)!.mustPlay).toHaveLength(1);
  });
});

describe("events: pools", () => {
  it("dynamic pools follow collection changes; snapshots stay stable until refreshed, with a diff", () => {
    const w = world(); const e = scouts(w); const st = e.stages[3]!;     // Peak 8–10
    w.setCollections([w.crate("c1", ["t8", "t18"])]);
    w.svc.addPool(e.id, st.id, { label: "Dyn", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "c1" } });
    w.svc.addPool(e.id, st.id, { label: "Snap", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "c1" } });
    const snapId = w.svc.get(e.id)!.stages[3]!.pools[1]!.id; w.svc.snapshotPool(e.id, snapId);
    w.setCollections([w.crate("c1", ["t8", "t18", "t28"])]);
    const pools = () => w.svc.get(e.id)!.stages[3]!.pools;
    expect(w.svc.preview(pools()[0]!)).toContain("t28");                                   // dynamic follows the crate
    expect(w.svc.get(e.id)!.stages[3]!.pools[1]!.snapshot!.refs).not.toContain("t28");     // snapshot is stable
    expect(w.svc.poolDiff(e.id, snapId)).toEqual({ added: ["t28"], removed: [] });
    w.svc.refreshSnapshot(e.id, snapId); expect(pools()[1]!.snapshot!.refs).toContain("t28");
    w.svc.dynamicPool(e.id, snapId); expect(pools()[1]!.mode).toBe("dynamic"); expect(pools()[1]!.snapshot).toBeUndefined();
  });
  it("a snapshot still has restrictions evaluated against CURRENT metadata", () => {
    const w = world(); const e = scouts(w); const st = e.stages[3]!;
    w.setCollections([w.crate("c1", ["t8", "t18"])]);
    w.svc.addPool(e.id, st.id, { label: "S", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "c1" } });
    w.svc.snapshotPool(e.id, w.svc.get(e.id)!.stages[3]!.pools[0]!.id);
    expect(w.svc.stageResults(e.id)[3]!.eligible.map((c) => c.ref)).toContain("t8");
    w.setIntel({ t8: { familySuitability: "unsuitable" } });
    const c = w.svc.stageResults(e.id)[3]!.candidates.find((x) => x.ref === "t8")!;
    expect(c.eligible).toBe(false); expect(c.reasons[0]!.code).toBe("family-unsuitable");
  });
  it("a deleted crate or tag invalidates the pool instead of widening it", () => {
    const w = world(); const e = scouts(w); const st = e.stages[3]!;
    w.setCollections([w.crate("c1", ["t8"])]);
    w.svc.addPool(e.id, st.id, { label: "Gone", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "c1" } });
    w.svc.addPool(e.id, st.id, { label: "Tag rule", role: "candidate", mode: "dynamic", source: { kind: "query", query: { ...emptyQuery(), conditions: [{ field: "mood", operator: "hasAny", value: ["tag_deleted"] }] } } });
    w.setCollections([]);
    const r = w.svc.stageResults(e.id)[3]!;
    expect(r.invalidPools.map((p) => p.pool.label).sort()).toEqual(["Gone", "Tag rule"]); expect(r.candidates).toHaveLength(0);
    expect(w.svc.readiness(e.id)!.items.some((i) => i.id.startsWith("pool-") && i.level === "blocked")).toBe(true);
  });
  it("event-wide pools only supply tracks that fit a stage's energy range; stage pools always supply", () => {
    const w = world(); const e = scouts(w);
    w.setCollections([w.crate("all", Array.from({ length: 40 }, (_, i) => `t${i}`))]);
    w.svc.addPool(e.id, null, { label: "Everything", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "all" } });
    const results = w.svc.stageResults(e.id);
    for (const r of results) for (const c of r.candidates) expect(c.energyFit).toBe("in");
    expect(explainCandidate(results[3]!.candidates[0]!).join(" ")).toContain("event-wide pool");
  });
  it("preferences rank but never decide eligibility; excluded tracks leave the stage; transfer copies or moves selection", () => {
    const w = world(); const e = scouts(w); const st = e.stages[1]!;
    w.setIntel({ t2: { energy: 5, familiarity: 9, familySuitability: "approved", contentStatus: "clean" }, t4: { energy: 5, familiarity: 2, familySuitability: "approved", contentStatus: "clean" } });
    w.svc.patchStage(e.id, st.id, { prefs: { ...st.prefs, minFamiliarity: 7 } });
    w.svc.setStageTracks(e.id, st.id, "selected", ["t2", "t4"], true);
    const r = w.svc.stageResults(e.id)[1]!; const order = r.eligible.map((c) => c.ref);
    expect(order.indexOf("t2")).toBeLessThan(order.indexOf("t4")); expect(r.candidates.find((c) => c.ref === "t4")!.eligible).toBe(true);
    expect(r.candidates.find((c) => c.ref === "t4")!.warnings.join()).toMatch(/Familiarity 2 is below 7/);
    w.svc.setStageTracks(e.id, st.id, "excluded", ["t2"], true); expect(w.svc.stageResults(e.id)[1]!.candidates.some((c) => c.ref === "t2")).toBe(false);
    w.svc.transferTracks(e.id, ["t4"], st.id, e.stages[2]!.id, false); expect(w.svc.get(e.id)!.stages[2]!.selected).toContain("t4"); expect(w.svc.get(e.id)!.stages[1]!.selected).toContain("t4");
    w.svc.transferTracks(e.id, ["t4"], st.id, e.stages[3]!.id, true); expect(w.svc.get(e.id)!.stages[1]!.selected).not.toContain("t4");
  });
});

describe("events: readiness and coverage", () => {
  const prepared = () => {
    const w = world(80); const e = scouts(w);
    // approve and clean every track so eligibility is about energy only
    w.setIntel(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`t${i}`, { familySuitability: "approved" as const, contentStatus: "clean" as const, energy: (i % 10) + 1 }])));
    w.setCollections([w.crate("all", Array.from({ length: 80 }, (_, i) => `t${i}`))]);
    w.svc.addPool(e.id, null, { label: "All", role: "candidate", mode: "dynamic", source: { kind: "collection", id: "all" } });
    w.svc.addPool(e.id, null, { label: "Backup", role: "backup", mode: "dynamic", source: { kind: "collection", id: "all" } });
    return { w, e };
  };
  it("an empty event is Incomplete; enough eligible music is Ready; coverage is not double counted", () => {
    const w = world(); const empty = w.svc.create("e", "blank"); expect(w.svc.readiness(empty.id)!.status).toBe("incomplete");
    const { w: w2, e } = prepared(); const rep = w2.svc.readiness(e.id)!;
    expect(rep.uniqueEligible).toBeLessThanOrEqual(80); expect(rep.totalCandidateSec).toBeGreaterThan(rep.uniqueCandidateSec);   // overlapping energy ranges share tracks
    expect(rep.duplicates).toBeGreaterThan(0);
    expect(rep.stages.every((s) => s.eligibleCount > 0)).toBe(true);
    expect(rep.desiredSec).toBe(120 * 60 * 2.5);
  });
  it("the coverage multiplier is a preference: a lower multiplier relaxes attention, short stages stay Incomplete", () => {
    const { w, e } = prepared();
    w.svc.update(e.id, (x) => ({ ...x, coverageMultiplier: 1 }));
    const rep = w.svc.readiness(e.id)!; expect(rep.items.filter((i) => i.id.startsWith("low-"))).toHaveLength(0);
    w.svc.patchStage(e.id, e.stages[0]!.id, { minutes: 600 });
    expect(w.svc.readiness(e.id)!.items.some((i) => i.id === `short-${e.stages[0]!.id}`)).toBe(true);
    expect(w.svc.readiness(e.id)!.status).toBe("incomplete");
  });
  it("unknown energy, unreviewed family and missing tracks are surfaced; Ready is never reported while mandatory items are unresolved", () => {
    const { w, e } = prepared();
    w.svc.setStageTracks(e.id, e.stages[1]!.id, "selected", ["gone"], true);
    const rep = w.svc.readiness(e.id)!; expect(rep.status).toBe("blocked");
    expect(rep.items.find((i) => i.id.startsWith("conflict-"))!.refs).toContain("gone");
    expect(rep.items.find((i) => i.id === "missing")!.count).toBeGreaterThan(0);
  });
  it("requests: matching, status and unresolved/ineligible reporting", () => {
    const w = world(); const e = scouts(w);
    w.setTracks([...w.tracks(), trk(100, { title: "Mr. Brightside (Radio Edit)", artist: "The Killers" })]);
    expect(matchRequest({ song: "mr brightside", artist: "killers" }, w.tracks())[0]!.ref).toBe("t100");
    expect(matchRequest({ song: "zzz nothing", artist: "" }, w.tracks())).toEqual([]);
    w.svc.addRequest(e.id, { song: "Mr Brightside", artist: "The Killers" });
    const id = w.svc.get(e.id)!.requests[0]!.id; expect(w.svc.get(e.id)!.requests[0]!.status).toBe("pending");
    w.svc.patchRequest(e.id, id, { ref: "t100" }); expect(w.svc.get(e.id)!.requests[0]!.status).toBe("matched");
    expect(w.svc.readiness(e.id)!.items.find((i) => i.id === "requests")!.count).toBe(1);
    w.svc.patchRequest(e.id, id, { status: "accepted" });
    expect(w.svc.readiness(e.id)!.items.find((i) => i.id === "req-ineligible")!.count).toBe(1);   // unreviewed family track accepted → blocked
  });
});

describe("events: active context, staging isolation and caching", () => {
  it("activation selects context only and persists; archived events cannot be activated; completing clears it", async () => {
    let stored: string | null = null; const w = world();
    const svc = new EventService(w.docs, w.deps, { get: () => stored, set: (v) => { stored = v; } });
    const e = svc.create("x", "scouts-xmas"); expect(svc.activate(e.id)).toBe(true);
    expect(svc.get(e.id)!.status).toBe("active"); expect(svc.getActive().stageId).toBe(e.stages[0]!.id);
    svc.selectStage(e.stages[2]!.id); await svc.flush();
    const again = new EventService(w.docs, w.deps, { get: () => stored, set: (v) => { stored = v; } }); await again.load();
    expect(again.getActive()).toEqual({ eventId: e.id, stageId: e.stages[2]!.id });
    again.complete(e.id); expect(again.getActive().eventId).toBeNull();
    const a = again.create("y", "blank"); again.archive(a.id); expect(again.activate(a.id)).toBe(false);
  });
  it("recording staged tracks only stores origin information (no queue or playback access exists on the service)", () => {
    const w = world(); const e = scouts(w); w.svc.recordStaged(e.id, e.stages[0]!.id, ["t2"]);
    expect(w.svc.get(e.id)!.staged).toMatchObject([{ ref: "t2", stageId: e.stages[0]!.id }]);
    expect(Object.keys(Object.getPrototypeOf(w.svc))).not.toContain("play");
  });
  it("evaluation is cached and only invalidated by its real inputs", () => {
    const w = world(); const e = scouts(w);
    w.svc.readiness(e.id); const n = w.svc.evaluations;
    w.svc.readiness(e.id); w.svc.stageResults(e.id); expect(w.svc.evaluations).toBe(n);
    w.svc.update(e.id, (x) => ({ ...x, prepNotes: "x" })); w.svc.readiness(e.id); expect(w.svc.evaluations).toBe(n + 1);
    w.setIntel({ t1: { energy: 3 } }); w.svc.readiness(e.id); expect(w.svc.evaluations).toBe(n + 2);
  });
});

describe("events: local assistance", () => {
  it("drafts a template and duration from a description without creating anything", () => {
    const d = draftFromDescription("Help me prepare a two-hour family disco"); expect(d.minutes).toBe(120); expect(d.templateId).toBe("family-party");
    expect(d.assumptions.join(" ")).toMatch(/Duration taken as 120/);
    expect(draftFromDescription("a Scouts Christmas party for 90 minutes").templateId).toBe("scouts-xmas");
    expect(draftFromDescription("something").templateId).toBe("mixed-age");
  });
  it("proposals are valid queries from real library fields, include the event restrictions and change nothing until applied", () => {
    const w = world(80); const e = scouts(w);
    const rep = w.svc.readiness(e.id)!, env = w.svc.env();
    const props = proposeForEvent(w.svc.get(e.id)!, rep, env); const pools = props.filter((p) => p.patch?.type === "add-pool");
    expect(pools.length).toBeGreaterThan(0);
    for (const p of pools) { const q = (p.patch as unknown as { pool: { source: { query: never } } }).pool.source.query; expect(validateQuery(q)).toEqual([]); expect(JSON.stringify(q)).toContain("familySuitability"); expect(JSON.stringify(q)).toContain("clean"); }
    expect(w.svc.get(e.id)!.stages.every((s) => !s.pools.length)).toBe(true);
    const applied = applyProposal(w.svc.get(e.id)!, pools[0]!); expect(applied.stages.some((s) => s.pools.length) || applied.pools.length).toBeTruthy();
    // applying a proposal can never loosen a restriction or approve a track
    expect(applied.restrictions).toEqual(w.svc.get(e.id)!.restrictions);
    const r = applied.stages.flatMap((s) => s.pools); void r;
  });
  it("a proposed pool still yields only eligible candidates (unreviewed tracks are excluded even if a query matched them)", () => {
    const w = world(80); const e = scouts(w);
    const p = proposeForEvent(w.svc.get(e.id)!, w.svc.readiness(e.id)!, w.svc.env()).find((x) => x.patch?.type === "add-pool" && x.stageId)!;
    w.svc.update(e.id, (x) => applyProposal(x, p));
    const res = w.svc.stageResults(e.id).find((r) => r.stage.id === p.stageId)!;
    expect(res.eligible.length).toBeGreaterThan(0);
    for (const c of res.candidates) if (c.eligible) expect(w.deps.intel().records[c.ref]!.familySuitability).toBe("approved");
  });
});
