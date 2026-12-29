/** Renderer side of portable show packages: builds the payload, asks the main process to zip it with its media, and applies an import. */
import { buildPack } from "../vdj/show/showPack";
import { neutraliseUnified, parseData, referencedAssets, type ShowPackData } from "./showPackage";
import { planImport, type ImportPlan } from "./showPackageApply";
import type { VisualShow } from "../vdj/show/visualShow";
import type { UnifiedControl } from "./UnifiedControl";
import type { LightingPerformance } from "../lighting/performance/LightingPerformance";

export interface ShowPackBridge {
  export(req: { name: string; data: string; assetIds: string[] }): Promise<{ ok: boolean; path?: string; bytes?: number; embedded: number; missing: string[]; error?: string }>;
  import(): Promise<{ ok: boolean; data?: string; idMap?: Record<string, string>; added: number; reused: number; missingMedia: string[]; rejected: { name: string; reason: string }[]; error?: string }>;
}
export const showPackBridge = (): ShowPackBridge | null => ((globalThis as unknown as { dbdjDesktop?: { showpack?: ShowPackBridge } }).dbdjDesktop?.showpack ?? null);

export interface PackHost {
  unified: Pick<UnifiedControl, "exportDoc" | "mergeImported"> & { doc: { scenes: { visualSceneId: string | null }[]; palettes: unknown[]; maps: unknown[] } };
  lighting: Pick<LightingPerformance, "exportScenes" | "exportEffectPresets" | "importScenes" | "importEffectPresets" | "fixtures" | "scenes">;
  scenes: { id: string; name: string; composition: unknown }[];
  media: { id: string; name: string; kind: "image" | "video"; size: number }[];
  saveScene(name: string, comp: never): Promise<string | null>;
  saveShow(show: VisualShow): VisualShow | null;
}

export async function exportPackage(host: PackHost, show: VisualShow, bridge: ShowPackBridge | null = showPackBridge()): Promise<{ ok: boolean; message: string }> {
  if (!bridge) return { ok: false, message: "Portable packages need the desktop app." };
  const alsoScenes = host.unified.doc.scenes.map((s) => s.visualSceneId).filter((x): x is string => !!x);
  const showText = await buildPack(show, host.scenes, host.media, Date.now(), alsoScenes);
  const payload = JSON.parse(JSON.parse(showText).payload) as { scenes: unknown[] };
  const assetIds = referencedAssets(payload.scenes);
  const data: ShowPackData = { v: 1, name: show.name, show: showText, unified: neutraliseUnified(host.unified.exportDoc()), lighting: host.lighting.exportScenes(), presets: host.lighting.exportEffectPresets(), fixtures: host.lighting.fixtures().map((f) => ({ id: f.id, name: f.name, mode: String((f as { mode?: unknown }).mode ?? "") })) };
  const r = await bridge.export({ name: show.name, data: JSON.stringify(data), assetIds });
  if (!r.ok) return { ok: false, message: r.error ?? "Export failed." };
  return { ok: true, message: `Package saved with ${r.embedded} media file(s) embedded${r.missing.length ? `; ${r.missing.length} could not be embedded (missing or unavailable)` : ""}.` };
}

/** Applies a verified package. Non-destructive: new ids only, nothing armed, rules/automation/sync left off. */
export async function applyPackage(host: PackHost, r: Awaited<ReturnType<ShowPackBridge["import"]>>): Promise<{ ok: boolean; message: string; show: VisualShow | null; plan?: ImportPlan }> {
  if (!r.ok || !r.data) return { ok: false, message: r.error ?? "Import failed.", show: null };
  const pd = parseData(r.data); if (!pd.ok) return { ok: false, message: pd.error, show: null };
  const p = await planImport(pd.data, r.idMap ?? {}, { fixtureIds: new Set(host.lighting.fixtures().map((f) => f.id)), lightingSceneIds: new Set(host.lighting.scenes().map((s) => s.id)), counts: { scenes: host.unified.doc.scenes.length, palettes: host.unified.doc.palettes.length, maps: host.unified.doc.maps.length } });
  if (!p.ok) return { ok: false, message: p.error, show: null };
  const plan = p.plan; const notes = [...plan.warnings];
  if (r.rejected.length) notes.push(`${r.rejected.length} media file(s) were rejected (${r.rejected.map((x) => x.name).slice(0, 3).join(", ")}).`);
  for (const s of plan.scenes) await host.saveScene(s.name, s.composition as never);
  const m = host.unified.mergeImported(plan.unified as never);
  if (plan.lighting) { const l = host.lighting.importScenes(plan.lighting); if (l.errors.length) notes.push(`Lighting scenes: ${l.errors.slice(0, 2).join("; ")}`); }
  if (plan.presets) { const l = host.lighting.importEffectPresets(plan.presets); if (l.errors.length) notes.push(`Effect presets: ${l.errors.slice(0, 2).join("; ")}`); }
  const saved = plan.show ? host.saveShow(plan.show) : null;
  return { ok: true, show: saved, plan, message: `Imported ${plan.scenes.length} picture scene(s), ${m.scenes} combined scene(s), ${m.palettes} palette(s), ${m.maps} region map(s); media: ${r.added} new, ${r.reused} already here. Nothing was armed or switched on. ${notes.join(" ")}`.trim() };
}
