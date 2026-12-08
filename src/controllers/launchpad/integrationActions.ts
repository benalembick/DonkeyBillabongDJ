/**
 * Phase L5D: integrated DJ + lighting pad actions (Auto DJ transport, DJ lighting integration, set lighting).
 *
 * Registered in the SAME shared action registry as every other pad action; they call the existing
 * services (AutoDJ, DjLightingIntegration, ShowStudio) — no second controller engine.
 *
 * Safety rules enforced here:
 *  - Stopping Auto DJ is a modifier-only (two-handed) action; lighting actions never stop, pause or cancel audio.
 *  - Lighting-only transition controls (hold / release / finish) never touch the Auto DJ audio transition.
 *  - Selecting a set or track's lighting show only LOADS it (stopped) — it never starts a DJ set or a deck.
 *  - Nothing here arms output or releases blackout.
 */
import type { ActionContext, PadActionDef, PadActionRegistry, ParamSpec } from "./registry";
import { dim, lit, OFF, SEMANTIC } from "./registry";
import type { DjLightingIntegration } from "../../lighting/integration/DjLightingIntegration";
import { AUTO_DJ_LIGHTING_MODES, AUTO_DJ_LIGHTING_MODE_LABELS, DECK_FOCUS, type AutoDjLightingMode, type Readiness } from "../../lighting/integration/types";
import { BUILT_IN_TRANSITION_PRESETS } from "../../lighting/integration/presets";
import type { AutoEqSettings } from "../../autodj/autoEq";

const AMBER = SEMANTIC.queued;
const RED = SEMANTIC.warning;
const GREEN = SEMANTIC.playing;
const CYAN = "#30d0ff";
const VIOLET = "#b060ff";
const WHITE = "#ffffff";
const AUTODJ = "#40e0ff";
const NO_DJ = "DJ lighting integration isn't available here";
const NO_AUTODJ = "Auto DJ isn't available here";

