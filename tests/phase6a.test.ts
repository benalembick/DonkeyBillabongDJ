import { describe, expect, it } from "vitest";
import type { DocKind, DocPersistence } from "../src/setstudio/DocStore";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import { SuggestionStore } from "../src/library/assistant/SuggestionStore";
import type { SuggestionItem } from "../src/library/assistant/types";
import { liveWorld } from "./helpers/liveWorld";

class Intel implements IntelligencePersistence {
  writes: number[] = [];
  async load(): Promise<IntelligenceSnapshot> { return { records: [], tags: [], trackTags: [] } as unknown as IntelligenceSnapshot; }
  async saveRecords(r: TrackIntelligenceRow[]) { this.writes.push(r.length); }
  async saveTag(_t: TagRow) { /* none */ } async removeTag(_id: string) { /* none */ } async mergeTags() { /* none */ }
}
class Docs implements DocPersistence { saved = 0; async list(_k: DocKind) { return []; } async save() { this.saved++; } async remove() { /* none */ } }
const item = (ref: string, field: string, v: number | string, extra: Partial<SuggestionItem> = {}): SuggestionItem => ({ id: field, field: field as never, kind: "scalar", current: null, suggested: v, strength: "moderate", source: "analysis", deterministic: false, explanation: "", evidence: [], model: "t", createdAt: 1, fingerprint: `${ref}|${field}|${v}`, evidenceFp: "e", status: "pending", conflict: false, protectedValue: false, ...extra });
async function setup(n: number) {
  const p = new Intel(), intel = new TrackIntelligenceStore(p); await intel.load();
  const docs = new Docs(), s = new SuggestionStore(docs, intel); await s.load();
  const entries: { ref: string; itemId: string }[] = [];
  for (let i = 0; i < n; i++) { const ref = `r${i}`; s.upsert(ref, [item(ref, "danceability", (i % 9) + 1), item(ref, "familiarity", (i % 7) + 1)], "e"); entries.push({ ref, itemId: "danceability" }, { ref, itemId: "familiarity" }); }
  return { p, intel, s, entries, docs };
}

describe("bulk metadata acceptance (batched)", () => {
  it("applies every suggestion with a handful of writes and change events, not one per field", async () => {
    const { p, intel, s, entries } = await setup(1200); let intelEvents = 0, sugEvents = 0; intel.on("change", () => intelEvents++); s.on("change", () => sugEvents++);
    const r = await s.acceptMany(entries, { chunk: 500 });
    expect(r.accepted).toBe(2400); expect(r.tracks).toBe(1200);
    expect(p.writes.length).toBe(5); expect(intelEvents).toBe(5); expect(sugEvents).toBeLessThanOrEqual(15);
    expect(intel.get("r5").danceability).toBe(6); expect(intel.get("r5").provenance.danceability!.source).toBe("analysis");
    expect(s.get("r5")!.items.every((i) => i.status === "accepted" && !!i.undo)).toBe(true);
  });
  it("never overwrites a value the user set (manual protection) and reports it", async () => {
    const { intel, s, entries } = await setup(10); await intel.update("r3", { danceability: 9 });
    const r = await s.acceptMany(entries); expect(r.protectedSkipped).toBe(1); expect(intel.get("r3").danceability).toBe(9); expect(s.get("r3")!.items.find((i) => i.id === "danceability")!.status).toBe("pending");
    expect(r.accepted).toBe(19);
  });
  it("keeps family suitability safeguards: advice only flags for review, never approves", async () => {
    const { intel, s } = await setup(0); s.upsert("x", [item("x", "familySuitability", "approved", { kind: "advice", id: "adv" })], "e");
    const r = await s.acceptMany([{ ref: "x", itemId: "adv" }]); expect(r.accepted).toBe(1); expect(intel.get("x").familySuitability).toBe("unreviewed"); expect(intel.get("x").reviewStatus).toBe("needs-review");
  });
  it("reports progress and honours cancellation between chunks; committed chunks stay applied and undoable", async () => {
    const { intel, s, entries } = await setup(600); const seen: number[] = []; const signal = { cancelled: false };
    const r = await s.acceptMany(entries, { chunk: 400, onProgress: (d) => { seen.push(d); signal.cancelled = true; }, yieldFn: async () => undefined, signal });
    expect(r.cancelled).toBe(true); expect(seen).toEqual([400]); expect(r.accepted).toBe(400);
    const done = s.items("accepted")[0]!; expect(await s.undo(done.doc.ref, done.item.id)).toBe(true); expect(intel.get(done.doc.ref)[done.item.field as "danceability"]).toBeNull();
  });
  it("skips decided items and invalid values without aborting the batch", async () => {
    const { intel, s } = await setup(0); s.upsert("a", [item("a", "energy", 11), item("a", "danceability", 4)], "e");
    const r = await s.acceptMany([{ ref: "a", itemId: "energy" }, { ref: "a", itemId: "danceability" }, { ref: "a", itemId: "danceability" }, { ref: "nope", itemId: "x" }]);
    expect(r.invalid).toBe(1); expect(r.accepted).toBe(1); expect(intel.get("a").energy).toBeNull(); expect(intel.get("a").danceability).toBe(4);
  });
  it("a validation failure inside the transaction applies nothing from that chunk", async () => {
    const p = new Intel(), intel = new TrackIntelligenceStore(p); await intel.load();
    await expect(intel.setFieldsMany([{ ref: "a", fields: { energy: { value: 5, provenance: null } } }, { ref: "b", fields: { energy: { value: 99, provenance: null } } }])).rejects.toThrow();
    expect(intel.get("a").energy).toBeNull(); expect(p.writes).toEqual([]);
  });
  it("new-tag suggestions still need explicit approval", async () => {
    const { s, intel } = await setup(0); s.upsert("t", [item("t", "mood", "Happy", { kind: "tag", id: "tag1", tagCategory: "mood", tagId: null, newTagName: "Happy" })], "e");
    expect((await s.acceptMany([{ ref: "t", itemId: "tag1" }])).newTagSkipped).toBe(1); expect(intel.getState().tags).toHaveLength(0);
    expect((await s.acceptMany([{ ref: "t", itemId: "tag1" }], { createTags: true })).accepted).toBe(1); expect(intel.getState().tags).toHaveLength(1);
  });
});

