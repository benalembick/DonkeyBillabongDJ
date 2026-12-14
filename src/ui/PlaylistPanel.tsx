import { useCallback, useEffect, useMemo, useState } from "react";
import { openStudio } from "./setstudio/nav";
import type { TrackInfo } from "../core/engine/types";
import { PlaylistStore } from "../library/PlaylistStore";
import type { AutoDJSettings } from "../autodj/transition";
import type { AutoEqSettings } from "../autodj/autoEq";
import { useApp, useEngineState, useLibraryState } from "./context";
import { ExportPackageButton } from "./package/PackageButton";
import { EnergyIndicator, TrackIntelligenceEditor, useTrackIntelligenceState } from "./TrackIntelligence";
import { useFrameStore } from "./hooks";
import { ArtTile } from "./ArtTile";
import { PreviewArtTile } from "./PreviewArt";
import { compatibility } from "../analysis/discovery";
import { useMashipProjects } from "./MashipsPanel";
import { LinkedPlaylistBanner } from "./SpotifyLocalPanel";
import { TrackDiscoveryActions } from "./TrackDiscoveryActions";
import { EMBEDDED_CUE_FORMATS, fileExtension } from "../library/embeddedCues";
import { TrackMenu } from "./TrackMenu";
import { useStemIndex, useStemProgress } from "./stemHooks";
import { StemBadge } from "./StemBadge";
import { useMenuPosition } from "./useMenuPosition";
import { gridReliable } from "../preparation/beatGrid";
import { openGridEditor } from "./gridEditorStore";
import { deckLetter } from "../core/actions";
import { deckCssLetter } from "./deckTheme";
import { useWorkspaceDecks } from "./workspaceHooks";

export const TRACK_REFS = "application/x-dbdj-track-refs";
const PLAYLIST_MOVE = "application/x-dbdj-playlist-move";
const QUEUE_MOVE = "application/x-dbdj-queue-move";
export function duration(ms = 0): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function PlaylistStars({ track }: { track: TrackInfo }) {
  const { setRating } = useApp();
  return <span className="stars" onClick={(e) => e.stopPropagation()}>{[1, 2, 3, 4, 5].map((n) => <button key={n} className={n <= (track.rating ?? 0) ? "on" : ""} onClick={() => void setRating(track.ref, n === track.rating ? 0 : n)} aria-label={`${n} stars`}>★</button>)}</span>;
}
export function draggedRefs(data: DataTransfer): string[] {
  try {
    const refs: unknown = JSON.parse(data.getData(TRACK_REFS) || "null");
    if (Array.isArray(refs)) return refs.filter((r): r is string => typeof r === "string");
    const track = JSON.parse(data.getData("application/x-dbdj-track") || "null") as TrackInfo | null;
    return track?.ref ? [track.ref] : [];
  } catch { return []; }
}
export function usePlaylists() {
  const { playlists } = useApp();
  return useFrameStore(useCallback((cb) => playlists.on("change", cb), [playlists]), () => playlists.getState());
}
export function useAutoDJ() {
  const { autoDJ } = useApp();
  return useFrameStore(useCallback((cb) => autoDJ.on("change", cb), [autoDJ]), () => autoDJ.getState());
}

export function PlaylistNav({ showPlaylists = true, mashipsSelected, playlistsSelected, activeArea, onMaships, onQueue, onArea, onManage, onDownloads, onMashups, onYourPlaylists }: { /** false = only the Mashup Projects block (the playlists live in the Music Library now). */ showPlaylists?: boolean; mashipsSelected: "auto" | "manual" | null; playlistsSelected: "your" | "queue" | "downloads" | "mashups" | null; activeArea: "playlists" | "mashups" | "practice" | null; onMaships: (kind: "auto" | "manual") => void; onQueue: () => void; onArea: (area: "playlists" | "mashups" | "practice") => void; onManage: () => void; onDownloads: () => void; onMashups: () => void; onYourPlaylists: () => void }) {
  const auto = useAutoDJ();
  const maships = useMashipProjects();
  return <>
    {showPlaylists && <>
    <div className="browser-heading-row">
      <button data-nav-area="playlists" className={`browser-heading browser-section-link${activeArea === "playlists" ? " active" : ""}`} onClick={() => onArea("playlists")}>PLAYLISTS</button>
      <button className="playlist-heading-manage" title="Manage playlists" aria-label="Manage playlists" onClick={onManage}><span aria-hidden>✎</span></button>
    </div>
    <button data-source="your-playlists" className={`pinned-playlist${playlistsSelected === "your" ? " active" : ""}`} onClick={onYourPlaylists}><span><span className="nav-icon" aria-hidden>▤</span>Your Playlists</span></button>
    <button data-source="auto-dj" className={`pinned-playlist auto-dj-nav${playlistsSelected === "queue" ? " active" : ""}`} onClick={onQueue}><span><span className="nav-icon" aria-hidden>↝</span>Auto DJ Queue</span><span className={`auto-status ${auto.status.toLowerCase()}`}>{auto.status}</span></button>
    <button data-source="playlists-downloads" className={`pinned-playlist${playlistsSelected === "downloads" ? " active" : ""}`} onClick={onDownloads}><span><span className="nav-icon" aria-hidden>⇣</span>Downloads</span></button>
    <button data-source="playlists-mashups" data-nav-end="playlists" className={`pinned-playlist${playlistsSelected === "mashups" ? " active" : ""}`} onClick={onMashups}><span><span className="nav-icon" aria-hidden>⚡</span>Mashups</span></button>
    </>}
    <button data-nav-area="mashups" className={`browser-heading browser-section-link${activeArea === "mashups" ? " active" : ""}`} onClick={() => onArea("mashups")}>MASHUP PROJECTS <span>›</span></button>
    <button data-source="auto-mashups" className={mashipsSelected === "auto" ? "active" : ""} onClick={() => onMaships("auto")}><span><span className="nav-icon" aria-hidden>⚡</span>Auto Mashups</span><span className="count">{maships.recipes.filter((r) => !r.manual).length}</span></button>
    <button data-source="manual-mashups" className={mashipsSelected === "manual" ? "active" : ""} onClick={() => onMaships("manual")}><span><span className="nav-icon" aria-hidden>✎</span>Manual Mashups</span><span className="count">{maships.recipes.filter((r) => !!r.manual).length}</span></button>
    <button className="create-mashup-nav" data-nav-end="mashups" onClick={() => window.dispatchEvent(new Event("dbdj:create-mashup"))}><span><span className="nav-icon" aria-hidden>＋</span>Create New Mashup</span></button>
  </>;
}

