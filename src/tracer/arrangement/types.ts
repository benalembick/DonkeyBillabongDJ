/**
 * Track Tracer Phase T4 — arrangement generation. Everything here is structure and teaching text: section types and
 * lengths in BARS, which instrument roles are active, an energy level and generic notes. No audio, no melody, no
 * transcribed material. Lengths are bars so a plan can be placed on any project tempo.
 */
import type { SectionType } from "../types";

export type RoleId = "drums" | "percussion" | "bass" | "chords" | "lead" | "vocal" | "fx";
export interface RoleInfo { id: RoleId; label: string; /** Track created for this role. */ track: string; kind: "drums" | "synth" | "audio"; color: string }
export const ROLES: RoleInfo[] = [
  { id: "drums", label: "Drums", track: "Drums", kind: "drums", color: "#ff8a5c" },
  { id: "percussion", label: "Percussion & hats", track: "Percussion", kind: "drums", color: "#e3c15a" },
  { id: "bass", label: "Bass", track: "Bass", kind: "synth", color: "#e0586c" },
  { id: "chords", label: "Chords & pads", track: "Chords", kind: "synth", color: "#67c58f" },
  { id: "lead", label: "Lead & hooks", track: "Lead", kind: "synth", color: "#6fa3d8" },
  { id: "vocal", label: "Vocal", track: "Vocal", kind: "audio", color: "#c58bf0" },
  { id: "fx", label: "FX & risers", track: "FX", kind: "synth", color: "#9aa7b8" },
];
export const roleInfo = (id: RoleId): RoleInfo => ROLES.find((r) => r.id === id)!;

export interface PlanSection {
  id: string;
  type: SectionType;
  name: string;
  bars: number;
  /** 0–1, relative loudness / intensity within the plan. */
  energy: number;
  roles: RoleId[];
  /** Generic teaching notes for this part of an arrangement. */
  notes: string[];
  /** Suggested to-dos, written as plain checklist items. */
  tasks: string[];
  /** The reference section this came from (display only). */
  fromId?: string;
}

export interface PlanOrigin { kind: "reference" | "template"; id: string; title: string }
export interface ArrangementPlan { title: string; genre: string; bpm: number; beatsPerBar: number; sections: PlanSection[]; origin: PlanOrigin; warnings: string[] }

export type LengthPreset = "keep" | "radio" | "extended" | "short";
export const LENGTH_PRESETS: { id: LengthPreset; label: string; hint: string }[] = [
  { id: "keep", label: "As the reference", hint: "Keep every section's length" },
  { id: "radio", label: "Radio edit", hint: "About 3 minutes, one main drop, short intro and outro" },
  { id: "extended", label: "Extended DJ mix", hint: "About 6½ minutes, long DJ-friendly intro and outro" },
  { id: "short", label: "Short-form edit", hint: "About 1½ minutes, straight to the drop" },
];
/** Blank = keep the plan's own value. */
export interface AdaptOptions {
  preset: LengthPreset;
  /** Target length in seconds at the plan's BPM; null = no target. */
  targetSeconds: number | null;
  drops: number | null;
  introBars: number | null; outroBars: number | null; breakdownBars: number | null; buildBars: number | null; dropBars: number | null;
  bpm: number | null;
}
export const noAdapt = (): AdaptOptions => ({ preset: "keep", targetSeconds: null, drops: null, introBars: null, outroBars: null, breakdownBars: null, buildBars: null, dropBars: null, bpm: null });

export type GenerateMode = "structure" | "lanes" | "guided" | "groove";
export const GENERATE_MODES: { id: GenerateMode; label: string; hint: string }[] = [
  { id: "structure", label: "A · Structure only", hint: "Section markers on the arrangement ruler. Nothing else is added." },
  { id: "lanes", label: "B · Structure + instrument lanes", hint: "Markers plus empty tracks for each instrument role." },
  { id: "guided", label: "C · Guided template", hint: "Markers, tracks, empty MIDI clips where each role plays, plus notes and a task checklist." },
  { id: "groove", label: "D · Guided + starter groove", hint: "Everything in C, and an original generic drum pattern in the Drums clips." },
];

// ─── what generation produces (in bars) ───
export interface GenNote { pitch: number; /** beats from the clip start */ start: number; duration: number; velocity: number }
export interface GenClip { startBar: number; bars: number; name: string; notes: GenNote[] }
export interface GenTrack { role: RoleId; name: string; kind: "drums" | "synth" | "audio"; clips: GenClip[] }
export interface GenMarker { startBar: number; label: string; type: SectionType }
export interface GenPlanSection { name: string; type: SectionType; startBar: number; bars: number; notes: string[]; tasks: string[] }
export interface Generated { mode: GenerateMode; title: string; markers: GenMarker[]; tracks: GenTrack[]; plan: GenPlanSection[]; totalBars: number; origin: PlanOrigin }

/** Written into the production project (`project.plan`): notes and a checklist per generated section. */
export interface PlanTask { id: string; text: string; done: boolean }
export interface ProjectPlanSection { markerId: string; name: string; type: SectionType; startBar: number; bars: number; notes: string[]; tasks: PlanTask[] }
export interface ProjectPlan { origin: PlanOrigin; createdAt: number; sections: ProjectPlanSection[] }

/** A reusable arrangement: structure and teaching information only — never reference audio. */
export interface TemplateSection { type: SectionType; name: string; bars: number; energy: number; roles: RoleId[]; notes: string[] }
export interface ArrangementTemplate {
  schemaVersion: 1;
  id: string;
  name: string; genre: string; subgenre: string;
  bpmMin: number; bpmMax: number; timeSignature: [number, number];
  sections: TemplateSection[];
  notes: string[]; tags: string[];
  favourite: boolean; archived: boolean;
  /** Built-in starters are read-only; duplicate one to edit it. */
  builtin?: boolean;
  /** Only when the user chose to record where the structure was learned from. */
  provenance: { title: string; artist: string } | null;
  version: number;
  createdAt: number; updatedAt: number;
}
