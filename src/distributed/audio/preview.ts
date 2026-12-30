/**
 * Desktop Remote: preview a track from the master's library on THIS computer only.
 *
 * The file is downloaded (bounded, chunked, verified for completeness), decoded and played here, in this window's own
 * audio context, to this computer's chosen output. It never touches the master's decks, mixer or output, and it is not
 * the programme: the UI labels it PREVIEW and it is silent to everyone else. If the link drops, the preview keeps playing
 * what it already has; nothing on the master is affected either way.
 */
import { Emitter } from "../../core/events";
import type { RemoteLink } from "../live/client";
import { MAX_PREVIEW_BYTES, PREVIEW_CHUNK_BYTES } from "./ops";

export type PreviewStatus = "idle" | "downloading" | "decoding" | "ready" | "playing" | "paused" | "error";
export interface PreviewState { track: string | null; title: string; status: PreviewStatus; progress: number; duration: number; position: number; error: string | null; bytes: number }

const b64ToBytes = (b64: string): Uint8Array => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

export interface PreviewEnv { createContext(): AudioContext; createElement(): HTMLAudioElement }
const realEnv = (): PreviewEnv => ({ createContext: () => new AudioContext(), createElement: () => { const el = document.createElement("audio"); el.style.display = "none"; document.body.appendChild(el); return el; } });

export class RemotePreview extends Emitter<{ change: PreviewState }> {
  private s: PreviewState = { track: null, title: "", status: "idle", progress: 0, duration: 0, position: 0, error: null, bytes: 0 };
  private ctx: AudioContext | null = null; private src: AudioBufferSourceNode | null = null; private dest: MediaStreamAudioDestinationNode | null = null; private el: HTMLAudioElement | null = null;
  private buffer: AudioBuffer | null = null; private startedAt = 0; private offset = 0; private gen = 0; private tick: ReturnType<typeof setInterval> | null = null;
  private volume = 0.8; private muted = false; private outputId = "default";

  constructor(private link: RemoteLink, private env: PreviewEnv = realEnv()) { super(); }
  state(): PreviewState { return this.s; }
  private set(p: Partial<PreviewState>): void { this.s = { ...this.s, ...p }; this.emit("change", this.s); }

  /** Output and volume follow the monitor's settings so a user has one place to choose their device. */
  setOutput(volume: number, muted: boolean, outputId: string): void {
    this.volume = volume; this.muted = muted; this.outputId = outputId;
    if (this.el) { this.el.volume = volume; this.el.muted = muted; const e = this.el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }; void e.setSinkId?.(outputId === "default" ? "" : outputId).catch(() => undefined); }
  }

  async load(track: string): Promise<void> {
    this.stop();
    const gen = ++this.gen;
    this.set({ track, title: "", status: "downloading", progress: 0, duration: 0, position: 0, error: null, bytes: 0 });
    try {
      const svc = this.link.service;
      const info = await svc.query("preview.info", { track });
      if (info.bytes > MAX_PREVIEW_BYTES) throw new Error("That file is too large to preview");
      this.set({ title: info.title, bytes: info.bytes });
      const out = new Uint8Array(info.bytes); const done = new Array<boolean>(info.chunks).fill(false);
      let next = 0, got = 0, fail: unknown = null;
      const worker = async () => {
        while (!fail && gen === this.gen) {
          const i = next++; if (i >= info.chunks) return;
          for (let attempt = 0; ; attempt++) {
            try { const c = await svc.query("preview.chunk", { track, rev: info.rev, index: i }); const bytes = b64ToBytes(c.b64); out.set(bytes, i * PREVIEW_CHUNK_BYTES); done[i] = true; got += bytes.length; this.set({ progress: Math.min(1, got / info.bytes) }); break; }
            catch (e) { if (attempt >= 2 || !this.link.isLive()) { fail = e; return; } await new Promise((r) => setTimeout(r, 300 * (attempt + 1))); }
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (gen !== this.gen) return;
      if (fail || done.some((d) => !d) || got !== info.bytes) throw fail ?? new Error("The download was incomplete");
      this.set({ status: "decoding" });
      this.ctx ??= this.env.createContext();
      const buf = await this.ctx.decodeAudioData(out.buffer.slice(0) as ArrayBuffer);
      if (gen !== this.gen) return;
      this.buffer = buf; this.set({ status: "ready", duration: buf.duration, progress: 1 });
      this.play();
    } catch (e) { if (gen === this.gen) this.set({ status: "error", error: e instanceof Error ? e.message : "Preview failed" }); }
  }

  play(from?: number): void {
    if (!this.buffer || !this.ctx) return;
    this.halt();
    const ctx = this.ctx; void ctx.resume();
    if (!this.dest) { this.dest = ctx.createMediaStreamDestination(); }
    if (!this.el) { this.el = this.env.createElement(); this.el.srcObject = this.dest.stream; }
    this.setOutput(this.volume, this.muted, this.outputId);
    const src = ctx.createBufferSource(); src.buffer = this.buffer; src.connect(this.dest);
    this.offset = Math.max(0, Math.min(this.buffer.duration - 0.05, from ?? (this.s.status === "paused" ? this.s.position : 0)));
    src.onended = () => { if (this.src === src) { this.src = null; this.stopTick(); this.set({ status: "ready", position: 0 }); } };
    src.start(0, this.offset); this.startedAt = ctx.currentTime; this.src = src;
    void this.el.play().catch(() => undefined);
    this.set({ status: "playing", error: null });
    this.stopTick(); this.tick = setInterval(() => { if (this.s.status === "playing" && this.ctx) this.set({ position: Math.min(this.buffer?.duration ?? 0, this.offset + this.ctx.currentTime - this.startedAt) }); }, 200);
  }
  pause(): void { if (this.s.status !== "playing" || !this.ctx) return; const pos = this.offset + this.ctx.currentTime - this.startedAt; this.halt(); this.set({ status: "paused", position: pos }); }
  seek(seconds: number): void { if (!this.buffer) return; if (this.s.status === "playing") this.play(seconds); else this.set({ position: Math.max(0, Math.min(this.buffer.duration, seconds)), status: this.s.status === "ready" ? "paused" : this.s.status }); }
  private halt(): void { this.stopTick(); const s = this.src; this.src = null; if (s) { s.onended = null; try { s.stop(); } catch { /* ended */ } try { s.disconnect(); } catch { /* gone */ } } }
  private stopTick(): void { if (this.tick) clearInterval(this.tick); this.tick = null; }
  stop(): void { this.gen++; this.halt(); this.buffer = null; this.set({ track: null, title: "", status: "idle", progress: 0, duration: 0, position: 0, error: null, bytes: 0 }); }
  dispose(): void { this.stop(); this.el?.remove(); this.el = null; void this.ctx?.close(); this.ctx = null; }
}
