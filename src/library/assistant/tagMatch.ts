/** Maps a suggested tag name onto the user's existing taxonomy so the assistant never grows duplicates ("Feel-good", "Feel Good Music"). */
import type { IntelligenceTag, TagCategory } from "../TrackIntelligenceStore";

const NOISE = new Set(["music", "tracks", "track", "songs", "song", "tag", "tunes", "vibes", "vibe"]);
/** Normal form used to compare names: case, punctuation, spacing and trailing filler words are ignored. */
export function tagKey(name: string): string {
  const words = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase().replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
  while (words.length > 1 && NOISE.has(words[words.length - 1])) words.pop();
  return words.join("");
}
export type TagMatch = { kind: "existing"; tag: IntelligenceTag; how: "exact" | "normalised" | "learned" } | { kind: "new"; name: string };

/** `learned` is the user's saved mapping of suggested names to tag ids (from earlier review decisions). */
export function matchTag(category: TagCategory, rawName: string, tags: readonly IntelligenceTag[], learned: Record<string, string> = {}): TagMatch {
  const name = rawName.trim().replace(/\s+/g, " ");
  const inCat = tags.filter((t) => t.category === category), key = tagKey(name);
  const exact = inCat.find((t) => t.name === name);
  if (exact) return { kind: "existing", tag: exact, how: "exact" };
  const mapped = learned[key] ? tags.find((t) => t.id === learned[key] && t.category === category) : undefined;
  if (mapped) return { kind: "existing", tag: mapped, how: "learned" };
  const norm = inCat.find((t) => tagKey(t.name) === key);
  if (norm) return { kind: "existing", tag: norm, how: "normalised" };
  return { kind: "new", name };
}
