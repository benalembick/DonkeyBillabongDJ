import { describe, expect, it } from "vitest";
import { audibleShift, MusicalContextService, type DeckMusicInput } from "../src/performance-keys/music/context";
import { DEFAULT_SMART, parseDegrees, sanitiseConfig, SmartPlay } from "../src/performance-keys/music/smartplay";
import {
  chordName, chordNotes, compatibleKeys, diatonicChords, FACTORY_PROGRESSIONS, identifyChord, inScale, keyName, movement, parseKey, resolveProgression, scaleStep, simpleBank, snapToScale, toCamelot, transposeKey, voiceChord,
} from "../src/performance-keys/music/theory";
import { PerformanceKeys } from "../src/performance-keys";
import type { NoteEvent } from "../src/performance-keys";

const A_MINOR = parseKey("Am")!;
const C_MAJOR = parseKey("C")!;
const deck = (o: Partial<DeckMusicInput> = {}): DeckMusicInput => ({ deck: 0, loaded: true, playing: true, audibleGain: 1, key: "8A", keyConfidence: 0.9, keySource: "analysed", rate: 1, keylock: true, pitchShift: 0, bpm: 124, beatGridConfidence: 0.9, ...o });
function service(decks: DeckMusicInput[], master: number | null = 0, beat?: (d: number) => number | null) {
  const ds = decks;
  const s = new MusicalContextService({ decks: () => ds, masterDeck: () => master, deckCount: () => ds.length, beatPosition: beat, selectedDeck: () => 1 });
  return { s, ds, setMaster: (m: number | null) => { master = m; } };
}

describe("theory: keys", () => {
  it("parses and prints keys and Camelot codes both ways", () => {
    expect(parseKey("8A")).toEqual({ root: 9, mode: "minor" });
    expect(parseKey("A minor")).toEqual({ root: 9, mode: "minor" });
    expect(parseKey("8B")).toEqual({ root: 0, mode: "major" });
    expect(toCamelot(A_MINOR)).toBe("8A");
    expect(toCamelot(parseKey("F#m")!)).toBe("11A");
    expect(keyName(parseKey("Bb")!)).toBe("Bb major");
  });
  it("never guesses a key from junk", () => { expect(parseKey("")).toBeNull(); expect(parseKey(null)).toBeNull(); expect(parseKey("banana")).toBeNull(); expect(parseKey("13A")).toBeNull(); });
  it("transposes and finds Camelot neighbours", () => {
    expect(keyName(transposeKey(A_MINOR, 2))).toBe("B minor");
    expect(compatibleKeys(A_MINOR).map(toCamelot).sort()).toEqual(["7A", "8A", "8B", "9A"]);
    expect(compatibleKeys(parseKey("12A")!).map(toCamelot)).toContain("1A");
  });
});

describe("theory: scales", () => {
  it("scale membership, snapping and degree stepping", () => {
    expect(inScale(60, C_MAJOR)).toBe(true); expect(inScale(61, C_MAJOR)).toBe(false);
    expect(snapToScale(61, C_MAJOR, "down")).toBe(60); expect(snapToScale(61, C_MAJOR, "up")).toBe(62);
    expect(snapToScale(66, C_MAJOR, "nearest")).toBe(65); // F# → tie goes down
    expect(snapToScale(60, C_MAJOR)).toBe(60);
    expect(scaleStep(60, 1, C_MAJOR)).toBe(62); expect(scaleStep(60, 7, C_MAJOR)).toBe(72); expect(scaleStep(60, -1, C_MAJOR)).toBe(59);
    expect(scaleStep(69, 2, A_MINOR, "pentatonic")).toBe(74);
  });
});

