/**
 * Performance Keys audio recording (WP11). One or several taps of the Keys graph are written as WAV files by the existing
 * recording writer (bounded queue, partial-file recovery), at the same time, under one session. Nothing records until the
 * user starts it. The master DJ mix recorder is unchanged: the Keys feed the master, so a master recording already includes
 * them; these taps are for recording the Keys on their own, or in parts (wet/dry, per source).
 */
import { Emitter } from "../../core/events";
import { MasterRecorder } from "../../recording/MasterRecorder";
import type { MixRecordingBridge, MixRecordingEntry } from "../../recording/types";
import { KEYS_TAPS, type KeysTap, type KeysTapId } from "../audio/PerformanceSound";
import type { AudioFileRef, AudioSession } from "./recorder";
import type { TapCapture, TapCaptureFactory } from "./tapCapture";

export interface TapSound { tapContext(): BaseAudioContext | null; tapNode(id: KeysTapId): AudioNode | null; prepare(): Promise<void>; graphGen: number }
export interface AudioRecState { state: "idle" | "starting" | "recording" | "stopping"; taps: { id: KeysTapId; label: string; level: number; peak: number; droppedSamples: number; bytesQueued: number }[]; elapsedMs: number; message: string; session: string | null }
const MAX_TAPS = 6;

interface Running { tap: KeysTap; cap: TapCapture; rec: MasterRecorder }

export class KeysAudioRecorder extends Emitter<{ change: AudioRecState }> {
  private running: Running[] = [];
  private st: AudioRecState = { state: "idle", taps: [], elapsedMs: 0, message: "Not recording audio", session: null };
  private sessionId = ""; private t0 = 0; private gen = 0; private takeCtx: number | null = null;
  private warnings: string[] = []; private poll: ReturnType<typeof setInterval> | null = null; private sampleRate = 48000;
  /** The last finished session (kept so the UI can attach it to the take). */
  last: AudioSession | null = null;

  constructor(private readonly sound: TapSound, private readonly bridge: MixRecordingBridge | null, private readonly factory: TapCaptureFactory, private readonly now: () => number = () => Date.now(), private readonly makeRecorder: (c: TapCapture, b: MixRecordingBridge) => MasterRecorder = (c, b) => new MasterRecorder(c, b)) { super(); }

  static taps(): readonly KeysTap[] { return KEYS_TAPS; }
  state(): AudioRecState { return { ...this.st, elapsedMs: this.st.state === "recording" ? this.now() - this.t0 : this.st.elapsedMs }; }
  isRecording(): boolean { return this.st.state === "recording"; }
  available(): string | null { return this.bridge ? null : "Audio recording needs the desktop app."; }
  private set(p: Partial<AudioRecState>): void { this.st = { ...this.st, ...p }; this.emit("change", this.state()); }

  /** Begin recording the chosen taps together. Returns an error message, or null on success. */
  async start(ids: KeysTapId[], name: string): Promise<string | null> {
    if (this.st.state !== "idle") return "Audio is already recording.";
    const bridge = this.bridge; if (!bridge) return "Audio recording needs the desktop app.";
    const want = [...new Set(ids)].filter((id) => KEYS_TAPS.some((t) => t.id === id)).slice(0, MAX_TAPS);
    if (!want.length) return "Choose at least one audio source to record.";
    this.set({ state: "starting", message: "Starting…" }); this.warnings = [];
    try { await this.sound.prepare(); } catch { /* reported below */ }
    const ctx = this.sound.tapContext(); if (!ctx) { this.set({ state: "idle", message: "The Keys sound isn't ready yet. Play a note, then try again." }); return this.st.message; }
    this.sampleRate = ctx.sampleRate; this.gen = this.sound.graphGen;
    const made: Running[] = [];
    for (const id of want) {
      const tap = KEYS_TAPS.find((t) => t.id === id)!, node = this.sound.tapNode(id);
      if (!node) { this.warnings.push(`${tap.label}: not available right now, so it was not recorded.`); continue; }
      const cap = this.factory(ctx, node); if (!cap) { this.warnings.push(`${tap.label}: the recording tap could not be created.`); continue; }
      made.push({ tap, cap, rec: this.makeRecorder(cap, bridge) });
    }
    if (!made.length) { this.set({ state: "idle", message: this.warnings[0] ?? "Nothing could be recorded." }); return this.st.message; }
    this.sessionId = `kaudio.${this.now().toString(36)}`;
    const base = name.trim().slice(0, 60) || "Performance Keys";
    // Open every file first, then start every tap in one go, so they begin within one audio block of each other.
    const results = await Promise.all(made.map((m) => m.rec.start(`${base} · ${m.tap.label}`, { id: m.tap.id, label: m.tap.label, group: this.sessionId })));
    const failed = results.map((r, i) => (r ? i : -1)).filter((i) => i >= 0);
    if (failed.length) {
      for (const i of failed) this.warnings.push(`${made[i]!.tap.label}: ${results[i]}`);
      await Promise.all(made.filter((_, i) => !failed.includes(i)).map((m) => m.rec.stop().catch(() => null)));
      for (const m of made) m.cap.dispose();
      this.set({ state: "idle", message: `Could not start: ${results[failed[0]!]}` }); return this.st.message;
    }
    this.running = made; this.t0 = this.now(); this.takeCtx = null;
    this.poll = setInterval(() => this.tick(), 250);
    this.set({ state: "recording", session: this.sessionId, message: `Recording ${made.length} audio ${made.length === 1 ? "source" : "sources"}`, taps: made.map((m) => ({ id: m.tap.id, label: m.tap.label, level: 0, peak: 0, droppedSamples: 0, bytesQueued: 0 })) });
    return null;
  }

