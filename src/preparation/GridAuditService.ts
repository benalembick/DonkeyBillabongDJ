/**
 * Keeps every analysed track's grid audit (gridAudit.ts) up to date, in the background and read-only:
 * it only ever writes `gridCheck` on the record. A track is (re)audited when its record changes to a grid
 * that has no current audit — a fresh analysis, a re-fit, or any edit made in the beat grid editor.
 */
import type { PreparationStore } from "./PreparationStore";
import { auditGrid } from "./gridAudit";

export class GridAuditService {
  private queue = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private off: (() => void) | null = null;
  constructor(private preparation: Pick<PreparationStore, "get" | "waveform" | "setGridCheck" | "needingGridCheck" | "on" | "ready">, private log: (message: string) => void = () => undefined) {}

  /** Start listening; `scan` also queues every track that has no current audit (once startup has settled). */
  start(scan = true): void {
    this.off ??= this.preparation.on("record", (r) => { if (r.analysisVersion !== null && r.beatGrid && this.needs(r.trackId)) this.enqueue([r.trackId]); });
    if (scan) void this.preparation.ready.then(() => this.enqueue(this.preparation.needingGridCheck())).catch(() => undefined);
  }
  stop(): void { this.off?.(); this.off = null; if (this.timer) clearTimeout(this.timer); this.timer = null; this.queue.clear(); }

  private needs(id: string): boolean { return this.preparation.needingGridCheck().includes(id); }

  enqueue(ids: string[]): void {
    ids.forEach((id) => this.queue.add(id));
    if (this.queue.size && !this.timer && !this.running) this.timer = setTimeout(() => { this.timer = null; void this.drain(); }, 1500);
  }

  /** Audit one track now (also used by tests). Returns false when it has no grid or no cached analysis. */
  async auditTrack(id: string): Promise<boolean> {
    const r = this.preparation.get(id);
    const g = r?.beatGrid;
    if (!r || !g) return false;
    const a = await this.preparation.waveform(id);
    if (!a || !a.low?.length) return false;
    const check = auditGrid({
      low: a.low, mid: a.mid, fps: a.fps,
      grid: { bpm: g.bpm, firstBeat: g.firstBeat, manual: !!g.manuallyAdjusted },
      analysed: a.bpm && a.firstBeat !== null ? { bpm: a.bpm, firstBeat: a.firstBeat } : null,
    });
    this.preparation.setGridCheck(id, check);
    return true;
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let n = 0, flagged = 0;
    try {
      while (this.queue.size) {
        const id = this.queue.values().next().value as string;
        this.queue.delete(id);
        try {
          if (await this.auditTrack(id)) { n++; const c = this.preparation.get(id)?.gridCheck; if (c && (c.state === "mismatch" || c.state === "octave")) flagged++; }
        } catch (e) { this.log(`Couldn't audit the beat grid of ${id}: ${String(e)}`); }
        await new Promise((res) => setTimeout(res, 5));
      }
    } finally { this.running = false; }
    if (n >= 20 && flagged) this.log(`Beat grid check: ${flagged} of ${n} grids have a note in the library (hand grids that don't fit the audio, or a possible half/double-time tempo).`);
  }
}
