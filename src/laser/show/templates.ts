/**
 * Editable virtual show templates (LS3A). Illustrative choreography built from the built-in effect presets, on placeholder sections at a
 * nominal 120 BPM. They claim no analysis and no hardware compatibility: associate a track, set the tempo, then edit freely.
 */
import { effectPresets } from "../effects/presets";
import { newShow, type ShowDoc } from "./model";
import { makeClip, secondsPerBeat } from "./timeline";

interface TClip { preset: string; bar: number; bars: number; lane?: 0 | 1 }
interface TSec { name: string; type: string; bar: number; bars: number }
interface TDef { id: string; name: string; description: string; sections: TSec[]; clips: TClip[]; blackouts?: { bar: number; bars: number }[] }
const seq = (...parts: [string, string, string, number][]): { sections: TSec[]; clips: TClip[] } => {
  let bar = 0; const sections: TSec[] = []; const clips: TClip[] = [];
  for (const [name, type, preset, bars] of parts) { sections.push({ name, type, bar, bars }); clips.push({ preset, bar, bars }); bar += bars; }
  return { sections, clips };
};
export const SHOW_TEMPLATES: TDef[] = [
  { id: "four-section", name: "Simple four-section show", description: "Intro, verse, chorus, outro — one effect each.", ...seq(["Intro", "intro", "gentle-introduction", 8], ["Verse", "verse", "slow-drift", 16], ["Chorus", "chorus", "chorus-accent", 16], ["Outro", "outro", "breakdown", 8]) },
  { id: "intro-build-finale", name: "Intro, build and finale", description: "A short arc ending in darkness.", ...seq(["Intro", "intro", "gentle-introduction", 8], ["Build", "build-up", "musical-build", 8], ["Finale", "drop", "finale", 8], ["Dark", "outro", "darkness", 2]) },
  { id: "dance-track", name: "Dance track", description: "Intro, build, a one-bar blackout, drop, breakdown, second drop.", sections: [{ name: "Intro", type: "intro", bar: 0, bars: 16 }, { name: "Build", type: "build-up", bar: 16, bars: 8 }, { name: "Drop 1", type: "drop", bar: 25, bars: 16 }, { name: "Breakdown", type: "breakdown", bar: 41, bars: 16 }, { name: "Drop 2", type: "drop", bar: 57, bars: 16 }, { name: "Outro", type: "outro", bar: 73, bars: 8 }], clips: [{ preset: "expanding-rings", bar: 0, bars: 16 }, { preset: "musical-build", bar: 16, bars: 8 }, { preset: "kaleidoscope", bar: 25, bars: 16 }, { preset: "breakdown", bar: 41, bars: 16 }, { preset: "finale", bar: 57, bars: 16 }, { preset: "slow-drift", bar: 73, bars: 8 }], blackouts: [{ bar: 24, bars: 1 }] },
  { id: "cinematic", name: "Cinematic track", description: "Slow, wide and dramatic.", ...seq(["Opening", "intro", "gentle-introduction", 8], ["Rising", "build-up", "geometric-vortex", 16], ["Descent", "bridge", "contracting-tunnel", 8], ["Stillness", "breakdown", "breakdown", 16], ["Climax", "drop", "finale", 8]) },
  { id: "ambient", name: "Ambient performance", description: "Long, calm movement and colour.", ...seq(["Drift", "intro", "slow-drift", 16], ["Colour", "groove", "colour-journey", 16], ["Orbit", "groove", "orbit", 16], ["Rest", "outro", "breakdown", 8]) },
  { id: "family-disco", name: "Family disco", description: "Bright, bouncy and varied.", ...seq(["Warm-up", "intro", "beat-pulse", 8], ["Rainbow", "groove", "colour-cycle", 8], ["Shapes", "groove", "alternating-patterns", 8], ["Spin", "chorus", "rotating-star", 8], ["Dance", "groove", "figure-eight", 8], ["Finale", "drop", "finale", 8]) },
  { id: "instrumental", name: "Instrumental performance", description: "Movement and shape without a vocal structure.", ...seq(["Theme", "intro", "wave-motion", 8], ["Pulse", "groove", "heartbeat", 8], ["Colour", "bridge", "colour-journey", 8], ["Sweep", "groove", "oscillation", 8], ["Reprise", "outro", "rotating-star", 8]) },
  { id: "christmas", name: "Christmas performance", description: "Stars, rings and festive colour alternation (original, generic).", ...seq(["Carol", "intro", "rotating-star", 8], ["Bells", "verse", "expanding-rings", 8], ["Lights", "chorus", "alternating-colours", 8], ["Sparkle", "chorus", "spinning-diamond", 8], ["Silent", "outro", "breakdown", 8]) },
];

export function showFromTemplate(id: string, newId: string, now: number, bpm = 120): ShowDoc | null {
  const def = SHOW_TEMPLATES.find((t) => t.id === id);
  if (!def) return null;
  const presets = new Map(effectPresets(0).map((p) => [p.id, p.doc]));
  const s = newShow(newId, now, def.name);
  s.description = `${def.description} Illustrative virtual choreography on placeholder sections — edit freely.`;
  s.source = { kind: "template", templateId: id };
  s.tempo = { bpm, firstBeat: 0, source: "manual-bpm" };
  s.lanes = [{ id: "lane1", name: "Lane 1", target: "all", muted: false }, { id: "lane2", name: "Lane 2", target: "all", muted: false }];
  const spb = secondsPerBeat(s.tempo);
  s.markers = def.sections.map((m, i) => ({ id: `m${i + 1}`, name: `${m.name} (placeholder)`, type: m.type, start: m.bar * 4 * spb, end: (m.bar + m.bars) * 4 * spb }));
  s.clips = def.clips.map((c, i) => { const e = presets.get(c.preset)!; const k = makeClip(s, e, c.lane === 1 ? "lane2" : "lane1", c.bar * 4 * spb, { durationSec: c.bars * 4 * spb, now: now + i }); k.id = `c${i + 1}`; return k; });
  s.blackouts = (def.blackouts ?? []).map((b, i) => ({ id: `b${i + 1}`, start: b.bar * 4 * spb, end: (b.bar + b.bars) * 4 * spb }));
  return s;
}
