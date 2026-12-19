/**
 * Track Tracer (Production Studio → Track Tracer): reference-track mapping for learning arrangement.
 * See docs/architecture/TRACK_TRACER_DISCOVERY.md. Phase T1 stores only what the user (or the library) provides:
 * a beat grid, manually drawn sections and an alignment offset. Nothing here is audio, and nothing here is written
 * back to the library.
 */
export const TRACER_SCHEMA = 1;

export type SectionType = "intro" | "groove" | "verse" | "chorus" | "pre-chorus" | "breakdown" | "build-up" | "drop" | "post-drop" | "bridge" | "transition" | "drum-fill" | "outro" | "custom";
export const SECTION_TYPES: { id: SectionType; label: string; color: string }[] = [
  { id: "intro", label: "Intro", color: "#5ab0ff" }, { id: "groove", label: "Groove", color: "#36d8bd" }, { id: "verse", label: "Verse", color: "#7fd35a" },
  { id: "chorus", label: "Chorus", color: "#ffd84d" }, { id: "pre-chorus", label: "Pre-chorus", color: "#ffb347" }, { id: "breakdown", label: "Breakdown", color: "#b48cff" },
  { id: "build-up", label: "Build-up", color: "#ff8a4d" }, { id: "drop", label: "Drop", color: "#ff5b6b" }, { id: "post-drop", label: "Post-drop", color: "#ff7fa8" },
  { id: "bridge", label: "Bridge", color: "#8fa0ff" }, { id: "transition", label: "Transition", color: "#9aa7b8" }, { id: "drum-fill", label: "Drum fill", color: "#e0a050" },
  { id: "outro", label: "Outro", color: "#4a86c9" }, { id: "custom", label: "Custom", color: "#c4cfdc" },
];
export const sectionColor = (type: SectionType): string => SECTION_TYPES.find((t) => t.id === type)?.color ?? "#c4cfdc";
export const sectionLabel = (type: SectionType): string => SECTION_TYPES.find((t) => t.id === type)?.label ?? type;

/** `detected` sections (Phase T2) are suggestions until the user confirms them; `user` sections are the user's own. */
export type SectionOrigin = "user" | "detected";
export type SectionReview = "suggested" | "confirmed" | "rejected";
export interface ReferenceSection {
  id: string;
  name: string;
  type: SectionType;
  /** Reference-track time, seconds. */
  start: number;
  end: number;
  /** Overrides the colour of the section type. */
  color?: string;
  notes: string;
  origin: SectionOrigin;
  review: SectionReview;
  /** 0–1, only for detected sections. A heuristic score, not a measured accuracy. */
  confidence: number | null;
  /** Detected sections: which algorithm and version made the suggestion. */
  provenance?: string;
  /** Detected sections: why the type was suggested (plain-language rule hits). */
  reasons?: string[];
  /** Detected sections: repetition group ("A", "B"…) — sections in a group sound alike. */
  group?: string;
}

/** Whole-track analysis curves and structure evidence (Phase T2). Everything here is a suggestion; the sections the user keeps are in `ReferenceDoc.sections`. */
export interface ReferenceAnalysis {
  schemaVersion: 1;
  algorithm: string;
  algorithmVersion: number;
  analysedAt: number;
  elapsedMs: number;
  /** Grid the bars were counted on; if the doc's grid differs the analysis is stale (bars would be misplaced). */
  gridKey: string;
  analysisRate: number;
  /** Time (s) of beat 0 / bar 0 of the analysis grid, and its beat length. */
  t0: number; beat: number; beatsPerBar: number;
  /** Per-beat curves, rounded. `rms`, `low`, `mid`, `high` in dB; `centroid` in Hz; flux values are relative transient strength. */
  curves: { rms: number[]; low: number[]; mid: number[]; high: number[]; centroid: number[]; fluxLow: number[]; fluxMid: number[]; fluxHigh: number[] };
  /** Per-bar boundary evidence, 0–1. */
  novelty: number[];
  phrase: { bars: number | null; offset: number; scores: { bars: number; score: number }[] };
  /** Self-similarity between bars (0 = unlike, 255 = alike), row-major, base64. */
  ssm: { size: number; data: string };
  groups: { id: string; sections: number[] }[];
}

export type GridSource = "library" | "library-manual" | "manual" | "none";
/** Beat grid used for bars and snapping. `manual` is this reference's own override; the library's grid is never changed. */
export interface ReferenceGrid { bpm: number; firstBeat: number; beatsPerBar: number; source: GridSource; confidence: number }

export interface ReferenceDoc {
  schemaVersion: number;
  /** `tracerref_<content hash>` — one document per reference audio file, shared by every project that uses it. */
  id: string;
  /** Content hash of the audio (identity of the analysis); the library's track id when known. */
  hash: string;
  ref: string;
  title: string;
  artist: string;
  genre: string;
  /** Library values at the time the reference was opened (display only). */
  libraryBpm: number | null;
  libraryKey: string | null;
  duration: number;
  grid: ReferenceGrid;
  sections: ReferenceSection[];
  /** Latest automatic analysis (cached with the document); null until the user runs ANALYSE. */
  analysis: ReferenceAnalysis | null;
  /** Cached stem levels per bar (Phase T3), when the library has separated stems for this track. */
  layers?: ReferenceLayers | null;
  /** Project time (seconds) at which reference time 0 plays. Negative: the reference starts before the project. */
  offset: number;
  createdAt: number;
  updatedAt: number;
}

