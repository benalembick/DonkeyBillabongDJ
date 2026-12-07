/**
 * A minimal Web Audio stand-in that records the graph WebAudioEngine builds: node kinds, connections
 * (with output/input indices) and AudioParam automation calls. No audio is rendered — it checks wiring and
 * parameter smoothing; the DSP maths is tested separately (mixerMath) and offline (worklet harness).
 */
export interface ParamCall {
  fn: "setTargetAtTime" | "setValueAtTime" | "linearRampToValueAtTime" | "exponentialRampToValueAtTime";
  value: number;
  time: number;
  tc?: number;
}

export class FakeParam {
  value: number;
  calls: ParamCall[] = [];
  constructor(v = 1) {
    this.value = v;
  }
  setTargetAtTime(value: number, time: number, tc: number) {
    this.calls.push({ fn: "setTargetAtTime", value, time, tc });
    this.value = value;
    return this;
  }
  setValueAtTime(value: number, time: number) {
    this.calls.push({ fn: "setValueAtTime", value, time });
    this.value = value;
    return this;
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.calls.push({ fn: "linearRampToValueAtTime", value, time });
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.calls.push({ fn: "exponentialRampToValueAtTime", value, time });
    this.value = value;
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

let nextId = 1;

export class FakeNode {
  readonly id = nextId++;
  out: { to: FakeNode; output: number; input: number }[] = [];
  channelCount = 2;
  channelCountMode = "max";
  channelInterpretation = "speakers";
  gain = new FakeParam(1);
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  pan = new FakeParam(0);
  type = "";
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  curve: Float32Array | null = null;
  oversample = "none";
  port = { postMessage: (_m: unknown) => undefined, onmessage: null as unknown };
  constructor(readonly kind: string, readonly context: FakeAudioContext) {}
  connect(to: FakeNode | FakeParam, output = 0, input = 0) {
    if (to instanceof FakeNode) this.out.push({ to, output, input });
    return to;
  }
  disconnect() {
    this.out = [];
  }
  getFloatTimeDomainData(buf: Float32Array) {
    buf.fill(this.level);
  }
  /** Analyser: the constant sample value it reports. */
  level = 0;
}

export class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  nodes: FakeNode[] = [];
  currentTime = 0;
  sampleRate = 48000;
  baseLatency = 0.005;
  outputLatency = 0.02;
  state = "running";
  onstatechange: (() => void) | null = null;
  destination: FakeNode;
  audioWorklet = { addModule: async () => undefined };
  constructor() {
    this.destination = this.make("destination");
    (this.destination as unknown as { maxChannelCount: number }).maxChannelCount = 2;
    FakeAudioContext.last = this;
  }
  make(kind: string) {
    const n = new FakeNode(kind, this);
    this.nodes.push(n);
    return n;
  }
  createGain() {
    return this.make("gain");
  }
  createBiquadFilter() {
    return this.make("biquad");
  }
  createAnalyser() {
    return this.make("analyser");
  }
  createWaveShaper() {
    return this.make("waveshaper");
  }
  createChannelSplitter(n = 2) {
    const s = this.make("splitter");
    s.channelCount = n;
    return s;
  }
  createChannelMerger(n = 2) {
    const m = this.make("merger");
    m.channelCount = n;
    return m;
  }
  createDelay() {
    return this.make("delay");
  }
  createConvolver() {
    return this.make("convolver");
  }
  createOscillator() {
    return Object.assign(this.make("oscillator"), { start() {}, stop() {} });
  }
  createBuffer(channels: number, length: number, rate: number) {
    return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: () => new Float32Array(length) };
  }
  getOutputTimestamp() {
    return { contextTime: this.currentTime - 0.025, performanceTime: 0 };
  }
  async resume() {
    this.state = "running";
  }
  async close() {
    this.state = "closed";
  }
}

export class FakeWorkletNode extends FakeNode {
  constructor(ctx: FakeAudioContext, readonly name: string) {
    super("worklet", ctx);
    ctx.nodes.push(this);
  }
}

/** Downstream nodes of `n` reached through connections (breadth first). */
export function downstream(n: FakeNode): FakeNode[] {
  const seen = new Set<FakeNode>();
  const queue = [n];
  while (queue.length) {
    const x = queue.shift()!;
    for (const c of x.out) if (!seen.has(c.to)) {
      seen.add(c.to);
      queue.push(c.to);
    }
  }
  return [...seen];
}
