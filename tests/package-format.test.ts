import { describe, expect, it } from "vitest";
import { audioEntryName, closure, detokenise, mentionedRefs, parseManifest, safeEntryName, tokenise, type World } from "../src/package/format";

const m = <T extends { id: string }>(...a: T[]) => new Map(a.map((x) => [x.id, x as T & Record<string, unknown>]));
const world = (p: Partial<World>): World => ({ collections: new Map(), playlists: new Map(), blendGroups: new Map(), sets: new Map(), events: new Map(), ...p } as World);

describe("package tokens", () => {
  it("replaces paths and ids (values and keys) and restores them for the new machine", () => {
    const doc = { id: "crt_1", refs: ["C:\\Music\\a.mp3", "C:\\Music\\b.mp3"], rule: { includes: ["C:\\Music\\a.mp3"], crate: "crt_2" }, byRef: { "C:\\Music\\b.mp3": 5 }, note: "plain" };
    const t = tokenise(doc, { refToKey: new Map([["C:\\Music\\a.mp3", "k1"], ["C:\\Music\\b.mp3", "k2"]]), ids: new Set(["crt_1", "crt_2"]) });
    expect(JSON.stringify(t)).not.toContain("Music");
    const back = detokenise(t, { keyToRef: new Map([["k1", "/Users/x/a.mp3"], ["k2", "/Users/x/b.mp3"]]), idMap: new Map([["crt_1", "NEW1"], ["crt_2", "NEW2"]]), originalRef: () => undefined });
    expect(back).toEqual({ id: "NEW1", refs: ["/Users/x/a.mp3", "/Users/x/b.mp3"], rule: { includes: ["/Users/x/a.mp3"], crate: "NEW2" }, byRef: { "/Users/x/b.mp3": 5 }, note: "plain" });
  });
  it("keeps an id that is not in the package and falls back to the original path for audio that was not packaged", () => {
    const back = detokenise({ a: "@@i:ghost", b: "@@t:k9" }, { keyToRef: new Map(), idMap: new Map(), originalRef: (k) => (k === "k9" ? "D:\\old.mp3" : undefined) });
    expect(back).toEqual({ a: "ghost", b: "D:\\old.mp3" });
  });
  it("round-trips a string that already looks like a token", () => {
    const maps = { refToKey: new Map<string, string>(), ids: new Set<string>() };
    const t = tokenise({ s: "@@t:evil" }, maps);
    expect(detokenise(t, { keyToRef: new Map([["evil", "X"]]), idMap: new Map(), originalRef: () => undefined })).toEqual({ s: "@@t:evil" });
  });
});

describe("package closure", () => {
  const folder: { id: string; kind: string; parentId: string | null; refs: string[] } = { id: "f", kind: "folder", parentId: null, refs: [] }, a = { id: "a", kind: "crate", parentId: "f", refs: ["/m/1.mp3"] }, b = { id: "b", kind: "crate", parentId: "f", refs: ["/m/2.mp3"] };
  const smart = { id: "s", kind: "crate", parentId: null, refs: [], smart: { query: { conditions: [{ field: "collection", value: "a" }] } } };
  it("a folder brings its whole subtree", () => {
    const r = closure([{ kind: "collection", id: "f" }], world({ collections: m(folder, a, b, smart) }));
    expect(r.collections.map((c) => c.id).sort()).toEqual(["a", "b", "f"]);
  });
  it("a crate on its own does not drag its parent folder, but a Smart Crate pulls in the crate its rules name", () => {
    expect(closure([{ kind: "collection", id: "a" }], world({ collections: m(folder, a, b) })).collections.map((c) => c.id)).toEqual(["a"]);
    const r = closure([{ kind: "collection", id: "s" }], world({ collections: m(folder, a, b, smart) }));
    expect(r.collections.map((c) => c.id).sort()).toEqual(["a", "s"]);
    expect(r.pulledIn).toEqual([{ kind: "collection", id: "a" }]);
  });
  it("a set pulls in the Blend Group it uses and cycles terminate", () => {
    const g = { id: "g1", tracks: [{ ref: { ref: "/m/1.mp3" } }] }, set = { id: "set1", groups: [{ blendGroupId: "g1" }], again: "set1" };
    const r = closure([{ kind: "set", id: "set1" }], world({ sets: m(set), blendGroups: m(g) }));
    expect(r.blendGroups.map((x) => x.id)).toEqual(["g1"]);
    expect(mentionedRefs([r.blendGroups[0]], new Set(["/m/1.mp3", "/m/2.mp3"]))).toEqual(["/m/1.mp3"]);
  });
});

describe("package files", () => {
  it("makes safe, ordered audio entry names", () => {
    expect(safeEntryName("a/b:c*.mp3")).toBe("a_b_c_.mp3");
    expect(safeEntryName("..hidden.")).toBe("hidden");
    expect(safeEntryName("", "x")).toBe("x");
    expect(audioEntryName(0, "Song.mp3")).toBe("audio/0001 - Song.mp3");
  });
  it("rejects files that are not packages and packages from the future", () => {
    expect(() => parseManifest("nope")).toThrow(/not a Donkey/);
    expect(() => parseManifest(JSON.stringify({ format: "other" }))).toThrow(/not a Donkey/);
    expect(() => parseManifest(JSON.stringify({ format: "dbdj-package", version: 99 }))).toThrow(/newer version/);
    expect(parseManifest(JSON.stringify({ format: "dbdj-package", version: 1 })).version).toBe(1);
  });
});
