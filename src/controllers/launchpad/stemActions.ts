/**
 * Studio integration adapter, Phase 2B: live stems. Pads call the app's StemPerformance service (the same
 * service behind the deckN.stem.* / stems.swap.* catalogue actions and the Stem Blend panel), so quantising,
 * readiness checks, Auto DJ ownership and atomic swaps behave identically everywhere.
 */
import { STEM_LABELS, STEM_NAMES, STEM_SEND_FX } from "../../core/actions";
import { QUANTIZE_OPTIONS, type Quantize } from "../../core/engine/scheduler";
import { PAIRS, STEM_SOURCES, StemPerformance, gainLevel, levelGain, type DeckPair, type StemOp, type StemSource } from "../../stems/StemPerformance";
import { OFF, SEMANTIC, deckLetterOf, deckParam, deckUnavailable, dim, lit, type ActionContext, type PadActionRegistry, type ParamSpec } from "./registry";
import { EFFECT_COLOURS } from "./performanceActions";
import { faderLed } from "./mixerActions";
import { GAIN_FADER, faderCell } from "../../core/mixer/virtualFader";
import type { LedState } from "./types";

const deckSpec: ParamSpec = { key: "deck", label: "Deck", kind: "deck", default: 0 };
const stemSpec: ParamSpec = { key: "stem", label: "Stem", kind: "choice", choices: [0, 1, 2, 3], labels: Object.fromEntries(STEM_NAMES.map((s, k) => [String(k), STEM_LABELS[s]])), default: 0 };
const QUANTISE_LABELS: Record<string, string> = { default: "Deck / pair setting", ...Object.fromEntries(QUANTIZE_OPTIONS.map((o) => [o.id, o.label])) };
const quantizeSpec: ParamSpec = { key: "quantize", label: "Quantise", kind: "choice", choices: ["default", ...QUANTIZE_OPTIONS.map((o) => o.id)], labels: QUANTISE_LABELS, default: "default" };
const pairSpec: ParamSpec = { key: "pair", label: "Deck pair", kind: "choice", choices: ["ab", "cd"], labels: { ab: "Decks A / B", cd: "Decks C / D" }, default: "ab" };
const sourceSpec: ParamSpec = { key: "source", label: "Source", kind: "choice", choices: STEM_SOURCES, labels: { a: "First deck", b: "Second deck", both: "Both decks", none: "Neither deck" }, default: "a" };
const levelSpec: ParamSpec = { key: "level", label: "Level (0 = silent … 7 = full)", kind: "choice", choices: [0, 1, 2, 3, 4, 5, 6, 7], labels: { "0": "0 · silent", "1": "1 · −30 dB", "2": "2 · −21 dB", "3": "3 · −15 dB", "4": "4 · −10 dB", "5": "5 · −6 dB", "6": "6 · −3 dB", "7": "7 · 0 dB (full)" }, default: 7 };
const sendSpec: ParamSpec = { key: "effect", label: "Stem effect (send)", kind: "choice", choices: STEM_SEND_FX, labels: { echo: "Echo", delay: "Delay", reverb: "Reverb" }, default: "echo" };
const modeSpec: ParamSpec = { key: "mode", label: "Trigger", kind: "choice", choices: ["hold", "latch"], labels: { hold: "Hold", latch: "Latch" }, default: "hold" };

const stemOf = (ctx: ActionContext) => Number(ctx.params.stem ?? 0);
const stemColour = (ctx: ActionContext, k = stemOf(ctx)) => ctx.colours.stems[k] ?? "#ffffff";
const owner = (ctx: ActionContext) => `launchpad:${ctx.source ?? "virtual"}`;
const q = (ctx: ActionContext) => String(ctx.params.quantize ?? "default") as Quantize | "default";
const stems = (ctx: ActionContext) => ctx.host.stems ?? null;

/** Why a deck's stem pads can't act (deck missing/hidden, STEMS unavailable here, Auto DJ). */
function stemDeckUnavailable(ctx: ActionContext, d = deckParam(ctx), needSeparated = true): string | null {
  const svc = stems(ctx);
  if (!svc) return "Live stems aren't available in this build";
  const why = deckUnavailable({ ...ctx, params: { ...ctx.params, deck: d } });
  if (why) return why;
  const r = svc.readiness(d);
  if (r === "unsupported") return `Deck ${deckLetterOf(d)}: STEMS aren't available for this track or on this computer`;
  if (r === "failed") return `Deck ${deckLetterOf(d)}: stem separation failed`;
  if (needSeparated && r !== "ready" && r !== "partial") return `Deck ${deckLetterOf(d)}: stems ${r === "preparing" ? "are being separated" : "aren't prepared"} — Mixer + pad prepares them`;
  return ctx.host.deck(d)?.blocked ?? null;
}

