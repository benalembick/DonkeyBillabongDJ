import { Emitter } from "../../core/events";
import { CompactPlanningIndex, type PlanningQuery, type PlanningQueryResult, type PlanningTrack } from "./planningIndexCore";

export interface PlanningIndexState { status: "idle" | "building" | "ready" | "failed"; revision: number; size: number; progress: number; error: string | null }
interface Pending { resolve(value: unknown): void; reject(error: unknown): void }

/** Worker-backed in the renderer, deterministic in-memory fallback in tests/unsupported browsers. */
export class PlanningIndexService extends Emitter<{ change: PlanningIndexState }> {
  private state: PlanningIndexState = { status: "idle", revision: 0, size: 0, progress: 0, error: null };
  private worker: Worker | null = null; private fallback = new CompactPlanningIndex(); private seq = 0; private newestQuery = 0; private pending = new Map<number, Pending>();
  constructor() {
    super();
    try { if (typeof Worker !== "undefined") { this.worker = new Worker(new URL("./planningIndex.worker.ts", import.meta.url), { type: "module" }); this.worker.onmessage = (e) => this.receive(e.data); this.worker.onerror = (e) => this.fail(e.message || "Planning worker failed"); } } catch { this.worker = null; }
  }
  getState() { return this.state; }
  private set(p: Partial<PlanningIndexState>) { this.state = { ...this.state, ...p }; this.emit("change", this.state); }
  private receive(m: { id: number; ok: boolean; result?: unknown; error?: string }) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.ok ? p.resolve(m.result) : p.reject(new Error(m.error || "Planning worker failed")); }
  private fail(message: string) { this.worker?.terminate(); this.worker = null; for (const p of this.pending.values()) p.reject(new Error(message)); this.pending.clear(); this.set({ status: "failed", error: message }); }
  private request(message: object): Promise<unknown> { if (!this.worker) return Promise.reject(new Error("worker-unavailable")); const id = ++this.seq; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.worker!.postMessage({ id, ...message }); }); }
  async build(rows: PlanningTrack[], revision: number) {
    this.set({ status: "building", progress: 0, error: null });
    // Keep the compact local copy current even when the worker is healthy. It is the recovery
    // path if the worker fails halfway through a large planning session.
    this.fallback.build(rows, revision);
    try { if (this.worker) await this.request({ op: "build", rows, revision }); this.set({ status: "ready", revision, size: this.fallback.size, progress: 1 }); }
    catch (e) { if (this.worker) { this.fail(String(e)); this.set({ status: "ready", revision, size: this.fallback.size, progress: 1, error: "Worker recovered using the local compact index" }); } else throw e; }
  }
  async update(rows: PlanningTrack[], removed: string[], revision: number) {
    this.fallback.update(rows, removed, revision);
    try { if (this.worker) await this.request({ op: "update", rows, removed, revision }); }
    catch (e) { if (this.worker) this.fail(String(e)); }
    this.set({ status: "ready", revision, size: this.fallback.size, progress: 1, error: this.worker ? null : this.state.error });
  }
  async query(query: PlanningQuery, signal?: AbortSignal): Promise<PlanningQueryResult> {
    const token = ++this.newestQuery; if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const abort = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    const work = this.worker ? this.request({ op: "query", query }) as Promise<PlanningQueryResult> : Promise.resolve(this.fallback.query(query));
    const result = signal ? await Promise.race([work, abort]) : await work;
    if (token !== this.newestQuery) throw new DOMException("Superseded", "AbortError");
    return result;
  }
  dispose() { this.worker?.terminate(); this.worker = null; for (const p of this.pending.values()) p.reject(new DOMException("Disposed", "AbortError")); this.pending.clear(); }
}
