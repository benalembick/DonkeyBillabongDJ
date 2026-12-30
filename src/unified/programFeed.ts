/**
 * The actual VDJ Program output as a shared, throttled picture for the Virtual Stage's screens. It reuses the
 * existing frame tap (what the audience sees, after visual safety) and only copies frames while something has
 * retained it, so it costs nothing when no 3D stage is open.
 */
export class ProgramFeed {
  readonly canvas: HTMLCanvasElement | null;
  version = 0; w = 0; h = 0; private ctx: CanvasRenderingContext2D | null = null; private users = 0; private last = 0; private off: (() => void) | null = null;
  constructor(private maxFps = 15, private maxW = 480, private now: () => number = () => performance.now()) { this.canvas = typeof document !== "undefined" ? document.createElement("canvas") : null; }
  /** Called once from the app: `addTap` registers a callback with the final Program picture. */
  attach(addTap: (fn: (final: CanvasImageSource | null) => void) => () => void): void { this.off?.(); this.off = addTap((f) => this.onFrame(f)); }
  private listeners = new Set<(users: number) => void>();
  /** Notified when the number of retaining consumers changes (the app keeps the Program engine alive while any exist). */
  onUsers(fn: (users: number) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private notify(): void { for (const l of [...this.listeners]) { try { l(this.users); } catch { /* a listener never affects the feed */ } } }
  private demands = new Set<{ maxW: number; maxFps: number }>();
  /** Keep the feed running. A consumer may ask for a sharper or faster picture; one copy is made, at the highest demand, only while it is held. */
  retain(want?: { maxW: number; maxFps: number }): () => void {
    this.users++; if (want) this.demands.add(want); this.notify(); let done = false;
    return () => { if (!done) { done = true; if (want) this.demands.delete(want); this.users = Math.max(0, this.users - 1); this.notify(); } };
  }
  /** ms since the last picture was captured (Infinity if none): lets the UI say when the Program is not being rendered. */
  ageMs(): number { return this.w > 0 ? this.now() - this.last : Infinity; }
  get active(): boolean { return this.users > 0; }
  aspect(): number { return this.w > 0 && this.h > 0 ? this.w / this.h : 16 / 9; }
  private onFrame(f: CanvasImageSource | null): void {
    if (!f || !this.users || !this.canvas) return;
    let fps = this.maxFps, maxW = this.maxW; for (const d of this.demands) { fps = Math.max(fps, d.maxFps); maxW = Math.max(maxW, d.maxW); }
    const t = this.now(); if (t - this.last < 1000 / fps - 1) return; this.last = t;
    const sw = (f as HTMLCanvasElement).width || 0, sh = (f as HTMLCanvasElement).height || 0; if (!sw || !sh) return;
    const w = Math.min(maxW, sw), h = Math.max(1, Math.round((w * sh) / sw));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.ctx = null; }
    this.ctx ??= this.canvas.getContext("2d"); if (!this.ctx) return;
    try { this.ctx.drawImage(f, 0, 0, w, h); this.w = w; this.h = h; this.version++; } catch { /* a lost frame is fine */ }
  }
  dispose(): void { this.off?.(); this.off = null; }
}
export const programFeed = new ProgramFeed();
