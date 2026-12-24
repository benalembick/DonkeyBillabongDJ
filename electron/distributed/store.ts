/**
 * Persistence for distributed mode: remembered operating mode, trusted hosts (with their session tokens) and the
 * Master's own TLS identity. Secrets go through the platform secure store (Electron safeStorage: DPAPI on Windows,
 * Keychain on macOS). If that store is unavailable, tokens are NOT written to disk (the user pairs again next launch)
 * and the identity key falls back to a 0600 file, which the status reports honestly.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isOperatingMode, type OperatingMode } from "../../src/distributed/mode";
import { DEFAULT_DIST_PORT } from "../../src/distributed/discovery";
import { isRole, type Role } from "../../src/distributed/contracts";
import { b64url } from "./devices";
import { generateIdentity, type HostIdentity } from "./cert";

export interface SecureBox { isEncryptionAvailable(): boolean; encryptString(s: string): Buffer; decryptString(b: Buffer): string }

export interface DistSettings { mode: OperatingMode; sessionName: string; port: number; iface: string | null; askAtStartup: boolean; sessionDays: number; hostId: string; lastHostId: string | null; /** Folder (chosen on the master) that Desktop Remote uploads are stored in; empty = the app's own "Remote Imports" folder. */ importFolder: string; /** Let Desktop Remotes listen to this computer's master or cue mix (off by default; nothing is tapped or encoded while off). */ audioMonitoring: boolean; remoteControllers: boolean }
export const DEFAULT_DIST_SETTINGS = (): DistSettings => ({ mode: "standalone", sessionName: "", port: DEFAULT_DIST_PORT, iface: null, askAtStartup: false, sessionDays: 30, hostId: `h${b64url(9)}`, lastHostId: null, importFolder: "", audioMonitoring: false, remoteControllers: false });

export function sanitiseSettings(raw: unknown): DistSettings {
  const d = DEFAULT_DIST_SETTINGS();
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<DistSettings>;
  const port = Number(r.port), days = Number(r.sessionDays);
  return {
    mode: isOperatingMode(r.mode) ? r.mode : "standalone",
    sessionName: typeof r.sessionName === "string" ? r.sessionName.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) : "",
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_DIST_PORT,
    iface: typeof r.iface === "string" && r.iface.length < 80 ? r.iface : null,
    askAtStartup: r.askAtStartup === true,
    sessionDays: Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30,
    hostId: typeof r.hostId === "string" && /^[A-Za-z0-9_-]{6,32}$/.test(r.hostId) ? r.hostId : d.hostId,
    lastHostId: typeof r.lastHostId === "string" ? r.lastHostId.slice(0, 40) : null,
    // eslint-disable-next-line no-control-regex
    audioMonitoring: r.audioMonitoring === true,
    remoteControllers: r.remoteControllers === true,
    importFolder: typeof r.importFolder === "string" && r.importFolder.length <= 300 && !/[\u0000-\u001f]/.test(r.importFolder) ? r.importFolder.trim() : "",
  };
}

export interface TrustedHost { hostId: string; name: string; device: string; os: string; certPem: string; endpoint: { host: string; port: number }; role: Role; pairedAt: number; expiresAt: number; /** False when the token could not be stored securely: pair again next launch. */ remembered: boolean }
interface StoredHost extends TrustedHost { tokenEnc: string | null }

export class DistStore {
  constructor(private dir: string, private box: SecureBox | null) { mkdirSync(dir, { recursive: true }); }
  private f = (n: string) => path.join(this.dir, n);
  private readJson(n: string): unknown { try { return JSON.parse(readFileSync(this.f(n), "utf8")); } catch { return null; } }
  private writeJson(n: string, v: unknown): void { writeFileSync(this.f(n), JSON.stringify(v, null, 2), { mode: 0o600 }); try { chmodSync(this.f(n), 0o600); } catch { /* windows */ } }
  secureAvailable(): boolean { try { return !!this.box?.isEncryptionAvailable(); } catch { return false; } }