export function LearnNav({ learnSelected, activeArea, onArea, onLearn }: { learnSelected: "transitions" | "training" | "teachloop" | "practice" | "history" | null; activeArea: "playlists" | "mashups" | "practice" | null; onArea: (area: "playlists" | "mashups" | "practice") => void; onLearn: (view: "transitions" | "training" | "teachloop" | "practice" | "history") => void }) {
  const app = useApp();
  const practice = useFrameStore(useCallback((cb) => app.practice.on("change", cb), [app.practice]), () => app.practice.getState());
  return <>
    <button data-nav-area="practice" className={`browser-heading browser-section-link${activeArea === "practice" ? " active" : ""}`} onClick={() => onArea("practice")}>LEARN <span>›</span></button>
    <button data-source="learn-transitions" className={learnSelected === "transitions" ? "active" : ""} onClick={() => onLearn("transitions")}><span><span className="nav-icon" aria-hidden>⇄</span>Transition Guides</span></button>
    <button data-source="learn-training" className={learnSelected === "training" ? "active" : ""} onClick={() => onLearn("training")}><span><span className="nav-icon" aria-hidden>◇</span>DJ Training</span></button>
    <button data-source="learn-teachloop" className={learnSelected === "teachloop" ? "active" : ""} onClick={() => onLearn("teachloop")}><span><span className="nav-icon" aria-hidden>⟲</span>Teach Me: Looping</span></button>
    <button data-source="learn-practice" className={learnSelected === "practice" ? "active" : ""} onClick={() => onLearn("practice")}><span><span className="nav-icon" aria-hidden>▶</span>Practice Mode</span></button>
    <button data-source="learn-history" data-nav-end="practice" className={learnSelected === "history" ? "active" : ""} onClick={() => onLearn("history")}><span><span className="nav-icon" aria-hidden>↗</span>Practice History</span><span className="count">{practice.history.length}</span></button>
  </>;
}

