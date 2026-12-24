/** Types for the `distributed` namespace of the desktop bridge (electron/preload.ts → electron/distributed/ipc.ts). Types only. */
import type { ConnectionState, TopicUpdate } from "./service";
import type { OperatingMode } from "./mode";
import type { Role, WireError } from "./contracts";
import type { Compat } from "./discovery";

export interface DistSettingsDto { mode: OperatingMode; sessionName: string; port: number; iface: string | null; askAtStartup: boolean; sessionDays: number; importFolder: string; audioMonitoring: boolean; remoteControllers: boolean }
export interface ImportStageConfig { destinations: { id: string; label: string }[]; maxBytes: number; chunkBytes: number; extensions: readonly string[] }
export interface DistAddressDto { iface: string; address: string; label: string; virtual: boolean }
export interface DistClientDto { connId: string; deviceId: string; name: string; role: Role; ip: string; since: number }
export interface DistDeviceDto { id: string; name: string; role: Role; createdAt: number; lastSeen: number; expiresAt: number; lastIp: string; os: string; appVersion: string; connected: boolean }
export interface DistPendingDto { id: string; name: string; ip: string; os: string; appVersion: string; createdAt: number; role: Role }
export interface DistDiscoveredDto { id: string; session: string; device: string; os: string; appVersion: string; protoMin: number; protoMax: number; address: string; port: number; compat: Compat; compatNote: string; fp: string; trusted: boolean }
export interface DistTrustedHostDto { hostId: string; name: string; device: string; os: string; endpoint: { host: string; port: number }; role: Role; pairedAt: number; expiresAt: number; remembered: boolean; fingerprintShort: string }
export interface DistPairingStageDto { stage: "probing" | "awaiting-approval" | "failed" | "done"; host: string; fingerprintShort: string | null; message: string | null }

export interface DistStatusDto {
  settings: DistSettingsDto;
  secureStorage: boolean;
  interfaces: DistAddressDto[];
  host: {
    running: boolean; error: string | null; address: { host: string; port: number } | null; advertising: boolean;
    fingerprintShort: string; keyProtected: boolean;
    pairing: { pin: string; expiresAt: number; role: Role } | null;
    pending: DistPendingDto[]; clients: DistClientDto[]; devices: DistDeviceDto[];
    counters: { rejected: number; upgrades: number; pairRequests: number; clients: number };
  };
  remote: {
    phase: "idle" | "connecting" | "live" | "resyncing" | "retrying" | "revoked" | "incompatible" | "stopped";
    attempt: number; nextRetryMs: number | null; lastError: string | null; connection: ConnectionState;
    host: DistTrustedHostDto | null;
    negotiated: { protocol: number; role: Role; hostName: string; hostPlatform: string; hostVersion: string; ops: number; topics: string[] } | null;
    pairing: DistPairingStageDto | null;
  };
  discovered: DistDiscoveredDto[];
  trusted: DistTrustedHostDto[];
  hostName: string; platform: string; appVersion: string;
}

export interface DistProbeDto { id: string; session: string; device: string; os: string; appVersion: string; protoMin: number; protoMax: number; fingerprintShort: string; compat: Compat; compatNote: string; pairing: boolean; address: { host: string; port: number } }

/** A connection from a Desktop Remote, relayed by main to the renderer where the engine and stores live. */
export type HostRelayEvent =
  | { t: "open"; connId: string; session: { id: string; name: string; role: Role; kind: "desktop"; caps: string[] } }
  | { t: "frame"; connId: string; text: string }
  | { t: "drain"; connId: string }
  | { t: "close"; connId: string };

/** Result of an operation the renderer asked main to run on the master it is paired with. */
export type SvcResult = { ok: true; value: unknown } | { ok: false; error: WireError };
export interface SvcCallOpts { confirm?: boolean; baseRev?: number }

export interface DistBridge {
  status(): Promise<DistStatusDto>;
  setMode(mode: OperatingMode): Promise<DistStatusDto>;
  configure(patch: Partial<DistSettingsDto>): Promise<DistStatusDto>;
  // master
  openPairing(role: Role): Promise<DistStatusDto>;
  closePairing(): Promise<DistStatusDto>;
  decide(id: string, approve: boolean, role?: Role): Promise<DistStatusDto>;
  revokeDevice(id: string): Promise<DistStatusDto>;
  revokeAll(): Promise<DistStatusDto>;
  setDeviceRole(id: string, role: Role): Promise<DistStatusDto>;
  disconnectDevice(id: string): Promise<DistStatusDto>;
  // remote
  rescan(): Promise<DistStatusDto>;
  probe(address: string): Promise<DistProbeDto>;
  pairWith(address: string, pin: string, name: string): Promise<DistStatusDto>;
  cancelPairing(): Promise<DistStatusDto>;
  connectTrusted(hostId: string): Promise<DistStatusDto>;
  disconnectRemote(): Promise<DistStatusDto>;
  forgetHost(hostId: string): Promise<DistStatusDto>;
  onStatus(cb: (s: DistStatusDto) => void): () => void;
  // remote: registered operations and topics of the master this computer is paired with (main owns the TLS session)
  svcCall(kind: "command" | "query", op: string, input: unknown, opts: SvcCallOpts): Promise<SvcResult>;
  svcSub(subId: string, topic: string): void;
  svcUnsub(subId: string): void;
  // master: file staging for Desktop Remote uploads (the master's renderer calls these on behalf of an authenticated session)
  importConfig(): Promise<ImportStageConfig>;
  importBegin(owner: string, name: string, size: number, destination: string | null): Promise<{ upload: string; chunkBytes: number }>;
  importChunk(owner: string, upload: string, index: number, bytes: Uint8Array): Promise<number>;
  importCommit(owner: string, upload: string, sha256: string): Promise<{ kind: "stored" | "duplicate"; path: string; name: string }>;
  importCancel(owner: string, upload: string): Promise<void>;
  onSvcUpdate(cb: (subId: string, update: TopicUpdate<unknown>) => void): () => void;
  // renderer-side host relay
  relayReady(): void;
  relayOut(connId: string, text: string): void;
  relayClosed(connId: string): void;
  onRelay(cb: (e: HostRelayEvent) => void): () => void;
}
