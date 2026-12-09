/**
 * Stereo master-output capture worklet. The node is tapped after the master clip guard and feeds a
 * silent destination, so it records exactly the audience mix without headphone cue audio.
 * One transferable allocation is made per block; no file or encoder work runs on the audio thread.
 */
interface MixCaptureScope {
  currentFrame: number;
  registerProcessor(name: string, ctor: unknown): void;
  AudioWorkletProcessor: new () => { readonly port: MessagePort };
}
const mixScope = globalThis as unknown as MixCaptureScope;
type CaptureMessage = { type: "start" } | { type: "pause" } | { type: "resume" } | { type: "stop" };
const BLOCK_FRAMES = 4096;

class MixCaptureProcessor extends mixScope.AudioWorkletProcessor {
  private active = false;
  private paused = false;
  private block = new Float32Array(BLOCK_FRAMES * 2);
  private frames = 0;
  private firstFrame = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<CaptureMessage>) => {
      const message = event.data;
      if (message.type === "start") { this.active = true; this.paused = false; this.frames = 0; }
      else if (message.type === "pause") { this.flush(); this.paused = true; }
      else if (message.type === "resume") this.paused = false;
      else if (message.type === "stop") { this.flush(); this.active = false; this.paused = false; this.port.postMessage({ type: "stopped" }); }
    };
  }

  private flush(): void {
    if (!this.frames) return;
    const data = this.frames === BLOCK_FRAMES ? this.block : this.block.slice(0, this.frames * 2);
    this.port.postMessage({ type: "chunk", frame: this.firstFrame, frames: this.frames, data }, [data.buffer]);
    this.block = new Float32Array(BLOCK_FRAMES * 2);
    this.frames = 0;
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.active || this.paused) return true;
    const input = inputs[0];
    const left = input?.[0];
    const right = input?.[1] ?? left;
    const count = left?.length ?? 128;
    for (let i = 0; i < count; i++) {
      if (!this.frames) this.firstFrame = mixScope.currentFrame + i;
      const at = this.frames * 2;
      this.block[at] = left?.[i] ?? 0;
      this.block[at + 1] = right?.[i] ?? this.block[at];
      this.frames++;
      if (this.frames === BLOCK_FRAMES) this.flush();
    }
    return true;
  }
}

mixScope.registerProcessor("dbdj-mix-capture", MixCaptureProcessor);
