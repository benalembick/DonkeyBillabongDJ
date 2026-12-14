/** Explicit review/adoption of legacy Set Studio manual values. Legacy preparation is never modified. */
import type { TrackInfo } from "../core/engine/types";
import type { PreparationStore } from "../preparation/PreparationStore";
import type { FieldProvenance, TrackIntelligence, TrackIntelligenceStore } from "./TrackIntelligenceStore";
import type { ConflictKind, ResolvedTrackIntelligenceService } from "./ResolvedTrackIntelligence";
import type { DocPersistence } from "../setstudio/DocStore";

export type LegacyField = "energy" | "genre" | "subgenre" | "moods";
export type LegacyDecisionStatus = "pending" | "equivalent" | "canonical-retained" | "legacy-adopted" | "deferred" | "unresolved-identity" | "invalid-legacy";
export interface LegacyReviewDecision { id: string; updatedAt: number; itemId: string; trackId: string; ref: string | null; field: LegacyField; status: LegacyDecisionStatus; legacyFingerprint: string; canonicalFingerprint: string; decidedAt: number }
export interface LegacyReviewItem {
  id: string; trackId: string; refs: string[]; ref: string | null; track: TrackInfo | null;
  field: LegacyField; legacyValue: number | string | string[]; canonicalValue: number | string | string[] | null;
  audioValue: number | string | string[] | null; effectiveValue: number | string | string[] | null;
  status: ConflictKind;
  decision: LegacyDecisionStatus; decisionStale: boolean;
}
export interface LegacyInventorySummary { affectedTracks: number; equivalent: number; legacyOnly: number; conflicting: number; unmapped: number; invalid: number; unresolvedIdentity: number; items: LegacyReviewItem[] }

