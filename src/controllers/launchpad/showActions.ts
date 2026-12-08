/**
 * Lighting Show Studio pad actions (Phase L4): the step sequencer and live pattern performance (L4A), automation
 * (L4B), the clip launcher, show performance and the live recorder (L4C). Every action
 * calls the shared ShowStudio (src/lighting/show) — the Virtual Launchpad and the hardware run the same code. None
 * of them arms output, leaves preview, clears blackout or changes safety settings.
 *
 * LED language (docs/user-guides/launchpad-lighting-guide.md, "Show Studio pads"):
 *   step pads      lane colour, bright = on (brightness = step intensity), dim = off, white = playhead, dark = past
 *                  the pattern's end · probability < 100 %: pulsing
 *   lane mute      lane colour = playing, red = muted
 *   pattern pads   the pattern's colour: dim = stored, pulsing = live, amber flashing = queued, dark = empty
 *   edit modes / lengths / resolutions / directions   white = current
 *   clip slots     dark = empty, clip colour (dim) = available, amber flashing = queued, bright = playing (pulsing =
 *                  a manual override holds some of its fixtures), red pulsing = recording, very dim = stopped,
 *                  dark red = unavailable (reason on screen)
 *   recorder       red pulsing = recording in that mode, red flashing = armed / confirm pending, green pulsing = SAVE
 */
import type { ActionContext, PadActionDef, PadActionRegistry, ParamSpec } from "./registry";
import { dim, lit, OFF, SEMANTIC } from "./registry";
import type { ShowStudio } from "../../lighting/show/ShowStudio";
import { INTERPOLATIONS, INTERP_LABELS, PATTERN_LENGTHS, RECORD_QUANTISE, STEP_RESOLUTIONS, DIRECTIONS, autoParamMeta, type AutoParam, type Interp, type PatternDirection, type RecordQuantise, type StepResolution } from "../../lighting/show/types";
import { keyIndex } from "../../lighting/show/automation";
import type { Quantize } from "../../core/engine/scheduler";

const AMBER = SEMANTIC.queued;
const RED = SEMANTIC.warning;
const WHITE = "#ffffff";
const GREEN = "#00ff30";
const NO_STUDIO = "The Lighting Show Studio isn't available here";
const NO_PATTERN = "No pattern — create one in Lighting → Show Studio (or Mixer + an empty pattern pad)";

const st = (ctx: ActionContext): ShowStudio | null => ctx.host.show ?? null;
const ownerOf = (ctx: ActionContext) => (ctx.source === "hardware" ? "launchpad:hardware" : "launchpad:virtual");
const report = (ctx: ActionContext, why: string | null | void) => {
  if (why) st(ctx)?.say(why);
};

const EDIT_MODES = ["toggle", "intensity", "probability", "duration"] as const;
type EditMode = (typeof EDIT_MODES)[number];
const EDIT_LABELS: Record<EditMode, string> = { toggle: "Steps on / off", intensity: "Step intensity (press cycles 100 → 75 → 50 → 25 %)", probability: "Step probability (press cycles 100 → 75 → 50 → 25 %)", duration: "Gate length (press cycles full → ¾ → ½ → ¼)" };
const EDIT_SHORT: Record<EditMode, string> = { toggle: "ON/OFF", intensity: "INTENS", probability: "PROB", duration: "GATE" };
const EDIT_COLOURS: Record<EditMode, string> = { toggle: "#ffffff", intensity: "#ffd060", probability: "#c060ff", duration: "#30e0c0" };
const CYCLE = [1, 0.75, 0.5, 0.25];
const nextIn = (v: number) => {
  const i = CYCLE.findIndex((x) => Math.abs(x - v) < 0.01);
  return CYCLE[(i + 1) % CYCLE.length];
};
const SEQ_CONTROLS = ["clear", "shift.left", "shift.right", "copy.prev", "undo", "redo", "play", "stop.all", "new", "duplicate", "seed"] as const;
type SeqControl = (typeof SEQ_CONTROLS)[number];
const SEQ_LABELS: Record<SeqControl, string> = {
  clear: "Clear the focused lane",
  "shift.left": "Shift the focused lane one step earlier",
  "shift.right": "Shift the focused lane one step later",
  "copy.prev": "Copy the previous page onto this page (all lanes)",
  undo: "Undo the last Show Studio edit",
  redo: "Redo",
  play: "Launch / stop the focused pattern live (quantised)",
  "stop.all": "Stop every live pattern",
  new: "New blank pattern (focused for editing)",
  duplicate: "Duplicate the focused pattern",
  seed: "New random seed (changes which probability steps fire)",
};
const SEQ_SHORT: Record<SeqControl, string> = { clear: "CLEAR", "shift.left": "◀ SHIFT", "shift.right": "SHIFT ▶", "copy.prev": "COPY", undo: "UNDO", redo: "REDO", play: "PLAY", "stop.all": "STOP", new: "NEW", duplicate: "DUPL", seed: "SEED" };
const PAT_QUANT = ["immediate", "1", "1bar", "2bar", "4bar"] as const satisfies readonly Quantize[];
const PAT_QUANT_LABELS: Record<(typeof PAT_QUANT)[number], string> = { immediate: "Immediately", "1": "Next beat", "1bar": "Next bar", "2bar": "Next 2 bars", "4bar": "Next 4 bars" };
const PAT_QUANT_SHORT: Record<(typeof PAT_QUANT)[number], string> = { immediate: "NOW", "1": "BEAT", "1bar": "BAR", "2bar": "2 BAR", "4bar": "4 BAR" };
const DIR_SHORT: Record<PatternDirection, string> = { forward: "FWD ▶", reverse: "◀ REV", pingpong: "PING", random: "RAND" };

