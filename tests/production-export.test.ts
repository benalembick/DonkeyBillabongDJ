import { describe, expect, it } from "vitest";
import { encodeMp3, peakOf } from "../src/production/mp3";

const tone = (rate: number, seconds: number, amp = .5) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => amp * Math.sin(2 * Math.PI * 440 * i / rate));
/** MPEG-1 Layer III frame sync + version/layer bits (0xFFFB / 0xFFFA). */
const firstFrame = (bytes: Uint8Array) => { for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0xff && (bytes[i + 1] & 0xfe) === 0xfa) return i; return -1; };

describe("sample / mix export", () => {
  it("measures the peak, so silent renders can be refused", () => {
    expect(peakOf({ sampleRate: 44100, left: new Float32Array(100) })).toBe(0);
    expect(peakOf({ sampleRate: 44100, left: new Float32Array(100), right: Float32Array.from([0, -.75, .2]) })).toBeCloseTo(.75);
  });

  it("encodes a stereo 44.1 kHz render as MP3 frames of about the right length", async () => {
    const left = tone(44100, 2), right = tone(44100, 2, .3);
    const mp3 = new Uint8Array(await encodeMp3({ sampleRate: 44100, left, right }));
    expect(firstFrame(mp3)).toBeGreaterThanOrEqual(0);
    // 320 kbps × 2 s ≈ 80 kB (plus encoder delay / padding frames).
    expect(mp3.length).toBeGreaterThan(70_000);
    expect(mp3.length).toBeLessThan(100_000);
  });

  it("encodes mono 48 kHz microphone samples and clamps peaks past full scale", async () => {
    const mp3 = new Uint8Array(await encodeMp3({ sampleRate: 48000, left: tone(48000, 1, 1.8) }));
    expect(firstFrame(mp3)).toBeGreaterThanOrEqual(0);
    expect(mp3.length).toBeGreaterThan(30_000);
  });

  it("refuses rates MP3 can't store", async () => {
    await expect(encodeMp3({ sampleRate: 96000, left: tone(96000, .1) })).rejects.toThrow(/96000 Hz/);
  });
});
