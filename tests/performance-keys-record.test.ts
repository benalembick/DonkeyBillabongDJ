/** Performance Keys WP7: take recording, MIDI file round trip, piano-roll edits, draft recovery and Studio-to-Live patterns. */
import { describe, expect, it } from "vitest";
import { PerformanceKeys } from "../src/performance-keys";
import { readSmf, writeSmf } from "../src/performance-keys/record/midifile";
import { NoteHistory, PerformanceRecorder, addNote, bakeGenerated, deleteNotes, loopNotes, moveNotes, notesToPattern, overdub, quantiseLengths, quantiseNotes, sanitiseTake, scaleVelocity, setVelocity, transposeNotes, type RecClock, type TakeNote } from "../src/performance-keys/record/recorder";
import { sanitisePattern } from "../src/performance-keys/rhythm/patterns";

const mem = () => { const s = { v: null as string | null, get: () => s.v, set: (x: string) => { s.v = x; return true; } }; return s; };
const N = (id: number, start: number, pitch: number, len = 0.5, vel = 100): TakeNote => ({ id, start, len, pitch, vel, src: "played" });

function rig(bpm: number | null = 120) {
  let t = 1_000_000; const pk = new PerformanceKeys({ store: mem() });
  const clock: RecClock = { beat: () => 6.5, bpm: () => bpm, key: () => "8A", deck: () => 0, instrument: () => "Warm Pad" };
  const takes = mem(), draft = mem(); const rec = new PerformanceRecorder(pk as never, clock, takes, draft, () => t);
  return { pk, rec, takes, draft, advance: (ms: number) => { t += ms; }, clock };
}

describe("MIDI files", () => {
  it("round-trips notes, tempo and name", () => {
    const notes = [{ start: 0, len: 1, pitch: 60, vel: 100 }, { start: 0.5, len: 0.25, pitch: 64, vel: 80, ch: 1 }, { start: 4, len: 2, pitch: 36, vel: 127 }];
    const r = readSmf(writeSmf({ bpm: 128, notes, ppq: 480, name: "Hello" }));
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.song.bpm).toBeCloseTo(128, 1); expect(r.song.name).toBe("Hello"); expect(r.song.notes.length).toBe(3);
    expect(r.song.notes[1]).toMatchObject({ start: 0.5, pitch: 64, vel: 80, ch: 1 }); expect(r.song.notes[1]!.len).toBeCloseTo(0.25, 3);
  });
  it("refuses damaged and unsupported files with a reason, never throws", () => {
    expect(readSmf(new Uint8Array([1, 2, 3])).ok).toBe(false); const good = writeSmf({ bpm: 120, notes: [{ start: 0, len: 1, pitch: 60, vel: 90 }], ppq: 480 });
    expect(() => readSmf(good.slice(0, 30))).not.toThrow();
    const bad = good.slice(); bad[8] = 0; bad[9] = 2; expect(readSmf(bad)).toMatchObject({ ok: false }); const smpte = good.slice(); smpte[12] = 0xe8; expect(readSmf(smpte)).toMatchObject({ ok: false });
  });
  it("understands running status and note-on velocity 0", () => {
    const trk = [0, 0x90, 60, 100, 96, 60, 0, 0, 0xff, 0x2f, 0]; const f = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk];
    const r = readSmf(Uint8Array.from(f)); expect(r.ok && r.song.notes).toEqual([{ start: 0, len: 1, pitch: 60, vel: 100, ch: 0 }]);
  });
});

