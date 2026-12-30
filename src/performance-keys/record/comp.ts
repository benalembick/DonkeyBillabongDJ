/**
 * Take comping (WP17D). Several audio takes of the same part are laid on one timeline; the comp picks, region by region, which take is
 * heard. Pure PCM maths (no audio graph): parse a recorded WAV, draw peaks, nudge a take against the others, and render the chosen
 * regions with short equal-power crossfades so a switch between takes does not click.
 */
export interface Pcm { rate: number; channels: Float32Array[] }
export interface CompRegion { /** Take (recording) id the region plays. */ take: string; /** Timeline seconds. */ start: number; end: number }

/** Minimal RIFF/WAVE reader: 16/24-bit PCM and 32-bit float, 1–2 channels. Returns null for anything else. */
export function parseWav(buf: ArrayBuffer): Pcm | null {
  const v = new DataView(buf); if (buf.byteLength < 44 || v.getUint32(0, false) !== 0x52494646 || v.getUint32(8, false) !== 0x57415645) return null;
  let p = 12, fmt: { tag: number; ch: number; rate: number; bits: number } | null = null, data: { at: number; len: number } | null = null;
  while (p + 8 <= buf.byteLength) {
    const id = v.getUint32(p, false), len = v.getUint32(p + 4, true), body = p + 8;
    if (id === 0x666d7420) fmt = { tag: v.getUint16(body, true), ch: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    else if (id === 0x64617461) { data = { at: body, len: Math.min(len, buf.byteLength - body) }; break; }
    p = body + len + (len & 1);
  }
  if (!fmt || !data || fmt.ch < 1 || fmt.ch > 2) return null;
  const bytes = fmt.bits / 8; if (![2, 3, 4].includes(bytes) || (fmt.tag !== 1 && fmt.tag !== 3 && fmt.tag !== 0xfffe)) return null;
  const frames = Math.floor(data.len / (bytes * fmt.ch)); const out = Array.from({ length: fmt.ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < fmt.ch; c++) {
    const o = data.at + (i * fmt.ch + c) * bytes;
    out[c]![i] = bytes === 2 ? v.getInt16(o, true) / 32768 : bytes === 3 ? ((v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16)) / 8388608) : fmt.tag === 3 ? v.getFloat32(o, true) : v.getInt32(o, true) / 2147483648;
  }
  return { rate: fmt.rate, channels: out };
}

/** Min/max pairs per bucket for drawing. */
export function peaksOf(x: Float32Array, buckets: number): Float32Array {
  const out = new Float32Array(buckets * 2); const step = Math.max(1, x.length / buckets);
  for (let b = 0; b < buckets; b++) { let lo = 0, hi = 0; const s = Math.floor(b * step), e = Math.min(x.length, Math.floor((b + 1) * step)); for (let i = s; i < e; i++) { const a = x[i]!; if (a < lo) lo = a; if (a > hi) hi = a; } out[b * 2] = lo; out[b * 2 + 1] = hi; }
  return out;
}

/** Replace whatever the comp played between start and end with `take`; regions stay sorted, non-overlapping and merged when neighbours share a take. */
export function setRegion(regions: CompRegion[], take: string, start: number, end: number): CompRegion[] {
  const a = Math.min(start, end), b = Math.max(start, end); if (b - a < 0.001) return regions;
  const out: CompRegion[] = [];
  for (const r of regions) {
    if (r.end <= a || r.start >= b) { out.push({ ...r }); continue; }
    if (r.start < a) out.push({ ...r, end: a });
    if (r.end > b) out.push({ ...r, start: b });
  }
  out.push({ take, start: a, end: b }); out.sort((x, y) => x.start - y.start);
  const merged: CompRegion[] = [];
  for (const r of out) { const l = merged[merged.length - 1]; if (l && l.take === r.take && Math.abs(l.end - r.start) < 1e-6) l.end = r.end; else merged.push({ ...r }); }
  return merged;
}
export function clearRegion(regions: CompRegion[], start: number, end: number): CompRegion[] {
  const a = Math.min(start, end), b = Math.max(start, end); const out: CompRegion[] = [];
  for (const r of regions) { if (r.end <= a || r.start >= b) { out.push({ ...r }); continue; } if (r.start < a) out.push({ ...r, end: a }); if (r.end > b) out.push({ ...r, start: b }); }
  return out;
}

/**
 * Render the comp. `offsets` (seconds, positive = the take's audio starts later on the timeline) line takes up. Each region fades in and
 * out over `fadeMs` (equal-power) at its edges where it meets another region, so a switch between takes crosses over instead of clicking.
 */
export function renderComp(takes: Map<string, Pcm>, regions: CompRegion[], opts: { offsets?: Map<string, number>; /** Per-take linear gain (0–2); a take that is not listed plays at 1. */ gains?: Map<string, number>; /** Takes that are silenced (their regions stay, so un-muting brings them back). */ muted?: ReadonlySet<string>; fadeMs?: number; rate?: number } = {}): Pcm | null {
  if (!regions.length) return null;
  const rate = opts.rate ?? [...takes.values()][0]?.rate ?? 48000; const fade = Math.max(0, Math.round(((opts.fadeMs ?? 12) / 1000) * rate));
  const total = Math.ceil(Math.max(...regions.map((r) => r.end)) * rate); const nch = 2;
  const out = Array.from({ length: nch }, () => new Float32Array(total));
  const sorted = [...regions].sort((a, b) => a.start - b.start);
  sorted.forEach((r, i) => {
    const t = takes.get(r.take); if (!t || opts.muted?.has(r.take)) return;
    const vol = Math.max(0, Math.min(2, opts.gains?.get(r.take) ?? 1));
    const off = Math.round((opts.offsets?.get(r.take) ?? 0) * rate); const s = Math.max(0, Math.round(r.start * rate)), e = Math.min(total, Math.round(r.end * rate));
    const fadeIn = i > 0 && Math.abs(sorted[i - 1]!.end - r.start) < 0.002 ? fade : 0; const fadeOut = i + 1 < sorted.length && Math.abs(sorted[i + 1]!.start - r.end) < 0.002 ? fade : 0;
    for (let n = s; n < e; n++) {
      const src = n - off; if (src < 0) continue;
      let g = 1; if (fadeIn && n - s < fadeIn) g = Math.sin(((n - s) / fadeIn) * Math.PI / 2); if (fadeOut && e - n <= fadeOut) g = Math.min(g, Math.cos((1 - (e - n) / fadeOut) * Math.PI / 2));
      for (let c = 0; c < nch; c++) { const ch = t.channels[Math.min(c, t.channels.length - 1)]!; if (src < ch.length) out[c]![n]! += ch[src]! * g * vol; }
    }
  });
  return { rate, channels: out };
}

/**
 * Punch-in placement: recording is started when the comp playback reaches `punchStart`, but the capture really begins `startLatencySec`
 * later (the recorder opens its file asynchronously), so the new take's first sample sits at punchStart + latency on the timeline.
 */
export function punchOffset(punchStart: number, startLatencySec: number): number { return Math.max(0, punchStart) + Math.max(0, Math.min(2, startLatencySec)); }
