/**
 * The renderer's side of the Online Media Studio. One instance per app, alive after the workspace is closed:
 * it imports finished downloads into the library and reports playback activity to the scheduler.
 */
import { bridge as visualMedia } from "../../vdj/layers/mediaLibrary";
import type { App } from "../../app/createApp";
import type { Job, MediaStudioBridge, QueueSnapshot } from "../../media-studio/types";

export const mediaBridge = (): MediaStudioBridge | null => (window.dbdjDesktop as unknown as { mediaStudio?: MediaStudioBridge } | undefined)?.mediaStudio ?? null;

/** Electron wraps handler errors in its own prefix. */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

export class MediaStudioStore {
  private snapshot: QueueSnapshot = { jobs: [], paused: false, mode: "preparation", modeReason: "" };
  private listeners = new Set<() => void>();
  private importing = new Set<string>();

  constructor(private app: App, private bridge: MediaStudioBridge) {
    bridge.onQueue((s) => this.receive(s));
    setInterval(() => void this.reportActivity(), 2000);
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  get = () => this.snapshot;

  /** Fetch the queue (also finishes imports left over from a previous run). */
  async refresh(): Promise<void> {
    this.receive(await this.bridge.call("queue", null));
  }

  private receive(s: QueueSnapshot): void {
    this.snapshot = s;
    for (const cb of this.listeners) cb();
    for (const job of s.jobs) if (job.state === "importing" && !this.importing.has(job.id)) void this.importJob(job);
  }

  private async importJob(job: Job): Promise<void> {
    this.importing.add(job.id);
    let error: string | undefined;
    try {
      const path = job.outputPath!;
      if (job.choice.kind === "audio") {
        const name = path.split(/[\\/]/).pop()!;
        await this.app.addFiles([{ ref: path, name }]);
        if (!this.app.library.getByRef(path)) throw new Error("The library didn't accept the file.");
        if (job.choice.subtitles && job.provider !== "archive") {
          // Lyrics are a bonus: a video without subtitles must not fail the import.
          void this.bridge.call("captions", { url: job.url, language: job.choice.subtitles })
            .then((r) => this.app.karaoke.setLyrics(path, job.title, r.text))
            .catch(() => undefined);
        }
        if (job.playlist) {
          const playlists = this.app.playlists;
          const playlist = playlists.getState().playlists.find((p) => p.name === job.playlist) ?? playlists.create(job.playlist);
          if (!playlist.refs.includes(path)) playlists.addTracks(playlist.id, [path]);
        }
      } else {
        const result = await visualMedia()!.importPaths([path], { managed: false, collection: null });
        if (result.rejected.length) throw new Error(result.rejected[0].reason);
      }
    } catch (e) {
      error = errorText(e);
    }
    await this.bridge.call("imported", { id: job.id, error });
    this.importing.delete(job.id);
  }

  private async reportActivity(): Promise<void> {
    const decks = this.app.engine.getState().decks;
    const output = this.app.vdjStudio.output?.getState().status;
    await this.bridge
      .call("activity", {
        playingDecks: decks.filter((d) => d.playing).length,
        programLive: output === "active" || output === "blackout" || output === "starting" || output === "recovering",
        underrunEvents: this.app.audio.getPerformance().playbackStats?.underrunEvents ?? 0,
      })
      .catch(() => undefined);
  }
}

const stores = new WeakMap<App, MediaStudioStore>();
export function mediaStudioStore(app: App): MediaStudioStore | null {
  const bridge = mediaBridge();
  if (!bridge) return null;
  let s = stores.get(app);
  if (!s) stores.set(app, (s = new MediaStudioStore(app, bridge)));
  return s;
}