/** `toolbar`: the Collection toolbar's styled variant — a feature-styled queue button and no Play Next (that stays in the track menu). */
export function PlaylistActions({ refs, onDone, toolbar = false }: { refs: string[]; onDone?: () => void; toolbar?: boolean }) {
  const { playlists, autoDJ } = useApp();
  const state = usePlaylists();
  const auto = useAutoDJ();
  return <>
    <select aria-label="Add to Playlist" value="" disabled={!refs.length || !state.loaded} onChange={(e) => {
      if (e.target.value === "__new") playlists.create("New Playlist", refs);
      else playlists.addTracks(e.target.value, refs);
      onDone?.();
    }}>
      <option value="" disabled>Add to Playlist…</option>
      <option value="__new">Create New Playlist</option>
      {state.playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {toolbar
      ? <button className="discovery-action queue-action" disabled={!refs.length} onClick={() => { autoDJ.add(refs); onDone?.(); }}><span aria-hidden>↝</span> ADD TO AUTO DJ QUEUE</button>
      : <button disabled={!refs.length} onClick={() => { autoDJ.add(refs); onDone?.(); }}>Add to Auto DJ Queue</button>}
    {!toolbar && <button disabled={!refs.length || auto.status === "TRANSITIONING"} onClick={() => { autoDJ.playNextRefs(refs); onDone?.(); }}>Play Next</button>}
  </>;
}

function AutoSettings() {
  const { autoDJ } = useApp();
  const { settings } = useAutoDJ();
  const eq = settings.autoEq;
  const patchEq = (patch: Partial<AutoEqSettings>) => autoDJ.configure({ autoEq: { ...eq, ...patch } });
  const patchBand = (band: keyof AutoEqSettings["bands"], on: boolean) => patchEq({ bands: { ...eq.bands, [band]: on } });
  return <details className="auto-settings"><summary>Auto DJ settings · {settings.style} · {settings.bars} bars</summary>
    <div className="toolbar">
      <label>Transition style <select value={settings.style} onChange={(e) => autoDJ.configure({ style: e.target.value as AutoDJSettings["style"] })}>
        <option value="smart">Smart</option><option value="beat-mix">Beat Mix</option><option value="crossfade">Crossfade</option><option value="quick-fade">Quick Fade</option>
      </select></label>
      <label>Phrase alignment <select value={settings.bars} onChange={(e) => autoDJ.configure({ bars: e.target.value === "auto" ? "auto" : Number(e.target.value) as AutoDJSettings["bars"] })}>
        <option value="auto">Auto</option>{[4, 8, 16, 32].map((n) => <option key={n} value={n}>{n} bars</option>)}
      </select></label>
      <label>Crossfade duration <select value={settings.transitionSeconds} onChange={(e) => autoDJ.configure({ transitionSeconds: e.target.value === "auto" ? "auto" : Number(e.target.value) })}>
        <option value="auto">Auto</option>{[3, 5, 8, 10, 15, 20, 30, 45, 60].map((n) => <option key={n} value={n}>{n} sec</option>)}
      </select></label>
      {([['shuffle', 'Shuffle'], ['repeat', 'Repeat Playlist'], ['bpmSync', 'BPM Sync'], ['keyAware', 'Key-aware ordering'], ['intelligentMashups', 'Intelligent Mashups'], ['tempoLeadIn', 'Tempo Lead-in'], ['preparedTransitions', 'Prepared transitions (Transition Lab)']] as const).map(([key, label]) =>
        <label key={key}><input type="checkbox" checked={settings[key]} onChange={(e) => autoDJ.configure({ [key]: e.target.checked })} />{label}</label>)}
    </div><p className="hint">Shuffle and key-aware ordering apply when starting a set or repeating it. Beat Mix falls back to a fade when grids or tempos are unsuitable. Tempo Lead-in gradually nudges both decks' tempo toward each other beforehand (up to ±16%) when that's the only thing stopping Beat Mix — move either deck's tempo fader to take over.</p>
    <div className="toolbar auto-eq-settings">
      <label><input type="checkbox" checked={eq.enabled} onChange={(e) => patchEq({ enabled: e.target.checked })} />Auto EQ</label>
      {eq.enabled && <>
        {([['lows', 'Lows'], ['mids', 'Mids'], ['highs', 'Highs']] as const).map(([band, label]) =>
          <label key={band}><input type="checkbox" checked={eq.bands[band]} onChange={(e) => patchBand(band, e.target.checked)} />{label}</label>)}
        <label>Strength <input type="range" min={0} max={1} step={0.05} value={eq.strength} onChange={(e) => patchEq({ strength: Number(e.target.value) })} /> {Math.round(eq.strength * 100)}%</label>
        {eq.bands.lows && <label>Bass swap <select value={eq.bassSwapTiming} onChange={(e) => patchEq({ bassSwapTiming: e.target.value as AutoEqSettings["bassSwapTiming"] })}>
          <option value="early">Early</option><option value="middle">Middle</option><option value="late">Late</option>
        </select></label>}
      </>}
    </div>
    {eq.enabled && <p className="hint">Auto EQ blends the enabled bands between decks during each transition — lows swap around the bass-swap point, mids and highs blend gradually. It only cuts, on top of your manual EQ; moving an EQ knob during a transition hands that band straight back to you.</p>}
  </details>;
}

export function AutoDJControls({ onQueue }: { onQueue?: () => void }) {
  const { autoDJ } = useApp();
  const s = useAutoDJ();
  const styleName = (style: AutoDJSettings["style"] | "beat-mix" | "crossfade" | "quick-fade") => style === "beat-mix" ? "Beat Mix" : style === "quick-fade" ? "Quick Fade" : style === "crossfade" ? "Crossfade" : "Smart";
  const requested = styleName(s.settings.style);
  const effective = s.plan ? styleName(s.plan.kind) : requested;
  // A Transition Lab transition replaces the style setting for this change, so it is never a "fallback".
  const fellBack = !s.prepared && !!s.plan && s.settings.style !== "smart" && s.plan.kind !== s.settings.style;
  return <div className="auto-controls">
    <b className={`auto-status ${s.status.toLowerCase()}`}>AUTO DJ — {s.status}</b>
    {s.prepared
      ? <strong className="auto-transition-type prepared" title={`Saved in Transition Lab — its mix points, length, crossfader and EQ curves are used for this change (${s.plan?.sync ? "beat-synced" : "not beat-synced"}). Your Auto DJ style and Auto EQ settings apply to other changes.`}>Transition: ★ {s.prepared.name} (Transition Lab{s.plan ? ` · ${s.plan.sync ? "beat-synced" : "crossfade"}` : ""})</strong>
      : <strong className={`auto-transition-type ${fellBack ? "fallback" : ""}`}>Transition: {effective}{fellBack ? ` (${requested} unavailable)` : ""}</strong>}
    <strong className="auto-duration">Duration: {s.plan ? `${Math.round(s.plan.seconds)} sec` : s.settings.transitionSeconds === "auto" ? "Auto" : `${s.settings.transitionSeconds} sec`}</strong>
    {s.status === "TRANSITIONING" && <strong className="auto-transition-banner">AUTO DJ TRANSITION — Deck {s.deck ? "B" : "A"} → Deck {s.deck ? "A" : "B"}</strong>}
    {s.status === "OFF" && s.current && <button className="primary" onClick={() => void autoDJ.restart()}>▶ RESTART AUTO DJ</button>}
    {s.status !== "OFF" && <>
      {s.status === "PAUSED" && <button onClick={() => autoDJ.resume()}>RETRY AUTO DJ</button>}
      <button onClick={() => autoDJ.stop()}>STOP AUTO DJ</button>
      <button disabled={s.status !== "ACTIVE" || s.preparing || !s.upcoming.length} onClick={() => autoDJ.skip()}>Skip to next</button>
    </>}
    {onQueue && s.playlistId && <button onClick={onQueue}>View queue</button>}
    {s.nextSeconds !== null && s.status === "ACTIVE" && <span>Transition in: {duration(s.nextSeconds * 1000)}</span>}
    {fellBack && <span className="warn" title={s.plan?.reason}>Using {effective}: {s.plan?.reason}</span>}
    <span className="hint" role="status">{s.preparing ? "Loading / preparing…" : s.message}</span>
  </div>;
}

type TrackEditForm = { title: string; artist: string; album: string; genre: string; year: string };
function formFor(track: TrackInfo): TrackEditForm {
  return { title: track.title, artist: track.artist, album: track.album, genre: track.genre ?? "", year: track.year ? String(track.year) : "" };
}

type ArtworkEdit = { kind: "new"; path: string; previewUrl: string } | { kind: "clear" };

export function TrackDetails({ track, onClose }: { track: TrackInfo; onClose: () => void }) {
  const app = useApp();
  const format = fileExtension(track.ref, track.source);
  const canEdit = track.source === "local" && app.platform.kind === "desktop";
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<TrackEditForm>(() => formFor(track));
  const [artwork, setArtwork] = useState<ArtworkEdit | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resetArtwork = () => { setArtwork((a) => { if (a?.kind === "new") URL.revokeObjectURL(a.previewUrl); return undefined; }); };
  useEffect(() => { setEditing(false); setError(null); setForm(formFor(track)); resetArtwork(); }, [track.ref]);
  useEffect(() => () => resetArtwork(), []);

  const pickArtwork = async () => {
    if (!app.platform.pickArtworkFile) return;
    const picked = await app.platform.pickArtworkFile();
    if (!picked) return;
    if (artwork?.kind === "new") URL.revokeObjectURL(artwork.previewUrl);
    setArtwork({ kind: "new", path: picked.path, previewUrl: URL.createObjectURL(new Blob([picked.data])) });
  };

  const save = async () => {
    const title = form.title.trim();
    if (!title) { setError("Title can't be empty."); return; }
    const year = form.year.trim();
    if (year && !/^\d{3,4}$/.test(year)) { setError("Year must be a 3- or 4-digit number."); return; }
    setSaving(true);
    setError(null);
    const r = await app.updateTrackMetadata(track.ref, {
      title, artist: form.artist.trim(), album: form.album.trim(), genre: form.genre.trim(), year: year ? Number(year) : null,
      ...(artwork?.kind === "new" ? { artwork: { path: artwork.path } } : artwork?.kind === "clear" ? { artwork: null } : {}),
    });
    setSaving(false);
    if (r.ok) { resetArtwork(); setEditing(false); }
    else setError(r.error ?? "Couldn't save changes.");
  };

  if (editing) {
    const artTrack = artwork?.kind === "new" ? { ...track, artworkUrl: artwork.previewUrl } : artwork?.kind === "clear" ? { ...track, artworkUrl: undefined } : track;
    return <div className="playlist-track-info track-info-edit">
      <div className="track-edit-art">
        <ArtTile track={artTrack} size={64} />
        <div className="track-edit-art-actions">
          <button type="button" onClick={() => void pickArtwork()}>Change artwork…</button>
          {artTrack.artworkUrl && <button type="button" onClick={() => setArtwork({ kind: "clear" })}>Remove</button>}
        </div>
      </div>
      <div className="track-edit-fields">
        <label>Title <input autoFocus value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></label>
        <label>Artist <input value={form.artist} onChange={(e) => setForm((f) => ({ ...f, artist: e.target.value }))} /></label>
        <label>Album <input value={form.album} onChange={(e) => setForm((f) => ({ ...f, album: e.target.value }))} /></label>
        <label>Genre <input value={form.genre} onChange={(e) => setForm((f) => ({ ...f, genre: e.target.value }))} /></label>
        <label>Year <input inputMode="numeric" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))} /></label>
        {error && <p className="warn">{error}</p>}
        <p className="hint">Saved to the file itself — visible in other players and tag editors too.</p>
      </div>
      <div className="track-edit-actions">
        <button className="primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" disabled={saving} onClick={() => { setEditing(false); setError(null); setForm(formFor(track)); resetArtwork(); }}>Cancel</button>
      </div>
    </div>;
  }

  return <div className="playlist-track-info track-info-with-intelligence"><ArtTile track={track} size={64} /><div><b>{track.title}</b><p>{track.artist} · {track.album}</p><span>{track.genre} · {track.bpm ?? "?"} BPM · {track.key ?? "Unknown key"} · {duration(track.durationMs)}</span>
    {format && <p className="track-format">
      {format.toUpperCase()} file{EMBEDDED_CUE_FORMATS.has(format) ? " · supports embedded hot cues" : " · embedded hot cues not supported for this format (MP3, WAV only)"}
    </p>}
    {track.source === "local" && <p className="track-path" title={track.ref}>{track.ref}</p>}
    {track.unavailableReason && <p>{track.unavailableReason}</p>}</div>
    {canEdit && <button onClick={() => setEditing(true)}>Edit</button>}
    <button onClick={onClose}>Close</button><TrackIntelligenceEditor track={track} /></div>;
}

