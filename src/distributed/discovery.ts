/**
 * Discovery advertisement (pure): what a Master publishes over mDNS and how a Desktop Remote judges it. The
 * advertisement is UNAUTHENTICATED hearsay: it only helps find a host. Trust comes from the pinned certificate.
 */
import { DIST_MIN_PROTOCOL, DIST_PROTOCOL } from "./contracts";

export const SERVICE_TYPE = "dbdj-desk";
export interface HostAdvert { id: string; session: string; device: string; os: string; appVersion: string; protoMin: number; protoMax: number; /** First 16 hex chars of the certificate fingerprint (display hint only). */ fp: string; port: number; address?: string }

export type Compat = "compatible" | "host-newer" | "host-older" | "unknown";
export interface Judged extends HostAdvert { compat: Compat; compatNote: string }

export function judge(a: HostAdvert, mine = { min: DIST_MIN_PROTOCOL, max: DIST_PROTOCOL }): Judged {
  if (!Number.isInteger(a.protoMin) || !Number.isInteger(a.protoMax) || a.protoMin < 1 || a.protoMin > a.protoMax) return { ...a, compat: "unknown", compatNote: "The host did not advertise a valid protocol range." };
  if (a.protoMin > mine.max) return { ...a, compat: "host-newer", compatNote: "This host is newer: update this computer before connecting." };
  if (a.protoMax < mine.min) return { ...a, compat: "host-older", compatNote: "This host is older: update the host before connecting." };
  return { ...a, compat: "compatible", compatNote: "Compatible." };
}

const clean = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").slice(0, n);
export function encodeTxt(a: HostAdvert): Record<string, string> {
  return { id: clean(a.id, 24), n: clean(a.session, 40), d: clean(a.device, 40), os: clean(a.os, 12), av: clean(a.appVersion, 16), pmin: String(a.protoMin), pmax: String(a.protoMax), fp: clean(a.fp, 16) };
}
export function decodeTxt(txt: Record<string, unknown>, port: number, address?: string): HostAdvert | null {
  const id = clean(txt.id, 24);
  const pmin = Number(txt.pmin), pmax = Number(txt.pmax);
  if (!id || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { id, session: clean(txt.n, 40) || "DJ session", device: clean(txt.d, 40) || "Unknown computer", os: clean(txt.os, 12) || "?", appVersion: clean(txt.av, 16) || "?", protoMin: Number.isInteger(pmin) ? pmin : 0, protoMax: Number.isInteger(pmax) ? pmax : 0, fp: clean(txt.fp, 16).toLowerCase(), port, address };
}
/** Manual entry: "192.168.1.20", "192.168.1.20:8800" or "[fd00::1]:8800". Only IP literals and simple host names are accepted. */
export function parseManualAddress(input: string, defaultPort = 8766): { host: string; port: number } | null {
  const m = /^\s*(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]{1,100})(?::(\d{1,5}))?\s*$/.exec(input);
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (port < 1 || port > 65535) return null;
  const host = m[1].replace(/^\[|\]$/g, "");
  if (/^\d+(\.\d+){3}$/.test(host) && host.split(".").some((x) => Number(x) > 255)) return null;
  return { host, port };
}
export const DEFAULT_DIST_PORT = 8766;
