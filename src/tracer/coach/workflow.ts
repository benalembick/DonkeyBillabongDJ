/**
 * The guided production workflow: seven steps from understanding the reference to finishing your own track. Items are
 * ticked by you; where the app can see the same thing in your project it shows a "detected" badge, but only your ticks
 * count as progress.
 */
import type { ProductionProject } from "../../production/types";
import type { ReferenceDoc } from "../types";
import { defaultGuide, type GuideState, type StepId, type StepStatus } from "./types";

export interface GuideItem { id: string; text: string; /** Beginner explanation. */ hint: string; /** Where in Track Tracer this is done. */ view?: "overview" | "structure" | "layers" | "rhythm" | "builder" | "coach" | "templates" | "refs" | "mix"; /** True when the app can see this already done. */ detect?(c: DetectContext): boolean }
export interface GuideStep { id: StepId; title: string; summary: string; items: GuideItem[] }
export interface DetectContext { doc: ReferenceDoc | null; project: ProductionProject; guide: GuideState }

const clipCount = (p: ProductionProject, re: RegExp) => p.tracks.filter((t) => re.test(t.name) && t.clips.length > 0).length;
const sectionsOf = (c: DetectContext) => c.doc?.sections.filter((s) => s.review === "confirmed") ?? [];

export const GUIDE_STEPS: GuideStep[] = [
  { id: "reference", title: "Choose and understand the reference", summary: "Pick a track, check its tempo and key, and listen all the way through.", items: [
    { id: "select", text: "Choose a reference track", hint: "Pick a track you like that is the kind of music you want to make.", view: "overview", detect: (c) => !!c.doc },
    { id: "analyse", text: "Analyse it", hint: "Analysis finds likely sections and measures energy. It is a suggestion — always check by ear.", view: "structure", detect: (c) => !!c.doc?.analysis },
    { id: "tempo-key", text: "Check its BPM and key", hint: "If the BPM looks half or double, fix it with ÷2 / ×2. Knowing the key helps you write a hook that fits.", view: "overview", detect: (c) => !!c.doc && c.doc.grid.bpm > 0 },
    { id: "genre", text: "Note its genre and feel", hint: "Genre sets expectations for length, tempo and sound. Write it in your notes.", view: "overview" },
    { id: "listen", text: "Listen to the whole arrangement", hint: "Play it from start to end once without touching anything. Notice when it gets bigger and smaller.", view: "overview" },
    { id: "main-drop", text: "Find the main drop", hint: "The biggest moment. Loop it a few times.", view: "structure", detect: (c) => sectionsOf(c).some((s) => s.type === "drop") },
  ] },
  { id: "map", title: "Map the arrangement", summary: "Mark the sections, understand the phrases and the energy, then make a framework.", items: [
    { id: "markers", text: "Review the section markers", hint: "Confirm the suggestions that are right, fix or reject the rest.", view: "structure", detect: (c) => sectionsOf(c).length >= 3 },
    { id: "phrases", text: "Confirm the phrase lengths", hint: "Most sections are 4, 8, 16 or 32 bars. Check the boundaries land on bar lines.", view: "structure" },
    { id: "builds", text: "Identify the builds and breakdowns", hint: "Builds raise tension; breakdowns remove the beat. Name them in Structure.", view: "structure", detect: (c) => sectionsOf(c).some((s) => s.type === "build-up" || s.type === "breakdown") },
    { id: "energy", text: "Understand the energy progression", hint: "Look at the layers table: what enters and leaves at each section.", view: "layers" },
    { id: "framework", text: "Generate an arrangement framework", hint: "Arrangement Builder makes markers, empty tracks and a checklist for you to fill.", view: "builder", detect: (c) => !!c.project.plan },
  ] },
  { id: "skeleton", title: "Build the core skeleton", summary: "The five foundations: kick, bass, clap and hats, hook, ear candy.", items: [
    { id: "kick", text: "Kick: choose a sound and set the main rhythm", hint: "Use a sample you own or a licensed one. Compare its punch and low end with the reference.", view: "rhythm", detect: (c) => clipCount(c.project, /drum|kick/i) > 0 },
    { id: "bass", text: "Bassline: write your own and lock it to the kick", hint: "The bass and kick should not hit at full power at the same moment — leave space or sidechain.", detect: (c) => clipCount(c.project, /bass|sub/i) > 0 },
    { id: "perc", text: "Clap and hi-hats: add patterns and variation", hint: "Add a small change every 4 bars so the loop does not feel static.", view: "rhythm", detect: (c) => clipCount(c.project, /perc|hat|clap/i) > 0 },
    { id: "hook", text: "Hook: write an original melody or motif in your key", hint: "A short memorable idea. A reference shows where hooks sit — not what yours should be.", detect: (c) => clipCount(c.project, /lead|synth|hook|melody/i) > 0 },
    { id: "fx", text: "Ear candy and FX: risers, impacts, fills", hint: "Place them at the end of phrases to mark changes.", detect: (c) => clipCount(c.project, /fx|riser|sweep|impact/i) > 0 },
  ] },
  { id: "drop", title: "Build the main drop", summary: "Make an 8 or 16 bar loop that sounds like a drop.", items: [
    { id: "loop-ref", text: "Loop the reference's drop", hint: "Use LOOP SECTION in Structure and listen for what is playing.", view: "structure" },
    { id: "compare", text: "Compare it with your loop", hint: "Use the A/B button to flip between the reference and your production.", view: "overview" },
    { id: "loop-8-16", text: "Complete an 8 or 16 bar drop loop", hint: "Drums, bass and your lead idea together, repeating cleanly.", detect: (c) => c.project.tracks.filter((t) => t.clips.length > 0).length >= 3 },
    { id: "review", text: "Review the balance, groove and energy", hint: "Is it clearly bigger than the build-up? Can you hear the kick and the bass separately?" },
  ] },
  { id: "arrangement", title: "Build the full arrangement", summary: "Stretch the loop into a whole track.", items: [
    { id: "extend", text: "Extend the loop across the arrangement", hint: "Use the markers from your framework as the map.", detect: (c) => c.project.markers.length >= 4 },
    { id: "enter-leave", text: "Introduce and remove elements", hint: "Add or remove one layer every 4–8 bars.", view: "layers" },
    { id: "build-break", text: "Create builds and breakdowns", hint: "Remove the beat in the breakdown; raise tension in the build-up." },
    { id: "transitions", text: "Add transitions", hint: "Fills, sweeps and impacts at the end of phrases." },
    { id: "variation", text: "Make the second drop different", hint: "Change one or two things so it is not an exact copy." },
    { id: "intro-outro", text: "Create the intro and outro", hint: "A steady, simple groove a DJ can mix in and out of." },
  ] },
  { id: "mix", title: "Mix and compare", summary: "Check balance against the reference — loudness-matched, and without chasing its mastering.", items: [
    { id: "loudness", text: "Compare loudness (match it first)", hint: "A louder track always sounds better. Turn the louder one down before judging.", view: "mix" },
    { id: "freq", text: "Compare the frequency balance", hint: "Is there too much or too little low end, or brightness?", view: "mix" },
    { id: "kick-bass", text: "Check the kick and bass relationship", hint: "They should be clear together, not muddy." },
    { id: "dynamics", text: "Compare dynamics", hint: "A mastered reference is squashed more than an unmastered mix. Don't copy that while mixing." },
    { id: "width", text: "Compare stereo width", hint: "Keep bass and kick near the centre; let pads and effects be wider." },
    { id: "headroom", text: "Leave headroom", hint: "Keep the loudest peaks a few dB below 0 so mastering has room." },
  ] },
  { id: "finish", title: "Finish the production", summary: "Review, check, and export your own track.", items: [
    { id: "review-all", text: "Listen to the complete track", hint: "Start to end, away from the screen if you can." },
    { id: "unfinished", text: "Check every section is finished", hint: "The coach lists sections with no clips yet.", view: "coach" },
    { id: "originality", text: "Review originality and sample licensing", hint: "Your melodies, bassline and vocals should be your own, and every sample used under a licence you hold. This app can't judge that for you." },
    { id: "clipping", text: "Check for clipping and audio problems", hint: "Listen for crackles and distortion; check the master level." },
    { id: "export", text: "Export your own production", hint: "Export from the Arrangement. The reference is never part of the export." },
  ] },
];
export const stepById = (id: StepId): GuideStep => GUIDE_STEPS.find((s) => s.id === id)!;

export interface StepProgress { done: number; total: number; status: StepStatus }
/** Progress counts only what you ticked (or a step you marked done / skipped). */
export function stepProgress(guide: GuideState, step: GuideStep): StepProgress {
  const st = guide.steps[step.id]; const done = step.items.filter((i) => st?.items[i.id]).length;
  return { done: st?.status === "done" ? step.items.length : done, total: step.items.length, status: st?.status ?? "todo" };
}
export function overallProgress(guide: GuideState): { done: number; total: number; steps: number; stepsTotal: number } {
  let done = 0, total = 0, steps = 0; for (const s of GUIDE_STEPS) { const p = stepProgress(guide, s); done += p.status === "skipped" ? 0 : p.done; total += p.status === "skipped" ? 0 : p.total; if (p.status === "done" || (p.status !== "skipped" && p.done === p.total)) steps++; }
  return { done, total, steps, stepsTotal: GUIDE_STEPS.length };
}
export const currentStep = (guide: GuideState): GuideStep => GUIDE_STEPS.find((s) => { const p = stepProgress(guide, s); return p.status === "todo" && p.done < p.total; }) ?? GUIDE_STEPS[GUIDE_STEPS.length - 1];
export { defaultGuide };