/** Stem badge state per ref: a deck actively loading/separating STEMS is the most current state for that ref — matches the Collection listing. */
function useStemCells() {
  const decks = useEngineState().decks;
  const stemIdx = useStemIndex();
  const stemProgress = useStemProgress();
  const liveStemByRef = useMemo(() => {
    const map = new Map<string, { status: "loading" | "analysing"; progress: number }>();
    for (const d of decks) {
      if (d.track && (d.stems.status === "loading" || d.stems.status === "analysing")) map.set(d.track.ref, { status: d.stems.status, progress: d.stems.progress });
    }
    return map;
  }, [decks]);
  return { stemIdx, stemProgress, liveStemByRef };
}
type StemCells = ReturnType<typeof useStemCells>;

/** The standard track-listing columns (Title → Added), shared by playlists and the Auto DJ queue so they stay in step with the Collection. */
const TRACK_COLUMN_HEADERS = <><th>Title</th><th>Artist</th><th>Album</th><th>Genre</th><th className="num">BPM</th><th>Key</th><th>Camelot</th><th className="num">Energy</th><th className="num">Match</th><th className="num">Time</th><th>Rating</th><th>Source</th><th>Stems</th><th>Added</th></>;
const TRACK_COLUMN_COUNT = 14;
type MatchResult = ReturnType<typeof compatibility> | null;
function TrackColumnCells({ trackRef, track, match, stems }: { trackRef: string; track: TrackInfo | null; match: MatchResult; stems: StemCells }) {
  const intelligence=useTrackIntelligenceState(), userEnergy=intelligence.records[trackRef]?.energy;
  return <>
    <td className="title-cell">{track?.title ?? trackRef}{track?.unavailableReason && <span className="warn"> · Reconnect file</span>}</td><td>{track?.artist}</td><td>{track?.album}</td><td>{intelligence.records[trackRef]?.genre ?? track?.genre ?? ""}</td><td className="num">{track?.bpm?.toFixed(1) ?? "—"}</td><td>{track?.key ?? "—"}</td><td>{track?.camelot ?? "—"}</td><td className="num"><EnergyIndicator value={userEnergy ?? track?.energy} estimated={userEnergy == null} confidence={userEnergy == null ? track?.analysisConfidence : undefined} compact /></td><td className="num" title={match?.reasons.join(" · ") ?? ""}>{match ? `${match.score}%` : "—"}</td><td className="num">{duration(track?.durationMs)}</td><td>{track && <PlaylistStars track={track} />}</td><td>{track && <span className="source-badge">LOCAL</span>}</td>
    <td className="stems-cell">{track && <StemBadge stem={stems.stemIdx[track.ref]} stemProgress={stems.stemProgress[track.ref]} liveStem={stems.liveStemByRef.get(track.ref)} />}</td>
    <td className="hint">{track?.addedAt ? new Date(track.addedAt).toLocaleDateString() : ""}</td>
  </>;
}

