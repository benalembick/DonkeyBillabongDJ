/**
 * Studio integration adapter: DJ decks, controller navigation and generic application commands.
 *
 * Every deck action dispatches the SAME command-bus actions the DDJ-SB, keyboard and on-screen decks
 * use (deck1.hotcue.3, deck2.beatloop.4, deck1.play…), so hot cue creation, quantise/preview
 * behaviour, cue sources (suggested / embedded) and persistence are exactly the existing ones.
 */
import { BEATLOOP_SIZES, HOTCUE_COUNT, actionCatalog } from "../../core/actions";
import { OFF, SEMANTIC, deckLetterOf, deckParam, deckUnavailable, dim, lit, type ActionContext, type PadActionRegistry, type ParamSpec } from "./registry";
import { scaleHex } from "./palette";

const deckSpec: ParamSpec = { key: "deck", label: "Deck", kind: "deck", default: 0 };
const slotSpec: ParamSpec = { key: "slot", label: "Hot cue", kind: "hotcue", default: 1 };
/** Loop lengths a Launchpad pad can start: exactly the engine's auto-loop sizes (never substituted). */
export const PAD_LOOP_BEATS: readonly number[] = BEATLOOP_SIZES.map(Number);
const beatsSpec: ParamSpec = { key: "beats", label: "Loop length (beats)", kind: "beats", choices: PAD_LOOP_BEATS, default: 1 };

export function beatsLabel(beats: number): string {
  if (beats >= 1) return String(beats);
  const den = Math.round(1 / beats);
  return `1/${den}`;
}

const deckColour = (ctx: ActionContext) => ctx.colours.decks[deckParam(ctx)] ?? "#ffffff";
const bus = (ctx: ActionContext, suffix: string) => `deck${deckParam(ctx) + 1}.${suffix}`;

