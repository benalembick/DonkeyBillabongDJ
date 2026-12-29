/** Adapts UnifiedControl + the visual / lighting services to the Launchpad's UnifiedPadControl (pads call the same code as the Unified tab). */
import type { UnifiedControl } from "../../unified/UnifiedControl";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import type { LightingPerformance } from "../../lighting/performance/LightingPerformance";
import { EFFECTS } from "../../lighting/performance/effects";
import type { UnifiedPadControl } from "./unifiedActions";

export function createUnifiedPadControl(u: UnifiedControl, layers: Pick<LayerStudio, "getState" | "setMaster" | "take" | "clearNext" | "hasScene">, lx: LightingPerformance): UnifiedPadControl {
  let prepared: string | null = null; let activeId: string | null = null; let preparedAt = 0;
  const ordered = () => [...u.doc.scenes].sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.created - b.created);
  const isMove = (t: string) => EFFECTS.find((e) => e.type === t)?.family === "movement";
  const running = new Set<string>();
  return {
    scene: (n) => { const s = ordered()[n - 1]; return s ? { id: s.id, name: s.name, energy: s.energy, favourite: s.favourite } : null; },
    sceneState: (id) => { const s = u.doc.scenes.find((x) => x.id === id); if (!s) return "unusable"; if (s.visualSceneId && !layers.hasScene(s.visualSceneId)) return "unusable"; return id === prepared ? "prepared" : id === activeId ? "active" : "available"; },
    take: (id) => { activeId = id; if (prepared === id) prepared = null; u.takeCoordinated(id); },
    prepare: (id) => { prepared = id; preparedAt = Date.now(); u.recallScene(id, "prepare"); },
    takePrepared: () => { if (prepared) { const id = prepared; prepared = null; activeId = id; u.takeCoordinated(id); } else layers.take(); },
    hasPrepared: () => prepared !== null || layers.getState().next !== null,
    clearPrepared: () => { prepared = null; layers.clearNext(); void preparedAt; },
    palette: (n) => u.doc.palettes[n - 1] ?? null,
    paletteActive: (id) => { const p = u.doc.palettes.find((x) => x.id === id); return !!p && u.sync.config.mode === "palette" && JSON.stringify(u.sync.config.palette) === JSON.stringify(p.colours); },
    usePalette: (id) => u.applyPaletteToBoth(id),
    level: () => Math.min(layers.getState().comp.master, lx.master()),
    setLevel: (v) => { const x = Math.max(0, Math.min(1, v)); layers.setMaster(x); lx.setMasterLevel(x); },
    preset: (slot) => { const p = lx.effectPresetBySlot(slot); return p ? { id: p.id, name: p.name, movement: isMove(p.type), running: running.has(p.id) } : null; },
    runPreset: (slot) => {
      const p = lx.effectPresetBySlot(slot); if (!p) return "No preset in that slot";
      const ids = isMove(p.type) ? lx.movingHeads().filter((f) => lx.moveReason(f) === null).map((f) => f.id) : lx.fixtures().filter((f) => f.type !== "laser").map((f) => f.id);
      if (!ids.length) return isMove(p.type) ? "No calibrated moving heads: nothing moved" : "No fixtures";
      const err = lx.automate({ fixtureIds: ids, effectPreset: p.id, fadeMs: 0 }); if (!err) { running.clear(); running.add(p.id); } return err;
    },
    direction: () => u.direction(),
    setDirection: (d) => { if (d === "off") { u.setSync({ enabled: false }); u.setFollow({ enabled: false }); } else if (d === "visual-to-lighting") u.setSync({ enabled: true }); else u.setFollow({ enabled: true }); },
    automation: () => ({ mode: u.doc.automation.mode, held: u.automationPaused() }),
    setAutomation: (m) => u.setAutomation({ mode: m }),
    holdAutomation: () => u.holdAutomation(), resumeAutomation: () => u.resumeAutomation(),
    rulesOn: () => u.rulesOn, setRulesOn: (on) => u.setRulesOn(on),
    blackout: () => u.getState().lightingBlackout || u.getState().visualBlackout,
    blackoutAll: () => u.blackoutAll(), restoreAll: () => u.restoreAll(), armed: () => u.getState().armed,
    on: (_e, l) => u.subscribe(l),
  };
}
