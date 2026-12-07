/**
 * Runs the real deck AudioWorklet (src/audio/deck-processor.ts) offline with a fake worklet scope whose
 * audio clock (`currentTime`) advances one render quantum per process() call — so scheduled (`at`) messages
 * can be measured. Same approach as tests/keylock.test.ts.
 */
export const SR = 48000;
export const BLOCK = 128;
export const QUANTUM_S = BLOCK / SR;

interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
let Deck: (new () => Processor) | null = null;
const g = globalThis as Record<string, unknown>;

export async function loadWorklet(): Promise<void> {
  if (Deck) return;
  g.sampleRate = SR;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class {
    port = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: () => undefined };
  };
  g.registerProcessor = (_name: string, ctor: new () => Processor) => (Deck = ctor);
  const worklet = "../../src/audio/deck-processor";
  await import(/* @vite-ignore */ worklet);
}

export const audioClock = {
  get now(): number {
    return g.currentTime as number;
  },
  reset(t = 0): void {
    g.currentTime = t;
  },
  /** Advance one render quantum (call after every deck has processed the block). */
  step(): void {
    g.currentTime = (g.currentTime as number) + QUANTUM_S;
  },
};

/** One deck worklet with a track, optional separated stems, and block rendering. */
export function makeDeck(channels: Float32Array[]) {
  if (!Deck) throw new Error("loadWorklet() first");
  const d = new Deck();
  const send = (m: Record<string, unknown>) => d.port.onmessage!({ data: m });
  send({ type: "load", channels, srcRate: SR, seq: 1 });
  const L = new Float32Array(BLOCK);
  const R = new Float32Array(BLOCK);
  return {
    send,
    /** Render one quantum (does not advance the clock). Returns a copy of the left channel. */
    block(): Float32Array {
      d.process([], [[L, R]]);
      return L.slice();
    },
    /**
     * Separated stems for the whole track: [vocals, drums, bass] per channel (instruments = mix − others,
     * as the real separator delivers), interleaved Int16 [vL vR dL dR bL bR], one region per `stride` frames.
     */
    stems(vocals: Float32Array, drums: Float32Array, bass: Float32Array, stride = SR): void {
      const n = vocals.length;
      const regions = Math.ceil(n / stride);
      send({ type: "stemsInit", stride, regions, rate: SR });
      for (let r = 0; r < regions; r++) {
        const data = new Int16Array(stride * 6);
        for (let i = 0; i < stride && r * stride + i < n; i++) {
          const j = r * stride + i;
          const q = (x: number) => Math.max(-32767, Math.min(32767, Math.round(x * 32767)));
          data.set([q(vocals[j]), q(vocals[j]), q(drums[j]), q(drums[j]), q(bass[j]), q(bass[j])], i * 6);
        }
        send({ type: "stemsRegion", region: r, data });
      }
    },
  };
}

export const sine = (hz: number, seconds: number, amp = 0.4) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
export const add = (...xs: Float32Array[]) => Float32Array.from({ length: xs[0].length }, (_, i) => xs.reduce((s, x) => s + x[i], 0));
