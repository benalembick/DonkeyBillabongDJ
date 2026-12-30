/**
 * Per-install TLS identity for a Master: an ECDSA P-256 key and a self-signed X.509 certificate, generated with
 * node:crypto only (Node has no certificate generator, and this avoids a new dependency). The certificate is not
 * trusted through any CA: a Desktop Remote PINS it (stores the certificate and refuses any other), so the host's
 * identity is its key, not its IP address (IP changes do not break trust).
 */
import { X509Certificate, createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

// ── minimal DER writer ─────────────────────────────────────────────────────────
const len = (n: number): Buffer => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag: number, ...parts: Buffer[]): Buffer => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const oid = (s: string): Buffer => {
  const a = s.split(".").map(Number);
  const out: number[] = [a[0] * 40 + a[1]];
  for (const n of a.slice(2)) { const stack = [n & 127]; let v = n >> 7; while (v > 0) { stack.unshift((v & 127) | 128); v >>= 7; } out.push(...stack); }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const int = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const utc = (d: Date) => { const p = (n: number) => String(n).padStart(2, "0"); return tlv(0x17, Buffer.from(`${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`)); };
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));

export interface HostIdentity { keyPem: string; certPem: string; /** SHA-256 of the DER certificate, lower-case hex (64 chars). */ fingerprint: string; notAfter: number }

export function fingerprintOfDer(der: Buffer): string { return createHash("sha256").update(der).digest("hex"); }
export function fingerprintOfPem(pem: string): string { return fingerprintOfDer(new X509Certificate(pem).raw); }

export function generateIdentity(commonName: string, now: Date = new Date(), years = 10): HostIdentity {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const notAfter = new Date(now.getTime()); notAfter.setUTCFullYear(notAfter.getUTCFullYear() + years);
  const notBefore = new Date(now.getTime() - 5 * 60_000); // tolerate small clock skew between computers
  const name = seq(set(seq(oid("2.5.4.3"), utf8(commonName.slice(0, 60) || "DonkeyBillabongDJ"))));
  const serial = randomBytes(16); serial[0] &= 0x7f; if (serial[0] === 0) serial[0] = 1;
  const spki = (publicKey as KeyObject).export({ type: "spki", format: "der" }) as Buffer;
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(serial), ECDSA_SHA256, name, seq(utc(notBefore), utc(notAfter)), name, spki);
  const sig = sign("sha256", tbs, { key: privateKey, dsaEncoding: "der" });
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const certPem = `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;
  const keyPem = (privateKey as KeyObject).export({ type: "pkcs8", format: "pem" }) as string;
  return { keyPem, certPem, fingerprint: fingerprintOfDer(der), notAfter: notAfter.getTime() };
}

/** Groups for people to compare on two screens: 4 x 4 hex characters (64 bits of the fingerprint). */
export function shortFingerprint(fp: string): string { return (fp.slice(0, 16).toUpperCase().match(/.{4}/g) ?? []).join("-"); }