describe("recording", () => {
  it("records nothing until started, and what sounded is kept separate from what was pressed", () => {
    const { pk, rec, advance } = rig(); pk.virtualNote(true, 60); advance(100); pk.virtualNote(false, 60); expect(rec.list().length).toBe(0);
    expect(rec.start("A")).toBe(true); expect(rec.start("B")).toBe(false);
    advance(500); pk.virtualNote(true, 60, 90); advance(500); pk.virtualNote(false, 60); advance(250); const t = rec.stop()!;
    expect(t.notes.length).toBe(1); expect(t.notes[0]).toMatchObject({ pitch: 60, vel: 90, src: "virtual" }); expect(t.notes[0]!.start).toBeCloseTo(1, 1); expect(t.notes[0]!.len).toBeCloseTo(1, 1);
    expect(t.input.length).toBe(1); expect(t.input[0]!.pitch).toBe(60); expect(t.bpm).toBe(120); expect(t.key).toBe("8A"); expect(t.instrument).toBe("Warm Pad"); expect(t.barOffset).toBeCloseTo(2.5); expect(t.deck).toBe(0);
    expect(t.events.map((e) => e.text)).toEqual(["Recording started", "Recording stopped"]);
  });
  it("generated notes are marked and scheduled offsets are honoured; held notes are closed at stop", () => {
    const { pk, rec, advance } = rig(60); rec.start(); advance(1000);
    pk.playGenerated({ pitches: [64], velocity: 100, delayMs: 500, durMs: 250, tag: "x" } as never); pk.virtualNote(true, 40); advance(1000); const t = rec.stop()!;
    const g = t.notes.find((n) => n.src === "generated")!; expect(g.start).toBeCloseTo(1.5, 2); expect(g.len).toBeCloseTo(0.25, 2); expect(t.notes.find((n) => n.pitch === 40)!.len).toBeCloseTo(1, 1);
  });
  it("records controller moves (not volume, not tiny changes) and context markers", () => {
    const { pk, rec, advance } = rig(); rec.start(); advance(200); pk.setParam("pk.reverb", 0.8); pk.setParam("pk.reverb", 0.801); pk.setParam("pk.volume", 0.2); rec.mark("Instrument: Pad"); advance(100); rec.stop();
    const t = rec.list()[0]!; expect(t.events.filter((e) => e.kind === "cc").map((e) => e.target)).toEqual(["pk.reverb"]); expect(t.events.some((e) => e.text === "Instrument: Pad")).toBe(true);
    rec.mark("ignored when not recording"); expect(rec.list()[0]!.events.some((e) => e.text.startsWith("ignored"))).toBe(false);
  });
  it("Panic closes sounding notes and is marked", () => {
    const { pk, rec, advance } = rig(); rec.start(); pk.virtualNote(true, 55); advance(400); pk.panic(); advance(100); const t = rec.stop()!;
    expect(t.notes.length).toBe(1); expect(t.events.some((e) => e.text === "Panic")).toBe(true);
  });
  it("a draft is saved while recording and recovered after a crash, once", () => {
    const a = rig(); a.rec.start("Crashy"); a.pk.virtualNote(true, 62); a.advance(800); a.pk.virtualNote(false, 62); a.pk.virtualNote(true, 65); a.advance(2100);
    // timers use real time in this fake clock rig, so save a draft the way the timer would
    (a.rec as unknown as { saveDraft(): void }).saveDraft(); expect(a.draft.v).toBeTruthy();
    const b = new PerformanceRecorder(new PerformanceKeys({ store: mem() }) as never, a.clock, a.takes, a.draft, () => 1);
    const t = b.recoverDraft()!; expect(t.recovered).toBe(true); expect(t.name).toMatch(/recovered/); expect(t.notes.length).toBe(2); expect(b.recoverDraft()).toBeNull(); expect(b.list().length).toBe(1);
    a.rec.discard(); expect(a.rec.isRecording()).toBe(false);
  });
  it("takes persist, rename and delete; hostile data is cleaned; corrupt storage doesn't crash", () => {
    const { pk, rec, takes, clock } = rig(); rec.start(); pk.virtualNote(true, 60); rec.stop(); const id = rec.list()[0]!.id; rec.rename(id, "  Nice  "); expect(rec.get(id)!.name).toBe("Nice");
    const again = new PerformanceRecorder(pk as never, clock, takes, mem()); expect(again.list().length).toBe(1); again.remove(id); expect(new PerformanceRecorder(pk as never, clock, takes, mem()).list().length).toBe(0);
    expect(sanitiseTake({ id: "x", bpm: 9999, notes: [{ start: -4, len: 0, pitch: 500, vel: 0 }, null], events: [{ text: 5 }] })).toMatchObject({ bpm: 400, notes: [{ start: 0, pitch: 127, vel: 1 }], events: [] }); expect(sanitiseTake({})).toBeNull();
    const bad = mem(); bad.v = "{nope"; const r = new PerformanceRecorder(pk as never, clock, bad, mem()); expect(r.list().length).toBe(0); expect(r.issues.length).toBe(1);
  });
  it("without a deck tempo the take runs at 120 and says so; MIDI import/export round-trips a take", () => {
    const { pk, rec, advance } = rig(null); rec.start(); pk.virtualNote(true, 60); advance(500); pk.virtualNote(false, 60); const t = rec.stop()!; expect(t.bpm).toBe(120);
    const bytes = rec.exportMidi(t.id)!; const imp = rec.importMidi(bytes, "x"); expect(imp.ok && imp.take.notes.length).toBe(1); expect(imp.ok && imp.take.notes[0]!.len).toBeCloseTo(1, 2); expect(rec.importMidi(new Uint8Array([0]), "bad").ok).toBe(false);
    expect(rec.exportMidi("nope")).toBeNull();
  });
  it("export can leave out generated notes", () => {
    const { pk, rec, advance } = rig(); rec.start(); pk.virtualNote(true, 60); pk.playGenerated({ pitches: [72], velocity: 90, delayMs: 0, durMs: 200, tag: "x" } as never); advance(500); const t = rec.stop()!;
    const n = (b: Uint8Array | null) => { const r = readSmf(b!); return r.ok ? r.song.notes.length : -1; };
    expect(n(rec.exportMidi(t.id, { generated: true }))).toBe(2); expect(n(rec.exportMidi(t.id, { generated: false }))).toBe(1); expect(n(rec.exportMidi(t.id, { generated: true, source: "input" }))).toBe(1);
  });
});

