/**
 * Suggestions live here, separate from authoritative metadata. Only `accept*` writes to the Track Intelligence store, and
 * only through its normal validation. Rejections are remembered by fingerprint so an unchanged suggestion does not return.
 */
import { Emitter } from "../../core/events";
import type { DocPersistence } from "../../setstudio/DocStore";
import type { FieldProvenance, MetadataSource, TrackIntelligence, TrackIntelligenceStore } from "../TrackIntelligenceStore";
import { isUserValue } from "./classify";
import { docIdFor, emptyPrefs, STRENGTH_CONFIDENCE, type PreferenceDoc, type SuggestionDoc, type SuggestionItem, type SuggestionStatus, type UndoSnapshot } from "./types";
import { tagKey } from "./tagMatch";

export interface AcceptOptions { /** Written instead of the suggestion (edit-and-accept). */ value?: string | number; tagName?: string; /** Allow replacing a value you set yourself. Bulk operations never set this. */ replaceProtected?: boolean }
export type AcceptResult = { ok: true } | { ok: false; reason: "protected" | "invalid" | "missing" | "advice" | "already-decided"; message: string };

const SCALAR_INT = new Set(["energy", "danceability", "familiarity", "singalong"]);
export type Coerced = { ok: true; value: string | number } | { ok: false; message: string };
/** Validation shared by single and bulk accept. */
export function coerceScalar(field: string, raw: string | number): Coerced {
  let value: string | number = raw;
  if (SCALAR_INT.has(field)) { const n = Number(value); if (!Number.isInteger(n) || n < 1 || n > 10) return { ok: false, message: `${field} must be a whole number from 1 to 10.` }; value = n; }
  if (field === "year") { const n = Number(value); if (!Number.isInteger(n) || n < 1900 || n > new Date().getFullYear() + 1) return { ok: false, message: "Enter a release year between 1900 and next year." }; value = n; }
  if (field === "contentStatus" && value !== "clean" && value !== "explicit") return { ok: false, message: "Content status must be clean or explicit." };
  if (field === "genre" || field === "trackVersion") { value = String(value).trim(); if (!value) return { ok: false, message: "A value is required." }; }
  return { ok: true, value };
}
const sourceOf = (it: SuggestionItem, edited: boolean): MetadataSource => (edited ? "user-assigned" : it.source === "embedded" ? "embedded" : it.source === "analysis" || it.source === "heuristic" ? "analysis" : "ai-suggested");

export class SuggestionStore extends Emitter<{ change: number }> {
  private docs = new Map<string, SuggestionDoc>();
  private prefsDoc: PreferenceDoc = emptyPrefs();
  private writing: Promise<void> = Promise.resolve();
  private queue = new Map<string, SuggestionDoc>();
  private flushing = false;
  private persistence: { status:"saved"|"pending"|"saving"|"failed"|"retrying"; pending:number; error:string|null }={status:"saved",pending:0,error:null};
  /** Write-behind pacing, adjustable by the host: smaller batches and longer pauses while a performance is playing. */
  private urgent = false;
  drainBatch: () => number = () => 100; drainDelay: () => number = () => 0;
  revision = 0;
  loaded = false;
  constructor(private readonly persist: DocPersistence | null, private readonly intel: Pick<TrackIntelligenceStore, "get" | "getState" | "setFields" | "setFieldsMany" | "createTag" | "removeTag" | "tags">, private readonly onError: (e: unknown) => void = () => undefined) { super(); }

  async load(): Promise<void> {
    try {
      const rows = (this.persist ? await this.persist.list("aisuggestion") : []) as SuggestionDoc[];
      for (const d of rows) if (d && typeof d.ref === "string" && Array.isArray(d.items)) this.docs.set(d.ref, d);
      const prefs = (this.persist ? await this.persist.list("aipref") : []) as PreferenceDoc[];
      if (prefs[0]) this.prefsDoc = { ...emptyPrefs(), ...prefs[0] };
    } catch (e) { this.onError(e); }
    this.loaded = true; this.bump();
  }
  private bump() { this.revision++; this.emit("change", this.revision); }

