/**
 * MusicBrainz text lookup (optional, off by default). Runs in the main process so the required User-Agent can be set and the
 * 1 request/second limit is enforced in one place. Only an artist and a title are sent — never audio, file paths or anything else.
 */
export interface MbQuery { artist: string; title: string }
export interface MbRecording { score: number; title: string; artist: string; year: number | null; tags: { name: string; count: number }[] }
export type MbResult = { ok: true; recordings: MbRecording[]; artistTags?: { name: string; count: number }[] } | { ok: false; error: string; retryable?: boolean };

const ENDPOINT = "https://musicbrainz.org/ws/2/recording";
const USER_AGENT = "DonkeyBillabongDJ/0.1 (local DJ app; MusicBrainz text lookup)";
const MIN_GAP_MS = 1100;

let chain: Promise<unknown> = Promise.resolve();
let lastAt = 0;
/** Strip Lucene syntax so a title can never alter the structure of the query. */
export const luceneEscape = (s: string) => s.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();

/** A title without bracketed mix text or featuring credits. */
export const baseTitle = (t: string) => luceneEscape(String(t ?? "").replace(/[\[(][^\])]*[\])]/g, " ").replace(/\b(feat|featuring|ft)\b.*$/i, " ")).slice(0, 200);
const artistBase = (recordingEndpoint: string) => recordingEndpoint.replace(/\/recording$/, "/artist");

export function lookup(q: MbQuery, fetchImpl: typeof fetch = fetch, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), base = ENDPOINT): Promise<MbResult> {
  const job = chain.then(async (): Promise<MbResult> => {
    const title = typeof q?.title === "string" ? luceneEscape(q.title).slice(0, 200) : "", artist = typeof q?.artist === "string" ? luceneEscape(q.artist).slice(0, 200) : "";
    if (!title || !artist) return { ok: false, error: "A title and an artist are both needed" };
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15_000);
    const get = async (url: string) => {
      const wait = lastAt + MIN_GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastAt = now();
      return fetchImpl(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: ctl.signal });
    };
    try {
      let res = await get(`${base}?query=${encodeURIComponent(`recording:"${title}" AND artist:"${artist}"`)}&fmt=json&limit=5`);
      if (!res.ok) return { ok: false, error: `MusicBrainz returned HTTP ${res.status}`, retryable: res.status === 429 || res.status === 503 || res.status >= 500 };
      let j = (await res.json()) as { recordings?: { score?: number; title?: string; "first-release-date"?: string; "artist-credit"?: { name?: string }[]; tags?: { name?: string; count?: number }[] }[] };
      // Nothing found: DJ titles carry mix text ("(Extended Mix)", "feat. X") that MusicBrainz rarely has. Retry on the base title.
      const base0 = baseTitle(q.title);
      if (!(j.recordings ?? []).length && base0 && base0 !== title) {
        res = await get(`${base}?query=${encodeURIComponent(`recording:"${base0}" AND artist:"${artist}"`)}&fmt=json&limit=5`);
        if (res.ok) j = (await res.json()) as typeof j;
      }
      const recordings: MbRecording[] = (j.recordings ?? []).slice(0, 5).map((r) => {
        const y = /^(\d{4})/.exec(r["first-release-date"] ?? "");
        return {
          score: Number(r.score) || 0, title: String(r.title ?? ""), artist: (r["artist-credit"] ?? []).map((a) => a.name ?? "").join(" ").trim(),
          year: y ? Number(y[1]) : null, tags: (r.tags ?? []).filter((t) => t.name).map((t) => ({ name: String(t.name), count: Number(t.count) || 0 })),
        };
      });
      // The matched recording has no tags: fall back to the artist's own genre tags (broader, so used with lower confidence).
      let artistTags: { name: string; count: number }[] | undefined;
      if (recordings.length && !recordings.some((r) => r.tags.length)) {
        const ar = await get(`${artistBase(base)}?query=${encodeURIComponent(`artist:"${artist}"`)}&fmt=json&limit=3`);
        if (ar.ok) {
          const aj = (await ar.json()) as { artists?: { score?: number; name?: string; tags?: { name?: string; count?: number }[]; genres?: { name?: string; count?: number }[] }[] };
          const a = (aj.artists ?? []).find((x) => (Number(x.score) || 0) >= 95 && String(x.name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === artist.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
          const t = [...(a?.genres ?? []), ...(a?.tags ?? [])].filter((x) => x.name).map((x) => ({ name: String(x.name), count: Number(x.count) || 0 }));
          if (t.length) artistTags = t;
        }
      }
      return { ok: true, recordings, ...(artistTags ? { artistTags } : {}) };
    } catch (e) {
      const aborted = e instanceof Error && e.name === "AbortError";
      return { ok: false, error: aborted ? "MusicBrainz request timed out" : "Could not reach MusicBrainz", retryable: true };
    } finally { clearTimeout(timer); }
  });
  chain = job.catch(() => undefined);
  return job;
}