describe("piano-roll editing", () => {
  const notes = [N(1, 0.07, 60), N(2, 0.56, 64, 0.3), N(3, 1.2, 67)];
  it("quantise snaps starts (full or partly) and lengths, leaving unselected notes alone", () => {
    expect(quantiseNotes(notes, 0.25).map((n) => n.start)).toEqual([0, 0.5, 1.25]); expect(quantiseNotes(notes, 0.25, 0.5)[0]!.start).toBeCloseTo(0.035); expect(quantiseNotes(notes, 0.25, 1, new Set([2])).map((n) => n.start)).toEqual([0.07, 0.5, 1.2]);
    expect(quantiseLengths(notes, 0.25).map((n) => n.len)).toEqual([0.5, 0.25, 0.5]);
  });
  it("transpose, velocity, move, delete, add stay in range", () => {
    expect(transposeNotes(notes, 100).every((n) => n.pitch === 127)).toBe(true); expect(transposeNotes(notes, -100).every((n) => n.pitch === 0)).toBe(true);
    expect(setVelocity(notes, 300, new Set([1]))[0]!.vel).toBe(127); expect(scaleVelocity(notes, 0)[0]!.vel).toBe(1); expect(moveNotes(notes, -5, new Set([1]))[0]!.start).toBe(0); expect(deleteNotes(notes, new Set([2])).length).toBe(2);
    const a = addNote(notes, 2, 200); expect(a[3]).toMatchObject({ id: 4, pitch: 127 });
  });
  it("undo and redo", () => {
    const h = new NoteHistory(notes); h.apply(deleteNotes(h.notes, new Set([1]))); h.apply(transposeNotes(h.notes, 12)); expect(h.notes.length).toBe(2); expect(h.undo()).toBe(true); expect(h.notes[0]!.pitch).toBe(64); expect(h.undo()).toBe(true); expect(h.notes.length).toBe(3); expect(h.undo()).toBe(false); expect(h.redo()).toBe(true); expect(h.canRedo()).toBe(true); h.apply([]); expect(h.canRedo()).toBe(false);
  });
  it("overdub, loop recording and baking generated notes", () => {
    expect(overdub(notes, [N(1, 0.3, 50)]).map((n) => n.id).sort()).toEqual([1, 2, 3, 4]); expect(overdub(notes, [N(1, 0.3, 50)])[1]!.pitch).toBe(50);
    const l = loopNotes([N(1, 0, 60), N(2, 3, 62), N(3, 5, 64)], 4, 3); expect(l.length).toBe(6); expect(l.map((n) => n.start)).toEqual([0, 3, 4, 7, 8, 11]);
    expect(bakeGenerated([{ ...N(1, 0, 60), src: "generated" }])[0]!.src).toBe("played");
  });
});

describe("Studio-to-Live patterns", () => {
  it("a clip becomes a valid pattern that keeps its rhythm and shape", () => {
    const clip = [N(1, 0, 48, 0.25), N(2, 0.5, 52, 0.25), N(3, 1, 55, 0.5), N(4, 1.5, 60, 0.25)];
    const r = notesToPattern(clip, "My riff")!; expect(sanitisePattern(r.pattern)).not.toBeNull(); expect(r.pattern.division).toBe("1/16"); const s = r.pattern.steps;
    expect(s.length).toBe(7); expect(s.map((x) => !!x.rest)).toEqual([false, true, false, true, false, true, false]);
    expect(s[0]!.tones).toEqual([0]); expect(s[2]!.tones).toEqual([1]); expect(s[4]!.tones).toEqual([2]); expect(s[6]!.tones).toEqual([3]); expect(s[4]!.gate).toBeCloseTo(2);
    expect(r.truncated).toBe(false);
  });
  it("overlapping notes and over-long clips are reported, not hidden", () => {
    const over = notesToPattern([N(1, 0, 60), N(2, 0, 64), N(3, 100, 67)], "x")!; expect(over.dropped).toBe(1); expect(over.truncated).toBe(true); expect(over.pattern.steps.length).toBe(64);
    expect(notesToPattern([], "x")).toBeNull();
  });
});
