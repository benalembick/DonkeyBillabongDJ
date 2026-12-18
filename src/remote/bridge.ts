/** The desktop bridge's `remote` namespace (electron/preload.ts → electron/remote/ipc.ts). Types only. */
import type { Capability, PermissionProfile } from "./protocol";
import type { AudioPerm, AudioSettings } from "./audio";
import type { ClientDiag } from "./diag";

export interface RemoteSettingsDto { enabled: boolean; startOnLaunch: boolean; port: number; iface: string | null; sessionDays: number; protectMaster: boolean; confirmHighImpact: boolean; audio: AudioSettings }
export interface RemoteAddressDto { iface: string; address: string; family: "IPv4" | "IPv6"; private: boolean; virtual: boolean; label: string }
export interface RemoteClientDto { id: string; deviceId: string; name: string; ip: string; rtt: number | null; quality: "good" | "fair" | "poor"; connectedSince: number; layout?: string; diag: { processingMedianMs: number | null; reconnects: number; heartbeatAgeMs: number | null; remote: ClientDiag | null } }
export interface RemoteDeviceDto { id: string; name: string; profile: string; caps: Capability[] | null; createdAt: number; lastSeen: number; expiresAt: number; lastIp: string; userAgent: string; connected: boolean; effectiveCaps: Capability[]; audio: AudioPerm }
export interface RemoteStatusDto {
  enabled: boolean; running: boolean; error: string | null; port: number; suggestedPort: number | null;
  address: RemoteAddressDto | null; url: string | null; addresses: RemoteAddressDto[];
  clients: RemoteClientDto[]; devices: RemoteDeviceDto[];
  pairing: { pin: string; expiresAt: number; url: string; challenge: string } | null;
  approvals: { id: string; name: string; ip: string; createdAt: number }[];
  locked: boolean; settings: RemoteSettingsDto; rendererReady: boolean; hostName: string;
  stats: { messagesIn: number; messagesOut: number; rejected: number; droppedTicks: number; bytesOut: number };
}

export interface RemoteBridge {
  status(): Promise<RemoteStatusDto>;
  meta(): Promise<{ profiles: PermissionProfile[]; capabilities: Capability[] }>;
  enable(on: boolean, patch?: Partial<RemoteSettingsDto>): Promise<RemoteStatusDto>;
  configure(patch: Partial<RemoteSettingsDto>): Promise<RemoteStatusDto>;
  newPairing(profile?: string): Promise<RemoteStatusDto["pairing"]>;
  cancelPairing(): Promise<RemoteStatusDto>;
  /** App version, platform and whole-app CPU use (Electron process metrics). CPU is the whole app, not just streaming. */
  metrics(): Promise<{ appVersion: string; platform: string; cpuPercent: number | null }>;
  /** Open the Remote page in this computer's default browser (the server's own address only). */
  openHere(): Promise<boolean>;
  approve(id: string, approve: boolean, profile?: string): Promise<RemoteStatusDto>;
  setLocked(locked: boolean): Promise<RemoteStatusDto>;
  disconnect(deviceId?: string): Promise<RemoteStatusDto>;
  revoke(deviceId?: string): Promise<RemoteStatusDto>;
  setDevice(id: string, patch: { name?: string; profile?: string; caps?: Capability[] | null; audio?: AudioPerm }): Promise<RemoteStatusDto>;
  publish(m: unknown): void;
  onStatus(cb: (s: RemoteStatusDto) => void): () => void;
  onMessage(cb: (m: unknown) => void): () => void;
}
