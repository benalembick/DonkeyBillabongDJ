/**
 * Read-only Track Intelligence resolution across library metadata and legacy Set Studio preparation.
 * This service never writes, analyses or changes playback. Library `ref` remains the planning identity;
 * the preparation content id is exposed only as the reusable audio identity.
 */
import type { TrackInfo } from "../core/engine/types";
import type { TrackPreparation } from "../preparation/types";
import type { PreparationStore } from "../preparation/PreparationStore";
import type { IntelligenceState, IntelligenceTag, TrackIntelligence, TrackIntelligenceStore } from "./TrackIntelligenceStore";

export type IntelligenceOrigin = "user-approved" | "legacy-set-override" | "audio-analysis" | "imported" | "unknown";
export type ConflictKind = "none" | "equivalent" | "legacy-only" | "conflicting-manual" | "unmapped-legacy" | "invalid-legacy" | "unresolved-identity";

export interface IntelligenceConflict<T> { kind: Exclude<ConflictKind, "none">; canonical: T | null; legacy: T | null; detail?: string }
export interface ResolvedValue<T> {
  value: T | null;
  origin: IntelligenceOrigin;
  confidence?: number;
  sourceId?: string;
  revision?: number;
  conflict?: IntelligenceConflict<T>;
}
export interface ResolvedEnergy {
  manual: ResolvedValue<number>;
  legacy: ResolvedValue<number>;
  audio: ResolvedValue<number>;
  effective: ResolvedValue<number>;
}
export interface ResolvedTrackIntelligence {
  ref: string;
  contentId: string | null;
  identityConflict: IntelligenceConflict<string> | null;
  energy: ResolvedEnergy;
  bpm: ResolvedValue<number>;
  key: ResolvedValue<string>;
  genre: ResolvedValue<string>;
  subgenres: ResolvedValue<string[]>;
  moods: ResolvedValue<string[]>;
  djDanceability10: ResolvedValue<number>;
  audioDanceability01: ResolvedValue<number>;
  familiarity10: ResolvedValue<number>;
  singalong10: ResolvedValue<number>;
  brightness01: ResolvedValue<number>;
  bassIntensity01: ResolvedValue<number>;
  vocalPresence01: ResolvedValue<number>;
  contentStatus: ResolvedValue<TrackIntelligence["contentStatus"]>;
  familySuitability: ResolvedValue<TrackIntelligence["familySuitability"]>;
  tags: IntelligenceTag[];
  legacyMoods: string[];
  unmappedLegacyMoods: string[];
}

interface ResolverDeps {
  library: { getByRef(ref: string): TrackInfo | null; on?(event: "change", cb: () => void): () => void };
  preparation: Pick<PreparationStore, "forRef" | "on">;
  intelligence: Pick<TrackIntelligenceStore, "getState" | "on">;
}

const num = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const sameText = (a: string | null, b: string | null) => a !== null && b !== null && norm(a) === norm(b);
const unknown = <T>(): ResolvedValue<T> => ({ value: null, origin: "unknown" });
const analysed = <T>(value: T | null, sourceId: string | undefined, confidence?: number): ResolvedValue<T> =>
  value === null ? unknown<T>() : { value, origin: "audio-analysis", sourceId, ...(confidence === undefined ? {} : { confidence }) };

export class ResolvedTrackIntelligenceService {
  private cache = new Map<string, { track: TrackInfo | null; prep: TrackPreparation | undefined; intelRevision: number; value: ResolvedTrackIntelligence }>();
  constructor(private readonly deps: ResolverDeps) {
    deps.library.on?.("change", () => this.cache.clear());
    deps.preparation.on("record", (record) => { for (const ref of record.refs) this.cache.delete(ref); });
    deps.intelligence.on("change", (state) => {
      // The store emits one global revision. Keep invalidation simple and deterministic; resolution stays lazy.
      for (const [ref, cached] of this.cache) if (cached.intelRevision !== state.revision) this.cache.delete(ref);
    });
  }

  resolve(refOrTrack: string | TrackInfo): ResolvedTrackIntelligence {
    const track = typeof refOrTrack === "string" ? this.deps.library.getByRef(refOrTrack) : refOrTrack;
    const ref = typeof refOrTrack === "string" ? refOrTrack : refOrTrack.ref;
    const prep = this.deps.preparation.forRef(ref);
    const state = this.deps.intelligence.getState();
    const hit = this.cache.get(ref);
    if (hit && hit.track === track && hit.prep === prep && hit.intelRevision === state.revision) return hit.value;
    const value = resolveTrackIntelligence(ref, track, prep, state);
    this.cache.set(ref, { track, prep, intelRevision: state.revision, value });
    return value;
  }

