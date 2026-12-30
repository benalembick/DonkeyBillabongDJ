/** Runs the queue: acquire into a private staging folder → save in the chosen format → validate → move into place. */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { finalizeFile, safeJoin, sanitizeFileName } from "../acquire/fileOps";
import { artFile, artFromFile, artFromUrl, withCover } from "./artwork";
import { jobsToStart, schedulerMode } from "../../src/media-studio/queue";
import { ACTIVE_STATES, FINISHED_STATES, type Activity, type Job, type QueueSnapshot } from "../../src/media-studio/types";
import { audioArgs, ffmpegRun, metadataArgs, probe, videoArgs } from "./convert";
import type { Providers } from "./providers";
import type { Store } from "./store";

export type NewJob = Pick<Job, "provider" | "sourceId" | "url" | "title" | "creator" | "durationS" | "choice" | "playlist" | "statementAt" | "licenceUrl">;

export class JobQueue {
  paused = false;
  private stopping = false;
  private running = new Map<string, AbortController>();
  private activity: Activity = { playingDecks: 0, programLive: false, underrunEvents: 0 };
  private lastUnderrunAt = 0;
  private lastProgressSent = 0;
  private lastMode = "";

  constructor(private store: Store, private providers: Providers, private stagingRoot: string, private emit: (s: QueueSnapshot) => void, private log: (m: string) => void, private artDir: string) {}

  private mode() {
    return schedulerMode(this.activity, { forceLive: this.store.settings.forceLive, performanceAware: this.store.settings.performanceAware, lastUnderrunAt: this.lastUnderrunAt, now: Date.now() });
  }

  snapshot(): QueueSnapshot {
    const m = this.mode();
    return { jobs: this.store.queue(), paused: this.paused, mode: m.mode, modeReason: m.reason };
  }

  private changed(): void {
    this.emit(this.snapshot());
  }

  setActivity(a: Activity): void {
    // The first report sets the baseline; only an increase counts as a new dropout.
    if (this.lastMode && a.underrunEvents > this.activity.underrunEvents) this.lastUnderrunAt = Date.now();
    this.activity = a;
    const mode = this.mode().mode;
    if (mode !== this.lastMode) {
      this.lastMode = mode;
      this.pump();
      this.changed();
    } else this.pump();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.pump();
    this.changed();
  }

  add(n: NewJob): Job {
    const now = Date.now();
    const position = Math.max(0, ...this.store.queue().map((j) => j.position)) + 1;
    const job: Job = { ...n, id: `m_${now.toString(36)}_${randomBytes(4).toString("hex")}`, state: "queued", position, createdAt: now, updatedAt: now, progress: null, speedBps: null, etaS: null, error: null, outputPath: null, sizeBytes: null, sourceFormat: null, savedFormat: null, reused: false };
    this.store.put(job);
    return job;
  }

  /** A file made outside the queue (a live recording): listed, then imported like any finished download. */
  addFinished(n: NewJob, file: string, sizeBytes: number, id?: string): Job {
    const job = this.add(n);
    const done: Job = { ...job, ...(id ? { id } : {}), state: "importing", outputPath: file, sizeBytes, savedFormat: path.extname(file).slice(1), sourceFormat: "live stream" };
    if (id) this.store.delete(job.id);
    this.store.put(done);
    this.changed();
    return done;
  }

  pump(): void {
    if (this.stopping) return;
    const mode = this.mode().mode;
    for (const job of jobsToStart(this.store.queue(), mode, this.paused, this.store.settings.concurrency)) void this.start(job);
    // Say why waiting jobs wait.
    let touched = false;
    for (const j of this.store.queue()) {
      const want = mode === "live" && !this.paused ? "deferred" : "queued";
      if ((j.state === "queued" || j.state === "deferred") && j.state !== want) {
        this.store.put({ ...j, state: want, updatedAt: Date.now() });
        touched = true;
      }
    }
    if (touched) this.changed();
  }

  private patch(id: string, patch: Partial<Job>, notify = true): void {
    const j = this.store.get(id);
    if (!j) return;
    this.store.put({ ...j, ...patch, updatedAt: Date.now() });
    if (notify) this.changed();
  }

