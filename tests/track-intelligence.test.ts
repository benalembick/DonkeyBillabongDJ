import { describe, expect, it } from "vitest";
import { TrackIntelligenceStore } from "../src/library/TrackIntelligenceStore";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../src/platform";

function memory(initial?:IntelligenceSnapshot):IntelligencePersistence & {snapshot:IntelligenceSnapshot}{
  const port={snapshot:structuredClone(initial??{records:[],tags:[],trackTags:[]}),async load(){return structuredClone(port.snapshot)},async saveRecords(rows:TrackIntelligenceRow[]){const map=new Map(port.snapshot.records.map(r=>[r.ref,r]));for(const r of rows)map.set(r.ref,structuredClone(r));port.snapshot.records=[...map.values()];port.snapshot.trackTags=port.snapshot.trackTags.filter(a=>!rows.some(r=>r.ref===a.ref));for(const r of rows)for(const tag_id of r.tag_ids)port.snapshot.trackTags.push({ref:r.ref,tag_id,source:"user-assigned",confidence:null,verified:0,assigned_at:1});},async saveTag(tag:TagRow){port.snapshot.tags=[...port.snapshot.tags.filter(t=>t.id!==tag.id),structuredClone(tag)]},async removeTag(id:string){port.snapshot.tags=port.snapshot.tags.filter(t=>t.id!==id);port.snapshot.trackTags=port.snapshot.trackTags.filter(t=>t.tag_id!==id)},async mergeTags(from:string,to:string){for(const a of port.snapshot.trackTags)if(a.tag_id===from)a.tag_id=to;await port.removeTag(from)}};
  return port;
}

describe("track intelligence",()=>{
  it("keeps unknown ratings null and validates the 1-10 scale",async()=>{const store=new TrackIntelligenceStore(memory());await store.load();expect(store.get("a").energy).toBeNull();await store.update("a",{energy:7,danceability:4});expect(store.get("a").energy).toBe(7);await expect(store.update("a",{energy:0})).rejects.toThrow(/1/);});
  it("persists user provenance and review timestamps",async()=>{const port=memory(),store=new TrackIntelligenceStore(port);await store.load();await store.update("song",{genre:"House",reviewStatus:"reviewed",verified:true});expect(store.get("song").lastReviewed).toBeTypeOf("number");expect(store.get("song").provenance.genre.source).toBe("user-verified");expect(JSON.parse(port.snapshot.records[0].provenance).genre.verified).toBe(true);});
  it("supports stable tags, counts, bulk add/remove and merge",async()=>{const store=new TrackIntelligenceStore(memory());await store.load();const a=await store.createTag("mood","Happy"),b=await store.createTag("mood","Euphoric");await store.bulkUpdate(["1","2"],{addTagIds:[a.id]});expect(store.tags("mood").find(t=>t.id===a.id)?.count).toBe(2);await store.mergeTags(a.id,b.id);expect(store.get("1").tagIds).toEqual([b.id]);await store.bulkUpdate(["1"],{removeTagIds:[b.id]});expect(store.get("1").tagIds).toEqual([]);});
});