  invalidate(ref?: string): void { if (ref) this.cache.delete(ref); else this.cache.clear(); }
}

export function resolveTrackIntelligence(ref: string, track: TrackInfo | null, prep: TrackPreparation | undefined, state: IntelligenceState): ResolvedTrackIntelligence {
  const rec = state.records[ref];
  const legacy = prep?.setOverrides;
  const tags = rec ? state.tags.filter((tag) => rec.tagIds.includes(tag.id)) : [];
  const moodTags = tags.filter((tag) => tag.category === "mood");
  const subgenreTags = tags.filter((tag) => tag.category === "subgenre");
  const legacyMoods = [...new Set((legacy?.moods ?? []).map((m) => m.trim()).filter(Boolean))];
  const moodNames = new Map(moodTags.map((tag) => [norm(tag.name), tag.name]));
  const unmappedLegacyMoods = legacyMoods.filter((m) => !moodNames.has(norm(m)));
  const sourceId = prep?.trackId;
  const manualEnergy = num(rec?.energy, 1, 10);
  const rawLegacyEnergy = legacy?.energy;
  const legacyEnergy = num(rawLegacyEnergy, 1, 10);
  const audioEnergy = num(prep?.intel?.energy ?? prep?.energy, 1, 10);
  let energyConflict: IntelligenceConflict<number> | undefined;
  if (rawLegacyEnergy !== undefined && legacyEnergy === null) energyConflict = { kind: "invalid-legacy", canonical: manualEnergy, legacy: rawLegacyEnergy, detail: "Legacy energy must be between 1 and 10" };
  else if (manualEnergy !== null && legacyEnergy !== null) energyConflict = manualEnergy === legacyEnergy
    ? { kind: "equivalent", canonical: manualEnergy, legacy: legacyEnergy }
    : { kind: "conflicting-manual", canonical: manualEnergy, legacy: legacyEnergy };
  else if (manualEnergy === null && legacyEnergy !== null) energyConflict = { kind: "legacy-only", canonical: null, legacy: legacyEnergy };
  const manualEnergyValue: ResolvedValue<number> = manualEnergy === null ? unknown() : { value: manualEnergy, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt, confidence: rec?.provenance.energy?.confidence ?? undefined };
  const legacyEnergyValue: ResolvedValue<number> = legacyEnergy === null ? unknown() : { value: legacyEnergy, origin: "legacy-set-override", sourceId, revision: legacy?.updatedAt, ...(energyConflict ? { conflict: energyConflict } : {}) };
  const audioEnergyValue = analysed(audioEnergy, sourceId, prep?.intel?.energy != null ? prep.intel.energyConfidence : prep?.energyConfidence);
  const effectiveEnergy = manualEnergyValue.value !== null ? { ...manualEnergyValue, ...(energyConflict ? { conflict: energyConflict } : {}) }
    : legacyEnergyValue.value !== null ? legacyEnergyValue : audioEnergyValue.value !== null ? audioEnergyValue
    : num(track?.energy, 1, 10) !== null ? { value: num(track?.energy, 1, 10), origin: "imported" as const, sourceId: ref } : unknown<number>();

  const libraryGenre = text(rec?.genre), legacyGenre = text(legacy?.genre), importedGenre = text(track?.genre), audioGenre = text(prep?.intel?.genre);
  let genreConflict: IntelligenceConflict<string> | undefined;
  if (libraryGenre && legacyGenre) genreConflict = sameText(libraryGenre, legacyGenre)
    ? { kind: "equivalent", canonical: libraryGenre, legacy: legacyGenre }
    : { kind: "conflicting-manual", canonical: libraryGenre, legacy: legacyGenre };
  else if (!libraryGenre && legacyGenre) genreConflict = { kind: "legacy-only", canonical: null, legacy: legacyGenre };
  const genre: ResolvedValue<string> = libraryGenre ? { value: libraryGenre, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt, ...(genreConflict ? { conflict: genreConflict } : {}) }
    : legacyGenre ? { value: legacyGenre, origin: "legacy-set-override", sourceId, revision: legacy?.updatedAt, ...(genreConflict ? { conflict: genreConflict } : {}) }
    : audioGenre ? { value: audioGenre, origin: "audio-analysis", sourceId, confidence: prep?.intel?.confidence }
    : importedGenre ? { value: importedGenre, origin: "imported", sourceId: ref } : unknown();

  const mappedMoods = moodTags.map((tag) => tag.name);
  const moodConflict: IntelligenceConflict<string[]> | undefined = legacyMoods.length
    ? mappedMoods.length ? (unmappedLegacyMoods.length ? { kind: "unmapped-legacy", canonical: mappedMoods, legacy: legacyMoods, detail: `${unmappedLegacyMoods.length} legacy mood value(s) are not mapped` } : { kind: "equivalent", canonical: mappedMoods, legacy: legacyMoods })
      : { kind: unmappedLegacyMoods.length ? "unmapped-legacy" : "legacy-only", canonical: null, legacy: legacyMoods }
    : undefined;
  const moods: ResolvedValue<string[]> = mappedMoods.length ? { value: mappedMoods, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt, ...(moodConflict ? { conflict: moodConflict } : {}) }
    : legacyMoods.length ? { value: legacyMoods, origin: "legacy-set-override", sourceId, revision: legacy?.updatedAt, ...(moodConflict ? { conflict: moodConflict } : {}) }
    : prep?.intel?.moods?.length ? { value: prep.intel.moods, origin: "audio-analysis", sourceId, confidence: prep.intel.confidence }
    : unknown();

  const refs = prep?.refs.filter((r) => r !== ref && !!state.records[r]) ?? [];
  const identityConflict = refs.length ? { kind: "unresolved-identity" as const, canonical: ref, legacy: refs[0]!, detail: `Preparation is also associated with ${refs.length} other classified library record(s)` } : null;
  return {
    ref, contentId: sourceId ?? track?.trackId ?? null, identityConflict,
    energy: { manual: manualEnergyValue, legacy: legacyEnergyValue, audio: audioEnergyValue, effective: effectiveEnergy },
    bpm: prep?.beatGrid?.bpm != null || prep?.bpm != null ? analysed(prep.beatGrid?.bpm ?? prep.bpm, sourceId) : track?.bpm != null ? { value: track.bpm, origin: "imported", sourceId: ref } : unknown(),
    key: text(prep?.key) ? analysed(text(prep?.key), sourceId, prep?.keyConfidence) : text(track?.key) ? { value: text(track?.key), origin: "imported", sourceId: ref } : unknown(),
    genre, subgenres: subgenreTags.length ? { value: subgenreTags.map((t) => t.name), origin: "user-approved", sourceId: ref, revision: rec?.updatedAt } : text(legacy?.subgenre) ? { value: [text(legacy?.subgenre)!], origin: "legacy-set-override", sourceId, revision: legacy?.updatedAt, conflict: { kind: "legacy-only", canonical: null, legacy: [text(legacy?.subgenre)!] } } : unknown(),
    moods,
    djDanceability10: num(rec?.danceability, 1, 10) === null ? unknown() : { value: rec!.danceability, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt },
    audioDanceability01: analysed(num(prep?.intel?.danceability, 0, 1), sourceId, prep?.intel?.confidence),
    familiarity10: num(rec?.familiarity, 1, 10) === null ? unknown() : { value: rec!.familiarity, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt },
    singalong10: num(rec?.singalong, 1, 10) === null ? unknown() : { value: rec!.singalong, origin: "user-approved", sourceId: ref, revision: rec?.updatedAt },
    brightness01: analysed(num(prep?.intel?.brightness, 0, 1), sourceId, prep?.intel?.confidence),
    bassIntensity01: analysed(num(prep?.intel?.bassIntensity, 0, 1), sourceId, prep?.intel?.confidence),
    vocalPresence01: analysed(num(prep?.intel?.vocalPresence, 0, 1), sourceId, prep?.intel?.confidence),
    contentStatus: rec ? { value: rec.contentStatus, origin: "user-approved", sourceId: ref, revision: rec.updatedAt } : unknown(),
    familySuitability: rec ? { value: rec.familySuitability, origin: "user-approved", sourceId: ref, revision: rec.updatedAt } : unknown(),
    tags, legacyMoods, unmappedLegacyMoods,
  };
}
