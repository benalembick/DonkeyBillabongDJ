import { describe, expect, it } from "vitest";
import { applyPackage, type PackHost } from "../src/unified/showPackageIO";
import { buildPack } from "../src/vdj/show/showPack";
import { emptyShow } from "../src/vdj/show/visualShow";
import { emptyComposition, makeLayer } from "../src/vdj/layers/types";
import { sanitiseDoc } from "../src/unified/UnifiedControl";

/** A package made on another rig: ids that will not exist here, a lighting scene on pad 1, a rule, a map naming a fixture this rig lacks. */
async function packageText() {
  const comp = emptyComposition("Pic"); comp.layers.push(makeLayer("image", { assetId: "a".repeat(20) } as never) as never);
  const scene = { id: "s_orig1", name: "Pic", composition: { ...comp, id: "s_orig1" } };
  const show = emptyShow("Imported show"); show.tracks[0]!.clips.push({ id: "c1", kind: "lscene", t: 0, dur: 4, label: "Strobe-free wash", ref: "lscene_orig" } as never, { id: "c2", kind: "leffect", t: 4, dur: 4, label: "Pulse", ref: "fxp_orig" } as never, { id: "c3", kind: "lscene", t: 8, dur: 4, label: "Missing", ref: "lscene_not_included" } as never);
  const showText = await buildPack(show, [scene as never], [], 1, ["s_orig1"]);
  const unified = { v: 1, scenes: [{ id: "us_orig", name: "Drop", visualSceneId: "s_orig1", lightingSceneId: "lscene_orig", mapId: "map_orig", syncOn: true }, { id: "us_nolx", name: "Nolx", visualSceneId: null, lightingSceneId: "lscene_gone", mapId: null }],
    palettes: [], maps: [{ id: "map_orig", name: "Wall", regions: [{ id: "r1", name: "Left", x: 0, y: 0, w: 0.5, h: 1, targets: [{ kind: "fixture", id: "orig-par-9" }] }] }],
    rules: [{ id: "rule1", on: "phrase", every: 2, sceneId: "us_orig", mode: "take", enabled: true }, { id: "rule2", on: "bar", every: 1, sceneId: "ghost", mode: "prepare", enabled: true }], armed: true, blackout: false };
  const lighting = JSON.stringify({ schema: "dbdj.lighting-scenes/1", scenes: [{ id: "lscene_orig", slot: 1, name: "Wash", looks: {} }] });
  const presets = JSON.stringify({ schema: "dbdj.lighting-effect-presets/1", presets: [{ id: "fxp_orig", name: "Pulse", slot: 1, type: "pulse", settings: {} }] });
  return JSON.stringify({ v: 1, name: "Imported show", show: showText, unified, lighting, presets, fixtures: [{ id: "orig-par-9", name: "Orig PAR 9", mode: "5ch" }] });
}

function host() {
  const merged: { parts: any }[] = []; const lightingScenes: any[] = [{ id: "scene_existing", slot: 1, name: "Mine" }]; const savedShows: any[] = [];
  const h: PackHost = {
    unified: { exportDoc: () => ({}), mergeImported: (p: any) => { merged.push({ parts: p }); return { scenes: p.scenes.length, palettes: 0, maps: p.maps.length, rules: (p.rules ?? []).filter((r: any) => p.scenes.some((s: any) => s.id === r.sceneId)).length }; }, doc: { scenes: [], palettes: [], maps: [] } } as never,
    lighting: {
      exportScenes: () => "", exportEffectPresets: () => "", fixtures: () => [{ id: "my-par-1", name: "PAR 1" }], scenes: () => lightingScenes,
      // The slot 1 pad is taken here: the imported scene lands on slot 2 with a NEW id, exactly like the real module.
      importScenes: (t: string) => { const idMap: Record<string, string> = {}; for (const s of JSON.parse(t).scenes) { idMap[s.id] = "scene_new_" + s.id; lightingScenes.push({ id: idMap[s.id], slot: 2 }); } return { added: 1, errors: [], idMap }; },
      importEffectPresets: (t: string) => { const idMap: Record<string, string> = {}; for (const p of JSON.parse(t).presets) idMap[p.id] = "fxp_new"; return { added: 1, errors: [], idMap }; },
    } as never,
    scenes: [], media: [], saveScene: async () => "x", saveShow: (s: any) => { savedShows.push(s); return s; },
  };
  return { h, merged, savedShows, lightingScenes };
}

