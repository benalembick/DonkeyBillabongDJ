/**
 * Preview tap: turns the existing FINAL picture (LayerStudio's composite, or the plain visualiser canvas) into small ImageBitmap frames for the
 * Mini DJ preview. It is not a second visual pipeline: it only copies the canvas the app already drew, in the same task (the WebGL canvas is not
 * preserved). Bounded: at most one frame in flight (latest wins), frame rate and size limited, consumer heartbeat with a timeout, blackout sends a
 * black frame and never a cached picture, and nothing runs while disabled or while the consumer is hidden.
 */
import type { RenderState } from "../../vdj/contracts/render";
import type { PreviewConfig, PreviewFrame } from "./consoleHost";

export interface TapSource { addTap(fn: (st: RenderState, final: HTMLCanvasElement | null) => void): () => void }
export const PREVIEW_ACK_TIMEOUT_MS = 2000;

export class PreviewTap {
  private cfg: PreviewConfig = { on: false, fps: 10, width: 240 };
  private off: (() => void) | null = null;
  private inflight = false; private inflightAt = 0;
  private last = 0; private lastBlack = false; private lastBlackAt = 0;
  private visible = true;
  frames = 0; dropped = 0;
  constructor(private src: TapSource, private emit: (f: PreviewFrame) => void, private now: () => number = () => performance.now()) {}

  configure(c: PreviewConfig): void {
    const fps = Math.max(1, Math.min(15, Math.round(c.fps))), width = Math.max(96, Math.min(480, Math.round(c.width)));
    this.cfg = { on: c.on, fps, width };
    this.sync();
  }
  setVisible(v: boolean): void { this.visible = v; this.sync(); }
  /** The consumer processed the last frame. */
  ack(): void { this.inflight = false; }
  /** No heartbeat from the consumer: stop capturing until it comes back. */
  dispose(): void { this.off?.(); this.off = null; this.inflight = false; }
  get running(): boolean { return this.off !== null; }

  private sync(): void {
    const want = this.cfg.on && this.visible;
    if (want && !this.off) this.off = this.src.addTap((st, c) => this.onFrame(st, c));
    else if (!want && this.off) { this.off(); this.off = null; this.inflight = false; }
  }

  private onFrame(st: RenderState, canvas: HTMLCanvasElement | null): void {
    const t = this.now();
    if (this.inflight && t - this.inflightAt > PREVIEW_ACK_TIMEOUT_MS) this.inflight = false;   // consumer vanished or stalled: recover rather than hang
    if (st.blackout) {
      // Always say so, immediately on the transition and then every 250 ms; never leave the last picture on the preview.
      if (!this.lastBlack || t - this.lastBlackAt > 250) { this.lastBlack = true; this.lastBlackAt = t; this.emit({ bitmap: null, black: true, at: t }); }
      return;
    }
    this.lastBlack = false;
    if (!canvas || !canvas.width || t - this.last < 1000 / this.cfg.fps) return;
    if (this.inflight) { this.dropped++; return; }
    this.last = t; this.inflight = true; this.inflightAt = t;
    const w = this.cfg.width, h = Math.round((w * 9) / 16);
    createImageBitmap(canvas, { resizeWidth: w, resizeHeight: h, resizeQuality: "low" }).then(
      (bm) => { this.frames++; this.emit({ bitmap: bm, black: false, at: this.now() }); },
      () => { this.inflight = false; },
    );
  }
}
