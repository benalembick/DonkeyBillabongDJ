/**
 * Decoding for media surfaces. Surfaces that show the same file with the same playback settings share one decoder; a surface
 * set differently gets its own. Videos are always muted and never reach the DJ audio path. The pool outlives the workspace so a
 * clip keeps its position, and everything is paused while the workspace is closed.
 */
import { mediaUrl } from "../vdj/layers/mediaRuntime";
import type { MediaAsset } from "../vdj/layers/mediaTypes";
import type { Surface, SurfaceSource } from "./model";

export const MAX_VIDEOS = 4, MAX_ANIMATIONS = 6, MAX_EDGE = 2048;
/** Up to four videos always decode. More are allowed, to eight, while their total size stays within two 1080p frames. */
export const MAX_SMALL_VIDEOS = 8, VIDEO_PIXEL_BUDGET = 2 * 1920 * 1080;
export function videoAllowed(running: { w: number; h: number }[], next: { w: number; h: number }): boolean {
  if (running.length < MAX_VIDEOS) return true;
  if (running.length >= MAX_SMALL_VIDEOS) return false;
  const px = (v: { w: number; h: number }) => (v.w && v.h ? v.w * v.h : 1920 * 1080); // unknown size counts as full HD
  return running.reduce((n, v) => n + px(v), px(next)) <= VIDEO_PIXEL_BUDGET;
}
export interface MediaFrame { key: string; el: TexImageSource; w: number; h: number; version: number; video: boolean }
export interface PlayerInfo { key: string; assetId: string; kind: "image" | "video" | "gif"; w: number; h: number; state: "loading" | "ready" | "failed" | "over-limit"; playing: boolean; time: number; duration: number; dropped: number; users: number }

interface Player {
  key: string; assetId: string; sig: string; kind: "image" | "video" | "gif"; state: "loading" | "ready" | "failed";
  w: number; h: number; version: number; lastUse: number; users: number;
  el: TexImageSource | null; video?: HTMLVideoElement; restart: number; lastTime: number;
  gif?: { decoder: any; canvas: HTMLCanvasElement; index: number; count: number; due: number; busy: boolean; loops: boolean };
}

export const signature = (s: SurfaceSource): string => `${s.speed}|${s.loop}|${s.paused}|${s.start}|${s.end}`;
export const playbackKind = (a: Pick<MediaAsset, "kind" | "ext">): "image" | "video" | "gif" => (a.kind === "video" ? "video" : a.ext === ".gif" || a.ext === ".webp" ? "gif" : "image");

export class MediaPool {
  private players = new Map<string, Player>();
  private bySurface = new Map<string, string>();
  private seq = 0;
  private overLimit = new Set<string>();

  /** Match each media surface to a decoder. Call once per frame before drawing. */
  sync(surfaces: Surface[], asset: (id: string) => MediaAsset | null, now: number): void {
    const groups = new Map<string, { assetId: string; source: SurfaceSource; ids: string[] }>();
    for (const s of surfaces) {
      const id = s.source.assetId;
      if (!s.visible || s.source.type !== "media" || !id) continue;
      const k = `${id}|${signature(s.source)}|${s.source.restart}`; const g = groups.get(k) ?? { assetId: id, source: s.source, ids: [] };
      g.ids.push(s.id); groups.set(k, g);
    }
    const free = new Set(this.players.values()); this.bySurface.clear(); this.overLimit.clear();
    const pending: { assetId: string; source: SurfaceSource; ids: string[]; sig: string }[] = [];
    const take = (p: Player, g: { source: SurfaceSource; ids: string[] }, sig: string) => {
      free.delete(p); p.sig = sig; p.users = g.ids.length; p.lastUse = now; this.apply(p, g.source, now);
      for (const id of g.ids) this.bySurface.set(id, p.key);
    };
    for (const g of groups.values()) {
      const sig = signature(g.source); const exact = [...free].find((p) => p.assetId === g.assetId && p.sig === sig);
      if (exact) take(exact, g, sig); else pending.push({ ...g, sig });
    }
    for (const g of pending) {
      // Reuse an idle decoder of the same file, so changing speed or loop does not restart the clip.
      const spare = [...free].find((p) => p.assetId === g.assetId);
      if (spare) { take(spare, g, g.sig); continue; }
      const a = asset(g.assetId); if (!a) continue;
      const kind = playbackKind(a); const live = [...this.players.values()].filter((p) => p.kind === kind && p.users > 0 && !free.has(p));
      if ((kind === "video" && !videoAllowed(live, { w: a.width ?? 0, h: a.height ?? 0 })) || (kind === "gif" && live.length >= MAX_ANIMATIONS)) { for (const id of g.ids) this.overLimit.add(id); continue; }
      take(this.create(a, kind, g.source), g, g.sig);
    }
    for (const p of free) { p.users = 0; p.video?.pause(); if (now - p.lastUse > 10_000) this.release(p); }
  }