  get(ref: string): SuggestionDoc | undefined { return this.docs.get(ref); }
  persistenceState(){return{...this.persistence};}
  allDocs(): IterableIterator<SuggestionDoc> { return this.docs.values(); }
  prefs(): PreferenceDoc { return this.prefsDoc; }
  items(status?: SuggestionStatus): { doc: SuggestionDoc; item: SuggestionItem }[] {
    const out: { doc: SuggestionDoc; item: SuggestionItem }[] = [];
    for (const doc of this.docs.values()) for (const item of doc.items) if (!status || item.status === status) out.push({ doc, item });
    return out;
  }
  pendingRefs(): Set<string> { const s = new Set<string>(); for (const doc of this.docs.values()) if (doc.items.some((i) => i.status === "pending")) s.add(doc.ref); return s; }
  isSeen(ref: string, evFp: string): boolean { return !!this.docs.get(ref)?.seen?.includes(evFp); }

  /** Whether this exact suggestion was already decided for the same evidence (so it must not reappear). */
  private suppressed(doc: SuggestionDoc | undefined, it: SuggestionItem): boolean {
    const old = doc?.items.find((x) => x.id === it.id && x.fingerprint === it.fingerprint);
    if (!old) return false;
    if (old.status === "pending") return false;
    return old.evidenceFp === it.evidenceFp || old.status === "accepted" || old.status === "edited";
  }

  /** Store the result of analysing a track. Returns how many items were new and how many were suppressed as already decided. */
  upsert(ref: string, items: SuggestionItem[], evFp: string, opts: { force?: boolean } = {}): { added: number; suppressed: number } {
    const old = this.docs.get(ref);
    let added = 0, suppressed = 0;
    const kept = new Map<string, SuggestionItem>((old?.items ?? []).filter((i) => i.status !== "pending").map((i) => [i.id, i]));
    const pendingOld = new Map((old?.items ?? []).filter((i) => i.status === "pending").map((i) => [i.id, i]));
    const merged: SuggestionItem[] = [...kept.values()];
    for (const it of items) {
      if (!opts.force && this.suppressed(old, it)) { suppressed++; continue; }
      const prev = kept.get(it.id);
      if (prev && prev.fingerprint === it.fingerprint && prev.status !== "pending" && opts.force) merged.splice(merged.indexOf(prev), 1);
      else if (prev && prev.fingerprint !== it.fingerprint) merged.splice(merged.indexOf(prev), 1);   // a different value for the same slot supersedes the old decision
      if (!pendingOld.has(it.id)) added++;
      merged.push(it);
    }
    for (const [id, p] of pendingOld) if (!items.some((i) => i.id === id)) merged.push(p);          // keep pending items from other fields/jobs
    const doc: SuggestionDoc = { id: docIdFor(ref), ref, updatedAt: Date.now(), items: merged, seen: [...(old?.seen ?? []).filter((s) => s !== evFp), evFp].slice(-8) };
    this.docs.set(ref, doc); this.enqueue(doc); this.bump();
    return { added, suppressed };
  }

