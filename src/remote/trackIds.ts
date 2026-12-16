/**
 * Opaque track ids for remote clients. Library refs are file paths on the desktop, and a phone must never learn
 * them. An id is a short hash of the ref (cyrb53, collision-checked); the host keeps the id → ref map.
 */
import type { TrackInfo } from "../core/engine/types";

function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Per-install salt so ids are not guessable/comparable across hosts (and not a pure function of the path). */
export class TrackIdIndex {
  private byRef = new Map<string, string>();
  private byId = new Map<string, string>();
  constructor(private salt: number = 0x5eed) {}

  idFor(ref: string): string {
    let id = this.byRef.get(ref);
    if (id) return id;
    let attempt = 0;
    do { id = cyrb53(ref, this.salt + attempt++).toString(36).padStart(10, "0"); } while (this.byId.has(id) && this.byId.get(id) !== ref);
    this.byRef.set(ref, id); this.byId.set(id, ref);
    return id;
  }
  refFor(id: string): string | null { return this.byId.get(id) ?? null; }
  /** Registers every track (call after library changes) so ids from earlier pages still resolve. */
  index(tracks: readonly TrackInfo[]): void { for (const t of tracks) this.idFor(t.ref); }
  get size(): number { return this.byId.size; }
}
