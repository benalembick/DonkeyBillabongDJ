/** Main-thread handle for one live-stretch voice (see src/audio/pk-stretch-processor.ts). Looks enough like an AudioBufferSourceNode for the sampler's voice handling. */
export class LiveSource {
  private node: AudioWorkletNode; onended: (() => void) | null = null; private ratio: number;
  /** `channels` is the already-cut region; `srcRate` its sample rate (the context rate may differ). tempo: source speed (1/stretch); semis: pitch shift. */
  constructor(ctx: BaseAudioContext, channels: Float32Array[], srcRate: number, o: { loop: boolean; tempo: number; semis: number; startAt: number }) {
    this.ratio = srcRate / ctx.sampleRate;
    const k = 12 * Math.log2(this.ratio);
    this.node = new AudioWorkletNode(ctx, "pk-stretch", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { channels, from: 0, to: channels[0]!.length, loop: o.loop, tempo: o.tempo * this.ratio, semis: o.semis + k, startAt: o.startAt } });
    this.node.port.onmessage = () => this.onended?.();
  }
  connect(dest: AudioNode): void { this.node.connect(dest); }
  set(p: { tempo?: number; semis?: number }): void { this.node.port.postMessage({ type: "set", tempo: p.tempo === undefined ? undefined : p.tempo * this.ratio, semis: p.semis === undefined ? undefined : p.semis + 12 * Math.log2(this.ratio) }); }
  stop(when?: number): void { this.node.port.postMessage({ type: "stop", at: when ?? 0 }); }
  disconnect(): void { try { this.node.disconnect(); this.node.port.onmessage = null; this.node.port.close(); } catch { /* ok */ } }
}
