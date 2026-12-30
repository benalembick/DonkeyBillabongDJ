/** Runs the live show between frames: scene launches on the beat, transitions, music signals and automatic mode. */
import { Director, type EffectProposal } from "./director";
import type { MappingProject, Scene, ShowSettings } from "./model";
import { clockAt, followSignals, ZERO_SIGNALS, type Clock, type MusicInput, type Signals } from "./music";
import { applyScene, beatsUntil, due, mix } from "./scenes";
import type { MappingStore } from "./store";

export interface Transition { from: MappingProject; kind: ShowSettings["transition"]; k: number }
export interface RunnerStatus {
  clock: Clock; pending: string | null; pendingBeats: number; active: string | null; auto: boolean; heldBars: number; lastAuto: string; energy: number; transitioning: boolean;
}

export class ShowRunner {
  signals: Signals = ZERO_SIGNALS;
  clock: Clock = clockAt({ beat: null, bpm: null }, 0, 0);
  private director: Director;
  private pending: { sceneId: string; at: number } | null = null;
  private active: string | null = null;
  private trans: { from: MappingProject; kind: ShowSettings["transition"]; seconds: number; t: number } | null = null;
  private auto = false;
  private lastAuto = "";
  private seen: MappingProject | null = null;
  private seconds = 0;

  constructor(private store: MappingStore, random: () => number = Math.random) { this.director = new Director(random); }

  status(): RunnerStatus {
    const q = this.store.getState().project.show.quantise;
    return { clock: this.clock, pending: this.pending?.sceneId ?? null, pendingBeats: this.pending ? beatsUntil(q, this.clock) : 0, active: this.active, auto: this.auto, heldBars: this.director.heldFor(this.clock.bar), lastAuto: this.lastAuto, energy: this.director.smoothedEnergy, transitioning: !!this.trans };
  }
  /** Manual launch: waits for the chosen boundary and holds automatic mode off for a while. */
  launch(sceneId: string, immediate = false): void {
    this.intervene();
    this.pending = { sceneId, at: this.clock.beat };
    if (immediate || !this.clock.synced || this.store.getState().project.show.quantise === "off") this.fire();
  }
  cancel(): void { this.pending = null; }
  /** A manual change outside this class (a clip launched, a slider moved): automatic mode steps back. */
  intervene(): void { this.director.hold(this.clock.bar, this.store.getState().project.show.auto.holdBars); }
  /** Apply a manual content change with the current transition. */
  perform(change: (p: MappingProject) => MappingProject): void { this.intervene(); this.change(change); }
  setAuto(on: boolean): void {
    if (on === this.auto) return;
    this.auto = on; this.lastAuto = "";
    if (on) { this.director.reset(); this.store.checkpoint(); this.store.notify("Automatic visuals on. Undo returns to how things looked before."); }
  }
  resumeAuto(): void { this.director.resume(); }

  private change(fn: (p: MappingProject) => MappingProject): void {
    const from = this.store.getState().project; const show = from.show;
    this.store.perform(fn); this.seen = this.store.getState().project;
    if (this.seen !== from && show.transition !== "cut") this.trans = { from, kind: show.transition, seconds: show.seconds, t: 0 };
  }
  private fire(): void {
    const p = this.pending; this.pending = null; if (!p) return;
    const scene: Scene | undefined = this.store.getState().project.scenes.find((s) => s.id === p.sceneId);
    if (!scene) return;
    this.change((x) => applyScene(x, scene)); this.active = scene.id;
  }
  private applyEffects(e: EffectProposal): void {
    const by = new Map(e.changes.flatMap((c) => c.ids.map((id) => [id, c] as const)));
    this.change((p) => ({ ...p, surfaces: p.surfaces.map((s) => { const c = by.get(s.id); return c && !s.locked ? { ...s, source: { ...s.source, type: "effect", effect: c.effect, palette: c.palette } } : s; }) }));
    this.active = null;
  }

  tick(music: MusicInput & { phraseAnchorBeat?: number }, dt: number): Transition | null {
    this.seconds += dt;
    const state = this.store.getState(); const show = state.project.show;
    this.clock = clockAt(music, this.clock.beat, dt, music.phraseAnchorBeat ?? 0);
    this.signals = followSignals(this.signals, music, this.clock, dt, show.sensitivity, show.smoothing);
    // Edits made anywhere else (the editor, undo, opening a project) also count as the operator taking over.
    if (this.seen && this.seen !== state.project) { if (this.seen.id !== state.project.id) { this.pending = null; this.active = null; this.trans = null; this.director.reset(); this.auto = false; this.lastAuto = ""; } else if (this.auto) this.intervene(); } // another project never starts in auto
    this.seen = state.project;
    if (this.pending && due(show.quantise, this.pending.at, this.clock)) this.fire();
    if (this.auto && !this.pending && !state.frozen && !state.blackout) {
      const out = this.director.update(this.store.getState().project, show, music, this.clock, this.seconds, dt);
      if (out) {
        this.lastAuto = out.label;
        if (out.kind === "scene") { const s = this.store.getState().project.scenes.find((x) => x.id === out.sceneId); if (s) { this.change((p) => applyScene(p, s)); this.active = s.id; } }
        else this.applyEffects(out);
      }
    }
    if (!this.trans) return null;
    this.trans.t += dt;
    const k = this.trans.t / this.trans.seconds;
    if (k >= 1) { this.trans = null; return null; }
    return { from: this.trans.from, kind: this.trans.kind, k };
  }
}
/** Composite the outgoing and incoming pictures (both opaque, on black) into `out`. */
export function composite(out: CanvasRenderingContext2D, w: number, h: number, prev: CanvasImageSource, next: CanvasImageSource, kind: ShowSettings["transition"], k: number): void {
  const m = mix(kind, k);
  out.fillStyle = "#000"; out.fillRect(0, 0, w, h);
  if (m.prev > 0) { out.globalAlpha = m.prev; out.drawImage(prev, 0, 0, w, h); }
  if (m.next > 0) {
    out.globalAlpha = m.next;
    if (kind === "wipe") { out.save(); out.beginPath(); out.rect(0, 0, w * m.wipe, h); out.clip(); out.drawImage(next, 0, 0, w, h); out.restore(); }
    else out.drawImage(next, 0, 0, w, h);
  }
  out.globalAlpha = 1;
}
let shared: ShowRunner | null = null;
export const showRunner = (store: MappingStore): ShowRunner => (shared ??= new ShowRunner(store));