describe("incremental event evaluation", () => {
  function evWorld() { const w = liveWorld(80); const e = w.events.create("Scouts", "scouts-xmas"); w.events.addPool(e.id, null, { label: "All", role: "candidate", source: { kind: "tracks", refs: w.tracks().map((t) => t.ref) }, mode: "dynamic" }); w.events.update(e.id, (x) => ({ ...x, restrictions: { ...x.restrictions, familyApprovedOnly: true } })); return { w, id: e.id }; }
  it("editing one stage re-evaluates only that stage", () => {
    const { w, id } = evWorld(); const n = w.events.get(id)!.stages.length; w.events.stageResults(id); const base = w.events.stageEvaluations;
    expect(base).toBe(n);
    w.events.patchStage(id, w.events.get(id)!.stages[2]!.id, { notes: "x", energy: { min: 3, target: 5, max: 7 } }); w.events.stageResults(id);
    expect(w.events.stageEvaluations - base).toBe(1);
  });
  it("an unrelated edit (notes) leaves every stage cached; reorder re-evaluates nothing", () => {
    const { w, id } = evWorld(); w.events.stageResults(id); const base = w.events.stageEvaluations;
    w.events.update(id, (e) => ({ ...e, prepNotes: "hello" })); w.events.stageResults(id); expect(w.events.stageEvaluations).toBe(base);
    w.events.moveStage(id, 0, 1); const r = w.events.stageResults(id); expect(w.events.stageEvaluations).toBe(base); expect(r.map((x) => x.stage.id)).toEqual(w.events.get(id)!.stages.map((s) => s.id));
  });
  it("event-wide restrictions invalidate every stage and are never served stale", () => {
    const { w, id } = evWorld(); const before = w.events.stageResults(id); const eligibleBefore = before[0]!.eligible.length; expect(eligibleBefore).toBeGreaterThan(0);
    const base = w.events.stageEvaluations; w.events.update(id, (e) => ({ ...e, restrictions: { ...e.restrictions, excludedGenres: ["Pop", "Disco", "Rock"] } }));
    const after = w.events.stageResults(id); expect(w.events.stageEvaluations - base).toBe(after.length); expect(after.every((r) => r.eligible.length === 0)).toBe(true);
  });
  it("do-not-play, event-wide pools, metadata and crate changes all invalidate everything", () => {
    const { w, id } = evWorld(); w.events.stageResults(id); let base = w.events.stageEvaluations; const n = w.events.get(id)!.stages.length;
    w.events.addDoNotPlay(id, { kind: "track", value: "t2" }); w.events.stageResults(id); expect(w.events.stageEvaluations - base).toBe(n); base = w.events.stageEvaluations;
    w.setIntel({ t2: { energy: 9 } }); w.events.stageResults(id); expect(w.events.stageEvaluations - base).toBe(n); base = w.events.stageEvaluations;
    w.setCollections([w.crate("c", ["t1"])]); w.events.stageResults(id); expect(w.events.stageEvaluations - base).toBe(n);
  });
  it("must-play changes re-evaluate only the stage they name", () => {
    const { w, id } = evWorld(); w.events.stageResults(id); const base = w.events.stageEvaluations; const st = w.events.get(id)!.stages[1]!.id;
    w.events.addMustPlay(id, "t8", { stageId: st }); const r = w.events.stageResults(id); expect(w.events.stageEvaluations - base).toBe(1); expect(r.find((x) => x.stage.id === st)!.candidates.some((c) => c.ref === "t8" && c.mustPlay)).toBe(true);
  });
  it("incremental results equal a from-scratch evaluation", () => {
    const { w, id } = evWorld(); w.events.stageResults(id); w.events.patchStage(id, w.events.get(id)!.stages[3]!.id, { energy: { min: 1, target: 2, max: 3 } }); w.events.setStageTracks(id, w.events.get(id)!.stages[0]!.id, "locked", ["t4"], true);
    const inc = w.events.stageResults(id).map((r) => [r.stage.id, r.candidates.map((c) => [c.ref, c.eligible, c.score])]);
    const fresh = liveWorld(80); const e2 = fresh.events.docs.save(structuredClone(w.events.get(id)!)); void e2; const scratch = fresh.events.stageResults(id).map((r) => [r.stage.id, r.candidates.map((c) => [c.ref, c.eligible, c.score])]);
    expect(inc).toEqual(scratch);
  });
});