interface Deps {
  preparation: Pick<PreparationStore, "all">;
  library: { getByRef(ref: string): TrackInfo | null };
  intelligence: Pick<TrackIntelligenceStore, "get" | "getState" | "setFields" | "setFieldsMany" | "createTag">;
  resolved: Pick<ResolvedTrackIntelligenceService, "resolve" | "invalidate">;
  persist?: DocPersistence | null;
  onError?: (e: unknown) => void;
}
const provenance = (): FieldProvenance => ({ source: "user-assigned", timestamp: Date.now(), confidence: null, verified: false });
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class LegacyIntelligenceReviewService {
  private undoStack: { records: { ref: string; record: TrackIntelligence }[]; itemIds: string[] }[] = [];
  private decisions = new Map<string, LegacyReviewDecision>();
  constructor(private readonly d: Deps) {}

  async load(): Promise<void> {
    try {
      for (const raw of await this.d.persist?.list("legacyreview") ?? []) {
        const x = raw as Partial<LegacyReviewDecision>;
        if (typeof x.id === "string" && typeof x.itemId === "string" && typeof x.status === "string") this.decisions.set(x.itemId, x as LegacyReviewDecision);
      }
    } catch (e) { this.d.onError?.(e); }
  }
  flush(): Promise<void> { return Promise.resolve(); }
  private fingerprint(value: unknown): string { const s=JSON.stringify(value);let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return(h>>>0).toString(36); }
  private decisionFor(id: string, legacy: unknown, canonical: unknown): { decision: LegacyDecisionStatus; decisionStale: boolean } {
    const d=this.decisions.get(id); if(!d)return{decision:"pending",decisionStale:false};
    const stale=d.legacyFingerprint!==this.fingerprint(legacy)||d.canonicalFingerprint!==this.fingerprint(canonical);
    return { decision: stale ? "pending" : d.status, decisionStale: stale };
  }

  inventory(): LegacyInventorySummary {
    const items: LegacyReviewItem[] = [], affected = new Set<string>();
    for (const prep of this.d.preparation.all()) {
      const ov = prep.setOverrides; if (!ov) continue;
      const liveRefs = prep.refs.filter((ref) => !!this.d.library.getByRef(ref));
      const ref = liveRefs.length === 1 ? liveRefs[0]! : null;
      if (ref) affected.add(ref); else affected.add(prep.trackId);
      const resolved = ref ? this.d.resolved.resolve(ref) : null;
      const add = (field: LegacyField, legacyValue: number | string | string[] | undefined, canonicalValue: LegacyReviewItem["canonicalValue"], audioValue: LegacyReviewItem["audioValue"], status?: ConflictKind) => {
        if (legacyValue === undefined || legacyValue === "" || (Array.isArray(legacyValue) && !legacyValue.length)) return;
        let kind = status ?? (canonicalValue == null ? "legacy-only" : eq(canonicalValue, legacyValue) ? "equivalent" : "conflicting-manual");
        if (field === "energy" && (typeof legacyValue !== "number" || legacyValue < 1 || legacyValue > 10)) kind = "invalid-legacy";
        if (!ref) kind = "unresolved-identity";
        const itemId=`${prep.trackId}:${field}`, decision=this.decisionFor(itemId,legacyValue,canonicalValue);
        if(decision.decision==="pending"&&!decision.decisionStale){if(kind==="invalid-legacy")decision.decision="invalid-legacy";else if(kind==="unresolved-identity")decision.decision="unresolved-identity";}
        items.push({ id: itemId, trackId: prep.trackId, refs: [...prep.refs], ref, track: ref ? this.d.library.getByRef(ref) : null, field, legacyValue, canonicalValue, audioValue, effectiveValue: field === "energy" ? resolved?.energy.effective.value ?? null : field === "genre" ? resolved?.genre.value ?? null : field === "subgenre" ? resolved?.subgenres.value ?? null : resolved?.moods.value ?? null, status: kind, ...decision });
      };
      add("energy", ov.energy, resolved?.energy.manual.value ?? null, resolved?.energy.audio.value ?? null, resolved?.energy.legacy.conflict?.kind);
      add("genre", ov.genre, resolved?.genre.origin === "user-approved" ? resolved.genre.value : null, prep.intel?.genre ?? null, resolved?.genre.conflict?.kind);
      add("subgenre", ov.subgenre, resolved?.subgenres.origin === "user-approved" ? resolved.subgenres.value : null, prep.intel?.subgenre ?? null, resolved?.subgenres.conflict?.kind);
      add("moods", ov.moods, resolved?.moods.origin === "user-approved" ? resolved.moods.value : null, prep.intel?.moods ?? null, resolved?.moods.conflict?.kind);
    }
    return { affectedTracks: affected.size, equivalent: items.filter((x) => x.status === "equivalent").length, legacyOnly: items.filter((x) => x.status === "legacy-only").length, conflicting: items.filter((x) => x.status === "conflicting-manual").length, unmapped: items.filter((x) => x.status === "unmapped-legacy").length, invalid: items.filter((x) => x.status === "invalid-legacy").length, unresolvedIdentity: items.filter((x) => x.status === "unresolved-identity").length, items };
  }

  async decide(item: LegacyReviewItem, status: LegacyDecisionStatus): Promise<boolean> {
    if ((status === "legacy-adopted" || status === "equivalent") && (!item.ref || item.status === "invalid-legacy" || item.status === "unresolved-identity")) return false;
    const current=this.inventory().items.find(x=>x.id===item.id)??item, now=Date.now();
    const doc:LegacyReviewDecision={id:`legacyreview:${item.id}`,itemId:item.id,trackId:item.trackId,ref:item.ref,field:item.field,status,
      legacyFingerprint:this.fingerprint(current.legacyValue),canonicalFingerprint:this.fingerprint(current.canonicalValue),decidedAt:now,updatedAt:now};
    try { await this.d.persist?.save("legacyreview",doc); this.decisions.set(item.id,doc); return true; }
    catch(e){this.d.onError?.(e);return false;}
  }

  private async changeFor(item: LegacyReviewItem) {
    if (!item.ref) throw new Error("Legacy item has no resolved track");
    if (item.field === "energy" || item.field === "genre") return { ref:item.ref, fields:{[item.field]:{value:item.legacyValue,provenance:provenance()}} };
    const category=item.field === "moods" ? "mood" : "subgenre", values=Array.isArray(item.legacyValue)?item.legacyValue:[item.legacyValue], ids:string[]=[];
    for(const name of values){const state=this.d.intelligence.getState(),found=state.tags.find(t=>t.category===category&&t.name.localeCompare(String(name),undefined,{sensitivity:"accent"})===0);ids.push((found??await this.d.intelligence.createTag(category,String(name))).id);}
    const state=this.d.intelligence.getState(),current=this.d.intelligence.get(item.ref),removeTagIds=current.tagIds.filter(id=>state.tags.some(t=>t.id===id&&t.category===category));
    return {ref:item.ref,addTagIds:ids,removeTagIds};
  }

  async adopt(item: LegacyReviewItem): Promise<boolean> {
    if (!item.ref || item.status === "invalid-legacy" || item.status === "unresolved-identity") return false;
    const old=structuredClone(this.d.intelligence.get(item.ref));
    try { await this.d.intelligence.setFieldsMany([await this.changeFor(item)]); }
    catch { return false; }
    this.undoStack.push({records:[{ref:item.ref,record:old}],itemIds:[item.id]}); this.d.resolved.invalidate(item.ref);
    await this.decide(this.inventory().items.find(x=>x.id===item.id)??item,"legacy-adopted"); return true;
  }

  /** One validated metadata transaction and one consumer invalidation per affected ref. */
  async adoptMany(items: LegacyReviewItem[]): Promise<number> {
    const safe=items.filter(x=>x.ref&&(x.status==="legacy-only"||x.status==="equivalent"));
    if(!safe.length)return 0;
    const refs=[...new Set(safe.map(x=>x.ref!))],before=refs.map(ref=>({ref,record:structuredClone(this.d.intelligence.get(ref))}));
    const changes=[];for(const item of safe)changes.push(await this.changeFor(item));
    try { await this.d.intelligence.setFieldsMany(changes); }
    catch { return 0; }
    this.undoStack.push({records:before,itemIds:safe.map(x=>x.id)}); for(const ref of refs)this.d.resolved.invalidate(ref);
    for(const item of safe)await this.decide(this.inventory().items.find(x=>x.id===item.id)??item,"legacy-adopted");
    return safe.length;
  }

  async undoLast(): Promise<boolean> {
    const last=this.undoStack.pop();if(!last)return false;
    const changes=last.records.map(({ref,record})=>{const now=this.d.intelligence.get(ref),fields:Record<string,{value:unknown;provenance:FieldProvenance|null}>={};for(const key of ["energy","genre"] as const)fields[key]={value:record[key],provenance:record.provenance[key]??null};return{ref,fields,addTagIds:record.tagIds,removeTagIds:now.tagIds.filter(id=>!record.tagIds.includes(id))};});
    try { await this.d.intelligence.setFieldsMany(changes); } catch { this.undoStack.push(last); return false; }
    for(const {ref} of last.records)this.d.resolved.invalidate(ref);
    for(const id of last.itemIds){const item=this.inventory().items.find(x=>x.id===id);if(item)await this.decide(item,"pending");}
    return true;
  }
}