  private create(a: MediaAsset, kind: Player["kind"], source: SurfaceSource): Player {
    const p: Player = { key: `${a.id}#${this.seq++}`, assetId: a.id, sig: "", kind, state: "loading", w: 0, h: 0, version: 0, lastUse: 0, users: 0, el: null, restart: source.restart, lastTime: -1 };
    this.players.set(p.key, p);
    if (kind === "video") {
      const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = true; v.defaultMuted = true; v.volume = 0; v.playsInline = true; v.preload = "auto";
      v.onloadeddata = () => { p.state = "ready"; p.w = v.videoWidth; p.h = v.videoHeight; p.el = v; if (source.start > 0) v.currentTime = source.start; };
      v.onerror = () => { p.state = "failed"; };
      v.src = mediaUrl(a.id); p.video = v;
    } else if (kind === "gif" && "ImageDecoder" in globalThis) void this.openAnimation(p, a);
    else this.openStill(p);
    return p;
  }
  private openStill(p: Player): void {
    const img = new Image(); img.crossOrigin = "anonymous"; img.decoding = "async";
    img.onload = () => {
      const w = img.naturalWidth || 512, h = img.naturalHeight || 512, k = Math.min(1, MAX_EDGE / Math.max(w, h));
      const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height); p.el = c; p.w = c.width; p.h = c.height; p.version++; p.state = "ready";
    };
    img.onerror = () => { p.state = "failed"; };
    img.src = mediaUrl(p.assetId);
  }
  private async openAnimation(p: Player, a: MediaAsset): Promise<void> {
    try {
      const Decoder = (globalThis as unknown as { ImageDecoder: any }).ImageDecoder;
      const data = await (await fetch(mediaUrl(a.id))).arrayBuffer();
      const decoder = new Decoder({ data, type: a.ext === ".gif" ? "image/gif" : "image/webp", preferAnimation: true });
      await decoder.tracks.ready; await decoder.completed;
      const track = decoder.tracks.selectedTrack;
      if (!this.players.has(p.key)) { decoder.close(); return; }
      if (!track || track.frameCount < 2) { decoder.close(); p.kind = "image"; this.openStill(p); return; }
      const canvas = document.createElement("canvas");
      p.gif = { decoder, canvas, index: -1, count: track.frameCount, due: 0, busy: false, loops: true };
      await this.step(p, performance.now(), 1);
      p.el = canvas; p.state = "ready";
    } catch { p.state = "failed"; }
  }
  private async step(p: Player, now: number, speed: number): Promise<void> {
    const g = p.gif!; if (g.busy) return; g.busy = true;
    try {
      const next = (g.index + 1) % g.count;
      const { image } = await g.decoder.decode({ frameIndex: next });
      const k = Math.min(1, MAX_EDGE / Math.max(image.displayWidth, image.displayHeight));
      const w = Math.max(1, Math.round(image.displayWidth * k)), h = Math.max(1, Math.round(image.displayHeight * k));
      if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
      const x = g.canvas.getContext("2d")!; x.clearRect(0, 0, w, h); x.drawImage(image, 0, 0, w, h);
      // Very short GIF delays are conventionally shown at a tenth of a second.
      const ms = image.duration ? image.duration / 1000 : 100;
      g.due = now + (ms < 20 ? 100 : ms) / Math.max(0.1, speed); g.index = next; p.w = w; p.h = h; p.version++; p.lastTime = next;
      image.close();
    } catch { p.state = "failed"; } finally { g.busy = false; }
  }
  private apply(p: Player, s: SurfaceSource, now: number): void {
    const restart = p.restart !== s.restart; p.restart = s.restart;
    if (p.gif) {
      if (restart) { p.gif.index = -1; p.gif.due = 0; }
      const ended = !s.loop && p.gif.index === p.gif.count - 1;
      if (p.state === "ready" && now >= p.gif.due && ((!s.paused && !ended && s.speed > 0) || restart)) void this.step(p, now, s.speed);
      return;
    }
    const v = p.video; if (!v || p.state !== "ready") return;
    const dur = Number.isFinite(v.duration) ? v.duration : 0; const lo = Math.min(s.start, Math.max(0, dur - 0.1)); const hi = s.end > lo ? Math.min(s.end, dur) : dur;
    if (restart) v.currentTime = lo;
    v.playbackRate = Math.max(0.25, Math.min(4, s.speed || 1));
    v.loop = s.loop && lo === 0 && hi === dur;
    if (dur && (v.currentTime < lo - 0.1 || (v.currentTime >= hi - 0.03 && hi < dur))) { if (s.loop || v.currentTime < lo) v.currentTime = lo; }
    const stop = s.paused || s.speed === 0 || (!s.loop && dur > 0 && v.currentTime >= hi - 0.03);
    if (stop) { if (!v.paused) v.pause(); } else if (v.paused && !v.seeking) void v.play().catch(() => { /* retried next frame */ });
    if (v.currentTime !== p.lastTime) { p.lastTime = v.currentTime; p.version++; }
  }

  /** The picture for a surface, or null while it loads (or if it cannot be played). */
  frame(surfaceId: string): MediaFrame | null {
    const p = this.players.get(this.bySurface.get(surfaceId) ?? "");
    return p && p.state === "ready" && p.el && p.w ? { key: p.key, el: p.el, w: p.w, h: p.h, version: p.version, video: p.kind === "video" } : null;
  }
  info(surfaceId: string): PlayerInfo | null {
    if (this.overLimit.has(surfaceId)) return { key: "", assetId: "", kind: "video", w: 0, h: 0, state: "over-limit", playing: false, time: 0, duration: 0, dropped: 0, users: 0 };
    const p = this.players.get(this.bySurface.get(surfaceId) ?? ""); return p ? this.describe(p) : null;
  }
  private describe(p: Player): PlayerInfo {
    const v = p.video;
    return { key: p.key, assetId: p.assetId, kind: p.kind, w: p.w, h: p.h, state: p.state, users: p.users,
      playing: v ? !v.paused : !!p.gif && p.users > 0, time: v ? v.currentTime : p.gif ? p.gif.index + 1 : 0, duration: v ? v.duration || 0 : p.gif?.count ?? 0,
      dropped: v?.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0 };
  }
  stats(): PlayerInfo[] { return [...this.players.values()].filter((p) => p.users > 0).map((p) => this.describe(p)); }
  pauseAll(): void { for (const p of this.players.values()) p.video?.pause(); }
  invalidate(assetId: string): void { for (const p of [...this.players.values()]) if (p.assetId === assetId) this.release(p); }
  private release(p: Player): void {
    if (p.video) { p.video.pause(); p.video.removeAttribute("src"); p.video.load(); }
    try { p.gif?.decoder.close(); } catch { /* already closed */ }
    this.players.delete(p.key);
  }
  dispose(): void { for (const p of [...this.players.values()]) this.release(p); this.bySurface.clear(); }
}

let shared: MediaPool | null = null;
export const mediaPool = (): MediaPool => (shared ??= new MediaPool());
