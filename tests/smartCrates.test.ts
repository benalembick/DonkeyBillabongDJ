import { describe, expect, it } from "vitest";
import { CollectionStore } from "../src/library/CollectionStore";
import { buildContext } from "../src/library/query/context";
import { explainTrack, filterTracks, runQuery, sortTracks } from "../src/library/query/evaluate";
import { emptyQuery, MAX_DEPTH, type Condition, type Group, type Query } from "../src/library/query/model";
import { exactTextMatch, filtersToQuery, matchesText, normText, parseText, withinEdits } from "../src/library/query/search";
import { danglingIssues, newSmart, parseSmart, referencedCollections, rewriteTags, smartMembers, wouldCycle } from "../src/library/query/smart";
import { buildTemplate, SMART_TEMPLATES } from "../src/library/query/templates";
import { validateQuery } from "../src/library/query/validate";
import { activeFilterCount, EMPTY_FILTERS, passesFilters } from "../src/library/collectionFilters";
import type { TrackInfo } from "../src/core/engine/types";
import type { IntelligenceState, TrackIntelligence } from "../src/library/TrackIntelligenceStore";

const NOW = Date.UTC(2026, 11, 13), DAY = 86_400_000;
const track = (n: number, o: Partial<TrackInfo> = {}): TrackInfo => ({ ref: `t${n}`, title: `Song ${n}`, artist: `Artist ${n}`, album: "", source: "local", bpm: null, key: null, ...o } as TrackInfo);
const rec = (ref: string, o: Partial<TrackIntelligence> = {}): TrackIntelligence => ({ ref, genre: null, year: null, energy: null, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 0, provenance: {}, tagIds: [], ...o });
const intelState = (records: TrackIntelligence[], tags: { id: string; category: string; name: string }[] = []): IntelligenceState => ({ records: Object.fromEntries(records.map((r) => [r.ref, r])), tags: tags.map((t, i) => ({ ...t, category: t.category, color: null, description: "", favorite: false, position: i, count: 0 })) as IntelligenceState["tags"], loaded: true, revision: 1 });
const ctxFor = (tracks: TrackInfo[], records: TrackIntelligence[], extra: { collections?: never[] } & Partial<Parameters<typeof buildContext>[0]> = {}, tags: { id: string; category: string; name: string }[] = []) =>
  buildContext({ tracks, collections: [], playlists: [], intel: intelState(records, tags), now: NOW, ...extra });
const C = (field: string, operator: Condition["operator"], value?: unknown, negate?: boolean): Condition => ({ field, operator, value, ...(negate ? { negate } : {}) });
const Q = (conditions: Query["conditions"], operator: "AND" | "OR" = "AND", extra: Partial<Query> = {}): Query => ({ ...emptyQuery(), operator, conditions, ...extra });
const refs = (ts: TrackInfo[]) => ts.map((t) => t.ref);

