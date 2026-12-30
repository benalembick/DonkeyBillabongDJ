/** The watch list on disk, and checking it. It only reports new items: the user decides what to download. */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { applyCheck, checkWatchUrl } from "../../src/media-studio/watch";
import type { Watch, WatchList } from "../../src/media-studio/types";
import type { Providers } from "./providers";

const LIMIT = 30;

export class Watching {
  private watches: Watch[] = [];
  private auto = true;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private file: string, private providers: Providers, private log: (m: string) => void) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as { watches?: Watch[]; auto?: boolean };
      this.watches = Array.isArray(saved.watches) ? saved.watches.slice(0, LIMIT) : [];
      this.auto = saved.auto !== false;
    } catch { /* none yet */ }
  }

  private save(): void {
    try { writeFileSync(this.file, JSON.stringify({ watches: this.watches, auto: this.auto })); } catch (e) { this.log(`Watch list not saved: ${String(e)}`); }
  }

  list(): WatchList { return { watches: this.watches.map(({ seen: _seen, ...w }) => w), auto: this.auto }; }

  async add(raw: string): Promise<WatchList> {
    const { provider, url } = checkWatchUrl(raw);
    if (this.watches.some((w) => w.url === url)) throw new Error("You are already watching that.");
    if (this.watches.length >= LIMIT) throw new Error(`Up to ${LIMIT} sources can be watched.`);
    const { title, entries } = await this.providers.latest(url, 50);
    const watch: Watch = { id: `w_${randomBytes(6).toString("hex")}`, provider, url, title: title || url, addedAt: Date.now(), lastCheckedAt: null, error: null, seen: [], fresh: [] };
    this.watches.push(applyCheck(watch, entries, Date.now()));
    this.save();
    return this.list();
  }

  remove(id: string): WatchList { this.watches = this.watches.filter((w) => w.id !== id); this.save(); return this.list(); }
  setAuto(on: boolean): WatchList { this.auto = on; this.save(); return this.list(); }

  dismiss(id: string, sourceId?: string): WatchList {
    this.watches = this.watches.map((w) => (w.id === id ? { ...w, fresh: sourceId ? w.fresh.filter((e) => e.sourceId !== sourceId) : [] } : w));
    this.save();
    return this.list();
  }

  /** One after another: a long list must not start many processes at once. */
  check(id?: string): Promise<WatchList> {
    const next = this.busy.then(async () => {
      for (const w of this.watches.filter((x) => !id || x.id === id)) await this.checkOne(w.id);
      return this.list();
    });
    this.busy = next.catch(() => undefined);
    return next;
  }

  async checkDue(olderThanMs: number): Promise<void> {
    if (!this.auto) return;
    for (const w of this.watches.filter((x) => Date.now() - (x.lastCheckedAt ?? 0) > olderThanMs)) await this.check(w.id).catch(() => undefined);
  }

  private async checkOne(id: string): Promise<void> {
    const before = this.watches.find((w) => w.id === id);
    if (!before) return;
    try {
      const { entries } = await this.providers.latest(before.url, 50);
      this.watches = this.watches.map((w) => (w.id === id ? applyCheck(w, entries, Date.now()) : w));
    } catch (e) {
      this.watches = this.watches.map((w) => (w.id === id ? { ...w, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) } : w));
    }
    this.save();
  }
}