export function PlaylistView({ id, onOpen, onQueue, onOpenSpotifyLocal }: { id: string; onOpen: (id: string) => void; onQueue: () => void; onOpenSpotifyLocal?: (jobId: string) => void }) {
  const app = useApp();
  const { playlists, library, engine, autoDJ } = app;
  const { settings: autoSettings } = useAutoDJ();
  const ps = usePlaylists();
  const libraryState = useLibraryState();
  // Load destinations: A/B in 2 DECK mode, A–D in 4 DECK mode.
  const decks = useWorkspaceDecks();
  const stems = useStemCells();
  const stemIdx = stems.stemIdx;
  const p = ps.playlists.find((p) => p.id === id);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [info, setInfo] = useState<TrackInfo | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const fallbackMenuPos = useMenuPosition(menu?.x ?? 0, menu?.y ?? 0);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState({ minBpm: "", maxBpm: "", key: "", genre: "", minEnergy: "", maxEnergy: "" });
  const genres = useMemo(() => [...new Set(libraryState.tracks.map((t) => t.genre).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b)), [libraryState.tracks]);
  useEffect(() => { setSelected([]); setName(null); setDeleting(false); setInfo(null); }, [id]);
  useEffect(() => {
    const port = { moveSelection: (delta: number) => {
      const refs = playlists.get(id)?.refs ?? [];
      const at = refs.indexOf(library.getSelected()?.ref ?? "");
      const ref = refs[Math.max(0, Math.min(refs.length - 1, at + delta))];
      setSelected(ref ? [ref] : []);
      library.select(library.getState().tracks.findIndex((t) => t.ref === ref));
    }, getSelected: () => library.getByRef(selected[0] ?? p?.refs[0] ?? "") };
    app.browser.setActive(port);
    return () => app.browser.setActive(library);
  }, [app.browser, library, playlists, id, selected, p?.refs]);
  if (!p) return <div className="provider-msg">Create or choose a playlist to prepare your set.</div>;
  const sum = PlaylistStore.summary(p, (r) => library.getByRef(r) ?? undefined);
  const q = query.trim().toLocaleLowerCase();
  const visible = p.refs.map((ref, index) => ({ ref, index, track: library.getByRef(ref) })).filter(({ ref, track }) => {
    if (!track) return !q || ref.toLocaleLowerCase().includes(q);
    const text = [track.title, track.artist, track.genre, track.key, track.camelot, track.bpm, track.energy].join(" ").toLocaleLowerCase();
    if (q && !text.includes(q)) return false;
    const minBpm = Number(filters.minBpm), maxBpm = Number(filters.maxBpm), minEnergy = Number(filters.minEnergy), maxEnergy = Number(filters.maxEnergy);
    if (filters.minBpm && (track.bpm == null || track.bpm < minBpm)) return false;
    if (filters.maxBpm && (track.bpm == null || track.bpm > maxBpm)) return false;
    if (filters.minEnergy && (track.energy == null || track.energy < minEnergy)) return false;
    if (filters.maxEnergy && (track.energy == null || track.energy > maxEnergy)) return false;
    if (filters.key && !`${track.key ?? ""} ${track.camelot ?? ""}`.toLocaleLowerCase().includes(filters.key.toLocaleLowerCase())) return false;
    if (filters.genre && !(track.genre ?? "").toLocaleLowerCase().includes(filters.genre.toLocaleLowerCase())) return false;
    return true;
  });
  const clearFilters = () => { setQuery(""); setFilters({ minBpm: "", maxBpm: "", key: "", genre: "", minEnergy: "", maxEnergy: "" }); };
  const importFiles = async (reconnect = false) => {
    try { const refs = await app.platform.pickAudioFiles(); await app.addFiles(refs); if (!reconnect) playlists.addTracks(id, refs.map((r) => r.ref)); }
    catch (err) { app.log.warn("library", String(err)); }
  };
  const drop = (e: React.DragEvent, at = p.refs.length) => {
    e.preventDefault(); e.stopPropagation();
    try {
      const move = JSON.parse(e.dataTransfer.getData(PLAYLIST_MOVE) || "null") as { id: string; from: number } | null;
      if (move?.id === id) { playlists.move(id, move.from, at); return; }
    } catch { /* external drag */ }
    playlists.addTracks(id, draggedRefs(e.dataTransfer).filter((r) => !!library.getByRef(r)), at);
    const files = [...e.dataTransfer.files];
    if (files.length) void app.platform.refsFromDrop(files).then(async (refs) => { await app.addFiles(refs); playlists.addTracks(id, refs.map((r) => r.ref), at); }).catch((err) => app.log.warn("library", String(err)));
  };
  const select = (ref: string, e: React.MouseEvent) => {
    if (e.shiftKey && selected.length) {
      const a = p.refs.indexOf(selected[0]), b = p.refs.indexOf(ref);
      setSelected(p.refs.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else setSelected(e.ctrlKey || e.metaKey ? selected.includes(ref) ? selected.filter((r) => r !== ref) : [...selected, ref] : [ref]);
    library.select(library.getState().tracks.findIndex((t) => t.ref === ref));
    // If Track information is already open, keep it showing whichever track is now selected.
    setInfo((cur) => { if (!cur) return cur; const t = library.getByRef(ref); return t ?? cur; });
  };
  const reference = decks.find((deck) => deck.playing)?.track ?? library.getSelected();
  const selectedTrack = selected.length ? library.getByRef(selected[0]) : null;
  const trackMatch = (track: TrackInfo) => reference && reference.ref !== track.ref ? compatibility(reference, track, app.preparation.forRef(reference.ref), app.preparation.forRef(track.ref)) : null;
  return <div className="library playlist-view" onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e)}>
    <div className="library-controls">
    <div className="toolbar playlist-toolbar">
      {name === null ? <b className="playlist-title">{p.name}</b> : <form onSubmit={(e) => { e.preventDefault(); playlists.rename(id, name); setName(null); }}><input aria-label="Rename playlist" autoFocus value={name} onChange={(e) => setName(e.target.value)} /><button>Save name</button><button type="button" onClick={() => setName(null)}>Cancel</button></form>}
      <span>{sum.count} tracks · {duration(sum.durationMs)}{sum.missing ? ` · ${sum.missing} missing` : ""}</span>
      <button onClick={() => setName(p.name)}>Rename</button>
      <button onClick={() => { const copy = playlists.duplicate(id); if (copy) onOpen(copy.id); }}>Duplicate</button>
      <button onClick={() => app.collections.createCrate(p.name, p.refs)}>Create Crate</button>
      <ExportPackageButton items={[{ kind: "playlist", id }]} />
      <button onClick={() => setDeleting(true)}>Delete playlist</button>
      {deleting && <div className="playlist-delete-confirm playlist-delete-confirm-inline" role="alert"><strong>Delete “{p.name}”?</strong><span>Tracks and audio files stay in your library.</span><button className="danger delete-confirm-action" onClick={() => void playlists.remove(id)}>🗑 Delete playlist</button><button className="cancel prominent-cancel" onClick={() => setDeleting(false)}>✕ Cancel — keep playlist</button></div>}
      <button onClick={() => void importFiles()}>+ Add local files</button>
      {app.platform.kind === "browser" && <button onClick={() => void importFiles(true)}>Reconnect files</button>}
      <TrackDiscoveryActions track={selectedTrack} tracks={library.getState().tracks} />
      <button className={`shuffle-toggle${autoSettings.shuffle ? " active" : ""}`} aria-pressed={autoSettings.shuffle} title="Shuffle track order when Auto DJ starts or repeats this playlist" onClick={() => autoDJ.configure({ shuffle: !autoSettings.shuffle })}>🔀 Shuffle</button>
      <button className="primary" disabled={!p.refs.length} onClick={() => { void app.autoDJ.start(id); onQueue(); }}>▶ START AUTO DJ</button>
      <button disabled={!selected.length} onClick={() => { void app.autoDJ.start(id, selected[0]); onQueue(); }}>Start from selected</button>
    </div>
    <div className="playlist-filters" role="search" aria-label="Filter playlist tracks">
      <input className="search-input" aria-label="Search playlist tracks" placeholder="Search title, artist, BPM, key, genre or energy…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <input type="number" aria-label="Minimum BPM" placeholder="Min BPM" value={filters.minBpm} onChange={(e) => setFilters({ ...filters, minBpm: e.target.value })} />
      <input type="number" aria-label="Maximum BPM" placeholder="Max BPM" value={filters.maxBpm} onChange={(e) => setFilters({ ...filters, maxBpm: e.target.value })} />
      <input aria-label="Key" placeholder="Key" value={filters.key} onChange={(e) => setFilters({ ...filters, key: e.target.value })} />
      <select aria-label="Genre" value={filters.genre} onChange={(e) => setFilters({ ...filters, genre: e.target.value })}><option value="">Genre</option>{genres.map((g) => <option key={g} value={g}>{g}</option>)}</select>
      <input type="number" min="1" max="10" aria-label="Minimum energy" placeholder="Min energy" value={filters.minEnergy} onChange={(e) => setFilters({ ...filters, minEnergy: e.target.value })} />
      <input type="number" min="1" max="10" aria-label="Maximum energy" placeholder="Max energy" value={filters.maxEnergy} onChange={(e) => setFilters({ ...filters, maxEnergy: e.target.value })} />
      <button onClick={clearFilters}>Clear</button><span className="hint">{visible.length} of {p.refs.length} tracks</span>
    </div>
    {onOpenSpotifyLocal && <LinkedPlaylistBanner playlistId={id} onOpen={onOpenSpotifyLocal} />}
    <div className="toolbar"><button onClick={() => setSelected(visible.map((x) => x.ref))}>Select visible</button><span>{selected.length} selected</span><button disabled={!selected.length} onClick={() => { playlists.removeAt(id, selected.map((r) => p.refs.indexOf(r))); setSelected([]); }}>Remove from playlist</button><PlaylistActions refs={selected} /></div>
    </div>
    <div className="table-wrap"><table className="tracks"><thead><tr><th />{TRACK_COLUMN_HEADERS}<th>Load</th></tr></thead><tbody>
      {visible.map(({ ref, index: i, track }) => {
        return <tr key={`${i}:${ref}`} className={selected.includes(ref) ? "selected" : ""} draggable onClick={(e) => select(ref, e)}
          tabIndex={0} aria-selected={selected.includes(ref)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected([ref]); } if (e.key === "Delete") { playlists.removeAt(id, [i]); setSelected((s) => s.filter((r) => r !== ref)); } }}
          onDoubleClick={() => { const deck = decks.findIndex((d) => !d.playing); if (track && deck >= 0) void engine.loadTrack(deck, track); }}
          onDragStart={(e) => { e.dataTransfer.setData(PLAYLIST_MOVE, JSON.stringify({ id, from: i })); e.dataTransfer.setData(TRACK_REFS, JSON.stringify(selected.includes(ref) ? selected : [ref])); if (track) e.dataTransfer.setData("application/x-dbdj-track", JSON.stringify(track)); e.dataTransfer.effectAllowed = "copyMove"; }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, i)}
          onContextMenu={(e) => { e.preventDefault(); if (!selected.includes(ref)) setSelected([ref]); setInfo((cur) => { if (!cur) return cur; const t = library.getByRef(ref); return t ?? cur; }); setMenu({ x: e.clientX, y: e.clientY }); }}>
          <td>{track && <PreviewArtTile track={track} size={22} />}</td><TrackColumnCells trackRef={ref} track={track ?? null} match={track ? trackMatch(track) : null} stems={stems} />
          <td className="row-actions" onClick={(e) => e.stopPropagation()}>{decks.map((d, deck) => { const onDeck = !!track && d.track?.ref === track.ref; return <button key={deck} className={`tiny deck-${deckCssLetter(deck)}-btn ${onDeck ? "on-deck" : ""}`} aria-label={`${onDeck ? `Loaded on Deck ${deckLetter(deck)}. ` : ""}Load ${track?.title ?? "track"} to Deck ${deckLetter(deck)}`} disabled={!track || d.playing || !!track.unavailableReason} onClick={() => track && void engine.loadTrack(deck, track)}>{onDeck ? "●" : "→"} {deckLetter(deck)}</button>; })}<button disabled={!track} onClick={() => app.autoDJ.add([ref])}>Queue</button>{(!track || track.unavailableReason) && <button onClick={() => void importFiles(true)}>Locate…</button>}<button disabled={i === 0} onClick={() => playlists.move(id, i, i - 1)}>↑</button><button disabled={i === p.refs.length - 1} onClick={() => playlists.move(id, i, i + 2)}>↓</button><button onClick={() => playlists.removeAt(id, [i])}>Remove</button></td>
        </tr>;
      })}
      {p.refs.length > 0 && visible.length === 0 && <tr><td colSpan={TRACK_COLUMN_COUNT + 2} className="empty">No tracks match these filters. <button onClick={clearFilters}>Clear filters</button></td></tr>}
      <tr onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e)}><td colSpan={TRACK_COLUMN_COUNT + 2} className="empty">{p.refs.length ? "Drop here to move to the end" : "Drop library tracks or local files here. Use Ctrl/⌘ or Shift to select multiple tracks."}</td></tr>
    </tbody></table></div>
    {info && <TrackDetails track={library.getByRef(info.ref) ?? info} onClose={() => setInfo(null)} />}
    {menu && (selectedTrack
      ? <TrackMenu
          x={menu.x} y={menu.y} track={selectedTrack} refs={selected} cached={!!stemIdx[selectedTrack.ref]}
          onInfo={() => setInfo(selectedTrack)} onClose={() => setMenu(null)}
          extra={<button onClick={() => { playlists.removeAt(id, selected.map((r) => p.refs.indexOf(r))); setSelected([]); setMenu(null); }}>Remove from playlist</button>}
        />
      : <div ref={fallbackMenuPos.ref} className="ctx-menu" style={fallbackMenuPos.style}><PlaylistActions refs={selected} onDone={() => setMenu(null)} /><hr/><button onClick={() => { playlists.removeAt(id, selected.map((r) => p.refs.indexOf(r))); setSelected([]); setMenu(null); }}>Remove from playlist</button><button onClick={() => setMenu(null)}>Close</button></div>
    )}
  </div>;
}

