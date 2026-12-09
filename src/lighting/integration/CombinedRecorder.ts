/**
 * Combined DJ + lighting performance recording (L5 §41–§43).
 *
 * One shared timeline, built ONLY from what already exists:
 *  - Lighting: the L4 semantic recorder (ShowStudio live capture) — looks, scenes, effects, Director / reactive
 *    changes, never raw DMX, output arming, blackout release or safety settings.
 *  - DJ: the integration's confirmed DJ events (hot cues, loops, rolls, stems, sections, loads, starts …) plus
 *    Auto DJ lifecycle changes, timestamped on the session clock.
 *  - Time references: periodic sync points mapping session time ↔ monotonic time ↔ lighting beat ↔ master
 *    deck / tempo ↔ each deck's track position ↔ Auto DJ state (so pauses, transitions, master changes, beat
 *    jumps and loops are visible as discontinuities rather than hidden).
 *
 * L6 can attach the native master WAV saved alongside this semantic timeline. Older L5 sessions retain
 * `audio.kind = "none"` and remain valid.
 */
import { Emitter } from "../../core/events";
import type { DjEvent } from "./triggers";
import type { MixRecordingEntry } from "../../recording/types";
import { MAX_SESSIONS, MAX_SESSION_EVENTS, MAX_SESSION_SYNC, SYNC_EVERY_MS, type CombinedSession, type SessionEvent, type SessionSync } from "./types";

export interface CombinedRecorderDeps {
  dj: {
    on(e: "event", l: (ev: DjEvent) => void): () => void;
    config(): { sessions: CombinedSession[] };
    update(p: { sessions: CombinedSession[] }): void;
    autoDjState(): { status: string; deck: number };
    deckStates(): { ref: string | null; playing: boolean }[];
  };
  shows: {
    readonly recorder: { recording: boolean; position: number; take: { id: string } | null };
    startRecording(mode: "capture"): string | null;
    stopRecording(): string | null;
    saveTake(o?: { name?: string }): string | null;
    discardTake?(): string | null;
    readonly config: { shows: readonly { id: string; recordings?: readonly { id: string }[] }[] };
    load(id: string, o?: { target?: "live" | "preview" }): string | null;
    play(id?: string): string | null;
    pause(): void;
    stop(): void;
    seek(beat: number): void;
    show(id: string | null): { name: string } | null;
  };
  /** Track position (s) per deck, master deck and tempo — optional (sync points carry nulls without them). */
  positions?: () => (number | null)[];
  bpm?: () => number | null;
  master?: () => number | null;
  audioClock?: () => { recordingId: string; fileFrame: number; contextFrame: number | null; sampleRate: number } | null;
  now?: () => number;
  /** Periodic timer (sync points + Auto DJ lifecycle sampling). */
  every?: (fn: () => void, ms: number) => () => void;
}

interface Live {
  id: string;
  name: string;
  createdAt: number;
  start: number;
  events: SessionEvent[];
  sync: SessionSync[];
  pauses: { at: number; until: number | null }[];
  truncated: boolean;
  lighting: boolean;
  lastSync: number;
  lastAuto: string;
}

const realEvery = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};

export class CombinedRecorder extends Emitter<{ change: void }> {
  private live: Live | null = null;
  private offEvent: (() => void) | null = null;
  private offTimer: (() => void) | null = null;
  private now: () => number;
  private message = "";

  constructor(private d: CombinedRecorderDeps) {
    super();
    this.now = d.now ?? (() => performance.now());
  }

  sessions(): readonly CombinedSession[] {
    return this.d.dj.config().sessions;
  }
  session(id: string): CombinedSession | null {
    return this.sessions().find((s) => s.id === id) ?? null;
  }
  recording(): boolean {
    return !!this.live;
  }
  paused(): boolean {
    const p = this.live?.pauses.at(-1);
    return !!p && p.until === null;
  }
  elapsedMs(): number {
    return this.live ? this.now() - this.live.start : 0;
  }
  eventCount(): number {
    return this.live?.events.length ?? 0;
  }
  status(): string {
    return this.message;
  }
  private say(m: string): string {
    this.message = m;
    this.emit("change", undefined);
    return m;
  }

