import { describe, expect, it } from "vitest";
import { classify, decksShown, hasRail, isPhone, isWorkspace } from "../src/remote/web/layout";
import { DEFAULT_PREFS, LEGACY_LAYOUT_KEY, PREFS_KEY, loadPrefs, sanitizePrefs, savePrefs } from "../src/remote/web/prefs";
import { pickNowPlaying } from "../src/remote/web/NowPlaying";
import type { RemoteDeck } from "../src/remote/protocol";

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const deck = (i: number, o: Partial<RemoteDeck> = {}): RemoteDeck => ({ index: i, letter: "ABCD"[i], status: "ready", playing: false, previewing: false, audible: false, track: null, duration: 100, ...o } as RemoteDeck);

describe("layout classification (R2.2)", () => {
  it("maps the target devices to the five layouts", () => {
    expect(classify(393, 659, false)).toBe("phone-portrait");
    expect(classify(852, 393, false)).toBe("phone-landscape");
    expect(classify(656, 944, false)).toBe("tablet-portrait");
    expect(classify(820, 1180, false)).toBe("tablet-portrait");
    expect(classify(1180, 820, false)).toBe("tablet-landscape");
    expect(classify(1280, 720, true)).toBe("desktop");
    expect(classify(1920, 1080, true)).toBe("desktop");
  });
  it("treats a narrow desktop window by its size and a touch tablet as a tablet however wide", () => {
    expect(classify(500, 800, true)).toBe("phone-portrait");
    expect(classify(1366, 1024, false)).toBe("tablet-landscape");
  });
  it("navigation and workspace follow the layout", () => {
    expect(hasRail("phone-landscape") && hasRail("tablet-landscape") && hasRail("desktop")).toBe(true);
    expect(hasRail("phone-portrait") || hasRail("tablet-portrait")).toBe(false);
    expect(isWorkspace("desktop") && isWorkspace("tablet-landscape") && !isWorkspace("tablet-portrait")).toBe(true);
    expect(isPhone("phone-portrait") && isPhone("phone-landscape") && !isPhone("desktop")).toBe(true);
  });
  it("decks shown: one on a portrait phone, two elsewhere, four only on a wide desktop with four decks; the user's choice wins", () => {
    expect(decksShown("phone-portrait", "auto", 4, 393)).toBe(1);
    expect(decksShown("tablet-portrait", "auto", 4, 820)).toBe(2);
    expect(decksShown("tablet-landscape", "auto", 4, 1180)).toBe(2);
    expect(decksShown("desktop", "auto", 4, 1440)).toBe(4);
    expect(decksShown("desktop", "auto", 2, 1440)).toBe(2);
    expect(decksShown("desktop", "single", 4, 1440)).toBe(1);
    expect(decksShown("phone-portrait", "four", 4, 393)).toBe(4);
    expect(decksShown("desktop", "auto", 0, 1440)).toBe(0);
  });
});

describe("presentation preferences (R2.2)", () => {
  it("defaults when nothing is stored, and never throws on junk", () => {
    expect(loadPrefs(mem())).toEqual(DEFAULT_PREFS);
    const s = mem(); s.m.set(PREFS_KEY, "{not json"); expect(loadPrefs(s)).toEqual(DEFAULT_PREFS);
    expect(loadPrefs(null)).toEqual(DEFAULT_PREFS);
  });
  it("migrates the pre-R2.2 layout key once", () => {
    const s = mem(); s.m.set(LEGACY_LAYOUT_KEY, "dual");
    expect(loadPrefs(s).layout).toBe("dual");
    s.m.set(LEGACY_LAYOUT_KEY, "bogus"); expect(loadPrefs(s).layout).toBe("performance");
  });
  it("Performance is the default until the user picks a layout; an older saved \"auto\" does not hide it", () => {
    expect(DEFAULT_PREFS.layout).toBe("performance");
    expect(sanitizePrefs({ layout: "auto" }).layout).toBe("performance"); // saved by a version that had no choice yet
    expect(sanitizePrefs({ layout: "auto", layoutChosen: true }).layout).toBe("auto"); // a deliberate choice sticks
    expect(sanitizePrefs({ layout: "dual", layoutChosen: true }).layout).toBe("dual");
    expect(sanitizePrefs({ layout: "huge", layoutChosen: true }).layout).toBe("performance");
    expect(decksShown("phone-portrait", "performance", 4, 390)).toBe(2); // always a pair
  });
  it("sanitises every field and drops unknown or sensitive keys", () => {
    const p = sanitizePrefs({ deck: 9, layout: "huge", density: "compact", start: "nope", waveform: "yes", library: "compact", token: "SECRET", pin: "123456", panels: { library: false, mixer: "x" }, mixerView: "eq", extra: 1 });
    expect(p).toEqual({ ...DEFAULT_PREFS, density: "compact", library: "compact", mixerView: "eq", panels: { library: false, mixer: false, autodj: false } });
    expect(JSON.stringify(p)).not.toMatch(/SECRET|123456|token|pin/i);
  });
  it("round-trips through storage and keeps a future version readable", () => {
    const s = mem(); const p = { ...DEFAULT_PREFS, deck: 2, start: "mixer" as const, waveform: false };
    savePrefs(s, p); expect(loadPrefs(s)).toEqual(p);
    s.m.set(PREFS_KEY, JSON.stringify({ v: 2, deck: 1, brandNew: true })); expect(loadPrefs(s).deck).toBe(1);
  });
  it("survives storage that throws (private mode)", () => {
    const bad = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadPrefs(bad)).toEqual(DEFAULT_PREFS);
    expect(() => savePrefs(bad, DEFAULT_PREFS)).not.toThrow();
  });
});

describe("now-playing choice", () => {
  const ds = [deck(0), deck(1), deck(2), deck(3)];
  it("prefers the Auto DJ deck, then the audible playing deck, then any playing deck, then the preferred deck", () => {
    expect(pickNowPlaying(ds, 2, 0)?.index).toBe(2);
    expect(pickNowPlaying([deck(0, { playing: true }), deck(1, { playing: true, audible: true })], null, 0)?.index).toBe(1);
    expect(pickNowPlaying([deck(0), deck(1, { playing: true })], null, 0)?.index).toBe(1);
    expect(pickNowPlaying(ds, null, 3)?.index).toBe(3);
    expect(pickNowPlaying(ds, null, 9)?.index).toBe(3);
    expect(pickNowPlaying([], null, 0)).toBeNull();
  });
  it("ignores an Auto DJ deck that has nothing loaded", () => {
    expect(pickNowPlaying([deck(0, { playing: true }), deck(1, { status: "empty" })], 1, 0)?.index).toBe(0);
  });
});
