import { describe, expect, it } from "vitest";
import { applyImport, buildBundle, cmpVersion, floatToWavB64, hashContent, parseBundle, PkRegistry, previewImport, validateBundle, wavB64ToFloat, type Adapter, type PkResource, type ResKind } from "../src/performance-keys/packs/bundle";

function mem(kind: ResKind, seed: PkResource[] = [], builtin: string[] = []): Adapter & { store: Map<string, PkResource> } {
  const store = new Map(seed.map((r) => [r.id, r]));
  return { kind, store, list: () => [...[...store.values()].map((r) => ({ id: r.id, name: r.name, builtin: false })), ...builtin.map((id) => ({ id, name: id, builtin: true }))], get: (id) => store.get(id) ?? null, put: (r) => { store.set(r.id, r); return true; }, remove: (id) => store.delete(id) };
}
const res = (kind: ResKind, id: string, data: unknown, requires: PkResource["requires"] = []): PkResource => ({ kind, id, name: id, data, requires });
const reg = (...a: Adapter[]) => new PkRegistry(a);
const KINDS: ResKind[] = ["sample", "instrument", "sampler", "pattern", "macro", "zones", "mapping", "showpreset", "published", "session", "launchpad"];
const full = (seed: Partial<Record<ResKind, PkResource[]>> = {}) => reg(...KINDS.map((k) => mem(k, seed[k] ?? [], k === "instrument" ? ["factory.piano"] : [])));

describe("bundle export", () => {
  it("includes needed resources, leaves built-ins out, reports missing ones", () => {
    const r = full({ session: [res("session", "s1", {}, [{ kind: "sampler", id: "k1" }, { kind: "instrument", id: "factory.piano" }, { kind: "pattern", id: "gone" }])], sampler: [res("sampler", "k1", { a: 1 }, [{ kind: "sample", id: "w1" }])], sample: [res("sample", "w1", { wav: "x" })] });
    const b = buildBundle(r, [{ kind: "session", id: "s1" }], { name: "Mine", appVersion: "0.1.84", now: 1 });
    expect(b.resources.map((x) => x.id).sort()).toEqual(["k1", "s1", "w1"]);
    expect(b.warnings.join(" ")).toMatch(/gone/);
  });
  it("survives a round trip and rejects junk or newer formats", () => {
    const b = buildBundle(full({ pattern: [res("pattern", "p", { s: [1] })] }), [{ kind: "pattern", id: "p" }], { name: "x", appVersion: "1" });
    expect(parseBundle(JSON.stringify(b))).toMatchObject({ ok: true });
    expect(parseBundle("nope").ok).toBe(false);
    expect(validateBundle({ format: "dbdj.pk-bundle", version: 99, resources: [] }).ok).toBe(false);
    expect(validateBundle({ format: "other" }).ok).toBe(false);
  });
  it("drops malformed and duplicate resources", () => {
    const v = validateBundle({ format: "dbdj.pk-bundle", version: 1, resources: [{ kind: "nope", id: "a" }, { kind: "pattern", id: "a" }, { kind: "pattern", id: "a" }, null, { kind: "pattern", id: "" }] });
    expect(v.ok && v.bundle.resources.length).toBe(1);
  });
});

describe("bundle import", () => {
  const incoming = () => buildBundle(full({ pattern: [res("pattern", "p", { v: 2 })], session: [res("session", "s", { pat: "p" }, [{ kind: "pattern", id: "p" }])] }), [{ kind: "session", id: "s" }], { name: "b", appVersion: "1" });
  it("previews new / same / conflict without changing anything", () => {
    const local = full({ pattern: [res("pattern", "p", { v: 1 })], session: [res("session", "s", { pat: "p" }, [{ kind: "pattern", id: "p" }])] });
    const pv = previewImport(incoming(), local, "0.1.84");
    expect(pv.counts.conflict).toBe(1); expect(pv.counts.same).toBe(1);
    expect((local.get({ kind: "pattern", id: "p" })!.data as { v: number }).v).toBe(1);
  });
  it("keep-both gives conflicts new ids and repoints references", () => {
    const local = full({ pattern: [res("pattern", "p", { v: 1 })] });
    let n = 0; const out = applyImport(incoming(), local, { resolution: "keep-both", newId: () => `n${++n}` });
    expect(out.remapped).toEqual([{ from: "p", to: "n1" }]);
    expect(local.get({ kind: "pattern", id: "p" })!.data).toEqual({ v: 1 });
    expect(local.get({ kind: "pattern", id: "n1" })!.data).toEqual({ v: 2 });
    expect(local.get({ kind: "session", id: "s" })!.data).toEqual({ pat: "n1" });
    expect(local.get({ kind: "session", id: "s" })!.requires).toEqual([{ kind: "pattern", id: "n1" }]);
  });
  it("replace and skip behave", () => {
    const a = full({ pattern: [res("pattern", "p", { v: 1 })] }); applyImport(incoming(), a, { resolution: "replace" });
    expect(a.get({ kind: "pattern", id: "p" })!.data).toEqual({ v: 2 });
    const b = full({ pattern: [res("pattern", "p", { v: 1 })] }); applyImport(incoming(), b, { resolution: "skip" });
    expect(b.get({ kind: "pattern", id: "p" })!.data).toEqual({ v: 1 });
  });
  it("does not install the same content twice", () => {
    const l = full(); applyImport(incoming(), l, { resolution: "keep-both" }); const again = applyImport(incoming(), l, { resolution: "keep-both" });
    expect(again.installed.length).toBe(0); expect(l.list("pattern").length).toBe(1);
  });
  it("flags missing needs and too-new packs", () => {
    const b = buildBundle(full({ session: [res("session", "s", {}, [{ kind: "sampler", id: "zz" }])] }), [{ kind: "session", id: "s" }], { name: "b", appVersion: "1" });
    b.resources[0]!.requires = [{ kind: "sampler", id: "zz" }];
    expect(previewImport(b, full(), "1").missing).toHaveLength(1);
    b.pack = { id: "p", name: "p", version: "1", author: "", description: "", licence: null, provenance: "", minApp: "9.0.0" };
    expect(previewImport(b, full(), "0.1.84").tooNew).toBe(true);
  });
});

describe("helpers", () => {
  it("hash is order independent", () => { expect(hashContent({ a: 1, b: 2 })).toBe(hashContent({ b: 2, a: 1 })); expect(hashContent({ a: 1 })).not.toBe(hashContent({ a: 2 })); });
  it("compares versions", () => { expect(cmpVersion("0.1.84", "0.1.9")).toBe(1); expect(cmpVersion("1.0", "1.0.0")).toBe(0); expect(cmpVersion("0.9", "1")).toBe(-1); });
  it("round-trips WAV payloads", () => {
    const x = Float32Array.from({ length: 200 }, (_, i) => Math.sin(i / 5) * 0.5); const back = wavB64ToFloat(floatToWavB64([x, x], 44100))!;
    expect(back.rate).toBe(44100); expect(back.channels).toHaveLength(2); expect(Math.abs(back.channels[0]![37]! - x[37]!)).toBeLessThan(1e-3);
    expect(wavB64ToFloat("AAAA")).toBeNull();
  });
});
