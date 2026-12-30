import { Emitter } from "../core/events";
import type { MixRecordingBridge, MixRecordingEntry, MixRecordingStatus } from "./types";

const EMPTY: MixRecordingStatus = { state: "idle", elapsedMs: 0, recordedMs: 0, level: 0, peak: 0, bufferedBytes: 0, droppedSamples: 0, destination: null, availableBytes: null, message: "Ready", currentId: null, recordedFrames: 0, sampleRate: null, contextFrame: null };

/** What a recorder needs from an audio tap: the master tap on the engine, or any extra tap (Performance Keys). */
export interface CaptureSource {
  getStatus(): { sampleRate: number };
  startMasterCapture(listener: (data: Float32Array, firstFrame: number) => void): void;
  pauseMasterCapture(): void;
  resumeMasterCapture(): void;
  stopMasterCapture(): Promise<void>;
}

/** Coordinates the master AudioWorklet tap with bounded, asynchronous desktop file writing. */
export class MasterRecorder extends Emitter<{ change: MixRecordingStatus; history: readonly MixRecordingEntry[] }> {
  private statusValue: MixRecordingStatus = { ...EMPTY };
  private entries: MixRecordingEntry[] = [];
  private startedAt = 0;
  private pausedAt = 0;
  private pausedMs = 0;
  private poll: ReturnType<typeof setInterval> | null = null;
  private writeQueue: { data: ArrayBuffer; frames: number }[] = [];
  private queuedBytes = 0;
  private draining = false;
  private rendererDropped = 0;
  private writerDropped = 0;
  private readonly maxQueuedBytes = 16 * 1024 * 1024;
  private firstFrame: number | null = null;
  /** Audio-clock frame of the first sample written to this recording (null before any audio arrived). */
  firstContextFrame(): number | null { return this.firstFrame; }

  constructor(private audio: CaptureSource, private bridge: MixRecordingBridge | null, private now: () => number = () => performance.now()) {
    super();
    if (bridge) void this.refreshHistory();
  }

  status(): MixRecordingStatus {
    const elapsed = this.startedAt ? Math.max(0, this.now() - this.startedAt) : this.statusValue.elapsedMs;
    const recorded = this.startedAt ? Math.max(0, elapsed - this.pausedMs - (this.pausedAt ? this.now() - this.pausedAt : 0)) : this.statusValue.recordedMs;
    return { ...this.statusValue, elapsedMs: Math.round(elapsed), recordedMs: Math.round(recorded), bufferedBytes: this.queuedBytes };
  }
  history(): readonly MixRecordingEntry[] { return this.entries; }
  private update(patch: Partial<MixRecordingStatus>): void { this.statusValue = { ...this.statusValue, ...patch }; this.emit("change", this.status()); }

  async start(name?: string, tap?: { id: string; label: string; group: string }): Promise<string | null> {
    if (this.statusValue.state !== "idle" && this.statusValue.state !== "failed") return "A mix recording is already active";
    if (!this.bridge) return "DJ mix recording requires the desktop app";
    const sampleRate = this.audio.getStatus().sampleRate;
    if (!(sampleRate > 0)) return "Start the audio engine before recording";
    const cleanName = name?.trim().slice(0, 100) || `DJ Mix ${new Date().toISOString().replace(/[:.]/g, "-")}`;
    try {
      const started = await this.bridge.start({ name: cleanName, sampleRate, channels: 2, ...(tap ? { tap } : {}) });
      this.firstFrame = null; this.startedAt = this.now(); this.pausedAt = 0; this.pausedMs = 0; this.writeQueue = []; this.queuedBytes = 0; this.rendererDropped = 0; this.writerDropped = 0;
      this.update({ ...EMPTY, state: "recording", currentId: started.id, destination: started.destination, availableBytes: started.availableBytes, sampleRate, message: `Recording WAV to ${started.destination}` });
      this.audio.startMasterCapture((data, firstFrame) => this.onAudio(data, firstFrame));
      this.poll = setInterval(() => void this.pollStatus(), 1000);
      return null;
    } catch (error) {
      this.update({ state: "failed", message: `Recording could not start: ${String(error)}` });
      return this.statusValue.message;
    }
  }