  loadSettings(): DistSettings { const s = sanitiseSettings(this.readJson("settings.json")); return s; }
  saveSettings(s: DistSettings): void { this.writeJson("settings.json", s); }

  // Master side
  loadDevices(): unknown { return this.readJson("devices.json"); }
  saveDevices(r: unknown): void { this.writeJson("devices.json", r); }
  /** The Master's identity is created once and kept: trusted remotes pin it, so replacing it would orphan every pairing. */
  loadIdentity(commonName: string): HostIdentity & { keyProtected: boolean } {
    const j = this.readJson("identity.json") as { certPem?: string; keyPem?: string; keyEnc?: string; fingerprint?: string; notAfter?: number } | null;
    try {
      if (j?.certPem && j.fingerprint && Number(j.notAfter) > Date.now() + 30 * 86_400_000) {
        const keyPem = j.keyEnc && this.box ? this.box.decryptString(Buffer.from(j.keyEnc, "base64")) : j.keyPem;
        if (keyPem) return { certPem: j.certPem, keyPem, fingerprint: j.fingerprint, notAfter: Number(j.notAfter), keyProtected: !!j.keyEnc };
      }
    } catch { /* unreadable: regenerate below */ }
    const id = generateIdentity(commonName);
    const enc = this.secureAvailable() ? this.box!.encryptString(id.keyPem).toString("base64") : null;
    this.writeJson("identity.json", { certPem: id.certPem, fingerprint: id.fingerprint, notAfter: id.notAfter, ...(enc ? { keyEnc: enc } : { keyPem: id.keyPem }) });
    return { ...id, keyProtected: !!enc };
  }

  // Remote side
  hosts(): TrustedHost[] {
    const j = this.readJson("hosts.json");
    if (!Array.isArray(j)) return [];
    const out: TrustedHost[] = [];
    for (const h of j as Partial<StoredHost>[]) {
      if (!h || typeof h.hostId !== "string" || typeof h.certPem !== "string" || !h.endpoint || typeof h.endpoint.host !== "string" || !isRole(h.role)) continue;
      out.push({ hostId: h.hostId, name: String(h.name ?? "").slice(0, 40), device: String(h.device ?? "").slice(0, 40), os: String(h.os ?? "").slice(0, 12), certPem: h.certPem, endpoint: { host: h.endpoint.host, port: Number(h.endpoint.port) || DEFAULT_DIST_PORT }, role: h.role, pairedAt: Number(h.pairedAt) || 0, expiresAt: Number(h.expiresAt) || 0, remembered: !!(h as StoredHost).tokenEnc });
    }
    return out;
  }
  private stored(): StoredHost[] { const j = this.readJson("hosts.json"); return Array.isArray(j) ? (j as StoredHost[]) : []; }
  /** Saves (or replaces) a trusted host. Returns whether the token could be stored securely. */
  saveHost(h: Omit<TrustedHost, "remembered">, token: string): { remembered: boolean } {
    const enc = this.secureAvailable() ? this.box!.encryptString(token).toString("base64") : null;
    const rest = this.stored().filter((x) => x.hostId !== h.hostId);
    rest.push({ ...h, remembered: !!enc, tokenEnc: enc });
    this.writeJson("hosts.json", rest);
    return { remembered: !!enc };
  }
  token(hostId: string): string | null {
    const h = this.stored().find((x) => x.hostId === hostId);
    if (!h?.tokenEnc || !this.box) return null;
    try { return this.box.decryptString(Buffer.from(h.tokenEnc, "base64")); } catch { return null; }
  }
  updateEndpoint(hostId: string, endpoint: { host: string; port: number }): void { this.writeJson("hosts.json", this.stored().map((x) => (x.hostId === hostId ? { ...x, endpoint } : x))); }
  forgetHost(hostId: string): void { this.writeJson("hosts.json", this.stored().filter((x) => x.hostId !== hostId)); }
}