describe("portable package dependency remapping (IHA-04)", () => {
  it("re-points combined scenes, timeline clips and rules at the imported items; rules start disabled", async () => {
    const { h, merged, savedShows } = host();
    const r = await applyPackage(h, { ok: true, data: await packageText(), idMap: { ["a".repeat(20)]: "n".repeat(20) }, added: 1, reused: 0, missingMedia: [], rejected: [] });
    expect(r.ok).toBe(true);
    const parts = merged[0]!.parts;
    const drop = parts.scenes.find((s: any) => s.name === "Drop");
    expect(drop.lightingSceneId).toBe("scene_new_lscene_orig");       // not the old id, and not the pad position
    expect(drop.visualSceneId).not.toBe("s_orig1"); expect(drop.visualSceneId).toBeTruthy();
    expect(drop.syncOn).toBe(false); expect(drop.id).not.toBe("us_orig");
    expect(parts.scenes.find((s: any) => s.name === "Nolx").lightingSceneId).toBeNull();
    expect(parts.rules).toHaveLength(1);                                // the rule pointing at an unknown scene is skipped
    expect(parts.rules[0].enabled).toBe(false); expect(parts.rules[0].sceneId).toBe(drop.id);
    expect(parts.rules[0]).toMatchObject({ on: "phrase", every: 2, mode: "take" });  // timing semantics preserved
    const clips = savedShows[0].tracks[0].clips;
    expect(clips.find((c: any) => c.id.startsWith("c") && c.label === "Strobe-free wash").ref).toBe("scene_new_lscene_orig");
    expect(clips.find((c: any) => c.label === "Pulse").ref).toBe("fxp_new");
    expect(clips.find((c: any) => c.label === "Missing").ref).toBeNull();
  });
  it("reports what was resolved and what needs the operator, and never guesses fixtures", async () => {
    const { h } = host();
    const r = await applyPackage(h, { ok: true, data: await packageText(), idMap: {}, added: 0, reused: 0, missingMedia: [], rejected: [] });
    const s = r.summary!;
    expect(s.imported).toMatchObject({ combinedScenes: 2, lightingScenes: 1, effectPresets: 1, rules: 1 });
    expect(s.remapped.some((x) => x.kind === "lighting scene" && x.to === "scene_new_lscene_orig")).toBe(true);
    expect(s.unresolved.join(" ")).toMatch(/Nolx/); expect(s.unresolved.join(" ")).toMatch(/Missing/);
    expect(s.unresolved.join(" ")).toMatch(/fixture/i);                // the map names a fixture this rig does not have
    expect(s.disabledRules).toBe(1);
    expect(s.actions.join(" ")).toMatch(/never guessed/); expect(s.actions.join(" ")).toMatch(/Nothing is armed/);
  });
  it("an imported package that tries to switch things on is neutralised", async () => {
    const t = JSON.parse(await packageText()); t.unified.rulesOn = true; t.unified.automation = { mode: "full" };
    const { h, merged } = host();
    await applyPackage(h, { ok: true, data: JSON.stringify(t), idMap: {}, added: 0, reused: 0, missingMedia: [], rejected: [] });
    expect(merged[0]!.parts.rules.every((x: any) => x.enabled === false)).toBe(true);
    void sanitiseDoc;
  });
});

import { sanitiseShow } from "../src/vdj/show/visualShow";
describe("Show Designer track lock (IHA-05)", () => {
  it("is kept through sanitising and only when true", () => {
    const s = emptyShow("x"); (s.tracks[0] as { locked?: boolean }).locked = true; const t = sanitiseShow(JSON.parse(JSON.stringify(s)))!;
    expect(t.tracks[0]!.locked).toBe(true); (s.tracks[0] as { locked?: unknown }).locked = "yes"; expect(sanitiseShow(JSON.parse(JSON.stringify(s)))!.tracks[0]!.locked).toBeUndefined();
  });
});
