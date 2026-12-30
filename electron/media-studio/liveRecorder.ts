/** The one live recording: inspect, record, then convert and hand the file to the queue for import. */
import { randomBytes } from "node:crypto";
import { promises as fs, rmSync } from "node:fs";
import path from "node:path";
import { finalizeFile, safeJoin, sanitizeFileName } from "../acquire/fileOps";
import { chooseStream, type LiveStream } from "../../src/media-studio/live";
import { checkUrl } from "../../src/media-studio/policy";
import type { LiveInfo, LiveStatus, ProviderId } from "../../src/media-studio/types";
import { artFile, artFromUrl, withCover } from "./artwork";
import { audioArgs, ffmpegRun, metadataArgs, probe, videoArgs } from "./convert";
import type { JobQueue } from "./jobs";
import { captureStream, type Capture } from "./live";
import type { Providers } from "./providers";
import type { Store } from "./store";

interface Found { provider: ProviderId; url: string; title: string; creator: string; thumbnailUrl: string | null; streams: LiveStream[] }

export class LiveRecorder {
  private found = new Map<string, Found>();
  private current: LiveStatus = { state: "idle", title: "", seconds: 0, bytes: 0, message: null };
  private capture: Capture | null = null;
  private keep = true;

  constructor(private store: Store, private providers: Providers, private queue: JobQueue, private root: string, private artDir: string, private log: (m: string) => void) {}

  status(): LiveStatus { return { ...this.current }; }

  async inspect(raw: string): Promise<LiveInfo> {
    const checked = checkUrl(raw);
    if (checked.isCollection || (checked.provider !== "youtube" && checked.provider !== "vimeo")) throw new Error("Live recording works with YouTube and Vimeo stream links.");
    const info = await this.providers.live(checked.url);
    const inspectionId = `live_${randomBytes(6).toString("hex")}`;
    this.found.clear();
    this.found.set(inspectionId, { provider: checked.provider, url: checked.url, ...info });
    return { inspectionId, title: info.title, creator: info.creator, hasVideo: !!chooseStream(info.streams, "video") };
  }

  start(inspectionId: string, kind: "audio" | "video", confirmed: boolean): LiveStatus {
    if (this.capture || this.current.state === "saving") throw new Error("A recording is already running.");
    const item = this.found.get(inspectionId);
    if (!item) throw new Error("Check the stream again.");
    if (!confirmed) throw new Error("Confirm that you have permission to record this stream.");
    const stream = chooseStream(item.streams, kind);
    if (!stream) throw new Error(`This stream has no ${kind} that can be recorded.`);
    const id = `m_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
    const dir = path.join(this.root, id);
    const s = this.store.settings;
    this.keep = true;
    this.current = { state: "recording", title: item.title, seconds: 0, bytes: 0, message: null };
    this.capture = captureStream(stream.url, dir, { maxSeconds: s.maxDurationMin * 60, maxBytes: s.maxSizeMB * 1024 * 1024 }, (p) => { this.current = { ...this.current, ...p }; });
    void this.finish(this.capture, item, kind, id, dir);
    return this.status();
  }

  stop(keep: boolean): void {
    if (!this.capture) return;
    this.keep = keep;
    this.capture.stop();
  }

  /** The app is closing: the recording in progress can't be saved. */
  abandon(): void { this.keep = false; this.capture?.stop(); rmSync(this.root, { recursive: true, force: true }); }

  private async finish(capture: Capture, item: Found, kind: "audio" | "video", id: string, dir: string): Promise<void> {
    try {
      const got = await capture.done;
      this.capture = null;
      if (!this.keep) { this.current = { ...this.current, state: "idle", message: "Recording discarded." }; return; }
      this.current = { ...this.current, state: "saving", message: `${got.reason}. Saving…` };
      const src = await probe(got.file);
      const art = artFile(this.artDir, id);
      const hasArt = await artFromUrl(item.thumbnailUrl, art);
      let out: string, ext: string;
      if (kind === "video") {
        ext = ".mp4";
        out = path.join(dir, `out${ext}`);
        await ffmpegRun([got.file], [...videoArgs(src, null), ...metadataArgs(item.title, item.creator)], out);
      } else {
        const plan = audioArgs({ kind: "audio", format: "original" }, src);
        ext = plan.ext;
        out = path.join(dir, `out${ext}`);
        const cover = hasArt ? await withCover(plan, art, dir) : { inputs: [], args: plan.args };
        await ffmpegRun([got.file, ...cover.inputs], [...cover.args, ...metadataArgs(item.title, item.creator)], out);
      }
      const size = (await fs.stat(out)).size;
      const dest = this.store.settings.downloadDir;
      await fs.mkdir(dest, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      const part = safeJoin(dest, `.${id}.part`);
      await fs.copyFile(out, part);
      const final = await finalizeFile(part, dest, `${sanitizeFileName(item.title, 110)} [live ${stamp}]`, ext);
      await fs.rm(part, { force: true });
      this.queue.addFinished({ provider: item.provider, sourceId: `live-${id}`, url: item.url, title: item.title, creator: item.creator, durationS: Math.round(got.seconds), choice: { kind, format: kind === "video" ? "mp4" : "original" }, playlist: null, statementAt: Date.now(), licenceUrl: null }, final.path, size, id);
      this.current = { ...this.current, state: "done", message: `${got.reason}. Saved ${path.basename(final.path)}.` };
    } catch (e) {
      this.capture = null;
      const message = e instanceof Error ? e.message : String(e);
      this.log(`Live recording failed: ${message}`);
      this.current = { ...this.current, state: "failed", message };
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
