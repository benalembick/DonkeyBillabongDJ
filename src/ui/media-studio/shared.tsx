import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { libraryMatcher, type LibraryMatch } from "../../media-studio/match";
import type { Eligibility, MediaStudioBridge, OutputChoice } from "../../media-studio/types";
import { useApp } from "../context";

/** State that survives leaving the workspace and coming back (not an app restart). */
const kept = new Map<string, unknown>();
const keptListeners = new Set<() => void>();
export function useKept<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const value = useSyncExternalStore(
    (cb) => { keptListeners.add(cb); return () => keptListeners.delete(cb); },
    () => (kept.has(key) ? (kept.get(key) as T) : initial),
  );
  const set = (v: T | ((old: T) => T)) => {
    const old = kept.has(key) ? (kept.get(key) as T) : initial;
    kept.set(key, typeof v === "function" ? (v as (o: T) => T)(old) : v);
    for (const cb of keptListeners) cb();
  };
  return [value, set];
}
export const setKept = (key: string, v: unknown) => { kept.set(key, v); for (const cb of keptListeners) cb(); };

/** Opens Discover with these words filled in (used for tracks another screen couldn't find). Nothing is searched or downloaded until the user asks. */
export function findOnline(text: string) {
  setKept("search.query", { provider: "youtube", text, page: 1, mediaType: "any" });
  setKept("search.results", null);
  setKept("search.more", false);
  setKept("search.error", null);
  setKept("tab", "discover");
  openOnlineMedia();
}

/** Goes to Audio Sources → Online Media from any part of the app. */
export function openOnlineMedia() {
  window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: "streaming" }));
  // After the navigation has rendered, or it would reset the pane to the section's home.
  setTimeout(() => window.dispatchEvent(new Event("dbdj:open-online-media")), 60);
}

export type Tab = "discover" | "url" | "playlists" | "clip" | "live" | "queue" | "history" | "settings";
export interface TabProps { bridge: MediaStudioBridge; go: (tab: Tab) => void }

export const duration = (s: number | null) => {
  if (s == null) return "—";
  const t = Math.round(s);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(t % 60).padStart(2, "0")}`;
};
export const bytes = (n: number | null) => (n == null ? "—" : n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export function useLibraryMatch(): (title: string, creator: string, durationS: number | null) => LibraryMatch {
  const app = useApp();
  // Built once per visit to a tab: indexing a large library on every render would be wasteful.
  const [tracks] = useState(() => app.library.getState().tracks);
  return useMemo(() => libraryMatcher(tracks), [tracks]);
}

export function MatchBadge({ match }: { match: LibraryMatch }) {
  const label = { exact: "● In library", strong: "◐ Likely in library", "different-version": "≠ Other version", none: "○ Not in library" }[match.state];
  return <span className={`ms-badge ms-match-${match.state}`} title={match.evidence}>{label}</span>;
}

export function EligibilityBadge({ e }: { e: Eligibility }) {
  const label = { "open-licence": "✓ Open licence", "needs-statement": "! Permission needed", blocked: "✕ Not available" }[e.state];
  return <span className={`ms-badge ms-el-${e.state}`} title={e.reason}>{label}</span>;
}

export function ErrorLine({ text }: { text: string | null }) {
  return text ? <div className="ms-error" role="alert">⚠ {text}</div> : null;
}

export function Panel({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="ms-panel">
      {(title || actions) && <header><h3>{title}</h3><div className="ms-row">{actions}</div></header>}
      {children}
    </section>
  );
}

export function ChoiceFields({ value, onChange }: { value: OutputChoice; onChange: (c: OutputChoice) => void }) {
  return (
    <>
      <label>Type
        <select value={value.kind} onChange={(e) => onChange(e.target.value === "video" ? { kind: "video", format: "mp4", maxHeight: 1080 } : { kind: "audio", format: "original" })}>
          <option value="audio">Audio → Music Library</option>
          <option value="video">Video → Visual media</option>
        </select>
      </label>
      {value.kind === "audio" ? (
        <label>Save as
          <select value={value.format} onChange={(e) => onChange({ ...value, format: e.target.value as OutputChoice["format"] })}>
            <option value="original">Original quality (no re-encode)</option>
            <option value="mp3">MP3 320 kbps</option>
            <option value="m4a">M4A / AAC 256 kbps</option>
            <option value="flac">FLAC</option>
            <option value="wav">WAV 24-bit</option>
          </select>
        </label>
      ) : (
        <label>Up to
          <select value={value.maxHeight ?? 1080} onChange={(e) => onChange({ ...value, maxHeight: Number(e.target.value) })}>
            <option value={480}>480p (low resource)</option>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
            <option value={2160}>4K</option>
          </select>
        </label>
      )}
      {value.kind === "audio" && (
        <label className="ms-check"><input type="checkbox" checked={!!value.subtitles} onChange={(e) => onChange({ ...value, subtitles: e.target.checked ? "en" : undefined })} /> Get lyrics from subtitles (karaoke)</label>
      )}
      {value.kind === "audio" && value.subtitles && (
        <label>Language code<input defaultValue={value.subtitles} maxLength={10} onBlur={(e) => onChange({ ...value, subtitles: e.target.value.trim() || "en" })} /></label>
      )}
      {(value.format === "flac" || value.format === "wav") && <small className="ms-hint">Converting compressed audio to {value.format.toUpperCase()} doesn't restore lost quality; it only makes a larger file.</small>}
    </>
  );
}

export function PlaylistField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const app = useApp();
  return (
    <label>Add to playlist (optional)
      <input list="ms-playlists" value={value} maxLength={100} placeholder="None — or type a new name" onChange={(e) => onChange(e.target.value)} />
      <datalist id="ms-playlists">{app.playlists.getState().playlists.map((p) => <option key={p.id} value={p.name} />)}</datalist>
    </label>
  );
}

export function RightsCheck({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="ms-rights">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>I have permission to download this and use it (my own work, licensed to me, or permitted by the rights holder). Some sites' terms forbid downloading; I accept responsibility.</span>
    </label>
  );
}
