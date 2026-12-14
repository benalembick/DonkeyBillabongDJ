/** Field registry: which fields exist, their type, enum choices and how each reads a track. Unsupported fields are listed so they can be refused clearly. */
import type { TrackInfo } from "../../core/engine/types";
import type { TrackIntelligence, TagCategory } from "../TrackIntelligenceStore";
import type { ResolvedTrackIntelligence } from "../ResolvedTrackIntelligence";
import type { FieldType } from "./model";

export interface Row { t: TrackInfo; rec: TrackIntelligence | undefined; resolved?: ResolvedTrackIntelligence }
export type Value = string | number | string[] | null;
export interface FieldDef {
  id: string; label: string; type: FieldType; group: string;
  choices?: { value: string; label: string }[];
  tagCategory?: TagCategory;
  /** number fields: step/min/max hint for the editor */
  min?: number; max?: number;
  sortable?: boolean;
  get?: (r: Row) => Value;
  unsupported?: string;
}

const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
export const energyOf = (r: Row): number | null => r.resolved?.energy.effective.value ?? r.rec?.energy ?? num(r.t.energy);
export const decadeOf = (year: number | null): string | null => (year && year >= 1900 ? `${Math.floor(year / 10) * 10}s` : null);
const yearOf = (r: Row) => r.rec?.year ?? num(r.t.year);
export const DECADES = ["1960s", "1970s", "1980s", "1990s", "2000s", "2010s", "2020s"];

