import { Emitter } from "../core/events";
import type { IntelligencePersistence, IntelligenceSnapshot, TagRow, TrackIntelligenceRow } from "../platform";

export type TagCategory = "subgenre" | "mood" | "set" | "audience" | "occasion" | "characteristic" | "custom";
export type ContentStatus = "clean" | "explicit" | "unverified";
export type FamilySuitability = "approved" | "unsuitable" | "unreviewed";
export type ReviewStatus = "unreviewed" | "needs-review" | "reviewed";
export type MetadataSource = "embedded" | "imported" | "analysis" | "ai-suggested" | "user-assigned" | "user-verified";
export interface FieldProvenance { source: MetadataSource; timestamp: number; confidence: number | null; verified: boolean }
export interface IntelligenceTag { id: string; category: TagCategory; name: string; color: string | null; description: string; favorite: boolean; position: number; count: number }
export interface TrackIntelligence {
  ref: string; genre: string | null; year: number | null; energy: number | null; danceability: number | null; familiarity: number | null; singalong: number | null;
  contentStatus: ContentStatus; familySuitability: FamilySuitability; trackVersion: string | null; color: string | null; notes: string; reviewNotes: string;
  reviewStatus: ReviewStatus; lastReviewed: number | null; updatedAt: number; provenance: Record<string, FieldProvenance>; tagIds: string[];
}
export interface IntelligenceState { records: Record<string, TrackIntelligence>; tags: IntelligenceTag[]; loaded: boolean; revision: number }
export type IntelligencePatch = Partial<Omit<TrackIntelligence, "ref" | "tagIds" | "updatedAt" | "provenance">> & { addTagIds?: string[]; removeTagIds?: string[]; replaceTagIds?: string[]; clear?: (keyof TrackIntelligence)[]; verified?: boolean };

export const TAG_CATEGORIES: { id: TagCategory; label: string; starter: string[] }[] = [
  { id:"subgenre", label:"Subgenre", starter:[] },
  { id:"mood", label:"Mood", starter:["Happy","Feel Good","Euphoric","Relaxed","Chill","Emotional","Romantic","Nostalgic","Dramatic","Uplifting","Dark","Aggressive","Funky","Playful","Atmospheric","Festive"] },
  { id:"set", label:"Set suitability", starter:["Arrival","Background","Warm Up","Get Them Dancing","Build Energy","Peak Time","Recovery","Floor Filler","Sing-Along","Closing Anthem","Wind Down","Last Song"] },
  { id:"audience", label:"Audience", starter:["Children","Teenagers","Young Adults","Adults","Older Adults","Mixed Ages","Family Audience"] },
  { id:"occasion", label:"Occasion", starter:["Birthday Party","Wedding","School Disco","Scouts Disco","Christmas Party","New Year's Eve","Festival","Club","Corporate Event","Family Event","Outdoor Event","Background Music","Dinner","Reception"] },
  { id:"characteristic", label:"Musical characteristics", starter:["Strong Intro","Long Intro","Short Intro","Strong Outro","Big Chorus","Big Drop","Long Build-Up","Instrumental","Vocal Heavy","Acapella Friendly","Strong Bassline","Strong Percussion","Easy to Mix","Difficult to Mix","Action Dance","Party Game","Crowd Participation","Anthem"] },
  { id:"custom", label:"Custom", starter:[] },
];
export const GENRES = ["Pop","Dance & EDM","House","Techno","Trance","Drum & Bass","Rock","Alternative","Indie","Hip-Hop","R&B","Disco","Funk","Soul","Country","Reggae","Latin","Classical","Jazz","Christmas","Other"];
export const TRACK_VERSIONS = ["Original","Radio Edit","Clean Edit","Explicit Version","Extended Mix","Remix","Mashup","Live Version","Instrumental","Acapella","Cover","Rework"];

