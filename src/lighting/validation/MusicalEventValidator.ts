export const VALIDATION_EVENTS = ["intro", "verse", "chorus", "build", "drop", "breakdown", "recovery", "outro", "silence"] as const;
export type ValidationEventType = typeof VALIDATION_EVENTS[number];
export interface EventAnnotation { type: ValidationEventType; at: number; end?: number; genre?: string; source?: "manual" }
export interface DetectedEvent { type: string; at: number; confidence: number; timing?: string; stemEvidence?: number; frequencyEvidence?: number }
export interface ValidationReport { truePositives: number; falsePositives: number; missed: number; precision: number; recall: number; meanTimingError: number | null; byType: Record<string, { expected: number; detected: number; matched: number }>; matches: { annotation: EventAnnotation; detected: DetectedEvent; error: number }[] }

export function validateMusicalEvents(annotations: EventAnnotation[], detections: DetectedEvent[], toleranceS = 4): ValidationReport {
  const used = new Set<number>(); const matches: ValidationReport["matches"] = []; const byType: ValidationReport["byType"] = {};
  for (const a of annotations) { const row = byType[a.type] ??= { expected: 0, detected: 0, matched: 0 }; row.expected++; let best = -1, error = Infinity; detections.forEach((d, i) => { if (used.has(i) || d.type !== a.type) return; const e = Math.abs(d.at - a.at); if (e <= toleranceS && e < error) { best = i; error = e; } }); if (best >= 0) { used.add(best); row.matched++; matches.push({ annotation: a, detected: detections[best], error }); } }
  detections.forEach((d) => { (byType[d.type] ??= { expected: 0, detected: 0, matched: 0 }).detected++; });
  const tp = matches.length, fp = detections.length - tp, missed = annotations.length - tp;
  return { truePositives: tp, falsePositives: fp, missed, precision: tp + fp ? tp / (tp + fp) : 0, recall: tp + missed ? tp / (tp + missed) : 0, meanTimingError: tp ? matches.reduce((s, x) => s + x.error, 0) / tp : null, byType, matches };
}

export function importAnnotations(raw: string): EventAnnotation[] {
  const parsed = JSON.parse(raw) as unknown; if (!Array.isArray(parsed)) throw new Error("Annotations must be a JSON array");
  return parsed.map((x) => x as Partial<EventAnnotation>).filter((x) => VALIDATION_EVENTS.includes(x.type as ValidationEventType) && typeof x.at === "number" && x.at >= 0).map((x) => ({ type: x.type as ValidationEventType, at: x.at!, end: typeof x.end === "number" ? x.end : undefined, genre: typeof x.genre === "string" ? x.genre : undefined, source: "manual" }));
}