/** The small link kept in the production project (`.dbdjproject`); the analysis itself lives in the document store. */
export interface TracerLink { docId: string; hash: string; ref: string; title: string; artist: string; offset: number; linkedAt: number }

export const makeTracerId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const docIdFor = (hash: string): string => `tracerref_${hash.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 64) || "unknown"}`;

const num = (v: unknown, fallback: number): number => typeof v === "number" && Number.isFinite(v) ? v : fallback;
const str = (v: unknown, fallback = ""): string => typeof v === "string" ? v : fallback;

/** Validates a stored document. Throws for unusable data (the store skips it and reports); fills missing optional fields. */
export function migrateReference(raw: unknown): ReferenceDoc {
  if (!raw || typeof raw !== "object") throw new Error("Not a Track Tracer document");
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^tracerref_[a-z0-9]+$/.test(r.id)) throw new Error("Track Tracer document has no valid id");
  if (typeof r.schemaVersion === "number" && r.schemaVersion > TRACER_SCHEMA) throw new Error("This Track Tracer document was saved by a newer version of the app");
  const g = (r.grid && typeof r.grid === "object" ? r.grid : {}) as Record<string, unknown>;
  const sections = Array.isArray(r.sections) ? r.sections : [];
  const types = new Set(SECTION_TYPES.map((t) => t.id));
  return {
    schemaVersion: TRACER_SCHEMA, id: r.id, hash: str(r.hash), ref: str(r.ref), title: str(r.title, "Untitled"), artist: str(r.artist), genre: str(r.genre),
    libraryBpm: typeof r.libraryBpm === "number" ? r.libraryBpm : null, libraryKey: typeof r.libraryKey === "string" ? r.libraryKey : null,
    duration: Math.max(0, num(r.duration, 0)),
    grid: { bpm: num(g.bpm, 0), firstBeat: Math.max(0, num(g.firstBeat, 0)), beatsPerBar: Math.max(1, Math.round(num(g.beatsPerBar, 4))), source: (["library", "library-manual", "manual", "none"] as const).includes(g.source as never) ? g.source as GridSource : "none", confidence: num(g.confidence, 0) },
    sections: sections.filter((s): s is Record<string, unknown> => !!s && typeof s === "object" && Number.isFinite((s as ReferenceSection).start) && Number.isFinite((s as ReferenceSection).end)).map((s) => ({
      id: str(s.id) || makeTracerId("sec"), name: str(s.name, "Section"), type: types.has(s.type as SectionType) ? s.type as SectionType : "custom",
      start: Math.max(0, num(s.start, 0)), end: Math.max(0, num(s.end, 0)), color: typeof s.color === "string" ? s.color : undefined, notes: str(s.notes),
      origin: s.origin === "detected" ? "detected" as const : "user" as const, review: s.review === "suggested" || s.review === "rejected" ? s.review as SectionReview : "confirmed" as const,
      confidence: typeof s.confidence === "number" ? s.confidence : null,
      provenance: typeof s.provenance === "string" ? s.provenance : undefined, group: typeof s.group === "string" ? s.group : undefined,
      reasons: Array.isArray(s.reasons) ? s.reasons.filter((x): x is string => typeof x === "string") : undefined,
    })).filter((s) => s.end > s.start).sort((a, b) => a.start - b.start),
    analysis: validAnalysis(r.analysis), layers: validLayers(r.layers), offset: num(r.offset, 0), createdAt: num(r.createdAt, Date.now()), updatedAt: num(r.updatedAt, Date.now()),
  };
}

/** Keeps a stored analysis only if it has the shape this version reads; otherwise it is dropped and the user re-analyses. */
/** Stem levels measured per bar (dB) on the grid in `gridKey`; stale when that no longer matches the document's grid. */
export interface ReferenceLayers { schemaVersion: 1; gridKey: string; computedAt: number; stems: Record<"drums" | "bass" | "vocals" | "instruments", number[]> }
function validLayers(raw: unknown): ReferenceLayers | null {
  const l = raw as Partial<ReferenceLayers> | null; if (!l || typeof l !== "object" || typeof l.gridKey !== "string" || !l.stems) return null;
  const ok = (["drums", "bass", "vocals", "instruments"] as const).every((k) => Array.isArray(l.stems![k]) && l.stems![k].every((v) => typeof v === "number" && Number.isFinite(v)));
  return ok ? { schemaVersion: 1, gridKey: l.gridKey, computedAt: typeof l.computedAt === "number" ? l.computedAt : 0, stems: l.stems as ReferenceLayers["stems"] } : null;
}
function validAnalysis(raw: unknown): ReferenceAnalysis | null {
  if (!raw || typeof raw !== "object") return null; const a = raw as ReferenceAnalysis;
  const ok = a.schemaVersion === 1 && typeof a.algorithm === "string" && Number.isFinite(a.algorithmVersion) && typeof a.gridKey === "string" && a.curves && Array.isArray(a.curves.rms) && Array.isArray(a.novelty) && a.ssm && typeof a.ssm.data === "string" && a.phrase && Array.isArray(a.groups) && Number.isFinite(a.beat) && a.beat > 0;
  return ok ? a : null;
}