const laneSpec: ParamSpec = { key: "lane", label: "Lane (0 = top)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const colSpec: ParamSpec = { key: "col", label: "Step on the page (0 = left)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const pageSpec: ParamSpec = { key: "page", label: "Step page (8 steps each)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const editSpec: ParamSpec = { key: "mode", label: "Pads edit", kind: "choice", choices: EDIT_MODES, labels: EDIT_LABELS, default: "toggle" };
const lengthSpec: ParamSpec = { key: "length", label: "Pattern length (steps)", kind: "choice", choices: PATTERN_LENGTHS, default: 16 };
const resSpec: ParamSpec = { key: "res", label: "Step resolution", kind: "choice", choices: STEP_RESOLUTIONS, default: "1/4" };
const dirSpec: ParamSpec = { key: "dir", label: "Playback direction", kind: "choice", choices: DIRECTIONS, default: "forward" };
const seqControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: SEQ_CONTROLS, labels: SEQ_LABELS, default: "play" };
const slotSpec: ParamSpec = { key: "slot", label: "Pattern pad (1–32)", kind: "choice", choices: Array.from({ length: 32 }, (_, i) => i + 1), default: 1 };
const patModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["launch", "layer", "hold", "focus", "create"], labels: { launch: "Launch / stop (replaces running patterns)", layer: "Launch / stop as an extra layer", hold: "Play while held", focus: "Focus it for editing", create: "Empty pad: create a blank pattern here" }, default: "launch" };
const chainSpec: ParamSpec = { key: "slot", label: "Chain (1–8, in list order)", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 };
const chainModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["launch", "advance"], labels: { launch: "Launch / stop the chain", advance: "Next entry now (manual chains)" }, default: "launch" };
const quantSpec: ParamSpec = { key: "q", label: "Pattern launch timing", kind: "choice", choices: PAT_QUANT, labels: PAT_QUANT_LABELS, default: "1bar" };
const intensitySpec: ParamSpec = { key: "pad", label: "Level pad (0 = darkest)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 7 };

const INTERP_SHORT: Record<Interp, string> = { hold: "HOLD", linear: "LINEAR", smooth: "SMOOTH", easeIn: "EASE IN", easeOut: "EASE OUT", easeInOut: "EASE IO" };
const AUTO_RES = [0.5, 1, 2, 4, 8, 16] as const;
const AUTO_RES_SHORT: Record<string, string> = { "0.5": "½ BEAT", "1": "BEAT", "2": "2 BEAT", "4": "BAR", "8": "2 BAR", "16": "4 BAR" };
const AUTO_CONTROLS = ["page.prev", "page.next", "lane.prev", "lane.next", "remove", "key.add", "clear", "preview", "play", "stop", "undo", "redo"] as const;
type AutoControl = (typeof AUTO_CONTROLS)[number];
const AUTO_CONTROL_LABELS: Record<AutoControl, string> = {
  "page.prev": "Earlier time page",
  "page.next": "Later time page",
  "lane.prev": "Previous lane of the track",
  "lane.next": "Next lane of the track",
  remove: "Remove mode on / off (grid presses delete keyframes)",
  "key.add": "Add a keyframe at the playhead (the lane's current value)",
  clear: "Clear the focused lane (press twice within 3 s)",
  preview: "Hear the show in the isolated preview / back to live",
  play: "Play / pause the show transport (never a deck)",
  stop: "Stop the show (its looks are released)",
  undo: "Undo",
  redo: "Redo",
};
const AUTO_CONTROL_SHORT: Record<AutoControl, string> = { "page.prev": "◀ PAGE", "page.next": "PAGE ▶", "lane.prev": "◀ LANE", "lane.next": "LANE ▶", remove: "REMOVE", "key.add": "+ KEY", clear: "CLEAR", preview: "PREVIEW", play: "PLAY", stop: "STOP", undo: "UNDO", redo: "REDO" };

// Phase L4C: clip launcher, show performance and recorder
const NO_SHOW = "No show yet — create one in Lighting → Show Studio";
const rowSpec: ParamSpec = { key: "row", label: "Row of the current bank (0 = top)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const clipColSpec: ParamSpec = { key: "col", label: "Track of the current bank (0 = left)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 };
const slotModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["launch", "stop", "duplicate"], labels: { launch: "Launch (playing: stop · queued: cancel)", stop: "Stop this track", duplicate: "Duplicate the clip to the next empty row" }, default: "launch" };
const trackModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["stop", "arm", "mute"], labels: { stop: "Stop the track's clip", arm: "Record-arm the track", mute: "Mute the track" }, default: "stop" };
const CLIP_CONTROLS = ["rows.up", "rows.down", "tracks.left", "tracks.right", "stop.all"] as const;
type ClipControl = (typeof CLIP_CONTROLS)[number];
const CLIP_CONTROL_SHORT: Record<ClipControl, string> = { "rows.up": "▲ ROWS", "rows.down": "ROWS ▼", "tracks.left": "◀ TRKS", "tracks.right": "TRKS ▶", "stop.all": "STOP ALL" };
const clipControlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: CLIP_CONTROLS, labels: { "rows.up": "Earlier clip rows", "rows.down": "Later clip rows", "tracks.left": "Earlier tracks", "tracks.right": "Later tracks", "stop.all": "Stop every launched clip" }, default: "stop.all" };
const showSlotSpec: ParamSpec = { key: "slot", label: "Show (1–16, library order)", kind: "choice", choices: Array.from({ length: 16 }, (_, i) => i + 1), default: 1 };
const TRANSPORT_CONTROLS = ["play", "pause", "stop", "restart", "prev", "next", "loop", "unloop", "preview"] as const;
type TransportControl = (typeof TRANSPORT_CONTROLS)[number];
const TRANSPORT_SHORT: Record<TransportControl, string> = { play: "PLAY", pause: "PAUSE", stop: "STOP", restart: "RESTART", prev: "◀ SECT", next: "SECT ▶", loop: "LOOP", unloop: "UNLOOP", preview: "PREVIEW" };
const transportSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: TRANSPORT_CONTROLS, labels: { play: "Play / pause", pause: "Pause (hold the look)", stop: "Stop (release the show's looks)", restart: "Restart from the start", prev: "Previous section (next bar)", next: "Next section (next bar)", loop: "Loop the current section", unloop: "Release the loop", preview: "Preview / live" }, default: "play" };
const sectionSlotSpec: ParamSpec = { key: "slot", label: "Section / marker (1–8)", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 };
const sectionModeSpec: ParamSpec = { key: "mode", label: "Press", kind: "choice", choices: ["jump", "loop"], labels: { jump: "Jump there at the next bar", loop: "Loop that section" }, default: "jump" };
const RECORD_CONTROLS = ["arm", "capture", "overdub", "replace", "automation", "stop", "recent", "marker", "save", "discard", "undo", "redo", "resolved"] as const;
type RecordControl = (typeof RECORD_CONTROLS)[number];
const RECORD_SHORT: Record<RecordControl, string> = { arm: "ARM", capture: "● REC", overdub: "OVERDUB", replace: "REPLACE", automation: "AUTO REC", stop: "■ STOP", recent: "RECENT", marker: "MARKER", save: "SAVE", discard: "DISCARD", undo: "UNDO", redo: "REDO", resolved: "RESOLVED" };
const recordControlSpec: ParamSpec = {
  key: "control",
  label: "Control",
  kind: "choice",
  choices: RECORD_CONTROLS,
  labels: { arm: "Record arm (starts with the show)", capture: "Live capture (a new show)", overdub: "Overdub into the loaded show", replace: "Replace the loop region (press twice)", automation: "Record the chosen parameter on armed tracks", stop: "Stop recording", recent: "Capture recent performance (last minute)", marker: "Insert a marker", save: "Save the recording", discard: "Discard the recording (press twice)", undo: "Undo", redo: "Redo", resolved: "Resolved capture on / off" },
  default: "capture",
};
const RECORD_Q_SHORT: Record<RecordQuantise, string> = { off: "AS PLAYED", beat: "Q BEAT", bar: "Q BAR", step: "Q STEP" };
const recordQuantSpec: ParamSpec = { key: "q", label: "Recording quantise", kind: "choice", choices: RECORD_QUANTISE, labels: { off: "Original timing", beat: "Nearest beat", bar: "Nearest bar", step: "Nearest step" }, default: "off" };
const RECORD_PARAMS = ["dimmer", "colour", "zoom", "pan", "tilt", "fx.intensity", "rx.depth", "director.intensity"] as const satisfies readonly AutoParam[];
const recordParamSpec: ParamSpec = { key: "param", label: "Parameter", kind: "choice", choices: RECORD_PARAMS, default: "dimmer" };

/** Step index for a pad on the current page, or -1. */
const stepOf = (s: ShowStudio, col: number) => s.seq.page * 8 + col;

