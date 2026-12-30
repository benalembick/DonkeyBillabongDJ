/** A recording tap on any node of the shared audio graph: the same capture worklet the master recorder uses, one instance per tap. */
import type { CaptureSource } from "../../recording/MasterRecorder";

export interface TapCapture extends CaptureSource { dispose(): void }
export type TapCaptureFactory = (ctx: BaseAudioContext, source: AudioNode) => TapCapture | null;

/** Real implementation. Costs nothing until `startMasterCapture` is called; the worklet is idle (it only copies samples while recording). */
export const workletTapCapture: TapCaptureFactory = (ctx, source) => {
  let node: AudioWorkletNode; let silent: GainNode;
  try {
    node = new AudioWorkletNode(ctx, "dbdj-mix-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
    silent = ctx.createGain(); silent.gain.value = 0;
    source.connect(node); node.connect(silent); silent.connect(ctx.destination);
  } catch { return null; }
  let listener: ((d: Float32Array, f: number) => void) | null = null; let onStopped: (() => void) | null = null;
  node.port.onmessage = (e: MessageEvent<{ type: string; data?: Float32Array; frame?: number }>) => {
    if (e.data.type === "chunk" && e.data.data) listener?.(e.data.data, e.data.frame ?? 0);
    else if (e.data.type === "stopped") onStopped?.();
  };
  return {
    getStatus: () => ({ sampleRate: ctx.sampleRate }),
    startMasterCapture: (l) => { listener = l; node.port.postMessage({ type: "start" }); },
    pauseMasterCapture: () => node.port.postMessage({ type: "pause" }),
    resumeMasterCapture: () => node.port.postMessage({ type: "resume" }),
    stopMasterCapture: () => new Promise<void>((res) => { const t = setTimeout(() => { listener = null; onStopped = null; res(); }, 1000); onStopped = () => { clearTimeout(t); listener = null; onStopped = null; res(); }; node.port.postMessage({ type: "stop" }); }),
    dispose: () => { try { source.disconnect(node); } catch { /* ok */ } try { node.disconnect(); silent.disconnect(); } catch { /* ok */ } node.port.onmessage = null; },
  };
};
