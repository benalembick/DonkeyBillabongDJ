/// <reference lib="webworker" />
// Background DSP for prepared sample variants (WP10). Pure: PCM in, PCM out; never touches the audio graph or a deck.
import { processChannels, processFormant, type StretchQuality } from "./stretch";

interface Job { jobId: number; channels: Float32Array[]; rate: number; semis: number; stretch: number; formant: boolean; quality: StretchQuality }
const scope = self as unknown as { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage(m: unknown, t?: Transferable[]): void };
scope.onmessage = async (e) => {
  const j = e.data;
  try {
    const out = j.formant && Math.abs(j.semis) > 1e-6
      ? (await processFormant(j.channels, j.rate, { semis: j.semis, stretch: j.stretch, quality: j.quality })).channels
      : processChannels(j.channels, j.rate, { semis: j.semis, stretch: j.stretch, quality: j.quality });
    scope.postMessage({ jobId: j.jobId, channels: out }, out.map((c) => c.buffer));
  } catch (err) { scope.postMessage({ jobId: j.jobId, error: String(err) }); }
};
