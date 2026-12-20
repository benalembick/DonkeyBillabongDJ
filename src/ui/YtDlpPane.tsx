/**
 * YouTube (yt-dlp) source: search YouTube or paste a link (a video, or a playlist / channel /
 * any site yt-dlp supports), then download the audio into the download folder, the library,
 * a deck or a new playlist. Uses the yt-dlp installed on this computer (desktop only).
 *
 * State lives in a module-level store so results and running downloads survive switching panes.
 */
import { useCallback, useEffect, useState } from "react";
import { Emitter } from "../core/events";
import { isLink, type YtItem, type YtToolStatus } from "../acquire/ytdlpTypes";
import type { AcquireBridge } from "../platform";
import type { App as DJApp } from "../app/createApp";
import { useApp } from "./context";
import { useFrameStore } from "./hooks";
import { useWorkspaceDecks } from "./workspaceHooks";
import { deckCssLetter } from "./deckTheme";

type RowState = { kind: "idle" } | { kind: "queued" } | { kind: "downloading"; progress: number } | { kind: "done"; ref: string; name: string; reused: boolean } | { kind: "failed"; error: string };

interface YtState {
  tool: YtToolStatus | null;
  destination: string | null;
  rights: boolean;
  input: string;
  busy: boolean;
  error: string | null;
  /** What the list shows: search results, or a pasted link. */
  heading: string;
  playlist: { title: string } | null;
  items: YtItem[];
  rows: Record<string, RowState>;
}

const SEARCH_ID = "ytdlp-pane";

class YtStore extends Emitter<{ change: YtState }> {
  state: YtState = { tool: null, destination: null, rights: false, input: "", busy: false, error: null, heading: "", playlist: null, items: [], rows: {} };
  private cancels = new Map<string, () => void>();
  private queue: Promise<unknown> = Promise.resolve();

  set(patch: Partial<YtState>): void {
    this.state = { ...this.state, ...patch };
    this.emit("change", this.state);
  }
  row(id: string, r: RowState): void {
    this.set({ rows: { ...this.state.rows, [id]: r } });
  }

  async refresh(bridge: AcquireBridge, force = false): Promise<void> {
    const [tool, cfg] = await Promise.all([
      bridge.toolStatus ? bridge.toolStatus("ytdlp", force) : Promise.resolve({ available: false, reason: "Update the app to use yt-dlp." }),
      bridge.config(),
    ]);
    this.set({ tool, destination: cfg.config.destination });
  }

  async go(bridge: AcquireBridge, text: string): Promise<void> {
    const yt = bridge.ytdlp;
    const t = text.trim();
    if (!yt || !t) return;
    this.set({ busy: true, error: null });
    try {
      if (isLink(t)) {
        const r = await yt.resolve(SEARCH_ID, t);
        this.set({ items: r.items, heading: r.kind === "playlist" ? `${r.title} · ${r.items.length} items` : "Link", playlist: r.kind === "playlist" ? { title: r.title } : null });
      } else {
        const items = await yt.search(SEARCH_ID, t);
        this.set({ items, heading: `YouTube results for “${t}”`, playlist: null });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);
      if (!/Cancelled/.test(msg)) this.set({ error: msg });
    } finally {
      this.set({ busy: false });
    }
  }

  /** Download one item (queued: one at a time, so YouTube isn't hammered). Resolves to the file's ref. */
  download(app: DJApp, bridge: AcquireBridge, item: YtItem, o: { deck?: number; playlistId?: string } = {}): Promise<string | null> {
    let cur = this.state.rows[item.id];
    // Deleted from the folder (and so from the library) since: download it again.
    if (cur?.kind === "done" && !app.library.getByRef(cur.ref)) cur = { kind: "idle" };
    if (cur?.kind === "queued" || cur?.kind === "downloading") return Promise.resolve(null);
    if (cur?.kind === "done") return this.finish(app, cur.ref, cur.name, o).then(() => cur.ref);
    this.row(item.id, { kind: "queued" });
    let cancelled = false;
    const reqId = `yt_${item.id}_${Date.now().toString(36)}`;
    this.cancels.set(item.id, () => {
      cancelled = true;
      void bridge.cancelDownload(reqId);
      this.row(item.id, { kind: "idle" });
    });
    const run = async (): Promise<string | null> => {
      if (cancelled) return null;
      this.row(item.id, { kind: "downloading", progress: 0 });
      const off = bridge.onProgress((id, p) => id === reqId && this.state.rows[item.id]?.kind === "downloading" && this.row(item.id, { kind: "downloading", progress: p }));
      try {
        const r = await bridge.ytdlp!.download({ id: reqId, url: item.url, itemId: item.id, title: item.channel && !item.title.includes(item.channel) ? `${item.channel} - ${item.title}` : item.title });
        this.row(item.id, { kind: "done", ref: r.path, name: r.name, reused: r.reused });
        await this.finish(app, r.path, r.name, o);
        return r.path;
      } catch (err) {
        if (!cancelled) this.row(item.id, { kind: "failed", error: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err) });
        return null;
      } finally {
        off();
        this.cancels.delete(item.id);
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => null);
    return p;
  }