  private persistenceSet(status:typeof this.persistence.status,error:string|null=this.persistence.error){const changed=status!==this.persistence.status||error!==this.persistence.error;this.persistence={status,pending:this.queue.size,error};if(changed)this.bump();}
  private enqueue(doc: SuggestionDoc) { this.queue.set(doc.ref, doc); this.persistenceSet(this.persistence.status==="saved"||this.persistence.status==="failed"?"pending":this.persistence.status,null); void this.drain(); }
  private async drain() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      this.persistenceSet(this.persistence.status==="failed"?"retrying":"saving",null);
      while (this.queue.size) {
        const batch = [...this.queue.values()].slice(0, this.urgent ? 100 : Math.max(1, this.drainBatch()));
        for (const d of batch) { try { await this.persist?.save("aisuggestion", structuredClone(d)); if(this.queue.get(d.ref)===d)this.queue.delete(d.ref); }
          catch (e) { this.onError(e); this.persistenceSet("failed",e instanceof Error?e.message:String(e)); return; } }
        this.persistenceSet(this.queue.size?"saving":"saved",null);
        await new Promise((r) => setTimeout(r, this.urgent ? 0 : this.drainDelay()));
      }
    } finally { this.flushing = false; if(!this.queue.size)this.persistenceSet("saved",null); }
  }
  retryPersistence(){if(!this.queue.size)return;this.persistenceSet("retrying",null);void this.drain();}
  /** Explicit flush (shutdown, tab hidden): not throttled. */
  async flush(): Promise<void> { this.urgent = true; try { while (this.flushing || this.queue.size) { if(this.persistence.status==="failed")break;void this.drain();await new Promise((r)=>setTimeout(r,5)); } await this.writing; } finally { this.urgent = false; } }

  private update(ref: string, id: string, patch: Partial<SuggestionItem>) {
    const doc = this.docs.get(ref); if (!doc) return;
    const next: SuggestionDoc = { ...doc, updatedAt: Date.now(), items: doc.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) };
    this.docs.set(ref, next); this.enqueue(next); this.bump();
  }

  /** Accept (optionally edited). Writes through the Track Intelligence store with "ai-suggested" (or user-assigned if edited) provenance. */
  async accept(ref: string, itemId: string, opts: AcceptOptions = {}): Promise<AcceptResult> {
    const doc = this.docs.get(ref), item = doc?.items.find((i) => i.id === itemId);
    if (!doc || !item) return { ok: false, reason: "missing", message: "That suggestion no longer exists." };
    if (item.status !== "pending" && item.status !== "skipped") return { ok: false, reason: "already-decided", message: "Already decided." };
    const rec = this.intel.get(ref), now = Date.now(), edited = opts.value !== undefined || opts.tagName !== undefined;
    const prov = (confidence: number | null): FieldProvenance => ({ source: sourceOf(item, edited), timestamp: now, confidence: edited ? null : confidence, verified: false });
    const undo: UndoSnapshot = {};
    let applied: string | number | null = null;

    if (item.kind === "advice") {
      // Advice can only flag the track for your review. It never approves, and never edits suitability or content.
      await this.intel.setFields(ref, { fields: { reviewStatus: { value: "needs-review", provenance: null } } });
      this.finish(ref, item, edited, "accepted", item.suggested, undo); return { ok: true };
    }
    if (item.kind === "tag") {
      const cat = item.tagCategory!;
      let tagId = item.tagId ?? null;
      const name = (opts.tagName ?? item.newTagName ?? "").trim();
      if (opts.tagName) { const t = this.intel.getState().tags.find((x) => x.category === cat && tagKey(x.name) === tagKey(opts.tagName!)); tagId = t?.id ?? null; }
      if (!tagId) {
        if (!name) return { ok: false, reason: "invalid", message: "A tag name is required." };
        const before = this.intel.getState().tags.length;
        const made = await this.intel.createTag(cat, name);
        tagId = made.id; if (this.intel.getState().tags.length > before) undo.createdTagId = made.id;
      }
      if (rec.tagIds.includes(tagId)) { this.finish(ref, item, edited, "accepted", item.suggested, undo); return { ok: true }; }
      await this.intel.setFields(ref, { addTagIds: [tagId] });
      undo.addedTagIds = [tagId];
      applied = this.intel.getState().tags.find((t) => t.id === tagId)?.name ?? name;
      this.learnTag(item, tagId, edited || !item.tagId);
      this.finish(ref, item, edited, "accepted", applied, undo); return { ok: true };
    }

    const field = item.field as string;
    const coerced = coerceScalar(field, opts.value ?? item.suggested!);
    if (!coerced.ok) return { ok: false, reason: "invalid", message: coerced.message };
    const value = coerced.value;
    const stored = (rec as unknown as Record<string, unknown>)[field];
    const hasUserValue = field === "contentStatus" ? stored !== "unverified" && isUserValue(rec, field, stored) : isUserValue(rec, field, stored);
    if (hasUserValue && String(stored) !== String(value) && !opts.replaceProtected) return { ok: false, reason: "protected", message: "You set this value yourself. Choose “Replace my value” to overwrite it." };
    undo.value = stored as string | number | null; undo.provenance = rec.provenance[field] ?? null;
    await this.intel.setFields(ref, { fields: { [field]: { value, provenance: prov(STRENGTH_CONFIDENCE[item.strength]) } } });
    this.finish(ref, item, edited, "accepted", value, undo);
    if (field === "genre" && edited && String(item.suggested) !== String(value)) this.learnGenre(String(item.suggested), String(value));
    return { ok: true };
  }

  private finish(ref: string, item: SuggestionItem, edited: boolean, _status: "accepted", applied: string | number | null, undo: UndoSnapshot) {
    this.update(ref, item.id, { status: edited ? "edited" : "accepted", decidedAt: Date.now(), appliedValue: applied, undo });
    this.bumpPrefs((p) => { p.accepted++; if (edited) p.edited++; });
  }

  reject(ref: string, itemId: string) {
    const item = this.docs.get(ref)?.items.find((i) => i.id === itemId); if (!item || (item.status !== "pending" && item.status !== "skipped")) return;
    this.update(ref, itemId, { status: "rejected", decidedAt: Date.now() });
    this.bumpPrefs((p) => { p.rejected++; p.rejectedByField[item.field] = (p.rejectedByField[item.field] ?? 0) + 1; });
  }
  skip(ref: string, itemId: string) { this.update(ref, itemId, { status: "skipped", decidedAt: Date.now() }); }
  /** Forget a decision so the suggestion can be reviewed or regenerated again. */
  reopen(ref: string, itemId: string) { this.update(ref, itemId, { status: "pending", decidedAt: undefined }); }

  /** Undo an accepted suggestion: restores the previous value and provenance (and removes a tag it added or created). */
  async undo(ref: string, itemId: string): Promise<boolean> {
    const item = this.docs.get(ref)?.items.find((i) => i.id === itemId);
    if (!item || (item.status !== "accepted" && item.status !== "edited") || !item.undo) return false;
    const u = item.undo;
    if (item.kind === "scalar") await this.intel.setFields(ref, { fields: { [item.field]: { value: u.value ?? (item.field === "contentStatus" ? "unverified" : null), provenance: (u.provenance as FieldProvenance | null) ?? null } } });
    else if (item.kind === "advice") { /* reviewStatus flag left as is — it only asked for review */ }
    else {
      if (u.addedTagIds?.length) await this.intel.setFields(ref, { removeTagIds: u.addedTagIds });
      if (u.createdTagId && (this.intel.getState().tags.find((t) => t.id === u.createdTagId)?.count ?? 1) === 0) await this.intel.removeTag(u.createdTagId);
    }
    this.update(ref, itemId, { status: "pending", decidedAt: undefined, appliedValue: undefined, undo: undefined });
    this.bumpPrefs((p) => { p.accepted = Math.max(0, p.accepted - 1); });
    return true;
  }

  /**
   * Bulk accept. Never replaces user-set values and never creates new tags unless `createTags` is set. Scalars, advice and existing-tag
   * suggestions are applied in transactional chunks: ONE Track Intelligence write + change event, ONE suggestion-document write per
   * track and ONE suggestion change event per chunk (instead of per field), yielding between chunks so the UI and audio stay responsive.
   * Supports progress and cancellation (already-committed chunks stay applied and individually undoable).
   */
  async acceptMany(entries: { ref: string; itemId: string }[], opts: { createTags?: boolean; chunk?: number; onProgress?: (done: number, total: number) => void; signal?: { cancelled: boolean }; yieldFn?: () => Promise<void> } = {}) {
    const res = { accepted: 0, protectedSkipped: 0, invalid: 0, newTagSkipped: 0, cancelled: false, tracks: new Set<string>() };
    const uniq = new Set<string>(); entries = entries.filter((e) => { const k = `${e.ref}\u0000${e.itemId}`; if (uniq.has(k)) return false; uniq.add(k); return true; });
    const chunk = Math.max(1, opts.chunk ?? 500), yieldFn = opts.yieldFn ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
    for (let from = 0; from < entries.length; from += chunk) {
      if (opts.signal?.cancelled) { res.cancelled = true; break; }
      const part = entries.slice(from, from + chunk);
      const changes: Parameters<TrackIntelligenceStore["setFieldsMany"]>[0] = [];
      const decisions: { ref: string; item: SuggestionItem; applied: string | number | null; undo: UndoSnapshot }[] = [];
      const slow: { ref: string; itemId: string }[] = [];
      const now = Date.now();
      for (const e of part) {
        const it = this.docs.get(e.ref)?.items.find((i) => i.id === e.itemId);
        if (!it || it.status !== "pending") continue;
        if (it.kind === "tag" && !it.tagId) { if (!opts.createTags) res.newTagSkipped++; else slow.push(e); continue; }
        const rec = this.intel.get(e.ref), undo: UndoSnapshot = {};
        if (it.kind === "advice") { changes.push({ ref: e.ref, fields: { reviewStatus: { value: "needs-review", provenance: null } } }); decisions.push({ ref: e.ref, item: it, applied: it.suggested, undo }); continue; }
        if (it.kind === "tag") {
          if (!rec.tagIds.includes(it.tagId!)) { changes.push({ ref: e.ref, addTagIds: [it.tagId!] }); undo.addedTagIds = [it.tagId!]; }
          decisions.push({ ref: e.ref, item: it, applied: this.intel.getState().tags.find((t) => t.id === it.tagId)?.name ?? it.newTagName ?? null, undo }); continue;
        }
        const c = coerceScalar(it.field as string, it.suggested!);
        if (!c.ok) { res.invalid++; continue; }
        const stored = (rec as unknown as Record<string, unknown>)[it.field as string];
        const hasUserValue = it.field === "contentStatus" ? stored !== "unverified" && isUserValue(rec, it.field as string, stored) : isUserValue(rec, it.field as string, stored);
        if (hasUserValue && String(stored) !== String(c.value)) { res.protectedSkipped++; continue; }
        undo.value = stored as string | number | null; undo.provenance = rec.provenance[it.field as string] ?? null;
        changes.push({ ref: e.ref, fields: { [it.field as string]: { value: c.value, provenance: { source: sourceOf(it, false), timestamp: now, confidence: STRENGTH_CONFIDENCE[it.strength], verified: false } } } });
        decisions.push({ ref: e.ref, item: it, applied: c.value, undo });
      }
      try { await this.intel.setFieldsMany(changes); } catch (err) { this.onError(err); res.invalid += decisions.length; continue; }
      const byRef = new Map<string, typeof decisions>();
      for (const d of decisions) (byRef.get(d.ref) ?? byRef.set(d.ref, []).get(d.ref)!).push(d);
      for (const [ref, ds] of byRef) {
        const doc = this.docs.get(ref)!, by = new Map(ds.map((d) => [d.item.id, d]));
        const next: SuggestionDoc = { ...doc, updatedAt: now, items: doc.items.map((i) => { const d = by.get(i.id); return d ? { ...i, status: "accepted" as const, decidedAt: now, appliedValue: d.applied, undo: d.undo } : i; }) };
        this.docs.set(ref, next); this.enqueue(next); res.tracks.add(ref);
      }
      res.accepted += decisions.length;
      if (decisions.length) { this.bumpPrefs((p) => { p.accepted += decisions.length; }); this.bump(); }
      for (const e of slow) { const r = await this.accept(e.ref, e.itemId); if (r.ok) { res.accepted++; res.tracks.add(e.ref); } else if (r.reason === "protected") res.protectedSkipped++; else res.invalid++; }
      opts.onProgress?.(Math.min(entries.length, from + part.length), entries.length);
      if (from + chunk < entries.length) await yieldFn();
    }
    return { ...res, tracks: res.tracks.size };
  }
  rejectMany(entries: { ref: string; itemId: string }[]) { for (const e of entries) this.reject(e.ref, e.itemId); }

  // ── preferences ──────────────────────────────────────────────────────────────────────────────
  private bumpPrefs(fn: (p: PreferenceDoc) => void) {
    if (!this.prefsDoc.enabled) return;
    const p = { ...this.prefsDoc, tagMap: { ...this.prefsDoc.tagMap }, genreMap: { ...this.prefsDoc.genreMap }, rejectedByField: { ...this.prefsDoc.rejectedByField } };
    fn(p); this.setPrefs(p);
  }
  private learnTag(item: SuggestionItem, tagId: string, mapped: boolean) { if (mapped && item.newTagName) this.bumpPrefs((p) => { p.tagMap[tagKey(item.newTagName!)] = tagId; }); }
  private learnGenre(suggested: string, chosen: string) { this.bumpPrefs((p) => { p.genreMap[tagKey(suggested)] = chosen; }); }
  setPrefs(p: PreferenceDoc) {
    this.prefsDoc = { ...p, updatedAt: Date.now() };
    void Promise.resolve(this.persist?.save("aipref", structuredClone(this.prefsDoc))).catch(this.onError); this.bump();
  }
  resetPrefs() { this.setPrefs({ ...emptyPrefs(), enabled: this.prefsDoc.enabled }); }
  /** Forget every stored suggestion and decision (not the metadata that was accepted). */
  async clearAll() { for (const d of [...this.docs.values()]) await this.persist?.remove("aisuggestion", d.id); this.docs.clear(); this.bump(); }
  /** Remove accepted/edited/skipped suggestions to keep the store small. Rejections are kept: they are what stops a suggestion returning. */
  async pruneDecided() { let n = 0; for (const d of [...this.docs.values()]) { const keep = d.items.filter((i) => i.status === "pending" || i.status === "rejected"); n += d.items.length - keep.length; if (keep.length === d.items.length) continue; if (keep.length) { const next = { ...d, items: keep, updatedAt: Date.now() }; this.docs.set(d.ref, next); this.enqueue(next); } else { this.docs.delete(d.ref); await this.persist?.remove("aisuggestion", d.id); } } this.bump(); return n; }
}
export type { TrackIntelligence };
