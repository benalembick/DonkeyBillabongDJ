/**
 * The centre panel of the Music Library: one track browser for built-in collections, review queues
 * and crates, with a permanent single-line search/filter toolbar.
 *
 * It is the former `LocalView`, generalised: the same virtualised table, row handlers, match scoring,
 * track menu, drag payloads and Phase 2 metadata — only the toolbar was rebuilt and a crate scope was
 * added (so crates get the same columns, energy, colour and tag display as the whole collection).
 */
import { openAssistant } from "./assistantHooks";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TrackInfo } from "../../core/engine/types";
import { compatibility } from "../../analysis/discovery";
import { activeFilterCount, chipActive, COLLECTION_LABEL, EMPTY_FILTERS, gridRank, inCollection, passesFilters, QUICK_CHIPS, toggleChip, type LibraryFilters, type LocalCollection } from "../../library/collectionFilters";
import type { TrackIntelligence } from "../../library/TrackIntelligenceStore";
import { filterTracks, sortTracks } from "../../library/query/evaluate";
import { emptyQuery, type Query } from "../../library/query/model";
import { parseText, textMatchesTokens } from "../../library/query/search";
import { smartMembers } from "../../library/query/smart";
import { crateToM3U8, safePlaylistName } from "../../library/m3u8";
import { findPreparationQueue, PREPARATION_QUEUE_NAME } from "../../library/preparationQueue";
import { AddToLibraryIcon } from "../NavIcons";
import { CollectionActions, useCollections } from "../CollectionPanel";
import { useApp, useLibraryState } from "../context";
import { deckCssLetter } from "../deckTheme";
import { useFrameStore, useTick } from "../hooks";
import { PlaylistActions, TRACK_REFS, TrackDetails, usePlaylists } from "../PlaylistPanel";
import { PreviewArtTile, useHeadphonePreview } from "../PreviewArt";
import { StemBadge, stemRank } from "../StemBadge";
import { useStemIndex, useStemProgress } from "../stemHooks";
import { TrackDiscoveryActions } from "../TrackDiscoveryActions";
import { BulkIntelligenceEditor, EnergyIndicator, useTrackIntelligenceState } from "../TrackIntelligence";
import { TrackMenu } from "../TrackMenu";
import { useWorkspace } from "../workspaceHooks";
import { COLUMNS, COLUMNS_KEY, loadColumns, PRESETS, type ColumnId, type SortKey } from "./columns";
import { recordSearch, setLibraryPrefs, useLibraryPrefs, DEFAULT_QUICK_FILTERS, QUICK_FILTER_IDS } from "./libraryPrefs";
import { ActiveChips, AdvancedPanel, DeckMatchPanel, deckMatchConditions, filterChips, queryChips, SavedSearchesPanel, useNames, WhyDialog, type Chip, type DeckMatch } from "./AdvancedSearch";
import { useRuleNames, type EditorSeed } from "./SmartCrateEditor";
import { useQueryContext, useSmartResult } from "./smartHooks";
import { formatDuration } from "./PreparationQueue";
import { Popover } from "./Popover";
import { fixGridFor } from "../gridEditorStore";

export type BrowserScope = { kind: "collection"; collection: LocalCollection } | { kind: "crate"; crateId: string } | { kind: "playlist"; playlistId: string }
  /** A fixed, read-only list of tracks (e.g. an Event Set stage's candidates) shown with the shared toolbar, search, filters and columns. */
  | { kind: "refs"; key: string; label: string; refs: readonly string[] };

export function fmtDuration(ms?: number): string {
  if (!ms) return "—";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** One engine value as a primitive, re-rendering only when it changes — not on every engine update. */
function useEngineValue<T extends string | number | null>(read: (s: ReturnType<ReturnType<typeof useApp>["engine"]["getState"]>) => T): T {
  const { engine } = useApp();
  return useFrameStore(useCallback((cb) => engine.on("state", cb), [engine]), () => read(engine.getState()));
}
function useFreeDeck(): number | null {
  return useEngineValue((s) => { const i = s.decks.findIndex((d) => !d.playing); return i >= 0 ? i : null; });
}
const usePlayingFlags = () => useEngineValue((s) => s.decks.map((d) => (d.playing ? "1" : "0")).join(""));
const useLoadedRefs = () => useEngineValue((s) => s.decks.map((d) => d.track?.ref ?? "").join("\0"));

// ─────────────────────────────── columns ───────────────────────────────

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <span className="stars" onClick={(e) => e.stopPropagation()}>
      {[1, 2, 3, 4, 5].map((n) => <button key={n} className={n <= value ? "on" : ""} onClick={() => onChange(n === value ? 0 : n)} aria-label={`${n} stars`}>★</button>)}
    </span>
  );
}

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The Grid column: what kind of beat grid a track has, a warning when the audit found a problem, and a click to fix it. */
const GRID_BADGE: Record<string, { text: string; cls: string }> = {
  analysed: { text: "✓ Auto", cls: "ok" }, manual: { text: "✎ Hand", cls: "manual" }, unreliable: { text: "⚠ Weak", cls: "warn" }, none: { text: "— None", cls: "none" },
};
function GridBadge({ t, onFix }: { t: TrackInfo; onFix: (t: TrackInfo) => void }) {
  if (t.source !== "local" || !t.gridStatus) return <span className="grid-badge none" title={t.source === "local" ? "Not analysed yet — no beat grid" : "Beat grids are for local files"}>—</span>;
  const b = t.gridWarning ? { text: t.gridWarning === "octave" ? "⚠ ×2 / ÷2?" : "⚠ Off grid", cls: "alert" } : GRID_BADGE[t.gridStatus] ?? GRID_BADGE.none;
  const fix = t.gridFix === "analysed" ? " Right-click → Apply suggested grid fix to use the analysed grid." : t.gridFix ? " Right-click → Apply suggested grid fix to switch octave." : "";
  return <button className={`grid-badge ${b.cls}`} title={`${t.gridNote ?? ""}${fix} Click to open the beat grid editor.`} onClick={(e) => { e.stopPropagation(); onFix(t); }}>{b.text}</button>;
}
const ROW_OVERSCAN = 12;

interface RowHandlers {
  click: (t: TrackInfo, e: React.MouseEvent) => void;
  doubleClick: (t: TrackInfo) => void;
  dragStart: (t: TrackInfo, e: React.DragEvent) => void;
  contextMenu: (t: TrackInfo, e: React.MouseEvent) => void;
  rate: (t: TrackInfo, n: number) => void;
  /** Open the beat grid editor for a track (loads it onto a free deck when it isn't on one). */
  fixGrid: (t: TrackInfo) => void;
  /** Drag-to-reorder inside a manual crate / playlist. dragOver returns true when it accepted the drag. */
  dragOver: (t: TrackInfo, e: React.DragEvent<HTMLTableRowElement>) => void;
  dragLeave: (e: React.DragEvent<HTMLTableRowElement>) => void;
  drop: (t: TrackInfo, e: React.DragEvent<HTMLTableRowElement>) => void;
}

