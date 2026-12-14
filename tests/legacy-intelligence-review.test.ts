import { describe, expect, it } from "vitest";
import { LegacyIntelligenceReviewService } from "../src/library/LegacyIntelligenceReview";
import { resolveTrackIntelligence } from "../src/library/ResolvedTrackIntelligence";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import type { TrackPreparation } from "../src/preparation/types";
import type { TrackInfo } from "../src/core/engine/types";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";
import type { Doc, DocKind, DocPersistence } from "../src/setstudio/DocStore";

class MemIntel implements IntelligencePersistence {
  saves = 0; fail = false;
  data: IntelligenceSnapshot = { records: [], tags: [], trackTags: [] };
  async load() { return structuredClone(this.data); }
  async saveRecords(rows: TrackIntelligenceRow[]) { this.saves++; if(this.fail)throw new Error("disk failed"); for (const row of rows) { const i = this.data.records.findIndex((x) => x.ref === row.ref); if (i < 0) this.data.records.push(structuredClone(row)); else this.data.records[i] = structuredClone(row); this.data.trackTags = this.data.trackTags.filter((x) => x.ref !== row.ref); for (const tag_id of row.tag_ids) this.data.trackTags.push({ ref: row.ref, tag_id, source: "user-assigned", confidence: null, verified: 0, assigned_at: Date.now() }); } }
  async saveTag(tag: TagRow) { const i = this.data.tags.findIndex((x) => x.id === tag.id); if (i < 0) this.data.tags.push(structuredClone(tag)); else this.data.tags[i] = structuredClone(tag); }
  async removeTag(id: string) { this.data.tags = this.data.tags.filter((x) => x.id !== id); }
  async mergeTags() {}
}
class MemDocs implements DocPersistence { data=new Map<string,Doc>();async list(_kind:DocKind){return[...this.data.values()].map(x=>structuredClone(x));}async save(_kind:DocKind,doc:Doc){this.data.set(doc.id,structuredClone(doc));}async remove(_kind:DocKind,id:string){this.data.delete(id);} }
const track: TrackInfo = { ref: "a.mp3", title: "A", artist: "DJ", album: "", source: "local", bpm: 124, key: "8A", genre: "House" };
const prep: TrackPreparation = { schemaVersion: 1, trackId: "sha256:a", refs: [track.ref], fileSize: 1, title: "A", artist: "DJ", album: "", isrc: null, duration: 300, bpm: 124, key: "8A", keyConfidence: .8, energy: 4, energyConfidence: .6, sections: [], recommendedCues: [], gain: null, analysisVersion: 1, analysedAt: 1, updatedAt: 1, beatGrid: null, cuePoint: 0, cues: [], savedLoops: [], lastLoop: null, setOverrides: { energy: 8, genre: "Techno", moods: ["Dark"], updatedAt: 2 } };

async function setup(records = [prep], docs = new MemDocs()) {
  const persist = new MemIntel(), intel = new TrackIntelligenceStore(persist); await intel.load();
  const byRef = (ref: string) => ref === track.ref ? track : null;
  const resolved = { resolve: (ref: string) => resolveTrackIntelligence(ref, byRef(ref), records.find((r) => r.refs.includes(ref)), intel.getState()), invalidate: () => undefined };
  const deps={ preparation: { all: () => records }, library: { getByRef: byRef }, intelligence: intel, resolved, persist:docs };
  const service = new LegacyIntelligenceReviewService(deps);await service.load();
  return { service, intel, persist, docs, deps };
}

describe("legacy intelligence review", () => {
  it("inventories legacy-only values without changing either store", async () => {
    const { service, intel } = await setup(); const before = structuredClone(prep.setOverrides);
    const inv = service.inventory();
    expect(inv).toMatchObject({ affectedTracks: 1, legacyOnly: 2, unmapped: 1, conflicting: 0 });
    expect(inv.items.map((x) => x.field)).toEqual(["energy", "genre", "moods"]);
    expect(intel.get(track.ref).energy).toBeNull(); expect(prep.setOverrides).toEqual(before);
  });

  it("adopts explicitly through the canonical store, preserves legacy and supports undo", async () => {
    const { service, intel } = await setup(); const item = service.inventory().items.find((x) => x.field === "energy")!;
    expect(await service.adopt(item)).toBe(true); expect(intel.get(track.ref).energy).toBe(8); expect(prep.setOverrides?.energy).toBe(8);
    expect(intel.get(track.ref).provenance.energy?.source).toBe("user-assigned");
    expect(await service.undoLast()).toBe(true); expect(intel.get(track.ref).energy).toBeNull(); expect(prep.setOverrides?.energy).toBe(8);
  });

  it("does not adopt ambiguous content identities or invalid values", async () => {
    const ambiguous = { ...prep, refs: ["a.mp3", "b.mp3"], setOverrides: { energy: 12, updatedAt: 2 } };
    const persist = new MemIntel(), intel = new TrackIntelligenceStore(persist); await intel.load();
    const b = { ...track, ref: "b.mp3" };
    const byRef = (ref: string) => ref === "a.mp3" ? track : ref === "b.mp3" ? b : null;
    const resolved = { resolve: (ref: string) => resolveTrackIntelligence(ref, byRef(ref), ambiguous, intel.getState()), invalidate: () => undefined };
    const service = new LegacyIntelligenceReviewService({ preparation: { all: () => [ambiguous] }, library: { getByRef: byRef }, intelligence: intel, resolved });
    const item = service.inventory().items[0]!; expect(item.status).toBe("unresolved-identity"); expect(await service.adopt(item)).toBe(false); expect(intel.get("a.mp3").energy).toBeNull();
  });

  it("persists Review Later and reopens it when a source value changes",async()=>{
    const first=await setup(),item=first.service.inventory().items.find(x=>x.field==="energy")!;
    expect(await first.service.decide(item,"deferred")).toBe(true);
    const restarted=new LegacyIntelligenceReviewService(first.deps);await restarted.load();expect(restarted.inventory().items.find(x=>x.id===item.id)?.decision).toBe("deferred");
    prep.setOverrides!.energy=7;const changed=restarted.inventory().items.find(x=>x.id===item.id)!;expect(changed.decision).toBe("pending");expect(changed.decisionStale).toBe(true);prep.setOverrides!.energy=8;
  });

  it("adopts a safe bulk preview in one metadata transaction and rolls back on failure",async()=>{
    const ok=await setup(),safe=ok.service.inventory().items.filter(x=>x.status==="legacy-only"||x.status==="equivalent");
    expect(await ok.service.adoptMany(safe)).toBe(safe.length);expect(ok.persist.saves).toBe(1);expect(ok.intel.get(track.ref).energy).toBe(8);
    const failed=await setup();failed.persist.fail=true;const before=failed.intel.get(track.ref);expect(await failed.service.adoptMany(failed.service.inventory().items.filter(x=>x.status==="legacy-only"))).toBe(0);expect(failed.intel.get(track.ref)).toEqual(before);
  });
});
