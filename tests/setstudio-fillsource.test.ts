import { describe, expect, it } from "vitest";
import { fillSourceOptions, resolveFillSource, parseFillSource, fillSourceValue, type FillSourceEnv } from "../src/setstudio/fillSource";
import type { Collection } from "../src/library/CollectionStore";

const col = (id: string, kind: "crate" | "folder", parentId: string | null, extra: Partial<Collection> = {}): Collection => ({ id, kind, name: id, parentId, position: 0, color: null, icon: null, description: "", pinned: false, favorite: false, refs: [], smart: null, createdAt: 0, updatedAt: 0, ...extra } as Collection);
const members: Record<string, string[]> = { a: ["t1", "t2"], b: ["t2", "t3"], s: ["t9"] };
const env: FillSourceEnv = {
  collections: [col("f", "folder", null), col("a", "crate", "f"), col("sub", "folder", "f"), col("b", "crate", "sub"), col("s", "crate", null, { smart: { placement: "crate" } as never }), col("q", "crate", null, { smart: { placement: "search" } as never })],
  playlists: [{ id: "p", name: "Warm", refs: ["t5"] }],
  members: (id) => (members[id] ? new Set(members[id]) : undefined),
};

describe("Auto Fill source", () => {
  it("resolves a playlist, crate and Smart Crate", () => {
    expect([...resolveFillSource({ kind: "playlist", id: "p" }, env)!.refs]).toEqual(["t5"]);
    expect([...resolveFillSource({ kind: "collection", id: "a" }, env)!.refs]).toEqual(["t1", "t2"]);
    expect([...resolveFillSource({ kind: "collection", id: "s" }, env)!.refs]).toEqual(["t9"]);
  });
  it("a folder is the union of everything inside it, subfolders included", () => {
    expect([...resolveFillSource({ kind: "collection", id: "f" }, env)!.refs].sort()).toEqual(["t1", "t2", "t3"]);
  });
  it("a deleted source is null so callers never widen to the whole library", () => {
    expect(resolveFillSource({ kind: "collection", id: "gone" }, env)).toBeNull();
    expect(resolveFillSource({ kind: "playlist", id: "gone" }, env)).toBeNull();
  });
  it("lists options by group and hides saved searches", () => {
    const o = fillSourceOptions(env);
    expect(o.map((x) => `${x.group}:${x.label}`)).toEqual(["Playlists:Warm", "Crates:a", "Crates:b", "Smart Crates:s", "Folders:f", "Folders:sub"]);
  });
  it("round-trips the select value", () => {
    expect(parseFillSource(fillSourceValue({ kind: "collection", id: "x:y" }))).toEqual({ kind: "collection", id: "x:y" });
    expect(parseFillSource("")).toBeNull();
  });
});
