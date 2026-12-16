/** Compact, serialisable planning projection. It deliberately excludes artwork, notes and audio data. */
export interface PlanningTrack {
  ref: string; contentId: string | null; artist: string; genre: string | null; energy: number | null;
  bpm: number | null; key: string | null; durationMs: number | null; available: boolean;
  family: "approved" | "unsuitable" | "unreviewed"; content: "clean" | "explicit" | "unverified";
  revision: number;
}
export interface PlanningQuery { energyMin?: number; energyMax?: number; genres?: string[]; available?: boolean; refs?: string[]; limit?: number }
export interface PlanningQueryResult { refs: string[]; considered: number; revision: number; tookMs: number }

export class CompactPlanningIndex {
  private rows = new Map<string, PlanningTrack>(); revision = 0;
  build(rows: PlanningTrack[], revision: number) { this.rows = new Map(rows.map((r) => [r.ref, r])); this.revision = revision; }
  update(rows: PlanningTrack[], removed: string[], revision: number) { for (const ref of removed) this.rows.delete(ref); for (const row of rows) this.rows.set(row.ref, row); this.revision = revision; }
  query(q: PlanningQuery): PlanningQueryResult {
    const t = performance.now(), genres = new Set((q.genres ?? []).map((x) => x.toLowerCase())), refs = q.refs ? new Set(q.refs) : null, out: string[] = [], limit = Math.max(1, q.limit ?? 500);
    let considered = 0;
    for (const row of this.rows.values()) {
      if (refs && !refs.has(row.ref)) continue; considered++;
      if (q.available !== undefined && row.available !== q.available) continue;
      if (q.energyMin !== undefined && (row.energy === null || row.energy < q.energyMin)) continue;
      if (q.energyMax !== undefined && (row.energy === null || row.energy > q.energyMax)) continue;
      if (genres.size && (!row.genre || !genres.has(row.genre.toLowerCase()))) continue;
      out.push(row.ref); if (out.length >= limit) break;
    }
    return { refs: out, considered, revision: this.revision, tookMs: performance.now() - t };
  }
  get size() { return this.rows.size; }
}
