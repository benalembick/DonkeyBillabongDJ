/**
 * Remote Access authentication: pairing challenges + PINs, revocable sessions, rate limiting and
 * Host/Origin validation. Node-only (uses node:crypto) but Electron-free, so it is unit-tested directly.
 *
 * Security stance (docs/architecture/REMOTE_COMPANION.md §Security): being on the same Wi-Fi proves nothing.
 * A device must present a one-time pairing challenge AND a PIN shown on the host (or be approved on the host).
 * Sessions are random 256-bit tokens; only their SHA-256 is stored. They are revocable and expire.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { DEFAULT_PROFILE, profileById, type Capability } from "../../src/remote/protocol";
import { isAudioPerm, type AudioPerm } from "../../src/remote/audio";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const b64url = (n: number) => randomBytes(n).toString("base64url");
function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── Rate limiting ──────────────────────────────────────────────────────────────

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number, private now: () => number = Date.now) {}
  /** True when allowed (and counts the attempt). */
  take(key: string): boolean {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.max) { this.hits.set(key, list); return false; }
    list.push(t); this.hits.set(key, list);
    if (this.hits.size > 2000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);
    return true;
  }
  reset(): void { this.hits.clear(); }
}

// ── Pairing ────────────────────────────────────────────────────────────────────

export interface PairingChallenge { id: string; pin: string; expiresAt: number; attempts: number; used: boolean; profile: string }
export interface ApprovalRequest { id: string; name: string; ip: string; ua: string; createdAt: number; status: "pending" | "approved" | "denied"; profile: string; token?: string }

export const PIN_TTL_MS = 2 * 60_000;
export const MAX_PIN_ATTEMPTS = 5;
export const APPROVAL_TTL_MS = 2 * 60_000;

export class PairingManager {
  private challenge: PairingChallenge | null = null;
  private approvals = new Map<string, ApprovalRequest>();
  constructor(private now: () => number = Date.now) {}

  /** A fresh single-use challenge (replaces any previous). The QR carries `id`; the PIN is typed by the person. */
  create(profile: string = DEFAULT_PROFILE): PairingChallenge {
    this.challenge = { id: b64url(16), pin: String(randomInt(0, 1_000_000)).padStart(6, "0"), expiresAt: this.now() + PIN_TTL_MS, attempts: 0, used: false, profile: profileById(profile) ? profile : DEFAULT_PROFILE };
    return this.challenge;
  }
  current(): PairingChallenge | null {
    const c = this.challenge;
    return c && !c.used && c.expiresAt > this.now() ? c : null;
  }
  cancel(): void { this.challenge = null; }

  /** Returns the profile to grant, or a failure. A wrong PIN burns an attempt; too many burn the challenge. */
  redeem(pin: string, challengeId?: string): { ok: true; profile: string } | { ok: false; reason: "expired" | "wrong" | "used" | "locked" | "stale" } {
    const c = this.challenge;
    if (!c) return { ok: false, reason: "expired" };
    if (c.used) return { ok: false, reason: "used" };
    if (c.expiresAt <= this.now()) return { ok: false, reason: "expired" };
    if (c.attempts >= MAX_PIN_ATTEMPTS) return { ok: false, reason: "locked" };
    // A QR from an earlier "Pair a new device" press: say so, rather than blaming the PIN. Not counted as a PIN guess.
    if (challengeId !== undefined && !safeEq(challengeId, c.id)) return { ok: false, reason: "stale" };
    if (!/^\d{6}$/.test(pin) || !safeEq(pin, c.pin)) { c.attempts++; return { ok: false, reason: c.attempts >= MAX_PIN_ATTEMPTS ? "locked" : "wrong" }; }
    c.used = true;
    return { ok: true, profile: c.profile };
  }

