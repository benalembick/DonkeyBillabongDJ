/** Watched channels and playlists: which links may be watched, and what is new since last time. Pure. Nothing is ever downloaded from here. */
import { checkUrl, providerForHost } from "./policy";
import type { CollectionEntry, ProviderId, Watch } from "./types";

export function checkWatchUrl(raw: string): { provider: ProviderId; url: string } {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { throw new Error("That isn't a valid link."); }
  const channel = /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/.exec(u.pathname);
  if (u.protocol === "https:" && !u.username && !u.password && !u.port && providerForHost(u.hostname) === "youtube" && channel) {
    return { provider: "youtube", url: `https://www.youtube.com${channel[0]}/videos` };
  }
  const checked = checkUrl(raw);
  if (!checked.isCollection) throw new Error("Watch a YouTube channel or playlist, a SoundCloud set, or a Bandcamp album.");
  return { provider: checked.provider, url: checked.url };
}

/** Adds what hasn't been seen before to the watch's "new" list. The first look only records what is already there. */
export function applyCheck(watch: Watch, entries: CollectionEntry[], now: number): Watch {
  const seen = new Set(watch.seen);
  const added = entries.filter((e) => e.eligible && e.sourceId && !seen.has(e.sourceId));
  const first = watch.lastCheckedAt === null;
  return {
    ...watch,
    lastCheckedAt: now,
    error: null,
    seen: [...added.map((e) => e.sourceId), ...watch.seen].slice(0, 1000),
    fresh: first ? [] : [...added, ...watch.fresh].slice(0, 100),
  };
}
