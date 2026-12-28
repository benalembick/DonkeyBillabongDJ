/** Adapter: LayerStudio + VdjStudio → the Launchpad's VisualControl. No logic of its own beyond mapping; all behaviour is the studios'. */
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import type { VdjStudio } from "../../vdj/studio/VdjStudio";
import { FILTERS, type FilterId } from "../../vdj/layers/filters";
import { slotAt } from "../../vdj/layers/launcher";
import type { Layer } from "../../vdj/layers/types";
import type { VisualControl } from "./visualActions";

const flat = (ls: Layer[]): Layer[] => ls.flatMap((l) => (l.kind === "group" ? [l, ...flat(l.children)] : [l]));

export function createVisualControl(layers: LayerStudio, vdj: Pick<VdjStudio, "blackout" | "restore" | "getState" | "subscribe">): VisualControl {
  return {
    bankCount: () => layers.getState().launcher.banks.length,
    slot: (bank, index) => { const s = slotAt(layers.getState().launcher, bank, index); return s ? { id: s.id, name: s.name, color: s.color, mode: s.mode } : null; },
    slotState: (id) => layers.getState().slotStates[id] ?? "empty",
    launch: (id, phase) => layers.launch(id, phase),
    hasNext: () => !!layers.getState().next,
    take: () => layers.take(),
    clearNext: () => layers.clearNext(),
    transition: () => layers.getState().transition,
    setTransition: (p) => layers.setTransition(p),
    look: () => layers.getState().comp.grade.id,
    setLook: (id) => { if ((FILTERS as readonly string[]).includes(id)) layers.setGrade(id as FilterId); },
    master: () => layers.getState().comp.master,
    setMaster: (v) => layers.setMaster(v),
    layer: (n) => { const l = flat(layers.getState().comp.layers)[n - 1]; return l ? { name: l.name, visible: l.visible } : null; },
    toggleLayer: (n) => { const l = flat(layers.getState().comp.layers)[n - 1]; if (l) layers.toggleVisible(l.id); },
    blackout: () => vdj.getState().blackout,
    setBlackout: (on) => { if (on) { vdj.blackout(); return null; } return vdj.restore().reason; },
    releaseHolds: () => { const d = layers.getState().launcher; for (const b of d.banks) for (const s of b.slots) if (s && s.mode === "hold" && layers.getState().slotStates[s.id] === "active") layers.launch(s.id, "up"); },
    on: (_e, l) => { const a = layers.subscribe(l), b = vdj.subscribe(l); return () => { a(); b(); }; },
  };
}