describe("query engine semantics", () => {
  const tracks = [track(1, { bpm: 124, energy: 6 }), track(2, { bpm: 128 }), track(3, { bpm: 100, genre: "Pop" }), track(4, { year: 1995 })];
  const recs = [rec("t1", { energy: 8, genre: "Dance", year: 1998, familiarity: 9 }), rec("t2", { energy: 4, contentStatus: "clean" }), rec("t3", { energy: 9, contentStatus: "explicit" })];
  const ctx = ctxFor(tracks, recs);
  it("manual energy takes precedence over the analysis estimate; analysis fills in only when unrated", () => {
    expect(refs(filterTracks(Q([C("energy", "gte", 7)]), tracks, ctx))).toEqual(["t1", "t3"]);
    expect(refs(filterTracks(Q([C("energyManual", "eq", 8)]), tracks, ctx))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("energyEstimated", "eq", 6)]), tracks, ctx))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("energySource", "equals", "none")]), tracks, ctx))).toEqual(["t4"]);
  });
  it("unknown values never satisfy a numeric comparison, including 'less than'", () => {
    expect(refs(filterTracks(Q([C("energy", "lt", 5)]), tracks, ctx))).toEqual(["t2"]);   // t4 has unknown energy
    expect(refs(filterTracks(Q([C("energy", "isUnknown")]), tracks, ctx))).toEqual(["t4"]);
    expect(refs(filterTracks(Q([C("energy", "neq", 8)]), tracks, ctx))).toEqual(["t2", "t3"]);
  });
  it("unverified content is not clean, and 'not explicit' is explicit about what it includes", () => {
    expect(refs(filterTracks(Q([C("contentStatus", "equals", "clean")]), tracks, ctx))).toEqual(["t2"]);
    expect(refs(filterTracks(Q([C("contentStatus", "notEquals", "explicit")]), tracks, ctx))).toEqual(["t1", "t2", "t4"]);
  });
  it("AND, OR, nested groups and negation", () => {
    const nested = Q([C("energy", "gte", 7), { operator: "OR", conditions: [C("genre", "equals", "Dance"), C("genre", "equals", "Pop")] }]);
    expect(refs(filterTracks(nested, tracks, ctx))).toEqual(["t1", "t3"]);
    expect(refs(filterTracks(Q([C("energy", "gte", 7)], "OR", { conditions: [C("energy", "gte", 7), { operator: "AND", negate: true, conditions: [C("genre", "equals", "Dance")] }] }), tracks, ctx))).toEqual(["t1", "t2", "t3", "t4"]);
    expect(refs(filterTracks(Q([C("genre", "contains", "ance", true)]), tracks, ctx))).toEqual(["t2", "t3", "t4"]);
  });
  it("decade is derived from the effective year; between is inclusive", () => {
    expect(refs(filterTracks(Q([C("decade", "equals", "1990s")]), tracks, ctx))).toEqual(["t1", "t4"]);
    expect(refs(filterTracks(Q([C("year", "between", [1995, 1998])]), tracks, ctx))).toEqual(["t1", "t4"]);
  });
  it("tag matching, relative dates and BPM/harmonic operators", () => {
    const ts = [track(1, { bpm: 124, camelot: "8A", addedAt: NOW - 5 * DAY }), track(2, { bpm: 62, camelot: "9A", addedAt: NOW - 90 * DAY }), track(3, { bpm: 150, camelot: "3B" })];
    const rs = [rec("t1", { tagIds: ["a", "b"] }), rec("t2", { tagIds: ["a"] }), rec("t3")];
    const c = ctxFor(ts, rs);
    expect(refs(filterTracks(Q([C("tags", "hasAll", ["a", "b"])]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("tags", "hasNone", ["a"])]), ts, c))).toEqual(["t3"]);
    expect(refs(filterTracks(Q([C("tags", "isEmpty")]), ts, c))).toEqual(["t3"]);
    expect(refs(filterTracks(Q([C("dateAdded", "withinDays", 30)]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("dateAdded", "olderThanDays", 30)]), ts, c))).toEqual(["t2"]);   // t3 has no date: unknown never matches
    expect(refs(filterTracks(Q([C("tempo", "nearBpm", { bpm: 124, tolerance: 4 })]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("tempo", "nearBpm", { bpm: 124, tolerance: 4, halfDouble: true })]), ts, c))).toEqual(["t1", "t2"]);
    expect(refs(filterTracks(Q([C("tempo", "nearBpm", { bpm: 120, tolerance: 5, percent: true })]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("key", "compatibleWith", "8A")]), ts, c))).toEqual(["t1", "t2"]);
  });
  it("tag category fields only look at tags of that category", () => {
    const ts = [track(1), track(2)], c = ctxFor(ts, [rec("t1", { tagIds: ["m1"] }), rec("t2", { tagIds: ["o1"] })], {}, [{ id: "m1", category: "mood", name: "Happy" }, { id: "o1", category: "occasion", name: "Wedding" }]);
    expect(refs(filterTracks(Q([C("mood", "isNotEmpty")]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("occasion", "hasAny", ["m1"])]), ts, c))).toEqual([]);
  });
  it("sorting is multi-level and stable, with unknown values last in both directions", () => {
    const ts = [track(1), track(2), track(3), track(4)], rs = [rec("t1", { energy: 5, familiarity: 1 }), rec("t2", { energy: 9, familiarity: 3 }), rec("t3", { energy: 9, familiarity: 8 })], c = ctxFor(ts, rs);
    expect(refs(sortTracks(ts, [{ field: "energy", dir: "desc" }, { field: "familiarity", dir: "desc" }], c))).toEqual(["t3", "t2", "t1", "t4"]);
    expect(refs(sortTracks(ts, [{ field: "energy", dir: "asc" }], c))).toEqual(["t1", "t2", "t3", "t4"]);   // t2/t3 tie keeps library order
    expect(refs(runQuery(Q([], "AND", { sort: [{ field: "energy", dir: "desc" }], limit: 2 }), ts, c))).toEqual(["t2", "t3"]);
  });
  it("explanations come from the evaluated query, with actual values and unknowns flagged", () => {
    const e = explainTrack(Q([C("energy", "gte", 7), C("genre", "equals", "Dance")]), tracks[3], ctx);
    expect(e.matched).toBe(false);
    expect(e.entries.map((x) => [x.field, x.matched, x.unknown])).toEqual([["energy", false, true], ["genre", false, true]]);
    const ok = explainTrack(Q([C("energy", "gte", 7)]), tracks[0], ctx);
    expect(ok.entries[0]).toMatchObject({ field: "energy", actual: 8, matched: true });
  });
});