/** The playlist's own actions (rename, duplicate, delete, add files, Auto DJ), shown in the shared library toolbar row for a playlist. */
export function PlaylistHeaderActions({ id, selected, onOpen, onQueue }: { id: string; selected: string[]; onOpen: (id: string) => void; onQueue: () => void }) {
  const app = useApp(), { playlists, autoDJ } = app, { settings: autoSettings } = useAutoDJ(), ps = usePlaylists();
  const p = ps.playlists.find((x) => x.id === id);
  const [name, setName] = useState<string | null>(null), [deleting, setDeleting] = useState(false);
  useEffect(() => { setName(null); setDeleting(false); }, [id]);
  if (!p) return null;
  const importFiles = async (reconnect = false) => {
    try { const refs = await app.platform.pickAudioFiles(); await app.addFiles(refs); if (!reconnect) playlists.addTracks(id, refs.map((r) => r.ref)); }
    catch (err) { app.log.warn("library", String(err)); }
  };
  return <span className="playlist-header-actions">
    {name === null ? <button className="lib-tool" onClick={() => setName(p.name)}>Rename</button> : <form onSubmit={(e) => { e.preventDefault(); playlists.rename(id, name); setName(null); }}><input aria-label="Rename playlist" autoFocus value={name} onChange={(e) => setName(e.target.value)} /><button className="lib-tool">Save name</button><button type="button" className="lib-tool" onClick={() => setName(null)}>Cancel</button></form>}
    <button className="lib-tool" onClick={() => { const copy = playlists.duplicate(id); if (copy) onOpen(copy.id); }}>Duplicate</button>
    <button className="lib-tool" onClick={() => app.collections.createCrate(p.name, p.refs)}>Create Crate</button>
    <ExportPackageButton className="lib-tool" items={[{ kind: "playlist", id }]} />
    <button className="lib-tool" onClick={() => setDeleting(true)}>Delete…</button>
    <button className="lib-tool" onClick={() => void importFiles()}>+ Add local files</button>
    {app.platform.kind === "browser" && <button className="lib-tool" onClick={() => void importFiles(true)}>Reconnect files</button>}
    <button className={`lib-tool shuffle-toggle${autoSettings.shuffle ? " active" : ""}`} aria-pressed={autoSettings.shuffle} title="Shuffle track order when Auto DJ starts or repeats this playlist" onClick={() => autoDJ.configure({ shuffle: !autoSettings.shuffle })}>🔀 Shuffle</button>
    <button className="lib-tool primary" disabled={!p.refs.length} onClick={() => { void app.autoDJ.start(id); onQueue(); }}>▶ START AUTO DJ</button>
    <button className="lib-tool" disabled={!selected.length} onClick={() => { void app.autoDJ.start(id, selected[0]); onQueue(); }}>Start from selected</button>
    {deleting && <span className="playlist-delete-confirm playlist-delete-confirm-inline" role="alert"><strong>Delete “{p.name}”?</strong><span>Tracks and audio files stay in your library.</span><button className="danger delete-confirm-action" onClick={() => void playlists.remove(id)}>🗑 Delete playlist</button><button className="cancel prominent-cancel" onClick={() => setDeleting(false)}>Cancel</button></span>}
  </span>;
}

