/**
 * Embedded adapter: authoritative DJEngine -> ConsoleView. It owns nothing but a view cache.
 *
 *  - Only listens to the engine while the console is visible (`setVisible(true)` subscribes and hydrates immediately; `false` unsubscribes).
 *  - Engine state events are coalesced (at most one rebuild per MIN_INTERVAL_MS); `rev` increases only if something visible changed.
 *  - Playhead values are NOT part of the view: `clock()` reads them on demand for the one component that shows time.
 *  - It never starts analysis, never sends a command, never creates a deck or an audio node.
 */
import type { EngineState } from "../../core/engine/DJEngine";
import { buildConsoleView, viewSignature } from "./consoleView";
import type { ConsoleClock, ConsoleView } from "./consoleContract";

export interface ConsoleEngine {
  getState(): EngineState;
  on(event: "state", cb: (s: EngineState) => void): () => void;
  getPosition(deck: number): number;
  getBpm(deck: number): number | null;
  channelRouting(deck: number): { outputGain: number };
}
export interface ConsoleStoreDeps {
  engine: ConsoleEngine;
  deckMode: () => 2 | 4;
  masterGain: (e: EngineState) => number;
  /** Optional existing post-fader channel peak (audio.getLevels().channels[i]); enables fading-tail detection on stopped decks. */
  levelOf?: (deck: number) => number | null;
  /** Optional: called when the deck mode (2/4) changes, so the view re-reads it. Returns an unsubscribe. */
  watchDeckMode?: (cb: () => void) => () => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}
export const MIN_INTERVAL_MS = 100;
/** While visible and some loaded deck is not playing, re-read at this interval: a seek of a stopped deck, or a fading effect tail, changes no engine state. */
export const RECHECK_MS = 500;

export class ConsoleStore {
  private view: ConsoleView;
  private sig = "";
  private rev = 0;
  private visible = false;
  private off: (() => void) | null = null;
  private offMode: (() => void) | null = null;
  private timer: unknown = null;
  private lastBuild = -Infinity;
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  /** Test hooks. */
  builds = 0;

  constructor(private readonly d: ConsoleStoreDeps) {
    this.now = d.now ?? (() => Date.now());
    this.view = this.build();
  }

  getView = (): ConsoleView => this.view;
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  listenerCount(): number { return this.listeners.size; }
  engineSubscribed(): boolean { return this.off !== null; }
  isVisible(): boolean { return this.visible; }

  /** Show (subscribe + hydrate now) or hide (unsubscribe; the cached view is not updated while hidden and is rebuilt on the next show). */
  setVisible(v: boolean): void {
    if (v === this.visible) return;
    this.visible = v;
    if (v) {
      this.off?.(); this.off = this.d.engine.on("state", () => this.schedule());
      this.offMode?.(); this.offMode = this.d.watchDeckMode?.(() => this.schedule()) ?? null;
      this.refresh(true);
    } else {
      this.off?.(); this.off = null; this.offMode?.(); this.offMode = null;
      if (this.timer !== null) { (this.d.clearTimer ?? clearTimeout)(this.timer as never); this.timer = null; }
    }
  }

  /** Playheads, read on demand by the visible time cell only. */
  clock(): ConsoleClock {
    const e = this.d.engine, n = this.view.deckCount;
    const decks: ConsoleClock["decks"] = [];
    for (let i = 0; i < n; i++) { let pos = 0; try { pos = e.getPosition(i); } catch { pos = 0; } decks.push({ i, pos: Number.isFinite(pos) ? pos : 0 }); }
    return { at: this.now(), decks };
  }

  dispose(): void { this.setVisible(false); this.listeners.clear(); }

  private schedule(): void {
    if (!this.visible || this.timer !== null) return;
    const wait = Math.max(0, MIN_INTERVAL_MS - (this.now() - this.lastBuild));
    this.timer = (this.d.setTimer ?? ((f, ms) => setTimeout(f, ms)))(() => { this.timer = null; if (this.visible) this.refresh(false); }, wait);
  }

  private build(): ConsoleView {
    const e = this.d.engine, s = e.getState();
    this.builds++;
    return buildConsoleView({
      engine: s, deckMode: this.d.deckMode(), masterGain: this.d.masterGain(s),
      routingGain: (i) => e.channelRouting(i).outputGain, bpmOf: (i) => e.getBpm(i), posOf: (i) => e.getPosition(i), levelOf: this.d.levelOf,
      rev: this.rev, at: this.now(),
    });
  }

  private refresh(force: boolean): void {
    this.lastBuild = this.now();
    const next = this.build();
    const sig = viewSignature(next);
    if (!force && sig === this.sig) { this.afterRefresh(); return; }
    if (sig !== this.sig) this.rev++;
    this.sig = sig;
    this.view = { ...next, rev: this.rev };
    this.afterRefresh();
    for (const l of [...this.listeners]) { try { l(); } catch { /* a UI listener must never break the store */ } }
  }

  /**
   * Seeking a stopped deck and a fading effect tail change no engine state, so the view could go stale ("paused" after a seek back to the
   * start, "tail" after the tail died). While visible and any loaded deck is not playing, re-read twice a second. Playing decks need no
   * polling: starting, stopping and the end of a track all emit engine events.
   */
  private afterRefresh(): void {
    if (!this.visible || this.timer !== null) return;
    if (!this.view.decks.some((d) => d.phase === "ready" || d.phase === "paused" || d.phase === "ended" || d.air === "tail")) return;
    this.timer = (this.d.setTimer ?? ((f, ms) => setTimeout(f, ms)))(() => { this.timer = null; if (this.visible) this.refresh(false); }, RECHECK_MS);
  }
}
