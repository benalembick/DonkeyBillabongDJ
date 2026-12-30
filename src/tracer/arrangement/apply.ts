/**
 * Places a generated arrangement into a production project. Pure: it returns a new project and a report, so the same
 * code drives the preview and the real edit (which the Production Studio commits as ONE undoable step).
 *
 * Safety rules: it never deletes or edits an existing clip or track. Existing markers are kept unless the user
 * explicitly chose to replace them. A same-named track is only reused when it has nothing where the new clips go.
 */
import { beatsToSeconds } from "../../production/midi";
import { defaultSynth, instrumentTrack, makeId, type MidiClip, type ProductionProject, type ProductionTrack, type SynthSettings } from "../../production/types";
import type { Generated, GenTrack, ProjectPlan } from "./types";

export interface ApplyOptions {
  /** Remove the project's existing markers first (needs the user's explicit confirmation). */
  replaceMarkers: boolean;
  /** Replace a previous arrangement plan (notes and ticked tasks). */
  replacePlan: boolean;
  /** Also change the project tempo (never done silently). */
  setBpm: number | null;
}
export const defaultApplyOptions = (): ApplyOptions => ({ replaceMarkers: false, replacePlan: false, setBpm: null });

export interface ApplyReport {
  markers: number; skippedMarkers: number; tracksCreated: number; tracksReused: number; clips: number; notes: number; tasks: number;
  totalBars: number; seconds: number; bpm: number;
  /** A plan already exists and was not replaced (tick “replace the existing plan” to write the new notes). */
  planKept: boolean;
  /** What would be touched that already exists — the user must confirm these. */
  conflicts: string[];
  /** Reassurances: what is left alone. */
  untouched: string[];
}

const isDefaultMarker = (m: { time: number; label: string }) => m.time === 0 && m.label === "INTRO";
const SYNTH_BY_ROLE: Partial<Record<string, Partial<SynthSettings>>> = {
  bass: { oscillator: "sawtooth", cutoff: 900, attack: .005, release: .12, sustain: .85 }, chords: { oscillator: "triangle", cutoff: 5000, attack: .08, release: .5 },
  lead: { oscillator: "sawtooth", cutoff: 7000, release: .25 }, fx: { oscillator: "sawtooth", cutoff: 12000, attack: .6, release: 1 },
};

/** What the generation would conflict with in `project`, without changing anything. */
export function conflictsOf(project: ProductionProject, g: Generated): string[] {
  const out: string[] = []; const user = project.markers.filter((m) => !isDefaultMarker(m));
  if (g.markers.length && user.length) out.push(`The project already has ${user.length} marker${user.length === 1 ? "" : "s"}. They are kept unless you choose to replace them.`);
  if (g.plan.length && project.plan) { const done = project.plan.sections.reduce((n, s) => n + s.tasks.filter((t) => t.done).length, 0); out.push(`The project already has an arrangement plan${done ? ` with ${done} ticked task${done === 1 ? "" : "s"}` : ""}. Creating a new one replaces it.`); }
  return out;
}

