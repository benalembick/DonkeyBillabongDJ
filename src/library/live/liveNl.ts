/**
 * Local, deterministic interpretation of common live requests (“something more energetic”, “a familiar sing-along”). It maps a phrase to
 * one quick action plus visible chips, works offline and never calls a provider. Anything not understood is reported, never guessed,
 * and event restrictions are applied by the recommend() gate afterwards, so a phrase can never relax them.
 */
import type { ActionId, ActionParams } from "./types";

export interface LiveInterpretation { action: ActionId | null; paramsPatch: Partial<ActionParams>; chips: string[]; unmatched: string[]; /** recognised but needs an optional AI/query assistant (e.g. “like this”) */ note: string | null }
const DECADE: Record<string, string> = { sixties: "1960s", seventies: "1970s", eighties: "1980s", nineties: "1990s", noughties: "2000s", naughties: "2000s" };
const GENRES: [RegExp, string][] = [[/\bdisco\b/, "Disco"], [/\bpop\b/, "Pop"], [/\brock\b/, "Rock"], [/\bhouse\b/, "House"], [/\bdance\b|\bedm\b/, "Dance & EDM"], [/\bfunk\b/, "Funk"], [/\bsoul\b/, "Soul"], [/\bhip[ -]?hop\b|\brap\b/, "Hip-Hop"], [/\br ?(?:and|&|n) ?b\b/, "R&B"], [/\bcountry\b/, "Country"], [/\breggae\b/, "Reggae"], [/\blatin\b/, "Latin"], [/\bchristmas\b|\bxmas\b/, "Christmas"], [/\bindie\b/, "Indie"]];

export function interpretLive(text: string): LiveInterpretation {
  const s = text.toLowerCase().replace(/[^\p{L}\p{N}&' -]+/gu, " "), chips: string[] = [], patch: Partial<ActionParams> = {};
  let action = null as ActionId | null, note: string | null = null;
  const set = (a: ActionId, chip: string) => { if (!action) { action = a; chips.push(chip); } };
  const dec = /\b(?:(19|20)?(\d0)'?s)\b/.exec(s), word = Object.keys(DECADE).find((w) => s.includes(w));
  if (dec) { const yy = dec[1] ? `${dec[1]}${dec[2]}` : Number(dec[2]) >= 30 ? `19${dec[2]}` : `20${dec[2]}`; patch.decade = `${yy}s`; }
  else if (word) patch.decade = DECADE[word]!;
  const g = GENRES.find(([re]) => re.test(s)); if (g) patch.genre = g[1];
  if (/\b(last|closing|final|finale)\b.*\b(song|track|tune)\b|\balternative closing\b/.test(s)) set("lastSong", "Last song");
  else if (/\bsing[- ]?along\b|\banthem\b/.test(s)) set("singalong", "Sing-along");
  else if (/\b(more energetic|raise|higher energy|pick (?:it )?up|lift|more energy|energise|energize)\b/.test(s)) set("raise", "Raise energy");
  else if (/\b(calm|lower|less energetic|wind down|slow(?:er)? down|chill|bring (?:it )?down)\b/.test(s)) set("lower", "Lower energy");
  else if (/\bwithout dropping\b|\bsame energy\b|\bmaintain\b|\bkeep (?:the )?energy\b/.test(s)) set("maintain", "Maintain energy");
  else if (/\b(floor ?fill|dance ?floor|bangers?)\b/.test(s)) set("floor", "Floor fillers");
  else if (/\b(compatible|mix(?:es|able)? with|mixable|in key|matches? deck|same bpm)\b/.test(s)) set("mixable", "Mixable now");
  else if (/\bsurprise\b|\bsomething different\b|\bmix it up\b/.test(s)) set("surprise", "Surprise me");
  else if (patch.genre && /\b(change|switch|different)\b/.test(s)) set("genre", `Genre: ${patch.genre}`);
  else if (patch.decade && /\b(change|switch|different)\b/.test(s)) set("decade", `Decade: ${patch.decade}`);
  else if (/\bnext stage\b/.test(s)) set("nextStage", "Next stage");
  else if (/\brequests?\b/.test(s)) set("requests", "Requests"); else if (/\bmust[- ]?play\b/.test(s)) set("mustPlay", "Must play"); else if (/\bnot played\b|\bunplayed\b/.test(s)) set("notPlayed", "Not played");
  if (/\bsomething different\b/.test(s) && /\bwithout dropping\b/.test(s)) { action = "maintain"; chips.length = 0; chips.push("Maintain energy", "Different track"); }
  if (!action && patch.decade) set("decade", `Decade: ${patch.decade}`); if (!action && patch.genre) set("genre", `Genre: ${patch.genre}`);
  if (action === "raise" && /\bmuch|a lot|big\b/.test(s)) patch.energyStep = 2;
  if (action === "decade" && patch.decade && !chips.some((c) => c.startsWith("Decade"))) chips.push(`Decade: ${patch.decade}`);
  if (patch.decade && action && action !== "decade") chips.push(`Decade: ${patch.decade}`);
  if (patch.genre && action && action !== "genre") chips.push(`Genre: ${patch.genre}`);
  if (/\bfamiliar\b/.test(s)) chips.push("Familiar (ranking)");
  if (/\bfamily[- ]?(?:approved|friendly|safe)\b/.test(s)) chips.push("Family-approved only is an EVENT setting and is not changed here");
  if (/\b(like this|similar|another song like)\b/.test(s)) { note = "“Like this” opens Related Tracks for the reference track."; if (!action) { action = "mixable"; chips.push("Related to the reference"); } }
  const unmatched = action || note ? [] : [text.trim()].filter(Boolean);
  return { action, paramsPatch: patch, chips, unmatched, note };
}