describe("query validation and safety", () => {
  it("accepts a valid nested query and rejects unknown fields, operators, values, versions and depth", () => {
    expect(validateQuery(Q([C("energy", "gte", 7), { operator: "OR", conditions: [C("decade", "equals", "1990s")] }]))).toEqual([]);
    expect(validateQuery({ ...Q([]), version: 99 })[0].kind).toBe("unsupported");
    expect(validateQuery(Q([C("nope", "equals", "x")]))[0].message).toMatch(/Unknown field/);
    expect(validateQuery(Q([C("energy", "contains", "x")]))[0].message).toMatch(/cannot use/);
    expect(validateQuery(Q([C("energy", "gte", "seven")]))[0].message).toMatch(/needs a number/);
    expect(validateQuery(Q([C("energy", "between", [9, 3])]))[0].message).toMatch(/low ≤ high/);
    expect(validateQuery(Q([C("decade", "equals", "1890s")]))[0].message).toMatch(/not one of/);
    expect(validateQuery(Q([C("lastPlayed", "isKnown")]))[0].kind).toBe("unsupported");
    let deep: Group = { operator: "AND", conditions: [] };
    for (let i = 0; i < MAX_DEPTH + 2; i++) deep = { operator: "AND", conditions: [deep] };
    expect(validateQuery({ ...deep, version: 1 }).some((i) => /nested/.test(i.message))).toBe(true);
    expect(validateQuery(Q(Array.from({ length: 70 }, () => C("energy", "gte", 1)))).some((i) => /conditions/.test(i.message))).toBe(true);
    expect(validateQuery(null)).toHaveLength(1);
    expect(validateQuery({ version: 1, operator: "AND", conditions: [], sort: [{ field: "energy", dir: "sideways" }] })[0].path).toBe("sort");
  });
  it("user text is only ever compared as data (SQL-looking text matches nothing and executes nothing)", () => {
    const ts = [track(1, { title: "Robert'); DROP TABLE tracks;--" }), track(2)], c = ctxFor(ts, []);
    expect(refs(filterTracks(Q([C("title", "contains", "'); DROP TABLE")]), ts, c))).toEqual(["t1"]);
    expect(refs(filterTracks(Q([C("title", "equals", "' OR 1=1 --")]), ts, c))).toEqual([]);
  });
  it("an unreadable saved rule yields no definition rather than crashing or matching everything", () => {
    expect(parseSmart("{not json").def).toBeNull();
    expect(parseSmart({ v: 7 }).issues[0].kind).toBe("unsupported");
    expect(parseSmart({ v: 1, query: { version: 1, operator: "AND", conditions: [{ field: "zzz", operator: "equals", value: 1 }] } }).def).toBeNull();
  });
});

