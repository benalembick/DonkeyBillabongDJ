import { describe, expect, it, vi } from "vitest";
import { enrichDrafts, matching, sameArtist, sameTitle, type MbRecording } from "../src/library/assistant/enrich";
import { lookup, luceneEscape } from "../electron/ai/musicbrainz";
import type { Evidence } from "../src/library/assistant/classify";
import type { AssistantField } from "../src/library/assistant/types";

const ev = (title: string, artist: string): Evidence => ({ ref: "r", title, artist, album: "", year: null, genre: null, bpm: null, key: null, energyEstimate: null, analysisConfidence: null, durationSec: null });
const rec = (o: Partial<MbRecording> = {}): MbRecording => ({ score: 100, title: "Dancing Queen", artist: "ABBA", year: 1976, tags: [{ name: "disco", count: 6 }, { name: "pop", count: 2 }], ...o });
const F = new Set<AssistantField>(["genre", "year"]);

describe("MusicBrainz matching", () => {
  it("matches the same song through noise but not a different version", () => {
    expect(sameTitle("Dancing Queen (2001 Remaster)", "Dancing Queen")).toBe(true);
    expect(sameTitle("Dancing Queen (Live)", "Dancing Queen")).toBe(false);
    expect(sameTitle("Titanium (Remix)", "Titanium")).toBe(false);
    expect(sameArtist("ABBA", "Abba")).toBe(true);
    expect(sameArtist("The Weeknd", "Weeknd")).toBe(true);
    expect(sameArtist("David Guetta feat. Sia", "David Guetta")).toBe(true);
    expect(sameArtist("Queen", "Queens of the Stone Age")).toBe(false);
  });
  it("drops low-score and mismatching results", () => {
    expect(matching(ev("Dancing Queen", "ABBA"), [rec({ score: 70 }), rec({ title: "Take a Chance on Me" }), rec({ artist: "Someone Else" })])).toHaveLength(0);
  });
  it("suggests a mapped genre and the earliest year, never a raw tag", () => {
    const d = enrichDrafts(ev("Dancing Queen", "ABBA"), [rec(), rec({ year: 1977 })], F);
    expect(d.find((x) => x.field === "genre")?.suggested).toBe("Disco");
    expect(d.find((x) => x.field === "year")?.suggested).toBe(1976);
    expect(d.every((x) => x.source === "enrichment" && !x.deterministic)).toBe(true);
  });
  it("offers nothing when tags are unmappable, and respects the wanted fields", () => {
    expect(enrichDrafts(ev("Dancing Queen", "ABBA"), [rec({ tags: [{ name: "seen live", count: 3 }] })], new Set<AssistantField>(["genre"]))).toHaveLength(0);
    expect(enrichDrafts(ev("Dancing Queen", "ABBA"), [rec()], new Set<AssistantField>(["year"])).map((x) => x.field)).toEqual(["year"]);
    expect(enrichDrafts(ev("Dancing Queen", "ABBA"), [rec({ year: 1850 })], new Set<AssistantField>(["year"]))).toHaveLength(0);
  });
  it("marks split tags as limited evidence", () => {
    const d = enrichDrafts(ev("X", "Y"), [rec({ title: "X", artist: "Y", tags: [{ name: "rock", count: 4 }, { name: "pop", count: 4 }] })], F);
    expect(d.find((x) => x.field === "genre")?.strength).toBe("limited");
  });
});

describe("MusicBrainz client (main process)", () => {
  const body = { recordings: [{ score: 100, title: "Dancing Queen", "first-release-date": "1976-08-15", "artist-credit": [{ name: "ABBA" }], tags: [{ name: "disco", count: 5 }] }] };
  const run = (fetchImpl: typeof fetch, q = { artist: "ABBA", title: "Dancing Queen" }) => { let t = 1_000_000; return lookup(q, fetchImpl, () => t, async (ms) => { t += ms; }, "https://mb.test/ws/2/recording"); };
  it("sends only artist and title, with a User-Agent, and parses the reply", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(body)));
    const r = await run(f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, recordings: [{ score: 100, title: "Dancing Queen", artist: "ABBA", year: 1976, tags: [{ name: "disco", count: 5 }] }] });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(decodeURIComponent(url)).toContain('recording:"Dancing Queen" AND artist:"ABBA"');
    expect((init.headers as Record<string, string>)["user-agent"]).toMatch(/DonkeyBillabongDJ/);
  });
  it("cannot be steered by query syntax in a title", () => { expect(luceneEscape('A" OR artist:* (x)')).not.toMatch(/["():*]/); });
  it("reports HTTP errors and network failures as retryable where appropriate", async () => {
    expect(await run((async () => new Response("", { status: 503 })) as unknown as typeof fetch)).toMatchObject({ ok: false, retryable: true });
    expect(await run((async () => { throw new Error("down"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, retryable: true });
    expect(await run((async () => new Response("", { status: 400 })) as unknown as typeof fetch)).toMatchObject({ ok: false, retryable: false });
  });
  it("refuses an empty title or artist without a request", async () => {
    const f = vi.fn();
    expect(await run(f as unknown as typeof fetch, { artist: "", title: "x" })).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });
  it("spaces requests at least a second apart", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(body))); let t = 5_000_000; const waits: number[] = [];
    const go = () => lookup({ artist: "ABBA", title: "Dancing Queen" }, f as unknown as typeof fetch, () => t, async (ms) => { waits.push(ms); t += ms; }, "https://mb.test/x");
    await Promise.all([go(), go(), go()]);
    expect(waits.length).toBeGreaterThanOrEqual(2); expect(waits.every((w) => w >= 1000)).toBe(true);
  });
});

describe("MusicBrainz fallbacks", () => {
  it("uses the base recording for a different mix, with limited strength", () => {
    const d = enrichDrafts(ev("Dancing Queen (Extended Mix)", "ABBA"), [rec()], new Set<AssistantField>(["genre"]));
    expect(d[0]?.suggested).toBe("Disco");
    expect(d[0]?.strength).toBe("limited");
  });
  it("falls back to artist tags only when the recording has none", () => {
    const f = new Set<AssistantField>(["genre"]);
    const d = enrichDrafts(ev("Dancing Queen", "ABBA"), [rec({ tags: [] })], f, undefined, [{ name: "disco", count: 4 }]);
    expect(d[0]?.suggested).toBe("Disco");
    expect(d[0]?.strength).toBe("limited");
    expect(enrichDrafts(ev("Dancing Queen", "ABBA"), [rec({ tags: [] })], f)).toHaveLength(0);
  });
  it("retries on the base title, then asks for artist tags when the recording is untagged", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: string) => {
      urls.push(u);
      const body = u.includes("/artist?") ? { artists: [{ score: 100, name: "ABBA", tags: [{ name: "disco", count: 5 }] }] }
        : urls.length === 1 ? { recordings: [] } : { recordings: [{ score: 100, title: "Dancing Queen", "artist-credit": [{ name: "ABBA" }], tags: [] }] };
      return { ok: true, status: 200, json: async () => body } as Response;
    });
    const r = await lookup({ artist: "ABBA", title: "Dancing Queen (Extended Mix)" }, f as unknown as typeof fetch, () => 1e9 + urls.length * 5000, async () => {}, "https://x/ws/2/recording");
    expect(urls).toHaveLength(3);
    expect(r.ok && r.artistTags?.[0]?.name).toBe("disco");
  });
});