  // Host approval ("request access" without a PIN)
  requestApproval(name: string, ip: string, ua: string, profile: string = DEFAULT_PROFILE): ApprovalRequest {
    this.prune();
    const pending = [...this.approvals.values()].filter((a) => a.status === "pending");
    if (pending.length >= 5) pending.sort((a, b) => a.createdAt - b.createdAt).slice(0, pending.length - 4).forEach((a) => this.approvals.delete(a.id));
    const r: ApprovalRequest = { id: b64url(12), name: name.slice(0, 40), ip, ua: ua.slice(0, 120), createdAt: this.now(), status: "pending", profile };
    this.approvals.set(r.id, r);
    return r;
  }
  pendingApprovals(): ApprovalRequest[] { this.prune(); return [...this.approvals.values()].filter((a) => a.status === "pending"); }
  decide(id: string, approve: boolean, profile?: string): ApprovalRequest | null {
    const r = this.approvals.get(id);
    if (!r || r.status !== "pending") return null;
    r.status = approve ? "approved" : "denied";
    if (profile && profileById(profile)) r.profile = profile;
    return r;
  }
  approval(id: string): ApprovalRequest | null { this.prune(); return this.approvals.get(id) ?? null; }
  consumeApproval(id: string): void { this.approvals.delete(id); }
  private prune(): void { const t = this.now(); for (const [k, a] of this.approvals) if (t - a.createdAt > APPROVAL_TTL_MS) this.approvals.delete(k); }
}

// ── Sessions / trusted devices ─────────────────────────────────────────────────

export interface DeviceRecord {
  id: string;
  name: string;
  profile: string;
  /** Per-device override of the profile's capabilities; null = use the profile. */
  caps: Capability[] | null;
  tokenHash: string;
  createdAt: number;
  lastSeen: number;
  expiresAt: number;
  lastIp: string;
  userAgent: string;
  /** Remote Audio Output permission, independent of the control profile. Default "off". */
  audio: AudioPerm;
}
export interface PublicDevice extends Omit<DeviceRecord, "tokenHash"> { connected: boolean; effectiveCaps: Capability[] }

export const DEFAULT_SESSION_DAYS = 30;

export class SessionStore {
  private devices = new Map<string, DeviceRecord>();
  constructor(private now: () => number = Date.now, private onChange: (records: DeviceRecord[]) => void = () => {}) {}

  load(records: unknown): void {
    this.devices.clear();
    if (!Array.isArray(records)) return;
    for (const r of records as Partial<DeviceRecord>[]) {
      if (!r || typeof r.id !== "string" || typeof r.tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(r.tokenHash)) continue;
      this.devices.set(r.id, {
        id: r.id, name: String(r.name ?? "Device").slice(0, 40), profile: profileById(String(r.profile)) ? String(r.profile) : DEFAULT_PROFILE,
        caps: Array.isArray(r.caps) ? (r.caps as Capability[]) : null, tokenHash: r.tokenHash,
        createdAt: Number(r.createdAt) || 0, lastSeen: Number(r.lastSeen) || 0, expiresAt: Number(r.expiresAt) || 0,
        lastIp: String(r.lastIp ?? ""), userAgent: String(r.userAgent ?? "").slice(0, 160), audio: isAudioPerm(r.audio) ? r.audio : "off",
      });
    }
  }
  records(): DeviceRecord[] { return [...this.devices.values()]; }

