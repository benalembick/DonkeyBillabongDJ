/**
 * One shared render loop for every waveform canvas (R3A). Why one: a single requestAnimationFrame per frame instead of
 * one per canvas, and one place to pause or slow down.
 *
 *  - Canvases that are off-screen (IntersectionObserver), in a hidden tab, or collapsed are not drawn.
 *  - A canvas draws only when something it shows changed (its draw() returns false otherwise), so paused decks cost nothing.
 *  - If drawing takes more than a frame budget for a sustained time the loop drops to 30 fps ("reduced") and recovers later.
 *  - After a second with nothing to draw the loop sleeps (4 Hz poll) until poke() or a visible playing deck wakes it.
 */
export interface Drawable { el: Element; /** Returns true when it painted. */ draw(nowMs: number): boolean }

export interface RenderStats { fps: number; drawMs: number; mode: "full" | "reduced" | "idle" | "hidden"; canvases: number; visible: number; frames: number }

const HEAVY_MS = 14, LIGHT_MS = 6;

class Scheduler {
  private items = new Map<Drawable, boolean>();
  private io: IntersectionObserver | null = null;
  private idleFrames = 0;
  private reduced = false;
  private skip = false;
  private heavy = 0;
  private light = 0;
  private win = { at: 0, frames: 0 };
  private fps = 0;
  private ms = 0;
  private total = 0;
  private running = false;

  register(d: Drawable): () => void {
    if (typeof IntersectionObserver !== "undefined") {
      if (!this.io) this.io = new IntersectionObserver((es) => { for (const e of es) for (const [k] of this.items) if (k.el === e.target) this.items.set(k, e.isIntersecting); this.poke(); }, { threshold: 0 });
      this.io.observe(d.el);
    }
    this.items.set(d, true);
    this.poke();
    return () => { this.items.delete(d); this.io?.unobserve(d.el); };
  }

  /** Something changed: make sure the loop is awake. */
  poke(): void { this.idleFrames = 0; if (!this.running) this.start(); }
  private start(): void {
    if (this.running || typeof document === "undefined") return;
    this.running = true;
    document.addEventListener("visibilitychange", this.onVis);
    this.schedule();
  }
  private onVis = () => { if (document.visibilityState === "visible") this.poke(); };
  private schedule(): void {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") { setTimeout(() => this.schedule(), 500); return; }
    if (this.idleFrames > 60) { setTimeout(() => this.tick(performance.now(), true), 250); return; }
    requestAnimationFrame((t) => this.tick(t, false));
  }
  private tick(now: number, polled: boolean): void {
    if (!this.items.size) { this.running = false; document.removeEventListener("visibilitychange", this.onVis); return; }
    if (this.reduced && !polled) { this.skip = !this.skip; if (this.skip) { this.schedule(); return; } }
    const t0 = performance.now();
    let drew = false;
    for (const [d, vis] of this.items) if (vis) { try { if (d.draw(now)) drew = true; } catch { /* one bad canvas never stops the loop */ } }
    const cost = performance.now() - t0;
    if (drew) {
      this.idleFrames = 0; this.total++;
      this.ms = this.ms ? this.ms * 0.9 + cost * 0.1 : cost;
      if (cost > HEAVY_MS) { this.heavy++; this.light = 0; } else if (cost < LIGHT_MS) { this.light++; this.heavy = 0; }
      if (!this.reduced && this.heavy >= 30) { this.reduced = true; this.heavy = 0; } else if (this.reduced && this.light >= 120) { this.reduced = false; this.light = 0; }
      this.win.frames++;
    } else this.idleFrames++;
    if (now - this.win.at >= 1000) { this.fps = Math.round((this.win.frames * 1000) / Math.max(1, now - this.win.at)); this.win = { at: now, frames: 0 }; if (!drew && this.idleFrames > 60) this.fps = 0; }
    this.schedule();
  }
  stats(): RenderStats {
    let vis = 0; for (const v of this.items.values()) if (v) vis++;
    const hidden = typeof document !== "undefined" && document.visibilityState !== "visible";
    return { fps: this.fps, drawMs: Math.round(this.ms * 100) / 100, mode: hidden ? "hidden" : this.idleFrames > 60 ? "idle" : this.reduced ? "reduced" : "full", canvases: this.items.size, visible: vis, frames: this.total };
  }
}

export const waveSched = new Scheduler();
if (typeof window !== "undefined") (window as unknown as { __dbdjWaveStats?: () => RenderStats }).__dbdjWaveStats = () => waveSched.stats();