  private async start(job: Job): Promise<void> {
    if (this.running.has(job.id)) return;
    const ctl = new AbortController();
    this.running.set(job.id, ctl);
    const staging = path.join(this.stagingRoot, job.id);
    this.patch(job.id, { state: "acquiring", progress: null, error: null });
    try {
      const s = this.store.settings;
      const got = await this.providers.acquire(
        { provider: job.provider, url: job.url, sourceId: job.sourceId, choice: job.choice, maxSizeMB: s.maxSizeMB, maxDurationMin: s.maxDurationMin },
        staging,
        (p) => {
          const now = Date.now();
          if (now - this.lastProgressSent < 300) return;
          this.lastProgressSent = now;
          this.patch(job.id, p);
        },
        ctl.signal,
      );
      this.patch(job.id, { state: "converting", progress: null, speedBps: null, etaS: null });

      const src = await probe(got.primary);
      // Described from the file itself: what a site lists and what it sends can differ.
      const bytes = (await fs.stat(got.primary)).size;
      const kbps = src.durationS && !got.audio ? `~${Math.round((bytes * 8) / src.durationS / 1000)} kbps` : null;
      this.patch(job.id, { sourceFormat: [path.extname(got.primary).slice(1), src.vcodec, src.acodec, kbps].filter(Boolean).join(" ") }, false);
      // Saved now, while the source's picture is known. A missing picture never fails the job.
      const art = artFile(this.artDir, job.id);
      const hasArt = (await artFromUrl(got.info.thumbnailUrl, art)) || (await artFromFile(got.primary, src.vcodec ? "video" : "audio", src.durationS, art));
      let out: string, ext: string;
      if (job.choice.kind === "video") {
        if (!src.vcodec) throw new Error("The source has no video. Choose an audio format.");
        ext = ".mp4";
        out = path.join(staging, `out${ext}`);
        const sound = got.audio ? await probe(got.audio) : null;
        await ffmpegRun(got.audio ? [got.primary, got.audio] : [got.primary], [...videoArgs(src, sound), ...metadataArgs(job.title, job.creator)], out, ctl.signal);
      } else {
        if (!src.acodec) throw new Error("The source has no audio.");
        const plan = audioArgs(job.choice, src);
        ext = plan.ext;
        out = path.join(staging, `out${ext}`);
        const cover = hasArt ? await withCover(plan, art, staging) : { inputs: [], args: plan.args };
        try {
          await ffmpegRun([got.primary, ...cover.inputs], [...cover.args, ...metadataArgs(job.title, job.creator)], out, ctl.signal);
        } catch (e) {
          if (!cover.inputs.length || ctl.signal.aborted) throw e;
          this.log(`Cover not embedded for ${job.id}`);
          await ffmpegRun([got.primary], [...plan.args, ...metadataArgs(job.title, job.creator)], out, ctl.signal);
        }
      }

      this.patch(job.id, { state: "validating" });
      const done = await probe(out);
      const size = (await fs.stat(out)).size;
      if (!size || !done.durationS) throw new Error("The finished file is empty or unreadable.");
      if (src.durationS && Math.abs(done.durationS - src.durationS) > Math.max(2, src.durationS * 0.02)) throw new Error("The finished file is shorter than the source.");
      if (ctl.signal.aborted) throw new Error("Cancelled");

      const dest = s.downloadDir;
      await fs.mkdir(dest, { recursive: true });
      const name = sanitizeFileName(job.creator && !job.title.toLowerCase().includes(job.creator.toLowerCase()) ? `${job.creator} - ${job.title}` : job.title, 120);
      const stem = `${name} [${job.provider} ${sanitizeFileName(job.sourceId, 40)}]`;
      // The destination may be on another drive: copy next to it first, then finalise by rename.
      const part = safeJoin(dest, `.${job.id}.part`);
      await fs.copyFile(out, part);
      const final = await finalizeFile(part, dest, stem, ext);
      await fs.rm(part, { force: true });
      this.patch(job.id, { state: "importing", progress: null, outputPath: final.path, sizeBytes: size, savedFormat: ext.slice(1), reused: final.reused, licenceUrl: got.info.eligibility.licenceUrl ?? job.licenceUrl });
    } catch (err) {
      if (this.stopping) return; // already recorded as interrupted by stop()
      const cancelled = ctl.signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      this.patch(job.id, { state: cancelled ? "cancelled" : "failed", progress: null, speedBps: null, etaS: null, error: cancelled ? null : message });
      if (!cancelled) this.log(`Job ${job.id} failed: ${message}`);
    } finally {
      this.running.delete(job.id);
      await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
      this.pump();
    }
  }

  /** The renderer reports the library import of a finished file. */
  imported(id: string, error?: string): void {
    const j = this.store.get(id);
    if (j?.state !== "importing") return;
    this.patch(id, error ? { state: "failed", error: `Saved, but not added to the library: ${error.slice(0, 200)}` } : { state: "completed", error: null });
  }

  action(id: string, action: "cancel" | "retry" | "remove" | "up" | "down"): void {
    const job = this.store.get(id);
    if (!job) return;
    if (action === "cancel") {
      const ctl = this.running.get(id);
      if (ctl) ctl.abort();
      else if (job.state === "queued" || job.state === "deferred") this.patch(id, { state: "cancelled" });
    } else if (action === "retry") {
      if (!["failed", "cancelled", "interrupted"].includes(job.state)) return;
      this.patch(id, { state: "queued", error: null, progress: null });
      this.store.show(id);
    } else if (action === "remove") {
      if (ACTIVE_STATES.includes(job.state)) return;
      if (FINISHED_STATES.includes(job.state)) this.store.hide(id);
      else this.store.delete(id);
    } else {
      const list = this.store.queue();
      const i = list.findIndex((j) => j.id === id);
      const other = list[i + (action === "up" ? -1 : 1)];
      if (i < 0 || !other) return;
      this.store.put({ ...list[i], position: other.position });
      this.store.put({ ...other, position: list[i].position });
    }
    this.pump();
    this.changed();
  }

  clearFinished(): void {
    for (const j of this.store.queue()) if (FINISHED_STATES.includes(j.state)) this.store.hide(j.id);
    this.changed();
  }

  stop(): void {
    this.paused = true;
    this.stopping = true;
    // Recorded now: the process may be gone before the aborted work unwinds.
    for (const [id, c] of this.running) {
      this.patch(id, { state: "interrupted", progress: null, speedBps: null, etaS: null, error: "The app closed while this job was running. Retry to start again." }, false);
      c.abort();
    }
  }
}
