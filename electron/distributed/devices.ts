/**
 * Master-side trust for Desktop Remotes: pairing (PIN gate + explicit host approval + fingerprint comparison) and
 * revocable, expiring device sessions. Node-only (node:crypto), Electron-free, so it is unit-tested directly.
 *
 * Threat model, stated plainly:
 *  - A passive observer or a random device on the LAN cannot pair: it needs the PIN (shown only on the master, 2 min,
 *    5 attempts) AND a person on the master must approve that exact request.
 *  - A 6-digit PIN does not stop an ACTIVE man-in-the-middle on the very first pairing (the PIN proof could be brute-forced
 *    offline). That case is closed by the human step: the master and the remote both display the master's certificate
 *    fingerprint, and the person approving confirms they match. After pairing the certificate is pinned, so later
 *    connections need no such check.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { isRole, type Role } from "../../src/distributed/contracts";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const b64url = (n: number) => randomBytes(n).toString("base64url");
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Client and host both compute this; it binds the PIN to the certificate fingerprint the client actually saw. */
export function pairProof(pin: string, fingerprint: string, nonce: string): string {
  return createHmac("sha256", pin).update(`dbdj-pair-v1|${fingerprint}|${nonce}`).digest("hex");
}

export const PIN_TTL_MS = 2 * 60_000;
export const APPROVAL_TTL_MS = 2 * 60_000;
export const MAX_PIN_ATTEMPTS = 5;
export const MAX_PENDING = 5;
export const DEFAULT_DESKTOP_SESSION_DAYS = 30;

export interface PairingWindow { pin: string; expiresAt: number; attempts: number; used: boolean; role: Role }
export interface PairRequestIn { name: string; ip: string; os: string; appVersion: string; nonce: string; proof: string; /** The certificate fingerprint the client saw when it connected. */ seenFingerprint: string }
export type PairRejection = "no-window" | "expired" | "locked" | "wrong-pin" | "identity-mismatch" | "invalid" | "busy";
export interface PendingApproval { id: string; name: string; ip: string; os: string; appVersion: string; createdAt: number; status: "pending" | "approved" | "denied"; role: Role; seenFingerprint: string }
export type PairPoll = { status: "pending" } | { status: "approved"; token: string; deviceId: string; role: Role; expiresAt: number } | { status: "denied" } | { status: "expired" };

export interface DesktopDevice { id: string; name: string; role: Role; tokenHash: string; createdAt: number; lastSeen: number; expiresAt: number; lastIp: string; os: string; appVersion: string }
export type PublicDesktopDevice = Omit<DesktopDevice, "tokenHash"> & { connected: boolean };

export class DesktopDeviceStore {
  private devices = new Map<string, DesktopDevice>();
  constructor(private now: () => number = Date.now, private onChange: (r: DesktopDevice[]) => void = () => undefined) {}
  load(records: unknown): void {
    this.devices.clear();
    if (!Array.isArray(records)) return;
    for (const r of records as Partial<DesktopDevice>[]) {
      if (!r || typeof r.id !== "string" || typeof r.tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(r.tokenHash) || !isRole(r.role)) continue;
      this.devices.set(r.id, { id: r.id, name: String(r.name ?? "Desktop").slice(0, 40), role: r.role, tokenHash: r.tokenHash, createdAt: Number(r.createdAt) || 0, lastSeen: Number(r.lastSeen) || 0, expiresAt: Number(r.expiresAt) || 0, lastIp: String(r.lastIp ?? ""), os: String(r.os ?? "").slice(0, 12), appVersion: String(r.appVersion ?? "").slice(0, 16) });
    }
  }
  records(): DesktopDevice[] { return [...this.devices.values()]; }
  issue(name: string, role: Role, ip: string, os: string, appVersion: string, ttlDays = DEFAULT_DESKTOP_SESSION_DAYS): { device: DesktopDevice; token: string } {
    const token = b64url(32); const t = this.now();
    const device: DesktopDevice = { id: b64url(9), name: name.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || "Desktop", role, tokenHash: sha256(token), createdAt: t, lastSeen: t, expiresAt: t + ttlDays * 86_400_000, lastIp: ip, os: os.slice(0, 12), appVersion: appVersion.slice(0, 16) };
    this.devices.set(device.id, device); this.onChange(this.records());
    return { device, token };
  }
  verify(token: string | undefined | null): DesktopDevice | null {
    if (!token || token.length < 20 || token.length > 128) return null;
    const h = sha256(token);
    for (const d of this.devices.values()) if (safeEq(d.tokenHash, h)) {
      if (d.expiresAt <= this.now()) { this.devices.delete(d.id); this.onChange(this.records()); return null; }
      return d;
    }
    return null;
  }
  verifyId(id: string): DesktopDevice | null {
    const d = this.devices.get(id); if (!d) return null;
    if (d.expiresAt <= this.now()) { this.devices.delete(id); this.onChange(this.records()); return null; }
    return d;
  }
  touch(id: string, ip: string): void { const d = this.devices.get(id); if (d && (this.now() - d.lastSeen > 60_000 || d.lastIp !== ip)) { d.lastSeen = this.now(); d.lastIp = ip; this.onChange(this.records()); } }
  get(id: string): DesktopDevice | null { return this.devices.get(id) ?? null; }
  revoke(id: string): boolean { const ok = this.devices.delete(id); if (ok) this.onChange(this.records()); return ok; }
  revokeAll(): number { const n = this.devices.size; this.devices.clear(); if (n) this.onChange([]); return n; }
  rename(id: string, name: string): void { const d = this.devices.get(id); if (d) { d.name = name.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || d.name; this.onChange(this.records()); } }
  setRole(id: string, role: Role): boolean { const d = this.devices.get(id); if (!d || !isRole(role)) return false; d.role = role; this.onChange(this.records()); return true; }
  setExpiry(id: string, days: number): void { const d = this.devices.get(id); if (d) { d.expiresAt = this.now() + days * 86_400_000; this.onChange(this.records()); } }
}

