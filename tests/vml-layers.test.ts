import { describe, it, expect } from "vitest";
import {
  COMPOSITION_VERSION, MAX_LAYERS, countVisualisers, addLayer, assetIds, countLayers, duplicateLayer, emptyComposition, findLayer, groupLayers, isLegacyOnly, makeLayer, moveLayer, placementPatch, removeLayer, ungroup, updateLayer, validateComposition,
} from "../src/vdj/layers/types";
import { FILTERS, filterCss } from "../src/vdj/layers/filters";
import { ReactiveEvaluator, NO_AUDIO } from "../src/vdj/layers/reactive";
import { CompositeGuard, FALLBACK_LIMITS } from "../src/vdj/layers/guard";
import { TEMPLATES } from "../src/vdj/layers/templates";
import { ASSET_ID_RE, checkImport, cleanTags, queryAssets, DEFAULT_MEDIA_QUERY, sniffMatchesExt, type MediaAsset } from "../src/vdj/layers/mediaTypes";
import { StateReceiver, StateSender, type PortLike, type Timers } from "../src/vdj/engine/transport";

describe("VML composition model", () => {
  it("empty composition is legacy-only (visualiser alone) and valid", () => {
    const c = emptyComposition("x");
    expect(c.version).toBe(COMPOSITION_VERSION);
    expect(isLegacyOnly(c)).toBe(true);
    expect(validateComposition(JSON.parse(JSON.stringify(c))).ok).toBe(true);
  });
  it("add / duplicate / move / group / ungroup / remove keep ids unique and obey limits", () => {
    let c = emptyComposition("x");
    const a = makeLayer("solid", { name: "A" }), b = makeLayer("text", { name: "B" });
    c = addLayer(addLayer(c, a), b);
    expect(isLegacyOnly(c)).toBe(false);
    c = duplicateLayer(c, a.id);
    const ids = new Set<string>(); const walkIds = (ls: typeof c.layers) => ls.forEach((l) => { ids.add(l.id); if (l.kind === "group") walkIds(l.children); });
    walkIds(c.layers); expect(ids.size).toBe(countLayers(c));
    const i0 = c.layers.findIndex((l) => l.id === b.id);
    c = moveLayer(c, b.id, 0); expect(c.layers[0].id).toBe(b.id); expect(i0).toBeGreaterThan(0);
    c = groupLayers(c, [a.id, b.id]);
    expect(c.layers.some((l) => l.kind === "group")).toBe(true);
    const g = c.layers.find((l) => l.kind === "group")!;
    c = ungroup(c, g.id); expect(c.layers.some((l) => l.kind === "group")).toBe(false);
    c = removeLayer(c, a.id); expect(findLayer(c, a.id)).toBeNull();
  });
  it("allows up to 4 visualiser layers and caps layer count", () => {
    let c = emptyComposition("x");
    for (let i = 0; i < 6; i++) c = addLayer(c, makeLayer("visualiser"));
    expect(countVisualisers(c)).toBe(4);
    for (let i = 0; i < 40; i++) c = addLayer(c, makeLayer("solid"));
    expect(countLayers(c)).toBeLessThanOrEqual(MAX_LAYERS);
  });
  it("validation clamps numbers, rejects hostile input and drops unknown fields", () => {
    expect(validateComposition(null).ok).toBe(false);
    expect(validateComposition("x").ok).toBe(false);
    const c = addLayer(emptyComposition("x"), makeLayer("solid"));
    const bad = JSON.parse(JSON.stringify(c)); const bi = bad.layers.findIndex((x: { kind: string }) => x.kind === "solid"); bad.layers[bi].opacity = 99; bad.layers[bi].transform.scale = -5; bad.layers[bi].evil = "<script>"; bad.layers[bi].blend = "bogus"; bad.layers[bi].color = "red; x";
    const v = validateComposition(bad);
    expect(v.ok).toBe(true);
    if (v.ok) { const l = v.comp.layers.find((x) => x.kind === "solid") as unknown as Record<string, unknown>; expect(l.opacity).toBe(1); expect((l.transform as { scale: number }).scale).toBeGreaterThan(0); expect(l.evil).toBeUndefined(); expect(l.blend).toBe("normal"); expect(l.color).toMatch(/^#[0-9a-f]{6}$/i); }
  });
  it("rejects oversize documents and image layers with hostile asset ids", () => {
    const huge = { ...emptyComposition("x"), name: "x".repeat(10) } as Record<string, unknown>; huge.layers = Array.from({ length: 500 }, () => makeLayer("solid"));
    const v = validateComposition(huge); if (v.ok) expect(countLayers(v.comp)).toBeLessThanOrEqual(MAX_LAYERS);
    const img = addLayer(emptyComposition("x"), makeLayer("image", { assetId: "../../etc/passwd" }));
    const v2 = validateComposition(JSON.parse(JSON.stringify(img)));
    if (v2.ok) expect(assetIds(v2.comp).every((i) => /^[A-Za-z0-9._:-]{1,64}$/.test(i) && !i.includes("/"))).toBe(true);
  });
  it("update patch and placement presets", () => {
    const l = makeLayer("image"); const c = addLayer(emptyComposition("x"), l);
    expect(findLayer(updateLayer(c, l.id, { opacity: 0.3 }), l.id)!.opacity).toBe(0.3);
    expect(placementPatch("full").transform.scale).toBeGreaterThan(0);
    expect(placementPatch("bottom-right").transform.x).toBeGreaterThan(0.5);
  });
  it("every template is valid, has only generated content (no asset ids bound) and fits the limits", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(expect.arrayContaining(["scouts-disco", "christmas-party", "birthday", "wedding", "corporate", "neon-nightclub", "ambient", "logo-visualiser", "photo-slideshow"]));
    for (const t of TEMPLATES) { const c = t.build(); expect(validateComposition(JSON.parse(JSON.stringify(c))).ok, t.id).toBe(true); expect(assetIds(c)).toEqual([]); expect(countLayers(c)).toBeLessThanOrEqual(MAX_LAYERS); }
  });
});

describe("VML filters", () => {
  it("produce CSS for every look, none for none/zero, and clamp hostile values", () => {
    for (const id of FILTERS) { const css = filterCss({ id, amount: 1 }); expect(id === "none" ? css === "" : css.length > 0, id).toBe(true); expect(css).not.toMatch(/url|;|\{/); }
    expect(filterCss({ id: "pop", amount: 0 })).toBe("");
    expect(filterCss({ id: "pop", amount: 99 })).toBe(filterCss({ id: "pop", amount: 1 }));
  });
  it("validation defaults missing filters and drops unknown ones", () => {
    const c = addLayer(emptyComposition("x"), makeLayer("image")); const j = JSON.parse(JSON.stringify(c));
    delete j.layers[1].filter; let v = validateComposition(j); expect(v.ok && v.comp.layers[1].filter.id).toBe("none");
    j.layers[1].filter = { id: "url(evil)", amount: 5 }; v = validateComposition(j); expect(v.ok && v.comp.layers[1].filter).toEqual({ id: "none", amount: 1 });
    j.layers[1].filter = { id: "pop", amount: 0.5 }; v = validateComposition(j); expect(v.ok && v.comp.layers[1].filter).toEqual({ id: "pop", amount: 0.5 });
  });
});

describe("VML audio-reactive evaluation", () => {
  const mk = (target: "opacity" | "scale", amount = 1) => makeLayer("solid", { reactive: [{ source: "bass", target, amount, smoothing: 0, sensitivity: 1, min: target === "opacity" ? 0 : 0.5, max: target === "opacity" ? 1 : 1.5 }] });
  const A = { ...NO_AUDIO, bass: 1, live: true };
  it("maps and bounds scale", () => { const r = new ReactiveEvaluator().resolve(mk("scale"), { opacity: 1, scale: 1, intensity: 1 }, A, 0.016); expect(r.scale).toBeGreaterThan(1); expect(r.scale).toBeLessThanOrEqual(1.5); });
  it("no audio → base values", () => { const r = new ReactiveEvaluator().resolve(mk("scale"), { opacity: 1, scale: 1, intensity: 1 }, NO_AUDIO, 0.016); expect(r.scale).toBe(1); });
  it("opacity changes are slew-limited (cannot strobe through reactive mapping)", () => {
    const ev = new ReactiveEvaluator(); const l = mk("opacity", -1);
    ev.resolve(l, { opacity: 1, scale: 1, intensity: 1 }, NO_AUDIO, 0.016, 1.5);
    const r = ev.resolve(l, { opacity: 1, scale: 1, intensity: 1 }, A, 0.016, 1.5);
    expect(1 - r.opacity).toBeLessThanOrEqual(1.5 * 0.016 + 1e-9);
  });
});

describe("VML composite safety guard", () => {
  const lim = FALLBACK_LIMITS;
  it("caps mean luminance immediately", () => { const g = new CompositeGuard(); const s = g.step(1, 0, lim); expect(s.gain).toBeLessThan(1); expect(s.limited).not.toBe("none"); });
  it("steady dim content is untouched", () => { const g = new CompositeGuard(); let s = g.step(0.2, 0, lim); for (let t = 50; t < 1000; t += 50) s = g.step(0.2, t, lim); expect(s.gain).toBe(1); expect(s.limited).toBe("none"); });
  it("a rapid bright/dark alternation is limited (gain falls below 1) and never amplifies", () => {
    const g = new CompositeGuard(); let min = 1;
    for (let t = 0; t < 3000; t += 50) { const s = g.step((t / 50) % 2 ? 0.4 : 0, t, lim); min = Math.min(min, s.gain); expect(s.gain).toBeLessThanOrEqual(1); }
    expect(min).toBeLessThan(1);
  });
  it("unreadable luminance fails safe", () => { const g = new CompositeGuard(); expect(g.step(NaN, 0, lim).gain).toBeLessThan(1); });
});

describe("VML media rules", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  it("import checks extension/signature/size", () => {
    expect(checkImport("logo.png", 1000, PNG).ok).toBe(true);
    expect(checkImport("logo.exe", 1000, PNG).ok).toBe(false);
    expect(checkImport("fake.png", 1000, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).ok).toBe(false);
    expect(checkImport("big.png", 10 * 1024 * 1024 * 1024, PNG).ok).toBe(false);
    expect(sniffMatchesExt(PNG, ".png")).toBe(true);
  });
  it("SVG is accepted only as an XML/SVG document", () => {
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    expect(sniffMatchesExt(svg, ".svg")).toBe(true);
    expect(sniffMatchesExt(new TextEncoder().encode("MZ binary"), ".svg")).toBe(false);
  });
  it("asset ids, tags", () => { expect(ASSET_ID_RE.test("a".repeat(20))).toBe(true); expect(ASSET_ID_RE.test("../x")).toBe(false); expect(cleanTags(["A ", "a", "<b>", 5, "x".repeat(80)]).length).toBeLessThanOrEqual(3); });
  it("query filters and sorts", () => {
    const base = { ext: ".png", fileName: "", managed: false, size: 1, hash: "", width: 1, height: 1, duration: null, format: "png", status: "ok", statusNote: null, missing: false, tags: [], favourite: false, collection: null, hasThumb: false, addedAt: 1, usedBy: [] } as const;
    const all = [{ ...base, id: "1", kind: "image", name: "Logo" }, { ...base, id: "2", kind: "video", name: "Loop", favourite: true, addedAt: 2 }, { ...base, id: "3", kind: "image", name: "Gone", missing: true, addedAt: 3 }] as unknown as MediaAsset[];
    expect(queryAssets(all, { ...DEFAULT_MEDIA_QUERY, kind: "video" }).map((a) => a.id)).toEqual(["2"]);
    expect(queryAssets(all, { ...DEFAULT_MEDIA_QUERY, text: "log" }).map((a) => a.id)).toEqual(["1"]);
    expect(queryAssets(all, { ...DEFAULT_MEDIA_QUERY, showMissingOnly: true }).map((a) => a.id)).toEqual(["3"]);
    expect(queryAssets(all, { ...DEFAULT_MEDIA_QUERY, favouritesOnly: true }).map((a) => a.id)).toEqual(["2"]);
  });
});

describe("VML audience link", () => {
  function linked(): [PortLike, PortLike] {
    const a: PortLike = { postMessage: (m) => queueMicrotask(() => b.onmessage?.({ data: m })), onmessage: null };
    const b: PortLike = { postMessage: (m) => queueMicrotask(() => a.onmessage?.({ data: m })), onmessage: null };
    return [a, b];
  }
  const timers: Timers = { now: () => 0, setInterval: () => 1, clearInterval: () => {} };
  const rig = () => { const [t, r] = linked(); const got: { rev: number; json: string; ms: number }[] = []; const tx = new StateSender(t, "s1", timers); new StateReceiver(r, "s1", { onState() {}, onCommand: () => ({ ok: true }), onFailsafe() {}, onComposition: (rev, json, ms) => got.push({ rev, json, ms }) }, timers, 1500); return { tx, t, got }; };
  const wait = () => new Promise((r) => setTimeout(r, 5));
  it("delivers compositions with a clamped transition", async () => { const x = rig(); x.tx.sendComposition(3, "{}", 99999); await wait(); expect(x.got).toEqual([{ rev: 3, json: "{}", ms: 49999 }]); });
  it("drops oversized and wrong-session messages", async () => {
    const x = rig(); x.tx.sendComposition(1, "x".repeat(70 * 1024), 0);
    x.t.postMessage({ kind: "comp", session: "other", rev: 2, json: "{}", t: 0 }); await wait(); expect(x.got).toEqual([]);
  });
});