export class TrackIntelligenceStore extends Emitter<{ change: IntelligenceState }> {
  private state: IntelligenceState = { records:{}, tags:[], loaded:false, revision:0 };
  private writing = Promise.resolve();
  constructor(private readonly persistence: IntelligencePersistence, private readonly onError:(e:unknown)=>void=()=>undefined){ super(); }
  async load(){ try { this.apply(await this.persistence.load()); } catch(e){ this.onError(e); this.set({loaded:true}); } }
  getState(){ return this.state; }
  get(ref:string):TrackIntelligence { return this.state.records[ref] ?? emptyRecord(ref); }
  tags(category?:TagCategory){ return this.state.tags.filter(t=>!category||t.category===category).sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.position-b.position||a.name.localeCompare(b.name)); }
  tracksForTag(id:string){ return Object.values(this.state.records).filter(r=>r.tagIds.includes(id)).map(r=>r.ref); }
  async update(ref:string, patch:IntelligencePatch){ return this.bulkUpdate([ref],patch); }
  async bulkUpdate(refs:string[], patch:IntelligencePatch){
    const now=Date.now(), source:MetadataSource=patch.verified?"user-verified":"user-assigned", rows=[...new Set(refs)].map(ref=>{
      const old=this.get(ref), next={...old,provenance:{...old.provenance},tagIds:[...old.tagIds],updatedAt:now};
      for(const [key,value] of Object.entries(patch)){ if(["addTagIds","removeTagIds","replaceTagIds","clear","verified"].includes(key))continue; (next as unknown as Record<string,unknown>)[key]=value; const unchanged=!patch.verified&&JSON.stringify((old as unknown as Record<string,unknown>)[key])===JSON.stringify(value); if(!unchanged) next.provenance[key]={source,timestamp:now,confidence:null,verified:!!patch.verified}; }
      for(const key of patch.clear??[]){ if(["energy","danceability","familiarity","singalong","year","genre","trackVersion","color"].includes(String(key))) (next as unknown as Record<string,unknown>)[key]=null; else if(["notes","reviewNotes"].includes(String(key))) (next as unknown as Record<string,unknown>)[key]=""; delete next.provenance[String(key)]; }
      if(patch.replaceTagIds) next.tagIds=[...new Set(patch.replaceTagIds)];
      if(patch.addTagIds) next.tagIds=[...new Set([...next.tagIds,...patch.addTagIds])];
      if(patch.removeTagIds){const drop=new Set(patch.removeTagIds);next.tagIds=next.tagIds.filter(id=>!drop.has(id));}
      if (patch.reviewStatus === "reviewed" && patch.lastReviewed === undefined) next.lastReviewed = now;
      validate(next); return next;
    });
    this.set({records:{...this.state.records,...Object.fromEntries(rows.map(r=>[r.ref,r]))}});
    this.writing=this.writing.then(()=>this.persistence.saveRecords(rows.map(toRow))).catch(this.onError); await this.writing;
  }
  /**
   * Low-level write used by the AI Library Assistant (accepting and undoing suggestions). Unlike `bulkUpdate` it takes the provenance
   * to record, so an accepted suggestion is stored as "ai-suggested" rather than posing as a user assignment. Persisted and emitted
   * like any other change, so Smart Crates and counts refresh through the existing invalidation path.
   */
  async setFields(ref:string, change:{ fields?:Record<string,{value:unknown;provenance:FieldProvenance|null}>; addTagIds?:string[]; removeTagIds?:string[] }){
    const now=Date.now(), old=this.get(ref), next={...old,provenance:{...old.provenance},tagIds:[...old.tagIds],updatedAt:now};
    for(const [k,v] of Object.entries(change.fields??{})){ (next as unknown as Record<string,unknown>)[k]=v.value; if(v.provenance)next.provenance[k]=v.provenance; else delete next.provenance[k]; }
    if(change.removeTagIds){const drop=new Set(change.removeTagIds);next.tagIds=next.tagIds.filter(id=>!drop.has(id));}
    if(change.addTagIds) next.tagIds=[...new Set([...next.tagIds,...change.addTagIds])];
    validate(next);
    this.set({records:{...this.state.records,[ref]:next}});
    this.writing=this.writing.then(()=>this.persistence.saveRecords([toRow(next)])).catch(this.onError); await this.writing; return next;
  }
  /**
   * Transactional batch form of `setFields`: every change is applied to one working copy, then committed with ONE state update
   * (one change event, one tag recount) and ONE persistence write. Changes for the same ref accumulate in order. If any change
   * fails validation nothing is applied or written.
   */
  async setFieldsMany(changes:{ ref:string; fields?:Record<string,{value:unknown;provenance:FieldProvenance|null}>; addTagIds?:string[]; removeTagIds?:string[] }[]){
    if(!changes.length) return 0;
    const now=Date.now(), work=new Map<string,TrackIntelligence>();
    for(const c of changes){
      const old=work.get(c.ref)??this.get(c.ref), next={...old,provenance:{...old.provenance},tagIds:[...old.tagIds],updatedAt:now};
      for(const [k,v] of Object.entries(c.fields??{})){ (next as unknown as Record<string,unknown>)[k]=v.value; if(v.provenance)next.provenance[k]=v.provenance; else delete next.provenance[k]; }
      if(c.removeTagIds){const drop=new Set(c.removeTagIds);next.tagIds=next.tagIds.filter(id=>!drop.has(id));}
      if(c.addTagIds) next.tagIds=[...new Set([...next.tagIds,...c.addTagIds])];
      validate(next); work.set(c.ref,next);
    }
    const rows=[...work.values()], before=Object.fromEntries(rows.map(r=>[r.ref,this.state.records[r.ref]]));
    this.set({records:{...this.state.records,...Object.fromEntries(rows.map(r=>[r.ref,r]))}});
    let failure:unknown=null;
    this.writing=this.writing.then(()=>this.persistence.saveRecords(rows.map(toRow))).catch((e)=>{failure=e;this.onError(e);}); await this.writing;
    if(failure){const records={...this.state.records};for(const r of rows){const old=before[r.ref];if(old)records[r.ref]=old;else delete records[r.ref];}this.set({records});throw failure;}
    return rows.length;
  }
  async createTag(category:TagCategory,name:string, opts:Partial<Pick<IntelligenceTag,"color"|"description"|"favorite">>={}){
    const clean=name.trim().replace(/\s+/g," "); if(!clean) throw new Error("Tag name is required");
    const duplicate=this.state.tags.find(t=>t.category===category&&norm(t.name)===norm(clean)); if(duplicate)return duplicate;
    const tag:IntelligenceTag={id:`tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`,category,name:clean,color:opts.color??null,description:opts.description??"",favorite:opts.favorite??false,position:this.tags(category).length,count:0};
    this.set({tags:[...this.state.tags,tag]}); this.writing=this.writing.then(()=>this.persistence.saveTag(toTagRow(tag))).catch(this.onError); await this.writing; return tag;
  }
  async renameTag(id:string,name:string){ const tag=this.state.tags.find(t=>t.id===id); if(!tag)return; const clean=name.trim().replace(/\s+/g," "); if(!clean)throw new Error("Tag name is required"); const dupe=this.state.tags.find(t=>t.id!==id&&t.category===tag.category&&norm(t.name)===norm(clean)); if(dupe)throw new Error("A tag with that name already exists in this category"); const next={...tag,name:clean};this.set({tags:this.state.tags.map(t=>t.id===id?next:t)});await this.persistence.saveTag(toTagRow(next)); }
  async updateTag(id:string,patch:Partial<Pick<IntelligenceTag,"color"|"description"|"favorite"|"position">>){const tag=this.state.tags.find(t=>t.id===id);if(!tag)return;const next={...tag,...patch};this.set({tags:this.state.tags.map(t=>t.id===id?next:t)});await this.persistence.saveTag(toTagRow(next));}
  async mergeTags(fromId:string,toId:string){ if(fromId===toId)return; await this.persistence.mergeTags(fromId,toId); const records=Object.fromEntries(Object.entries(this.state.records).map(([ref,r])=>[ref,{...r,tagIds:[...new Set(r.tagIds.map(id=>id===fromId?toId:id))]}]));this.set({records,tags:this.state.tags.filter(t=>t.id!==fromId)}); }
  async removeTag(id:string){ await this.persistence.removeTag(id); const records=Object.fromEntries(Object.entries(this.state.records).map(([ref,r])=>[ref,{...r,tagIds:r.tagIds.filter(x=>x!==id)}]));this.set({records,tags:this.state.tags.filter(t=>t.id!==id)}); }
  async flush(){await this.writing;}
  private apply(s:IntelligenceSnapshot){ const tags=s.tags.map(fromTagRow), byTag=new Map(tags.map(t=>[t.id,t])); for(const a of s.trackTags)if(byTag.has(a.tag_id))byTag.get(a.tag_id)!.count++; const tagsByRef=new Map<string,string[]>();for(const a of s.trackTags){const l=tagsByRef.get(a.ref);if(l)l.push(a.tag_id);else tagsByRef.set(a.ref,[a.tag_id]);}const records=Object.fromEntries(s.records.map(r=>{const v=fromRow(r);v.tagIds=tagsByRef.get(r.ref)??[];return[r.ref,v]}));this.set({records,tags,loaded:true}); }
  private set(p:Partial<IntelligenceState>){const next={...this.state,...p,revision:this.state.revision+1};if(p.records){const counts=new Map<string,number>();for(const r of Object.values(next.records))for(const id of r.tagIds)counts.set(id,(counts.get(id)??0)+1);next.tags=next.tags.map(t=>({...t,count:counts.get(t.id)??0}));}this.state=next;this.emit("change",this.state);}
}
function validate(r:TrackIntelligence){for(const k of ["energy","danceability","familiarity","singalong"] as const){const v=r[k];if(v!==null&&(!Number.isInteger(v)||v<1||v>10))throw new Error(`${k} must be unknown or 1–10`);}if(r.year!==null&&(r.year<1000||r.year>9999))throw new Error("Invalid release year");}
const norm=(s:string)=>s.trim().replace(/\s+/g," ").toLocaleLowerCase();
const emptyRecord=(ref:string):TrackIntelligence=>({ref,genre:null,year:null,energy:null,danceability:null,familiarity:null,singalong:null,contentStatus:"unverified",familySuitability:"unreviewed",trackVersion:null,color:null,notes:"",reviewNotes:"",reviewStatus:"unreviewed",lastReviewed:null,updatedAt:0,provenance:{},tagIds:[]});
const toRow=(r:TrackIntelligence):TrackIntelligenceRow=>({ref:r.ref,genre:r.genre,year:r.year,energy:r.energy,danceability:r.danceability,familiarity:r.familiarity,singalong:r.singalong,content_status:r.contentStatus,family_suitability:r.familySuitability,track_version:r.trackVersion,color:r.color,notes:r.notes,review_notes:r.reviewNotes,review_status:r.reviewStatus,last_reviewed:r.lastReviewed,updated_at:r.updatedAt,provenance:JSON.stringify(r.provenance),tag_ids:r.tagIds});
const fromRow=(r:TrackIntelligenceRow):TrackIntelligence=>({...emptyRecord(r.ref),genre:r.genre,year:r.year,energy:r.energy,danceability:r.danceability,familiarity:r.familiarity,singalong:r.singalong,contentStatus:r.content_status as ContentStatus,familySuitability:r.family_suitability as FamilySuitability,trackVersion:r.track_version,color:r.color,notes:r.notes,reviewNotes:r.review_notes,reviewStatus:r.review_status as ReviewStatus,lastReviewed:r.last_reviewed,updatedAt:r.updated_at,provenance:JSON.parse(r.provenance||"{}")});
const toTagRow=(t:IntelligenceTag):TagRow=>({id:t.id,category:t.category,name:t.name,normalized_name:norm(t.name),color:t.color,description:t.description,favorite:t.favorite?1:0,position:t.position,created_at:Date.now(),updated_at:Date.now()});
const fromTagRow=(t:TagRow):IntelligenceTag=>({id:t.id,category:t.category as TagCategory,name:t.name,color:t.color,description:t.description,favorite:!!t.favorite,position:t.position,count:0});