  pause(): void {
    if (this.statusValue.state !== "recording") return;
    this.audio.pauseMasterCapture(); this.pausedAt = this.now(); this.update({ state: "paused", level: 0, message: "Recording paused" });
  }
  resume(): void {
    if (this.statusValue.state !== "paused") return;
    this.pausedMs += this.now() - this.pausedAt; this.pausedAt = 0; this.audio.resumeMasterCapture(); this.update({ state: "recording", message: "Recording resumed" });
  }

  async stop(): Promise<MixRecordingEntry | null> {
    const id = this.statusValue.currentId;
    if (!id || !this.bridge || !["recording", "paused"].includes(this.statusValue.state)) return null;
    this.update({ state: "stopping", message: "Finalising recording…" });
    if (this.pausedAt) { this.pausedMs += this.now() - this.pausedAt; this.pausedAt = 0; }
    try {
      await this.audio.stopMasterCapture();
      this.drain();
      while (this.draining || this.writeQueue.length) await new Promise((resolve) => setTimeout(resolve, 10));
      const snapshot = this.status();
      const entry = await this.bridge.stop(id, { durationMs: snapshot.recordedMs, peak: snapshot.peak, droppedSamples: this.rendererDropped });
      if (this.poll) clearInterval(this.poll); this.poll = null;
      this.startedAt = 0; this.pausedMs = 0; this.entries = [entry, ...this.entries.filter((x) => x.id !== entry.id)];
      this.statusValue = { ...EMPTY, elapsedMs: entry.durationMs, recordedMs: entry.durationMs, destination: entry.path, message: `Saved ${entry.name}` };
      this.emit("history", this.entries); this.emit("change", this.status());
      return entry;
    } catch (error) {
      if (this.poll) clearInterval(this.poll); this.poll = null;
      this.startedAt = 0; this.update({ state: "failed", message: `Recording stopped safely, but finalisation failed: ${String(error)}` });
      return null;
    }
  }

  async refreshHistory(): Promise<void> { if (!this.bridge) return; this.entries = await this.bridge.list(); this.emit("history", this.entries); }
  async remove(id: string): Promise<boolean> { if (!this.bridge) return false; const ok = await this.bridge.remove(id); if (ok) await this.refreshHistory(); return ok; }
  reveal(id?: string): Promise<void> { return this.bridge?.reveal(id) ?? Promise.resolve(); }

  /** File-frame and AudioContext-frame mapping for combined semantic timeline sync points. */
  audioClock(): { recordingId: string; fileFrame: number; contextFrame: number | null; sampleRate: number } | null {
    const s = this.statusValue; return s.currentId && s.sampleRate ? { recordingId: s.currentId, fileFrame: s.recordedFrames, contextFrame: s.contextFrame, sampleRate: s.sampleRate } : null;
  }

  private onAudio(float: Float32Array, firstFrame: number): void {
    if (this.firstFrame === null) this.firstFrame = firstFrame;
    const pcm = new Int16Array(float.length); let level = 0;
    for (let i = 0; i < float.length; i++) { const v = Math.max(-1, Math.min(1, float[i])); level = Math.max(level, Math.abs(v)); pcm[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767); }
    const data = pcm.buffer; const frames = pcm.length / 2;
    if (this.queuedBytes + data.byteLength > this.maxQueuedBytes) { this.rendererDropped += frames; this.update({ droppedSamples: this.rendererDropped + this.writerDropped, message: "Recording storage is not keeping up; some samples were dropped" }); return; }
    this.writeQueue.push({ data, frames }); this.queuedBytes += data.byteLength;
    this.update({ level, peak: Math.max(this.statusValue.peak, level), recordedFrames: this.statusValue.recordedFrames + frames, contextFrame: firstFrame + frames }); this.drain();
  }

  private drain(): void {
    if (this.draining || !this.bridge || !this.statusValue.currentId) return;
    this.draining = true;
    try {
      while (this.writeQueue.length) {
        const item = this.writeQueue.shift()!; this.queuedBytes -= item.data.byteLength;
        this.bridge.chunk(this.statusValue.currentId, item.data, item.frames);
      }
    } finally { this.draining = false; }
  }
  private async pollStatus(): Promise<void> {
    const id = this.statusValue.currentId; if (!id || !this.bridge) return;
    try { const s = await this.bridge.status(id); this.writerDropped = s.droppedSamples; this.update({ availableBytes: s.availableBytes, droppedSamples: this.rendererDropped + this.writerDropped, message: s.error ? `Recording file error: ${s.error}` : this.statusValue.message }); }
    catch (error) { this.update({ message: `Recording status unavailable: ${String(error)}` }); }
  }
}
