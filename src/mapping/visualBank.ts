/**
 * Saved VDJ visuals shown inside mapping shapes. Each different visual gets its own engine and renderer, separate from the VDJ
 * Program, so shapes can show different looks at once. The engine applies the same safety policy and guard as VDJ Studio.
 */
import { VisualEngine, type SceneRenderer } from "../vdj/engine/engine";
import type { VisualAudioFrame } from "../vdj/contracts/audioFrame";
import type { ShapeLook } from "../vdj/studio/VdjStudio";

/** Each one is a WebGL context and a full render per frame. */
export const MAX_SHAPE_VISUALS = 4;

export interface BankPicture { canvas: HTMLCanvasElement; version: number }
interface Slot { engine: VisualEngine | null; source: HTMLCanvasElement; copy: HTMLCanvasElement; version: number; applied: string; failed: boolean; used: number }

export class VisualBank {
  private slots = new Map<string, Slot>();
  private serial = 0;
  constructor(private look: (id: string) => ShapeLook, private createRenderer: (c: HTMLCanvasElement) => Promise<SceneRenderer>) {}

  /** Render one frame of every wanted visual. Unused ones are released after a few seconds (so transitions do not restart them). */
  sync(ids: string[], audio: VisualAudioFrame | null, now: number): void {
    for (const id of new Set(ids)) {
      let slot = this.slots.get(id);
      const want = this.look(id);
      if (!want.ok) { if (slot) this.drop(id); continue; }
      if (!slot) {
        if (this.slots.size >= MAX_SHAPE_VISUALS && !this.evict(ids)) continue;
        slot = this.start(id, want);
      }
      slot.used = now;
      const e = slot.engine; if (!e || slot.failed) continue;
      const applied = JSON.stringify(want);
      if (applied !== slot.applied) { this.apply(e, want); slot.applied = applied; }
      e.feedAudio(audio);
      if (!e.tick(now)) continue;
      const { source, copy } = slot;
      if (copy.width !== source.width || copy.height !== source.height) { copy.width = source.width; copy.height = source.height; }
      copy.getContext("2d")?.drawImage(source, 0, 0); // same task as the render, so the WebGL picture is still readable
      slot.version++;
    }
    for (const [id, slot] of this.slots) if (now - slot.used > 5000) this.drop(id);
  }

  picture(id: string): BankPicture | null {
    const s = this.slots.get(id);
    return s && s.version > 0 ? { canvas: s.copy, version: s.version } : null;
  }

  dispose(): void { for (const id of [...this.slots.keys()]) this.drop(id); }

  private start(id: string, want: ShapeLook & { ok: true }): Slot {
    const slot: Slot = { engine: null, source: document.createElement("canvas"), copy: document.createElement("canvas"), version: 0, applied: "", failed: false, used: 0 };
    this.slots.set(id, slot);
    const session = `pm-shape-${++this.serial}`;
    void (async () => {
      try {
        const renderer = await this.createRenderer(slot.source);
        const engine = new VisualEngine({ session, renderer, profile: want.profile, custom: want.custom, nowMs: () => performance.now(), level: "low", enforceGuard: true, seed: want.seed });
        if (!(await engine.init()) || this.slots.get(id) !== slot) { slot.failed = true; engine.dispose(); return; }
        slot.engine = engine;
        engine.start(); engine.doRestore(1); // engines start blacked out
      } catch { slot.failed = true; }
    })();
    return slot;
  }

  private apply(e: VisualEngine, want: ShapeLook & { ok: true }): void {
    e.applyLook(want.presetId, want.look, want.palette);
    e.setUserRequest({ brightness: want.brightness, intensity: want.intensity, motion: 1, beatPulse: 1 });
  }

  /** Make room by releasing a visual no shape is showing now. */
  private evict(wanted: string[]): boolean {
    const spare = [...this.slots.keys()].find((id) => !wanted.includes(id));
    if (spare) this.drop(spare);
    return spare !== undefined;
  }

  private drop(id: string): void {
    const s = this.slots.get(id); if (!s) return;
    this.slots.delete(id);
    try { s.engine?.dispose(); } catch { /* disposal is best effort */ }
  }
}
