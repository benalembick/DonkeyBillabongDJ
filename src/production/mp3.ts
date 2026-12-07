import { createMp3Encoder } from "wasm-media-encoders";
import type { RenderPcm } from "./wav";

/** Rates the MP3 encoder takes directly; anything else is rendered at 44.1 kHz first. */
export const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

/** Loudest absolute sample (0 = silent). */
export function peakOf(pcm: RenderPcm): number {
  let peak = 0;
  for (const data of pcm.right ? [pcm.left, pcm.right] : [pcm.left]) for (let i = 0; i < data.length; i++) { const v = data[i] < 0 ? -data[i] : data[i]; if (v > peak) peak = v; }
  return peak;
}

/**
 * Encodes PCM (stereo, or mono when `right` is omitted) as a 320 kbps CBR MP3. Works in chunks and yields
 * between them, so a long arrangement doesn't freeze the window.
 */
export async function encodeMp3(pcm: RenderPcm): Promise<ArrayBuffer> {
  if (!MP3_RATES.includes(pcm.sampleRate)) throw new Error(`MP3 can't be written at ${pcm.sampleRate} Hz`);
  const encoder = await createMp3Encoder();
  const channels = pcm.right ? [pcm.left, pcm.right] : [pcm.left];
  encoder.configure({ sampleRate: pcm.sampleRate, channels: channels.length as 1 | 2, bitrate: 320 });
  const frames = Math.min(...channels.map((c) => c.length)); const chunk = 1152 * 40; const parts: Uint8Array[] = []; let bytes = 0;
  const keep = (out: Uint8Array) => { if (out.length) { const copy = out.slice(); parts.push(copy); bytes += copy.length; } };
  for (let from = 0; from < frames; from += chunk) {
    const to = Math.min(frames, from + chunk);
    // Clamp: gain and NORMALIZE can push peaks past full scale.
    keep(encoder.encode(channels.map((c) => { const part = c.slice(from, to); for (let i = 0; i < part.length; i++) part[i] = Math.max(-1, Math.min(1, part[i])); return part; })));
    if ((from / chunk) % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  keep(encoder.finalize());
  const out = new Uint8Array(bytes); let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out.buffer;
}
