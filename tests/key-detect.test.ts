import { describe, expect, it } from "vitest";
import { detectKey } from "../src/analysis/keyDetect";

const RATE = 44100;
/** Chords (MIDI notes, first = bass) played in turn, two seconds each, with a few harmonics per note. */
function progression(chords: number[][], cents = 0): Float32Array {
  const chord = RATE * 2, out = new Float32Array(chord * chords.length * 2);
  for (let i = 0; i < out.length; i++) {
    for (const note of chords[Math.floor(i / chord) % chords.length]) {
      const hz = 440 * 2 ** ((note - 69 + cents / 100) / 12);
      for (let h = 1; h <= 3; h++) out[i] += (0.08 / h) * Math.sin((2 * Math.PI * hz * h * i) / RATE);
    }
  }
  return out;
}
// i – iv – v – i in A minor, and I – IV – V – I in C major.
const A_MINOR = [[45, 57, 60, 64], [50, 57, 62, 65], [52, 59, 64, 67], [45, 57, 60, 64]];
const C_MAJOR = [[48, 60, 64, 67], [53, 60, 65, 69], [43, 59, 62, 67], [48, 60, 64, 67]];

describe("key detection", () => {
  it("finds a minor and a major key", () => {
    expect(detectKey([progression(A_MINOR)], RATE).key).toBe("Am");
    expect(detectKey([progression(C_MAJOR)], RATE).key).toBe("C");
  });
  it("copes with a recording that is off concert pitch", () => {
    expect(detectKey([progression(A_MINOR, 40)], RATE).key).toBe("Am");
    expect(detectKey([progression(C_MAJOR, -35)], RATE).key).toBe("C");
  });
  it("still finds it under drum-like noise", () => {
    const data = progression(A_MINOR);
    let seed = 1;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647;
      if (i % (RATE / 2) < 3000) data[i] += (seed / 2147483647 - 0.5) * 0.8;
    }
    expect(detectKey([data], RATE).key).toBe("Am");
  });
  it("reports nothing for noise, silence or very short audio", () => {
    let seed = 7;
    const noise = Float32Array.from({ length: RATE * 20 }, () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    expect(detectKey([noise], RATE).key).toBeNull();
    expect(detectKey([new Float32Array(RATE * 20)], RATE).key).toBeNull();
    expect(detectKey([progression(A_MINOR).slice(0, RATE * 4)], RATE).key).toBeNull();
  });
});
