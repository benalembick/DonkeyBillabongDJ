import { describe, expect, it } from "vitest";
import { buildPack, readPack, sha256Hex, MAX_PACK_BYTES } from "../src/vdj/show/showPack";
import { emptyShow } from "../src/vdj/show/visualShow";
import { emptyComposition, addLayer, makeLayer } from "../src/vdj/layers/types";

const comp = () => addLayer(emptyComposition(), makeLayer("shape", { name: "Box" }) as never);
const show = () => { const s = emptyShow("Gala"); s.tracks[0].clips = [{ id: "c1", kind: "scene", t: 0, dur: 5000, label: "Intro", ref: "scA" }, { id: "c2", kind: "scene", t: 9000, dur: 5000, label: "Gone", ref: "scMissing" }]; return s; };
const scenes = () => [{ id: "scA", name: "Intro scene", composition: comp() }, { id: "unused", name: "Other", composition: comp() }];

describe("show package", () => {
  it("round-trips, remaps every id, includes only used scenes and never overwrites", async () => {
    const s = show(); const text = await buildPack(s, scenes(), []);
    const r = await readPack(text); expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.scenes.length).toBe(1); expect(r.scenes[0].id).not.toBe("scA"); expect(r.scenes[0].composition.id).toBe(r.scenes[0].id);
    expect(r.show.id).not.toBe(s.id); expect(r.show.tracks[0].id).not.toBe(s.tracks[0].id);
    expect(r.show.tracks[0].clips[0].ref).toBe(r.scenes[0].id); expect(r.show.tracks[0].clips[1].ref).toBeNull();
    expect(r.warnings.join(" ")).toMatch(/not included/);
  });
  it("rejects tampering (hash), wrong format, oversize and non-JSON", async () => {
    const text = await buildPack(show(), scenes(), []); const f = JSON.parse(text);
    f.payload = f.payload.replace("Gala", "Evil"); expect((await readPack(JSON.stringify(f))).ok).toBe(false);
    expect((await readPack(JSON.stringify({ ...JSON.parse(text), format: "x" }))).ok).toBe(false);
    expect((await readPack("{{{")).ok).toBe(false); expect((await readPack("x".repeat(MAX_PACK_BYTES + 1))).ok).toBe(false);
  });
  it("sanitises hostile content even when the hash is valid", async () => {
    const payload = JSON.stringify({ show: { v: 1, id: "../../x", name: "<img onerror=1>", durMs: 1e15, tracks: [{ clips: [{ kind: "scene", t: 0, dur: 1, ref: "a/b" }] }], markers: [] }, scenes: [{ id: "q", name: "<script>", composition: { not: "valid" } }], media: [{ id: "../../etc/passwd", name: "x", kind: "image", size: 1 }, { id: "a".repeat(20), name: "C:\\evil\\<b>.exe", kind: "image", size: -5 }] });
    const text = JSON.stringify({ format: "dbdj-show-pack", v: 1, created: 0, sha256: await sha256Hex(payload), payload });
    const r = await readPack(text); expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.scenes.length).toBe(0); expect(r.show.name).not.toMatch(/[<>]/); expect(r.show.id).toMatch(/^[A-Za-z0-9._:~-]+$/); expect(r.media.length).toBe(1);
    expect(r.media[0].name).not.toMatch(/[\\/:<>]/); expect(r.media[0].size).toBe(0);
  });
});