export class DesktopPairing {
  private win: PairingWindow | null = null;
  private approvals = new Map<string, PendingApproval & { secret: string; token?: string; deviceId?: string; expiresAt?: number; collected?: boolean }>();
  constructor(private o: { hostFingerprint: () => string; issue: (a: PendingApproval) => { token: string; deviceId: string; expiresAt: number }; now?: () => number }) {}
  private now() { return this.o.now ? this.o.now() : Date.now(); }

  open(role: Role = "operator"): PairingWindow { this.win = { pin: String(randomInt(0, 1_000_000)).padStart(6, "0"), expiresAt: this.now() + PIN_TTL_MS, attempts: 0, used: false, role: isRole(role) ? role : "operator" }; return this.win; }
  close(): void { this.win = null; }
  current(): PairingWindow | null { const w = this.win; return w && !w.used && w.expiresAt > this.now() && w.attempts < MAX_PIN_ATTEMPTS ? w : null; }

  request(r: PairRequestIn): { ok: true; id: string; secret: string } | { ok: false; reason: PairRejection } {
    this.prune();
    const w = this.win;
    if (!w || w.used) return { ok: false, reason: "no-window" };
    if (w.expiresAt <= this.now()) return { ok: false, reason: "expired" };
    if (w.attempts >= MAX_PIN_ATTEMPTS) return { ok: false, reason: "locked" };
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(r.nonce) || !/^[a-f0-9]{64}$/.test(r.proof) || !/^[a-f0-9]{64}$/.test(r.seenFingerprint)) return { ok: false, reason: "invalid" };
    // The client saw a different certificate than ours: someone is in the middle (or the client is confused). No PIN attempt is burned.
    if (!safeEq(r.seenFingerprint, this.o.hostFingerprint())) return { ok: false, reason: "identity-mismatch" };
    if ([...this.approvals.values()].filter((a) => a.status === "pending").length >= MAX_PENDING) return { ok: false, reason: "busy" };
    if (!safeEq(r.proof, pairProof(w.pin, r.seenFingerprint, r.nonce))) { w.attempts++; return { ok: false, reason: w.attempts >= MAX_PIN_ATTEMPTS ? "locked" : "wrong-pin" }; }
    w.used = true; // single use: a leaked PIN cannot enrol a second device
    const a = { id: b64url(12), secret: b64url(24), name: r.name.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || "Desktop", ip: r.ip, os: r.os.slice(0, 12), appVersion: r.appVersion.slice(0, 16), createdAt: this.now(), status: "pending" as const, role: w.role, seenFingerprint: r.seenFingerprint };
    this.approvals.set(a.id, a);
    return { ok: true, id: a.id, secret: a.secret };
  }
  pending(): PendingApproval[] { this.prune(); return [...this.approvals.values()].filter((a) => a.status === "pending").map(({ secret: _s, token: _t, ...rest }) => rest as PendingApproval); }
  decide(id: string, approve: boolean, role?: Role): boolean {
    this.prune();
    const a = this.approvals.get(id);
    if (!a || a.status !== "pending") return false;
    if (role && isRole(role)) a.role = role;
    if (!approve) { a.status = "denied"; return true; }
    const issued = this.o.issue(a);
    a.status = "approved"; a.token = issued.token; a.deviceId = issued.deviceId; a.expiresAt = issued.expiresAt;
    return true;
  }
  /** The requester polls with the secret it was given. The token is handed out exactly once. */
  poll(id: string, secret: string): PairPoll {
    this.prune();
    const a = this.approvals.get(id);
    if (!a || !safeEq(a.secret, secret)) return { status: "expired" };
    if (a.status === "pending") return { status: "pending" };
    if (a.status === "denied") { this.approvals.delete(id); return { status: "denied" }; }
    if (a.collected || !a.token) return { status: "expired" };
    a.collected = true;
    const out: PairPoll = { status: "approved", token: a.token, deviceId: a.deviceId!, role: a.role, expiresAt: a.expiresAt! };
    this.approvals.delete(id);
    return out;
  }
  private prune(): void { const t = this.now(); for (const [k, a] of this.approvals) if (t - a.createdAt > APPROVAL_TTL_MS) this.approvals.delete(k); }
}