  /**
   * Start a combined recording. The lighting part uses the existing semantic recorder (live capture); if that
   * recorder is busy, the session records the DJ timeline only and says so. Never arms output.
   */
  start(name?: string): string | null {
    if (this.live) return this.say("Already recording a combined performance");
    if (this.sessions().length >= MAX_SESSIONS) return this.say(`At most ${MAX_SESSIONS} combined recordings — delete one first`);
    const busy = this.d.shows.recorder.recording;
    const why = busy ? "busy" : this.d.shows.startRecording("capture");
    const t = this.now();
    const stamp = new Date();
    this.live = {
      id: `perf-${stamp.getTime().toString(36)}`,
      name: name?.trim().slice(0, 80) || `Performance ${stamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      createdAt: stamp.getTime(),
      start: t,
      events: [],
      sync: [],
      pauses: [],
      truncated: false,
      lighting: !why,
      lastSync: -Infinity,
      lastAuto: this.d.dj.autoDjState().status,
    };
    this.offEvent = this.d.dj.on("event", (e) => this.onEvent(e));
    this.offTimer = (this.d.every ?? realEvery)(() => this.sample(), 250);
    this.sample(true);
    return this.say(this.live.lighting ? "Recording DJ events and lighting actions on one timeline" : "Recording DJ events only — the lighting recorder is already in use");
  }

  /** Pause: DJ events stop being recorded; the gap is kept in the session (the lighting take keeps its own clock). */
  pause(): void {
    if (!this.live || this.paused()) return;
    this.live.pauses.push({ at: this.elapsedMs(), until: null });
    this.say("Combined recording paused");
  }
  resume(): void {
    const p = this.live?.pauses.at(-1);
    if (!p || p.until !== null) return;
    p.until = this.elapsedMs();
    this.sample(true);
    this.say("Combined recording resumed");
  }

  /** Stop and keep the session (the lighting take is saved as a Recorded performance show). */
  stop(audio?: MixRecordingEntry | null): string | null {
    const l = this.live;
    if (!l) return null;
    this.sample(true);
    this.offEvent?.();
    this.offTimer?.();
    this.offEvent = this.offTimer = null;
    const p = l.pauses.at(-1);
    if (p && p.until === null) p.until = this.elapsedMs();
    let lightingShowId: string | null = null;
    if (l.lighting && this.d.shows.recorder.recording) {
      this.d.shows.stopRecording();
      const take = this.d.shows.recorder.take;
      if (take && !this.d.shows.saveTake({ name: l.name })) lightingShowId = this.d.shows.config.shows.find((s) => s.recordings?.some((r) => r.id === take.id))?.id ?? null;
    }
    const session: CombinedSession = { id: l.id, name: l.name, createdAt: l.createdAt, durationMs: Math.round(this.elapsedMs()), audio: audio ? { kind: "file", name: audio.name, path: audio.path, recordingId: audio.id, offsetMs: 0 } : { kind: "none" }, lightingShowId, events: l.events, sync: l.sync, pauses: l.pauses, truncated: l.truncated, resolutionMs: 25 };
    this.live = null;
    this.d.dj.update({ sessions: [session, ...this.sessions()].slice(0, MAX_SESSIONS) });
    this.say(`Saved "${session.name}" — ${session.events.length} DJ event(s)${audio ? ", master WAV" : ""}${lightingShowId ? ", lighting take in Recorded performances" : ""}`);
    return null;
  }

  remove(id: string): void {
    this.d.dj.update({ sessions: this.sessions().filter((s) => s.id !== id) });
    this.say("Combined recording deleted (its lighting show, if any, is kept)");
  }
  rename(id: string, name: string): void {
    this.d.dj.update({ sessions: this.sessions().map((s) => (s.id === id ? { ...s, name: name.trim().slice(0, 80) || s.name } : s)) });
  }

  /**
   * Replay: the session's lighting take runs in the ISOLATED lighting preview (never the live output; nothing is
   * armed; blackout / arming / safety settings were never recorded). Seek / pause / resume use the show transport.
   */
  replay(id: string): string | null {
    const s = this.session(id);
    if (!s) return this.say("That recording no longer exists");
    if (!s.lightingShowId || !this.d.shows.show(s.lightingShowId)) return this.say("This recording has no lighting take to replay (its DJ timeline can still be reviewed)");
    const why = this.d.shows.load(s.lightingShowId, { target: "preview" }) ?? this.d.shows.play(s.lightingShowId);
    return why ?? this.say(`Replaying "${s.name}" in the lighting PREVIEW — the live output is untouched`);
  }
  pauseReplay(): void { this.d.shows.pause(); this.say("Performance replay paused"); }
  stopReplay(): void { this.d.shows.stop(); this.say("Performance replay stopped; isolated preview released"); }
  seekReplay(id: string, atMs: number): void {
    const s = this.session(id); if (!s?.lightingShowId) return;
    const point = CombinedRecorder.syncAt(s, Math.max(0, atMs));
    if (point?.beat !== null && point?.beat !== undefined) this.d.shows.seek(point.beat);
  }

  /** The session's DJ events between two times (ms) — for the timeline inspector. */
  static eventsBetween(s: CombinedSession, from: number, to: number): SessionEvent[] {
    return s.events.filter((e) => e.at >= from && e.at < to);
  }

  /** Sync point nearest to session time `at` (binary search). */
  static syncAt(s: CombinedSession, at: number): SessionSync | null {
    const a = s.sync;
    if (!a.length) return null;
    let lo = 0;
    let hi = a.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid].at <= at) lo = mid;
      else hi = mid - 1;
    }
    return a[lo];
  }

  dispose(): void {
    this.offEvent?.();
    this.offTimer?.();
  }

  // ───────────── capture ─────────────

  private beat(): number | null {
    const l = this.live;
    return l?.lighting && this.d.shows.recorder.recording ? Math.round(this.d.shows.recorder.position * 1000) / 1000 : null;
  }

  private push(e: Omit<SessionEvent, "at" | "beat">): void {
    const l = this.live;
    if (!l || this.paused()) return;
    if (l.events.length >= MAX_SESSION_EVENTS) {
      l.truncated = true;
      return;
    }
    l.events.push({ at: Math.round(this.elapsedMs()), beat: this.beat(), ...e });
  }

  private onEvent(e: DjEvent): void {
    this.push({ kind: e.event, deck: e.deck, ref: e.ref, ...(e.detail || e.section || e.cue !== undefined || e.stem !== undefined ? { detail: e.detail ?? e.section ?? (e.cue !== undefined ? `cue ${e.cue + 1}` : `stem ${(e.stem ?? 0) + 1}`) } : {}) });
  }

  private sample(force = false): void {
    const l = this.live;
    if (!l) return;
    const a = this.d.dj.autoDjState();
    if (a.status !== l.lastAuto) {
      this.push({ kind: `autodj.${a.status.toLowerCase()}`, deck: a.deck, ref: this.d.dj.deckStates()[a.deck]?.ref ?? null, detail: `from ${l.lastAuto.toLowerCase()}` });
      l.lastAuto = a.status;
      force = true;
    }
    const t = this.elapsedMs();
    if (!force && t - l.lastSync < SYNC_EVERY_MS) return;
    if (l.sync.length >= MAX_SESSION_SYNC) return;
    l.lastSync = t;
    const pos = this.d.positions?.() ?? [];
    const decks = this.d.dj.deckStates().map((d, i) => [d.ref, pos[i] ?? null, d.playing] as [string | null, number | null, boolean]);
    const audio = this.d.audioClock?.() ?? null;
    l.sync.push({ at: Math.round(t), mono: Math.round(this.now()), beat: this.beat(), master: this.d.master ? this.d.master() : a.status === "OFF" ? null : a.deck, bpm: this.d.bpm?.() ?? null, decks, autoDj: a.status, ...(audio ? { audio } : {}) });
    this.emit("change", undefined);
  }
}
