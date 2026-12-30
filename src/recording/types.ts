export type RecordingState = "idle" | "recording" | "paused" | "stopping" | "failed";

export interface MixRecordingEntry {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  durationMs: number;
  sampleRate: number;
  channels: 2;
  format: "wav";
  bytes: number;
  peak: number;
  droppedSamples: number;
  recovered?: boolean;
  /** Set for Performance Keys tap recordings: which tap this file is. */
  tap?: { id: string; label: string; group: string };
}

export interface MixRecordingStatus {
  state: RecordingState;
  elapsedMs: number;
  recordedMs: number;
  level: number;
  peak: number;
  bufferedBytes: number;
  droppedSamples: number;
  destination: string | null;
  availableBytes: number | null;
  message: string;
  currentId: string | null;
  /** Frames already captured into the recording file timeline (not a UI timer). */
  recordedFrames: number;
  sampleRate: number | null;
  /** Most recent AudioContext frame associated with recordedFrames. */
  contextFrame: number | null;
}

export interface MixRecordingBridge {
  start(config: { name: string; sampleRate: number; channels: 2; /** A tap recording (Performance Keys): several can run at once, grouped by `group`. */ tap?: { id: string; label: string; group: string } }): Promise<{ id: string; path: string; destination: string; availableBytes: number | null }>;
  chunk(id: string, pcm16: ArrayBuffer, frames: number): void;
  status(id: string): Promise<{ bufferedBytes: number; droppedSamples: number; error: string | null; availableBytes: number | null }>;
  stop(id: string, metadata: { durationMs: number; peak: number; droppedSamples: number }): Promise<MixRecordingEntry>;
  list(): Promise<MixRecordingEntry[]>;
  /** The finished WAV file (for hand-off to Production Studio). Only files in the recordings folder. */
  read?(id: string): Promise<ArrayBuffer>;
  remove(id: string): Promise<boolean>;
  reveal(id?: string): Promise<void>;
}
