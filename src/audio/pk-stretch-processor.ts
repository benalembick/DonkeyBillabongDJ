/**
 * Performance Keys live time-stretch / pitch-shift voice (AudioWorklet, WP18A). One node per sounding sample note; the work is done by
 * StretchCore (src/performance-keys/sampler/stretchCore.ts), which is allocation-free per block. Tempo and pitch can be changed while it
 * plays (port message) and it starts and stops at audio-clock times, so it behaves like a stoppable buffer source.
 */
import { StretchCore } from "../performance-keys/sampler/stretchCore";

interface Scope { currentTime: number; registerProcessor(name: string, ctor: unknown): void; AudioWorkletProcessor: new (options?: unknown) => { readonly port: MessagePort } }
const scope = globalThis as unknown as Scope;
type Opts = { channels: Float32Array[]; from: number; to: number; loop: boolean; tempo: number; semis: number; startAt: number };
type Msg = { type: "set"; tempo?: number; semis?: number } | { type: "stop"; at: number };

class PkStretchProcessor extends scope.AudioWorkletProcessor {
  private core: StretchCore; private startAt: number; private stopAt = -1; private ended = false;
  constructor(options?: { processorOptions?: Opts }) {
    super(options);
    const o = options!.processorOptions!;
    this.core = new StretchCore(o.channels, { from: o.from, to: o.to, loop: o.loop, tempo: o.tempo, semis: o.semis }); this.startAt = o.startAt;
    this.port.onmessage = (e: MessageEvent<Msg>) => { const m = e.data; if (m.type === "set") { if (m.tempo !== undefined) this.core.setTempo(m.tempo); if (m.semis !== undefined) this.core.setSemis(m.semis); } else if (m.type === "stop") this.stopAt = m.at; };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!; const n = out[0]!.length;
    if (scope.currentTime < this.startAt) return true; // silent until the scheduled start
    if (this.stopAt >= 0 && scope.currentTime >= this.stopAt) { if (!this.ended) { this.ended = true; this.port.postMessage("ended"); } return false; }
    const more = this.core.process(out, n);
    if (!more && !this.ended) { this.ended = true; this.port.postMessage("ended"); return false; }
    return true;
  }
}
scope.registerProcessor("pk-stretch", PkStretchProcessor);