export function registerShowActions(registry: PadActionRegistry): void {
  const add = (def: PadActionDef) => registry.register(def);

  // ───────────── step sequencer ─────────────
  add({
    id: "lighting.seq.step",
    label: "Sequencer: step",
    group: "Lighting sequencing",
    description: "A step of the focused pattern: rows are lanes 1–8, columns the 8 steps of the current page. Press toggles the step (or cycles its intensity / probability / gate in those edit modes). The white column is the playhead while the pattern plays.",
    params: [laneSpec, colSpec],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      return p ? String(stepOf(s!, Number(ctx.params.col)) + 1) : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const p = s.focused();
      if (!p) return NO_PATTERN;
      if (!p.lanes[Number(ctx.params.lane)]) return "This pattern has fewer lanes";
      if (stepOf(s, Number(ctx.params.col)) >= p.length) return `Past the pattern's ${p.length} steps`;
      return null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      if (!s || !p) return OFF;
      const lane = p.lanes[Number(ctx.params.lane)];
      const i = stepOf(s, Number(ctx.params.col));
      if (!lane || i >= p.length) return OFF;
      if (s.playingStep(p.id) === i) return lit(WHITE);
      const step = lane.steps[i];
      const colour = lane.lightColour ?? lane.colour;
      if (!step?.on) return dim(colour, lane.mute ? 0.04 : 0.1);
      if (lane.mute) return dim(RED, 0.4);
      return step.probability < 1 ? lit(colour, "pulse") : dim(colour, 0.35 + 0.65 * step.intensity);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      if (!s || !p) return report(ctx, s ? NO_PATTERN : null);
      const lane = Number(ctx.params.lane);
      const i = stepOf(s, Number(ctx.params.col));
      const step = p.lanes[lane]?.steps[i];
      if (!step) return report(ctx, `Past the pattern's ${p.length} steps`);
      s.seq.lane = lane;
      switch (s.seq.edit) {
        case "intensity":
          return report(ctx, s.setStep(p.id, lane, i, { on: true, intensity: step.on ? nextIn(step.intensity) : 1 }));
        case "probability":
          return report(ctx, s.setStep(p.id, lane, i, { on: true, probability: step.on ? nextIn(step.probability) : 1 }));
        case "duration":
          return report(ctx, s.setStep(p.id, lane, i, { on: true, duration: step.on ? nextIn(step.duration) : 1 }));
        default:
          return report(ctx, s.toggleStep(p.id, lane, i));
      }
    },
  });

  add({
    id: "lighting.seq.lane",
    label: "Sequencer: lane mute / focus",
    group: "Lighting sequencing",
    description: "A lane of the focused pattern: 'mute' mutes / unmutes it (lane colour = playing, red = muted), 'focus' makes it the lane CLEAR and SHIFT work on.",
    params: [laneSpec, { key: "mode", label: "Press", kind: "choice", choices: ["mute", "focus"], labels: { mute: "Mute / unmute", focus: "Focus the lane" }, default: "mute" }],
    behaviour: "press",
    padLabel: (ctx) => `${ctx.params.mode === "focus" ? "LANE" : "MUTE"} ${Number(ctx.params.lane) + 1}`,
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const p = s.focused();
      if (!p) return NO_PATTERN;
      return p.lanes[Number(ctx.params.lane)] ? null : "This pattern has fewer lanes";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const lane = s?.focused()?.lanes[Number(ctx.params.lane)];
      if (!s || !lane) return OFF;
      if (ctx.params.mode === "focus") return s.seq.lane === Number(ctx.params.lane) ? lit(lane.colour) : dim(lane.colour, 0.15);
      return lane.mute ? lit(RED) : dim(lane.colour, 0.5);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      const lane = Number(ctx.params.lane);
      if (!s || !p?.lanes[lane]) return;
      if (ctx.params.mode === "focus") {
        s.seq.lane = lane;
        s.emit("change", undefined);
        return;
      }
      report(ctx, s.setLane(p.id, lane, { mute: !p.lanes[lane].mute }));
    },
  });

  add({
    id: "lighting.seq.page",
    label: "Sequencer: step page",
    group: "Lighting sequencing",
    description: "Shows steps 1–8, 9–16 … of the focused pattern on the step grid (white = current page; dark = past the pattern's end).",
    params: [pageSpec],
    behaviour: "press",
    padLabel: (ctx) => `${Number(ctx.params.page) * 8 + 1}–${Number(ctx.params.page) * 8 + 8}`,
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const p = s.focused();
      if (!p) return NO_PATTERN;
      return Number(ctx.params.page) * 8 < p.length ? null : `The pattern has ${p.length} steps`;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      const page = Number(ctx.params.page);
      if (!s || !p || page * 8 >= p.length) return OFF;
      const playing = s.playingStep(p.id);
      if (s.seq.page === page) return lit(WHITE);
      return playing >= page * 8 && playing < page * 8 + 8 ? dim(WHITE, 0.4) : dim(WHITE, 0.12);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      const page = Number(ctx.params.page);
      if (!s || !p) return;
      if (page * 8 >= p.length) return report(ctx, `The pattern has ${p.length} steps`);
      s.seq.page = page;
      s.emit("change", undefined);
    },
  });

  add({
    id: "lighting.seq.edit",
    label: "Sequencer: edit mode",
    group: "Lighting sequencing",
    description: "What the step pads change: on / off, intensity, probability or gate length.",
    params: [editSpec],
    behaviour: "press",
    padLabel: (ctx) => EDIT_SHORT[ctx.params.mode as EditMode] ?? "",
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      const m = ctx.params.mode as EditMode;
      if (!s || !EDIT_COLOURS[m]) return OFF;
      return s.seq.edit === m ? lit(EDIT_COLOURS[m]) : dim(EDIT_COLOURS[m], 0.15);
    },
    press: (ctx) => {
      const m = ctx.params.mode as EditMode;
      if (EDIT_MODES.includes(m)) st(ctx)?.setEditMode(m);
    },
  });

  add({
    id: "lighting.seq.length",
    label: "Sequencer: pattern length",
    group: "Lighting sequencing",
    description: "Sets the focused pattern's length (4 … 64 steps). Existing steps are kept; shortening hides the steps past the end until you lengthen it again within the same session's undo.",
    params: [lengthSpec],
    behaviour: "press",
    padLabel: (ctx) => String(ctx.params.length),
    availability: (ctx) => (!st(ctx) ? NO_STUDIO : st(ctx)!.focused() ? null : NO_PATTERN),
    feedback: (ctx) => {
      const p = st(ctx)?.focused();
      if (!p) return OFF;
      return p.length === Number(ctx.params.length) ? lit(WHITE) : dim("#40a0ff", 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      if (!s || !p) return;
      report(ctx, s.resizePattern(p.id, Number(ctx.params.length)));
      if (s.seq.page >= s.pageCount()) s.seq.page = s.pageCount() - 1;
    },
  });

  add({
    id: "lighting.seq.resolution",
    label: "Sequencer: step resolution",
    group: "Lighting sequencing",
    description: "How long each step lasts: 1/16 (¼ beat), 1/8, 1/4 (a beat), 1/2, or a whole bar. Timing comes from the master deck's beat grid.",
    params: [resSpec],
    behaviour: "press",
    padLabel: (ctx) => String(ctx.params.res),
    availability: (ctx) => (!st(ctx) ? NO_STUDIO : st(ctx)!.focused() ? null : NO_PATTERN),
    feedback: (ctx) => {
      const p = st(ctx)?.focused();
      if (!p) return OFF;
      return p.resolution === ctx.params.res ? lit(WHITE) : dim("#30e0c0", 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      if (s && p && STEP_RESOLUTIONS.includes(ctx.params.res as StepResolution)) report(ctx, s.setPattern(p.id, { resolution: ctx.params.res as StepResolution }));
    },
  });

  add({
    id: "lighting.seq.direction",
    label: "Sequencer: playback direction",
    group: "Lighting sequencing",
    description: "Forward, reverse, ping-pong or random (seeded: the same random order on every pass, and after a seek).",
    params: [dirSpec],
    behaviour: "press",
    padLabel: (ctx) => DIR_SHORT[ctx.params.dir as PatternDirection] ?? "",
    availability: (ctx) => (!st(ctx) ? NO_STUDIO : st(ctx)!.focused() ? null : NO_PATTERN),
    feedback: (ctx) => {
      const p = st(ctx)?.focused();
      if (!p) return OFF;
      return p.direction === ctx.params.dir ? lit(WHITE) : dim("#ff9030", 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const p = s?.focused();
      if (s && p && DIRECTIONS.includes(ctx.params.dir as PatternDirection)) report(ctx, s.setPattern(p.id, { direction: ctx.params.dir as PatternDirection }));
    },
  });

  add({
    id: "lighting.seq.control",
    label: "Sequencer: control",
    group: "Lighting sequencing",
    description: "Lane and pattern tools: clear the focused lane, shift it ◀ ▶, copy the previous page, undo / redo, play the focused pattern live, stop all live patterns, new / duplicate pattern, new random seed.",
    params: [seqControlSpec],
    behaviour: "press",
    padLabel: (ctx) => SEQ_SHORT[ctx.params.control as SeqControl] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const c = ctx.params.control as SeqControl;
      if (c === "undo") return s.canUndo() ? null : "Nothing to undo";
      if (c === "redo") return s.canRedo() ? null : "Nothing to redo";
      if (c === "new" || c === "stop.all") return null;
      if (c === "copy.prev" && s.seq.page === 0) return "Already on the first page";
      return s.focused() ? null : NO_PATTERN;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      const c = ctx.params.control as SeqControl;
      const p = s.focused();
      switch (c) {
        case "play":
          if (!p) return OFF;
          if (s.queuedLaunch(p.id)) return lit(AMBER, "flash");
          return s.isLive(p.id) ? lit(GREEN, "pulse") : dim(GREEN, 0.3);
        case "stop.all":
          return s.livePatterns().length ? lit(RED) : dim(RED, 0.15);
        case "undo":
          return s.canUndo() ? lit("#ffd060") : dim("#ffd060", 0.08);
        case "redo":
          return s.canRedo() ? lit("#ffd060") : dim("#ffd060", 0.08);
        case "clear":
          return p ? dim(RED, 0.5) : OFF;
        default:
          return p || c === "new" ? dim(WHITE, 0.35) : OFF;
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const p = s.focused();
      const lane = s.seq.lane;
      switch (ctx.params.control as SeqControl) {
        case "clear":
          return p ? report(ctx, s.clearLane(p.id, lane)) : undefined;
        case "shift.left":
          return p ? report(ctx, s.shiftLane(p.id, lane, -1)) : undefined;
        case "shift.right":
          return p ? report(ctx, s.shiftLane(p.id, lane, 1)) : undefined;
        case "copy.prev":
          return p ? report(ctx, s.copyPage(p.id, s.seq.page - 1, s.seq.page)) : undefined;
        case "undo":
          return report(ctx, s.undo());
        case "redo":
          return report(ctx, s.redo());
        case "play":
          return p ? report(ctx, s.launchPattern(p.id, { source: ctx.source ?? "ui", owner: ownerOf(ctx) })) : undefined;
        case "stop.all":
          return s.stopPatterns();
        case "new": {
          const n = s.createPattern(null);
          if (n) s.focusPattern(n.id);
          return;
        }
        case "duplicate": {
          if (!p) return;
          const d = s.duplicatePattern(p.id);
          if (d) s.focusPattern(d.id);
          return;
        }
        case "seed":
          return p ? report(ctx, s.setPattern(p.id, { seed: (p.seed * 48271 + 11) % 2147483647 })) : undefined;
      }
    },
  });

  // ───────────── pattern performance ─────────────
  add({
    id: "lighting.pattern.launch",
    label: "Pattern: launch",
    group: "Lighting sequencing",
    description: "A pattern pad (1–32, as set in the Show Studio). Press = launch at the chosen timing (replaces the running patterns), again = stop; 'layer' adds it on top; 'hold' plays while held; 'focus' opens it on the Step Sequencer; 'create' makes a blank pattern on an empty pad. Dim = stored, pulsing = live, amber flashing = queued (press again to cancel).",
    params: [slotSpec, patModeSpec],
    behaviour: "momentary",
    padLabel: (ctx) => {
      const p = st(ctx)?.patternBySlot(Number(ctx.params.slot));
      return p ? p.name.slice(0, 8).toUpperCase() : ctx.params.mode === "create" ? "+" : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      if (ctx.params.mode === "create") return null;
      return s.patternBySlot(Number(ctx.params.slot)) ? null : "Empty pattern pad";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const p = s?.patternBySlot(Number(ctx.params.slot));
      if (!s || !p) return ctx.params.mode === "create" ? dim(WHITE, 0.06) : OFF;
      if (s.queuedLaunch(p.id)) return lit(AMBER, "flash");
      if (s.isLive(p.id)) return lit(p.colour, "pulse");
      if (s.seq.patternId === p.id && ctx.params.mode === "focus") return lit(p.colour);
      return dim(p.colour, 0.25);
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const slot = Number(ctx.params.slot);
      const p = s.patternBySlot(slot);
      const mode = ctx.params.mode;
      if (!p) {
        if (mode !== "create") return report(ctx, "Empty pattern pad — Mixer + pad creates a blank pattern here");
        const n = s.createPattern(null, { slot });
        if (n) s.focusPattern(n.id);
        return;
      }
      if (mode === "focus" || mode === "create") return s.focusPattern(p.id);
      report(ctx, s.launchPattern(p.id, { layer: mode === "layer" ? true : undefined, hold: mode === "hold", source: ctx.source ?? "ui", owner: ownerOf(ctx) }));
    },
    release: (ctx) => {
      const s = st(ctx);
      const p = s?.patternBySlot(Number(ctx.params.slot));
      if (!s || !p || ctx.params.mode !== "hold") return;
      // Launching a live pattern again stops it; while still queued it cancels the launch.
      if (s.isLive(p.id) || s.queuedLaunch(p.id)) s.launchPattern(p.id);
    },
  });

  add({
    id: "lighting.pattern.chain",
    label: "Pattern: chain",
    group: "Lighting sequencing",
    description: "Launch / stop a pattern chain (1–8 in the Show Studio's chain list). 'advance' jumps a running chain to its next entry (for entries set to manual).",
    params: [chainSpec, chainModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const c = st(ctx)?.chains()[Number(ctx.params.slot) - 1];
      return c ? (ctx.params.mode === "advance" ? "NEXT ▶" : c.name.slice(0, 8).toUpperCase()) : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const c = s.chains()[Number(ctx.params.slot) - 1];
      if (!c) return "No chain here — build chains in Lighting → Show Studio";
      if (ctx.params.mode === "advance" && !s.isLive(c.id)) return "That chain isn't running";
      return null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const c = s?.chains()[Number(ctx.params.slot) - 1];
      if (!s || !c) return OFF;
      if (s.queuedLaunch(c.id)) return lit(AMBER, "flash");
      return s.isLive(c.id) ? lit("#30e0c0", "pulse") : dim("#30e0c0", 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const c = s?.chains()[Number(ctx.params.slot) - 1];
      if (!s || !c) return;
      if (ctx.params.mode === "advance") report(ctx, s.advanceChain(c.id));
      else report(ctx, s.launchPattern(c.id, { source: ctx.source ?? "ui", owner: ownerOf(ctx) }));
    },
  });

  add({
    id: "lighting.pattern.quantize",
    label: "Pattern: launch timing",
    group: "Lighting sequencing",
    description: "When pattern and chain launches happen: immediately, next beat, next bar, 2 or 4 bars — on the master deck's beat grid through the shared scheduler (with no deck playing they launch immediately).",
    params: [quantSpec],
    behaviour: "press",
    padLabel: (ctx) => PAT_QUANT_SHORT[ctx.params.q as (typeof PAT_QUANT)[number]] ?? "",
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      return s.patternQuantize === ctx.params.q ? lit(AMBER) : dim(AMBER, 0.15);
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s || !PAT_QUANT.includes(ctx.params.q as (typeof PAT_QUANT)[number])) return;
      s.patternQuantize = ctx.params.q as Quantize;
      s.emit("change", undefined);
    },
  });

  add({
    id: "lighting.pattern.intensity",
    label: "Pattern: live intensity",
    group: "Lighting sequencing",
    description: "Brightness of the live patterns (pad 0 = 12 % … pad 7 = 100 %). New launches use it too.",
    params: [intensitySpec],
    behaviour: "press",
    padLabel: (ctx) => `${Math.round(((Number(ctx.params.pad) + 1) / 8) * 100)}%`,
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      const v = (Number(ctx.params.pad) + 1) / 8;
      return s.liveIntensity >= v - 1e-6 ? lit("#ffd060") : dim("#ffd060", 0.1);
    },
    press: (ctx) => st(ctx)?.setLiveIntensity((Number(ctx.params.pad) + 1) / 8),
  });

  add({
    id: "lighting.pattern.control",
    label: "Pattern: control",
    group: "Lighting sequencing",
    description: "STOP every live pattern · LAYER mode on / off (launches add instead of replacing).",
    params: [{ key: "control", label: "Control", kind: "choice", choices: ["stop", "layer"], labels: { stop: "Stop all live patterns", layer: "Layer mode on / off" }, default: "stop" }],
    behaviour: "press",
    padLabel: (ctx) => (ctx.params.control === "layer" ? "LAYER" : "STOP"),
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      if (ctx.params.control === "layer") return s.layerMode ? lit("#30e0c0") : dim("#30e0c0", 0.15);
      return s.livePatterns().length ? lit(RED) : dim(RED, 0.15);
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      if (ctx.params.control === "layer") {
        s.layerMode = !s.layerMode;
        s.emit("change", undefined);
      } else s.stopPatterns();
    },
  });

  // ───────────── automation (Phase L4B) ─────────────
  add({
    id: "lighting.automation.cell",
    label: "Automation: value at a time position",
    group: "Lighting sequencing",
    description: "The Lighting Automation grid: columns are time positions of the focused lane (resolution and page on page 2), rows are values (top = 100 %, bottom = 0 %; colour lanes: 8 colours; discrete lanes: the fixtures' documented options only). Press = keyframe there; Mixer + press = a small step towards that row. The lit cell per column is the lane's value there; bright = a keyframe on that column.",
    params: [colSpec, { key: "row", label: "Value row (0 = top)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], default: 0 }, { key: "mode", label: "Press", kind: "choice", choices: ["set", "fine"], labels: { set: "Set the row's value", fine: "Small step towards it" }, default: "set" }],
    behaviour: "press",
    live: true,
    padLabel: (ctx) => {
      const s = st(ctx);
      if (!s || Number(ctx.params.row) !== 0) return "";
      return `${Math.round(s.autoColumnTime(Number(ctx.params.col)) * 100) / 100}`;
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const t = s.autoTarget();
      if (!t) return "No show — create one in Lighting → Show Studio";
      if (!t.lane) return "Add an automation lane first (page 2)";
      return s.autoRowValue(Number(ctx.params.row)) === null ? "No value on this row for this lane" : null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      if (!s || !t?.lane) return OFF;
      const col = Number(ctx.params.col);
      const row = Number(ctx.params.row);
      const v = s.autoRowValue(row);
      if (v === null) return OFF;
      const colour = typeof v === "string" && v.startsWith("#") ? v : (t.track?.colour ?? "#ffd060");
      const pos = s.transport.showId === t.show.id ? s.transport.position : -1;
      const at = s.autoColumnTime(col);
      const playhead = pos >= at && pos < at + s.autoFocus.res;
      if (s.autoValueRow(col) === row) return s.autoHasKey(col) ? lit(colour) : dim(colour, 0.45);
      return playhead ? dim(WHITE, 0.18) : dim(colour, 0.05);
    },
    press: (ctx) => report(ctx, st(ctx)?.autoCell(Number(ctx.params.col), Number(ctx.params.row), ctx.params.mode === "fine")),
  });

  add({
    id: "lighting.automation.track",
    label: "Automation: focus track",
    group: "Lighting sequencing",
    description: "Chooses which lighting track of the show the Automation grid edits (tracks 1–8).",
    params: [{ key: "slot", label: "Track (1–8)", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 }],
    behaviour: "press",
    padLabel: (ctx) => st(ctx)?.autoTarget()?.show.tracks[Number(ctx.params.slot) - 1]?.name.slice(0, 8).toUpperCase() ?? "",
    availability: (ctx) => (!st(ctx) ? NO_STUDIO : st(ctx)!.autoTarget()?.show.tracks[Number(ctx.params.slot) - 1] ? null : "No track here"),
    feedback: (ctx) => {
      const t = st(ctx)?.autoTarget();
      const tr = t?.show.tracks[Number(ctx.params.slot) - 1];
      if (!t || !tr) return OFF;
      return t.track?.id === tr.id ? lit(tr.colour) : dim(tr.colour, 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      const tr = t?.show.tracks[Number(ctx.params.slot) - 1];
      if (s && t && tr) s.focusAuto({ showId: t.show.id, trackId: tr.id });
    },
  });

  add({
    id: "lighting.automation.lane",
    label: "Automation: focus lane",
    group: "Lighting sequencing",
    description: "Chooses which automation lane of the focused track the grid edits (lanes 1–8).",
    params: [{ key: "slot", label: "Lane (1–8)", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 }],
    behaviour: "press",
    padLabel: (ctx) => {
      const l = st(ctx)?.autoTarget()?.track?.lanes[Number(ctx.params.slot) - 1];
      return l ? (autoParamMeta(l.param)?.short ?? "") : "";
    },
    availability: (ctx) => (!st(ctx) ? NO_STUDIO : st(ctx)!.autoTarget()?.track?.lanes[Number(ctx.params.slot) - 1] ? null : "No lane here"),
    feedback: (ctx) => {
      const t = st(ctx)?.autoTarget();
      const l = t?.track?.lanes[Number(ctx.params.slot) - 1];
      if (!t || !l) return OFF;
      return t.lane?.id === l.id ? lit("#30e0c0") : dim("#30e0c0", 0.2);
    },
    press: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      const l = t?.track?.lanes[Number(ctx.params.slot) - 1];
      if (s && t?.track && l) s.focusAuto({ showId: t.show.id, trackId: t.track.id, laneId: l.id });
    },
  });

  add({
    id: "lighting.automation.param",
    label: "Automation: parameter lane",
    group: "Lighting sequencing",
    description: "The focused track's automatable parameters (only what its fixtures document; movement only on calibrated heads) in order: press = focus that parameter's lane, adding it if needed.",
    params: [{ key: "slot", label: "Parameter (1–8, in the track's available order)", kind: "choice", choices: [1, 2, 3, 4, 5, 6, 7, 8], default: 1 }],
    behaviour: "press",
    padLabel: (ctx) => {
      const s = st(ctx);
      const tr = s?.autoTarget()?.track;
      const p = tr ? s!.availableParams(tr.target)[Number(ctx.params.slot) - 1] : undefined;
      return p ? (autoParamMeta(p)?.short ?? "") : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const tr = s.autoTarget()?.track;
      if (!tr) return "No track to automate";
      return s.availableParams(tr.target)[Number(ctx.params.slot) - 1] ? null : "The track's fixtures have fewer automatable parameters";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      const p = t?.track ? s!.availableParams(t.track.target)[Number(ctx.params.slot) - 1] : undefined;
      if (!s || !t?.track || !p) return OFF;
      const has = t.track.lanes.some((l) => l.param === p);
      return t.lane?.param === p ? lit("#ffd060") : has ? dim("#ffd060", 0.4) : dim("#ffd060", 0.1);
    },
    press: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      if (!s || !t?.track) return;
      const p = s.availableParams(t.track.target)[Number(ctx.params.slot) - 1];
      if (!p) return;
      const existing = t.track.lanes.find((l) => l.param === p);
      const lane = existing ?? s.addLane(t.show.id, t.track.id, p);
      if (lane) s.focusAuto({ showId: t.show.id, trackId: t.track.id, laneId: lane.id });
    },
  });

  add({
    id: "lighting.automation.interp",
    label: "Automation: interpolation",
    group: "Lighting sequencing",
    description: "Shape from the keyframe at (or before) the playhead to the next: hold, linear, smooth, ease in, ease out, ease in / out. Discrete lanes (gobos, wheels, prisms) always hold.",
    params: [{ key: "interp", label: "Interpolation", kind: "choice", choices: INTERPOLATIONS, labels: INTERP_LABELS, default: "linear" }],
    behaviour: "press",
    padLabel: (ctx) => INTERP_SHORT[ctx.params.interp as Interp] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      if (!s) return NO_STUDIO;
      if (!t?.lane?.keyframes.length) return "No keyframes on the focused lane";
      if (autoParamMeta(t.lane.param)?.kind === "option" && ctx.params.interp !== "hold") return "Discrete parameters only switch";
      return null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      if (!s || !t?.lane?.keyframes.length) return OFF;
      const k = t.lane.keyframes[Math.max(0, keyIndex(t.lane.keyframes, s.transport.showId === t.show.id ? s.transport.position : 0))];
      return k?.interp === ctx.params.interp ? lit("#c060ff") : dim("#c060ff", 0.15);
    },
    press: (ctx) => {
      const s = st(ctx);
      const t = s?.autoTarget();
      if (!s || !t?.track || !t.lane?.keyframes.length) return;
      const k = t.lane.keyframes[Math.max(0, keyIndex(t.lane.keyframes, s.transport.showId === t.show.id ? s.transport.position : 0))];
      report(ctx, s.setKeyframeInterp(t.show.id, t.track.id, t.lane.id, k.t, ctx.params.interp as Interp));
    },
  });

  add({
    id: "lighting.automation.res",
    label: "Automation: time resolution",
    group: "Lighting sequencing",
    description: "Beats between the grid's columns: ½ beat, 1 beat, 2 beats, 1 bar, 2 bars, 4 bars.",
    params: [{ key: "beats", label: "Beats per column", kind: "choice", choices: AUTO_RES, default: 1 }],
    behaviour: "press",
    padLabel: (ctx) => AUTO_RES_SHORT[String(ctx.params.beats)] ?? "",
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      return s.autoFocus.res === Number(ctx.params.beats) ? lit(WHITE) : dim("#40a0ff", 0.2);
    },
    press: (ctx) => st(ctx)?.focusAuto({ res: Number(ctx.params.beats), page: 0 }),
  });

  add({
    id: "lighting.automation.control",
    label: "Automation: control",
    group: "Lighting sequencing",
    description: "PAGE ◀ ▶ (time), LANE ◀ ▶, REMOVE mode (grid presses delete keyframes), ADD a keyframe at the playhead with the lane's current value, CLEAR the lane (press twice within 3 s; undo restores it), PREVIEW the show in the isolated preview, PLAY / STOP the show transport (never a deck), UNDO, REDO.",
    params: [{ key: "control", label: "Control", kind: "choice", choices: AUTO_CONTROLS, labels: AUTO_CONTROL_LABELS, default: "page.next" }],
    behaviour: "press",
    padLabel: (ctx) => AUTO_CONTROL_SHORT[ctx.params.control as AutoControl] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const c = ctx.params.control as AutoControl;
      const t = s.autoTarget();
      if (c === "undo") return s.canUndo() ? null : "Nothing to undo";
      if (c === "redo") return s.canRedo() ? null : "Nothing to redo";
      if (c === "page.prev") return s.autoFocus.page > 0 ? null : "First page";
      if (!t) return "No show — create one in Lighting → Show Studio";
      if ((c === "clear" || c === "key.add" || c === "remove") && !t.lane) return "No automation lane focused";
      return null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      const c = ctx.params.control as AutoControl;
      switch (c) {
        case "remove":
          return s.autoFocus.removeMode ? lit(RED, "pulse") : dim(RED, 0.2);
        case "clear":
          return s.clearArmed() ? lit(RED, "flash") : dim(RED, 0.3);
        case "preview":
          return s.transport.target === "preview" ? lit("#00e0ff", "pulse") : dim("#00e0ff", 0.2);
        case "play":
          return s.transport.playing ? lit(GREEN, "pulse") : dim(GREEN, 0.3);
        case "stop":
          return s.transport.playing ? dim(RED, 0.6) : dim(RED, 0.15);
        case "undo":
        case "redo":
          return (c === "undo" ? s.canUndo() : s.canRedo()) ? lit("#ffd060") : dim("#ffd060", 0.08);
        default:
          return dim(WHITE, 0.35);
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const t = s.autoTarget();
      const f = s.autoFocus;
      switch (ctx.params.control as AutoControl) {
        case "page.prev":
          return s.focusAuto({ page: Math.max(0, f.page - 1) });
        case "page.next": {
          const max = t ? Math.max(0, Math.ceil(t.show.duration / (f.res * 8)) - 1) : 0;
          return s.focusAuto({ page: Math.min(max, f.page + 1) });
        }
        case "lane.prev":
        case "lane.next": {
          const lanes = t?.track?.lanes ?? [];
          if (!t?.track || !lanes.length) return;
          const i = lanes.findIndex((l) => l.id === t.lane?.id);
          const n = lanes[(i + (ctx.params.control === "lane.next" ? 1 : -1) + lanes.length) % lanes.length];
          return s.focusAuto({ showId: t.show.id, trackId: t.track.id, laneId: n.id });
        }
        case "remove":
          return s.focusAuto({ removeMode: !f.removeMode });
        case "key.add": {
          if (!t?.track || !t.lane) return;
          const at = s.transport.showId === t.show.id ? s.transport.position : 0;
          const v = s.laneValue(t.show.id, t.track.id, t.lane.id, at) ?? s.autoRowValue(0);
          if (v !== null) report(ctx, s.setKeyframe(t.show.id, t.track.id, t.lane.id, { t: s.snap(at), v }));
          return;
        }
        case "clear":
          return report(ctx, s.autoClear());
        case "preview":
          if (!t) return;
          if (s.transport.showId !== t.show.id) s.load(t.show.id, { target: "preview" });
          else s.setTarget(s.transport.target === "preview" ? "live" : "preview");
          return;
        case "play":
          return t ? report(ctx, s.transport.playing ? (s.pause(), null) : s.play(t.show.id)) : undefined;
        case "stop":
          return s.stop();
        case "undo":
          return report(ctx, s.undo());
        case "redo":
          return report(ctx, s.redo());
      }
    },
  });

  // ───────────── Phase L4C: clip launcher ─────────────
  add({
    id: "lighting.clip.slot",
    label: "Clip launcher: clip",
    group: "Lighting sequencing",
    description: "A clip slot of the lighting session grid (columns = the show's tracks, rows = clip rows of the current bank). Press = launch at the slot's launch timing through the shared scheduler (replacing the track's clip); pressing a playing clip stops it; pressing a queued clip cancels it. 'stop' stops that track; 'duplicate' copies the clip to the next empty row. LEDs: dark = empty, clip colour = available, amber flashing = queued, bright = playing (pulsing = your manual change holds some of its fixtures), red = recording, dim = stopped, dark red = unavailable (the reason shows on screen).",
    params: [rowSpec, clipColSpec, slotModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const c = st(ctx)?.launcherCell(Number(ctx.params.row), Number(ctx.params.col));
      return c?.slot ? c.slot.clip.name.slice(0, 8).toUpperCase() : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const c = s.launcherCell(Number(ctx.params.row), Number(ctx.params.col));
      if (!c) return s.launcherShow() ? "No track in this column (add tracks in Lighting → Show Studio)" : NO_SHOW;
      if (ctx.params.mode === "stop") return null;
      if (!c.slot) return "Empty clip slot — assign a clip in Lighting → Show Studio";
      const why = s.slotProblem(c.show, c.slot);
      return why ? `This clip can't play: ${why}` : null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      const row = Number(ctx.params.row);
      const col = Number(ctx.params.col);
      const c = s.launcherCell(row, col);
      if (!c?.slot) return OFF;
      const colour = c.slot.clip.colour;
      switch (s.slotState(row, col)) {
        case "unavailable":
          return dim(RED, 0.08);
        case "queued":
          return lit(AMBER, "flash");
        case "recording":
          return lit(RED, "pulse");
        case "playing":
          return s.slotOverridden(row, col) ? lit(colour, "pulse") : lit(colour);
        case "stopped":
          return dim(colour, 0.08);
        default:
          return dim(colour, 0.3);
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const row = Number(ctx.params.row);
      const col = Number(ctx.params.col);
      const c = s.launcherCell(row, col);
      if (!c) return report(ctx, "No track in this column");
      const o = { source: ctx.source ?? "ui", owner: ownerOf(ctx) };
      if (ctx.params.mode === "stop") return report(ctx, s.stopTrack(c.show.id, c.track.id, o));
      if (ctx.params.mode === "duplicate") return report(ctx, s.duplicateSlot(c.show.id, c.track.id, c.row));
      report(ctx, s.launchSlot(row, col, o));
    },
  });

  add({
    id: "lighting.clip.row",
    label: "Clip launcher: launch row",
    group: "Lighting sequencing",
    description: "Launch every clip on a row of the current bank (a lighting 'scene' row), each at its own launch timing. Tracks with no clip on the row keep playing. Pressing again while queued cancels.",
    params: [rowSpec],
    behaviour: "press",
    padLabel: (ctx) => `ROW ${(st(ctx)?.launcher.rowBank ?? 0) * 8 + Number(ctx.params.row) + 1}`,
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      return s.rowState(Number(ctx.params.row)) === "empty" ? "No clips on this row" : null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      switch (s.rowState(Number(ctx.params.row))) {
        case "queued":
          return lit(AMBER, "flash");
        case "playing":
          return lit(GREEN);
        case "available":
          return dim(GREEN, 0.25);
        default:
          return OFF;
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (s) report(ctx, s.launchRow(Number(ctx.params.row), { source: ctx.source ?? "ui", owner: ownerOf(ctx) }));
    },
  });

  add({
    id: "lighting.clip.track",
    label: "Clip launcher: track",
    group: "Lighting sequencing",
    description: "A track (column) of the launcher's show: stop its clip, record-arm it (runtime only, never saved — and never arms lighting output), or mute it.",
    params: [clipColSpec, trackModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const s = st(ctx);
      const t = s?.launcherShow()?.tracks[(s?.launcher.colBank ?? 0) * 8 + Number(ctx.params.col)];
      return t ? (ctx.params.mode === "arm" ? "ARM" : ctx.params.mode === "mute" ? "MUTE" : "STOP") : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      return s.launcherShow()?.tracks[s.launcher.colBank * 8 + Number(ctx.params.col)] ? null : "No track in this column";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const show = s?.launcherShow();
      const t = show?.tracks[s!.launcher.colBank * 8 + Number(ctx.params.col)];
      if (!s || !show || !t) return OFF;
      if (ctx.params.mode === "arm") return t.armed ? lit(RED, s.recorder.recording ? "pulse" : "static") : dim(RED, 0.15);
      if (ctx.params.mode === "mute") return t.mute ? lit(AMBER) : dim(t.colour, 0.3);
      return s.playingSlots().some((p) => p.trackId === t.id) && s.launcherShow()?.id === show.id ? lit(RED) : dim(RED, 0.12);
    },
    press: (ctx) => {
      const s = st(ctx);
      const show = s?.launcherShow();
      const t = show?.tracks[s!.launcher.colBank * 8 + Number(ctx.params.col)];
      if (!s || !show || !t) return;
      if (ctx.params.mode === "arm") return report(ctx, s.toggleTrackArm(show.id, t.id));
      if (ctx.params.mode === "mute") return report(ctx, s.setTrack(show.id, t.id, { mute: !t.mute }));
      report(ctx, s.stopTrack(show.id, t.id, { source: ctx.source ?? "ui", owner: ownerOf(ctx) }));
    },
  });

  add({
    id: "lighting.clip.control",
    label: "Clip launcher: control",
    group: "Lighting sequencing",
    description: "Clip launcher navigation and STOP ALL: clip rows ▲ ▼ (8 rows per bank), tracks ◀ ▶ (8 tracks per bank), and stop every launched clip now (queued launches are cancelled).",
    params: [clipControlSpec],
    behaviour: "press",
    padLabel: (ctx) => CLIP_CONTROL_SHORT[ctx.params.control as ClipControl] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const c = ctx.params.control as ClipControl;
      if (c === "stop.all") return null;
      if (!s.launcherShow()) return NO_SHOW;
      if (c === "rows.up") return s.launcher.rowBank > 0 ? null : "First clip rows";
      if (c === "rows.down") return s.launcher.rowBank < s.rowBanks() - 1 ? null : "Last clip rows";
      if (c === "tracks.left") return s.launcher.colBank > 0 ? null : "First tracks";
      return s.launcher.colBank < s.colBanks() - 1 ? null : "No more tracks";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      if (ctx.params.control === "stop.all") return s.playingSlots().length ? lit(RED) : dim(RED, 0.15);
      return dim(WHITE, 0.35);
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      switch (ctx.params.control as ClipControl) {
        case "rows.up":
          return report(ctx, s.stepLauncherBank("row", -1));
        case "rows.down":
          return report(ctx, s.stepLauncherBank("row", 1));
        case "tracks.left":
          return report(ctx, s.stepLauncherBank("col", -1));
        case "tracks.right":
          return report(ctx, s.stepLauncherBank("col", 1));
        case "stop.all":
          return s.stopAllClips();
      }
    },
  });

  // ───────────── Phase L4C: show performance ─────────────
  add({
    id: "lighting.show.select",
    label: "Show: select",
    group: "Lighting sequencing",
    description: "Load a show (1–16, in Show Studio library order; templates excluded) into the show transport — stopped at its start, on the target it had (live or preview). Also selects it for the clip launcher. Never arms output, never touches a deck.",
    params: [showSlotSpec],
    behaviour: "press",
    padLabel: (ctx) => st(ctx)?.performanceShows()[Number(ctx.params.slot) - 1]?.name.slice(0, 8).toUpperCase() ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      return s.performanceShows()[Number(ctx.params.slot) - 1] ? null : "No show here — create shows in Lighting → Show Studio";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const show = s?.performanceShows()[Number(ctx.params.slot) - 1];
      if (!s || !show) return OFF;
      if (s.transport.showId === show.id) return s.transport.playing ? lit(GREEN, "pulse") : lit(WHITE);
      return dim(show.tracks[0]?.colour ?? WHITE, 0.25);
    },
    press: (ctx) => {
      const s = st(ctx);
      const show = s?.performanceShows()[Number(ctx.params.slot) - 1];
      if (!s || !show) return;
      if (s.transport.showId !== show.id) report(ctx, s.load(show.id, { target: s.transport.target }));
      s.focusLauncher({ showId: show.id });
    },
  });

  add({
    id: "lighting.show.transport",
    label: "Show: transport",
    group: "Lighting sequencing",
    description: "The lighting show transport — it never starts, stops or seeks a DJ deck. Play, pause (the show holds its look), stop (its looks are released), restart, previous / next section (queued to the next bar; again = cancel), loop the current section, release the loop, preview (hear the show in the isolated preview; again = live).",
    params: [transportSpec],
    behaviour: "press",
    padLabel: (ctx) => TRANSPORT_SHORT[ctx.params.control as TransportControl] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      if (!s.show(s.transport.showId)) return "Load a show first (show pads, or Lighting → Show Studio)";
      const c = ctx.params.control as TransportControl;
      if ((c === "prev" || c === "next" || c === "loop") && !s.show(s.transport.showId)!.markers.length) return "This show has no markers or sections";
      return null;
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s || !s.show(s.transport.showId)) return OFF;
      const show = s.show(s.transport.showId)!;
      switch (ctx.params.control as TransportControl) {
        case "play":
          return s.transport.playing ? lit(GREEN) : dim(GREEN, 0.3);
        case "pause":
          return !s.transport.playing && s.transport.position > 0 ? lit(AMBER, "pulse") : dim(AMBER, 0.2);
        case "stop":
          return s.transport.playing ? dim(RED, 0.6) : dim(RED, 0.15);
        case "restart":
          return dim(WHITE, 0.35);
        case "prev":
        case "next":
          return s.queuedSection() ? lit(AMBER, "flash") : show.markers.length ? dim(WHITE, 0.35) : OFF;
        case "loop":
          return show.loop.enabled ? lit("#00e0ff", "pulse") : dim("#00e0ff", 0.2);
        case "unloop":
          return show.loop.enabled ? lit("#00e0ff") : dim("#00e0ff", 0.08);
        case "preview":
          return s.transport.target === "preview" ? lit("#00e0ff", "pulse") : dim("#00e0ff", 0.2);
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const o = { source: ctx.source ?? "ui", owner: ownerOf(ctx) };
      switch (ctx.params.control as TransportControl) {
        case "play":
          return report(ctx, s.transport.playing ? (s.pause(), null) : s.play());
        case "pause":
          return s.pause();
        case "stop":
          return s.stop();
        case "restart":
          return report(ctx, s.restartShow());
        case "prev":
          return report(ctx, s.stepSection(-1, o));
        case "next":
          return report(ctx, s.stepSection(1, o));
        case "loop":
          return report(ctx, s.loopCurrentSection(true));
        case "unloop":
          return report(ctx, s.loopCurrentSection(false));
        case "preview":
          return s.setTarget(s.transport.target === "preview" ? "live" : "preview");
      }
    },
  });

  add({
    id: "lighting.show.section",
    label: "Show: section",
    group: "Lighting sequencing",
    description: "A section (marker 1–8 of the loaded show). Press = jump there at the next bar (amber flashing = queued; again = cancel); 'loop' loops that section. Pulsing = the section playing now.",
    params: [sectionSlotSpec, sectionModeSpec],
    behaviour: "press",
    padLabel: (ctx) => {
      const s = st(ctx);
      const m = s?.show(s.transport.showId)?.markers[Number(ctx.params.slot) - 1];
      return m ? m.label.slice(0, 8).toUpperCase() : "";
    },
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const show = s.show(s.transport.showId);
      if (!show) return "Load a show first";
      return show.markers[Number(ctx.params.slot) - 1] ? null : "No section here — add markers (or import the track's sections)";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const show = s?.show(s.transport.showId);
      const i = Number(ctx.params.slot) - 1;
      const m = show?.markers[i];
      if (!s || !show || !m) return OFF;
      if (s.queuedSection() === m.id) return lit(AMBER, "flash");
      const cur = s.currentSection();
      const colour = m.provenance === "estimated" ? "#a0a0a0" : "#40c0ff";
      if (ctx.params.mode === "loop") {
        const r = s.sectionRange(show.id, m.id);
        return show.loop.enabled && r && Math.abs(show.loop.start - r.start) < 1e-6 && Math.abs(show.loop.end - r.end) < 1e-6 ? lit("#00e0ff", "pulse") : dim("#00e0ff", 0.15);
      }
      return cur?.index === i ? lit(colour, "pulse") : dim(colour, 0.25);
    },
    press: (ctx) => {
      const s = st(ctx);
      const show = s?.show(s.transport.showId);
      const m = show?.markers[Number(ctx.params.slot) - 1];
      if (!s || !show || !m) return;
      if (ctx.params.mode === "loop") return report(ctx, s.loopSection(show.id, m.id));
      report(ctx, s.queueJump(show.id, m.id, { source: ctx.source ?? "ui", owner: ownerOf(ctx) }));
    },
  });

  add({
    id: "lighting.show.intensity",
    label: "Show: intensity",
    group: "Lighting sequencing",
    description: "Scale every brightness the loaded show contributes (pad 1 = 0 % … pad 8 = 100 %). Manual changes, the grand master and safety limits still apply on top.",
    params: [intensitySpec],
    behaviour: "press",
    padLabel: (ctx) => `${Math.round((Number(ctx.params.pad) / 7) * 100)}%`,
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      return s.show(s.transport.showId) ? null : "Load a show first";
    },
    feedback: (ctx) => {
      const s = st(ctx);
      const show = s?.show(s?.transport.showId ?? null);
      if (!s || !show) return OFF;
      const v = Number(ctx.params.pad) / 7;
      return show.intensity + 1e-6 >= v ? lit("#ffd060") : dim("#ffd060", 0.1);
    },
    press: (ctx) => {
      const s = st(ctx);
      const show = s?.show(s?.transport.showId ?? null);
      if (s && show) report(ctx, s.setShowProps(show.id, { intensity: Number(ctx.params.pad) / 7 }));
    },
  });

  // ───────────── Phase L4C: live recorder ─────────────
  add({
    id: "lighting.record.control",
    label: "Lighting recorder: control",
    group: "Lighting sequencing",
    description: "The lighting performance recorder (independent of DJ audio recording; it never arms lighting output). ARM = start when the show plays · REC = Live capture (a new show) · OVERDUB / REPLACE (press twice — overwrites the loop region) / AUTOMATION (the chosen parameter on armed tracks) into the loaded show · STOP · RECENT = capture the last minute of recent actions · MARKER · SAVE · DISCARD (press twice) · UNDO / REDO · RESOLVED capture on / off. Records semantic actions only: never DMX values, output arming, blackout release or safety settings.",
    params: [recordControlSpec],
    behaviour: "press",
    padLabel: (ctx) => RECORD_SHORT[ctx.params.control as RecordControl] ?? "",
    availability: (ctx) => {
      const s = st(ctx);
      if (!s) return NO_STUDIO;
      const r = s.recorder;
      switch (ctx.params.control as RecordControl) {
        case "save":
          return r.take ? null : "Nothing recorded to save";
        case "discard":
          return r.take ? null : "Nothing recorded to discard";
        case "stop":
          return r.recording || r.armed ? null : "Not recording";
        case "undo":
          return s.canUndo() ? null : "Nothing to undo";
        case "redo":
          return s.canRedo() ? null : "Nothing to redo";
        case "overdub":
        case "replace":
        case "automation":
          return s.show(s.transport.showId) ? null : "Load a show first";
        default:
          return null;
      }
    },
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      const r = s.recorder;
      const c = ctx.params.control as RecordControl;
      switch (c) {
        case "arm":
          return r.armed ? lit(RED, "flash") : dim(RED, 0.2);
        case "capture":
        case "overdub":
        case "replace":
        case "automation":
          if (r.recording && r.mode === c) return lit(RED, "pulse");
          if (c === "replace" && s.replaceArmed()) return lit(RED, "flash");
          return dim(c === "capture" ? RED : "#ff6080", r.take ? 0.06 : 0.25);
        case "stop":
          return r.recording || r.armed ? lit(WHITE) : dim(WHITE, 0.15);
        case "recent":
          return s.retroCount() ? dim("#ffd060", 0.5) : dim("#ffd060", 0.08);
        case "marker":
          return dim("#40c0ff", 0.4);
        case "save":
          return r.take ? lit(GREEN, "pulse") : dim(GREEN, 0.08);
        case "discard":
          return s.discardArmed() ? lit(RED, "flash") : r.take ? dim(RED, 0.5) : dim(RED, 0.06);
        case "undo":
          return s.canUndo() ? lit("#ffd060") : dim("#ffd060", 0.08);
        case "redo":
          return s.canRedo() ? lit("#ffd060") : dim("#ffd060", 0.08);
        case "resolved":
          return r.resolved ? lit("#c060ff") : dim("#c060ff", 0.2);
      }
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      const c = ctx.params.control as RecordControl;
      switch (c) {
        case "arm":
          return report(ctx, s.armRecord());
        case "capture":
        case "overdub":
        case "replace":
        case "automation":
          return report(ctx, s.recorder.recording ? s.stopRecording() : s.startRecording(c));
        case "stop":
          return report(ctx, s.stopRecording());
        case "recent":
          return report(ctx, s.captureRecent(60));
        case "marker":
          return report(ctx, s.insertMarker());
        case "save":
          return report(ctx, s.saveTake());
        case "discard":
          return report(ctx, s.discardTake());
        case "undo":
          return report(ctx, s.undo());
        case "redo":
          return report(ctx, s.redo());
        case "resolved":
          return s.setRecordOptions({ resolved: !s.recorder.resolved });
      }
    },
  });

  add({
    id: "lighting.record.quantise",
    label: "Lighting recorder: quantise",
    group: "Lighting sequencing",
    description: "How saved recordings are placed: at their original timing, or quantised to the nearest beat, bar or step (the focused pattern's resolution, else 1/16). Non-destructive: the original recording is kept with the show and can be re-quantised later.",
    params: [recordQuantSpec],
    behaviour: "press",
    padLabel: (ctx) => RECORD_Q_SHORT[ctx.params.q as RecordQuantise] ?? "",
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      return s.config.recordQuantise === ctx.params.q ? lit(WHITE) : dim(WHITE, 0.15);
    },
    press: (ctx) => st(ctx)?.setStudio({ recordQuantise: ctx.params.q as RecordQuantise }),
  });

  add({
    id: "lighting.record.param",
    label: "Lighting recorder: parameter",
    group: "Lighting sequencing",
    description: "The parameter AUTOMATION recording captures on armed tracks (only where the track's fixtures document it). Reactive depth uses the focused reactive mapping.",
    params: [recordParamSpec],
    behaviour: "press",
    padLabel: (ctx) => autoParamMeta(ctx.params.param as AutoParam)?.short ?? "",
    availability: (ctx) => (st(ctx) ? null : NO_STUDIO),
    feedback: (ctx) => {
      const s = st(ctx);
      if (!s) return OFF;
      return s.recorder.param === ctx.params.param ? lit("#ff6080") : dim("#ff6080", 0.15);
    },
    press: (ctx) => {
      const s = st(ctx);
      if (!s) return;
      if (s.recorder.recording) return report(ctx, "Stop recording before changing the parameter");
      s.setRecordOptions({ param: ctx.params.param as AutoParam });
    },
  });
}
