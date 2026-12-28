/**
 * VML-3/4: decoded-media cache shared by the operator preview and the audience window (each has its own instance and its own elements).
 * Images are decoded once. Videos are MUTED <video> elements (they never reach the DJ audio path), created only for layers that are visible,
 * paused the moment a layer is hidden / blacked out, and released after a short idle time. At most MAX_VIDEO_LAYERS decode at once.
 * A file that cannot be decoded marks that asset failed (the layer draws nothing); it never throws into the render loop.
 */
import { MAX_VIDEO_LAYERS, type ImageLayer, type VideoLayer } from "./types";
import type { DrawableSource, MediaSync } from "./compositor";

type ImgEntry = { kind: "image"; el: HTMLImageElement; state: "loading" | "ready" | "failed"; lastUse: number };
type VidEntry = { kind: "video"; el: HTMLVideoElement; state: "loading" | "ready" | "failed"; lastUse: number; restart: number; touched: boolean };
export const RELEASE_AFTER_MS = 5000;

export interface MediaRuntimeOptions { urlFor(id: string): string; now(): number; create?: { image(): HTMLImageElement; video(): HTMLVideoElement } }
export class MediaRuntime {
  private imgs = new Map<string, ImgEntry>();
  private vids = new Map<string, VidEntry>();   // keyed by layer id (two layers may show the same file at different positions)
  private touched = new Set<string>();
  videosOverLimit = 0;
  /** Worst absolute offset (ms) between a playing video and the shared transport, since the last `resetDrift()`. */
  maxDriftMs = 0; private lastDriftMs = 0; hardSeeks = 0; nudges = 0;
  resetDrift(): void { this.maxDriftMs = 0; this.hardSeeks = 0; this.nudges = 0; }
  get driftMs(): number { return this.lastDriftMs; }
  /** Current playback time of a layer's video in ms (for pause anchors), or null. */
  videoTimeMs(layerId: string): number | null { const e = this.vids.get(layerId); return e && e.state === "ready" ? e.el.currentTime * 1000 : null; }
  /** Natural size of a layer's media once decoded (for selection bounds). */
  dims(l: { kind: string; id: string; assetId?: string | null }): { w: number; h: number } | null {
    if (l.kind === "image" && l.assetId) { const e = this.imgs.get(l.assetId); return e && e.state === "ready" ? { w: e.el.naturalWidth, h: e.el.naturalHeight } : null; }
    if (l.kind === "video") { const e = this.vids.get(l.id); return e && e.state === "ready" && e.el.videoWidth > 0 ? { w: e.el.videoWidth, h: e.el.videoHeight } : null; }
    return null;
  }
  /** Duration (ms) of a layer's video once metadata is known. */
  videoDurationMs(layerId: string): number | null { const e = this.vids.get(layerId); const d = e?.el.duration; return e && Number.isFinite(d) && d! > 0 ? d! * 1000 : null; }
  constructor(private o: MediaRuntimeOptions) {}

  begin(): void { this.touched.clear(); this.videosOverLimit = 0; }

  image(l: ImageLayer): DrawableSource | null {
    if (!l.assetId) return null;
    let e = this.imgs.get(l.assetId);
    const now = this.o.now();
    if (!e) {
      const el = this.o.create?.image() ?? new Image();
      el.crossOrigin = "anonymous"; el.decoding = "async";
      const ent: ImgEntry = { kind: "image", el, state: "loading", lastUse: now };
      el.onload = () => { ent.state = el.naturalWidth > 0 ? "ready" : "failed"; };
      el.onerror = () => { ent.state = "failed"; };
      el.src = this.o.urlFor(l.assetId);
      this.imgs.set(l.assetId, ent); e = ent;
    }
    e.lastUse = now;
    return e.state === "ready" ? { el: e.el, w: e.el.naturalWidth, h: e.el.naturalHeight } : null;
  }

