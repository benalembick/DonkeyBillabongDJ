/**
 * Streaming time-stretch and pitch-shift core (WP18A). Pure and allocation-free after construction, so it runs inside an AudioWorklet
 * (src/audio/pk-stretch-processor.ts) and is also tested directly in Node.
 *
 * Granular WSOLA: Hann grains of N samples are placed every N/2 output samples. Output hop is fixed; the SOURCE position advances by
 * `tempo` source samples per output sample (tempo 0.5 = half speed, twice as long). Each grain reads the source at `pitch` source samples
 * per grain sample (resampling inside the grain), so pitch and tempo are independent and can change at any time (they take effect at the
 * next grain). Each grain's start is nudged within a small window to the position whose waveform best continues the previous grain
 * (normalised cross-correlation), which keeps periodic material from phasing. Zero look-ahead: the first sample is available immediately.
 */
export interface StretchOptions { from: number; to: number; loop: boolean; tempo: number; semis: number; grain?: number }

export class StretchCore {
  private readonly N: number; private readonly H: number; private readonly win: Float32Array;
  private readonly nch: number; private readonly len: number;
  private readonly acc: Float32Array[]; private readonly mask: number;
  private from: number; private to: number; private loop: boolean;
  private tempo: number; private pitch: number;
  private srcPos: number; private prevStart = 0; private havePrev = false;
  private outIndex = 0; private nextGrain = 0; private endAt = -1;
  done = false;

  constructor(private readonly src: Float32Array[], opts: StretchOptions) {
    this.nch = Math.min(2, src.length); this.len = src[0]!.length;
    this.N = opts.grain ?? 2048; this.H = this.N / 2;
    this.win = new Float32Array(this.N); for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / this.N);
    let size = 1; while (size < this.N * 4) size <<= 1;
    this.acc = Array.from({ length: this.nch }, () => new Float32Array(size)); this.mask = size - 1;
    this.from = Math.max(0, Math.min(this.len - 1, opts.from)); this.to = Math.max(this.from + 1, Math.min(this.len, opts.to)); this.loop = opts.loop;
    this.tempo = Math.max(0.1, Math.min(8, opts.tempo)); this.pitch = Math.pow(2, Math.max(-36, Math.min(36, opts.semis)) / 12);
    this.srcPos = this.from;
  }
  setTempo(t: number): void { this.tempo = Math.max(0.1, Math.min(8, t)); }
  setSemis(s: number): void { this.pitch = Math.pow(2, Math.max(-36, Math.min(36, s)) / 12); }
  /** Output samples produced so far. */
  get produced(): number { return this.outIndex; }

  private at(ch: number, pos: number): number {
    const a = this.src[Math.min(ch, this.src.length - 1)]!; let p = pos;
    if (this.loop) { const L = this.to - this.from; p = this.from + (((p - this.from) % L) + L) % L; } else if (p < this.from || p >= this.to - 1) return p >= this.to - 1 && p < this.to ? a[this.to - 1]! : 0;
    const i = Math.floor(p), f = p - i; const b = this.loop && i + 1 >= this.to ? this.from : Math.min(i + 1, this.len - 1);
    return a[i]! + (a[b]! - a[i]!) * f;
  }
  private nn(pos: number): number { // nearest-neighbour mono read for the correlation search
    let p = Math.round(pos); if (this.loop) { const L = this.to - this.from; p = this.from + (((p - this.from) % L) + L) % L; } else if (p < this.from || p >= this.to) return 0;
    return this.src[0]![p]!;
  }

  private makeGrain(): void {
    const N = this.N, H = this.H, P = this.pitch;
    let start = this.srcPos;
    if (this.havePrev) {
      // Where the previous grain's own signal would continue from, and the candidate start nearest the tempo-driven target.
      const cont = this.prevStart + H * P; const tol = Math.max(64, Math.min(512, Math.round(this.N * 0.25)));
      let best = -Infinity, bestD = 0; const M = 256;
      for (let d = -tol; d <= tol; d += 4) {
        let xy = 0, xx = 0, yy = 0;
        for (let i = 0; i < M; i += 4) { const x = this.nn(cont + i * P), y = this.nn(start + d + i * P); xy += x * y; xx += x * x; yy += y * y; }
        const c = xy / Math.sqrt(xx * yy + 1e-9) - Math.abs(d) * 1e-5;
        if (c > best) { best = c; bestD = d; }
      }
      start += bestD;
    }
    if (!this.loop && start >= this.to) { this.endAt = this.nextGrain * H; this.nextGrain++; return; } // nothing left to read: let the tail drain
    const base = this.nextGrain * H;
    for (let c = 0; c < this.nch; c++) {
      const out = this.acc[c]!;
      for (let j = 0; j < N; j++) out[(base + j) & this.mask]! += this.at(c, start + j * P) * this.win[j]!;
    }
    this.prevStart = start; this.havePrev = true; this.nextGrain++;
    this.srcPos += H * this.tempo;
    if (this.loop) { const L = this.to - this.from; if (this.srcPos >= this.to) this.srcPos = this.from + ((this.srcPos - this.from) % L); }
  }

  /** Fill `out` (1 or 2 arrays of equal length). Returns false once the source has been fully played (and the tail drained). */
  process(out: Float32Array[], n: number): boolean {
    for (let i = 0; i < n; i++) {
      if (this.done) { for (const o of out) o[i] = 0; continue; }
      if (this.outIndex >= this.nextGrain * this.H && this.endAt < 0) this.makeGrain();
      if (this.endAt >= 0 && this.outIndex >= this.endAt + this.N) { this.done = true; for (const o of out) o[i] = 0; continue; }
      const k = this.outIndex & this.mask;
      for (let c = 0; c < out.length; c++) { const a = this.acc[Math.min(c, this.nch - 1)]!; out[c]![i] = a[k]!; }
      for (let c = 0; c < this.nch; c++) this.acc[c]![k] = 0;
      this.outIndex++;
    }
    return !this.done;
  }
}
