/** Animated effect thumbnails, drawn by the same renderer as the output so they cannot drift from it. */
import { EFFECTS } from "../../mapping/effects";
import { defaultSource, makeSurface, newProject, rectPoints, type MappingProject } from "../../mapping/model";
import type { Signals } from "../../mapping/music";
import { MappingRenderer } from "../../mapping/renderer";
import { applyScene } from "../../mapping/scenes";

const W = 144, H = 90;
/** A gentle made-up signal so music-driven effects show themselves in the library. */
const demoSignals = (t: number): Signals => { const b = Math.pow(1 - ((t * 2) % 1), 2); return { bass: 0.3 + 0.5 * b, mid: 0.4 + 0.2 * Math.sin(t * 3), treble: 0.35, level: 0.55, beat: b, bar: 0, phrase: 0 }; };
const spectrum = (t: number) => Array.from({ length: 64 }, (_, i) => Math.max(0, Math.min(255, 190 - i * 2 + 60 * Math.sin(t * 4 + i * 0.6))));

export class ThumbPainter {
  private canvas = document.createElement("canvas");
  private renderer: MappingRenderer | null = null;
  private projects = new Map<string, MappingProject>();
  private cursor = 0;
  constructor() { this.canvas.width = W; this.canvas.height = H; try { this.renderer = new MappingRenderer(this.canvas); } catch { this.renderer = null; } }
  private project(id: string, palette: string): MappingProject {
    const key = `${id}|${palette}`; let p = this.projects.get(key);
    if (!p) {
      const def = EFFECTS.find((e) => e.id === id)!;
      p = newProject("thumb"); p.output = { width: 480, height: 300 };
      const inset = def.kind === "outline" ? 0.12 : 0;
      p.surfaces.push({ ...makeSurface("rect", rectPoints(inset, inset, 1 - inset * 2, 1 - inset * 2), "t", { ...defaultSource("effect", "#2d8cff", "#ff5fd2"), effect: id, palette }), id: `thumb-${id}` });
      this.projects.set(key, p);
    }
    return p;
  }
  /** Draw a few of the visible thumbnails each call, plus the hovered one, so the cost stays small. */
  paint(targets: Map<string, HTMLCanvasElement>, palette: string, hovered: string | null, seconds: number, each = 3): void {
    if (!this.renderer || !targets.size) return;
    const ids = [...targets.keys()];
    const turn = new Set<string>(); for (let i = 0; i < Math.min(each, ids.length); i++) turn.add(ids[(this.cursor + i) % ids.length]!);
    this.cursor = (this.cursor + each) % ids.length;
    if (hovered && targets.has(hovered)) turn.add(hovered);
    for (const id of turn) {
      const target = targets.get(id)!; const x = target.getContext("2d"); if (!x) continue;
      this.renderer.render(this.project(id, palette), { time: seconds, beat: seconds * 2, programCanvas: null, programVersion: 0, media: null, signals: demoSignals(seconds), spectrum: spectrum(seconds) });
      x.fillStyle = "#000"; x.fillRect(0, 0, target.width, target.height); x.drawImage(this.canvas, 0, 0, target.width, target.height);
    }
  }
  dispose(): void { this.renderer?.dispose(); this.renderer = null; }
}
export const THUMB_SIZE = { w: W, h: H };

/** One still per project, drawn without its media or the VDJ Program. */
function stills(projects: { id: string; project: MappingProject }[]): Record<string, string> {
  if (!projects.length) return {};
  const canvas = document.createElement("canvas"); canvas.width = 192; canvas.height = 108;
  let renderer: MappingRenderer; try { renderer = new MappingRenderer(canvas); } catch { return {}; }
  const flat = document.createElement("canvas"); flat.width = 192; flat.height = 108; const x = flat.getContext("2d")!;
  const out: Record<string, string> = {};
  for (const { id, project } of projects) {
    renderer.render(project, { time: 3.2, beat: 6.4, programCanvas: null, programVersion: 0, media: null, signals: demoSignals(3.2), spectrum: spectrum(3.2) });
    x.fillStyle = "#000"; x.fillRect(0, 0, 192, 108); x.drawImage(canvas, 0, 0); out[id] = flat.toDataURL("image/jpeg", 0.7);
  }
  renderer.dispose(); canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  return out;
}
/** Previews for scenes that were not captured from the screen (demonstrations, imported projects). Never stored. */
export function sceneThumbs(project: MappingProject): Record<string, string> {
  return stills(project.scenes.filter((s) => !s.thumb).map((scene) => ({ id: scene.id, project: applyScene(project, scene) })));
}
export function projectThumbs(projects: MappingProject[]): Record<string, string> {
  return stills(projects.map((project) => ({ id: project.id, project })));
}
