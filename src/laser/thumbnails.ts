/**
 * Animated effect thumbnails (LS2C): ONE shared scheduler for every thumbnail. Resource-efficient by default:
 *  - "static"  nothing animates (a still frame is drawn once)
 *  - "hover"   only the thumbnail under the pointer animates              (default)
 *  - "visible" visible thumbnails animate, up to a cap
 * Off-screen thumbnails, a hidden workspace and a hidden window never animate. The scheduler owns no timers when nothing is animating.
 */
export type ThumbMode = "static" | "hover" | "visible";
export interface ThumbItem { id: string; visible: boolean; hover: boolean; draw(seconds: number): void }
export interface SchedulerDeps { raf(cb: (t: number) => void): number; caf(id: number): void; hidden(): boolean }

export class ThumbnailScheduler {
  private items = new Map<string, ThumbItem>();
  private handle: number | null = null;
  private mode: ThumbMode = "hover";
  private active = true;
  frames = 0;
  constructor(private readonly deps: SchedulerDeps, private cap = 8) {}
  setMode(m: ThumbMode): void { this.mode = m; this.items.forEach((i) => i.draw(0)); this.sync(); }
  getMode(): ThumbMode { return this.mode; }
  /** The workspace containing the thumbnails is shown / hidden. */
  setActive(on: boolean): void { this.active = on; this.sync(); }
  register(item: ThumbItem): () => void { this.items.set(item.id, item); item.draw(0); this.sync(); return () => { this.items.delete(item.id); this.sync(); }; }
  update(id: string, p: Partial<Pick<ThumbItem, "visible" | "hover">>): void { const i = this.items.get(id); if (!i) return; Object.assign(i, p); if (this.mode === "static") i.draw(0); this.sync(); }
  /** Items that would animate right now. */
  animating(): ThumbItem[] {
    if (!this.active || this.deps.hidden() || this.mode === "static") return [];
    const list = [...this.items.values()].filter((i) => (this.mode === "hover" ? i.hover : i.visible));
    return this.mode === "visible" ? list.slice(0, this.cap) : list.slice(0, 1);
  }
  private sync(): void {
    const want = this.animating().length > 0;
    if (want && this.handle === null) this.handle = this.deps.raf((t) => this.frame(t));
    else if (!want && this.handle !== null) { this.deps.caf(this.handle); this.handle = null; }
  }
  private frame(t: number): void {
    this.handle = null;
    const list = this.animating();
    for (const i of list) i.draw(t / 1000);
    this.frames++;
    if (list.length) this.handle = this.deps.raf((x) => this.frame(x));
  }
  running(): boolean { return this.handle !== null; }
  size(): number { return this.items.size; }
}
