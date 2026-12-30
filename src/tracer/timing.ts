/** Pure bar/beat/snap and section-editing helpers for Track Tracer. No audio, no state. */
import { SECTION_TYPES, makeTracerId, type ReferenceGrid, type ReferenceSection, type SectionType } from "./types";

export type SnapMode = "off" | "beat" | "bar" | "4" | "8" | "16" | "32";
export const SNAP_MODES: { id: SnapMode; label: string }[] = [
  { id: "off", label: "Off" }, { id: "beat", label: "Beat" }, { id: "bar", label: "Bar" }, { id: "4", label: "4 bars" }, { id: "8", label: "8 bars" }, { id: "16", label: "16 bars" }, { id: "32", label: "32 bars" },
];
export const MIN_SECTION = 0.05;

export const hasGrid = (g: ReferenceGrid): boolean => g.bpm > 0 && Number.isFinite(g.bpm);
export const beatLength = (g: ReferenceGrid): number => 60 / g.bpm;
export const barLength = (g: ReferenceGrid): number => g.beatsPerBar * 60 / g.bpm;
/** Fractional bar number counted from 1 at the first downbeat (before the downbeat it is below 1). */
export const barAt = (g: ReferenceGrid, t: number): number => hasGrid(g) ? (t - g.firstBeat) / barLength(g) + 1 : 0;
export const timeOfBar = (g: ReferenceGrid, bar: number): number => g.firstBeat + (bar - 1) * barLength(g);
export const barBeatLabel = (g: ReferenceGrid, t: number): string => {
  if (!hasGrid(g)) return "–";
  const beats = (t - g.firstBeat) / beatLength(g); const bar = Math.floor(beats / g.beatsPerBar) + 1; const beat = Math.floor(beats - (bar - 1) * g.beatsPerBar) + 1;
  return `${bar}.${beat}`;
};

/** The snap step in seconds, or 0 for no snapping (also when there is no grid). */
export function snapStep(g: ReferenceGrid, mode: SnapMode): number {
  if (mode === "off" || !hasGrid(g)) return 0;
  return mode === "beat" ? beatLength(g) : barLength(g) * (mode === "bar" ? 1 : Number(mode));
}
/** Snaps to the grid lines (anchored at the first downbeat). `exact` bypasses snapping. */
export function snapTime(g: ReferenceGrid, mode: SnapMode, t: number, exact = false): number {
  const step = snapStep(g, mode); if (exact || !step) return Math.max(0, t);
  return Math.max(0, g.firstBeat + Math.round((t - g.firstBeat) / step) * step);
}

export const sorted = (sections: ReferenceSection[]): ReferenceSection[] => [...sections].sort((a, b) => a.start - b.start || a.end - b.end);
export const sectionAt = (sections: ReferenceSection[], t: number): ReferenceSection | null => sorted(sections).find((s) => s.review !== "rejected" && t >= s.start && t < s.end) ?? null;
export const barsOf = (g: ReferenceGrid, s: Pick<ReferenceSection, "start" | "end">): number | null => hasGrid(g) ? (s.end - s.start) / barLength(g) : null;

/** Next/previous section start (or phrase line when there are no sections ahead) relative to `t`. */
export function jumpTarget(sections: ReferenceSection[], g: ReferenceGrid, t: number, dir: 1 | -1, unit: "section" | "phrase", phraseBars = 8): number | null {
  if (unit === "section") {
    const starts = sorted(sections).filter((s) => s.review !== "rejected").map((s) => s.start);
    return dir > 0 ? starts.find((s) => s > t + 0.01) ?? null : [...starts].reverse().find((s) => s < t - 0.25) ?? null;
  }
  if (!hasGrid(g)) return null;
  const step = barLength(g) * phraseBars; const k = (t - g.firstBeat) / step;
  const target = dir > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1;
  return Math.max(0, g.firstBeat + target * step);
}

export function colorFor(s: ReferenceSection): string { return s.color ?? SECTION_TYPES.find((t) => t.id === s.type)?.color ?? "#c4cfdc"; }

export function newSection(start: number, end: number, type: SectionType = "custom", name?: string): ReferenceSection {
  const label = SECTION_TYPES.find((t) => t.id === type)?.label ?? "Section";
  return { id: makeTracerId("sec"), name: name ?? label, type, start, end, notes: "", origin: "user", review: "confirmed", confidence: null };
}

