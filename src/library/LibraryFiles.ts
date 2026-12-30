/**
 * The "home music folder" setting and the actions on where library files live. Anything that changes a
 * library track's path updates the database and every saved reference, then reloads the app window so
 * nothing in memory still holds the old path.
 */
import type { TrackInfo } from "../core/engine/types";
import type { AudioFileRef, LibraryFileOps } from "../platform";
import { contentTrackId } from "../preparation/types";
import { isInside, matchMissing, replaceRefsInText, type Relink } from "./fileLocations";

export type OnAdd = "off" | "copy" | "move";
export interface HomeSettings { folder: string | null; onAdd: OnAdd; byArtist: boolean }

interface Deps {
  ops: LibraryFileOps | null;
  tracks: () => readonly TrackInfo[];
  has: (ref: string) => boolean;
  /** Size and content id recorded for a track when it was analysed. */
  known: (ref: string) => { size: number | null; contentId: string | null };
  readAudio: (ref: string) => Promise<ArrayBuffer>;
  /** Why files can't be moved right now (something playing, analysis running), or null. */
  blocked: () => string | null;
  flush: () => Promise<unknown>;
  reload: () => void;
  warn: (message: string) => void;
  storage: Storage | null;
}

const KEY = "dbdj.library.home";

export class LibraryFiles {
  constructor(private d: Deps) {}

  get available(): boolean { return !!this.d.ops; }

  settings(): HomeSettings {
    try {
      const s = JSON.parse(this.d.storage?.getItem(KEY) ?? "{}") as Partial<HomeSettings>;
      return { folder: typeof s.folder === "string" && s.folder ? s.folder : null, onAdd: s.onAdd === "copy" || s.onAdd === "move" ? s.onAdd : "off", byArtist: s.byArtist === true };
    } catch {
      return { folder: null, onAdd: "off", byArtist: false };
    }
  }
  save(patch: Partial<HomeSettings>): HomeSettings {
    const next = { ...this.settings(), ...patch };
    this.d.storage?.setItem(KEY, JSON.stringify(next));
    return next;
  }
  pickFolder(): Promise<string | null> { return this.d.ops ? this.d.ops.pickFolder() : Promise.resolve(null); }

  async missing(): Promise<string[]> {
    if (!this.d.ops) return [];
    const refs = this.d.tracks().filter((t) => t.source === "local").map((t) => t.ref);
    const found = await this.d.ops.exists(refs);
    return refs.filter((_, i) => !found[i]);
  }

  /** Look for missing tracks' files under a folder. Nothing changes until `relink`. */
  async search(refs: string[], folder: string): Promise<Relink[]> {
    if (!this.d.ops) return [];
    const found = await this.d.ops.scan(folder);
    return matchMissing(refs.map((ref) => ({ ref, ...this.d.known(ref) })), found, async (p) => contentTrackId(await this.d.readAudio(p)));
  }
  async pickFile(): Promise<string | null> { return this.d.ops ? this.d.ops.pickFile() : null; }

  async relink(links: Relink[]): Promise<void> {
    await this.ready();
    await this.d.ops!.relink(links.map(({ from, to }) => ({ from, to })));
    this.finish(new Map(links.map((l) => [l.from, l.to])));
  }

  /** Move or copy library tracks' files into the home folder. Returns problems; reloads if anything moved. */
  async tidy(refs: string[], mode: "copy" | "move", report: (summary: string) => void): Promise<void> {
    await this.ready();
    const { folder, byArtist } = this.settings();
    if (!folder) throw new Error("Choose a home music folder first.");
    const artist = new Map(this.d.tracks().map((t) => [t.ref, t.artist]));
    const items = refs.filter((ref) => !isInside(ref, folder)).map((from) => ({ from, ...(byArtist ? { subfolder: artist.get(from) || "Unknown Artist" } : {}) }));
    if (!items.length) throw new Error("Those files are already in the home folder.");
    const results = await this.d.ops!.transfer(items, folder, mode, true);
    const done = results.filter((r) => r.to && r.to !== r.from);
    const problems = results.flatMap((r) => (r.error ? [`${r.from}: ${r.error}`] : r.warning ? [`${r.from}: ${r.warning}`] : []));
    report(`${mode === "move" ? "Moved" : "Copied"} ${done.length} of ${items.length} file${items.length === 1 ? "" : "s"}.${problems.length ? `\n\n${problems.slice(0, 10).join("\n")}` : ""}`);
    if (done.length) this.finish(new Map(done.map((r) => [r.from, r.to!])));
  }

  /**
   * Apply the "when new music is added" choice. Updates each ref in place, because the caller goes on to use
   * the same objects (to put them in a playlist or on a deck). A file that can't be transferred is added from
   * where it is.
   */
  async intake(refs: AudioFileRef[]): Promise<void> {
    const { folder, onAdd, byArtist } = this.settings();
    if (!this.d.ops || !folder || onAdd === "off") return;
    const fresh = refs.filter((r) => !this.d.has(r.ref) && !isInside(r.ref, folder));
    if (!fresh.length) return;
    try {
      const artists = byArtist ? await this.d.ops.artists(fresh.map((r) => r.ref)) : [];
      const results = await this.d.ops.transfer(fresh.map((r, i) => ({ from: r.ref, ...(byArtist ? { subfolder: artists[i] || "Unknown Artist" } : {}) })), folder, onAdd, false);
      results.forEach((r, i) => {
        if (r.to) fresh[i].ref = r.to;
        const problem = r.error ?? r.warning;
        if (problem) this.d.warn(`Home folder: ${r.from}: ${problem}`);
      });
    } catch (e) {
      this.d.warn(`Home folder: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async ready(): Promise<void> {
    if (!this.d.ops) throw new Error("Moving files is only available in the desktop app.");
    const why = this.d.blocked();
    if (why) throw new Error(why);
    await this.d.flush();
  }
  private finish(map: Map<string, string>): void {
    // Settings kept in the browser store (queues, projects) also name files by path.
    const s = this.d.storage;
    if (s) {
      for (const key of Array.from({ length: s.length }, (_, i) => s.key(i)!)) {
        const before = s.getItem(key);
        if (before === null) continue;
        const after = replaceRefsInText(before, map);
        if (after !== before) s.setItem(key, after);
      }
    }
    this.d.reload();
  }
}