type TagLookup = Map<string, { name: string; color: string | null }>;

/** One library row; re-renders only when its own track, selection, columns or match changes. */
const TrackRow = memo(function TrackRow({ track: t, cols, position, intelligence, tagLookup, selected, matchScore, matchReasons, stem, stemProgress, liveStem, handlers }: {
  track: TrackInfo; cols: ReadonlySet<ColumnId>; position: number | null; selected: boolean; matchScore: number | null; matchReasons?: string; stem?: "complete" | "partial"; stemProgress?: number;
  intelligence?: TrackIntelligence; tagLookup: TagLookup;
  liveStem?: { status: "loading" | "analysing"; progress: number };
  handlers: RowHandlers;
}) {
  const tags = (intelligence?.tagIds ?? []).map((id) => tagLookup.get(id)).filter((x): x is { name: string; color: string | null } => !!x);
  return (
    <tr
      className={`track-row ${selected ? "selected" : ""}${intelligence?.color ? " has-color" : ""}`}
      style={intelligence?.color ? { ["--track-color" as string]: intelligence.color } : undefined}
      onClick={(e) => handlers.click(t, e)}
      onDoubleClick={() => handlers.doubleClick(t)}
      draggable
      onDragStart={(e) => handlers.dragStart(t, e)}
      onDragOver={(e) => handlers.dragOver(t, e)}
      onDragLeave={handlers.dragLeave}
      onDrop={(e) => handlers.drop(t, e)}
      onContextMenu={(e) => handlers.contextMenu(t, e)}
    >
      {position !== null && <td className="num col-pos">{position}</td>}
      {cols.has("art") && <td className="col-art"><PreviewArtTile track={t} size={22} /></td>}
      {cols.has("title") && <td className="title-cell">{t.title}{t.unavailableReason && <span className="warn"> · Reconnect file</span>}</td>}
      {cols.has("artist") && <td>{t.artist}</td>}
      {cols.has("album") && <td>{t.album}</td>}
      {cols.has("genre") && <td>{intelligence?.genre ?? t.genre ?? ""}</td>}
      {cols.has("bpm") && <td className="num">{t.bpm ? t.bpm.toFixed(1) : "—"}</td>}
      {cols.has("grid") && <td className="grid-cell"><GridBadge t={t} onFix={handlers.fixGrid} /></td>}
      {cols.has("key") && <td>{t.key ?? "—"}</td>}
      {cols.has("camelot") && <td>{t.camelot ?? "—"}</td>}
      {cols.has("energy") && <td className="num"><EnergyIndicator value={intelligence?.energy ?? t.energy} estimated={intelligence?.energy == null} confidence={intelligence?.energy == null ? t.analysisConfidence : undefined} compact /></td>}
      {cols.has("match") && <td className="num" title={matchReasons}>{matchScore ?? "—"}{matchScore !== null ? "%" : ""}</td>}
      {cols.has("time") && <td className="num">{fmtDuration(t.durationMs)}</td>}
      {cols.has("rating") && <td><Stars value={t.rating ?? 0} onChange={(n) => handlers.rate(t, n)} /></td>}
      {cols.has("source") && <td><span className="source-badge">LOCAL</span></td>}
      {cols.has("stems") && <td className="stems-cell"><StemBadge stem={stem} stemProgress={stemProgress} liveStem={liveStem} /></td>}
      {cols.has("added") && <td className="hint">{t.addedAt ? new Date(t.addedAt).toLocaleDateString() : ""}</td>}
      {cols.has("tags") && <td className="tags-cell" title={tags.map((x) => x.name).join(", ")}>{tags.slice(0, 2).map((x) => <span key={x.name} className="mini-tag" style={x.color ? { borderColor: x.color } : undefined}>{x.name}</span>)}{tags.length > 2 && <span className="mini-tag more">+{tags.length - 2}</span>}</td>}
      {cols.has("load") && <td className="row-actions"><LoadButtons track={t} /></td>}
    </tr>
  );
});

function AnalysisProgress() {
  const { analysis } = useApp();
  const s = useFrameStore(useCallback((cb) => analysis.on("change", cb), [analysis]), () => analysis.getState());
  if (!s.busy) return null;
  return <span className="lib-analysis"><span className="hint">Analysing {s.done + 1}/{s.total}: {s.current}</span><button onClick={() => analysis.cancelBatch()}>Cancel</button></span>;
}

export function LoadButtons({ track }: { track: TrackInfo }) {
  const { engine } = useApp();
  const playing = usePlayingFlags();
  const loaded = useLoadedRefs().split("\0");
  const { deckMode } = useWorkspace();
  return (
    <>
      {[...playing].map((flag, i) => {
        const L = String.fromCharCode(65 + i);
        const onDeck = loaded[i] === track.ref;
        if (i >= deckMode && !onDeck) return null;
        return (
          <button key={i} className={`tiny deck-${deckCssLetter(i)}-btn ${onDeck ? "on-deck" : ""}`} disabled={flag === "1"}
            title={`${onDeck ? `Loaded on deck ${L}` : ""}${onDeck && flag === "1" ? " · " : ""}${flag === "1" ? `Deck ${L} is playing` : onDeck ? " — load again" : `Load into deck ${L}`}`}
            onClick={(e) => { e.stopPropagation(); void engine.loadTrack(i, track); }}>
            {onDeck ? "●" : "→"} {L}
          </button>
        );
      })}
    </>
  );
}

/** Compact preview strip: reflects the existing headphone preview (same engine as the per-row 🎧 buttons). */
function PreviewBar() {
  const app = useApp();
  const s = useHeadphonePreview();
  useTick(s.status === "playing" ? 250 : 5000);
  const track = s.ref ? app.library.getByRef(s.ref) : null;
  const pos = s.status === "playing" ? app.preview.position() : null;
  const pct = track?.durationMs && pos != null ? Math.min(100, (pos * 1000 / track.durationMs) * 100) : 0;
  return (
    <div className={`library-preview${s.ref ? "" : " idle"}`} role="group" aria-label="Track preview">
      <span className="lp-label">PREVIEW</span>
      {s.ref && track ? <>
        <button className="tiny" aria-label="Stop preview" title="Stop preview" onClick={() => app.preview.stop()}>■</button>
        <span className="lp-title" title={track.title}>{s.status === "loading" ? "Loading… " : ""}{track.title}</span>
        <span className="lp-bar" aria-hidden><i style={{ width: `${pct}%` }} /></span>
      </> : <span className="lp-hint">{s.available ? "Hover a row's artwork and press 🎧 to audition it in the headphones" : "Headphone preview needs a 4-output controller (Settings → Audio → Routing)"}</span>}
    </div>
  );
}

// ─────────────────────────────── the browser ───────────────────────────────

