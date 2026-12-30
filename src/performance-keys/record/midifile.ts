/** Standard MIDI File (format 0/1) writing and reading for Performance Keys takes. Pure: bytes in, bytes out. */
export interface MidiNote { start: number; len: number; pitch: number; vel: number; /** 0-based channel. */ ch?: number }
export interface MidiSong { bpm: number; notes: MidiNote[]; ppq: number; name?: string }

const vlq = (n: number): number[] => { let v = Math.max(0, Math.round(n)); const out = [v & 0x7f]; while ((v >>= 7) > 0) out.unshift((v & 0x7f) | 0x80); return out; };
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const text = (s: string) => [...new TextEncoder().encode(s)];

/** Notes are in beats (quarter notes). One tempo track + one note track. */
export function writeSmf(song: MidiSong): Uint8Array {
  const ppq = song.ppq || 480;
  const us = Math.round(60_000_000 / Math.max(20, Math.min(400, song.bpm || 120)));
  const tempo = [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, ...(song.name ? [0, 0xff, 0x03, ...vlq(text(song.name).length), ...text(song.name)] : []), 0, 0xff, 0x2f, 0];
  const ev: { t: number; order: number; bytes: number[] }[] = [];
  for (const n of song.notes) {
    const ch = (n.ch ?? 0) & 15, p = Math.max(0, Math.min(127, Math.round(n.pitch))), v = Math.max(1, Math.min(127, Math.round(n.vel)));
    const on = Math.max(0, Math.round(n.start * ppq)), off = on + Math.max(1, Math.round(n.len * ppq));
    ev.push({ t: on, order: 1, bytes: [0x90 | ch, p, v] }, { t: off, order: 0, bytes: [0x80 | ch, p, 0] });
  }
  ev.sort((a, b) => a.t - b.t || a.order - b.order);
  const body: number[] = []; let last = 0;
  for (const e of ev) { body.push(...vlq(e.t - last), ...e.bytes); last = e.t; }
  body.push(0, 0xff, 0x2f, 0);
  const trk = (d: number[]) => [0x4d, 0x54, 0x72, 0x6b, ...u32(d.length), ...d];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...u32(6), ...u16(1), ...u16(2), ...u16(ppq), ...trk(tempo), ...trk(body)]);
}

export type ReadResult = { ok: true; song: MidiSong } | { ok: false; error: string };
/** Reads format 0 or 1 files (ticks per quarter note only). Everything else is refused with a reason rather than guessed. */
export function readSmf(bytes: Uint8Array): ReadResult {
  try {
    if (bytes.length < 14 || bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64) return { ok: false, error: "This is not a MIDI file." };
    if (bytes.length > 8 * 1024 * 1024) return { ok: false, error: "This MIDI file is too large." };
    const be16 = (i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
    const be32 = (i: number) => ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0;
    const format = be16(8), ntrk = be16(10), div = be16(12);
    if (format > 1) return { ok: false, error: "Only single-track and multi-track MIDI files are supported." };
    if (div & 0x8000) return { ok: false, error: "SMPTE-timed MIDI files are not supported." };
    let pos = 8 + be32(4), bpm = 120, name: string | undefined; const notes: MidiNote[] = [];
    for (let t = 0; t < ntrk && pos + 8 <= bytes.length; t++) {
      if (bytes[pos] !== 0x4d || bytes[pos + 1] !== 0x54 || bytes[pos + 2] !== 0x72 || bytes[pos + 3] !== 0x6b) return { ok: false, error: "The MIDI file is damaged (bad track header)." };
      const len = be32(pos + 4); let i = pos + 8; const end = Math.min(bytes.length, i + len); pos = i + len;
      let tick = 0, run = 0; const open = new Map<number, { t: number; vel: number }>();
      const rd = (): number => { let v = 0; for (let k = 0; k < 4; k++) { const b = bytes[i++]; if (b === undefined) throw new Error("truncated"); v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return v; };
      while (i < end) {
        tick += rd(); let st = bytes[i]!;
        if (st < 0x80) st = run; else { i++; if (st < 0xf0) run = st; }
        if (st === 0xff) { const ty = bytes[i++]!; const l = rd(); if (ty === 0x51 && l === 3 && t === 0) bpm = 60_000_000 / ((bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!); if (ty === 0x03 && !name) name = new TextDecoder().decode(bytes.slice(i, i + l)).slice(0, 80); i += l; if (ty === 0x2f) break; }
        else if (st === 0xf0 || st === 0xf7) { i += rd(); }
        else {
          const hi = st & 0xf0, ch = st & 15;
          if (hi === 0xc0 || hi === 0xd0) { i += 1; continue; }
          const a = bytes[i++]!, b = bytes[i++]!;
          const key = ch * 128 + a;
          if (hi === 0x90 && b > 0) open.set(key, { t: tick, vel: b });
          else if (hi === 0x80 || hi === 0x90) { const o = open.get(key); if (o) { open.delete(key); notes.push({ start: o.t / div, len: Math.max(1 / div, (tick - o.t) / div), pitch: a, vel: o.vel, ch }); } }
        }
        if (notes.length > 50_000) return { ok: false, error: "This MIDI file has too many notes." };
      }
    }
    notes.sort((x, y) => x.start - y.start || x.pitch - y.pitch);
    return { ok: true, song: { bpm: Math.max(20, Math.min(400, bpm)), notes, ppq: div, ...(name ? { name } : {}) } };
  } catch (e) { return { ok: false, error: `The MIDI file could not be read (${String(e)}).` }; }
}