export function registerDjActions(registry: PadActionRegistry): void {
  registry.register({
    id: "deck.hotcue",
    label: "Hot cue",
    group: "Deck",
    description: "Press a set hot cue to jump to it (hold on a paused deck to preview); press an empty one to set it at the playhead.",
    params: [deckSpec, slotSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} CUE ${ctx.params.slot}`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      const slot = Number(ctx.params.slot) - 1;
      const set = ctx.host.deck(deckParam(ctx))?.hotcues[slot] != null;
      const colour = ctx.colours.hotcues[slot] ?? deckColour(ctx);
      return set ? lit(colour) : dim(deckColour(ctx));
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, `hotcue.${ctx.params.slot}`), 1),
    release: (ctx) => void ctx.host.dispatch(bus(ctx, `hotcue.${ctx.params.slot}`), 0),
  });

  registry.register({
    id: "deck.hotcue.delete",
    label: "Delete hot cue",
    group: "Deck",
    description: "Clears a hot cue (modifier only, so it can't happen by accident).",
    params: [deckSpec, slotSpec],
    behaviour: "press",
    destructive: true,
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} DEL ${ctx.params.slot}`,
    availability: (ctx) => {
      const why = deckUnavailable(ctx);
      if (why) return why;
      return ctx.host.deck(deckParam(ctx))?.hotcues[Number(ctx.params.slot) - 1] == null ? `Hot cue ${ctx.params.slot} is empty` : null;
    },
    feedback: (ctx) => (deckUnavailable(ctx) ? OFF : lit(SEMANTIC.warning)),
    press: (ctx) => void ctx.host.dispatch(bus(ctx, `hotcue.${ctx.params.slot}.clear`), 1),
  });

  registry.register({
    id: "deck.beatloop",
    label: "Beat loop",
    group: "Deck",
    description: "Starts a loop of this length on the beat grid; press the lit (active) length again to exit the loop.",
    params: [deckSpec, beatsSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ${beatsLabel(Number(ctx.params.beats))}`,
    availability: (ctx) => {
      const beats = Number(ctx.params.beats);
      if (!PAD_LOOP_BEATS.includes(beats)) return `${beats}-beat loops aren't supported`;
      return deckUnavailable(ctx);
    },
    feedback: (ctx) => {
      if (deckUnavailable(ctx) || !PAD_LOOP_BEATS.includes(Number(ctx.params.beats))) return OFF;
      const loop = ctx.host.deck(deckParam(ctx))?.loop;
      if (loop?.active && loop.beats === Number(ctx.params.beats)) return lit(SEMANTIC.playing);
      return dim(deckColour(ctx), 0.2);
    },
    press: (ctx) => {
      const key = BEATLOOP_SIZES.find((s) => Number(s) === Number(ctx.params.beats));
      if (key) ctx.host.dispatch(bus(ctx, `beatloop.${key}`), 1);
    },
  });

  registry.register({
    id: "deck.loop.exit",
    label: "Loop exit",
    group: "Deck",
    description: "Leaves the active loop. Does nothing when no loop is playing (it never re-enters a loop).",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} EXIT`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      return ctx.host.deck(deckParam(ctx))?.loop?.active ? lit(SEMANTIC.playing) : dim(deckColour(ctx));
    },
    press: (ctx) => {
      if (ctx.host.deck(deckParam(ctx))?.loop?.active) ctx.host.dispatch(bus(ctx, "loop.exit"), 1);
    },
  });

  registry.register({
    id: "deck.play",
    label: "Play / pause",
    group: "Deck",
    description: "Play or pause the deck.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} ▶❚❚`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      return ctx.host.deck(deckParam(ctx))?.playing ? lit(SEMANTIC.playing) : dim(deckColour(ctx), 0.3);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "play"), 1),
  });

  registry.register({
    id: "deck.cue",
    label: "Cue",
    group: "Deck",
    description: "CDJ-style CUE: return to / set the cue point, hold on the cue point to preview.",
    params: [deckSpec],
    behaviour: "momentary",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} CUE`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      return ctx.host.deck(deckParam(ctx))?.cueLamp ? lit(SEMANTIC.queued) : dim(SEMANTIC.queued, 0.12);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "cue"), 1),
    release: (ctx) => void ctx.host.dispatch(bus(ctx, "cue"), 0),
  });

  registry.register({
    id: "deck.sync",
    label: "Sync",
    group: "Deck",
    description: "Beat sync on/off.",
    params: [deckSpec],
    behaviour: "press",
    padLabel: (ctx) => `${deckLetterOf(deckParam(ctx))} SYNC`,
    availability: (ctx) => deckUnavailable(ctx),
    feedback: (ctx) => {
      if (deckUnavailable(ctx)) return OFF;
      return ctx.host.deck(deckParam(ctx))?.sync ? lit(deckColour(ctx)) : dim(deckColour(ctx), 0.2);
    },
    press: (ctx) => void ctx.host.dispatch(bus(ctx, "sync"), 1),
  });

  // ───────────── reserved (planned, never executes) ─────────────
  registry.register({
    id: "reserved",
    label: "Reserved (planned)",
    group: "Planned",
    description: "Kept free for a planned feature. Inactive until remapped to a supported action.",
    params: [{ key: "feature", label: "Planned feature", kind: "text", default: "" }],
    behaviour: "press",
    planned: "a later phase",
    padLabel: () => "",
    availability: (ctx) => `Reserved for Phase 2${ctx.params.feature ? `: ${ctx.params.feature}` : ""} — not available yet`,
    feedback: () => OFF,
    press: () => undefined,
  });

  // ───────────── controller navigation ─────────────
  registry.register({
    id: "controller.profile.selector",
    label: "Profile selector",
    group: "Controller",
    description: "Shows every profile on the grid (one row each); press a row to switch. Press again to close.",
    params: [],
    behaviour: "press",
    padLabel: () => "PROFILES",
    availability: (ctx) => (ctx.nav.locked ? "The profile is locked (Settings → Launchpad)" : null),
    feedback: (ctx) => (ctx.nav.selectorOpen ? lit(SEMANTIC.navActive) : ctx.nav.locked ? dim(SEMANTIC.warning, 0.25) : lit(SEMANTIC.navIdle)),
    press: (ctx) => ctx.nav.toggleSelector(),
  });

  registry.register({
    id: "controller.profile.select",
    label: "Select profile",
    group: "Controller",
    description: "Switches straight to one profile.",
    params: [{ key: "profile", label: "Profile", kind: "profile", default: "dj-performance" }],
    behaviour: "press",
    padLabel: (ctx) => ctx.nav.profiles.find((p) => p.id === ctx.params.profile)?.name ?? "PROFILE",
    availability: (ctx) => {
      if (!ctx.nav.profiles.some((p) => p.id === ctx.params.profile)) return "That profile no longer exists";
      return ctx.nav.locked && ctx.nav.profileId !== ctx.params.profile ? "The profile is locked (Settings → Launchpad)" : null;
    },
    feedback: (ctx) => {
      const p = ctx.nav.profiles.find((x) => x.id === ctx.params.profile);
      if (!p) return OFF;
      return p.id === ctx.nav.profileId ? lit(p.colour) : dim(p.colour, 0.18);
    },
    press: (ctx) => void ctx.nav.selectProfile(String(ctx.params.profile)),
  });

  for (const [dir, name] of [[1, "next"], [-1, "previous"]] as const) {
    registry.register({
      id: `controller.profile.${name}`,
      label: `${name === "next" ? "Next" : "Previous"} profile`,
      group: "Controller",
      description: `Switches to the ${name} profile.`,
      params: [],
      behaviour: "press",
      padLabel: () => (dir > 0 ? "PROF ▶" : "◀ PROF"),
      availability: (ctx) => (ctx.nav.locked ? "The profile is locked (Settings → Launchpad)" : ctx.nav.profiles.length < 2 ? "Only one profile" : null),
      feedback: (ctx) => (ctx.nav.locked || ctx.nav.profiles.length < 2 ? OFF : lit(SEMANTIC.navIdle)),
      press: (ctx) => void ctx.nav.stepProfile(dir),
    });
    registry.register({
      id: `controller.bank.${name}`,
      label: `${name === "next" ? "Next" : "Previous"} bank`,
      group: "Controller",
      description: `Shows the ${name} page (bank) of the current profile.`,
      params: [],
      behaviour: "press",
      padLabel: () => (dir > 0 ? "BANK ▼" : "BANK ▲"),
      availability: (ctx) => {
        const to = ctx.nav.bank + dir;
        return to < 0 || to >= ctx.nav.bankCount ? (ctx.nav.bankCount < 2 ? "This profile has one bank" : `No ${name} bank`) : null;
      },
      feedback: (ctx) => {
        const to = ctx.nav.bank + dir;
        return to < 0 || to >= ctx.nav.bankCount ? OFF : lit(SEMANTIC.navIdle);
      },
      press: (ctx) => void ctx.nav.stepBank(dir),
    });
  }

  registry.register({
    id: "controller.reset",
    label: "Reset Launchpad",
    group: "Controller",
    description: "Gets the Launchpad itself back to a known state: closes the profile selector, drops the modifier latch, lets go of held pads, puts every profile back on its first bank and returns to the DJ Performance profile. Audio, decks, mixer and lights are not touched.",
    params: [],
    behaviour: "press",
    padLabel: () => "RESET",
    availability: () => null,
    feedback: () => lit(SEMANTIC.warning),
    press: (ctx) => void ctx.nav.reset(),
  });

  registry.register({
    id: "controller.diagnostics",
    label: "Hardware diagnostics",
    group: "Controller",
    description: "Enters the Hardware Diagnostics profile (no performance actions run there).",
    params: [],
    behaviour: "press",
    padLabel: () => "DIAG",
    availability: () => null,
    feedback: () => lit(SEMANTIC.navIdle),
    press: (ctx) => ctx.nav.enterDiagnostics(),
  });

  // ───────────── any application button action ─────────────
  registry.register({
    id: "app.command",
    label: "Application action",
    group: "Application",
    description: "Any button action from the application's action catalogue (the same list controller mappings and keyboard shortcuts use).",
    params: [{ key: "command", label: "Action", kind: "command", default: "deck1.keylock" }],
    behaviour: "momentary",
    padLabel: (ctx) => actionCatalog().get(String(ctx.params.command))?.label ?? String(ctx.params.command),
    availability: (ctx) => {
      const meta = actionCatalog().get(String(ctx.params.command));
      if (!meta || meta.valueType !== "button") return "Not a button action";
      if (!meta.implemented) return `"${meta.label}" isn't implemented yet`;
      if (!ctx.host.hasAction(meta.id)) return `"${meta.label}" isn't available`;
      const dm = /^(?:deck|mixer\.channel|browser\.load\.deck)(\d+)/.exec(meta.id);
      if (dm && !ctx.host.deckInWorkspace(Number(dm[1]) - 1)) return `Deck ${deckLetterOf(Number(dm[1]) - 1)} is hidden in 2 DECK mode`;
      return null;
    },
    feedback: (ctx) => {
      const colour = ctx.colour ?? "#ffffff";
      return ctx.host.feedback(String(ctx.params.command)) > 0.5 ? lit(colour) : lit(scaleHex(colour, 0.12));
    },
    press: (ctx) => void ctx.host.dispatch(String(ctx.params.command), 1),
    release: (ctx) => void ctx.host.dispatch(String(ctx.params.command), 0),
  });
}

/** Application actions the generic "Application action" may target: implemented button actions. */
export function commandChoices(): string[] {
  return [...actionCatalog().values()].filter((a) => a.valueType === "button" && a.implemented && !a.id.startsWith("modifier.")).map((a) => a.id);
}

export { HOTCUE_COUNT };
