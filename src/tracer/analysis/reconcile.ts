/**
 * Reconciles a new automatic analysis with the sections already on a reference. Manual work always wins:
 * the user's own sections and any detected section they confirmed or rejected are never changed or removed. Only
 * still-unreviewed suggestions are replaced, and new suggestions fill gaps without overlapping protected sections.
 * Candidates that could not be placed are returned so the user can add them by hand.
 */
import { makeTracerId, type ReferenceSection } from "../types";
import { MIN_SECTION, sorted } from "../timing";

export interface ReconcileReport {
  /** Sections the user owns (drawn, confirmed or rejected) that were left exactly as they were. */
  kept: number;
  /** Old unreviewed suggestions that were replaced. */
  replaced: number;
  /** New suggestions added as they were found. */
  added: number;
  /** New suggestions trimmed to fit around protected sections. */
  trimmed: number;
  /** New suggestions not added because a protected section already covers (most of) them. */
  skipped: ReferenceSection[];
}

const protectedSection = (s: ReferenceSection): boolean => s.origin === "user" || s.review !== "suggested";

export function reconcileSections(existing: ReferenceSection[], detected: ReferenceSection[], minSlice = 1): { sections: ReferenceSection[]; report: ReconcileReport } {
  const keep = existing.filter(protectedSection); const replaced = existing.length - keep.length;
  const report: ReconcileReport = { kept: keep.length, replaced, added: 0, trimmed: 0, skipped: [] };
  const added: ReferenceSection[] = [];
  for (const d of sorted(detected)) {
    // The parts of d not covered by a protected section.
    let pieces: [number, number][] = [[d.start, d.end]];
    for (const k of sorted(keep)) pieces = pieces.flatMap(([a, b]) => k.end <= a || k.start >= b ? [[a, b] as [number, number]] : [[a, Math.min(b, k.start)] as [number, number], [Math.max(a, k.end), b] as [number, number]]).filter(([a, b]) => b - a > MIN_SECTION);
    const covered = pieces.reduce((n, [a, b]) => n + (b - a), 0); const full = d.end - d.start;
    const usable = pieces.filter(([a, b]) => b - a >= minSlice);
    if (!usable.length || covered < full * .4) { report.skipped.push(d); continue; }
    if (usable.length === 1 && Math.abs(usable[0][0] - d.start) < 1e-6 && Math.abs(usable[0][1] - d.end) < 1e-6) { added.push(d); report.added++; continue; }
    usable.forEach(([a, b], i) => added.push({ ...d, id: i === 0 ? d.id : makeTracerId("sec"), start: a, end: b, confidence: d.confidence === null ? null : +(d.confidence * .8).toFixed(2) })); report.trimmed++;
  }
  return { sections: sorted([...keep, ...added]), report };
}