/** What the Launchpad may ask of Auto DJ (the real AutoDJ instance in the app). */
export interface AutoDjControl {
  getState(): { status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING"; message: string; preparing?: boolean; settings: AutoDjSettingsView };
  configure(patch: Partial<AutoDjSettingsView>): void;
  pause(message?: string): void;
  resume(): void;
  skip(): void;
  stop(): void;
}

/** The Auto DJ settings these pads change (a subset of AutoDJSettings). */
export interface AutoDjSettingsView {
  style: "smart" | "beat-mix" | "crossfade" | "quick-fade";
  bars: "auto" | 4 | 8 | 16 | 32;
  autoEq: AutoEqSettings;
  preparedTransitions: boolean;
}

const dj = (ctx: ActionContext): DjLightingIntegration | null => ctx.host.dj ?? null;
const auto = (ctx: ActionContext): AutoDjControl | null => ctx.host.autoDj ?? null;

// ───────────── Auto DJ transport ─────────────
const AUTODJ_CONTROLS = ["hold", "resume", "launch"] as const;
type AutoDjCtl = (typeof AUTODJ_CONTROLS)[number];
const AUTODJ_SHORT: Record<AutoDjCtl, string> = { hold: "HOLD", resume: "RESUME", launch: "MIX NOW" };
const autoDjSpec: ParamSpec = {
  key: "control",
  label: "Auto DJ",
  kind: "choice",
  choices: AUTODJ_CONTROLS,
  labels: { hold: "Hold Auto DJ (pause automatic transitions — decks keep playing)", resume: "Resume Auto DJ", launch: "Launch the next transition now (a short fade)" },
  default: "hold",
};

const AUTODJ_SETTINGS = ["style.smart", "style.beat-mix", "style.crossfade", "style.quick-fade", "bars.auto", "bars.4", "bars.8", "bars.16", "bars.32", "autoEq", "prepared"] as const;
type AutoDjSetting = (typeof AUTODJ_SETTINGS)[number];
const AUTODJ_SETTING_SHORT: Record<AutoDjSetting, string> = { "style.smart": "SMART", "style.beat-mix": "BEATMIX", "style.crossfade": "XFADE", "style.quick-fade": "QUICK", "bars.auto": "AUTO LEN", "bars.4": "4 BARS", "bars.8": "8 BARS", "bars.16": "16 BARS", "bars.32": "32 BARS", autoEq: "AUTO EQ", prepared: "PREPARED" };
const autoDjSettingSpec: ParamSpec = {
  key: "setting",
  label: "Setting",
  kind: "choice",
  choices: AUTODJ_SETTINGS,
  labels: { "style.smart": "Transition: smart", "style.beat-mix": "Transition: beat mix", "style.crossfade": "Transition: crossfade", "style.quick-fade": "Transition: quick fade", "bars.auto": "Length: auto", "bars.4": "Length: 4 bars", "bars.8": "Length: 8 bars", "bars.16": "Length: 16 bars", "bars.32": "Length: 32 bars", autoEq: "Auto EQ on / off", prepared: "Use prepared (Transition Lab) transitions on / off" },
  default: "style.smart",
};
function settingOn(s: AutoDjSettingsView, k: AutoDjSetting): boolean {
  if (k.startsWith("style.")) return s.style === k.slice(6);
  if (k.startsWith("bars.")) return String(s.bars) === k.slice(5);
  return k === "autoEq" ? s.autoEq.enabled : s.preparedTransitions;
}

// ───────────── DJ lighting integration controls ─────────────
const DJL_CONTROLS = ["enable", "triggers", "rehearsal", "status", "light.hold", "light.resume", "light.release", "light.finish"] as const;
type DjlCtl = (typeof DJL_CONTROLS)[number];
const DJL_SHORT: Record<DjlCtl, string> = { enable: "DJ LIGHT", triggers: "TRIGGERS", rehearsal: "REHEARSE", status: "STATUS", "light.hold": "L HOLD", "light.resume": "L RESUME", "light.release": "L RELEASE", "light.finish": "L FINISH" };
const DJL_LABELS: Record<DjlCtl, string> = {
  enable: "DJ lighting integration on / off (never arms output)",
  triggers: "DJ performance triggers on / off",
  rehearsal: "Rehearsal: integration lighting in the PREVIEW only",
  status: "Transition lifecycle (press: say what's happening)",
  "light.hold": "Hold the transition LIGHTING where it is (audio carries on)",
  "light.resume": "Transition lighting follows the audio again",
  "light.release": "Release the transition's lighting (audio carries on)",
  "light.finish": "Jump the transition lighting to its end look (audio carries on)",
};
const djlSpec: ParamSpec = { key: "control", label: "Control", kind: "choice", choices: DJL_CONTROLS, labels: DJL_LABELS, default: "enable" };
const MODE_SHORT: Record<AutoDjLightingMode, string> = { disabled: "OFF", trackPreferences: "PREFS", trackShows: "SHOWS", intelligent: "INTEL", setShow: "SET", hybrid: "HYBRID" };
const modeSpec: ParamSpec = { key: "mode", label: "Auto DJ lighting mode", kind: "choice", choices: AUTO_DJ_LIGHTING_MODES, labels: AUTO_DJ_LIGHTING_MODE_LABELS, default: "hybrid" };
const PRESET_IDS = BUILT_IN_TRANSITION_PRESETS.map((p) => p.id);
const presetSpec: ParamSpec = { key: "preset", label: "Lighting transition preset", kind: "choice", choices: PRESET_IDS, labels: Object.fromEntries(BUILT_IN_TRANSITION_PRESETS.map((p) => [p.id, p.name])), default: "smooth-colour" };
const focusSpec: ParamSpec = { key: "focus", label: "Deck lighting focus", kind: "choice", choices: DECK_FOCUS, default: "master" };
const FOCUS_SHORT: Record<(typeof DECK_FOCUS)[number], string> = { master: "MASTER", dominant: "LOUDEST", pair: "PAIR", combined: "ALL", groups: "GROUPS" };
const whichSpec: ParamSpec = { key: "which", label: "Track", kind: "choice", choices: ["current", "next"], labels: { current: "Playing (Auto DJ current) track", next: "Upcoming track" }, default: "current" };
const targetSpec: ParamSpec = { key: "target", label: "Load into", kind: "choice", choices: ["live", "preview"], labels: { live: "The show transport (stopped)", preview: "The isolated lighting preview" }, default: "live" };

/** Readiness → LED (green ready, amber partial / preparing, red missing / unsupported, dim none / disabled). */
export function readinessLed(state: Readiness) {
  switch (state) {
    case "ready":
      return lit(GREEN);
    case "partial":
    case "preparing":
      return lit(AMBER);
    case "missing":
    case "unsupported":
      return lit(RED);
    default:
      return dim(WHITE, 0.08);
  }
}

/** Lifecycle → LED: amber flashing = queued, green pulse = running, amber = held, red = cancelled / failed / takeover. */
export function lifecycleLed(state: string) {
  switch (state) {
    case "queued":
      return lit(AMBER, "flash");
    case "started":
    case "progressing":
    case "resumed":
      return lit(GREEN, "pulse");
    case "held":
      return lit(AMBER);
    case "completed":
      return lit(GREEN);
    case "cancelled":
    case "failed":
    case "takeover":
      return lit(RED);
    case "armed":
      return dim(WHITE, 0.3);
    default:
      return dim(WHITE, 0.08);
  }
}

export function registerIntegrationActions(registry: PadActionRegistry): void {
  const add = (d: PadActionDef) => registry.register(d);

  add({
    id: "autodj.transport",
    label: "Auto DJ transport",
    group: "Auto DJ",
    description: "HOLD pauses automatic transitions (the decks keep playing), RESUME continues, MIX NOW launches the next transition straight away. Stopping Auto DJ is a separate, two-handed action. None of these change the lighting by themselves.",
    params: [autoDjSpec],
    behaviour: "press",
    padLabel: (ctx) => AUTODJ_SHORT[ctx.params.control as AutoDjCtl] ?? "",
    availability: (ctx) => {
      const a = auto(ctx);
      if (!a) return NO_AUTODJ;
      const s = a.getState().status;
      if (s === "OFF") return "Auto DJ is off — start it from the Auto DJ panel";
      return null;
    },
    feedback: (ctx) => {
      const a = auto(ctx);
      if (!a) return OFF;
      const s = a.getState().status;
      if (s === "OFF") return dim(AUTODJ, 0.06);
      switch (ctx.params.control as AutoDjCtl) {
        case "hold":
          return s === "PAUSED" ? lit(AMBER) : dim(AMBER, 0.2);
        case "resume":
          return s === "PAUSED" ? lit(GREEN, "flash") : s === "TRANSITIONING" ? lit(GREEN, "pulse") : dim(GREEN, 0.25);
        case "launch":
          return s === "ACTIVE" && !a.getState().preparing ? lit(AUTODJ) : dim(AUTODJ, 0.12);
      }
      return OFF;
    },
    press: (ctx) => {
      const a = auto(ctx);
      if (!a) return;
      switch (ctx.params.control as AutoDjCtl) {
        case "hold":
          return a.pause("Auto DJ held from the Launchpad; decks remain under your control");
        case "resume":
          return a.resume();
        case "launch":
          return a.skip();
      }
    },
  });

  add({
    id: "autodj.setting",
    label: "Auto DJ transition setting",
    group: "Auto DJ",
    description: "Auto DJ's transition style, transition length, Auto EQ and whether prepared Transition Lab transitions are used — the same settings as the Auto DJ panel (applies from the next transition).",
    params: [autoDjSettingSpec],
    behaviour: "press",
    padLabel: (ctx) => AUTODJ_SETTING_SHORT[ctx.params.setting as AutoDjSetting] ?? "",
    availability: (ctx) => (auto(ctx) ? null : NO_AUTODJ),
    feedback: (ctx) => {
      const a = auto(ctx);
      if (!a) return OFF;
      return settingOn(a.getState().settings, ctx.params.setting as AutoDjSetting) ? lit(AUTODJ) : dim(AUTODJ, 0.1);
    },
    press: (ctx) => {
      const a = auto(ctx);
      if (!a) return;
      const k = ctx.params.setting as AutoDjSetting;
      const s = a.getState().settings;
      if (k.startsWith("style.")) return a.configure({ style: k.slice(6) as AutoDjSettingsView["style"] });
      if (k.startsWith("bars.")) return a.configure({ bars: k === "bars.auto" ? "auto" : (Number(k.slice(5)) as 4 | 8 | 16 | 32) });
      if (k === "autoEq") return a.configure({ autoEq: { ...s.autoEq, enabled: !s.autoEq.enabled } });
      return a.configure({ preparedTransitions: !s.preparedTransitions });
    },
  });

  add({
    id: "autodj.stop",
    label: "Stop Auto DJ",
    group: "Auto DJ",
    description: "Stops Auto DJ (the decks keep playing under manual control). Two-handed only (Mixer + pad). Lighting follows the DJ Integration 'when Auto DJ stops' setting; it never blacks out.",
    params: [],
    behaviour: "press",
    destructive: true,
    padLabel: () => "STOP ADJ",
    availability: (ctx) => (!auto(ctx) ? NO_AUTODJ : auto(ctx)!.getState().status === "OFF" ? "Auto DJ is already off" : null),
    feedback: (ctx) => (auto(ctx) && auto(ctx)!.getState().status !== "OFF" ? lit(RED) : dim(RED, 0.08)),
    press: (ctx) => auto(ctx)?.stop(),
  });

  add({
    id: "djlight.control",
    label: "DJ lighting control",
    group: "DJ lighting",
    description: "DJ lighting integration on / off, DJ triggers on / off, rehearsal (integration lighting in the preview only), the transition lifecycle (amber flashing = queued, pulsing green = running, amber = held, red = cancelled / takeover) and lighting-only transition controls: HOLD, RESUME, RELEASE and FINISH the transition's lighting — the audio transition is never paused, cancelled or finished from here.",
    params: [djlSpec],
    behaviour: "press",
    padLabel: (ctx) => DJL_SHORT[ctx.params.control as DjlCtl] ?? "",
    availability: (ctx) => {
      const d = dj(ctx);
      if (!d) return NO_DJ;
      const c = ctx.params.control as DjlCtl;
      if (c.startsWith("light.") && !d.config().enabled) return "Switch DJ lighting integration on first";
      return null;
    },
    feedback: (ctx) => {
      const d = dj(ctx);
      if (!d) return OFF;
      const cfg = d.config();
      const lc = d.lightingControlState();
      switch (ctx.params.control as DjlCtl) {
        case "enable":
          return cfg.enabled ? lit(VIOLET) : dim(VIOLET, 0.12);
        case "triggers":
          return cfg.enabled && cfg.triggersEnabled ? lit(CYAN) : dim(CYAN, 0.1);
        case "rehearsal":
          return d.isRehearsal() ? lit(AMBER, "pulse") : dim(AMBER, 0.12);
        case "status":
          return cfg.enabled ? lifecycleLed(d.transition().state) : dim(WHITE, 0.05);
        case "light.hold":
          return lc === "hold" ? lit(AMBER) : dim(AMBER, 0.15);
        case "light.resume":
          return lc ? lit(GREEN, "flash") : dim(GREEN, 0.12);
        case "light.release":
          return lc === "release" ? lit(VIOLET) : dim(VIOLET, 0.12);
        case "light.finish":
          return lc === "finish" ? lit(WHITE) : dim(WHITE, 0.12);
      }
      return OFF;
    },
    press: (ctx) => {
      const d = dj(ctx);
      if (!d) return;
      const cfg = d.config();
      switch (ctx.params.control as DjlCtl) {
        case "enable":
          return d.update({ enabled: !cfg.enabled });
        case "triggers":
          return d.update({ triggersEnabled: !cfg.triggersEnabled });
        case "rehearsal":
          return d.setRehearsal(!d.isRehearsal());
        case "status": {
          const t = d.transition();
          return void d.note(t.message || `Transition: ${t.state}`);
        }
        case "light.hold":
          return void d.lightingControl("hold");
        case "light.resume":
          return void d.lightingControl("resume");
        case "light.release":
          return void d.lightingControl("release");
        case "light.finish":
          return void d.lightingControl("finish");
      }
    },
  });

  add({
    id: "djlight.mode",
    label: "Auto DJ lighting mode",
    group: "DJ lighting",
    description: "Choose how lighting follows Auto DJ: off, track preferences, track shows, intelligent (Director), set show or hybrid. Never arms output.",
    params: [modeSpec],
    behaviour: "press",
    padLabel: (ctx) => MODE_SHORT[ctx.params.mode as AutoDjLightingMode] ?? "",
    availability: (ctx) => (dj(ctx) ? null : NO_DJ),
    feedback: (ctx) => {
      const d = dj(ctx);
      if (!d) return OFF;
      const on = d.config().autoDj.mode === ctx.params.mode;
      return on ? lit(d.config().enabled ? AUTODJ : WHITE) : dim(AUTODJ, 0.1);
    },
    press: (ctx) => dj(ctx)?.setAutoDj({ mode: ctx.params.mode as AutoDjLightingMode }),
  });

  add({
    id: "djlight.preset",
    label: "Lighting transition preset",
    group: "DJ lighting",
    description: "The lighting transition preset Auto DJ uses when a transition has no saved lighting of its own.",
    params: [presetSpec],
    behaviour: "press",
    padLabel: (ctx) => (BUILT_IN_TRANSITION_PRESETS.find((p) => p.id === ctx.params.preset)?.name ?? "").toUpperCase().slice(0, 10),
    availability: (ctx) => (dj(ctx) ? null : NO_DJ),
    feedback: (ctx) => {
      const d = dj(ctx);
      if (!d) return OFF;
      return d.config().autoDj.presetId === ctx.params.preset ? lit(VIOLET) : dim(VIOLET, 0.1);
    },
    press: (ctx) => dj(ctx)?.setAutoDj({ presetId: String(ctx.params.preset) }),
  });

  add({
    id: "djlight.focus",
    label: "Deck lighting focus",
    group: "DJ lighting",
    description: "Which deck(s) drive the lighting outside transitions: the master deck, the loudest, a pair, all playing decks, or per-group decks.",
    params: [focusSpec],
    behaviour: "press",
    padLabel: (ctx) => FOCUS_SHORT[ctx.params.focus as (typeof DECK_FOCUS)[number]] ?? "",
    availability: (ctx) => (dj(ctx) ? null : NO_DJ),
    feedback: (ctx) => {
      const d = dj(ctx);
      if (!d) return OFF;
      return d.config().decks.focus === ctx.params.focus ? lit(CYAN) : dim(CYAN, 0.1);
    },
    press: (ctx) => dj(ctx)?.setDecks({ focus: ctx.params.focus as (typeof DECK_FOCUS)[number] }),
  });

  add({
    id: "setlight.track",
    label: "Track lighting (set / Auto DJ)",
    group: "Set lighting",
    description: "Shows the lighting readiness of the playing or upcoming track (green ready, amber partial, red missing / unsupported, dark none). Press LOADS that track's prepared lighting show into the show transport (stopped) — it never starts a deck or a DJ set. Mixer + press loads it into the isolated PREVIEW.",
    params: [whichSpec, targetSpec],
    behaviour: "press",
    padLabel: (ctx) => (ctx.params.which === "next" ? "NEXT LX" : "NOW LX"),
    availability: (ctx) => {
      const d = dj(ctx);
      if (!d) return NO_DJ;
      const a = d.autoDjState();
      const ref = ctx.params.which === "next" ? a.next : a.current;
      return ref ? null : ctx.params.which === "next" ? "No upcoming track in Auto DJ" : "Auto DJ has no current track";
    },
    feedback: (ctx) => {
      const d = dj(ctx);
      if (!d) return OFF;
      const a = d.autoDjState();
      const ref = ctx.params.which === "next" ? a.next : a.current;
      return ref ? readinessLed(d.readiness(ref).state) : dim(WHITE, 0.05);
    },
    press: (ctx) => void dj(ctx)?.loadTrackShow(ctx.params.which === "next" ? "next" : "current", ctx.params.target === "preview" ? "preview" : "live"),
  });
}
