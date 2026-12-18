import { describe, expect, it } from "vitest";
import { audibleTime } from "../src/audio/audibleTime";

describe("audibleTime", () => {
  it("uses the output timestamp when it is a plausible output latency behind the render clock", () => {
    expect(audibleTime(10, { contextTime: 9.95 }, 0.03, 0.01)).toBe(9.95);
  });
  it("ignores a stuck timestamp (macOS) so the playhead keeps moving", () => {
    expect(audibleTime(30, { contextTime: 0.4 }, 0.03, 0.01)).toBeCloseTo(29.96);
  });
  it("ignores a timestamp ahead of the render clock", () => {
    expect(audibleTime(10, { contextTime: 12 }, 0.02, 0.01)).toBeCloseTo(9.97);
  });
  it("falls back to currentTime minus latency when there is no timestamp, and caps absurd latencies", () => {
    expect(audibleTime(5, undefined, 0.1, 0.01)).toBeCloseTo(4.89);
    expect(audibleTime(5, { contextTime: 0 }, 9, 9)).toBeCloseTo(4.5);
    expect(audibleTime(0.1, undefined, 0.2, 0.2)).toBe(0);
  });
});