  /** Call when the take starts (right after `start`): remembers the audio-clock time of the take's beat 0. */
  markTake(): void { const ctx = this.sound.tapContext(); if (ctx && this.running.length) this.takeCtx = ctx.currentTime; }

  private tick(): void {
    if (this.sound.graphGen !== this.gen && !this.warnings.includes(GRAPH_WARN)) this.warnings.push(GRAPH_WARN);
    this.set({ taps: this.running.map((r) => { const s = r.rec.status(); return { id: r.tap.id, label: r.tap.label, level: s.level, peak: s.peak, droppedSamples: s.droppedSamples, bytesQueued: s.bufferedBytes }; }) });
  }

  async stop(): Promise<AudioSession | null> {
    if (this.st.state !== "recording") return null;
    this.set({ state: "stopping", message: "Finishing the files…" });
    if (this.poll) { clearInterval(this.poll); this.poll = null; }
    const running = this.running; this.running = [];
    const firsts = running.map((r) => r.rec.firstContextFrame());
    const entries: (MixRecordingEntry | null)[] = await Promise.all(running.map((r) => r.rec.stop().catch(() => null)));
    const files: AudioFileRef[] = [];
    running.forEach((r, i) => {
      const e = entries[i]; r.cap.dispose();
      if (!e) { this.warnings.push(`${r.tap.label}: the file could not be finished.`); return; }
      files.push({ tap: r.tap.id, label: r.tap.label, includes: r.tap.includes, wet: r.tap.wet, fader: r.tap.fader, recordingId: e.id, path: e.path, startFrame: firsts[i] ?? null, frames: Math.round((e.durationMs / 1000) * e.sampleRate), durationMs: e.durationMs, peak: e.peak, droppedSamples: e.droppedSamples });
      if (e.droppedSamples > 0) this.warnings.push(`${r.tap.label}: ${e.droppedSamples} samples were dropped because storage couldn't keep up.`);
    });
    const starts = files.map((f) => f.startFrame).filter((x): x is number => x !== null);
    // Seconds into the earliest file at which the take's beat 0 falls. Without a take mark the audio and take are unlinked: 0.
    const lead = this.takeCtx !== null && starts.length ? this.takeCtx - Math.min(...starts) / this.sampleRate : 0;
    if (this.takeCtx === null) this.warnings.push("No take was recorded with this audio, so there is no shared start point to align MIDI to.");
    const session: AudioSession = { id: this.sessionId, sampleRate: this.sampleRate, startedAt: this.t0, takeLeadSec: Math.round(lead * 10000) / 10000, files, warnings: [...this.warnings] };
    this.last = session;
    this.set({ state: "idle", taps: [], session: null, elapsedMs: this.now() - this.t0, message: files.length ? `Saved ${files.length} audio ${files.length === 1 ? "file" : "files"}` : "No audio was saved" });
    return session;
  }
}
const GRAPH_WARN = "The Keys sound was rebuilt during the recording (audio engine restart), so some tracks may go silent after that point.";

/** Seconds a tap's audio starts after the session's earliest audio (for placing several files so they line up). */
export function fileOffsetsSec(s: AudioSession): Map<string, number> {
  const starts = s.files.map((f) => f.startFrame).filter((x): x is number => x !== null); const min = starts.length ? Math.min(...starts) : 0;
  return new Map(s.files.map((f) => [f.recordingId, f.startFrame === null ? 0 : (f.startFrame - min) / s.sampleRate]));
}