export function TrackBrowser({ scope, heading, headingActions, sidebarOpen, queueOpen, onToggleSidebar, onToggleQueue, onManageTags, onOpenEditor, searchRef }: {
  scope: BrowserScope;
  /** Left side of the title line: the selected collection's name. */
  heading: React.ReactNode;
  /** Right side of the title line, given the current selection (e.g. crate options). */
  headingActions?: (selectedRefs: string[]) => React.ReactNode;
  sidebarOpen: boolean; queueOpen: boolean; onToggleSidebar: () => void; onToggleQueue: () => void; onManageTags: () => void;
  /** Open the Smart Crate editor (owned by MusicBrowser): edit an existing one, or create from a seed / saved search. */
  onOpenEditor?: (o: { crateId?: string; seed?: EditorSeed; placement?: "crate" | "search" }) => void;
  searchRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const app = useApp();
  const { library, platform, engine, log, browser } = app;
  const state = useLibraryState();
  const intelligence = useTrackIntelligenceState();
  const collections = useCollections();
  const freeDeck = useFreeDeck();
  const [dropping, setDropping] = useState(false);
  // Toolbar density follows the panel's own width (not the window's): the side panels can be any size.
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<"wide" | "medium" | "narrow">("wide");
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; setSize(w < 640 ? "narrow" : w < 1180 ? "medium" : "wide"); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [query, setQuery] = useState("");
  const [searchAll, setSearchAll] = useState(false);
  const scopeKey = scope.kind === "crate" ? `crate:${scope.crateId}` : scope.kind === "playlist" ? `playlist:${scope.playlistId}` : scope.kind === "refs" ? `refs:${scope.key}` : scope.collection;
  const crate = scope.kind === "crate" ? collections.collections.find((c) => c.id === scope.crateId && c.kind === "crate") : undefined;
  const isSmart = !!crate?.smart;
  const playlistState = usePlaylists();
  const playlist = scope.kind === "playlist" ? playlistState.playlists.find((p) => p.id === scope.playlistId) : undefined;
  /** Manual order: a normal crate or a playlist (smart crates are ordered by their rules). */
  const manual = (scope.kind === "crate" && !isSmart) || scope.kind === "playlist";
  const orderRefs = crate?.refs ?? playlist?.refs ?? (scope.kind === "refs" ? scope.refs : undefined);
  const smartResult = useSmartResult(crate);
  const qctx = useQueryContext();
  const names = useNames(), ruleNames = useRuleNames(crate?.id), prefs = useLibraryPrefs();
  const [advanced, setAdvanced] = useState<Query>(() => emptyQuery());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [deckMatch, setDeckMatch] = useState<DeckMatch | null>(null);
  const [folderScope, setFolderScope] = useState(false);
  const [userSorted, setUserSorted] = useState(false);
  const [why, setWhy] = useState<TrackInfo | null>(null);
  const defaultSort = (): { key: SortKey; dir: 1 | -1 } => scope.kind === "crate" || scope.kind === "playlist" || scope.kind === "refs" ? { key: "position", dir: 1 } : scope.collection === "recent" ? { key: "addedAt", dir: -1 } : scope.collection === "rated" ? { key: "rating", dir: -1 } : { key: "artist", dir: 1 };
  const [sort, setSort] = useState(defaultSort);
  useEffect(() => { setSort(defaultSort()); setSelectedRefs([]); setUserSorted(false); setFolderScope(false); setWhy(null); }, [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const stemIdx = useStemIndex();
  const stemProgress = useStemProgress();
  const stemLiveKey = useEngineValue((s) => s.decks.map((d) => `${d.track?.ref ?? ""}:${d.stems.status}:${Math.round(d.stems.progress * 100)}`).join("|"));
  const liveStemByRef = useMemo(() => {
    const map = new Map<string, { status: "loading" | "analysing"; progress: number }>();
    for (const d of engine.getState().decks) if (d.track && (d.stems.status === "loading" || d.stems.status === "analysing")) map.set(d.track.ref, { status: d.stems.status, progress: d.stems.progress });
    return map;
  }, [stemLiveKey, engine]);
  const [menu, setMenu] = useState<{ x: number; y: number; track: TrackInfo } | null>(null);
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);
  const [info, setInfo] = useState<TrackInfo | null>(null);
  const [bulkEditing, setBulkEditing] = useState(false);
  const [cols, setCols] = useState<Set<ColumnId>>(() => loadColumns());
  const chooseColumns = (ids: ColumnId[]) => { const next = new Set(ids); setCols(next); try { localStorage.setItem(COLUMNS_KEY, JSON.stringify([...next])); } catch { /* ignore */ } };
  const [filters, setFilters] = useState<LibraryFilters>(EMPTY_FILTERS);
  const setFilter = (patch: Partial<LibraryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const [minRating, setMinRating] = useState(1);
  const playingRef = useEngineValue((s) => s.decks.find((d) => d.playing)?.track?.ref ?? null);
  const playingTrack = useMemo(() => (playingRef ? engine.getState().decks.find((d) => d.track?.ref === playingRef)?.track ?? null : null), [playingRef, engine]);
  const reference = playingTrack ?? state.tracks[state.selected];
  const match = useCallback((t: TrackInfo) => reference && reference.ref !== t.ref ? compatibility(reference, t, app.preparation.forRef(reference.ref), app.preparation.forRef(t.ref)) : null, [reference, app.preparation]);
  const matchFilter = filters.minMatch && reference ? match : null;
  const genres = useMemo(() => [...new Set(state.tracks.map((t) => intelligence.records[t.ref]?.genre ?? t.genre).filter((g): g is string => !!g))].sort(COLLATOR.compare), [state.tracks, intelligence.revision]);
  const tagLookup = useMemo<TagLookup>(() => new Map(intelligence.tags.map((t) => [t.id, { name: t.name, color: t.color }])), [intelligence.tags]);
  const searching = query.trim() !== "";
  const filtersOn = activeFilterCount(filters);

  const scoped = useMemo(() => {
    if (scope.kind === "crate") return smartResult ? smartResult.tracks : (crate?.refs ?? []).map((ref) => library.getByRef(ref)).filter((t): t is TrackInfo => !!t);
    if (scope.kind === "playlist") return (playlist?.refs ?? []).map((ref) => library.getByRef(ref)).filter((t): t is TrackInfo => !!t);
    if (scope.kind === "refs") return scope.refs.map((ref) => library.getByRef(ref)).filter((t): t is TrackInfo => !!t);
    const now = Date.now();
    return state.tracks.filter((t) => inCollection(scope.collection, t, intelligence.records[t.ref], now, minRating));
  }, [scope, crate?.refs, playlist?.refs, smartResult, state.tracks, intelligence.revision, minRating, library]);
  const positions = useMemo(() => new Map((orderRefs ?? []).map((ref, i) => [ref, i + 1])), [orderRefs]);

  const effective = useMemo<Query>(() => ({ ...advanced, conditions: [...advanced.conditions, ...deckMatchConditions(deckMatch)] }), [advanced, deckMatch]);
  const advActive = effective.conditions.length > 0;
  const textQ = useMemo(() => parseText(query), [query]);
  const widened = searchAll && (searching || advActive);
  /** "This folder": every crate (manual or smart) under the open crate's folder, merged without duplicates. */
  const folderTracks = useMemo(() => {
    if (!folderScope || !crate?.parentId) return null;
    const ids = new Set<string>(), all = collections.collections;
    const visit = (p: string) => { for (const c of all) if (c.parentId === p && !ids.has(c.id)) { ids.add(c.id); if (c.kind === "folder") visit(c.id); } };
    visit(crate.parentId);
    const seen = new Set<string>(), out: TrackInfo[] = [];
    for (const c of all) if (ids.has(c.id) && c.kind === "crate") for (const t of c.smart ? smartMembers(c.smart, state.tracks, qctx).tracks : c.refs.map((r) => library.getByRef(r)).filter((x): x is TrackInfo => !!x)) if (!seen.has(t.ref)) { seen.add(t.ref); out.push(t); }
    return out;
  }, [folderScope, crate?.parentId, collections.collections, state.tracks, qctx, library]);

  const visible = useMemo(() => {
    let list = widened ? state.tracks : folderTracks ?? scoped;
    if (searching) list = list.filter((t) => textMatchesTokens(t, textQ));
    if (filtersOn) list = list.filter((t) => passesFilters(t, intelligence.records[t.ref], filters));
    if (matchFilter) list = list.filter((t) => (matchFilter(t)?.score ?? 0) >= Number(filters.minMatch));
    if (advActive) list = filterTracks(effective, list, qctx);
    if (!userSorted && advanced.sort?.length) return sortTracks(list, advanced.sort, qctx);
    const k = sort.key;
    if (k === "position") return list; // crate manual order
    if (k === "gridRank") return [...list].sort((a, b) => (gridRank(a) - gridRank(b)) * sort.dir);
    if (k === "stems") return [...list].sort((a, b) => (stemRank(a.ref, stemIdx, stemProgress) - stemRank(b.ref, stemIdx, stemProgress)) * sort.dir);
    return [...list].sort((a, b) => {
      const user = (t: TrackInfo) => k === "energy" ? intelligence.records[t.ref]?.energy : k === "genre" ? intelligence.records[t.ref]?.genre : undefined;
      const va = user(a) ?? (a as unknown as Record<string, unknown>)[k] ?? (typeof (b as unknown as Record<string, unknown>)[k] === "number" ? -1 : "");
      const vb = user(b) ?? (b as unknown as Record<string, unknown>)[k] ?? (typeof va === "number" ? -1 : "");
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : COLLATOR.compare(String(va), String(vb));
      return c * sort.dir;
    });
  }, [scoped, folderTracks, state.tracks, widened, searching, textQ, sort, filters, filtersOn, matchFilter, advActive, effective, advanced.sort, userSorted, qctx, stemIdx, stemProgress, intelligence.revision]);
  const totalMs = useMemo(() => visible.reduce((n, t) => n + (t.durationMs ?? 0), 0), [visible]);

  const selectedTrack = state.tracks[state.selected];
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const actionRefs = selectedRefs.length ? selectedRefs : selectedTrack ? [selectedTrack.ref] : [];

  // The controller's browse encoder / LOAD follow the on-screen order.
  useEffect(() => {
    const port = {
      moveSelection: (delta: number) => {
        const list = visibleRef.current;
        if (!list.length) return;
        const cur = list.findIndex((t) => t.ref === library.getSelected()?.ref);
        const next = list[Math.max(0, Math.min(list.length - 1, (cur < 0 ? 0 : cur + delta)))];
        library.select(library.getState().tracks.findIndex((t) => t.ref === next.ref));
      },
      getSelected: () => { const sel = library.getSelected(); return sel && visibleRef.current.some((t) => t.ref === sel.ref) ? sel : visibleRef.current[0] ?? null; },
    };
    browser.setActive(port);
    return () => browser.setActive(library);
  }, [browser, library]);

  // Virtualised list: only the rows in view (plus a margin) are in the page.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800 });
  const [rowH, setRowH] = useState(27);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let frame = 0;
    const update = () => { frame = 0; setViewport((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight })); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    update();
    return () => { el.removeEventListener("scroll", onScroll); ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  useLayoutEffect(() => {
    const row = wrapRef.current?.querySelector<HTMLTableRowElement>("tr.track-row");
    if (row && Math.abs(row.offsetHeight - rowH) > 0.5) setRowH(row.offsetHeight);
  });
  const first = Math.max(0, Math.floor(viewport.top / rowH) - ROW_OVERSCAN);
  const last = Math.min(visible.length, Math.ceil((viewport.top + viewport.height) / rowH) + ROW_OVERSCAN);

  useEffect(() => {
    const el = wrapRef.current;
    const sel = state.tracks[state.selected];
    if (!el || !sel) return;
    const i = visibleRef.current.findIndex((t) => t.ref === sel.ref);
    if (i < 0) return;
    const header = el.querySelector("thead")?.offsetHeight ?? 0;
    const top = header + i * rowH;
    if (top < el.scrollTop + header) el.scrollTop = top - header;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
  }, [state.selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedSet = useMemo(() => new Set(selectedRefs), [selectedRefs]);
  const reorderable = manual && !!orderRefs && sort.key === "position" && !searching && !filtersOn && !advActive;
  const live = useRef({ visible, selectedRefs, freeDeck, tracks: state.tracks, reorderable, orderRefs, crateId: crate?.id, playlistId: playlist?.id });
  live.current = { visible, selectedRefs, freeDeck, tracks: state.tracks, reorderable, orderRefs, crateId: crate?.id, playlistId: playlist?.id };
  const dragInList = useRef<string | null>(null);
  const rowHandlers = useMemo<RowHandlers>(() => ({
    click: (t, e) => {
      const { visible: vis, selectedRefs: refs, tracks } = live.current;
      if (e.shiftKey && refs.length) {
        const a = vis.findIndex((x) => x.ref === refs[0]), b = vis.indexOf(t);
        setSelectedRefs(vis.slice(Math.max(0, Math.min(a, b)), Math.max(a, b) + 1).map((x) => x.ref));
      } else setSelectedRefs(e.ctrlKey || e.metaKey ? refs.includes(t.ref) ? refs.filter((r) => r !== t.ref) : [...refs, t.ref] : [t.ref]);
      library.select(tracks.indexOf(t));
      setInfo((cur) => (cur ? t : cur));
    },
    doubleClick: (t) => {
      const fd = live.current.freeDeck;
      if (fd === null) log.warn("engine", "Both decks are playing — pause one to load.");
      else void engine.loadTrack(fd, t);
    },
    dragStart: (t, e) => {
      const refs = live.current.selectedRefs;
      // A single track dragged from inside a manual crate/playlist can be dropped on another row to reorder.
      const single = refs.includes(t.ref) ? refs : [t.ref];
      dragInList.current = live.current.reorderable && single.length === 1 && !!live.current.orderRefs?.includes(t.ref) ? t.ref : null;
      e.dataTransfer.setData("application/x-dbdj-track", JSON.stringify(t));
      e.dataTransfer.setData(TRACK_REFS, JSON.stringify(refs.includes(t.ref) ? refs : [t.ref]));
      e.dataTransfer.effectAllowed = "copy";
    },
    contextMenu: (t, e) => {
      e.preventDefault();
      library.select(live.current.tracks.indexOf(t));
      if (!live.current.selectedRefs.includes(t.ref)) setSelectedRefs([t.ref]);
      setInfo((cur) => (cur ? t : cur));
      setMenu({ x: e.clientX, y: e.clientY, track: t });
    },
    rate: (t, n) => void app.setRating(t.ref, n),
    fixGrid: (t) => void fixGridFor(app, t.ref),
    dragOver: (_t, e) => {
      // Only an in-list drag (the dragged track is already in this crate/playlist) reorders; anything else bubbles up to the "add tracks" drop.
      if (!live.current.reorderable || !dragInList.current || !e.dataTransfer.types.includes(TRACK_REFS)) return;
      e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
      const r = e.currentTarget.getBoundingClientRect(), after = e.clientY - r.top > r.height / 2;
      e.currentTarget.classList.toggle("drop-after", after); e.currentTarget.classList.toggle("drop-before", !after);
    },
    dragLeave: (e) => { e.currentTarget.classList.remove("drop-before", "drop-after"); },
    drop: (t, e) => {
      const el = e.currentTarget, after = el.classList.contains("drop-after");
      el.classList.remove("drop-before", "drop-after");
      const { reorderable: ok, orderRefs: order, crateId, playlistId } = live.current;
      if (!ok || !order || !dragInList.current) return;
      e.preventDefault(); e.stopPropagation(); setDropping(false);
      const dragged = dragInList.current; dragInList.current = null;
      const from = order.indexOf(dragged), over = order.indexOf(t.ref);
      if (from < 0 || over < 0 || dragged === t.ref) return;
      const insertAt = after ? over + 1 : over; // index in the list before removal
      if (crateId) app.collections.reorderTrack(crateId, from, insertAt > from ? insertAt - 1 : insertAt);
      else if (playlistId) app.playlists.move(playlistId, from, insertAt);
    },
  }), [library, log, engine, app]);

  const add = async (folder: boolean) => {
    try {
      const files = folder ? await platform.pickFolder() : await platform.pickAudioFiles();
      if (files.length) await app.addFiles(files);
    } catch (err) { log.error("library", String(err)); }
  };
  /** Stage tracks in the Preparation Queue (a playlist; never the live Auto DJ queue) and show the panel. */
  const stage = (refs: string[]) => {
    if (!refs.length) return;
    const queue = findPreparationQueue(app.playlists.getState().playlists) ?? app.playlists.create(PREPARATION_QUEUE_NAME);
    app.playlists.addTracks(queue.id, refs);
    setLibraryPrefs({ queueCollapsed: false });
  };
  const headerClick = (k: SortKey | null) => { if (k) { setUserSorted(true); setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : 1 })); } };
  const clearAll = () => { setQuery(""); setFilters(EMPTY_FILTERS); setAdvanced(emptyQuery()); setDeckMatch(null); };
  const resultRefs = visible.map((t) => t.ref);
  const resultName = crate?.name ?? playlist?.name ?? "Search results";
  const chips: Chip[] = [
    ...filterChips(filters, setFilter, names.tag),
    ...queryChips(advanced, setAdvanced, names, () => setAdvancedOpen(true)),
    ...(deckMatch ? [{ id: "deck", label: `Deck ${String.fromCharCode(65 + deckMatch.deck)}: ${deckMatch.title}`, title: "Matching the BPM / key of this deck’s track (snapshot)", remove: () => setDeckMatch(null) }] : []),
  ];
  const overrideTargets = (ref: string) => (selectedRefs.includes(ref) ? selectedRefs : [ref]);
  const shown = COLUMNS.filter((c) => cols.has(c.id));
  const colCount = shown.length + (manual ? 1 : 0);
  const crateIndex = (ref: string) => orderRefs?.indexOf(ref) ?? -1;
  /** Move one entry up/down in the manual order (crate or playlist). */
  const moveBy = (ref: string, delta: -1 | 1) => { const i = crateIndex(ref); if (i < 0) return; if (crate) app.collections.reorderTrack(crate.id, i, i + delta); else if (playlist) app.playlists.move(playlist.id, i, delta > 0 ? i + 2 : i - 1); };
  const oneSelected = selectedRefs.length === 1 ? selectedRefs[0] : null;
  const canMove = manual && !!orderRefs && oneSelected !== null && sort.key === "position" && !searching && !filtersOn && !advActive;
  const reviewQueue = scope.kind === "collection" && !["all", "recent", "rated"].includes(scope.collection);

  return (
    <div
      ref={rootRef}
      data-size={size}
      className={`library track-browser ${dropping ? "drop-target" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files") || ((crate && !isSmart || playlist) && e.dataTransfer.types.includes(TRACK_REFS))) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropping(true); }
      }}
      onDragLeave={() => setDropping(false)}
      onDragEnd={() => { dragInList.current = null; }}
      onDrop={(e) => {
        e.preventDefault(); e.stopPropagation(); setDropping(false);
        const files = [...e.dataTransfer.files];
        if (files.length) { void platform.refsFromDrop(files).then(async (refs) => { await app.addFiles(refs); if (playlist) app.playlists.addTracks(playlist.id, refs.map((r) => r.ref)); }); return; }
        if (crate && !isSmart) { try { const refs = JSON.parse(e.dataTransfer.getData(TRACK_REFS) || "[]") as string[]; if (refs.length) app.collections.addTracks(crate.id, refs); } catch { /* not a track drag */ } }
        else if (playlist) { try { const refs = JSON.parse(e.dataTransfer.getData(TRACK_REFS) || "[]") as string[]; if (refs.length) app.playlists.addTracks(playlist.id, refs.filter((r) => !!library.getByRef(r))); } catch { /* not a track drag */ } }
      }}
    >
      <div className="library-controls">
        <div className="lib-head">
          <span className="lib-heading">{heading}</span>
          <span className="lib-meta" aria-live="polite">
            <b>{visible.length.toLocaleString()}</b>{visible.length !== scoped.length || widened ? ` of ${(widened ? state.tracks.length : scoped.length).toLocaleString()}` : ""} tracks · {formatDuration(totalMs)}
            {selectedRefs.length > 1 && <span className="lib-selected"> · {selectedRefs.length} selected</span>}
          </span>
          <span className="lib-head-actions">{headingActions?.(selectedRefs)}</span>
        </div>
        <div className="lib-toolbar" role="search">
          <button className={`lib-tool toggle${sidebarOpen ? " on" : ""}`} aria-pressed={sidebarOpen} aria-label="Toggle navigation sidebar" title="Toggle navigation sidebar (Alt+B)" onClick={onToggleSidebar}>◧</button>
          <span className="lib-search">
            <span aria-hidden>⌕</span>
            <input ref={searchRef} aria-label="Search tracks" placeholder="Search tracks, artists, genres…  ( / )" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } else if (e.key === "Enter") recordSearch({ text: query, query: null, at: Date.now() }); }} />
            {query && <button className="lib-clear-x" aria-label="Clear search" title="Clear search" onClick={() => setQuery("")}>×</button>}
          </span>
          <select className="lib-scope" aria-label="Search scope" title="Where searches and filters look" value={searchAll ? "all" : folderScope ? "folder" : "view"} onChange={(e) => { setSearchAll(e.target.value === "all"); setFolderScope(e.target.value === "folder"); }}>
            <option value="view">{isSmart ? "This Smart Crate" : crate ? "This crate" : playlist ? "This playlist" : scope.kind === "refs" ? "This list" : "This view"}</option>
            {crate?.parentId && <option value="folder">This folder</option>}
            <option value="all">All tracks</option>
          </select>
          <Popover label={<>☆ Searches</>} title="Saved and recent searches" className="lib-saved-pop">
            {(close) => <SavedSearchesPanel close={close} onEdit={(id) => onOpenEditor?.({ crateId: id, placement: "search" })}
              onLoadSaved={(c) => { setAdvanced(structuredClone(c.def.query)); setAdvancedOpen(true); setSearchAll(true); setFolderScope(false); setUserSorted(false); }}
              onLoadHistory={(h) => { setQuery(h.text); setAdvanced(h.query ? structuredClone(h.query) : emptyQuery()); if (h.query) setAdvancedOpen(true); }} />}
          </Popover>
          <Popover label={<>⚲ Filters</>} title="Filters" badge={filtersOn || undefined} className="lib-filters">
            {() => <FilterPanel filters={filters} set={setFilter} genres={genres} tags={intelligence.tags} onClear={() => setFilters(EMPTY_FILTERS)} hasReference={!!reference} visibleIds={prefs.quickFilters} />}
          </Popover>
          <Popover label={<>⇄ Deck</>} title="Find tracks that mix with a deck" badge={deckMatch ? 1 : undefined} className="lib-deck-pop">
            {(close) => <DeckMatchPanel value={deckMatch} onApply={(m) => { setDeckMatch(m); close(); }} onClear={() => { setDeckMatch(null); close(); }} />}
          </Popover>
          <button className={`lib-tool adv-toggle${advancedOpen || advanced.conditions.length ? " on" : ""}`} aria-pressed={advancedOpen} title="Advanced search: nested AND/OR rules" onClick={() => setAdvancedOpen((o) => !o)}>⚙ Advanced{advanced.conditions.length ? ` (${advanced.conditions.length})` : ""}</button>
          <span className="lib-chips" role="group" aria-label="Quick filters">
            {QUICK_CHIPS.map((c) => <button key={c.id} className={`lib-chip${chipActive(filters, c) ? " on" : ""}`} aria-pressed={chipActive(filters, c)} title={c.title} onClick={() => setFilters((f) => toggleChip(f, c))}>{c.label}</button>)}
          </span>
          {scope.kind === "collection" && scope.collection === "rated" && (
            <select aria-label="Minimum star rating" title="Show rated" value={minRating} onChange={(e) => setMinRating(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{"★".repeat(n)}{n < 5 ? "+" : " only"}</option>)}</select>
          )}
          <span className="lib-spacer" />
          {(query || filtersOn > 0 || advActive) && <button className="lib-tool clear" title="Clear search and filters" onClick={clearAll}>✕ Clear</button>}
          {canMove && <span className="lib-move" role="group" aria-label={playlist ? "Reorder in playlist" : "Reorder in crate"}>
            <button className="lib-tool" title="Move up" disabled={crateIndex(oneSelected!) <= 0} onClick={() => moveBy(oneSelected!, -1)}>↑</button>
            <button className="lib-tool" title="Move down" disabled={crateIndex(oneSelected!) >= (orderRefs?.length ?? 0) - 1} onClick={() => moveBy(oneSelected!, 1)}>↓</button>
          </span>}
          <Popover label={<>▥ Columns</>} title="Configure columns" align="right" className="lib-columns">
            {() => <div className="lib-columns-panel">
              <div className="lib-presets">{PRESETS.map((p) => <button key={p.label} onClick={() => chooseColumns(p.cols)}>{p.label}</button>)}</div>
              {COLUMNS.map((c) => <label key={c.id}><input type="checkbox" checked={cols.has(c.id)} onChange={() => chooseColumns(cols.has(c.id) ? [...cols].filter((x) => x !== c.id) : [...cols, c.id])} />{c.menu ?? c.label}</label>)}
            </div>}
          </Popover>
          <Popover label={<>⋯ Actions</>} title="Library actions" align="right" className="lib-actions">
            {(close) => <div className="lib-actions-panel">
              <div className="lib-actions-group"><b>Add music</b>
                <button className="add-source-btn" onClick={() => { void add(false); close(); }}><AddToLibraryIcon kind="files" />Add files…</button>
                <button className="add-source-btn" onClick={() => { void add(true); close(); }}><AddToLibraryIcon kind="folder" />Add folder…</button>
                {platform.kind === "browser" && <button onClick={() => { void add(false); close(); }}>Reconnect files</button>}
              </div>
              <div className="lib-actions-group"><b>Selection ({actionRefs.length})</b>
                <button onClick={() => setSelectedRefs(visible.map((t) => t.ref))}>Select all {visible.length.toLocaleString()}</button>
                <button disabled={!selectedRefs.length} onClick={() => setSelectedRefs([])}>Clear selection</button>
                <button disabled={!actionRefs.length} onClick={() => { stage(actionRefs); close(); }}>Stage in Preparation Queue</button>
                <PlaylistActions toolbar refs={actionRefs} onDone={close} />
                <CollectionActions refs={actionRefs} onDone={close} />
              </div>
              <div className="lib-actions-group"><b>Results ({visible.length.toLocaleString()})</b>
                <button disabled={!visible.length} title="Create a normal crate holding exactly these tracks, in this order" onClick={() => { app.collections.createCrate(`${resultName} snapshot`, resultRefs); close(); }}>Save results as static crate</button>
                <button disabled={!visible.length} onClick={() => { app.playlists.create(`${resultName} playlist`, resultRefs); close(); }}>Save results as playlist</button>
                <button disabled={!visible.length} onClick={() => { const r = crateToM3U8(resultRefs, (ref) => app.library.getByRef(ref) ?? undefined); void app.platform.saveTextFile(`${safePlaylistName(resultName)}.m3u8`, r.text, "m3u8").then((saved) => { if (saved && r.missing.length) window.alert(`Exported with ${r.missing.length} track${r.missing.length === 1 ? "" : "s"} that could not be resolved.`); }); close(); }}>Export results as M3U8…</button>
                <button disabled={!visible.length} onClick={() => { stage(resultRefs); close(); }}>Stage all results</button>
                <button disabled={!visible.length} title="Suggest missing metadata for these tracks. Nothing changes until you review it." onClick={() => { openAssistant({ tab: "analyse", refs: resultRefs, label: resultName }); close(); }}>Classify results with AI Assistant…</button>
                {isSmart && <button onClick={() => { onOpenEditor?.({ crateId: crate!.id }); close(); }}>Edit Smart Crate rules…</button>}
              </div>
              <div className="lib-actions-group"><b>Metadata</b>
                <button disabled={!actionRefs.length} onClick={() => { setBulkEditing(true); close(); }}>Bulk metadata…</button>
                <button onClick={() => { onManageTags(); close(); }}>Manage tags…</button>
                <button title="Re-run BPM, key, energy and beat-grid analysis on every track in the collection" onClick={() => { void app.analysis.analyseTracks(state.tracks, true, false, true); close(); }}>⟳ Reanalyse library</button>
              </div>
              <div className="lib-actions-group"><b>Discover</b><span className="discovery-group"><TrackDiscoveryActions track={selectedTrack} tracks={state.tracks} /></span></div>
            </div>}
          </Popover>
          <button className={`lib-tool toggle${queueOpen ? " on" : ""}`} aria-pressed={queueOpen} aria-label="Toggle preparation queue" title="Toggle preparation queue (Alt+Q)" onClick={onToggleQueue}>◨</button>
          <AnalysisProgress />
        </div>
        <ActiveChips chips={chips} onClearAll={clearAll} />
        {isSmart && (searching || filtersOn > 0 || advActive) && !searchAll && <div className="lib-temp-note">Temporary filters on Smart Crate “{crate!.name}” — its saved rules are unchanged. <button onClick={() => { setSearchAll(true); setFolderScope(false); }}>Search all tracks instead</button></div>}
        {advancedOpen && <AdvancedPanel query={advanced} onChange={setAdvanced} names={ruleNames} count={visible.length} onClose={() => { if (advanced.conditions.length) recordSearch({ text: query, query: advanced, at: Date.now() }); setAdvancedOpen(false); }}
          onSave={() => onOpenEditor?.({ placement: "search", seed: { name: query.trim() ? `Search: ${query.trim()}` : "New search", query: advanced } })}
          onMakeSmart={() => onOpenEditor?.({ placement: "crate", seed: { query: advanced } })} />}
      </div>
      <div className="table-wrap" ref={wrapRef}>
        <table className="tracks">
          <thead>
            <tr>
              {manual && <th className="num col-pos sortable" title="Crate order" onClick={() => setSort({ key: "position", dir: 1 })}>#{sort.key === "position" ? " ▲" : ""}</th>}
              {shown.map((c) => (
                <th key={c.id} className={`${c.cls ?? ""} ${c.key ? "sortable" : ""}`} aria-sort={c.key && sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined} onClick={() => headerClick(c.key)}>
                  {c.label}{c.key && sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr className="spacer" aria-hidden="true" style={{ height: first * rowH }}><td colSpan={colCount} /></tr>}
            {visible.slice(first, last).map((t) => {
              const m = reference && cols.has("match") ? match(t) : null;
              return (
                <TrackRow key={t.ref} track={t} cols={cols} position={manual ? positions.get(t.ref) ?? null : null} intelligence={intelligence.records[t.ref]} tagLookup={tagLookup}
                  selected={selectedSet.has(t.ref) || t.ref === selectedTrack?.ref} matchScore={m?.score ?? null} matchReasons={m?.reasons.join(" · ")}
                  stem={stemIdx[t.ref]} stemProgress={stemProgress[t.ref]} liveStem={liveStemByRef.get(t.ref)} handlers={rowHandlers} />
              );
            })}
            {last < visible.length && <tr className="spacer" aria-hidden="true" style={{ height: (visible.length - last) * rowH }}><td colSpan={colCount} /></tr>}
          </tbody>
        </table>
        {!visible.length && (
          <div className="library-empty" role="status">
            {!state.tracks.length ? <><div className="dropzone-big">⤓ Drop audio files or folders here</div>or use <b>Actions → Add files…</b> / <b>Add folder…</b>. Files are referenced in place, never moved or modified.</>
              : scope.kind === "playlist" && !playlist ? <>This playlist no longer exists. Choose another from the sidebar.</>
              : scope.kind === "playlist" && !playlist?.refs.length ? <><b>This playlist is empty.</b><br />Drop library tracks or local files here, or use <b>Add to playlist</b> in the track menu. Playlists keep their order and never change your audio files.</>
              : scope.kind === "crate" && !crate ? <>This crate no longer exists. Choose another from the sidebar.</>
              : isSmart && !query && !filtersOn && !advActive ? <><b>No tracks match this Smart Crate yet.</b><br />Its rules are checked automatically as your library changes.{crate!.smartIssues?.length ? <> <span className="warn">Its saved rules couldn’t be read: {crate!.smartIssues[0].message}</span></> : null}<br /><button onClick={() => onOpenEditor?.({ crateId: crate!.id })}>Edit rules…</button></>
              : scope.kind === "crate" && !isSmart && !crate?.refs.length ? <><b>This crate is empty.</b><br />Drag tracks here from another view, or use <b>Add to Crate</b> in the track menu. Crates hold references only — removing a track never deletes music.</>
              : query || filtersOn || advActive ? <><b>No tracks match.</b><br /><button onClick={clearAll}>Clear search and filters</button></>
              : reviewQueue ? <><b>Nothing in “{COLLECTION_LABEL[(scope as { collection: LocalCollection }).collection]}”.</b><br />Every track is up to date for this check.</>
              : <><b>No tracks here yet.</b></>}
          </div>
        )}
      </div>
      <PreviewBar />
      {info && <TrackDetails track={state.tracks.find((t) => t.ref === info.ref) ?? info} onClose={() => setInfo(null)} />}
      {menu && <TrackMenu {...menu} refs={selectedRefs.includes(menu.track.ref) ? selectedRefs : [menu.track.ref]} cached={!!stemIdx[menu.track.ref]} onInfo={() => setInfo(menu.track)} onClose={() => setMenu(null)}
        extra={<>
          <button onClick={() => { stage(selectedRefs.includes(menu.track.ref) ? selectedRefs : [menu.track.ref]); setMenu(null); }}>Stage in Preparation Queue</button>
          <button onClick={() => { const r = selectedRefs.includes(menu.track.ref) ? selectedRefs : [menu.track.ref]; openAssistant({ tab: "analyse", refs: r, label: r.length === 1 ? menu.track.title : `${r.length} selected tracks` }); setMenu(null); }}>Classify with AI Assistant…</button>
          {playlist && <button onClick={() => { app.playlists.removeAt(playlist.id, (selectedRefs.includes(menu.track.ref) ? selectedRefs : [menu.track.ref]).map((r) => playlist.refs.indexOf(r)).filter((i) => i >= 0)); setSelectedRefs([]); setMenu(null); }}>Remove from this playlist</button>}
          {crate && !isSmart && <button onClick={() => { app.collections.removeTracks(crate.id, selectedRefs.includes(menu.track.ref) ? selectedRefs : [menu.track.ref]); setSelectedRefs([]); setMenu(null); }}>Remove from this crate</button>}
          {crate && isSmart && <>
            <button onClick={() => { setWhy(menu.track); setMenu(null); }}>Why is this track in this Smart Crate?</button>
            {!crate.smart!.excludes.includes(menu.track.ref) && !crate.smart!.includes.includes(menu.track.ref) && !smartResult?.tracks.some((t) => t.ref === menu.track.ref) && <button onClick={() => { app.collections.setOverride(crate.id, overrideTargets(menu.track.ref), "include"); setMenu(null); }}>Always include in this Smart Crate</button>}
            {!crate.smart!.excludes.includes(menu.track.ref) && smartResult?.tracks.some((t) => t.ref === menu.track.ref) && <button onClick={() => { app.collections.setOverride(crate.id, overrideTargets(menu.track.ref), "exclude"); setMenu(null); }}>Always exclude from this Smart Crate</button>}
            {(crate.smart!.includes.includes(menu.track.ref) || crate.smart!.excludes.includes(menu.track.ref)) && <button onClick={() => { app.collections.setOverride(crate.id, overrideTargets(menu.track.ref), "none"); setMenu(null); }}>Remove override</button>}
          </>}
        </>} />}
      {bulkEditing && <BulkIntelligenceEditor refs={actionRefs} onClose={() => setBulkEditing(false)} />}
      {why && crate?.smart && <WhyDialog crateName={crate.name} def={crate.smart} track={why} onClose={() => setWhy(null)} />}
    </div>
  );
}

function FilterPanel({ filters, set, genres, tags, onClear, hasReference, visibleIds }: { filters: LibraryFilters; set: (p: Partial<LibraryFilters>) => void; genres: string[]; tags: { id: string; name: string; category: string }[]; onClear: () => void; hasReference: boolean; visibleIds: string[] }) {
  const [customising, setCustomising] = useState(false);
  const num = (key: keyof LibraryFilters, ph: string, extra?: { min?: number; max?: number }) => <input type="number" aria-label={ph} placeholder={ph} min={extra?.min} max={extra?.max} value={filters[key]} onChange={(e) => set({ [key]: e.target.value })} />;
  const tagSel = (key: "tag" | "mood" | "audience" | "occasion", label: string, category?: string) => <label key={key}>{label}<select aria-label={label} value={filters[key]} onChange={(e) => set({ [key]: e.target.value })}><option value="">Any</option>{tags.filter((t) => !category || t.category === category).map((t) => <option key={t.id} value={t.id}>{category ? t.name : `${t.category}: ${t.name}`}</option>)}</select></label>;
  const rows: Record<string, React.ReactNode> = {
    bpm: <label key="bpm">BPM<span>{num("minBpm", "Min BPM")}{num("maxBpm", "Max BPM")}</span></label>,
    key: <label key="key">Key<input aria-label="Key or Camelot" placeholder="Key / Camelot" value={filters.key} onChange={(e) => set({ key: e.target.value })} /></label>,
    energy: <label key="energy">Energy<span>{num("minEnergy", "Min", { min: 1, max: 10 })}{num("maxEnergy", "Max", { min: 1, max: 10 })}</span></label>,
    genre: <label key="genre">Genre<select aria-label="Genre" value={filters.genre} onChange={(e) => set({ genre: e.target.value })}><option value="">Any</option>{genres.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>,
    decade: <label key="decade">Decade<select aria-label="Decade" value={filters.decade} onChange={(e) => set({ decade: e.target.value })}><option value="">Any</option>{["1960s", "1970s", "1980s", "1990s", "2000s", "2010s", "2020s"].map((d) => <option key={d}>{d}</option>)}</select></label>,
    mood: tagSel("mood", "Mood", "mood"), audience: tagSel("audience", "Audience", "audience"), occasion: tagSel("occasion", "Occasion", "occasion"),
    rating: <label key="rating">Rating<select aria-label="Minimum rating" value={filters.minRating} onChange={(e) => set({ minRating: e.target.value })}><option value="">Any</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{"★".repeat(n)}{n < 5 ? " +" : ""}</option>)}</select></label>,
    tag: tagSel("tag", "Tag"),
    family: <label key="family">Family<select aria-label="Family suitability" value={filters.family} onChange={(e) => set({ family: e.target.value })}><option value="">Any</option><option value="approved">Approved</option><option value="unsuitable">Unsuitable</option><option value="unreviewed">Unreviewed</option></select></label>,
    grid: <label key="grid">Beat grid<select aria-label="Beat grid" value={filters.grid} onChange={(e) => set({ grid: e.target.value })}><option value="">Any</option><option value="attention">Needs attention</option><option value="check">Grid check has a note</option><option value="unreliable">Not trusted</option><option value="trusted">Trusted (analysed)</option><option value="manual">Set by hand</option><option value="none">No grid</option></select></label>,
    content: <label key="content">Content<select aria-label="Content status" value={filters.content} onChange={(e) => set({ content: e.target.value })}><option value="">Any</option><option value="clean">Clean</option><option value="explicit">Explicit</option><option value="unverified">Unverified</option></select></label>,
  };
  const LABELS: Record<string, string> = { bpm: "BPM", key: "Key", energy: "Energy", genre: "Genre", decade: "Decade", mood: "Mood", audience: "Audience", occasion: "Occasion", rating: "Rating", content: "Content", family: "Family", tag: "Tags", grid: "Beat grid" };
  const active = (id: string) => visibleIds.includes(id) || (id === "bpm" && (filters.minBpm || filters.maxBpm)) || (id === "energy" && (filters.minEnergy || filters.maxEnergy)) || (id === "rating" && filters.minRating) || (id === "family" && filters.family) || (id === "content" && filters.content) || (id === "grid" && filters.grid) || (["key", "genre", "decade", "mood", "audience", "occasion", "tag"].includes(id) && filters[id as keyof LibraryFilters]);
  const toggle = (id: string) => setLibraryPrefs({ quickFilters: visibleIds.includes(id) ? visibleIds.filter((x) => x !== id) : [...visibleIds, id] });
  return (
    <div className="lib-filter-panel">
      {QUICK_FILTER_IDS.filter(active).map((id) => rows[id])}
      <label title={hasReference ? "Compatibility with the playing (or selected) track" : "Select or play a track first"}>Match %<input type="number" min={0} max={100} aria-label="Min match %" placeholder="Min" disabled={!hasReference} value={filters.minMatch} onChange={(e) => set({ minMatch: e.target.value })} /></label>
      {customising && <div className="lib-filter-custom" role="group" aria-label="Choose visible filters">{QUICK_FILTER_IDS.map((id) => <label key={id} className="sc-check"><input type="checkbox" checked={visibleIds.includes(id)} onChange={() => toggle(id)} />{LABELS[id]}</label>)}<button onClick={() => setLibraryPrefs({ quickFilters: DEFAULT_QUICK_FILTERS })}>Reset</button></div>}
      <div className="lib-filter-foot"><button onClick={() => setCustomising((c) => !c)}>{customising ? "Done" : "Choose filters…"}</button><button onClick={onClear}>Clear filters</button></div>
    </div>
  );
}
