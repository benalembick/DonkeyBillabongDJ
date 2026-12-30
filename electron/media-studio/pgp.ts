/**
 * Just enough OpenPGP to verify a detached RSA signature (v4) against a public key shipped with the app,
 * so engine downloads are signature-checked without adding a dependency. Anything unexpected is rejected.
 */
import { createHash, createPublicKey, createVerify, type KeyObject } from "node:crypto";

const HASHES: Record<number, string> = { 8: "sha256", 9: "sha384", 10: "sha512" };

function dearmor(text: string): Buffer {
  const lines = text.replace(/\r/g, "").split("\n");
  const start = lines.findIndex((l) => l.startsWith("-----BEGIN PGP"));
  const end = lines.findIndex((l) => l.startsWith("-----END PGP"));
  if (start < 0 || end < 0) throw new Error("Not an armoured PGP block");
  const body = lines.slice(start + 1, end);
  const blank = body.indexOf("");
  return Buffer.from(body.slice(blank + 1).filter((l) => !l.startsWith("=")).join(""), "base64");
}

/** First packet with the wanted tag. */
function packet(data: Buffer, wanted: number): Buffer {
  let i = 0;
  while (i < data.length) {
    const head = data[i++];
    if (!(head & 0x80)) throw new Error("Bad PGP packet");
    let tag: number, len: number;
    if (head & 0x40) {
      tag = head & 0x3f;
      const o = data[i++];
      if (o < 192) len = o;
      else if (o < 224) len = ((o - 192) << 8) + data[i++] + 192;
      else if (o === 255) { len = data.readUInt32BE(i); i += 4; }
      else throw new Error("Partial PGP packets aren't supported");
    } else {
      tag = (head >> 2) & 0x0f;
      const type = head & 3;
      if (type === 0) len = data[i++];
      else if (type === 1) { len = data.readUInt16BE(i); i += 2; }
      else if (type === 2) { len = data.readUInt32BE(i); i += 4; }
      else throw new Error("Indeterminate PGP packets aren't supported");
    }
    if (tag === wanted) return data.subarray(i, i + len);
    i += len;
  }
  throw new Error("PGP packet not found");
}

function mpi(b: Buffer, at: number): { value: Buffer; next: number } {
  const bytes = (b.readUInt16BE(at) + 7) >> 3;
  return { value: b.subarray(at + 2, at + 2 + bytes), next: at + 2 + bytes };
}

export function rsaKeyFromArmored(armored: string): KeyObject {
  const k = packet(dearmor(armored), 6);
  if (k[0] !== 4 || (k[5] !== 1 && k[5] !== 3)) throw new Error("Only v4 RSA keys are supported");
  const n = mpi(k, 6);
  const e = mpi(k, n.next);
  return createPublicKey({ key: { kty: "RSA", n: n.value.toString("base64url"), e: e.value.toString("base64url") }, format: "jwk" });
}

/** True only when `signature` (binary detached .sig) is a valid signature of `data` by `key`. */
export function verifyDetached(data: Buffer, signature: Buffer, key: KeyObject): boolean {
  const s = packet(signature, 2);
  if (s[0] !== 4 || s[1] !== 0x00 || (s[2] !== 1 && s[2] !== 3)) return false; // v4, binary document, RSA
  const hash = HASHES[s[3]];
  if (!hash) return false;
  const hashedLen = s.readUInt16BE(4);
  const hashed = s.subarray(0, 6 + hashedLen);
  const unhashedLen = s.readUInt16BE(6 + hashedLen);
  let at = 8 + hashedLen + unhashedLen;
  const left16 = s.subarray(at, at + 2);
  at += 2;
  const trailer = Buffer.alloc(6);
  trailer[0] = 4;
  trailer[1] = 0xff;
  trailer.writeUInt32BE(hashed.length, 2);
  const digest = createHash(hash).update(data).update(hashed).update(trailer).digest();
  if (!digest.subarray(0, 2).equals(left16)) return false;
  const value = mpi(s, at).value;
  const size = Math.ceil((key.asymmetricKeyDetails?.modulusLength ?? 0) / 8);
  const padded = value.length < size ? Buffer.concat([Buffer.alloc(size - value.length), value]) : value;
  return createVerify(hash).update(data).update(hashed).update(trailer).verify(key, padded);
}
