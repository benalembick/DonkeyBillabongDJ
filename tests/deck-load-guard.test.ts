import { describe, it, expect } from "vitest";
import { deckLoadVerdict, type DeckLoadContext } from "../src/core/engine/deckLoadGuard";

const ctx = (o: Partial<DeckLoadContext> = {}): DeckLoadContext => ({ playing: false, reservation: "automation", routedGain: 1, autoDj: null, lockPlayingDecks: true, ...o });
const adj = (o: Record<string, unknown> = {}) => ({ status: "OFF" as const, transitionDecks: [] as number[], eventDecks: [] as number[], eventRunning: false, ...o });

describe("deck-load guard (S02-D4)", () => {
  it("allows an idle off-air deck", () => { expect(deckLoadVerdict(0, "manual", ctx()).allow).toBe(true); expect(deckLoadVerdict(2, "manual", ctx({ reservation: "manual" })).allow).toBe(true); });
  it("refuses a playing deck (not overridable)", () => {
    const v = deckLoadVerdict(0, "manual", ctx({ playing: true })); expect(v).toMatchObject({ allow: false, code: "playing", overridable: false });
    expect(deckLoadVerdict(0, "manual", ctx({ playing: true, lockPlayingDecks: false, routedGain: 0 })).allow).toBe(true);
  });
  it("refuses an on-air playing deck even when playing lock is off", () => {
    expect(deckLoadVerdict(0, "manual", ctx({ playing: true, lockPlayingDecks: false, routedGain: 0.8 }))).toMatchObject({ allow: false, code: "on-air" });
  });
  it("refuses both decks of a running transition, never overridable", () => {
    const c = ctx({ autoDj: adj({ status: "TRANSITIONING", transitionDecks: [0, 1] }) });
    expect(deckLoadVerdict(0, "manual", c)).toMatchObject({ allow: false, code: "transition", overridable: false });
    expect(deckLoadVerdict(1, "manual", c)).toMatchObject({ allow: false, code: "transition" });
    expect(deckLoadVerdict(2, "manual", { ...c, reservation: "manual" }).allow).toBe(true);
  });
  it("Auto DJ-owned decks are protected while it runs, overridable by confirmation; C/D (manual) are not", () => {
    const c = ctx({ autoDj: adj({ status: "ACTIVE" }) });
    expect(deckLoadVerdict(0, "manual", c)).toMatchObject({ allow: false, code: "automation-owned", overridable: true });
    expect(deckLoadVerdict(2, "manual", { ...c, reservation: "manual" }).allow).toBe(true);
    expect(deckLoadVerdict(0, "manual", ctx({ autoDj: adj({ status: "PAUSED" }) })).allow).toBe(true);
  });
  it("event-owned decks are protected while the plan runs", () => {
    const c = ctx({ autoDj: adj({ status: "ACTIVE", eventDecks: [0, 1], eventRunning: true }) });
    expect(deckLoadVerdict(0, "manual", c)).toMatchObject({ allow: false, code: "event-owned", overridable: true });
  });
  it("Auto DJ may load its own reserved deck but never a playing or manual-reserved one", () => {
    const c = ctx({ autoDj: adj({ status: "TRANSITIONING", transitionDecks: [0, 1] }) });
    expect(deckLoadVerdict(1, "auto-dj", c).allow).toBe(true);
    expect(deckLoadVerdict(1, "auto-dj", { ...c, playing: true })).toMatchObject({ allow: false, code: "playing" });
    expect(deckLoadVerdict(2, "auto-dj", { ...c, reservation: "manual" })).toMatchObject({ allow: false, code: "reserved-manual" });
  });
  it("an unreadable routing never blocks by itself", () => { expect(deckLoadVerdict(0, "manual", ctx({ routedGain: null })).allow).toBe(true); });
});
