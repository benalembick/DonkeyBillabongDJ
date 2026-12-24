/**
 * Virtual Stage preview of an animated effect (LS2C). Reuses the existing Three.js stage renderer through its in-memory "test look"
 * mechanism — there is no second renderer and nothing is transmitted. The look is APPROXIMATE (a beam line with colour/aim/zoom);
 * fixture geometry is unknown, so no pattern shape is drawn on the stage.
 */
import type { StageTestLook } from "../lighting/stage/types";
import type { EvalState } from "./effects/evaluator";

export interface StagePort {
  renderState(): { id: string; kind: string }[];
  setTestLook(id: string, patch: Partial<StageTestLook>): void;
  clearTestLook(id: string): void;
}

export type ShapeFn = (st: EvalState) => { pts: [number, number][]; closed: boolean }[];

export function lookFromState(st: EvalState | null, shape?: ShapeFn): Partial<StageTestLook> {
  if (!st || st.params.blackout === true || !st.pattern) return { enabled: true, intensity: 0 };
  const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
  return {
    enabled: true, intensity: 1, colour: typeof st.params.colour === "string" ? st.params.colour : "#40ff70",
    pan: Math.max(0, Math.min(1, 0.5 + num(st.params.posH, 0) * 0.5)), tilt: Math.max(0, Math.min(1, 0.5 - num(st.params.posV, 0) * 0.5)),
    zoom: Math.max(0, Math.min(1, num(st.params.zoom, 0.5))), strobe: 0, gobo: 0,
    // LS5: the on-screen shape is also drawn on the stage (virtual patterns only — a fixture pattern's geometry is unknown).
    ...(shape ? (() => { const paths = shape(st); return paths.length ? { laserShape: { paths, size: Math.max(0.15, Math.min(1.4, num(st.params.size, 0.8))) } } : {}; })() : {}),
  };
}

export class StagePreviewDriver {
  private timer: ReturnType<typeof setInterval> | null = null;
  private last = new Map<string, string>();
  private touched = new Set<string>();
  constructor(private readonly stage: StagePort, private readonly intervalMs = 66, private readonly shape?: ShapeFn) {}
  lasers(): string[] { return this.stage.renderState().filter((f) => f.kind === "laser").map((f) => f.id); }
  /** Push one state now. Returns how many stage lasers were driven (0 = no stage laser). */
  apply(st: EvalState | null, only?: string[]): number {
    const look = lookFromState(st, this.shape);
    const key = JSON.stringify(look);
    let n = 0;
    for (const id of this.lasers()) {
      if (only && !only.includes(id)) continue;
      n++;
      if (this.last.get(id) !== key) { this.stage.setTestLook(id, look); this.last.set(id, key); }
      this.touched.add(id);
    }
    return n;
  }
  /** Follow `get()` until stop(). */
  start(get: () => EvalState | null, only?: string[]): void {
    this.stop(false);
    this.timer = setInterval(() => this.apply(get(), only), this.intervalMs);
    this.apply(get(), only);
  }
  stop(clear = true): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (clear) this.clear();
  }
  /** Remove every look this driver set (resource cleanup). */
  clear(): void { for (const id of this.touched) this.stage.clearTestLook(id); this.touched.clear(); this.last.clear(); }
  get running(): boolean { return this.timer !== null; }
}