describe("smart crate membership, overrides and dependencies", () => {
  const tracks = [track(1), track(2), track(3), track(4)], recs = [rec("t1", { energy: 9 }), rec("t2", { energy: 8 }), rec("t3", { energy: 6 }), rec("t4", { energy: 2 })];
  const ctx = ctxFor(tracks, recs), query = Q([C("energy", "gte", 7)], "AND", { sort: [{ field: "energy", dir: "desc" }] });
  it("derives members and applies include/exclude overrides with exclusion winning", () => {
    const def = newSmart(query);
    expect(refs(smartMembers(def, tracks, ctx).tracks)).toEqual(["t1", "t2"]);
    const withOverrides = { ...def, includes: ["t3", "t2"], excludes: ["t1", "t2"] };
    const r = smartMembers(withOverrides, tracks, ctx);
    expect(refs(r.tracks)).toEqual(["t3"]);
    expect([...r.included]).toEqual(["t3"]);
    expect([...r.excluded].sort()).toEqual(["t1", "t2"]);
  });
  it("includes of tracks no longer in the library are ignored", () => { expect(refs(smartMembers({ ...newSmart(query), includes: ["gone"] }, tracks, ctx).tracks)).toEqual(["t1", "t2"]); });
  it("membership follows metadata changes (re-evaluation against new data)", () => {
    const changed = ctxFor(tracks, recs.map((r) => (r.ref === "t4" ? { ...r, energy: 10 } : r)));
    expect(refs(smartMembers(newSmart(query), tracks, changed).tracks)).toEqual(["t4", "t1", "t2"]);
  });
  it("collection membership works for manual crates, playlists and other smart crates, and cycles are rejected", async () => {
    const store = new CollectionStore(null); await store.load();
    const manual = store.createCrate("Manual", ["t1", "t4"]);
    const a = store.createSmart("A", newSmart(Q([C("collection", "memberOf", manual.id)])));
    const c = buildContext({ tracks, collections: store.getState().collections, playlists: [{ id: "pl", refs: ["t2"] }], intel: intelState(recs), now: NOW });
    expect(refs(smartMembers(a.smart!, tracks, c).tracks)).toEqual(["t1", "t4"]);
    expect(refs(filterTracks(Q([C("collection", "memberOf", "pl")]), tracks, c))).toEqual(["t2"]);
    expect(refs(filterTracks(Q([C("collection", "notMemberOf", manual.id)]), tracks, c))).toEqual(["t2", "t3"]);
    expect(refs(filterTracks(Q([C("collection", "memberOf", "deleted")]), tracks, c))).toEqual([]);       // dangling never broadens
    const b = store.createSmart("B", newSmart(Q([C("collection", "memberOf", a.id)])));
    const defOf = (id: string) => store.get(id)?.smart;
    expect(wouldCycle(a.id, b.smart!, defOf)).toBe(true);                // A → B → A
    expect(wouldCycle(a.id, newSmart(Q([C("collection", "memberOf", a.id)])), defOf)).toBe(true);   // direct
    expect(wouldCycle(b.id, a.smart!, defOf)).toBe(false);
    expect(referencedCollections(b.smart!.query)).toEqual([a.id]);
    expect(danglingIssues(b.smart!, () => true, () => false)).toHaveLength(1);
  });
  it("tag merges rewrite saved rules and keep them valid", () => {
    const q2 = rewriteTags(Q([C("mood", "hasAny", ["x", "y"]), { operator: "OR", conditions: [C("tags", "hasAll", ["x"])] }]), "x", "y");
    expect(q2.conditions[0]).toMatchObject({ value: ["y"] });
    expect(validateQuery(q2)).toEqual([]);
  });
});

