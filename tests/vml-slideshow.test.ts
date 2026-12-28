import { describe, expect, it } from "vitest";
import { advanceSlides, slideOrder, slideView } from "../src/vdj/layers/slideshow";
import { makeLayer, validateComposition, emptyComposition, assetIds, MAX_SLIDES, type SlideshowLayer } from "../src/vdj/layers/types";
import { newPlaylist, playlistLayer, reorderItems, sanitisePlaylists, missingItems } from "../src/vdj/layers/playlists";

const items = (n: number, kind: "image" | "video" = "image") => Array.from({ length: n }, (_, i) => ({ assetId: `a${i}`, kind, durationMs: null as number | null }));
const show = (over: Record<string, unknown> = {}) => makeLayer("slideshow", { items: items(3), defaultMs: 2000, crossMs: 0, repeat: true, ...over }) as SlideshowLayer;
const run = (l: SlideshowLayer, totalMs: number, step = 100) => { let s = advanceSlides(undefined, l, 0); for (let t = 0; t < totalMs; t += step) s = advanceSlides(s, l, step); return s; };

describe("slideshow timing", () => {
  it("advances by the item duration and repeats", () => {
    const l = show(); expect(run(l, 2100).idx).toBe(1); expect(run(l, 4100).idx).toBe(2); expect(run(l, 6100).idx).toBe(0);
  });
  it("stops on the last item when repeat is off", () => {
    const s = run(show({ repeat: false }), 20000); expect(s.idx).toBe(2); expect(s.done).toBe(true);
  });
  it("per-item duration overrides the default; durations are at least 1 s", () => {
    const l = show({ items: [{ assetId: "a", kind: "image", durationMs: 5000 }, { assetId: "b", kind: "image", durationMs: null }] });
    expect(run(l, 4900).idx).toBe(0); expect(run(l, 5100).idx).toBe(1);
  });
  it("pause freezes, next/prev skip, restart returns to the first item", () => {
    let l = show({ playing: false }); expect(run(l, 10000).idx).toBe(0);
    l = show(); let s = run(l, 2100); expect(s.idx).toBe(1);
    s = advanceSlides(s, { ...l, skip: 1 }, 0); expect(s.idx).toBe(2); expect(s.tIn).toBe(0);
    s = advanceSlides(s, { ...l, skip: 0 }, 0); expect(s.idx).toBe(1);
    s = advanceSlides(s, { ...l, skip: 0, restart: l.restart + 1 }, 0); expect(s.idx).toBe(0);
    s = advanceSlides(s, { ...l, skip: -1, restart: l.restart + 1 }, 0); expect(s.idx).toBe(2);   // previous wraps when repeating
  });
  it("a long hidden gap does not skip the whole show", () => {
    const l = show(); let s = advanceSlides(undefined, l, 0); s = advanceSlides(s, l, 60000); expect(s.idx).toBe(0);
  });
  it("crossfades only between images", () => {
    const l = show({ crossMs: 1000 }); const s = { idx: 0, tIn: 1500, restart: l.restart, skip: l.skip, done: false };
    expect(slideView(s, l)!.mix).toBeCloseTo(0.5); expect(slideView({ ...s, tIn: 500 }, l)!.mix).toBe(0);
    const v = show({ crossMs: 1000, items: [{ assetId: "a", kind: "video", durationMs: 2000 }, { assetId: "b", kind: "image", durationMs: 2000 }] });
    expect(slideView({ ...s, restart: v.restart, skip: v.skip }, v)!.mix).toBe(0);
  });
  it("shuffle is deterministic per seed and a permutation", () => {
    const a = slideOrder(10, "shuffle", 7), b = slideOrder(10, "shuffle", 7), c = slideOrder(10, "shuffle", 8);
    expect(a).toEqual(b); expect([...a].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]); expect(a).not.toEqual(c); expect(slideOrder(4, "sequence", 7)).toEqual([0, 1, 2, 3]);
  });
});

describe("slideshow documents", () => {
  it("validates, clamps and bounds the item count; unknown/unsafe ids are dropped", () => {
    const c = JSON.parse(JSON.stringify(emptyComposition())); c.layers.push({ ...makeLayer("slideshow"), items: [...items(100), { assetId: "../bad", kind: "image" }, { assetId: "ok", kind: "weird", durationMs: 1 }], defaultMs: 5, crossMs: 99999, zoom: 4 });
    const v = validateComposition(c); expect(v.ok).toBe(true); if (!v.ok) return;
    const s = v.comp.layers[1] as SlideshowLayer; expect(s.items.length).toBe(MAX_SLIDES); expect(s.defaultMs).toBe(1000); expect(s.crossMs).toBe(3000); expect(s.zoom).toBe(0.3);
  });
  it("assetIds includes slideshow items so missing media is reported", () => {
    const c = emptyComposition(); expect(assetIds({ ...c, layers: [...c.layers, show({ items: items(2) })] }).sort()).toEqual(["a0", "a1"]);
  });
  it("playlists sanitise, reorder and report missing items", () => {
    const p = { ...newPlaylist("x"), items: items(3) };
    expect(sanitisePlaylists([p, { id: "bad id" }, 7]).length).toBe(1);
    expect(reorderItems(p.items, 0, 2).map((i) => i.assetId)).toEqual(["a1", "a2", "a0"]);
    expect(missingItems(p, (id) => (id === "a1" ? { missing: true } : id === "a2" ? null : { missing: false }))).toBe(2);
    expect((playlistLayer(p) as SlideshowLayer).items).toHaveLength(3);
  });
});
