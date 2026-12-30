import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, EASY_PANELS, LayoutStore, LIVE_PANELS, PK_TABS, PRO_PANELS, sanitiseLayout } from "../src/ui/pk/layout";
import { RhythmEngine } from "../src/performance-keys/rhythm/engine";

const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; }, raw: () => v }; };

describe("Performance Keys workspace layout", () => {
  it("has the ten workspaces in the specified order", () => {
    expect(PK_TABS.map((t) => t.label)).toEqual(["Live", "Smart Play", "Instruments", "Rhythm", "Remix", "Recording", "Visuals", "Sessions", "Packs", "Settings"]);
  });

  it("falls back to defaults for missing or damaged data", () => {
    expect(sanitiseLayout(null).tab).toBe("live");
    expect(sanitiseLayout("junk").browserW).toBe(DEFAULT_LAYOUT.browserW);
    const l = sanitiseLayout({ tab: "nope", browserW: "wide", keysH: 9999, scale: -3, keyCount: 17, collapsed: { a: true, b: "x" }, livePanels: ["session", "bogus"] });
    expect(l.tab).toBe("live"); expect(l.browserW).toBe(DEFAULT_LAYOUT.browserW); expect(l.keysH).toBe(260); expect(l.scale).toBe(0.8); expect(l.keyCount).toBe(37);
    expect(l.collapsed).toEqual({ a: true }); expect(l.livePanels).toEqual(["session"]);
  });

  it("clamps panel sizes so a panel can never be dragged out of reach", () => {
    const s = new LayoutStore(mem());
    s.patch({ browserW: 5 }); expect(s.get().browserW).toBe(140);
    s.patch({ browserW: 5000 }); expect(s.get().browserW).toBe(420);
    s.patch({ mixerW: 1 }); expect(s.get().mixerW).toBe(130);
  });

  it("remembers the tab, panel sizes, visibility and collapsed sections across a restart", () => {
    const store = mem(); const a = new LayoutStore(store);
    a.patch({ tab: "rhythm", browserOpen: false, mixerW: 200, liveLayout: "custom", livePanels: ["drums", "macros"] }); a.toggleCollapsed("rhy.seq");
    const b = new LayoutStore(store);
    expect(b.get()).toMatchObject({ tab: "rhythm", browserOpen: false, mixerW: 200, liveLayout: "custom", livePanels: ["drums", "macros"] });
    expect(b.get().collapsed["rhy.seq"]).toBe(true);
    a.toggleCollapsed("rhy.seq"); expect(new LayoutStore(store).get().collapsed["rhy.seq"]).toBe(false);
  });

  it("survives unreadable storage and a storage that refuses writes", () => {
    const bad = new LayoutStore({ get: () => "{not json", set: () => { throw new Error("full"); } });
    expect(bad.get().tab).toBe("live");
    expect(() => bad.patch({ tab: "packs" })).not.toThrow();
    expect(bad.get().tab).toBe("packs");
  });

  it("notifies subscribers and stops after unsubscribe; reset restores defaults", () => {
    const s = new LayoutStore(mem()); let n = 0; const off = s.subscribe(() => { n++; });
    s.patch({ tab: "visuals" }); expect(n).toBe(1); off(); s.patch({ tab: "packs" }); expect(n).toBe(1);
    s.reset(); expect(s.get().tab).toBe("live");
  });

  it("Easy layout is a subset of Professional, which shows every Live panel", () => {
    expect(PRO_PANELS.length).toBe(LIVE_PANELS.length);
    for (const id of EASY_PANELS) expect(PRO_PANELS).toContain(id);
    expect(EASY_PANELS.length).toBeLessThan(PRO_PANELS.length);
  });
});

describe("beat position for the context bar", () => {
  const make = (clock: () => unknown) => new RhythmEngine({ clock: clock as never, now: () => 0, play: () => undefined, seed: 1 });
  it("gives the beat within the bar from a usable clock and never moves the deck", () => {
    const e = make(() => ({ beats: 9.4, bpm: 120, playing: true, reliable: true, deck: 0 }));
    expect(e.beatInBar()).toBe(2);
  });
  it("is null when there is no usable clock or the clock throws", () => {
    expect(make(() => ({ beats: null, bpm: null, playing: false, reliable: false, deck: null })).beatInBar()).toBeNull();
    expect(make(() => { throw new Error("no deck"); }).beatInBar()).toBeNull();
    expect(make(() => ({ beats: 4, bpm: 120, playing: false, reliable: true, deck: 0 })).beatInBar()).toBeNull();
  });
});