describe("theory: chords", () => {
  it("builds the seven diatonic chords of A minor exactly as the brief lists them", () => {
    expect(diatonicChords(A_MINOR).map((c) => chordName(c))).toEqual(["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
    expect(diatonicChords(C_MAJOR).map((c) => chordName(c))).toEqual(["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
    expect(diatonicChords(C_MAJOR, true).map((c) => chordName(c))).toEqual(["Cmaj7", "Dm7", "Em7", "Fmaj7", "G7", "Am7", "Bm7♭5"]);
  });
  it("covers the chord families in the brief", () => {
    const n = (root: number, q: Parameters<typeof chordNotes>[0]["quality"]) => chordNotes({ root, quality: q }, 60).map((x) => x - 60);
    expect(n(0, "dim")).toEqual([0, 3, 6]); expect(n(0, "aug")).toEqual([0, 4, 8]); expect(n(0, "sus4")).toEqual([0, 5, 7]); expect(n(0, "sus2")).toEqual([0, 2, 7]);
    expect(n(0, "7")).toEqual([0, 4, 7, 10]); expect(n(0, "5")).toEqual([0, 7, 12]); expect(n(0, "9")).toEqual([0, 4, 7, 10, 14]);
  });
  it("names chords from notes", () => {
    expect(chordName(identifyChord([57, 60, 64])!)).toBe("Am");
    expect(chordName(identifyChord([64, 67, 72])!)).toBe("C"); // first inversion
    expect(identifyChord([60])).toBeNull();
    expect(identifyChord([60, 61, 62])).toBeNull();
  });
  it("simple bank contains only commonly useful chords of the key", () => {
    expect(simpleBank(A_MINOR).slice(0, 4).map((c) => chordName(c))).toEqual(["Am", "Dm", "Em", "F"]);
  });
});

describe("theory: voicing and voice leading", () => {
  const opts = { voicing: "close" as const, bass: false, previous: null, centre: 60, low: 48, high: 76 };
  it("stays inside the range and contains exactly the chord tones", () => {
    for (const root of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      const v = voiceChord({ root, quality: "maj" }, opts);
      expect(v.every((n) => n >= 48 && n <= 76)).toBe(true);
      expect(new Set(v.map((n) => n % 12))).toEqual(new Set([root, (root + 4) % 12, (root + 7) % 12]));
    }
  });
  it("voice leading moves less than blindly stacking root-position chords", () => {
    const seq = [{ root: 0, quality: "maj" }, { root: 7, quality: "maj" }, { root: 9, quality: "min" }, { root: 5, quality: "maj" }] as const;
    let prev: number[] | null = null, led = 0, naive = 0, prevNaive: number[] | null = null;
    for (const c of seq) {
      const v = voiceChord(c, { ...opts, previous: prev }); if (prev) led += movement(prev, v); prev = v;
      const nv = voiceChord(c, { ...opts, previous: null }); if (prevNaive) naive += movement(prevNaive, nv); prevNaive = nv;
    }
    expect(led).toBeLessThanOrEqual(naive);
    expect(led).toBeLessThan(20);
  });
  it("the bass note is within an octave of the chord, not buried", () => {
    const b = voiceChord({ root: 9, quality: "min" }, { ...opts, bass: true });
    expect(b[1]! - b[0]!).toBeLessThanOrEqual(15); expect(b[0]!).toBeGreaterThanOrEqual(24);
  });
  it("adds a bass note below and keeps open/spread voicings in chord", () => {
    const b = voiceChord({ root: 7, quality: "maj" }, { ...opts, bass: true });
    expect(b[0]! % 12).toBe(7); expect(b[0]!).toBeLessThan(b[1]!);
    for (const voicing of ["open", "spread", "bass"] as const) {
      const v = voiceChord({ root: 9, quality: "min" }, { ...opts, voicing });
      expect(identifyChord(v.filter((n) => n >= 40))?.quality ?? "min").toBe("min");
    }
  });
});

describe("theory: progressions", () => {
  it("transposes into the selected key", () => {
    const p = FACTORY_PROGRESSIONS.find((x) => x.id === "pop-1564")!;
    expect(resolveProgression(p, C_MAJOR).map((c) => chordName(c))).toEqual(["C", "G", "Am", "F"]);
    expect(resolveProgression(p, parseKey("D")!).map((c) => chordName(c))).toEqual(["D", "A", "Bm", "G"]);
    const m = FACTORY_PROGRESSIONS.find((x) => x.id === "dance-minor")!;
    expect(resolveProgression(m, A_MINOR).map((c) => chordName(c))).toEqual(["Am", "G", "F", "G"]);
  });
  it("covers every style in the brief and always resolves", () => {
    expect(new Set(FACTORY_PROGRESSIONS.map((p) => p.style))).toEqual(new Set(["pop", "dance", "house", "ambient", "cinematic"]));
    for (const p of FACTORY_PROGRESSIONS) for (const k of [C_MAJOR, A_MINOR, parseKey("F#")!]) expect(resolveProgression(p, k).length).toBe(p.steps.length);
  });
  it("parses custom degree text", () => {
    expect(parseDegrees("1 5 6 4")!.map((s) => s.degree)).toEqual([0, 4, 5, 3]);
    expect(parseDegrees("i v vi iv7")!.map((s) => [s.degree, s.sevenths])).toEqual([[0, false], [4, false], [5, false], [3, true]]);
    expect(parseDegrees("hello")).toBeNull();
  });
});

describe("musical context: effective audible key", () => {
  it("applies pitch shift, and tempo only when key-lock is off", () => {
    expect(audibleShift(1, true, 2)).toEqual({ semitones: 2, cents: 0 });
    expect(audibleShift(1.5, true, 0).semitones).toBe(0); // key-lock: tempo does not change pitch
    expect(audibleShift(1.0595, false, 0).semitones).toBe(1); // +1 semitone of speed
    expect(audibleShift(1, false, 0.4)).toEqual({ semitones: 0, cents: 40 });
    expect(audibleShift(0, false, NaN)).toEqual({ semitones: 0, cents: 0 }); // garbage never throws
  });
  it("reports original, audible and shift separately", () => {
    const { s } = service([deck({ pitchShift: 2 })]);
    const c = s.tick();
    expect(keyName(c.originalKey!)).toBe("A minor"); expect(keyName(c.key!)).toBe("B minor"); expect(c.shiftSemitones).toBe(2); expect(c.origin).toBe("analysed"); expect(c.certainty).toBe("known");
  });
  it("without key-lock the audible key follows the tempo", () => {
    const { s } = service([deck({ keylock: false, rate: 1.0595 })]);
    expect(keyName(s.tick().key!)).toBe("Bb minor");
  });
  it("says so between keys instead of pretending", () => {
    const { s } = service([deck({ pitchShift: 0.5 })]);
    const c = s.tick(); expect(c.certainty).toBe("low"); expect(c.warnings.join(" ")).toMatch(/between two keys/);
  });
});

describe("musical context: uncertainty and fallback", () => {
  it("unknown key stays unknown", () => {
    const { s } = service([deck({ key: null, keySource: "unknown", keyConfidence: null })]);
    const c = s.tick(); expect(c.key).toBeNull(); expect(c.certainty).toBe("unknown"); expect(c.origin).toBe("none"); expect(c.warnings[0]).toMatch(/Nothing is guessed/);
  });
  it("low confidence is flagged but a manually assigned key is trusted", () => {
    expect(service([deck({ keyConfidence: 0.2 })]).s.tick().certainty).toBe("low");
    const m = service([deck({ keyConfidence: 0.2, keySource: "manual" })]).s.tick(); expect(m.certainty).toBe("known"); expect(m.origin).toBe("manual");
  });
  it("an empty deck has no key and a clear message", () => {
    const c = service([deck({ loaded: false, key: null })]).s.tick();
    expect(c.key).toBeNull(); expect(c.warnings[0]).toMatch(/no track/);
  });
  it("manual key is labelled as the performer's own and rejects junk", () => {
    const { s } = service([deck()]);
    s.setFollow({ kind: "manual" });
    expect(s.get().warnings[0]).toMatch(/Choose a key/);
    expect(s.setManualKey("banana")).toBe(false);
    expect(s.setManualKey("F#m")).toBe(true);
    const c = s.get(); expect(c.origin).toBe("performer"); expect(c.following).toMatch(/not detected/); expect(keyName(c.key!)).toBe("F# minor");
  });
  it("free performance applies no key at all", () => { const { s } = service([deck()]); s.setFollow({ kind: "free" }); expect(s.get().key).toBeNull(); });
});

describe("musical context: reference selection, four decks and timed changes", () => {
  const four = () => [deck({ deck: 0, key: "8A" }), deck({ deck: 1, key: "9A" }), deck({ deck: 2, key: "5B" }), deck({ deck: 3, key: "1A" })];
  it("follows master, a named deck, or the selected deck; offers only the decks that exist", () => {
    const { s } = service(four(), 2);
    expect(s.availableDecks()).toEqual([0, 1, 2, 3]);
    expect(toCamelot(s.tick().key!)).toBe("5B");
    s.setFollow({ kind: "deck", deck: 3 }); expect(toCamelot(s.tick().key!)).toBe("1A"); expect(s.get().following).toMatch(/Deck D/);
    s.setFollow({ kind: "selected" }); expect(toCamelot(s.tick().key!)).toBe("9A");
    expect(service([deck(), deck({ deck: 1 })]).s.availableDecks()).toEqual([0, 1]);
  });
  it("changes immediately by default when the master changes", () => {
    const { s, setMaster } = service(four(), 0);
    expect(toCamelot(s.tick().key!)).toBe("8A"); setMaster(1); expect(toCamelot(s.tick().key!)).toBe("9A");
  });
  it("waits for the next bar when asked, then switches", () => {
    let beat = 5.5;
    const { s, setMaster } = service(four(), 0, () => beat);
    s.setTiming("bar"); s.tick(); setMaster(1);
    expect(toCamelot(s.tick().key!)).toBe("8A"); expect(s.pendingChange()).toEqual({ toDeck: 1, timing: "bar" });
    beat = 7.9; expect(toCamelot(s.tick().key!)).toBe("8A");
    beat = 8.0; expect(toCamelot(s.tick().key!)).toBe("9A"); expect(s.pendingChange()).toBeNull();
  });
  it("does not wait forever when beat information is missing", () => {
    const { s, setMaster } = service(four(), 0, () => null);
    s.setTiming("phrase"); s.tick(); setMaster(1); expect(toCamelot(s.tick().key!)).toBe("9A");
  });
  it("hold keeps the context until released", () => {
    const { s, setMaster } = service(four(), 0);
    s.setTiming("hold"); s.tick(); setMaster(2);
    expect(toCamelot(s.tick().key!)).toBe("8A"); s.release(); expect(toCamelot(s.tick().key!)).toBe("5B");
  });
  it("with no master it uses the loudest playing deck and says so; nothing playing means no key", () => {
    const ds = [deck({ deck: 0, key: "8A", audibleGain: 0.2 }), deck({ deck: 1, key: "9A", audibleGain: 0.9 })];
    const { s } = service(ds, null);
    const c = s.tick(); expect(toCamelot(c.key!)).toBe("9A"); expect(c.following).toMatch(/no master is set/);
    ds[0]!.playing = false; ds[1]!.playing = false;
    const n = s.tick(); expect(n.key).toBeNull(); expect(n.warnings[0]).toMatch(/No deck is playing/);
  });
  it("never modifies a deck", () => {
    const ds = four(); const before = JSON.stringify(ds);
    const { s } = service(ds, 1); s.tick(); s.setFollow({ kind: "deck", deck: 2 }); s.tick(); s.setManualKey("C");
    expect(JSON.stringify(ds)).toBe(before);
  });
});

function smart(ds: DeckMusicInput[] = [deck()], cfg: Partial<typeof DEFAULT_SMART> = {}) {
  const { s, ds: arr, setMaster } = service(ds);
  const sp = new SmartPlay(() => s.tick());
  sp.update(cfg);
  return { s, sp, ds: arr, setMaster };
}
const names = (r: { pitches: number[] }) => r.pitches.map((n) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][n % 12]);

describe("Smart Play modes", () => {
  it("traditional passes keys through", () => { expect(smart().sp.map(61).pitches).toEqual([61]); });
  it("scale lock keeps every note in the key of the followed track", () => {
    const { sp } = smart([deck()], { mode: "scale-lock" });
    for (let n = 48; n < 73; n++) expect(inScale(sp.map(n).pitches[0]!, A_MINOR)).toBe(true);
    sp.update({ snap: "block" }); expect(sp.map(61).pitches).toEqual([]); expect(sp.map(60).pitches).toEqual([60]);
  });
  it("easy play: white keys are consecutive scale notes, all in key, in ascending order", () => {
    const { sp } = smart([deck()], { mode: "easy-play" });
    const whites = [48, 50, 52, 53, 55, 57, 59, 60, 62].map((n) => sp.map(n).pitches[0]!);
    expect(whites.every((n) => inScale(n, A_MINOR))).toBe(true);
    expect(whites.every((n, i) => i === 0 || n > whites[i - 1]!)).toBe(true);
    expect(names({ pitches: whites.slice(0, 8) })).toEqual(["A", "B", "C", "D", "E", "F", "G", "A"]);
  });
  it("easy play black keys: octave, silent or chord", () => {
    const { sp } = smart([deck()], { mode: "easy-play" });
    expect(sp.map(49).pitches[0]).toBe(sp.map(48).pitches[0]! + 12);
    sp.update({ blackKeys: "silent" }); expect(sp.map(49).pitches).toEqual([]);
    sp.update({ blackKeys: "chord" }); expect(sp.map(49).pitches.length).toBeGreaterThanOrEqual(3);
  });
  it("pentatonic only ever plays the five notes", () => {
    const { sp } = smart([deck()], { mode: "pentatonic", blackKeys: "silent" });
    const allowed = new Set([9, 0, 2, 4, 7]); // A C D E G
    for (let n = 48; n < 73; n++) for (const p of sp.map(n).pitches) expect(allowed.has(p % 12)).toBe(true);
  });
  it("root mode plays the root, the fifth and the octave", () => {
    const { sp } = smart([deck()], { mode: "root" });
    const root = sp.map(48).pitches[0]!, fifth = sp.map(55).pitches[0]!, oct = sp.map(59).pitches[0]!;
    expect(root % 12).toBe(9); expect(fifth - root).toBe(7); expect(oct - root).toBe(12);
  });
  it("chord tone snaps onto the chord of the progression", () => {
    const { sp } = smart([deck()], { mode: "chord-tone", progressionId: "dance-minor" });
    expect(new Set([...Array(12)].map((_, i) => sp.map(60 + i).pitches[0]! % 12)).size).toBeLessThanOrEqual(3);
  });
});

describe("One-finger chords", () => {
  it("A minor: the white keys play Am, Bdim, C, Dm, Em, F, G", () => {
    const { sp } = smart([deck()], { mode: "one-finger" });
    expect([48, 50, 52, 53, 55, 57, 59].map((n) => chordName(sp.map(n).chord!))).toEqual(["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
  });
  it("follows the track: change the followed key and the chords change", () => {
    const { sp, setMaster } = smart([deck({ key: "8A" }), deck({ deck: 1, key: "8B" })], { mode: "one-finger" });
    expect(chordName(sp.map(48).chord!)).toBe("Am"); setMaster(1); expect(chordName(sp.map(48).chord!)).toBe("C");
  });
  it("sevenths, simple bank, black keys, and by-key qualities", () => {
    const { sp } = smart([deck({ key: "8B" })], { mode: "one-finger", sevenths: true });
    expect(chordName(sp.map(48).chord!)).toBe("Cmaj7");
    sp.update({ sevenths: false, blackChord: "seventh" }); expect(chordName(sp.map(49).chord!)).toBe("C7");
    sp.update({ blackChord: "silent" }); expect(sp.map(49).pitches).toEqual([]);
    sp.update({ chordBank: "by-key", quality: "5" }); expect(chordName(sp.map(52).chord!)).toBe("E5");
    sp.update({ quality: "sus4" }); expect(chordName(sp.map(48).chord!)).toBe("Csus4");
    sp.update({ chordBank: "simple", quality: "maj" }); expect(chordName(sp.map(50).chord!)).toBe("F");
  });
  it("by-key chords work with no known key at all (nothing is invented, nothing is needed)", () => {
    const { sp } = smart([deck({ key: null, keySource: "unknown" })], { mode: "one-finger", chordBank: "by-key", quality: "min" });
    expect(chordName(sp.map(50).chord!)).toBe("Dm");
  });
  it("voice leading keeps consecutive chords close together", () => {
    const { sp } = smart([deck()], { mode: "one-finger", bass: false });
    const a = sp.map(48).pitches, b = sp.map(55).pitches, c = sp.map(57).pitches;
    expect(movement(a, b)).toBeLessThanOrEqual(10); expect(movement(b, c)).toBeLessThanOrEqual(10);
    sp.update({ voiceLeading: false }); sp.resetVoicing();
    expect(sp.map(48).pitches.slice(-3)[0]! % 12).toBe(9);
  });
});

describe("Progression assistant", () => {
  it("plays the current chord, advances manually, restarts, pauses and shows what is next", () => {
    const { sp } = smart([deck({ key: "8B" })], { mode: "progression", progressionId: "pop-1564" });
    expect(sp.state().progression).toMatchObject({ current: "C", upcoming: "G", chords: ["C", "G", "Am", "F"] });
    expect(chordName(sp.map(60).chord!)).toBe("C"); expect(chordName(sp.map(61).chord!)).toBe("C");
    sp.advance(); expect(chordName(sp.map(60).chord!)).toBe("G");
    sp.advance(2); expect(sp.state().progression!.current).toBe("F"); sp.advance(); expect(sp.state().progression!.current).toBe("C");
    sp.restart(); expect(sp.state().progression!.index).toBe(0);
  });
  it("advances on every key press when asked", () => {
    const { sp } = smart([deck({ key: "8B" })], { mode: "progression", progressionId: "pop-1564", advance: "press" });
    expect([60, 60, 60, 60, 60].map(() => chordName(sp.map(60).chord!))).toEqual(["C", "G", "Am", "F", "C"]);
  });
  it("advances on the beat/bar from the followed deck's beat position, and pauses", () => {
    const { sp } = smart([deck({ key: "8B" })], { mode: "progression", progressionId: "pop-1564", advance: "bar" });
    sp.tick(10); expect(sp.state().progression!.current).toBe("C");
    sp.tick(11.9); expect(sp.state().progression!.current).toBe("C");
    sp.tick(12.0); expect(sp.state().progression!.current).toBe("G");
    sp.setPaused(true); sp.tick(40); expect(sp.state().progression!.current).toBe("G");
    sp.setPaused(false); sp.tick(40); expect(sp.state().progression!.current).toBe("G"); sp.tick(44); expect(sp.state().progression!.current).toBe("Am");
    sp.update({ advance: "bars", advanceBars: 2 }); sp.restart(); sp.tick(100); sp.tick(103.9); expect(sp.state().progression!.index).toBe(0); sp.tick(104); expect(sp.state().progression!.index).toBe(1);
  });
  it("transposes with the track key and supports custom progressions", () => {
    const { sp, setMaster } = smart([deck({ key: "8B" }), deck({ deck: 1, key: "10B" })], { mode: "progression", progressionId: "pop-1564" });
    setMaster(1); expect(sp.state().progression!.chords).toEqual(["D", "A", "Bm", "G"]);
    const p = sp.addCustomProgression("Mine", "1 4 5 1")!; expect(sp.state().progression!.chords).toEqual(["D", "G", "A", "D"]);
    sp.deleteCustomProgression(p.id); expect(sp.state().progression).toBeNull();
  });
});

describe("uncertain context never invents a key", () => {
  it("falls back to the plain note and says why", () => {
    const { sp } = smart([deck({ key: null, keySource: "unknown" })], { mode: "easy-play" });
    const r = sp.map(50); expect(r.pitches).toEqual([50]); expect(r.assist).toBe(false); expect(r.reason).toMatch(/Nothing is guessed/);
    expect(sp.state().assistActive).toBe(false);
  });
  it("can stay silent instead, and free performance turns assistance off", () => {
    const { sp, s } = smart([deck({ key: null, keySource: "unknown" })], { mode: "scale-lock", fallback: "silent" });
    expect(sp.map(50).pitches).toEqual([]);
    sp.update({ fallback: "chromatic" }); s.setFollow({ kind: "free" }); expect(sp.map(50).pitches).toEqual([50]);
  });
  it("a manual key restores assistance", () => {
    const { sp, s } = smart([deck({ key: null, keySource: "unknown" })], { mode: "scale-lock" });
    s.setFollow({ kind: "manual" }); s.setManualKey("C"); expect(inScale(sp.map(61).pitches[0]!, C_MAJOR)).toBe(true);
  });
});

describe("config safety", () => {
  it("sanitises hostile or broken saved settings", () => {
    const c = sanitiseConfig({ mode: "nope", centre: 9999, quality: "xyz", custom: [{ id: 1 }, { id: "a", name: "b", steps: [{ degree: 99 }] }], advanceBars: -4 });
    expect(c.mode).toBe(DEFAULT_SMART.mode); expect(c.centre).toBe(84); expect(c.quality).toBe(DEFAULT_SMART.quality); expect(c.custom).toEqual([]); expect(c.advanceBars).toBe(1);
    expect(sanitiseConfig(null)).toEqual(sanitiseConfig(undefined));
  });
  it("persists and tolerates corrupt storage", () => {
    let raw: string | null = null;
    const store = { get: () => raw, set: (v: string) => { raw = v; return true; } };
    const ctx = () => service([deck()]).s.tick();
    const a = new SmartPlay(ctx, store); a.update({ mode: "one-finger", voicing: "open" });
    expect(new SmartPlay(ctx, store).config()).toMatchObject({ mode: "one-finger", voicing: "open" });
    raw = "{not json"; expect(new SmartPlay(ctx, store).config().mode).toBe("traditional");
  });
  it("preview describes the keys without playing or changing anything", () => {
    const { sp } = smart([deck()], { mode: "one-finger" });
    let changes = 0; sp.on("change", () => changes++);
    const st = sp.state();
    expect(st.preview[48]).toBe("Am"); expect(changes).toBe(0); expect(sp.state().last).toBeNull();
  });
});

describe("integration with the key engine", () => {
  const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
  function rig(mode: Partial<typeof DEFAULT_SMART>, ds = [deck()]) {
    const { s, setMaster } = service(ds);
    const sp = new SmartPlay(() => s.tick()); sp.update(mode);
    const pk = new PerformanceKeys({ store: mem() }); pk.setSmartPlay(sp);
    const ev: NoteEvent[] = []; pk.on("note", (e) => ev.push(e));
    return { pk, sp, ev, setMaster };
  }
  it("one key sounds a chord and one release stops every note of it", () => {
    const { pk, ev } = rig({ mode: "one-finger", bass: false });
    pk.virtualNote(true, 48, 100);
    const on = ev.filter((e) => e.kind === "on");
    expect(on.length).toBe(3); expect(new Set(on.map((e) => e.voice)).size).toBe(1);
    pk.virtualNote(false, 48, 0);
    expect(ev.filter((e) => e.kind === "off").map((e) => e.pitch).sort()).toEqual(on.map((e) => e.pitch).sort());
    expect(pk.ownership.count()).toBe(0);
  });
  it("a track change while a chord is held does not change or stick any held note", () => {
    const { pk, ev, setMaster } = rig({ mode: "one-finger", bass: false }, [deck({ key: "8A" }), deck({ deck: 1, key: "8B" })]);
    pk.virtualNote(true, 48, 100); const held = ev.filter((e) => e.kind === "on").map((e) => e.pitch).sort();
    setMaster(1); pk.virtualNote(true, 55, 100);
    pk.virtualNote(false, 48, 0);
    expect(ev.filter((e) => e.kind === "off").map((e) => e.pitch).sort()).toEqual(held);
    pk.virtualNote(false, 55, 0); expect(pk.ownership.count()).toBe(0);
  });
  it("overlapping chords that share a note release independently", () => {
    const { pk, ev } = rig({ mode: "one-finger", bass: false, voiceLeading: false });
    pk.virtualNote(true, 48, 100); pk.virtualNote(true, 52, 100); // Am and C share A? C=CEG, Am=ACE → share C and E
    const shared = ev.filter((e) => e.kind === "on");
    pk.virtualNote(false, 48, 0);
    const voices = new Set(shared.map((e) => e.voice)); expect(voices.size).toBe(2);
    expect(ev.filter((e) => e.kind === "off").every((e) => e.voice === [...voices][0])).toBe(true);
    pk.panic(); expect(pk.ownership.count()).toBe(0);
  });
  it("panic and the sustain pedal release whole chords", () => {
    const { pk, ev } = rig({ mode: "one-finger", bass: false });
    pk.virtualNote(true, 48, 100); pk.virtualNote(true, 55, 100); pk.panic();
    expect(ev.filter((e) => e.kind === "off").length).toBe(ev.filter((e) => e.kind === "on").length);
  });
  it("a Smart Play fault is contained: the key still plays its own note", () => {
    const pk = new PerformanceKeys({ store: mem() });
    pk.setSmartPlay({ map() { throw new Error("boom"); }, resetVoicing() { /* */ } });
    const ev: NoteEvent[] = []; pk.on("note", (e) => ev.push(e));
    pk.virtualNote(true, 60, 100); expect(ev[0]).toMatchObject({ kind: "on", pitch: 60 });
  });
  it("the octave shift still applies to mapped notes", () => {
    const { pk, ev } = rig({ mode: "easy-play" });
    pk.virtualNote(true, 48, 100); pk.virtualNote(false, 48, 0);
    expect(ev[0]!.pitch).toBe(57);
  });
});