export const FIELDS: FieldDef[] = [
  { id: "title", label: "Title", type: "text", group: "Track", sortable: true, get: (r) => txt(r.t.title) },
  { id: "artist", label: "Artist", type: "text", group: "Track", sortable: true, get: (r) => txt(r.t.artist) },
  { id: "album", label: "Album", type: "text", group: "Track", get: (r) => txt(r.t.album) },
  { id: "duration", label: "Duration (seconds)", type: "number", group: "Track", min: 0, max: 7200, sortable: true, get: (r) => (r.t.durationMs ? r.t.durationMs / 1000 : null) },
  { id: "genre", label: "Genre", type: "text", group: "Classification", sortable: true, get: (r) => r.resolved?.genre.value ?? txt(r.rec?.genre) ?? txt(r.t.genre) },
  { id: "year", label: "Release year", type: "number", group: "Classification", min: 1900, max: 2100, sortable: true, get: yearOf },
  { id: "decade", label: "Decade", type: "enum", group: "Classification", choices: opt(...DECADES), get: (r) => decadeOf(yearOf(r)) },
  { id: "bpm", label: "BPM", type: "number", group: "Tempo", min: 40, max: 220, sortable: true, get: (r) => num(r.t.bpm) },
  { id: "tempo", label: "BPM near (with tolerance)", type: "tempo", group: "Tempo", get: (r) => num(r.t.bpm) },
  { id: "key", label: "Musical key", type: "key", group: "Harmony", get: (r) => txt(r.t.camelot) ?? txt(r.t.key) },
  { id: "energy", label: "Effective DJ energy", type: "number", group: "Performance", min: 1, max: 10, sortable: true, get: energyOf },
  { id: "energyManual", label: "Energy (your rating)", type: "number", group: "Performance", min: 1, max: 10, get: (r) => r.resolved?.energy.manual.value ?? r.rec?.energy ?? null },
  { id: "energyEstimated", label: "Energy (audio estimate)", type: "number", group: "Audio analysis", min: 1, max: 10, get: (r) => r.resolved ? r.resolved.energy.audio.value : num(r.t.energy) },
  { id: "energySource", label: "Energy source", type: "enum", group: "Performance", choices: [{ value: "manual", label: "Your rating" }, { value: "legacy", label: "Legacy Set Studio override" }, { value: "analysis", label: "Audio estimate" }, { value: "imported", label: "Imported metadata" }, { value: "none", label: "No energy" }], get: (r) => r.resolved ? ({ "user-approved": "manual", "legacy-set-override": "legacy", "audio-analysis": "analysis", imported: "imported", unknown: "none" }[r.resolved.energy.effective.origin]) : (r.rec?.energy != null ? "manual" : num(r.t.energy) != null ? "analysis" : "none") },
  { id: "danceability", label: "Danceability", type: "number", group: "Performance", min: 1, max: 10, sortable: true, get: (r) => r.rec?.danceability ?? null },
  { id: "familiarity", label: "Familiarity", type: "number", group: "Performance", min: 1, max: 10, sortable: true, get: (r) => r.rec?.familiarity ?? null },
  { id: "singalong", label: "Sing-along potential", type: "number", group: "Performance", min: 1, max: 10, sortable: true, get: (r) => r.rec?.singalong ?? null },
  { id: "analysisStatus", label: "Analysis status", type: "enum", group: "Audio analysis", choices: [{ value: "analysed", label: "Analysed" }, { value: "unanalysed", label: "Not analysed" }], get: (r) => (r.t.bpm != null && r.t.key != null ? "analysed" : "unanalysed") },
  { id: "gridReliability", label: "Beat grid confidence (0–1)", type: "number", group: "Audio analysis", min: 0, max: 1, get: (r) => num(r.t.analysisConfidence) },
  { id: "gridStatus", label: "Beat grid type", type: "enum", group: "Audio analysis", choices: [{ value: "analysed", label: "Analysed, trusted" }, { value: "manual", label: "Set by hand" }, { value: "unreliable", label: "Analysed, not trusted" }, { value: "none", label: "No grid" }], get: (r) => r.t.gridStatus ?? "none" },
  { id: "gridWarning", label: "Beat grid check", type: "enum", group: "Audio analysis", choices: [{ value: "mismatch", label: "Hand grid doesn't fit the audio" }, { value: "octave", label: "Possible half / double-time" }, { value: "none", label: "No problem found" }], get: (r) => r.t.gridWarning ?? "none" },
  { id: "tags", label: "Any tag", type: "tags", group: "Tags", get: (r) => r.rec?.tagIds ?? [] },
  { id: "mood", label: "Mood tags", type: "tags", group: "Tags", tagCategory: "mood" },
  { id: "audience", label: "Audience tags", type: "tags", group: "Tags", tagCategory: "audience" },
  { id: "occasion", label: "Occasion tags", type: "tags", group: "Tags", tagCategory: "occasion" },
  { id: "setSuitability", label: "Set suitability tags", type: "tags", group: "Tags", tagCategory: "set" },
  { id: "characteristic", label: "Musical characteristic tags", type: "tags", group: "Tags", tagCategory: "characteristic" },
  { id: "subgenre", label: "Subgenre tags", type: "tags", group: "Tags", tagCategory: "subgenre" },
  { id: "customTag", label: "Custom tags", type: "tags", group: "Tags", tagCategory: "custom" },
  { id: "contentStatus", label: "Content status", type: "enum", group: "Content", choices: [{ value: "clean", label: "Clean" }, { value: "explicit", label: "Explicit" }, { value: "unverified", label: "Unverified" }], get: (r) => r.rec?.contentStatus ?? "unverified" },
  { id: "familySuitability", label: "Family suitability", type: "enum", group: "Content", choices: [{ value: "approved", label: "Approved" }, { value: "unsuitable", label: "Unsuitable" }, { value: "unreviewed", label: "Unreviewed" }], get: (r) => r.rec?.familySuitability ?? "unreviewed" },
  { id: "trackVersion", label: "Track version", type: "text", group: "Content", get: (r) => txt(r.rec?.trackVersion) },
  { id: "rating", label: "Personal rating (stars)", type: "number", group: "Personal", min: 0, max: 5, sortable: true, get: (r) => (r.t.rating ? r.t.rating : null) },
  { id: "trackColor", label: "Track colour", type: "text", group: "Personal", get: (r) => txt(r.rec?.color) },
  { id: "notes", label: "DJ notes", type: "text", group: "Personal", get: (r) => txt(r.rec?.notes) },
  { id: "reviewStatus", label: "Review status", type: "enum", group: "Metadata governance", choices: [{ value: "unreviewed", label: "Unreviewed" }, { value: "needs-review", label: "Needs review" }, { value: "reviewed", label: "Reviewed" }], get: (r) => r.rec?.reviewStatus ?? "unreviewed" },
  { id: "collection", label: "Collection", type: "collection", group: "Collections" },
  { id: "dateAdded", label: "Date added", type: "date", group: "Library", sortable: true, get: (r) => num(r.t.addedAt) },
  { id: "dateModified", label: "Metadata modified", type: "date", group: "Library", get: (r) => (r.rec?.updatedAt ? r.rec.updatedAt : null) },
  { id: "availability", label: "File availability", type: "enum", group: "Library", choices: [{ value: "available", label: "Available" }, { value: "unavailable", label: "Unavailable / reconnect needed" }], get: (r) => (r.t.unavailableReason ? "unavailable" : "available") },
  { id: "lastPlayed", label: "Last played", type: "date", group: "History", unsupported: "Playback history is not recorded yet (planned for Performance Intelligence)." },
  { id: "playCount", label: "Play count", type: "number", group: "History", unsupported: "Playback history is not recorded yet (planned for Performance Intelligence)." },
];

export const FIELD_BY_ID = new Map(FIELDS.map((f) => [f.id, f]));
export const SUPPORTED_FIELDS = FIELDS.filter((f) => !f.unsupported);
export const SORT_FIELDS = FIELDS.filter((f) => f.sortable && !f.unsupported);