/** Readiness LED common to every stem pad; null = ready (the pad shows its own state). */
function readinessLed(ctx: ActionContext, d = deckParam(ctx), colour = stemColour(ctx)): LedState | null {
  const svc = stems(ctx);
  if (!svc || deckUnavailable({ ...ctx, params: { ...ctx.params, deck: d } })) return OFF;
  const r = svc.readiness(d);
  if (r === "unsupported") return OFF;
  if (r === "failed") return dim(SEMANTIC.warning, 0.25);
  if (r === "not-prepared") return lit("#141414");
  if (r === "preparing") return { colour: dim(colour, 0.35).colour, mode: "pulse" };
  if (ctx.host.deck(d)?.blocked) return dim(SEMANTIC.warning, 0.2);
  return null;
}

const queuedLed = (ctx: ActionContext, key: string): LedState | null => (stems(ctx)?.scheduler.queued(key) ? lit(SEMANTIC.queued, "flash") : null);

function request(ctx: ActionContext, op: StemOp): void {
  stems(ctx)?.request(op, { quantize: q(ctx), source: ctx.source === "hardware" ? "launchpad" : "virtual-launchpad", owner: owner(ctx) });
}

export function registerStemActions(registry: PadActionRegistry): void {
  registry.register({
    id: "stem.mute",
    label: "Stem mute",
    group: "Stems",
    description: "Mutes / unmutes one stem, on the quantise boundary you choose (press again while it flashes amber to cancel). Bright = playing, dim = muted, pulsing = still separating.",
    params: [deckSpec, stemSpec, { key: "mode", label: "Mode", kind: "choice", choices: ["toggle", "mute", "unmute"], labels: { toggle: "Toggle", mute: "Mute", unmute: "Unmute" }, default: "toggle" }, quantizeSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 5)}`,
    availability: (ctx) => stemDeckUnavailable(ctx),
    feedback: (ctx) => {
      const r = readinessLed(ctx);
      if (r) return r;
      const queued = queuedLed(ctx, StemPerformance.keyOf({ op: "mute", deck: deckParam(ctx), stem: stemOf(ctx), mode: "toggle" }));
      if (queued) return queued;
      const st = ctx.host.deck(deckParam(ctx))!;
      return st.stemMuted?.[stemOf(ctx)] ? dim(stemColour(ctx), 0.14) : lit(stemColour(ctx));
    },
    press: (ctx) => request(ctx, { op: "mute", deck: deckParam(ctx), stem: stemOf(ctx), mode: (ctx.params.mode as "toggle" | "mute" | "unmute") ?? "toggle" }),
  });

  registry.register({
    id: "stem.solo",
    label: "Stem solo",
    group: "Stems",
    description: "Solo on/off for one stem (several can be soloed: only soloed stems play). White = soloed.",
    params: [deckSpec, stemSpec, quantizeSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} S·${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 3)}`,
    availability: (ctx) => stemDeckUnavailable(ctx),
    feedback: (ctx) => {
      const r = readinessLed(ctx);
      if (r) return r;
      const queued = queuedLed(ctx, StemPerformance.keyOf({ op: "solo", deck: deckParam(ctx), stem: stemOf(ctx), mode: "toggle" }));
      if (queued) return queued;
      return ctx.host.deck(deckParam(ctx))?.stemSoloed?.[stemOf(ctx)] ? lit("#ffffff") : dim(stemColour(ctx), 0.2);
    },
    press: (ctx) => request(ctx, { op: "solo", deck: deckParam(ctx), stem: stemOf(ctx), mode: "toggle" }),
  });

  registry.register({
    id: "stem.hold",
    label: "Stem isolate (hold)",
    group: "Stems",
    description: "Hold to hear only this stem (hold several for several); let go and the previous mix comes back — including any change made meanwhile. Always immediate.",
    params: [deckSpec, stemSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ◉${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 3)}`,
    availability: (ctx) => stemDeckUnavailable(ctx),
    feedback: (ctx) => readinessLed(ctx) ?? (ctx.host.deck(deckParam(ctx))?.stemHeld?.includes(stemOf(ctx)) ? lit("#ffffff") : dim(stemColour(ctx), 0.3)),
    press: (ctx) => stems(ctx)?.hold(deckParam(ctx), stemOf(ctx), true, owner(ctx)),
    release: (ctx) => stems(ctx)?.hold(deckParam(ctx), stemOf(ctx), false, owner(ctx)),
  });

  registry.register({
    id: "stem.restore",
    label: "Stem restore",
    group: "Stems",
    description: "Puts one stem (or all) back: unmuted, unsoloed, full level. Lit when there is something to restore.",
    params: [deckSpec, { key: "stem", label: "Stem", kind: "choice", choices: ["all", 0, 1, 2, 3], labels: { all: "All stems", ...stemSpec.labels }, default: "all" }, quantizeSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ↺${ctx.params.stem === "all" ? "ALL" : STEM_LABELS[STEM_NAMES[Number(ctx.params.stem)]].slice(0, 3)}`,
    availability: (ctx) => stemDeckUnavailable(ctx, deckParam(ctx), false),
    feedback: (ctx) => {
      const d = deckParam(ctx);
      if (!stems(ctx) || deckUnavailable(ctx)) return OFF;
      const stem = ctx.params.stem === "all" ? null : Number(ctx.params.stem);
      const queued = queuedLed(ctx, StemPerformance.keyOf({ op: "restore", deck: d, stem }));
      if (queued) return queued;
      const v = ctx.host.deck(d)!;
      const ks = stem === null ? [0, 1, 2, 3] : [stem];
      const changed = ks.some((k) => v.stemMuted?.[k] || v.stemSoloed?.[k] || (v.stemGain?.[k] ?? 1) < 0.999) || (stem === null && (v.stemHeld?.length ?? 0) > 0);
      const colour = stem === null ? "#ffffff" : stemColour(ctx, stem);
      return changed ? lit(colour) : dim(colour, 0.08);
    },
    press: (ctx) => request(ctx, { op: "restore", deck: deckParam(ctx), stem: ctx.params.stem === "all" ? null : Number(ctx.params.stem) }),
  });

  registry.register({
    id: "stem.level",
    label: "Stem level",
    group: "Stems",
    description: "Sets a stem's level (Stem Mixer column: bottom pad = silent, top = full). Smoothly ramped; never above full level.",
    params: [deckSpec, stemSpec, levelSpec],
    behaviour: "press",
    padLabel: (ctx) => (Number(ctx.params.level) === 7 ? `${deckLetterOf(deckParam(ctx))} ${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 5)}` : ""),
    availability: (ctx) => stemDeckUnavailable(ctx),
    feedback: (ctx) => {
      const r = readinessLed(ctx);
      if (r) return r;
      const v = ctx.host.deck(deckParam(ctx))!;
      const k = stemOf(ctx);
      // The shared virtual-fader cells (core/mixer/virtualFader.ts), on the stem's nearest dB step.
      const pos = gainLevel(v.stemGain?.[k] ?? 1);
      const me = Number(ctx.params.level);
      const cell = faderCell(GAIN_FADER, GAIN_FADER.positions[pos], me);
      if (cell === "off") return lit("#0a0a0a");
      if (v.stemMuted?.[k] && cell !== "floor" && cell !== "floor-active") return dim(stemColour(ctx), 0.1);
      return faderLed(cell, stemColour(ctx));
    },
    press: (ctx) => request(ctx, { op: "level", deck: deckParam(ctx), stem: stemOf(ctx), gain: levelGain(Number(ctx.params.level)) }),
  });

  registry.register({
    id: "stem.fx",
    label: "Stem effect",
    group: "Stems",
    description: "Echo, delay or reverb on ONE stem: only that stem feeds the effect (the FX unit's stem send). One stem per FX unit at a time (FX1: decks A/C, FX2: B/D). Insert effects (filter, gate, roll, flanger, bitcrusher) can't take a single stem yet.",
    params: [deckSpec, stemSpec, sendSpec, modeSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 3)} ${String(ctx.params.effect).slice(0, 4)}`,
    availability: (ctx) => stemDeckUnavailable(ctx),
    feedback: (ctx) => {
      const r = readinessLed(ctx);
      if (r) return r;
      const colour = EFFECT_COLOURS[ctx.params.effect as "echo"] ?? "#ffffff";
      return ctx.host.feedback(`deck${deckParam(ctx) + 1}.stem.${STEM_NAMES[stemOf(ctx)]}.fx.${ctx.params.effect}`) > 0.5 ? lit(colour) : dim(colour, 0.16);
    },
    press: (ctx) => void ctx.host.dispatch(stemFxAction(ctx), 1),
    release: (ctx) => {
      if (ctx.params.mode !== "latch") ctx.host.dispatch(stemFxAction(ctx), 0);
    },
  });

  registry.register({
    id: "stems.prepare",
    label: "Prepare stems",
    group: "Stems",
    description: "Starts separating this deck's stems now (when it is waiting: Pre-analyse mode, or held back while several decks play). Pulses while separating.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} PREP`,
    availability: (ctx) => stemDeckUnavailable(ctx, deckParam(ctx), false),
    feedback: (ctx) => {
      const svc = stems(ctx);
      if (!svc || deckUnavailable(ctx)) return OFF;
      const r = svc.readiness(deckParam(ctx));
      return r === "preparing" || r === "partial" ? lit("#ffffff", "pulse") : r === "ready" ? dim("#ffffff", 0.08) : r === "not-prepared" ? lit("#ffffff") : OFF;
    },
    press: (ctx) => void stems(ctx)?.prepare(deckParam(ctx)),
  });

  registry.register({
    id: "stems.cancel",
    label: "Cancel queued stem actions",
    group: "Stems",
    description: "Cancels every queued (not yet executed) stem action on this deck. Nothing already playing changes. Amber while something is queued.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ✕Q`,
    availability: (ctx) => (stems(ctx) ? deckUnavailable(ctx, false) : "Live stems aren't available in this build"),
    feedback: (ctx) => {
      const svc = stems(ctx);
      if (!svc || deckUnavailable(ctx, false)) return OFF;
      return svc.scheduler.pending().some((a) => a.type.startsWith("stem") && a.decks.includes(deckParam(ctx))) ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.08);
    },
    press: (ctx) => void stems(ctx)?.cancelDeck(deckParam(ctx)),
  });

  registry.register({
    id: "stems.toggle",
    label: "STEMS on/off",
    group: "Stems",
    description: "Switches the deck's STEMS mix on or off (off = the original track).",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} STEMS`,
    availability: (ctx) => stemDeckUnavailable(ctx, deckParam(ctx), false),
    feedback: (ctx) => {
      if (!stems(ctx) || deckUnavailable(ctx, false)) return OFF;
      return ctx.host.feedback(`deck${deckParam(ctx) + 1}.stems`) > 0.5 ? lit("#ffffff") : dim("#ffffff", 0.1);
    },
    press: (ctx) => void ctx.host.dispatch(`deck${deckParam(ctx) + 1}.stems`, 1),
  });

  // ───────────── pairs: swapping and blends ─────────────
  const pairOf = (ctx: ActionContext) => (ctx.params.pair === "cd" ? "cd" : "ab") as DeckPair;
  const pairUnavailable = (ctx: ActionContext, needSeparated = true) => {
    for (const d of PAIRS[pairOf(ctx)]) {
      const why = stemDeckUnavailable(ctx, d, needSeparated);
      if (why) return why;
    }
    return null;
  };
  const pairReadiness = (ctx: ActionContext, colour: string) => {
    for (const d of PAIRS[pairOf(ctx)]) {
      const r = readinessLed(ctx, d, colour);
      if (r) return r;
    }
    return null;
  };
  const sourceColour = (ctx: ActionContext, s: StemSource): string => {
    const [a, b] = PAIRS[pairOf(ctx)];
    return s === "a" ? ctx.colours.decks[a] : s === "b" ? ctx.colours.decks[b] : s === "both" ? "#ffffff" : SEMANTIC.warning;
  };

  registry.register({
    id: "stem.source",
    label: "Stem source (swap)",
    group: "Stem swap",
    description: "Which deck of the pair supplies this stem: first, second, both (−3 dB each) or neither. Both decks change in the same audio block on the quantise boundary — no gap, no doubling. Bright = current, amber flashing = queued.",
    params: [pairSpec, stemSpec, sourceSpec, { ...quantizeSpec, labels: { ...QUANTISE_LABELS, default: "Pair setting" } }],
    behaviour: "press",
    padLabel: (ctx) => {
      const [a, b] = PAIRS[pairOf(ctx)];
      const s = ctx.params.source as StemSource;
      const who = s === "a" ? deckLetterOf(a) : s === "b" ? deckLetterOf(b) : s === "both" ? "BOTH" : "NONE";
      return `${STEM_LABELS[STEM_NAMES[stemOf(ctx)]].slice(0, 3)}·${who}`;
    },
    availability: (ctx) => pairUnavailable(ctx),
    feedback: (ctx) => {
      const s = ctx.params.source as StemSource;
      const colour = sourceColour(ctx, s);
      const r = pairReadiness(ctx, colour);
      if (r) return r;
      const svc = stems(ctx)!;
      const k = stemOf(ctx);
      if (svc.queuedSourceFor(pairOf(ctx), k) === s) return lit(SEMANTIC.queued, "flash");
      return svc.pairSources(pairOf(ctx))[STEM_NAMES[k]] === s ? lit(colour) : dim(colour, s === "none" ? 0.12 : 0.16);
    },
    press: (ctx) => request(ctx, { op: "source", pair: pairOf(ctx), stem: stemOf(ctx), source: ctx.params.source as StemSource }),
  });

  registry.register({
    id: "stem.blend",
    label: "Stem blend preset",
    group: "Stem swap",
    description: "Applies a stem blend preset to the deck pair (all four stems at once, atomically, on the quantise boundary). Bright = the pair plays exactly this blend now.",
    params: [pairSpec, { key: "preset", label: "Preset", kind: "stemPreset", default: "acapella-blend" }, { ...quantizeSpec, labels: { ...QUANTISE_LABELS, default: "Preset / pair setting" } }],
    behaviour: "press",
    padLabel: (ctx) => stems(ctx)?.preset(String(ctx.params.preset))?.name ?? String(ctx.params.preset),
    availability: (ctx) => {
      if (!stems(ctx)?.preset(String(ctx.params.preset))) return "That preset no longer exists";
      return pairUnavailable(ctx, !stems(ctx)?.preset(String(ctx.params.preset))?.restore);
    },
    feedback: (ctx) => {
      const svc = stems(ctx);
      const p = svc?.preset(String(ctx.params.preset));
      if (!svc || !p) return OFF;
      const colour = p.restore ? "#ffffff" : "#c080ff";
      const r = p.restore ? null : pairReadiness(ctx, colour);
      if (r) return r;
      const queued = queuedLed(ctx, StemPerformance.keyOf({ op: "blend", pair: pairOf(ctx), preset: p.id }));
      if (queued) return queued;
      const now = svc.pairSources(pairOf(ctx));
      const match = STEM_NAMES.every((s) => now[s] === p.sources[s]);
      return match ? lit(colour) : dim(colour, 0.18);
    },
    press: (ctx) => request(ctx, { op: "blend", pair: pairOf(ctx), preset: String(ctx.params.preset) }),
  });

  registry.register({
    id: "stem.pair.quantize",
    label: "Swap quantise",
    group: "Stem swap",
    description: "Sets the deck pair's swap quantise (used by source and blend pads set to “pair setting”). Lit = current.",
    params: [pairSpec, { key: "quantize", label: "Quantise", kind: "choice", choices: QUANTIZE_OPTIONS.map((o) => o.id), labels: Object.fromEntries(QUANTIZE_OPTIONS.map((o) => [o.id, o.label])), default: "1bar" }],
    behaviour: "press",
    padLabel: (ctx) => `Q ${QUANTIZE_OPTIONS.find((o) => o.id === ctx.params.quantize)?.label ?? ctx.params.quantize}`,
    availability: (ctx) => (stems(ctx) ? null : "Live stems aren't available in this build"),
    feedback: (ctx) => (!stems(ctx) ? OFF : stems(ctx)!.getSettings().pairQuantize[pairOf(ctx)] === ctx.params.quantize ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.1)),
    press: (ctx) => stems(ctx)?.updateSettings({ pairQuantize: { ...stems(ctx)!.getSettings().pairQuantize, [pairOf(ctx)]: ctx.params.quantize as Quantize } }),
  });

  registry.register({
    id: "stem.pair.cancel",
    label: "Cancel queued swaps",
    group: "Stem swap",
    description: "Cancels queued stem swaps and blends for the pair. Amber while something is queued.",
    params: [pairSpec],
    behaviour: "press",
    padLabel: () => "✕ QUEUE",
    availability: (ctx) => (stems(ctx) ? null : "Live stems aren't available in this build"),
    feedback: (ctx) => (!stems(ctx) ? OFF : stems(ctx)!.scheduler.queued(`swap:${pairOf(ctx)}`, true) ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.08)),
    press: (ctx) => void stems(ctx)?.cancelPair(pairOf(ctx)),
  });
}

function stemFxAction(ctx: ActionContext): string {
  return `deck${deckParam(ctx) + 1}.stem.${STEM_NAMES[stemOf(ctx)]}.fx.${ctx.params.effect}${ctx.params.mode === "latch" ? ".toggle" : ""}`;
}
