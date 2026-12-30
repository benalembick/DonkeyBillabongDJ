/**
 * Performance mixer strip: instrument sum → tone shelves → channel gain (volume × mute) → pan → limiter → meter → routing.
 * Routing: master (the existing "keys" studio bus), headphone cue only (the existing monitor/cue output), or both.
 * The strip is independent of the deck crossfader (studio buses bypass the deck faders).
 */
export type Routing = "master" | "cue" | "both";

export class PerformanceMixer {
  readonly input: GainNode;
  private low: BiquadFilterNode;
  private high: BiquadFilterNode;
  private channel: GainNode;
  private panner: StereoPannerNode;
  private limiter: DynamicsCompressorNode;
  private meter: AnalyserNode;
  private toMaster: GainNode;
  private toCue: GainNode;
  private meterBuf: Float32Array<ArrayBuffer>;
  private volume = 0.5;
  private muted = false;
  private routing: Routing = "master";
  private clipHold = 0;

  constructor(private readonly ctx: BaseAudioContext, master: AudioNode, private cue: AudioNode | null) {
    this.input = ctx.createGain();
    this.low = ctx.createBiquadFilter(); this.low.type = "lowshelf"; this.low.frequency.value = 200; this.low.gain.value = 0;
    this.high = ctx.createBiquadFilter(); this.high.type = "highshelf"; this.high.frequency.value = 4000; this.high.gain.value = 0;
    this.channel = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    // Output limiter: fast, high ratio. Conservative default levels mean it should rarely work.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3; this.limiter.knee.value = 0; this.limiter.ratio.value = 20; this.limiter.attack.value = 0.002; this.limiter.release.value = 0.1;
    this.meter = ctx.createAnalyser(); this.meter.fftSize = 512;
    this.meterBuf = new Float32Array(this.meter.fftSize);
    this.toMaster = ctx.createGain(); this.toCue = ctx.createGain();
    this.input.connect(this.low); this.low.connect(this.high); this.high.connect(this.channel); this.channel.connect(this.panner); this.panner.connect(this.limiter);
    this.limiter.connect(this.meter); this.limiter.connect(this.toMaster); this.limiter.connect(this.toCue);
    this.toMaster.connect(master); if (cue) this.toCue.connect(cue);
    this.apply();
  }

  /** Channel level: volume is squared so the default (0.5) is a conservative −12 dB and the top is unity. */
  private channelGain(): number { return this.muted ? 0 : this.volume * this.volume; }

  private apply(): void {
    const t = this.ctx.currentTime;
    this.channel.gain.setTargetAtTime(this.channelGain(), t, 0.015);
    const m = this.routing === "master" || this.routing === "both";
    const c = (this.routing === "cue" || this.routing === "both") && this.cue !== null;
    this.toMaster.gain.setTargetAtTime(m ? 1 : 0, t, 0.015);
    this.toCue.gain.setTargetAtTime(c ? 1 : 0, t, 0.015);
  }

  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); this.apply(); }
  setMuted(m: boolean): void { this.muted = m; this.apply(); }
  setPan(p: number): void { this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, p)), this.ctx.currentTime, 0.015); }
  setTone(lowDb: number, highDb: number): void { const t = this.ctx.currentTime; this.low.gain.setTargetAtTime(Math.max(-12, Math.min(12, lowDb)), t, 0.02); this.high.gain.setTargetAtTime(Math.max(-12, Math.min(12, highDb)), t, 0.02); }
  setRouting(r: Routing): void { this.routing = r; this.apply(); }
  /** The cue output became available/unavailable (e.g. audio device changed). */
  setCue(node: AudioNode | null): void {
    try { this.toCue.disconnect(); } catch { /* ok */ }
    this.cue = node; if (node) this.toCue.connect(node);
    this.apply();
  }
  getRouting(): Routing { return this.routing; }
  /** Recording taps: before the strip (instrument sum) and after the fader, tone, pan and limiter (what is sent to master/cue). */
  get tapPre(): AudioNode { return this.input; }
  get tapPost(): AudioNode { return this.limiter; }

  /** Peak 0..1 since last call and a clip flag that holds ~1.5 s. */
  level(): { peak: number; clipped: boolean } {
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let p = 0; for (let i = 0; i < this.meterBuf.length; i++) { const a = Math.abs(this.meterBuf[i]!); if (a > p) p = a; }
    const now = performance.now();
    if (p >= 0.98) this.clipHold = now + 1500;
    return { peak: p, clipped: now < this.clipHold };
  }

  dispose(): void { for (const n of [this.input, this.low, this.high, this.channel, this.panner, this.limiter, this.meter, this.toMaster, this.toCue]) { try { n.disconnect(); } catch { /* ok */ } } }
}