  video(l: VideoLayer, sync?: MediaSync): DrawableSource | null {
    if (!l.assetId) return null;
    const now = this.o.now();
    let e = this.vids.get(l.id);
    if (e && e.el.dataset.asset !== l.assetId) { this.release(l.id); e = undefined; }   // the layer now points at another file
    if (!e) {
      let live = 0; for (const v of this.vids.values()) if (v.touched) live++;
      if (live >= MAX_VIDEO_LAYERS) { this.videosOverLimit++; return null; }
      const el = this.o.create?.video() ?? document.createElement("video");
      el.crossOrigin = "anonymous"; el.muted = true; el.defaultMuted = true; el.volume = 0; el.playsInline = true; el.preload = "auto"; el.disablePictureInPicture = true;
      el.dataset.asset = l.assetId;
      const ent: VidEntry = { kind: "video", el, state: "loading", lastUse: now, restart: l.restart, touched: false };
      el.onloadeddata = () => { ent.state = "ready"; if (l.inPoint > 0) { try { el.currentTime = l.inPoint; } catch { /* */ } } };
      el.onerror = () => { ent.state = "failed"; };
      el.src = this.o.urlFor(l.assetId);
      this.vids.set(l.id, ent); e = ent;
    }
    e.touched = true; e.lastUse = now; this.touched.add(l.id);
    const v = e.el;
    if (e.state === "failed") return null;
    try {
      v.muted = true;
      v.playbackRate = Math.max(0.25, Math.min(2, l.speed));
      v.loop = l.loop && l.outPoint === null && l.inPoint === 0;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
      if (sync && dur !== null && e.state === "ready") {
        // Clock-derived position: wrap inside the in/out region, then correct the element towards it (bounded: nudge the rate, seek only when far).
        const lo = l.inPoint, hi = Math.min(dur, l.outPoint ?? dur), len = Math.max(0.1, hi - lo);
        const raw = sync.ms / 1000; const want = l.loop ? lo + (((raw % len) + len) % len) : lo + Math.min(raw, len);
        let err = v.currentTime - want; if (l.loop && Math.abs(err) > len / 2) err += err > 0 ? -len : len;   // measured across the loop point
        const run = sync.run && l.playing && !(!l.loop && raw >= len);
        this.lastDriftMs = err * 1000;
        if (run) {
          if (Math.abs(err) > 0.2) { v.currentTime = want; this.hardSeeks++; v.playbackRate = Math.max(0.25, Math.min(2, l.speed)); }
          else if (Math.abs(err) > 0.04) { v.playbackRate = Math.max(0.25, Math.min(2, l.speed * (1 - Math.max(-0.08, Math.min(0.08, err * 0.5))))); this.nudges++; }
          if (Math.abs(err) * 1000 > this.maxDriftMs && v.readyState >= 2 && !v.seeking) this.maxDriftMs = Math.abs(err) * 1000;
          if (v.paused && v.readyState >= 2) void v.play().catch(() => { /* retried next frame */ });
        } else {
          if (!v.paused) v.pause();
          if (Math.abs(err) > 0.04 && !v.seeking) v.currentTime = want;     // scrubbing / paused: show exactly the transport's frame
        }
        return e.state === "ready" && v.videoWidth > 0 ? { el: v, w: v.videoWidth, h: v.videoHeight } : null;
      }
      if (e.restart !== l.restart) { e.restart = l.restart; v.currentTime = l.inPoint; }
      if (l.outPoint !== null && v.currentTime >= l.outPoint) { if (l.loop) v.currentTime = l.inPoint; else v.pause(); }
      else if (v.currentTime < l.inPoint - 0.05) v.currentTime = l.inPoint;
      if (l.playing) { if (v.paused && v.readyState >= 2 && !(l.outPoint !== null && v.currentTime >= l.outPoint)) void v.play().catch(() => { /* autoplay refused or decode error: the next frame retries / marks failed */ }); }
      else if (!v.paused) v.pause();
    } catch { e.state = "failed"; return null; }
    return e.state === "ready" && v.videoWidth > 0 ? { el: v, w: v.videoWidth, h: v.videoHeight } : null;
  }

  /** Call after each composite: anything not drawn this frame is paused; idle items are released. */
  end(): void {
    const now = this.o.now();
    for (const [id, e] of this.vids) {
      if (!this.touched.has(id)) { e.touched = false; if (!e.el.paused) { try { e.el.pause(); } catch { /* */ } } if (now - e.lastUse > RELEASE_AFTER_MS) this.release(id); }
    }
    for (const [id, e] of this.imgs) if (now - e.lastUse > 30000) { e.el.src = ""; this.imgs.delete(id); }
  }
  /** Pause every video at once (blackout, window hidden, output stopped). */
  pauseAll(): void { for (const e of this.vids.values()) { try { if (!e.el.paused) e.el.pause(); } catch { /* */ } e.touched = false; } }
  invalidate(assetId: string): void { const i = this.imgs.get(assetId); if (i) { i.el.src = ""; this.imgs.delete(assetId); } for (const [id, v] of this.vids) if (v.el.dataset.asset === assetId) this.release(id); }
  private release(id: string): void { const e = this.vids.get(id); if (!e) return; try { e.el.pause(); e.el.removeAttribute("src"); e.el.load(); } catch { /* */ } this.vids.delete(id); }
  dispose(): void { for (const id of [...this.vids.keys()]) this.release(id); for (const e of this.imgs.values()) e.el.src = ""; this.imgs.clear(); }
  stats(): { images: number; videos: number; playing: number; failed: number; overLimit: number } {
    let playing = 0, failed = 0; for (const v of this.vids.values()) { if (!v.el.paused) playing++; if (v.state === "failed") failed++; } for (const i of this.imgs.values()) if (i.state === "failed") failed++;
    return { images: this.imgs.size, videos: this.vids.size, playing, failed, overLimit: this.videosOverLimit };
  }
}
export const mediaUrl = (id: string) => `dbdj-media://m/${id}`;
export const thumbUrl = (id: string) => `dbdj-media://t/${id}`;
