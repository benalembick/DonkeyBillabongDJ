/**
 * Shared deck-load guard (S02-D4, delivered with the Mini DJ quick-load). Pure: the engine feeds it a snapshot and acts on the verdict.
 *
 * Protected from MANUAL loads: a playing deck, a deck that is on air (audibly routed), the two decks of an Auto DJ transition, a deck Auto DJ owns
 * while it is running, and a deck in a running event plan. Auto DJ ("auto-dj" source) is the authorised automation: it may only load its own
 * reserved incoming deck and never a deck that is playing or on air. The operator can confirm past the soft cases (automation/event ownership),
 * never past "transition" (the transition would break).
 */
import { ON_AIR_GAIN } from "./audibility";

export type LoadSource = "manual" | "auto-dj";
export type LoadRefusal = "playing" | "on-air" | "transition" | "automation-owned" | "event-owned" | "reserved-manual";
export interface DeckLoadContext {
  /** Engine facts for the deck. */
  playing: boolean;
  reservation: "automation" | "manual";
  /** DJEngine.channelRouting(deck).outputGain × master gain, or null when unreadable. */
  routedGain: number | null;
  /** Auto DJ facts. */
  autoDj: { status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING"; transitionDecks: number[]; eventDecks: number[]; eventRunning: boolean } | null;
  lockPlayingDecks: boolean;
}
export type DeckLoadVerdict = { allow: true } | { allow: false; code: LoadRefusal; reason: string; overridable: boolean };

const letter = (d: number) => "ABCD"[d] ?? String(d + 1);

export function deckLoadVerdict(deck: number, source: LoadSource, c: DeckLoadContext): DeckLoadVerdict {
  const deny = (code: LoadRefusal, reason: string, overridable: boolean): DeckLoadVerdict => ({ allow: false, code, reason, overridable });
  if (source === "auto-dj") {
    if (c.reservation === "manual") return deny("reserved-manual", `Deck ${letter(deck)} is reserved for manual control.`, false);
    if (c.playing) return deny("playing", `Deck ${letter(deck)} is playing.`, false);
    return { allow: true };
  }
  if (c.lockPlayingDecks && c.playing) return deny("playing", `Deck ${letter(deck)} is playing — pause it before loading a new track.`, false);
  const a = c.autoDj;
  if (a && a.status === "TRANSITIONING" && a.transitionDecks.includes(deck)) return deny("transition", `Deck ${letter(deck)} is part of the Auto DJ transition in progress.`, false);
  if (c.routedGain !== null && c.playing && c.routedGain > ON_AIR_GAIN) return deny("on-air", `Deck ${letter(deck)} is on air.`, false);
  if (a && a.eventRunning && a.eventDecks.includes(deck)) return deny("event-owned", `Deck ${letter(deck)} belongs to the running event plan.`, true);
  if (a && (a.status === "ACTIVE" || a.status === "TRANSITIONING") && c.reservation === "automation") return deny("automation-owned", `Deck ${letter(deck)} is being driven by Auto DJ.`, true);
  return { allow: true };
}
