/** Minimal in-memory Web Audio for graph/voice-management tests (no sound is produced; it records what was built and scheduled). */
export class FakeParam {
  value: number; events: { type: string; v?: number; t: number; tc?: number }[] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, t: number) { this.events.push({ type: "set", v, t }); this.value = v; return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push({ type: "lin", v, t }); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push({ type: "exp", v, t }); return this; }
  setTargetAtTime(v: number, t: number, tc: number) { this.events.push({ type: "target", v, t, tc }); this.value = v; return this; }
  cancelScheduledValues(t: number) { this.events.push({ type: "cancel", t }); return this; }
  cancelAndHoldAtTime(t: number) { this.events.push({ type: "hold", t }); return this; }
  last(type: string) { return [...this.events].reverse().find((e) => e.type === type); }
}
export class FakeNode {
  out = new Set<unknown>(); disconnected = false;
  constructor(readonly ctx: FakeCtx, readonly kind: string) { ctx.nodes.push(this); }
  connect<T>(dest: T): T { this.out.add(dest); return dest; }
  disconnect(dest?: unknown) { if (dest) this.out.delete(dest); else { this.out.clear(); this.disconnected = true; } }
}
export class FakeGain extends FakeNode { gain = new FakeParam(1); constructor(c: FakeCtx) { super(c, "gain"); } }
export class FakeOsc extends FakeNode {
  type = "sine"; frequency = new FakeParam(440); detune = new FakeParam(0); started: number | null = null; stoppedAt: number | null = null; onended: (() => void) | null = null;
  constructor(c: FakeCtx) { super(c, "osc"); c.oscs.push(this); }
  start(t = 0) { this.started = t; } stop(t = 0) { this.stoppedAt = this.stoppedAt === null ? t : Math.min(this.stoppedAt, t); }
  end() { this.onended?.(); }
}
export class FakeSrc extends FakeNode {
  buffer: unknown = null; loop = false; loopStart = 0; loopEnd = 0; playbackRate = new FakeParam(1); startArgs: number[] = []; started: number | null = null; stoppedAt: number | null = null; onended: (() => void) | null = null;
  constructor(c: FakeCtx) { super(c, "bufsrc"); c.oscs.push(this as unknown as FakeOsc); }
  start(t = 0, offset?: number, duration?: number) { this.started = t; this.startArgs = [t, offset ?? 0, duration ?? -1]; } stop(t = 0) { this.stoppedAt = this.stoppedAt === null ? t : Math.min(this.stoppedAt, t); }
  end() { this.onended?.(); }
}
export class FakeConst extends FakeNode { offset = new FakeParam(0); constructor(c: FakeCtx) { super(c, "const"); } start() {} stop() {} }
export class FakeBiquad extends FakeNode { type = "lowpass"; frequency = new FakeParam(350); Q = new FakeParam(1); gain = new FakeParam(0); constructor(c: FakeCtx) { super(c, "biquad"); } }
export class FakePan extends FakeNode { pan = new FakeParam(0); constructor(c: FakeCtx) { super(c, "pan"); } }
export class FakeConv extends FakeNode { buffer: unknown = null; constructor(c: FakeCtx) { super(c, "conv"); } }
export class FakeDelay extends FakeNode { delayTime = new FakeParam(0); constructor(c: FakeCtx) { super(c, "delay"); } }
export class FakeComp extends FakeNode { threshold = new FakeParam(-24); knee = new FakeParam(30); ratio = new FakeParam(12); attack = new FakeParam(0.003); release = new FakeParam(0.25); constructor(c: FakeCtx) { super(c, "comp"); } }
export class FakeAnalyser extends FakeNode {
  fftSize = 2048; peak = 0; constructor(c: FakeCtx) { super(c, "analyser"); }
  getFloatTimeDomainData(a: Float32Array) { a.fill(0); a[0] = this.peak; }
}
export class FakeCtx {
  currentTime = 0; sampleRate = 48000; state = "running"; baseLatency = 0.01; outputLatency = 0.02;
  nodes: FakeNode[] = []; oscs: FakeOsc[] = [];
  createGain() { return new FakeGain(this); } createOscillator() { return new FakeOsc(this); } createBufferSource() { return new FakeSrc(this); }
  createConstantSource() { return new FakeConst(this); } createBiquadFilter() { return new FakeBiquad(this); } createStereoPanner() { return new FakePan(this); }
  createConvolver() { return new FakeConv(this); } createDelay() { return new FakeDelay(this); } createDynamicsCompressor() { return new FakeComp(this); } createAnalyser() { return new FakeAnalyser(this); }
  createBuffer(ch: number, len: number, rate: number) { const d = Array.from({ length: ch }, () => new Float32Array(len)); return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: (i: number) => d[i]! }; }
  /** Every voice source that has been started and not yet ended. */
  live() { return this.oscs.filter((o) => o.started !== null && !o.disconnected); }
}
export const asCtx = (c: FakeCtx) => c as unknown as BaseAudioContext;
