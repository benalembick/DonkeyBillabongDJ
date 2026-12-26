/**
 * Desktop Remote side of the network: certificate-pinned HTTPS/WSS client and the pairing handshake. Node-only
 * (https + ws) and Electron-free, so it is tested against a real DesktopHost over loopback TLS.
 *
 * Trust model: the first contact with a host is trust-on-first-use of its certificate, but nothing secret is sent
 * until the person has confirmed the fingerprint comparison on the master (see devices.ts). After pairing the exact
 * certificate is pinned: any other certificate (including one for the same IP) is refused DURING the TLS handshake,
 * before the session token is sent.
 */
import https from "node:https";
import { X509Certificate, randomBytes } from "node:crypto";
import WebSocket from "ws";
import { DistError, MAX_DIST_HOST_MESSAGE_BYTES, type Role } from "../../src/distributed/contracts";
import type { Transport } from "../../src/distributed/remoteAdapter";
import { fingerprintOfDer } from "./cert";
import { pairProof, type PairPoll } from "./devices";

export interface HostInfoReply { id: string; session: string; device: string; os: string; appVersion: string; protoMin: number; protoMax: number; fingerprint: string; pairing: boolean }
export interface Endpoint { host: string; port: number }
const hostPart = (h: string) => (h.includes(":") && !h.startsWith("[") ? `[${h}]` : h);
const derToPem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;

interface Reply { status: number; body: unknown; certPem: string | null }

/** One HTTPS request. With `pinnedPem` the connection fails during the handshake unless the host presents exactly that certificate. */
function request(ep: Endpoint, method: string, path: string, opts: { pinnedPem?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const pinFp = opts.pinnedPem ? fingerprintOfDer(new X509Certificate(opts.pinnedPem).raw) : null;
    const req = https.request({
      host: ep.host.replace(/^\[|\]$/g, ""), port: ep.port, path, method, minVersion: "TLSv1.3", timeout: opts.timeoutMs ?? 6000, agent: false,
      headers: { ...(payload ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}), ...opts.headers },
      ...(opts.pinnedPem ? { ca: opts.pinnedPem, checkServerIdentity: (_h: string, cert: { raw: Buffer }) => (fingerprintOfDer(cert.raw) === pinFp ? undefined : new Error("certificate does not match the pinned host")) } : { rejectUnauthorized: false }),
    }, (res) => {
      const chunks: Buffer[] = []; let n = 0;
      res.on("data", (c: Buffer) => { n += c.length; if (n > 64 * 1024) req.destroy(new Error("reply too large")); else chunks.push(c); });
      res.on("end", () => {
        let body: unknown = null; try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* non-JSON */ }
        const raw = (res.socket as unknown as { getPeerCertificate?: (d: boolean) => { raw?: Buffer } }).getPeerCertificate?.(true)?.raw;
        resolve({ status: res.statusCode ?? 0, body, certPem: raw ? derToPem(raw) : null });
      });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", (e) => reject(e));
    if (payload) req.write(payload);
    req.end();
  });
}

/** Fetch who a host is and the certificate it presents (unauthenticated: use only to show a candidate to a person). */
export async function probeHost(ep: Endpoint, pinnedPem?: string): Promise<{ info: HostInfoReply; certPem: string; fingerprint: string }> {
  const r = await request(ep, "GET", "/dist/info", { pinnedPem });
  const info = r.body as HostInfoReply | null;
  if (r.status !== 200 || !info || typeof info.fingerprint !== "string" || !r.certPem) throw new DistError("unavailable", "That address did not answer as a DonkeyBillabongDJ master");
  const fingerprint = fingerprintOfDer(new X509Certificate(r.certPem).raw);
  // The host reports its own fingerprint; a mismatch means a relay is rewriting the reply.
  if (fingerprint !== info.fingerprint) throw new DistError("unauthorised", "The host's certificate does not match what it reports (possible interception)");
  return { info, certPem: r.certPem, fingerprint };
}

export interface PairStart { pairId: string; secret: string; certPem: string; fingerprint: string }
const REASONS: Record<string, string> = {
  "no-window": "The master is not accepting new devices. Press “Pair a desktop” on the master and try again.",
  expired: "That PIN has expired. Generate a new one on the master.", locked: "Too many wrong PIN attempts. Generate a new PIN on the master.",
  "wrong-pin": "Wrong PIN.", "identity-mismatch": "The master's certificate is not the one this computer saw. Do not continue: something may be intercepting the connection.",
  invalid: "The pairing request was rejected as malformed.", busy: "The master already has pending requests. Ask the operator to approve or deny them.", rate: "Too many attempts. Wait a minute.",
};