/** Adds a section, trimming existing ones it overlaps so sections never overlap each other (the new one wins). */
export function addSection(sections: ReferenceSection[], s: ReferenceSection, duration: number): ReferenceSection[] {
  const start = Math.max(0, Math.min(s.start, s.end)), end = Math.min(duration || Infinity, Math.max(s.start, s.end));
  if (end - start < MIN_SECTION) return sections;
  const out: ReferenceSection[] = [];
  for (const o of sections) {
    if (o.end <= start || o.start >= end) { out.push(o); continue; }
    if (o.start < start - MIN_SECTION) out.push({ ...o, end: start });
    if (o.end > end + MIN_SECTION) out.push({ ...o, id: o.start < start - MIN_SECTION ? makeTracerId("sec") : o.id, start: end });
  }
  out.push({ ...s, start, end });
  return sorted(out);
}

export function removeSection(sections: ReferenceSection[], id: string): ReferenceSection[] { return sections.filter((s) => s.id !== id); }
export function updateSection(sections: ReferenceSection[], id: string, patch: Partial<ReferenceSection>): ReferenceSection[] {
  return sorted(sections.map((s) => s.id === id ? { ...s, ...patch, id: s.id } : s));
}

/** Splits at `t` (inside the section by at least MIN_SECTION each side). The right half is a new section of the same type. */
export function splitSection(sections: ReferenceSection[], id: string, t: number): ReferenceSection[] {
  const s = sections.find((x) => x.id === id); if (!s || t < s.start + MIN_SECTION || t > s.end - MIN_SECTION) return sections;
  return sorted(sections.flatMap((x) => x.id === id ? [{ ...x, end: t }, { ...x, id: makeTracerId("sec"), start: t, name: `${x.name} 2` }] : [x]));
}

/** Merges a section with the one that follows it (any gap between them is absorbed). The first section's type and name win. */
export function mergeWithNext(sections: ReferenceSection[], id: string): ReferenceSection[] {
  const list = sorted(sections); const i = list.findIndex((s) => s.id === id); if (i < 0 || i >= list.length - 1) return sections;
  const merged = { ...list[i], end: list[i + 1].end, notes: [list[i].notes, list[i + 1].notes].filter(Boolean).join("\n") };
  return [...list.slice(0, i), merged, ...list.slice(i + 2)];
}

/**
 * Moves the boundary between a section and its neighbour. `edge` "start" moves the section's start (and the previous
 * section's end if they touch); "end" moves its end (and the next section's start if they touch). Neighbours keep a
 * minimum length; the moved edge is clamped rather than overwriting them.
 */
export function moveBoundary(sections: ReferenceSection[], id: string, edge: "start" | "end", to: number, duration: number): ReferenceSection[] {
  const list = sorted(sections); const i = list.findIndex((s) => s.id === id); if (i < 0) return sections; const s = list[i];
  const prev = list[i - 1], next = list[i + 1];
  if (edge === "start") {
    const touching = prev && Math.abs(prev.end - s.start) < 1e-6; const min = touching ? prev.start + MIN_SECTION : prev ? prev.end : 0;
    const t = Math.max(min, Math.min(to, s.end - MIN_SECTION));
    return list.map((x) => x.id === s.id ? { ...x, start: t } : touching && x.id === prev.id ? { ...x, end: t } : x);
  }
  const touching = next && Math.abs(next.start - s.end) < 1e-6; const max = touching ? next.end - MIN_SECTION : next ? next.start : (duration || Infinity);
  const t = Math.min(max, Math.max(to, s.start + MIN_SECTION));
  return list.map((x) => x.id === s.id ? { ...x, end: t } : touching && x.id === next.id ? { ...x, start: t } : x);
}

export function alignmentWarnings(g: ReferenceGrid, firstBeatLimit = 2): string[] {
  const out: string[] = [];
  if (!hasGrid(g)) out.push("No beat grid: bars, snapping and tempo matching are unavailable. Set the BPM and downbeat by hand.");
  else {
    if (g.source !== "manual" && g.source !== "library-manual" && g.confidence < 1.4) out.push("The library's beat grid for this track is not trusted (low confidence). Check it against the audio.");
    if (g.firstBeat > firstBeatLimit) out.push(`The first downbeat is ${g.firstBeat.toFixed(1)} s in: the track has a long lead-in, pickup or silence, so check bar 1.`);
  }
  out.push("Tempo changes are not detected: if the track speeds up, slows down or drifts, bars will slip out of line later in the track.");
  return out;
}

/** Project-tempo match: seconds-per-bar ratio. Informational — the project's tempo is only changed on request. */
export const tempoMatch = (projectBpm: number, g: ReferenceGrid): "match" | "different" | "unknown" => !hasGrid(g) ? "unknown" : Math.abs(projectBpm - g.bpm) < 0.05 ? "match" : "different";

/** dB ↔ linear gain for the reference level. */
export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const REFERENCE_DEFAULT_DB = -8;
export const REFERENCE_MIN_DB = -40, REFERENCE_MAX_DB = 6;
