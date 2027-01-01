/** What the preload exposes to the app's own window. Every call answers with the latest status. */
import type { WallStatus } from "./protocol";

export interface ScreenWallBridge {
  status(): Promise<WallStatus>;
  start(): Promise<WallStatus>;
  stop(): Promise<WallStatus>;
  configure(patch: { port?: number; iface?: string | null }): Promise<WallStatus>;
  setLocked(locked: boolean): Promise<WallStatus>;
  newCode(): Promise<WallStatus>;
  disconnect(deviceId: string): Promise<WallStatus>;
  remove(deviceId: string): Promise<WallStatus>;
  rename(deviceId: string, name: string): Promise<WallStatus>;
  identify(deviceId?: string): Promise<WallStatus>;
  simulate(kind: "phone" | "tablet" | "laptop" | "tv"): Promise<WallStatus>;
  clearSimulated(): Promise<WallStatus>;
  openHere(): Promise<WallStatus>;
  onStatus(cb: (s: WallStatus) => void): () => void;
}
