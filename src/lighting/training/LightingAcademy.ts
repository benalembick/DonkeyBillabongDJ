import { Emitter } from "../../core/events";

export type AcademyCategory = "fundamentals" | "performance" | "show" | "launchpad" | "challenge";
export interface AcademyLesson { id: string; category: AcademyCategory; title: string; summary: string; task: string; criterion: string; virtualOnly: boolean }
export interface AcademyProgress { version: 1; completed: string[]; attempts: Record<string, number>; updatedAt: number }
const KEY = "dbdj.lighting-academy.v1";
const lesson = (id: string, category: AcademyCategory, title: string, task: string, criterion: string): AcademyLesson => ({ id, category, title, summary: title, task, criterion, virtualOnly: true });
export const LIGHTING_LESSONS: AcademyLesson[] = [
  lesson("dmx", "fundamentals", "DMX, universes and addresses", "Patch two virtual fixtures without overlapping addresses.", "Two non-conflicting fixture ranges"),
  lesson("capabilities", "fundamentals", "Fixture modes and capabilities", "Compare RGB, RGBW, dimmer and colour-wheel virtual fixtures.", "Identify the supported colour controls"),
  lesson("safety", "fundamentals", "Grand master, blackout and output safety", "Preview a look, use virtual blackout and leave output disarmed.", "Preview isolated; output remains disarmed"),
  lesson("palette", "performance", "Create a three-colour palette", "Save three complementary colours and recall them on a virtual group.", "Palette contains three colours"),
  lesson("scenes", "performance", "Group dimming and scene recall", "Create and recall four virtual scenes.", "Four scenes recalled in preview"),
  lesson("movement", "performance", "Calibrated moving-head movement", "Set a safe virtual envelope and compare target with simulated position.", "Envelope remains within configured limits"),
  lesson("reactive", "performance", "Reactive lighting and Director", "Use shared analysis to map energy to brightness in preview.", "Reactive mapping produces a preview change"),
  lesson("chase", "show", "Build an eight-step chase", "Create an eight-step pattern and rehearse it virtually.", "Eight steps complete one cycle"),
  lesson("build-drop", "show", "Build and drop sequence", "Arrange a build, drop and recovery with quantised changes.", "Three sections appear in order"),
  lesson("record", "show", "Combined performance recording", "Record a short rehearsal and inspect its semantic markers.", "A rehearsal take is saved"),
  lesson("profiles", "launchpad", "Lighting performance profiles", "Use the virtual Launchpad to select a lighting profile and return safely.", "Normal controller feedback restored"),
  lesson("pixel", "launchpad", "Animated pixel logo", "Draw an 8×8 logo, save it, and create a bounded animation.", "Artwork and animation are saved"),
  lesson("stage", "challenge", "Design a virtual DJ stage", "Create a venue and position at least four virtual fixtures.", "Four fixtures placed in a saved layout"),
  lesson("transition", "challenge", "Prepare a lighting transition", "Select a saved audio transition and add safe lighting automation.", "Transition selected but not auto-launched"),
  lesson("rehearsal", "challenge", "Audio-visual rehearsal", "Record and replay a short virtual performance.", "Replay remains in isolated preview"),
];

export class LightingAcademy extends Emitter<{ change: void }> {
  private progress: AcademyProgress = { version: 1, completed: [], attempts: {}, updatedAt: Date.now() };
  constructor() { super(); try { const r = JSON.parse(localStorage.getItem(KEY) ?? "null") as AcademyProgress | null; if (r?.version === 1) this.progress = r; } catch { /* defaults */ } }
  snapshot(): AcademyProgress { return { ...this.progress, completed: [...this.progress.completed], attempts: { ...this.progress.attempts } }; }
  lessons(): AcademyLesson[] { return LIGHTING_LESSONS; }
  begin(id: string): void { if (!LIGHTING_LESSONS.some((x) => x.id === id)) return; this.progress.attempts[id] = (this.progress.attempts[id] ?? 0) + 1; this.persist(); }
  complete(id: string, complete = true): void { if (!LIGHTING_LESSONS.some((x) => x.id === id)) return; this.progress.completed = complete ? [...new Set([...this.progress.completed, id])] : this.progress.completed.filter((x) => x !== id); this.persist(); }
  private persist(): void { this.progress.updatedAt = Date.now(); try { localStorage.setItem(KEY, JSON.stringify(this.progress)); } catch { /* optional */ } this.emit("change", undefined); }
}