describe("collection store: smart crates and saved searches", () => {
  it("persists definitions, protects them from manual membership edits and keeps manual crates unchanged", async () => {
    const rows = new Map<string, import("../src/platform").CollectionRow>();
    const persist = { load: async () => [...rows.values()].map((r) => structuredClone(r)), save: async (r: import("../src/platform").CollectionRow) => { rows.set(r.id, structuredClone(r)); }, remove: async (id: string) => { rows.delete(id); } };
    const store = new CollectionStore(persist); await store.load();
    const folder = store.createFolder("Energy"), manual = store.createCrate("Manual", ["t1"]);
    const smart = store.createSmart("Peak", newSmart(Q([C("energy", "gte", 8)])), folder.id);
    expect(store.addTracks(smart.id, ["t9"])).toBe(0);
    store.setOverride(smart.id, ["t5"], "include"); store.setOverride(smart.id, ["t5"], "exclude");
    expect(store.get(smart.id)!.smart!.includes).toEqual([]);          // moving an override replaces it
    expect(store.get(smart.id)!.smart!.excludes).toEqual(["t5"]);
    const search = store.createSmart("My search", newSmart(Q([C("energy", "gte", 3)]), "search"));
    expect(store.children(null).map((c) => c.name)).toEqual(["Energy", "Manual"]);   // saved searches stay out of the tree
    expect(store.searches().map((c) => c.name)).toEqual(["My search"]);
    store.setPlacement(search.id, "crate"); expect(store.children(null).map((c) => c.name)).toContain("My search");
    await store.flush();
    const again = new CollectionStore(persist); await again.load();
    expect(again.get(smart.id)!.smart!.query.conditions).toEqual([C("energy", "gte", 8)]);
    expect(again.get(smart.id)!.parentId).toBe(folder.id);
    expect(again.get(manual.id)!.smart).toBeNull();
    expect(again.get(manual.id)!.refs).toEqual(["t1"]);
    const copy = again.duplicate(smart.id)!; expect(copy.smart).toEqual(again.get(smart.id)!.smart); expect(copy.smart).not.toBe(again.get(smart.id)!.smart);
  });
  it("keeps the raw text of an unreadable rule, matches nothing, and lets the user repair it", async () => {
    const row = { id: "crt_bad", kind: "crate" as const, name: "Broken", parent_id: null, position: 0, color: null, icon: null, description: "", pinned: 0, favorite: 0, created_at: 1, updated_at: 1, refs: [], smart: '{"v":9}' };
    const saved: string[] = [];
    const store = new CollectionStore({ load: async () => [row], save: async (r) => { saved.push(String(r.smart)); }, remove: async () => undefined }); await store.load();
    const c = store.get("crt_bad")!;
    expect(c.smartIssues?.[0].kind).toBe("unsupported");
    expect(smartMembers(c.smart!, [track(1)], ctxFor([track(1)], [])).tracks).toEqual([]);
    store.rename("crt_bad", "Still broken"); await store.flush();
    expect(saved.at(-1)).toBe('{"v":9}');
    store.updateSmart("crt_bad", newSmart(Q([C("energy", "gte", 5)]))); await store.flush();
    expect(saved.at(-1)).toContain('"energy"');
  });
  it("rewrites merged tags in every saved rule", async () => {
    const store = new CollectionStore(null); await store.load();
    const a = store.createSmart("A", newSmart(Q([C("mood", "hasAny", ["old"])]))), b = store.createSmart("B", newSmart(Q([C("energy", "gte", 5)])));
    expect(store.rewriteTagRefs("old", "new")).toBe(1);
    expect(store.get(a.id)!.smart!.query.conditions[0]).toMatchObject({ value: ["new"] });
    expect(store.get(b.id)!.smart!.query.conditions[0]).toMatchObject({ value: 5 });
  });
});