export function applyGenerated(project: ProductionProject, g: Generated, options: ApplyOptions): { project: ProductionProject; report: ApplyReport } {
  const p = structuredClone(project); const bpm = options.setBpm && options.setBpm > 0 ? options.setBpm : p.bpm; if (options.setBpm && options.setBpm > 0) p.bpm = options.setBpm;
  const per = p.timeSignature[0] || 4; const sec = (bar: number) => beatsToSeconds(bar * per, bpm);
  const conflicts = conflictsOf(project, g); const untouched: string[] = [];
  // markers
  let skipped = 0;
  if (options.replaceMarkers) p.markers = []; else p.markers = p.markers.filter((m) => !(isDefaultMarker(m) && g.markers.some((n) => n.startBar === 0)));
  const markerIds: string[] = [];
  for (const m of g.markers) {
    const time = sec(m.startBar);
    if (p.markers.some((x) => Math.abs(x.time - time) < .002)) { skipped++; markerIds.push(p.markers.find((x) => Math.abs(x.time - time) < .002)!.id); continue; }
    const id = makeId("marker"); p.markers.push({ id, time, label: m.label }); markerIds.push(id);
  }
  p.markers.sort((a, b) => a.time - b.time);
  // tracks and clips
  let created = 0, reused = 0, clips = 0, notes = 0;
  for (const gt of g.tracks) {
    const target = trackFor(p, gt, sec); if (target.created) created++; else reused++;
    for (const c of gt.clips) {
      const clip: MidiClip = { type: "midi", id: makeId("midi"), name: c.name, start: sec(c.startBar), duration: beatsToSeconds(c.bars * per, bpm), gain: 1, muted: false, notes: c.notes.map((n) => ({ id: makeId("note"), pitch: n.pitch, start: n.start, duration: n.duration, velocity: n.velocity, channel: 0 })), patternBars: c.bars, swing: 0 };
      target.track.clips.push(clip); clips++; notes += clip.notes.length;
    }
  }
  // notes and checklist
  let tasks = 0; const planKept = g.plan.length > 0 && !!project.plan && !options.replacePlan;
  if (g.plan.length && !planKept) {
    const plan: ProjectPlan = { origin: g.origin, createdAt: Date.now(), sections: g.plan.map((s, i) => ({ markerId: markerIds[i] ?? "", name: s.name, type: s.type, startBar: s.startBar, bars: s.bars, notes: [...s.notes], tasks: s.tasks.map((text) => ({ id: makeId("task"), text, done: false })) })) };
    tasks = plan.sections.reduce((n, s) => n + s.tasks.length, 0); p.plan = plan;
  }
  if (project.tracks.some((t) => t.clips.length)) untouched.push(`${project.tracks.reduce((n, t) => n + t.clips.length, 0)} existing clips stay exactly as they are`);
  if (project.tracks.length) untouched.push(`${project.tracks.length} existing track${project.tracks.length === 1 ? "" : "s"} are not changed`);
  return { project: p, report: { markers: g.markers.length - skipped, skippedMarkers: skipped, tracksCreated: created, tracksReused: reused, clips, notes, tasks, totalBars: g.totalBars, seconds: beatsToSeconds(g.totalBars * per, bpm), bpm, conflicts, untouched, planKept } };
}

/** Reuses an existing same-named track only when it is free where the new clips would go; otherwise adds a new one. */
function trackFor(p: ProductionProject, gt: GenTrack, sec: (bar: number) => number): { track: ProductionTrack; created: boolean } {
  const kindOk = (t: ProductionTrack) => gt.kind === "audio" ? t.kind === "audio" : t.kind === "instrument" && t.instrument?.type === (gt.kind === "drums" ? "drums" : "synth");
  const spans = gt.clips.map((c) => [sec(c.startBar), sec(c.startBar + c.bars)] as const);
  const same = p.tracks.find((t) => t.name.toLowerCase() === gt.name.toLowerCase() && kindOk(t) && !t.vocal && !t.stem && !spans.some(([a, b]) => t.clips.some((c) => c.start < b - 1e-6 && c.start + c.duration > a + 1e-6)));
  if (same) return { track: same, created: false };
  let name = gt.name; for (let n = 2; p.tracks.some((t) => t.name.toLowerCase() === name.toLowerCase()); n++) name = `${gt.name} ${n}`;
  let track: ProductionTrack;
  if (gt.kind === "audio") track = { id: makeId("track"), name, kind: "audio", gain: 1, pan: 0, muted: false, solo: false, armed: false, input: "None", output: "master", clips: [] };
  else { track = instrumentTrack(name, gt.kind === "drums" ? "drums" : "synth"); if (gt.kind === "synth") track.instrument!.synth = { ...defaultSynth(), ...(SYNTH_BY_ROLE[gt.role] ?? {}) }; }
  p.tracks.push(track); return { track, created: true };
}
