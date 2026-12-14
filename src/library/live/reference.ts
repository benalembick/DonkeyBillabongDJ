/**
 * Reference deck selection. Selecting a reference only changes which track the recommendations are measured against; it never
 * modifies playback. Automatic selection uses the engine's audible contribution (channel fader × crossfader × mute), so a deck that
 * is playing but silent is NOT assumed to be what the audience hears.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { TrackIntelligence } from "../TrackIntelligenceStore";
import type { DeckSnapshot, MeaningfulPlay, Reference, ReferenceMode } from "./types";

const none = (note: string): Reference => ({ deck: null, ref: null, bpm: null, key: null, energy: null, audible: false, basis: "none", note });

export function resolveReference(mode: ReferenceMode, decks: readonly DeckSnapshot[], lookup: (ref: string) => TrackInfo | null, intel: (ref: string) => TrackIntelligence | undefined, m: Pick<MeaningfulPlay, "minAudibleGain">): Reference {
  const build = (d: DeckSnapshot, basis: Reference["basis"], note: string): Reference => {
    const t = d.ref ? lookup(d.ref) : null, rec = d.ref ? intel(d.ref) : undefined;
    return { deck: d.deck, ref: d.ref, bpm: d.bpm ?? t?.bpm ?? null, key: d.key ?? t?.camelot ?? t?.key ?? null, energy: rec?.energy ?? (typeof t?.energy === "number" ? t.energy : null), audible: d.playing && d.outputGain != null && d.outputGain >= m.minAudibleGain, basis, note };
  };
  const label = (i: number) => String.fromCharCode(65 + i);
  if (mode !== "auto") {
    const d = decks.find((x) => x.deck === mode);
    if (!d || !d.ref) return { ...none(`Deck ${label(mode)} has no track loaded`), deck: mode };
    return build(d, "manual", `Deck ${label(mode)} (chosen by you)`);
  }
  const loaded = decks.filter((d) => d.ref);
  if (!loaded.length) return none("No track is loaded on any deck");
  const audible = loaded.filter((d) => d.playing && d.outputGain != null && d.outputGain >= m.minAudibleGain).sort((a, b) => (b.outputGain ?? 0) - (a.outputGain ?? 0) || a.deck - b.deck);
  if (audible.length) return build(audible[0]!, "auto-audible", `Deck ${label(audible[0]!.deck)}: playing and audible${audible.length > 1 ? ` (loudest of ${audible.length})` : ""}`);
  const playing = loaded.filter((d) => d.playing).sort((a, b) => a.deck - b.deck);
  if (playing.length) return build(playing[0]!, "auto-playing-silent", `Deck ${label(playing[0]!.deck)} is playing but not audible (fader, crossfader or mute) — using it anyway; choose a deck if that is wrong`);
  const last = [...loaded].sort((a, b) => b.positionSec - a.positionSec || a.deck - b.deck)[0]!;
  return build(last, "auto-loaded", `No deck is playing — using Deck ${label(last.deck)} (furthest into its track)`);
}

/**
 * A key that changes only when the reference TRACK or a meaningful change of tempo/key happens, so recommendations do not
 * re-rank for every small pitch-fader movement. BPM is bucketed to ~1 %.
 */
export function referenceKey(r: Reference): string {
  const b = r.bpm ? Math.round(Math.log(r.bpm) / Math.log(1.01)) : "-";
  return `${r.deck ?? "-"}|${r.ref ?? "-"}|${b}|${r.key ?? "-"}|${r.energy ?? "-"}`;
}
