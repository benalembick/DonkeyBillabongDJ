import { Emitter } from "../../core/events";
import type { PixelAnimation, PixelArtwork, PixelColour, PixelFrame, PixelOwner, PixelSnapshot } from "./types";

const KEY = "dbdj.pixel-studio.v1"; const N = 64; const OFF = "#000000"; const MAX_FRAMES = 256; const MAX_FPS = 20;
const id = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const blank = () => Array<PixelColour>(N).fill(OFF);
const validPixels = (p: unknown): PixelColour[] => Array.isArray(p) ? Array.from({ length: N }, (_, i) => /^#[0-9a-f]{6}$/i.test(String(p[i] ?? "")) ? String(p[i]).toLowerCase() : OFF) : blank();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class PixelStudio extends Emitter<{ change: void }> {
  private art: PixelArtwork[] = [];
  private animations: PixelAnimation[] = [];
  private frame = blank(); private undo: PixelColour[][] = []; private redo: PixelColour[][] = [];
  private timer: ReturnType<typeof setTimeout> | null = null; private frameIndex = 0; private direction = 1;
  private activeAnimation: string | null = null; private lastSentAt = 0;
  private reactiveKind: "spectrum" | "vu" | "beat" | "energy" | null = null; private reactiveAccent = "#00d8ff";
  owner: PixelOwner = "off"; playing = false; brightness = .7; fps = 12;

  constructor(private send?: (frame: PixelColour[] | null, owner: PixelOwner) => void) { super(); this.load(); }
  snapshot(): PixelSnapshot { return { owner: this.owner, frame: [...this.frame], playing: this.playing, artwork: clone(this.art), animations: clone(this.animations), brightness: this.brightness, fps: this.fps }; }
  setOwner(owner: PixelOwner): void { this.owner = owner; if (owner === "off") { this.reactiveKind = null; this.stop(true); } else this.publish(); this.changed(); }
  setPixel(index: number, colour: string): void { if (index < 0 || index >= N) return; this.history(); this.frame[index] = /^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : OFF; this.owner = "editor"; this.publish(); this.changed(); }
  togglePixel(index: number, colour = "#20d8ff"): void { this.setPixel(index, this.frame[index] === OFF ? colour : OFF); }
  fill(colour: string): void { this.history(); this.frame.fill(/^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : OFF); this.owner = "editor"; this.publish(); this.changed(); }
  clear(): void { this.fill(OFF); }
  undoEdit(): void { const p = this.undo.pop(); if (!p) return; this.redo.push([...this.frame]); this.frame = p; this.publish(); this.changed(); }
  redoEdit(): void { const p = this.redo.pop(); if (!p) return; this.undo.push([...this.frame]); this.frame = p; this.publish(); this.changed(); }
  transform(kind: "flipH" | "flipV" | "rotate" | "left" | "right" | "up" | "down"): void {
    this.history(); const src = [...this.frame]; const at = (r: number, c: number) => src[((r + 8) % 8) * 8 + ((c + 8) % 8)];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) this.frame[r * 8 + c] = kind === "flipH" ? at(r, 7 - c) : kind === "flipV" ? at(7 - r, c) : kind === "rotate" ? at(7 - c, r) : kind === "left" ? at(r, c + 1) : kind === "right" ? at(r, c - 1) : kind === "up" ? at(r + 1, c) : at(r - 1, c);
    this.publish(); this.changed();
  }
  saveArtwork(name: string): PixelArtwork { const a: PixelArtwork = { version: 1, id: id("art"), name: name.trim().slice(0, 60) || "Untitled art", pixels: [...this.frame], updatedAt: Date.now() }; this.art.push(a); this.save(); this.changed(); return clone(a); }
  loadArtwork(id: string): void { const a = this.art.find((x) => x.id === id); if (!a) return; this.history(); this.frame = [...a.pixels]; this.owner = "editor"; this.publish(); this.changed(); }
  /** Put an animation frame (or any 8×8 picture) on the canvas so it can be edited. */
  loadPixels(pixels: PixelColour[]): void { this.history(); this.frame = validPixels(pixels); this.owner = "editor"; this.publish(); this.changed(); }
  deleteArtwork(id: string): void { this.art = this.art.filter((x) => x.id !== id); this.save(); this.changed(); }
  exportArtwork(id: string): string { const a = this.art.find((x) => x.id === id); if (!a) throw new Error("Artwork not found"); return JSON.stringify(a, null, 2); }
  importArtwork(raw: string): PixelArtwork { const r = JSON.parse(raw) as Partial<PixelArtwork>; if (r.version !== 1 || !r.name) throw new Error("Unsupported pixel-art file"); const a: PixelArtwork = { version: 1, id: id("art"), name: `${r.name} (imported)`, pixels: validPixels(r.pixels), updatedAt: Date.now() }; this.art.push(a); this.save(); this.changed(); return clone(a); }

  createAnimation(name: string): PixelAnimation { const a: PixelAnimation = { version: 1, id: id("anim"), name: name.trim().slice(0, 60) || "Untitled animation", frames: [{ pixels: [...this.frame], durationMs: 125, brightness: 1, transition: "cut" }], loop: true, reverse: false, pingPong: false, tempoSync: false, updatedAt: Date.now() }; this.animations.push(a); this.save(); this.changed(); return clone(a); }
  updateAnimation(value: PixelAnimation): void { const a = clone(value); a.frames = a.frames.slice(0, MAX_FRAMES).map((f) => ({ ...f, pixels: validPixels(f.pixels), durationMs: Math.max(50, Math.min(10_000, f.durationMs || 125)), brightness: Math.max(0, Math.min(1, f.brightness ?? 1)) })); a.updatedAt = Date.now(); this.animations = this.animations.map((x) => x.id === a.id ? a : x); this.save(); this.changed(); }
  deleteAnimation(id: string): void { if (this.activeAnimation === id) this.stop(); this.animations = this.animations.filter((x) => x.id !== id); this.save(); this.changed(); }
  play(id: string, bpm = 120): void { const a = this.animations.find((x) => x.id === id); if (!a?.frames.length) return; this.stop(); this.activeAnimation = id; this.owner = "animation"; this.playing = true; this.frameIndex = a.reverse ? a.frames.length - 1 : 0; this.direction = a.reverse ? -1 : 1; this.advance(bpm); this.changed(); }
  pause(): void { this.playing = false; if (this.timer) clearTimeout(this.timer); this.timer = null; this.changed(); }
  resume(bpm = 120): void { if (!this.activeAnimation) return; this.playing = true; this.advance(bpm); this.changed(); }
  stop(clearOwner = false): void { this.playing = false; if (this.timer) clearTimeout(this.timer); this.timer = null; this.activeAnimation = null; if (clearOwner) { this.owner = "off"; this.reactiveKind = null; this.send?.(null, "off"); } this.changed(); }
  reactive(kind: "spectrum" | "vu" | "beat" | "energy", levels: number[], accent = "#00d8ff"): void { this.owner = "reactive"; this.reactiveKind = kind; this.reactiveAccent = accent; this.renderReactive(kind, levels, accent); }
  reactivePreset(): "spectrum" | "vu" | "beat" | "energy" | null { return this.owner === "reactive" ? this.reactiveKind : null; }
  updateReactive(levels: number[]): void { if (!this.reactiveKind || this.owner !== "reactive" || performance.now() - this.lastSentAt < 1000 / MAX_FPS) return; this.renderReactive(this.reactiveKind, levels, this.reactiveAccent); }
  setRate(fps: number): void { this.fps = Math.max(1, Math.min(MAX_FPS, Math.round(fps))); }

  private advance(bpm: number): void { const a = this.animations.find((x) => x.id === this.activeAnimation); if (!this.playing || !a?.frames.length) return; const f: PixelFrame = a.frames[this.frameIndex]; this.frame = f.pixels.map((c) => this.scale(c, this.brightness * f.brightness)); this.publish(); const wait = a.tempoSync && f.musicalBeats ? f.musicalBeats * 60_000 / Math.max(30, bpm) : f.durationMs; this.timer = setTimeout(() => { let next = this.frameIndex + this.direction; if (next < 0 || next >= a.frames.length) { if (a.pingPong && a.frames.length > 1) { this.direction *= -1; next = this.frameIndex + this.direction; } else if (a.loop) next = this.direction > 0 ? 0 : a.frames.length - 1; else return this.stop(); } this.frameIndex = next; this.advance(bpm); }, Math.max(1000 / this.fps, wait)); }
  private renderReactive(kind: "spectrum" | "vu" | "beat" | "energy", levels: number[], accent: string): void { const max = kind === "beat" ? (levels[0] ?? 0) : 0; const out = blank(); for (let c = 0; c < 8; c++) { const v = kind === "energy" ? (levels[0] ?? 0) : kind === "beat" ? max : (levels[c] ?? levels[0] ?? 0); const h = Math.max(0, Math.min(8, Math.round(v * 8))); for (let r = 7; r >= 8 - h; r--) out[r * 8 + c] = accent; } this.frame = out; this.publish(); this.changed(); }
  private scale(hex: string, amount: number): string { const n = parseInt(hex.slice(1), 16); const c = (s: number) => Math.round(((n >> s) & 255) * amount).toString(16).padStart(2, "0"); return `#${c(16)}${c(8)}${c(0)}`; }
  private history(): void { this.undo.push([...this.frame]); if (this.undo.length > 50) this.undo.shift(); this.redo = []; }
  private publish(): void { const now = performance.now(); if (now - this.lastSentAt < 1000 / MAX_FPS) return; this.lastSentAt = now; this.send?.([...this.frame], this.owner); }
  private changed(): void { this.emit("change", undefined); }
  private save(): void { try { localStorage.setItem(KEY, JSON.stringify({ version: 1, artwork: this.art, animations: this.animations })); } catch { /* optional */ } }
  private load(): void { try { const r = JSON.parse(localStorage.getItem(KEY) ?? "null") as { version?: number; artwork?: PixelArtwork[]; animations?: PixelAnimation[] } | null; if (r?.version === 1) { this.art = (r.artwork ?? []).filter((x) => x.version === 1).map((x) => ({ ...x, pixels: validPixels(x.pixels) })); this.animations = (r.animations ?? []).filter((x) => x.version === 1).map((x) => ({ ...x, frames: x.frames.slice(0, MAX_FRAMES).map((f) => ({ ...f, pixels: validPixels(f.pixels) })) })); } } catch { /* defaults */ } }
}