describe("text search", () => {
  const t = track(1, { title: "Café del Mar — Remix", artist: "Energy 52", genre: "Chill" });
  it("ignores case, accents and punctuation and requires every term", () => {
    expect(matchesText(t, "CAFE del mar")).toBe(true);
    expect(matchesText(t, "cafe remix")).toBe(true);
    expect(matchesText(t, "cafe pizza")).toBe(false);
    expect(normText("Don’t Stop")).toBe("dont stop");
  });
  it("tolerates a typo in longer words but never in short ones, and exact matches are identifiable", () => {
    expect(matchesText(t, "cafee")).toBe(true);
    expect(matchesText(t, "remxi")).toBe(false);          // transposition = 2 edits
    expect(matchesText(t, "dal")).toBe(false);
    expect(withinEdits("energy", "enrgy", 1)).toBe(true);
    expect(exactTextMatch(t, parseText("cafee"))).toBe(false);
    expect(exactTextMatch(t, parseText("cafe"))).toBe(true);
  });
  it("quick filters convert to the shared query model", () => {
    const q = filtersToQuery({ ...EMPTY_FILTERS, minEnergy: "7", family: "approved", tag: "tag1" }, "queen");
    expect(validateQuery(q)).toEqual([]);
    expect(q.conditions).toHaveLength(4);
  });
});

describe("templates", () => {
  it("every template builds a valid query; tag-based ones report missing tags instead of silently broadening", () => {
    for (const tpl of SMART_TEMPLATES) { const { query } = buildTemplate(tpl, () => []); expect(validateQuery(query), tpl.name).toEqual([]); }
    const warm = SMART_TEMPLATES.find((x) => x.id === "warm-up")!;
    expect(buildTemplate(warm, () => []).missing).toHaveLength(1);
    expect(buildTemplate(warm, (_c, names) => names.map((n) => `id_${n}`)).missing).toHaveLength(0);
  });
  it("templates behave as described", () => {
    const ts = [track(1, { year: 1996 }), track(2, { year: 1996 }), track(3, { year: 2004 })], rs = [rec("t1", { genre: "Dance & EDM", energy: 8 }), rec("t2", { genre: "Dance & EDM", energy: 5 }), rec("t3", { genre: "Dance", energy: 9 })], c = ctxFor(ts, rs);
    const dance = buildTemplate(SMART_TEMPLATES.find((x) => x.id === "dance-90s")!, () => []).query;
    expect(refs(runQuery(dance, ts, c))).toEqual(["t1"]);
    const me = buildTemplate(SMART_TEMPLATES.find((x) => x.id === "missing-energy")!, () => []).query;
    expect(refs(runQuery(me, [...ts, track(9)], ctxFor([...ts, track(9)], rs)))).toEqual(["t9"]);
  });
});

describe("toolbar filters (Phase 3 additions)", () => {
  it("decade and category-tag filters behave like their query equivalents", () => {
    const ts = [track(1), track(2)], rs = [rec("t1", { year: 1994, tagIds: ["m1"] }), rec("t2", { year: 2003, tagIds: ["o1"] })];
    const f = (p: Partial<typeof EMPTY_FILTERS>) => ts.filter((t) => passesFilters(t, rs.find((r) => r.ref === t.ref), { ...EMPTY_FILTERS, ...p })).map((t) => t.ref);
    expect(f({ decade: "1990s" })).toEqual(["t1"]);
    expect(f({ mood: "m1" })).toEqual(["t1"]);
    expect(f({ occasion: "o1" })).toEqual(["t2"]);
    expect(activeFilterCount({ ...EMPTY_FILTERS, decade: "1990s", mood: "m1" })).toBe(2);
  });
});
