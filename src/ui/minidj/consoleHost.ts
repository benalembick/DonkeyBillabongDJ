/**
 * Mini DJ Console host: everything the console UI needs from "the app", behind one interface.
 *  - EmbeddedHost (embeddedHost.ts) implements it directly over the in-process app (main window).
 *  - RemoteHost (remoteHost.ts) implements it over a MessagePort for the detached console window; ConsoleBridge (consoleBridge.ts, main
 *    window) serves that port by calling the EmbeddedHost. The main window stays the only owner of the DJ engine, MIDI and playback state.
 * Contains only serialisable data and plain functions, so it can cross the port.
 */
import { createContext, useContext } from "react";
import type { ConsoleClock, ConsoleView } from "./consoleContract";

export interface Store<T> { get(): T; subscribe(l: () => void): () => void }
export interface WaveInfo { key: string; peaks: ArrayLike<number> | null; duration: number; pos: number; cue: number; bpm: number | null; firstBeat: number | null; ready: boolean }
export interface AutoDjInfo { status: string; current: string | null; next: string | null; nextSeconds: number | null }
export interface AccentParam { id: string; label: string; min: number; max: number; step: number; value: number }
export interface VdjInfo {
  blackout: boolean; lifecycle: string; fps: number; presetId: string | null; variationId: string | null; paletteId: string;
  palettes: { id: string; name: string; swatch: string[] }[];
  looks: { id: string; label: string; restricted: boolean }[];
  camera: { mode: number; modes: string[]; override: boolean; label: string } | null;
  accents: AccentParam[];
}
export interface TrackHit { ref: string; title: string; artist: string | null }
export interface Result { ok: boolean; reason?: string; overridable?: boolean }
export interface ConsoleHost {
  kind: "embedded" | "detached";
  /** Command-bus action (validated again by the bridge). */
  send(action: string, value: number): void;
  view: Store<ConsoleView> & { setVisible(v: boolean): void; clock(): ConsoleClock };
  levels(): { channels: number[]; master: number } | null;
  wave(deck: number): WaveInfo | null;
  autoDj: Store<AutoDjInfo> & { pause(): void; resume(): void; skip(): void };
  vdj: Store<VdjInfo> & {
    blackout(): void; restore(): Promise<Result>; selectLook(id: string): Promise<Result>; setPalette(id: string): void; cameraReset(): void;
    setParam(id: string, v: number): void; cameraNudge(d: { az?: number; el?: number; px?: number; py?: number; zoom?: number }): void;
  };
  library: { search(q: string): Promise<TrackHit[]>; load(deck: number, ref: string, confirmed: boolean): Promise<Result> };
  /** Detached only: preview frames and window actions. */
  preview?: { subscribe(l: (f: PreviewFrame) => void): () => void; configure(c: PreviewConfig): void };
  window?: { dock(): void; setAlwaysOnTop(on: boolean): void };
}
export interface PreviewFrame { bitmap: ImageBitmap | null; black: boolean; at: number }
export interface PreviewConfig { on: boolean; fps: number; width: number }

export const ConsoleHostContext = createContext<ConsoleHost | null>(null);
export function useConsoleHost(): ConsoleHost {
  const h = useContext(ConsoleHostContext);
  if (!h) throw new Error("ConsoleHostContext missing");
  return h;
}
export const useConsoleSend = () => useConsoleHost().send;

/** Allowed console command actions (the bridge applies the same rule on receipt). */
export const CONSOLE_ACTION_RE = /^(deck[1-4]\.(play|cue|sync|seek)|mixer\.(channel[1-4]\.volume|crossfader|crossfader\.center))$/;