/** Step 1: send the PIN proof bound to the certificate this computer saw. The master's operator must then approve. */
export async function requestPairing(ep: Endpoint, a: { pin: string; name: string; os: string; appVersion: string }): Promise<PairStart> {
  const { certPem, fingerprint } = await probeHost(ep);
  const nonce = randomBytes(12).toString("base64url");
  // Every later call is pinned to the certificate just seen, so the pairing request cannot be sent to a different one.
  const r = await request(ep, "POST", "/dist/pair", { pinnedPem: certPem, body: { name: a.name, os: a.os, appVersion: a.appVersion, nonce, proof: pairProof(a.pin, fingerprint, nonce), seenFingerprint: fingerprint } });
  const b = r.body as { id?: string; secret?: string; error?: string } | null;
  if (r.status !== 202 || !b?.id || !b.secret) throw new DistError(r.status === 401 ? "unauthorised" : r.status === 429 ? "rate" : "forbidden", REASONS[b?.error ?? ""] ?? "The master refused the pairing request");
  return { pairId: b.id, secret: b.secret, certPem, fingerprint };
}

export interface Paired { token: string; deviceId: string; role: Role; expiresAt: number }
/** Step 2: wait for the operator's decision on the master. */
export async function awaitApproval(ep: Endpoint, p: PairStart, o: { timeoutMs?: number; pollMs?: number; signal?: { aborted: boolean } } = {}): Promise<Paired> {
  const end = Date.now() + (o.timeoutMs ?? 125_000);
  while (Date.now() < end && !o.signal?.aborted) {
    const r = await request(ep, "GET", `/dist/pair/${p.pairId}`, { pinnedPem: p.certPem, headers: { "x-pair-secret": p.secret } });
    const b = r.body as PairPoll | null;
    if (b?.status === "approved") return { token: b.token, deviceId: b.deviceId, role: b.role, expiresAt: b.expiresAt };
    if (b?.status === "denied") throw new DistError("forbidden", "The master's operator declined this device.");
    if (b?.status === "expired" || r.status >= 400) throw new DistError("timeout", "The pairing request expired.");
    await new Promise((res) => setTimeout(res, o.pollMs ?? 1000));
  }
  throw new DistError("timeout", o.signal?.aborted ? "Pairing cancelled." : "Nobody approved the request in time.");
}

/** Authenticated, pinned WebSocket as a Transport for RemoteAdapter. */
export function connectPinned(ep: Endpoint, pinnedPem: string, token: string, o: { timeoutMs?: number } = {}): Promise<Transport> {
  const fp = fingerprintOfDer(new X509Certificate(pinnedPem).raw);
  return new Promise((resolve, reject) => {
    const opts = {
      ca: pinnedPem, minVersion: "TLSv1.3", maxPayload: MAX_DIST_HOST_MESSAGE_BYTES, perMessageDeflate: false, handshakeTimeout: o.timeoutMs ?? 6000,
      headers: { authorization: `Bearer ${token}` },
      checkServerIdentity: (_h: string, cert: { raw: Buffer }) => (fingerprintOfDer(cert.raw) === fp ? undefined : new Error("certificate does not match the pinned host")),
    } as unknown as WebSocket.ClientOptions;
    const ws = new WebSocket(`wss://${hostPart(ep.host)}:${ep.port}/dist/ws`, opts);
    let msg: (t: string) => void = () => undefined; let closed: (r: string) => void = () => undefined; let opened = false;
    ws.on("message", (d, bin) => { if (!bin) msg(d.toString("utf8")); });
    ws.on("unexpected-response", (_q, res) => { res.resume(); reject(new DistError(res.statusCode === 401 ? "unauthorised" : "unavailable", res.statusCode === 401 ? "This computer's pairing was revoked or has expired. Pair again." : `The master refused the connection (${res.statusCode})`)); });
    ws.on("error", (e) => { if (!opened) reject(new DistError("disconnected", /pinned|certificate/i.test(String(e.message)) ? "The master's certificate changed. Pair again only if you expect this." : `Could not reach the master: ${e.message}`)); });
    ws.on("close", (c, r) => closed(r.toString() || `connection closed (code ${c})`));
    ws.on("open", () => {
      opened = true;
      resolve({ send: (t) => { if (ws.readyState !== ws.OPEN) return false; ws.send(t); return ws.bufferedAmount < 256 * 1024; }, onMessage: (cb) => { msg = cb; }, onClose: (cb) => { closed = cb; }, close: () => { try { ws.close(); } catch { /* gone */ } } });
    });
  });
}