  /** Into the library (again: harmless), then onto a deck and / or into a playlist. */
  private async finish(app: DJApp, ref: string, name: string, o: { deck?: number; playlistId?: string }): Promise<void> {
    await app.addFiles([{ ref, name }], o.deck);
    if (o.playlistId) app.playlists.addTracks(o.playlistId, [ref]);
  }

  cancel(id: string): void {
    this.cancels.get(id)?.();
  }

  /** Download a pasted playlist in order into a new local playlist. */
  async downloadAll(app: DJApp, bridge: AcquireBridge): Promise<void> {
    const title = this.state.playlist?.title ?? "YouTube playlist";
    const pl = app.playlists.create(title);
    await Promise.all(this.state.items.map((it) => this.download(app, bridge, it, { playlistId: pl.id })));
  }
}

const store = new YtStore();

const fmt = (s: number | null) => (s == null ? "" : s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);

export function useYtState(): YtState {
  return useFrameStore(
    useCallback((cb) => store.on("change", cb), []),
    () => store.state,
  );
}

export function YtDlpPane() {
  const app = useApp();
  const bridge = window.dbdjDesktop?.acquire;
  const s = useYtState();
  const decks = useWorkspaceDecks();
  // Re-render when the library changes (a downloaded file deleted from the folder drops out of it).
  useFrameStore(useCallback((cb) => app.library.on("change", cb), [app.library]), () => app.library.getState());
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (bridge) void store.refresh(bridge).catch(() => undefined);
  }, [bridge]);

  if (!bridge) {
    return (
      <div className="audio-sources">
        <h2>YouTube (yt-dlp)</h2>
        <p>This feature is available in the desktop app.</p>
      </div>
    );
  }
  if (!bridge.ytdlp) {
    return (
      <div className="audio-sources">
        <h2>YouTube (yt-dlp)</h2>
        <p>Restart the app to finish updating it.</p>
      </div>
    );
  }

  const ready = !!s.tool?.available;
  const canDownload = ready && !!s.destination && s.rights;
  const recheck = async () => {
    setChecking(true);
    try {
      await store.refresh(bridge, true);
    } finally {
      setChecking(false);
    }
  };
  const missingJs = ready && s.tool?.jsRuntime === null;
  const doneCount = s.items.filter((it) => { const r = s.rows[it.id]; return r?.kind === "done" && !!app.library.getByRef(r.ref); }).length;

  return (
    <div className="audio-sources ytdlp">
      <header>
        <div>
          <h2>YouTube (yt-dlp)</h2>
          <p>Search YouTube or paste a link, then download the audio into your library, onto a deck or into a playlist.</p>
        </div>
      </header>
      <div className="rights-reminder" role="note">
        <b>Download permitted audio only.</b> Only download recordings you own or have permission to use (for example your own uploads, Creative Commons or royalty-free music). DonkeyBillabongDJ does not bypass DRM.
      </div>

      <section className="audio-source-card">
        <div className="source-card-title">
          <div>
            <h3>yt-dlp</h3>
            <p>
              {s.tool == null
                ? "Checking for yt-dlp…"
                : ready
                  ? `yt-dlp ${s.tool.version} found${s.tool.jsRuntime ? ` · YouTube runtime: ${s.tool.jsRuntime}` : ""}.`
                  : `${s.tool.reason ?? "yt-dlp is unavailable."} ${s.tool.setup ?? ""}`}
            </p>
            {missingJs && <p className="hint">⚠ No JavaScript runtime found: some YouTube downloads may fail. Install Deno (winget install DenoLand.Deno, brew install deno, or sudo pacman -S deno), then press Check again.</p>}
          </div>
          <span className={ready ? "capability-ready" : "capability-off"}>{ready ? "● Ready" : "○ Not found"}</span>
        </div>
        <div className="converter-grid">
          <label>
            Download folder
            <button onClick={() => void bridge.pickDestination().then((r) => store.set({ destination: r.config.destination }))}>Choose folder…</button>
            <small title={s.destination ?? ""}>{s.destination ?? "No folder selected (shared with Spotify → Local)"}</small>
          </label>
          <label>
            yt-dlp
            <button disabled={checking} onClick={() => void recheck()}>{checking ? "Checking…" : "Check again"}</button>
            <small>Update it with yt-dlp -U (or pip install -U yt-dlp) when YouTube changes.</small>
          </label>
        </div>
        <label className="rights-check">
          <input type="checkbox" checked={s.rights} onChange={(e) => store.set({ rights: e.target.checked })} /> I confirm I have the rights or permission to download this audio.
        </label>
      </section>

      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          void store.go(bridge, s.input);
        }}
      >
        <input className="search-input" placeholder="Search YouTube, or paste a video / playlist link…" value={s.input} disabled={!ready} onChange={(e) => store.set({ input: e.target.value })} />
        <button type="submit" disabled={!ready || s.busy || !s.input.trim()}>{isLink(s.input) ? "Open link" : "Search"}</button>
        {s.busy && (
          <button type="button" onClick={() => void bridge.ytdlp!.cancelRead(SEARCH_ID)}>
            Cancel
          </button>
        )}
        <span className="hint">{s.busy ? "asking yt-dlp…" : s.heading}</span>
      </form>
      {s.error && <div className="provider-error">⚠ {s.error}</div>}

      {s.playlist && s.items.length > 0 && (
        <div className="toolbar">
          <button className="primary" disabled={!canDownload} onClick={() => void store.downloadAll(app, bridge)}>
            ⇩ Download all into playlist “{s.playlist.title}”
          </button>
          <span className="hint">{doneCount}/{s.items.length} in library · one at a time</span>
        </div>
      )}
      {!canDownload && ready && s.items.length > 0 && <p className="hint">{!s.destination ? "Choose a download folder" : "Tick the permission box"} to download.</p>}

      {s.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th />
                <th>Title</th>
                <th>Channel</th>
                <th>Time</th>
                <th>Status</th>
                <th>Get</th>
              </tr>
            </thead>
            <tbody>
              {s.items.map((it) => {
                const saved = s.rows[it.id];
                const r: RowState = saved?.kind === "done" && !app.library.getByRef(saved.ref) ? { kind: "idle" } : saved ?? { kind: "idle" };
                const busy = r.kind === "queued" || r.kind === "downloading";
                return (
                  <tr key={it.id}>
                    <td>{it.thumbnail ? <img className="art" src={it.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}</td>
                    <td title={it.title}>{it.title}</td>
                    <td>{it.channel}</td>
                    <td>{fmt(it.durationS)}</td>
                    <td>
                      {r.kind === "queued" && <span className="hint">queued</span>}
                      {r.kind === "downloading" && <progress max={1} value={r.progress} title={`${Math.round(r.progress * 100)}%`} />}
                      {r.kind === "done" && <span className="hint">✓ {r.reused ? "already downloaded" : "in library"}</span>}
                      {r.kind === "failed" && <span className="hint" title={r.error}>⚠ {r.error}</span>}
                    </td>
                    <td className="row-actions">
                      {busy ? (
                        <button className="tiny" onClick={() => store.cancel(it.id)}>
                          Cancel
                        </button>
                      ) : (
                        <>
                          {r.kind !== "done" && (
                            <button className="tiny" disabled={!canDownload} title="Download into the library" onClick={() => void store.download(app, bridge, it)}>
                              ⇩ Add
                            </button>
                          )}
                          {decks.map((d, deck) => (
                            <button
                              key={deck}
                              className={`tiny deck-${deckCssLetter(deck)}-btn`}
                              disabled={d.playing || (r.kind !== "done" && !canDownload)}
                              title={r.kind === "done" ? `Load onto deck ${String.fromCharCode(65 + deck)}` : `Download, then load onto deck ${String.fromCharCode(65 + deck)}`}
                              onClick={() => void store.download(app, bridge, it, { deck })}
                            >
                              {r.kind === "done" ? "→" : "⇩"} {String.fromCharCode(65 + deck)}
                            </button>
                          ))}
                        </>
                      )}
                      <button className="tiny" title="Open the page" onClick={() => app.platform.openExternal(it.url)}>
                        ↗
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">Downloads keep the site's own audio (YouTube: AAC .m4a) without re-encoding, and are named “Channel - Title [yt-dlp id]” in the download folder.</p>
    </div>
  );
}
