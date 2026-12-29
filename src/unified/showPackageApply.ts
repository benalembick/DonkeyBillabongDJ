/**
 * Applying an imported show package (pure). Everything arrives as NEW items with fresh ids; nothing existing is overwritten; arming,
 * blackout, enabled rules/automation and live sync never come in (see neutraliseUnified). Visual scene ids and media ids are remapped
 * so the imported material points at the imported copies, and anything that cannot be resolved is reported, not guessed.
 */
import { sanitiseDoc, MAX_MAPS, MAX_PALETTES, MAX_SCENES, type UnifiedDoc } from "./UnifiedControl";
import { readPack } from "../vdj/show/showPack";
import { remapAssets, referencedAssets, type ShowPackData } from "./showPackage";
import { newShowId, type VisualShow } from "../vdj/show/visualShow";
import type { Composition } from "../vdj/layers/types";

export interface ImportPlan {
  show: VisualShow | null;
  scenes: { id: string; name: string; composition: Composition }[];
  unified: { scenes: UnifiedDoc["scenes"]; palettes: UnifiedDoc["palettes"]; maps: UnifiedDoc["maps"] };
  lighting: string | null; presets: string | null;
  warnings: string[];
}
const fresh = (p: string) => newShowId(p);

export async function planImport(data: ShowPackData, assetMap: Record<string, string>, have: { fixtureIds: Set<string>; lightingSceneIds: Set<string>; counts: { scenes: number; palettes: number; maps: number } }): Promise<{ ok: true; plan: ImportPlan } | { ok: false; error: string }> {
  const warnings: string[] = [];
  let show: VisualShow | null = null; let scenes: ImportPlan["scenes"] = []; let sceneIdMap: Record<string, string> = {};
  if (data.show) {
    const r = await readPack(data.show); if (!r.ok) return { ok: false, error: r.error };
    show = r.show; sceneIdMap = r.sceneIdMap; warnings.push(...r.warnings.filter((w) => !/media file\(s\) are referenced but not included/.test(w)));
    scenes = r.scenes.map((s) => ({ ...s, composition: remapAssets(s.composition, assetMap) }));
  }
  const missing = new Set<string>(); for (const s of scenes) for (const a of referencedAssets(s.composition)) if (!Object.values(assetMap).includes(a)) missing.add(a);
  if (missing.size) warnings.push(`${missing.size} media file(s) were not in the package; they show as missing until relinked.`);

  const d = sanitiseDoc(data.unified);
  const idmap = new Map<string, string>();
  const room = (n: number, max: number, what: string) => { const k = Math.max(0, max - n); return k; void what; };
  const uScenes = d.scenes.slice(0, room(have.counts.scenes, MAX_SCENES, "scenes")).map((s) => {
    const id = fresh("u"); idmap.set(s.id, id);
    const visualSceneId = s.visualSceneId ? sceneIdMap[s.visualSceneId] ?? null : null;
    if (s.visualSceneId && !visualSceneId) warnings.push(`Combined scene "${s.name}" referenced a picture scene that was not included.`);
    if (s.lightingSceneId && !have.lightingSceneIds.has(s.lightingSceneId) && !data.lighting) warnings.push(`Combined scene "${s.name}" uses a lighting scene this setup does not have.`);
    return { ...s, id, visualSceneId, syncOn: false };
  });
  const uPalettes = d.palettes.slice(0, room(have.counts.palettes, MAX_PALETTES, "palettes")).map((p) => { const id = fresh("p"); idmap.set(p.id, id); return { ...p, id }; });
  const mapIds = new Map<string, string>();
  const uMaps = d.maps.slice(0, room(have.counts.maps, MAX_MAPS, "maps")).map((m) => {
    const id = fresh("m"); mapIds.set(m.id, id);
    const unknown = new Set<string>(); for (const r of m.regions) for (const t of r.targets) if (t.kind === "fixture" && !have.fixtureIds.has(t.id)) unknown.add(t.id);
    if (unknown.size) warnings.push(`Region map "${m.name}" names ${unknown.size} fixture(s) this rig does not have; re-assign them in the Unified tab.`);
    return { ...m, id };
  });
  for (const s of uScenes) if (s.mapId) s.mapId = mapIds.get(s.mapId) ?? null;
  const want = data.fixtures.filter((f) => !have.fixtureIds.has(f.id));
  if (want.length) warnings.push(`The package was made on a rig with ${want.length} fixture(s) not present here (${want.slice(0, 3).map((f) => f.name).join(", ")}${want.length > 3 ? "…" : ""}).`);
  if (show) show = { ...show, tracks: show.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.ref && (c.kind === "uscene" || c.kind === "palette") && idmap.has(c.ref) ? { ...c, ref: idmap.get(c.ref)! } : c)) })) } as VisualShow;
  return { ok: true, plan: { show, scenes, unified: { scenes: uScenes, palettes: uPalettes, maps: uMaps }, lighting: data.lighting, presets: data.presets, warnings } };
}