export function AutoDJQueue() {
  const app = useApp();
  const { autoDJ, library, playlists } = app;
  const s = useAutoDJ();
  useLibraryState();
  usePlaylists();
  const stems = useStemCells();
  const [info, setInfo] = useState<TrackInfo | null>(null);
  // Selection is by queue position (a ref can be queued twice). Any queue change shifts positions, so it clears.
  const [selected, setSelected] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  useEffect(() => { setSelected([]); setAnchor(null); }, [s.upcoming]);
  const current = s.current ? library.getByRef(s.current) : null;
  const editable = !s.queueLocked;
  const select = (i: number, e: React.MouseEvent) => {
    if (e.shiftKey && anchor !== null) {
      const lo = Math.min(anchor, i), hi = Math.max(anchor, i);
      setSelected(Array.from({ length: hi - lo + 1 }, (_, k) => lo + k));
      return;
    }
    setAnchor(i);
    setSelected((cur) => e.ctrlKey || e.metaKey ? cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i] : [i]);
  };
  const selectedRefs = [...selected].sort((a, b) => a - b).map((i) => s.upcoming[i]).filter((r): r is string => !!r);
  const allSelected = s.upcoming.length > 0 && selected.length === s.upcoming.length;
  // In a queue, the useful match is against the track each one will be mixed out of: Now Playing for NEXT, then the row above.
  const matchAfter = (prev: TrackInfo | null | undefined, track: TrackInfo | null | undefined): MatchResult =>
    prev && track && prev.ref !== track.ref ? compatibility(prev, track, app.preparation.forRef(prev.ref), app.preparation.forRef(track.ref)) : null;
  return <div className="library auto-queue" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (!e.dataTransfer.types.includes(QUEUE_MOVE)) autoDJ.add(draggedRefs(e.dataTransfer)); }}>
    <div className="toolbar"><b>Auto DJ Queue {s.playlistId && `· ${playlists.get(s.playlistId)?.name ?? "Deleted playlist"}`}</b><span className="hint">Queue edits leave your playlist unchanged.</span><button disabled={!s.playlistId || !playlists.get(s.playlistId)} onClick={() => autoDJ.saveToPlaylist()}>Save queue back to playlist</button></div>
    <AutoDJControls />
    {app.platform.kind === "browser" && <div className="toolbar"><button onClick={() => { void app.platform.pickAudioFiles().then((refs) => app.addFiles(refs)).catch((err) => app.log.warn("library", String(err))); }}>Reconnect files</button><span className="hint">Select the original files, then resume Auto DJ.</span></div>}
    <AutoSettings />
    <div className="queue-now"><b>NOW PLAYING · DECK {s.deck ? "B" : "A"}</b>{current ? <><ArtTile track={current} size={40} /><span>{current.title} · {current.artist}</span><button onClick={() => setInfo(current)}>Info</button>{s.upcoming[0] && <button title="Open this change in AI Set Studio's Transition Lab to prepare how it blends" onClick={() => openStudio({ tab: "lab", outRef: current.ref, inRef: s.upcoming[0] })}>⇄ Transition Lab: now → next</button>}{s.prepared && <span className="hint">★ Prepared: {s.prepared.name}</span>}</> : <span>Open a playlist and select START AUTO DJ.</span>}</div>
    {s.status !== "OFF" && <AutoDJGridFix />}{s.plan && <div className="hint queue-plan">{s.plan.kind} · {s.plan.seconds.toFixed(1)}s · Mix-out {duration(s.plan.mixOut * 1000)} · Mix-in {duration(s.plan.mixIn * 1000)} · {s.plan.reason}</div>}
    <div className="toolbar queue-selection">
      <button disabled={!s.upcoming.length || allSelected} onClick={() => { setSelected(s.upcoming.map((_, i) => i)); setAnchor(0); }}>Select all</button>
      <button disabled={!selected.length} onClick={() => { setSelected([]); setAnchor(null); }}>Clear selection</button>
      <span>{selected.length} selected</span>
      <button disabled={!editable || !selected.length} onClick={() => autoDJ.playNextAt(selected)}>Play Next</button>
      <button disabled={!editable || !selected.length} onClick={() => autoDJ.removeAt(selected)}>Remove from queue</button>
      <select aria-label="Add selected queue tracks to playlist" value="" disabled={!selectedRefs.length} onChange={(e) => {
        if (e.target.value === "__new") playlists.create("New Playlist", selectedRefs);
        else playlists.addTracks(e.target.value, selectedRefs);
      }}>
        <option value="" disabled>Add to Playlist…</option>
        <option value="__new">Create New Playlist</option>
        {playlists.getState().playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <span className="hint">Click, Ctrl/⌘-click or Shift-click rows to select.</span>
    </div>
    <div className="table-wrap"><table className="tracks"><thead><tr><th>Queue</th><th />{TRACK_COLUMN_HEADERS}<th>Actions</th></tr></thead><tbody>
      {s.upcoming.map((ref, i) => { const t = library.getByRef(ref); const prev = i === 0 ? current : library.getByRef(s.upcoming[i - 1]); return <tr key={`${i}:${ref}`} className={selected.includes(i) ? "selected" : ""} aria-selected={selected.includes(i)} onClick={(e) => select(i, e)} draggable={editable} onDragStart={(e) => { e.dataTransfer.setData(QUEUE_MOVE, String(i)); e.dataTransfer.effectAllowed = "move"; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (!e.dataTransfer.types.includes(QUEUE_MOVE)) return; e.preventDefault(); e.stopPropagation(); autoDJ.move(Number(e.dataTransfer.getData(QUEUE_MOVE)), i); }}>
        <td>{i === 0 ? `NEXT · DECK ${s.deck ? "A" : "B"}` : `UPCOMING ${i}`}</td><td>{t && <PreviewArtTile track={t} size={22} />}</td><TrackColumnCells trackRef={ref} track={t ?? null} match={matchAfter(prev, t)} stems={stems} /><td className="row-actions" onClick={(e) => e.stopPropagation()}><button disabled={!editable || i === 0} onClick={() => autoDJ.playNext(i)}>Play Next</button><button disabled={!editable || i === 0} onClick={() => autoDJ.move(i, i - 1)}>↑</button><button disabled={!editable || i === s.upcoming.length - 1} onClick={() => autoDJ.move(i, i + 2)}>↓</button><button disabled={!editable} onClick={() => autoDJ.remove(i)}>Remove</button><button disabled={!t} onClick={() => setInfo(t)}>Info</button></td>
      </tr>; })}
      <tr onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (!e.dataTransfer.types.includes(QUEUE_MOVE)) return; e.preventDefault(); e.stopPropagation(); autoDJ.move(Number(e.dataTransfer.getData(QUEUE_MOVE)), s.upcoming.length); }}><td colSpan={TRACK_COLUMN_COUNT + 3} className="empty">Drop library tracks to add to the queue; drag queue tracks here to move to the end.</td></tr>
    </tbody></table></div>{info && <TrackDetails track={info} onClose={() => setInfo(null)} />}
  </div>;
}

/** Auto DJ can only Beat Mix decks whose grids are trusted: say which deck isn't, with a direct way to fix it. */
function AutoDJGridFix() {
  const decks = useEngineState().decks;
  const bad = decks.filter((d) => d.status === "ready" && d.track && !gridReliable(d.beatGrid));
  if (!bad.length) return null;
  return (
    <div className="hint queue-grid-fix">
      ⚠ Beat Mix needs a trusted beat grid on both decks:
      {bad.map((d) => <button key={d.index} className="tiny" onClick={() => openGridEditor(d.index)} title={`Open Deck ${deckLetter(d.index)}'s Beat grid editor`}>Fix Deck {deckLetter(d.index)} grid…</button>)}
    </div>
  );
}
