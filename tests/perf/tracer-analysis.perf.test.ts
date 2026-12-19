/** Track Tracer analysis speed on a 6-minute synthetic track (a guard against accidental O(n²) regressions, not an accuracy test). */
import { expect, it } from "vitest";
import { analyseReference } from "../../src/tracer/analysis/analyse";
import { BPM, RATE, STANDARD, synth } from "../tracer-fixtures";

it("analyses ~6 minutes of audio in a few seconds", async () => {
  const { mono } = synth([...STANDARD, ...STANDARD].map((l, i) => ({ ...l, name: `${l.name}${i}` })));
  const t = performance.now(); const r = await analyseReference(mono, RATE, { bpm: BPM, firstBeat: 0, beatsPerBar: 4 }); const ms = performance.now() - t;
  expect(r.sections.length).toBeGreaterThan(6); expect(ms).toBeLessThan(25_000);
}, 60_000);
