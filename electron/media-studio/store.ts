/**
 * The Online Media Studio's own database and settings. Deliberately separate from library.sqlite: nothing
 * here changes the library schema. A history row is a finished job; deleting one never deletes a file.
 */
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ACTIVE_STATES, FINISHED_STATES, type Job, type Settings } from "../../src/media-studio/types";

export function defaultSettings(root: string): Settings {
  return { downloadDir: path.join(root, "downloads"), concurrency: 1, rateLimitKBps: 0, maxSizeMB: 2048, maxDurationMin: 180, engineSource: "managed", channel: "stable", performanceAware: true, forceLive: false };
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback);

/** Merge an untrusted patch. The download folder is set only through the native picker, never from here. */
export function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  return {
    downloadDir: current.downloadDir,
    concurrency: clamp(patch.concurrency, 1, 3, current.concurrency),
    rateLimitKBps: clamp(patch.rateLimitKBps, 0, 1_000_000, current.rateLimitKBps),
    maxSizeMB: clamp(patch.maxSizeMB, 10, 20_000, current.maxSizeMB),
    maxDurationMin: clamp(patch.maxDurationMin, 1, 1440, current.maxDurationMin),
    engineSource: patch.engineSource === "managed" || patch.engineSource === "system" ? patch.engineSource : current.engineSource,
    channel: patch.channel === "stable" || patch.channel === "nightly" ? patch.channel : current.channel,
    performanceAware: typeof patch.performanceAware === "boolean" ? patch.performanceAware : current.performanceAware,
    forceLive: typeof patch.forceLive === "boolean" ? patch.forceLive : current.forceLive,
  };
}

export class Store {
  private db: DatabaseSync;
  settings: Settings;

  constructor(private root: string) {
    this.db = new DatabaseSync(path.join(root, "media-studio.sqlite"));
    this.db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);");
    this.settings = defaultSettings(root);
    try {
      const raw = JSON.parse(readFileSync(path.join(root, "settings.json"), "utf8")) as Partial<Settings>;
      this.settings = mergeSettings(this.settings, raw);
      if (typeof raw.downloadDir === "string" && path.isAbsolute(raw.downloadDir)) this.settings.downloadDir = raw.downloadDir;
    } catch {
      /* first run */
    }
  }

  async saveSettings(next: Settings): Promise<void> {
    this.settings = next;
    await fs.writeFile(path.join(this.root, "settings.json"), JSON.stringify(next, null, 2));
  }

  private rows(where = ""): Job[] {
    return (this.db.prepare(`SELECT data FROM jobs ${where}`).all() as { data: string }[]).map((r) => JSON.parse(r.data) as Job);
  }
  /** Jobs shown in the queue. */
  queue(): Job[] {
    return this.rows("WHERE hidden = 0").sort((a, b) => a.position - b.position);
  }
  history(): Job[] {
    return this.rows().filter((j) => FINISHED_STATES.includes(j.state)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 1000);
  }
  get(id: string): Job | null {
    const row = this.db.prepare("SELECT data FROM jobs WHERE id = ?").get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Job) : null;
  }
  put(job: Job): void {
    this.db.prepare("INSERT INTO jobs(id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(job.id, JSON.stringify(job));
  }
  /** Take a job off the queue; finished ones stay in History. */
  hide(id: string): void {
    this.db.prepare("UPDATE jobs SET hidden = 1 WHERE id = ?").run(id);
  }
  show(id: string): void {
    this.db.prepare("UPDATE jobs SET hidden = 0 WHERE id = ?").run(id);
  }
  delete(id: string): void {
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }
  /** After a restart nothing is really running. Files finished but not yet imported stay "importing". */
  recover(): number {
    let n = 0;
    for (const j of this.rows()) {
      if (!ACTIVE_STATES.includes(j.state)) continue;
      this.put({ ...j, state: "interrupted", progress: null, speedBps: null, etaS: null, error: "The app closed while this job was running. Retry to start again.", updatedAt: Date.now() });
      n++;
    }
    return n;
  }
  close(): void {
    this.db.close();
  }
}