  /** Issues a new session; returns the plaintext token ONCE (never stored). */
  issue(name: string, profile: string, ip: string, ua: string, ttlDays = DEFAULT_SESSION_DAYS): { device: DeviceRecord; token: string } {
    const token = b64url(32);
    const t = this.now();
    const device: DeviceRecord = {
      id: b64url(9), name: (name || "Phone").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || "Phone", profile: profileById(profile) ? profile : DEFAULT_PROFILE, caps: null,
      tokenHash: sha256(token), createdAt: t, lastSeen: t, expiresAt: t + ttlDays * 86_400_000, lastIp: ip, userAgent: ua.slice(0, 160), audio: "off",
    };
    this.devices.set(device.id, device);
    this.onChange(this.records());
    return { device, token };
  }
  /** The device a token belongs to, or null (unknown, revoked or expired). */
  verify(token: string | undefined | null): DeviceRecord | null {
    if (!token || token.length < 20 || token.length > 128) return null;
    const h = sha256(token);
    for (const d of this.devices.values()) {
      if (safeEq(d.tokenHash, h)) {
        if (d.expiresAt <= this.now()) { this.devices.delete(d.id); this.onChange(this.records()); return null; }
        return d;
      }
    }
    return null;
  }
  /** The device if its session still exists and has not expired (used to cut off revoked/expired live connections). */
  verifyId(id: string): DeviceRecord | null {
    const d = this.devices.get(id);
    if (!d) return null;
    if (d.expiresAt <= this.now()) { this.devices.delete(id); this.onChange(this.records()); return null; }
    return d;
  }
  touch(id: string, ip: string): void {
    const d = this.devices.get(id);
    if (!d) return;
    const t = this.now();
    if (t - d.lastSeen > 60_000 || d.lastIp !== ip) { d.lastSeen = t; d.lastIp = ip; this.onChange(this.records()); }
  }
  get(id: string): DeviceRecord | null { return this.devices.get(id) ?? null; }
  revoke(id: string): boolean { const ok = this.devices.delete(id); if (ok) this.onChange(this.records()); return ok; }
  revokeAll(): number { const n = this.devices.size; this.devices.clear(); if (n) this.onChange([]); return n; }
  rename(id: string, name: string): void { const d = this.devices.get(id); if (d) { d.name = name.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40) || d.name; this.onChange(this.records()); } }
  setAudio(id: string, audio: AudioPerm): boolean { const d = this.devices.get(id); if (!d || !isAudioPerm(audio)) return false; d.audio = audio; this.onChange(this.records()); return true; }
  setProfile(id: string, profile: string, caps: Capability[] | null): boolean {
    const d = this.devices.get(id);
    if (!d || !profileById(profile)) return false;
    d.profile = profile; d.caps = caps;
    this.onChange(this.records());
    return true;
  }
  /** Renews an existing session (extends expiry), e.g. when the host changes the configured session length. */
  setExpiry(id: string, days: number): void { const d = this.devices.get(id); if (d) { d.expiresAt = this.now() + days * 86_400_000; this.onChange(this.records()); } }
}

export function effectiveCaps(d: Pick<DeviceRecord, "profile" | "caps">): Capability[] {
  const p = profileById(d.profile);
  const base = p ? [...p.caps] : [];
  // A custom list can only narrow what the profile grants; it can never escalate.
  return d.caps ? base.filter((c) => d.caps!.includes(c)) : base;
}

// ── Host / Origin validation (DNS rebinding + cross-origin protection) ─────────

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function parseHostHeader(h: string | undefined): { host: string; port: number | null } | null {
  if (!h || h.length > 100) return null;
  const m = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(h.trim());
  if (!m) return null;
  return { host: m[1].toLowerCase(), port: m[2] ? Number(m[2]) : null };
}

export interface HostPolicy {
  /** Addresses the server is bound to / reachable on (IPv4/IPv6 without brackets), plus loopback. */
  addresses: string[];
  port: number;
  /** Extra permitted names, e.g. "donkeybillabongdj.local". */
  names: string[];
}

/**
 * A request is accepted only when its Host header is an IP literal this host actually owns, localhost, or a configured
 * name. A rebinding page (evil.example → this IP) sends Host: evil.example and is refused.
 */
export function hostAllowed(hostHeader: string | undefined, p: HostPolicy): boolean {
  const h = parseHostHeader(hostHeader);
  if (!h) return false;
  // A browser omits the port only for the default (80); anything else must name our port exactly.
  if ((h.port ?? 80) !== p.port) return false;
  const bare = h.host.replace(/^\[|\]$/g, "");
  if (bare === "localhost") return true;
  if (IPV4.test(bare) || bare.includes(":")) return [...p.addresses, "127.0.0.1", "::1"].some((a) => a.toLowerCase() === bare);
  return p.names.some((n) => n.toLowerCase() === bare);
}

/** Same-origin only: an Origin header, when present, must name the exact Host the request was sent to. */
export function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (origin === undefined) return true; // non-browser clients; they still need a valid session
  if (!hostHeader) return false;
  return origin.toLowerCase() === `http://${hostHeader}`.toLowerCase();
}

export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
