/** Explicit review/adoption of legacy Set Studio manual values. Legacy preparation is never modified. */
import type { TrackInfo } from "../core/engine/types";
import type { PreparationStore } from "../preparation/PreparationStore";
import type { FieldProvenance, TrackIntelligence, TrackIntelligenceStore } from "./TrackIntelligenceStore";
import type { ConflictKind, ResolvedTrackIntelligenceService } from "./ResolvedTrackIntelligence";

export type LegacyField = "energy" | "genre" | "subgenre" | "moods";
export interface LegacyReviewItem {
  id: string; trackId: string; refs: string[]; ref: string | null; track: TrackInfo | null;
  field: LegacyField; legacyValue: number | string | string[]; canonicalValue: number | string | string[] | null;
  audioValue: number | string | string[] | null; effectiveValue: number | string | string[] | null;
  status: ConflictKind;
}
export interface LegacyInventorySummary { affectedTracks: number; equivalent: number; legacyOnly: number; conflicting: number; unmapped: number; invalid: number; unresolvedIdentity: number; items: LegacyReviewItem[] }

interface Deps {
  preparation: Pick<PreparationStore, "all">;
  library: { getByRef(ref: string): TrackInfo | null };
  intelligence: Pick<TrackIntelligenceStore, "get" | "getState" | "setFields" | "setFieldsMany" | "createTag">;
  resolved: Pick<ResolvedTrackIntelligenceService, "resolve" | "invalidate">;
}
const provenance = (): FieldProvenance => ({ source: "user-assigned", timestamp: Date.now(), confidence: null, verified: false });
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class LegacyIntelligenceReviewService {
  private undoStack: { ref: string; record: TrackIntelligence }[] = [];
  constructor(private readonly d: Deps) {}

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
        items.push({ id: `${prep.trackId}:${field}`, trackId: prep.trackId, refs: [...prep.refs], ref, track: ref ? this.d.library.getByRef(ref) : null, field, legacyValue, canonicalValue, audioValue, effectiveValue: field === "energy" ? resolved?.energy.effective.value ?? null : field === "genre" ? resolved?.genre.value ?? null : field === "subgenre" ? resolved?.subgenres.value ?? null : resolved?.moods.value ?? null, status: kind });
      };
      add("energy", ov.energy, resolved?.energy.manual.value ?? null, resolved?.energy.audio.value ?? null, resolved?.energy.legacy.conflict?.kind);
      add("genre", ov.genre, resolved?.genre.origin === "user-approved" ? resolved.genre.value : null, prep.intel?.genre ?? null, resolved?.genre.conflict?.kind);
      add("subgenre", ov.subgenre, resolved?.subgenres.origin === "user-approved" ? resolved.subgenres.value : null, prep.intel?.subgenre ?? null, resolved?.subgenres.conflict?.kind);
      add("moods", ov.moods, resolved?.moods.origin === "user-approved" ? resolved.moods.value : null, prep.intel?.moods ?? null, resolved?.moods.conflict?.kind);
    }
    return { affectedTracks: affected.size, equivalent: items.filter((x) => x.status === "equivalent").length, legacyOnly: items.filter((x) => x.status === "legacy-only").length, conflicting: items.filter((x) => x.status === "conflicting-manual").length, unmapped: items.filter((x) => x.status === "unmapped-legacy").length, invalid: items.filter((x) => x.status === "invalid-legacy").length, unresolvedIdentity: items.filter((x) => x.status === "unresolved-identity").length, items };
  }

  async adopt(item: LegacyReviewItem): Promise<boolean> {
    if (!item.ref || item.status === "invalid-legacy" || item.status === "unresolved-identity") return false;
    const old = structuredClone(this.d.intelligence.get(item.ref));
    this.undoStack.push({ ref: item.ref, record: old });
    if (item.field === "energy" || item.field === "genre") {
      await this.d.intelligence.setFields(item.ref, { fields: { [item.field]: { value: item.legacyValue, provenance: provenance() } } });
    } else {
      const category = item.field === "moods" ? "mood" : "subgenre";
      const values = Array.isArray(item.legacyValue) ? item.legacyValue : [item.legacyValue];
      const state = this.d.intelligence.getState(); const ids: string[] = [];
      for (const name of values) {
        const found = state.tags.find((t) => t.category === category && t.name.localeCompare(String(name), undefined, { sensitivity: "accent" }) === 0);
        ids.push((found ?? await this.d.intelligence.createTag(category, String(name))).id);
      }
      const current = this.d.intelligence.get(item.ref), keep = current.tagIds.filter((id) => !state.tags.some((t) => t.id === id && t.category === category));
      await this.d.intelligence.setFields(item.ref, { addTagIds: [...keep, ...ids], removeTagIds: current.tagIds.filter((id) => !keep.includes(id)) });
    }
    this.d.resolved.invalidate(item.ref); return true;
  }

  async adoptMany(items: LegacyReviewItem[]): Promise<number> {
    // Deliberately excludes conflicts/invalid/ambiguous rows; callers must preview and confirm the supplied list.
    let n = 0; for (const item of items.filter((x) => x.status === "legacy-only" || x.status === "equivalent")) if (await this.adopt(item)) n++;
    return n;
  }

  async undoLast(): Promise<boolean> {
    const last = this.undoStack.pop(); if (!last) return false;
    const fields: Record<string, { value: unknown; provenance: FieldProvenance | null }> = {};
    for (const key of ["energy", "genre"] as const) fields[key] = { value: last.record[key], provenance: last.record.provenance[key] ?? null };
    const now = this.d.intelligence.get(last.ref);
    await this.d.intelligence.setFields(last.ref, { fields, addTagIds: last.record.tagIds, removeTagIds: now.tagIds.filter((id) => !last.record.tagIds.includes(id)) });
    this.d.resolved.invalidate(last.ref); return true;
  }
}
