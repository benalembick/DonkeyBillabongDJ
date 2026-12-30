/**
 * Turns an arrangement plan into what will be created in a production (in bars): section markers, empty instrument
 * tracks, empty MIDI clips, notes / tasks and — only for the starter-groove mode — an ORIGINAL generic drum pattern.
 * There is no reference audio here and no melody, bassline or vocal material: the groove is a stock four-on-the-floor
 * pattern written for this app, and every other clip is empty.
 */
import { sectionLabel, type SectionType } from "../types";
import { ROLES, roleInfo, type ArrangementPlan, type GenClip, type GenNote, type GenTrack, type GenerateMode, type Generated, type RoleId } from "./types";

// General MIDI percussion numbers, as the Arrangement's Drums tracks play them (see drums/kit.ts).
const KICK = 36, SNARE = 38, CLAP = 39, HAT = 42, OPEN_HAT = 46;
const note = (pitch: number, start: number, duration: number, velocity: number): GenNote => ({ pitch, start, duration, velocity });

/** Generic drum notes for one section, clip-relative (beats). `beatsPerBar` other than 4 gets a plain pulse. */
export function grooveNotes(type: SectionType, bars: number, energy: number, beatsPerBar = 4): GenNote[] {
  const out: GenNote[] = []; const per = Math.max(1, beatsPerBar); const four = per === 4;
  const kick = (bar: number) => { for (let b = 0; b < per; b++) out.push(note(KICK, bar * per + b, .25, b === 0 ? 118 : 108)); };
  const clap = (bar: number) => { if (four) for (const b of [1, 3]) out.push(note(CLAP, bar * per + b, .25, 100)); };
  const hats = (bar: number, vel: number) => { for (let b = 0; b < per; b++) out.push(note(HAT, bar * per + b + .5, .125, vel)); };
  const sixteenths = (bar: number, vel: number) => { for (let b = 0; b < per; b++) for (const o of [.25, .75]) out.push(note(HAT, bar * per + b + o, .0625, vel)); };
  for (let bar = 0; bar < bars; bar++) {
    switch (type) {
      case "drop": case "chorus": case "post-drop": kick(bar); clap(bar); hats(bar, 92); if (four) out.push(note(OPEN_HAT, bar * per + 3.5, .25, 84)); if (energy >= .8 && type !== "post-drop") sixteenths(bar, 52); break;
      case "groove": case "verse": case "pre-chorus": kick(bar); if (energy >= .45) clap(bar); hats(bar, 84); break;
      case "intro": case "outro": if (energy >= .2 || bar % 2 === 0) kick(bar); if (energy >= .3) hats(bar, 70); break;
      case "breakdown": case "bridge": if (energy >= .3) hats(bar, 48); break;
      case "build-up": case "transition": case "drum-fill": {
        kick(bar); const f = bars > 1 ? bar / (bars - 1) : 1; const step = f < .4 ? 1 : f < .7 ? .5 : f < .92 ? .25 : .125; const vel = Math.round(60 + 60 * f);
        for (let t = 0; t < per; t += step) out.push(note(SNARE, bar * per + t, Math.min(step, .125), Math.min(127, vel)));
        break;
      }
      default: kick(bar); hats(bar, 80);
    }
  }
  return out;
}

/** What the generator will create for `plan`. Nothing is written to a project here. */
export function generate(plan: ArrangementPlan, mode: GenerateMode): Generated {
  const markers: Generated["markers"] = []; const planSections: Generated["plan"] = []; let bar = 0;
  const starts: number[] = [];
  for (const s of plan.sections) { markers.push({ startBar: bar, label: s.name.toUpperCase(), type: s.type }); planSections.push({ name: s.name, type: s.type, startBar: bar, bars: s.bars, notes: s.notes, tasks: s.tasks }); starts.push(bar); bar += s.bars; }
  const out: Generated = { mode, title: plan.title, markers, tracks: [], plan: mode === "guided" || mode === "groove" ? planSections : [], totalBars: bar, origin: plan.origin };
  if (mode === "structure") return out;
  const used = ROLES.filter((r) => plan.sections.some((s) => s.roles.includes(r.id)));
  for (const info of used) {
    const clips: GenClip[] = [];
    if ((mode === "guided" || mode === "groove") && info.kind !== "audio") {
      plan.sections.forEach((s, i) => {
        if (!s.roles.includes(info.id)) return;
        const groove = mode === "groove" && info.id === "drums" ? grooveNotes(s.type, s.bars, s.energy, plan.beatsPerBar) : [];
        clips.push({ startBar: starts[i], bars: s.bars, name: `${s.name} · ${info.label}`, notes: groove });
      });
    }
    out.tracks.push({ role: info.id, name: info.track, kind: info.kind, clips } satisfies GenTrack);
  }
  return out;
}

export const generatedSummary = (g: Generated): { markers: number; tracks: number; clips: number; notes: number; tasks: number } => ({
  markers: g.markers.length, tracks: g.tracks.length, clips: g.tracks.reduce((n, t) => n + t.clips.length, 0), notes: g.tracks.reduce((n, t) => n + t.clips.reduce((m, c) => m + c.notes.length, 0), 0), tasks: g.plan.reduce((n, s) => n + s.tasks.length, 0),
});
export const roleNames = (roles: RoleId[]): string => roles.map((r) => roleInfo(r).label).join(", ");
export { sectionLabel };
