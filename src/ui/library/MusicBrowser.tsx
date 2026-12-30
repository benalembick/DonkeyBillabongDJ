/**
 * The Music Library: slim section bar, contextual sidebar, track browser and preparation queue.
 *
 * One instance is shared by the embedded DJ Deck library and the dedicated Music Library module
 * (App.tsx keeps a single LibraryPanel mounted and only changes the surrounding layout), so tracks,
 * crates, playlists, selection, filters and preferences are identical in both by construction.
 *
 * Integration points for later roadmap phases are listed in docs/architecture/INTELLIGENT_MUSIC_LIBRARY_ARCHITECTURE.md
 * (§ Phase 2.5): Smart Crates add a `smart` section + sidebar list, saved filters pin into the toolbar,
 * the AI assistant and natural-language search attach to the search field, and event stages extend the queue.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { COLLECTION_LABEL, inCollection, REVIEW_QUEUES, type LocalCollection } from "../../library/collectionFilters";
import { useApp, useLibraryState } from "../context";
import { useCollections, CollectionNav, CrateOptions } from "../CollectionPanel";
import { AutoDJQueue, PlaylistHeaderActions, useAutoDJ, usePlaylists } from "../PlaylistPanel";
import { LinkedPlaylistBanner } from "../SpotifyLocalPanel";
import { TagManager, useTrackIntelligenceState } from "../TrackIntelligence";
import { getLibraryPrefs, QUEUE_LIMITS, recordRecent, SIDEBAR_LIMITS, setLibraryPrefs, useLibraryPrefs, type LibrarySection } from "./libraryPrefs";
import { PreparationQueue, usePreparationCount } from "./PreparationQueue";
import { ResizeHandle } from "./ResizeHandle";
import { TrackBrowser, fmtDuration } from "./TrackBrowser";
import { SmartCrateEditor, TemplateGallery, type EditorSeed } from "./SmartCrateEditor";
import { SmartOptions } from "./SmartOptions";
import { useSmartClock, useSmartCounts } from "./smartHooks";
import { AssistantPanel } from "./AssistantPanel";
import { FileLocationsPanel, MissingFilesPanel, useMissingFiles } from "./FilePanels";
import { DuplicatesPanel, useDuplicateCount } from "./DuplicatesPanel";
import { EventsPanel, type EventsRoute } from "./EventsPanel";
import { ActiveEventBar } from "./EventBar";
import { packageUi } from "../package/packageUi";
import { ImportPackageButton } from "../package/PackageButton";
import { LiveBar } from "./LiveBar";
import { EVENT_TABS, onEventOpen, useActiveEvent, useStageResults, useEventDocs } from "./eventHooks";
import { ASSISTANT_TABS, onAssistantOpen, useAssistantRevision, useAssistantService, type AssistantRequest, type AssistantTab } from "./assistantHooks";

type View =
  | { kind: "collection"; key: LocalCollection }
  | { kind: "crate"; id: string | null }
  | { kind: "playlist"; id: string | null }
  | { kind: "queue" }
  | { kind: "manage" }
  | { kind: "duplicates" }
  | { kind: "missing" }
  | { kind: "locations" }
  | { kind: "assistant"; tab: AssistantTab }
  | { kind: "events"; route: EventsRoute }
  /** The active event's current stage candidates, in the shared browser. */
  | { kind: "eventstage" };
const EVENTS_HOME: EventsRoute = { tab: "events", eventId: null, stageId: null, view: null };

/** Only sections with working functionality are listed. Smart Crates arrive with Phase 3. */
export const SECTIONS: { id: LibrarySection; label: string; hint: string }[] = [
  { id: "collection", label: "Collection", hint: "Your whole library and its built-in lists" },
  { id: "crates", label: "Crates", hint: "Folders and crates" },
  { id: "playlists", label: "Playlists", hint: "Ordered playlists and the Auto DJ queue" },
  { id: "history", label: "History", hint: "Recently opened collections and recently added or reviewed tracks" },
  { id: "review", label: "Review", hint: "Metadata review queues" },
  { id: "assistant", label: "AI Assistant", hint: "Classify, search and organise your library with suggestions you approve" },
  { id: "events", label: "Event Sets", hint: "Plan the music for a performance: stages, energy journey, candidate pools and readiness" },
];

const REVIEW_KEYS = new Set<LocalCollection>(REVIEW_QUEUES.map((q) => q.id));

function initialView(): View {
  const p = getLibraryPrefs();
  if (p.section === "assistant") return { kind: "assistant", tab: "overview" };
  if (p.section === "events") return { kind: "events", route: EVENTS_HOME };
  if (p.section === "crates") return { kind: "crate", id: p.crateId };
  if (p.section === "playlists") return { kind: "playlist", id: p.playlistId };
  if (p.section === "review") return { kind: "collection", key: REVIEW_KEYS.has(p.collection) ? p.collection : "needs-review" };
  if (p.section === "history") return { kind: "collection", key: p.collection === "recent" || p.collection === "recently-reviewed" ? p.collection : "recent" };
  return { kind: "collection", key: REVIEW_KEYS.has(p.collection) ? "all" : p.collection };
}

function Item({ icon, label, count, active, onClick, onContextMenu, source, title, flag }: { icon?: React.ReactNode; label: React.ReactNode; count?: React.ReactNode; active?: boolean; onClick: () => void; onContextMenu?: (e: React.MouseEvent) => void; source?: string; title?: string; flag?: React.ReactNode }) {
  return (
    <button className={`lib-item${active ? " active" : ""}`} aria-current={active ? "true" : undefined} data-source={source} title={title} onClick={onClick} onContextMenu={onContextMenu}>
      <span className="lib-item-main">{icon != null && <span className="nav-icon" aria-hidden>{icon}</span>}<span className="lib-item-label">{label}</span>{flag}</span>
      {count != null && <span className="count">{count}</span>}
    </button>
  );
}

export function MusicBrowser({ onOpenSpotifyLocal, onToggleExpanded, expanded = false }: { onOpenSpotifyLocal: (jobId: string | null) => void; /** Double-clicking the empty part of the section bar toggles the expanded library (same as the separator). */ onToggleExpanded?: () => void; expanded?: boolean }) {
  const app = useApp();
  const prefs = useLibraryPrefs();
  const lib = useLibraryState();
  const intel = useTrackIntelligenceState();
  const collections = useCollections();
  const playlistState = usePlaylists();
  const auto = useAutoDJ();
  const staged = usePreparationCount();
  const [view, setView] = useState<View>(initialView);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [editor, setEditor] = useState<{ crateId?: string; seed?: EditorSeed; placement?: "crate" | "search" } | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const lastRoute = useRef<EventsRoute>(EVENTS_HOME);
  const eventsActive = useActiveEvent();
  const eventResults = useStageResults(eventsActive.eventId);
  const [assistantPreset, setAssistantPreset] = useState<AssistantRequest | null>(null);
  const assistant = useAssistantService();
  useAssistantRevision();
  const eventDocs = useEventDocs();
  const smartCounts = useSmartCounts();
  const duplicateCount = useDuplicateCount();
  const missingCount = useMissingFiles().missing.length;
  useSmartClock();
  const root = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const section = prefs.section;

  // A request from elsewhere (e.g. Spotify → Local) to show something particular in the library.
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent<{ kind: "playlist" | "crate" | "collection" | "queue"; id?: string; key?: LocalCollection }>).detail;
      if (d.kind === "playlist" && d.id) { setLibraryPrefs({ section: "playlists", playlistId: d.id }); recordRecent({ kind: "playlist", id: d.id }); setView({ kind: "playlist", id: d.id }); }
      else if (d.kind === "crate" && d.id) { setLibraryPrefs({ section: "crates", crateId: d.id }); recordRecent({ kind: "crate", id: d.id }); setView({ kind: "crate", id: d.id }); }
      else if (d.kind === "queue") { setLibraryPrefs({ section: "playlists" }); setView({ kind: "queue" }); }
      else if (d.kind === "collection" && d.key) { setLibraryPrefs({ section: "collection", collection: d.key }); setView({ kind: "collection", key: d.key }); }
    };
    window.addEventListener("dbdj:library-open", open);
    return () => window.removeEventListener("dbdj:library-open", open);
  }, []);

  // Any part of the library can ask the assistant to open on a tab, optionally with tracks pre-selected.
  useEffect(() => onAssistantOpen((r) => { setAssistantPreset(r); setLibraryPrefs({ section: "assistant" }); setView({ kind: "assistant", tab: r.tab }); }), []);

  // Any part of the app can open an event (or a stage / readiness item) in the library.
  useEffect(() => onEventOpen((r) => { const route: EventsRoute = { tab: r.tab, eventId: r.eventId ?? lastRoute.current.eventId, stageId: r.stageId ?? null, view: r.view ?? null }; lastRoute.current = route; setLibraryPrefs({ section: "events" }); setView({ kind: "events", route }); }), []);
  const goEvents = (patch: Partial<EventsRoute>) => { const route = { ...lastRoute.current, ...patch }; if (!route.eventId) route.tab = "events"; lastRoute.current = route; setView({ kind: "events", route }); };

  const openCollection = (key: LocalCollection) => { setLibraryPrefs({ collection: key }); setView({ kind: "collection", key }); };
  const openCrate = (id: string) => { setLibraryPrefs({ crateId: id }); recordRecent({ kind: "crate", id }); setView({ kind: "crate", id }); };
  const [plMenu, setPlMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  useEffect(() => {
    if (!plMenu) return;
    const close = (e?: Event) => { if (e instanceof PointerEvent && e.target instanceof Element && e.target.closest(".collection-menu")) return; setPlMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setPlMenu(null); };
    window.addEventListener("pointerdown", close); window.addEventListener("keydown", key); window.addEventListener("blur", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", key); window.removeEventListener("blur", close); };
  }, [plMenu]);
  const openPlaylist = (id: string) => { setLibraryPrefs({ playlistId: id }); recordRecent({ kind: "playlist", id }); setView({ kind: "playlist", id }); };
  const switchSection = (next: LibrarySection) => {
    const p = getLibraryPrefs();
    setLibraryPrefs({ section: next });
    if (next === "collection") setView({ kind: "collection", key: REVIEW_KEYS.has(p.collection) ? "all" : p.collection });
    else if (next === "crates") setView({ kind: "crate", id: p.crateId && app.collections.get(p.crateId) ? p.crateId : null });
    else if (next === "playlists") setView({ kind: "playlist", id: p.playlistId && app.playlists.get(p.playlistId) ? p.playlistId : null });
    else if (next === "events") setView({ kind: "events", route: lastRoute.current });
    else if (next === "assistant") setView({ kind: "assistant", tab: view.kind === "assistant" ? view.tab : "overview" });
    else if (next === "review") setView({ kind: "collection", key: REVIEW_KEYS.has(p.collection) ? p.collection : "needs-review" });
    else setView({ kind: "collection", key: p.collection === "recent" || p.collection === "recently-reviewed" ? p.collection : "recent" });
  };

  // Keyboard: "/" focuses search, Alt+B / Alt+Q toggle the panels. Only while the library is on screen.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el || el.offsetParent === null) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
      else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyB") { e.preventDefault(); const p = getLibraryPrefs(); setLibraryPrefs({ sidebarCollapsed: !p.sidebarCollapsed }); }
      else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyQ") { e.preventDefault(); const p = getLibraryPrefs(); setLibraryPrefs({ queueCollapsed: !p.queueCollapsed }); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // Counts for the sidebar share the browser's own membership rules.
  const counts = useMemo(() => {
    const now = Date.now(), out = {} as Record<LocalCollection, number>;
    for (const k of Object.keys(COLLECTION_LABEL) as LocalCollection[]) out[k] = 0;
    for (const t of lib.tracks) for (const k of Object.keys(out) as LocalCollection[]) if (inCollection(k, t, intel.records[t.ref], now)) out[k]++;
    return out;
  }, [lib.tracks, intel.revision]);

  const crates = collections.collections.filter((c) => c.kind === "crate" && c.smart?.placement !== "search");
  const smartCrates = crates.filter((c) => c.smart && !c.pinned && !c.favorite);
  const pinned = crates.filter((c) => c.pinned);
  const favourites = crates.filter((c) => c.favorite && !c.pinned);
  const crateOpt = (c: (typeof crates)[number]) => <Item key={c.id} icon={<span style={c.color ? { color: c.color } : undefined}>{c.icon || (c.smart ? "⚡" : "▣")}</span>} label={c.name} count={c.smart ? smartCounts.get(c.id) ?? "…" : c.refs.length} active={view.kind === "crate" && view.id === c.id} onClick={() => { setLibraryPrefs({ section: "crates" }); openCrate(c.id); }} />;
  const recents = prefs.recents.map((r) => r.kind === "crate" ? { ...r, name: app.collections.get(r.id)?.name, count: app.collections.get(r.id)?.refs.length } : { ...r, name: app.playlists.get(r.id)?.name, count: app.playlists.get(r.id)?.refs.length }).filter((r) => r.name);
  const recentList = (list: typeof recents) => list.map((r) => <Item key={`${r.kind}:${r.id}`} icon={r.kind === "crate" ? "▣" : "▤"} label={r.name} count={r.count} active={(view.kind === "crate" || view.kind === "playlist") && view.id === r.id} onClick={() => { if (section === "history") { if (r.kind === "crate") openCrate(r.id); else openPlaylist(r.id); } else { setLibraryPrefs({ section: r.kind === "crate" ? "crates" : "playlists" }); if (r.kind === "crate") openCrate(r.id); else openPlaylist(r.id); } }} />);

  const downloads = playlistState.playlists.find((p) => p.id === app.spotifyLocal.downloadsJob()?.playlistId) ?? playlistState.playlists.find((p) => p.name === "Downloads");
  const mashupsList = playlistState.playlists.find((p) => p.name === "Mashups");
  const openNamed = (name: string, existing?: { id: string }) => openPlaylist((existing ?? app.playlists.create(name)).id);

  const sidebar = (
    <nav className="library-sidebar" aria-label={`${SECTIONS.find((s) => s.id === section)?.label} navigation`}>
      {section === "collection" && <>
        <div className="lib-heading-row">LIBRARY</div>
        <Item source="local-all" icon="♫" label="All Tracks" count={counts.all} active={view.kind === "collection" && view.key === "all"} onClick={() => openCollection("all")} />
        <Item source="local-recent" icon="⏱" label="Recently Added" count={counts.recent} active={view.kind === "collection" && view.key === "recent"} onClick={() => openCollection("recent")} />
        <Item source="local-rated" icon="★" label="Top Rated" count={app.library.getState().tracks.filter((t) => (t.rating ?? 0) > 0).length} active={view.kind === "collection" && view.key === "rated"} onClick={() => openCollection("rated")} />
        {pinned.length > 0 && <><div className="lib-heading-row">PINNED</div>{pinned.map(crateOpt)}</>}
        {favourites.length > 0 && <><div className="lib-heading-row">FAVOURITES</div>{favourites.map(crateOpt)}</>}
        {smartCrates.length > 0 && <><div className="lib-heading-row" title="Crates whose tracks are chosen automatically by rules">SMART CRATES</div>{smartCrates.slice(0, 8).map(crateOpt)}</>}
        {recents.length > 0 && <><div className="lib-heading-row">RECENT</div>{recentList(recents.slice(0, 5))}</>}
        {!pinned.length && !favourites.length && !recents.length && !smartCrates.length && <p className="hint lib-side-hint">Pin or favourite a crate and it appears here for one-click access.</p>}
      </>}
      {section === "crates" && <>
        {pinned.length > 0 && <><div className="lib-heading-row">PINNED</div>{pinned.map(crateOpt)}</>}
        {favourites.length > 0 && <><div className="lib-heading-row">FAVOURITES</div>{favourites.map(crateOpt)}</>}
        <div className="lib-heading-row">CRATES &amp; FOLDERS</div>
        <CollectionNav selectedId={view.kind === "crate" ? view.id : null} onOpen={openCrate} onNewSmart={() => setEditor({ placement: "crate" })} onEditSmart={(id) => setEditor({ crateId: id })} onTemplates={() => setTemplatesOpen(true)} />
        {recents.some((r) => r.kind === "crate") && <><div className="lib-heading-row">RECENT</div>{recentList(recents.filter((r) => r.kind === "crate").slice(0, 4))}</>}
      </>}
      {section === "playlists" && <>
        <div className="lib-side-actions"><button onClick={() => openPlaylist(app.playlists.create("New Playlist").id)}>＋ New playlist</button><button className={view.kind === "manage" ? "active" : ""} onClick={() => setView({ kind: "manage" })}>✎ Manage</button></div>
        <div className="collection-tree-actions"><ImportPackageButton /></div>
        <Item source="auto-dj" icon="↝" label="Auto DJ Queue" flag={<span className={`auto-status ${auto.status.toLowerCase()}`}>{auto.status}</span>} active={view.kind === "queue"} onClick={() => setView({ kind: "queue" })} />
        <Item source="playlists-downloads" icon="⇣" label="Downloads" count={downloads?.refs.length ?? 0} active={view.kind === "playlist" && !!downloads && view.id === downloads.id} onClick={() => openNamed("Downloads", downloads)} />
        <Item source="playlists-mashups" icon="⚡" label="Mashups" count={mashupsList?.refs.length ?? 0} active={view.kind === "playlist" && !!mashupsList && view.id === mashupsList.id} onClick={() => openNamed("Mashups", mashupsList)} />
        <div className="lib-heading-row">YOUR PLAYLISTS</div>
        {playlistState.playlists.filter((p) => p.id !== downloads?.id && p.id !== mashupsList?.id).map((p) => <Item key={p.id} icon="▤" label={p.name} count={p.refs.length} active={view.kind === "playlist" && view.id === p.id} onClick={() => openPlaylist(p.id)} onContextMenu={(e) => { e.preventDefault(); setPlMenu({ x: e.clientX, y: e.clientY, id: p.id }); }} />)}
        {playlistState.loaded && playlistState.playlists.length <= (downloads ? 1 : 0) + (mashupsList ? 1 : 0) && <p className="hint lib-side-hint">No playlists yet. Create one, or drag tracks onto the preparation queue and save it.</p>}
      </>}
      {section === "history" && <>
        <div className="lib-heading-row">RECENTLY OPENED</div>
        {recentList(recents)}
        {!recents.length && <p className="hint lib-side-hint">Crates and playlists you open appear here.</p>}
        <div className="lib-heading-row">TRACKS</div>
        <Item icon="⏱" label="Recently Added" count={counts.recent} active={view.kind === "collection" && view.key === "recent"} onClick={() => openCollection("recent")} />
        <Item icon="◷" label="Recently Reviewed" count={counts["recently-reviewed"]} active={view.kind === "collection" && view.key === "recently-reviewed"} onClick={() => openCollection("recently-reviewed")} />
      </>}
      {section === "assistant" && <>
        <div className="lib-heading-row">AI LIBRARY ASSISTANT</div>
        {ASSISTANT_TABS.map((t) => <Item key={t.id} source={`assistant-${t.id}`} icon={({ overview: "◎", analyse: "⚙", review: "✓", family: "⌂", ask: "?", crates: "⚡", spreadsheet: "▦", settings: "☰" } as Record<string, string>)[t.id]} label={t.label} title={t.hint} count={t.id === "review" ? assistant.suggestions.pendingRefs().size || undefined : undefined} active={view.kind === "assistant" && view.tab === t.id} onClick={() => { setAssistantPreset(null); setView({ kind: "assistant", tab: t.id }); }} />)}
        <p className="hint lib-side-hint">Suggestions are kept separate from your metadata until you accept them. Local rules work offline; AI is optional.</p>
      </>}
      {section === "events" && <>
        <div className="lib-heading-row">EVENT SETS</div>
        {EVENT_TABS.map((t) => <Item key={t.id} source={`events-${t.id}`} icon={t.icon} label={t.label} title={t.hint} count={t.id === "events" ? eventDocs.filter((e) => e.status !== "archived").length || undefined : undefined} active={view.kind === "events" && view.route.tab === t.id} flag={t.id !== "events" && !lastRoute.current.eventId ? <span className="hint">·</span> : undefined} onClick={() => goEvents({ tab: lastRoute.current.eventId || t.id === "events" ? t.id : "events" })} />)}
        <p className="hint lib-side-hint">An Event Set is a plan: stages, an energy journey and candidate pools that reference your crates and tracks. It never plays anything or changes Auto DJ.</p>
      </>}
      {section === "review" && <>
        <div className="lib-heading-row">REVIEW QUEUES</div>
        <Item source="local-duplicates" icon="⧉" label="Duplicates" title="The same track imported more than once: remove or rename a copy" count={duplicateCount} active={view.kind === "duplicates"} onClick={() => setView({ kind: "duplicates" })} />
        <Item source="local-missing-files" icon="⚠" label="Missing Files" title="Tracks whose file has been moved, renamed or deleted: locate them again" count={missingCount} active={view.kind === "missing"} onClick={() => setView({ kind: "missing" })} />
        <Item source="local-locations" icon="▣" label="File Locations" title="Where your files are stored, your home music folder, and tidying up" active={view.kind === "locations"} onClick={() => setView({ kind: "locations" })} />
        {REVIEW_QUEUES.map((q) => <Item key={q.id} source={`local-${q.id}`} icon={q.icon} label={q.label} title={q.hint} count={counts[q.id]} active={view.kind === "collection" && view.key === q.id} onClick={() => openCollection(q.id)} />)}
      </>}
    </nav>
  );

  let centre: React.ReactNode;
  if (view.kind === "events") centre = <div className="lib-pane ai-pane"><EventsPanel route={view.route} go={goEvents} /></div>;
  else if (view.kind === "eventstage") {
    const ev = app.events.get(eventsActive.eventId), res = eventResults.find((r) => r.stage.id === eventsActive.stageId);
    centre = ev && res ? <TrackBrowser scope={{ kind: "refs", key: `active:${ev.id}:${res.stage.id}:${res.eligible.length}`, label: res.stage.name, refs: res.eligible.map((c) => c.ref) }} sidebarOpen={!prefs.sidebarCollapsed} queueOpen={!prefs.queueCollapsed} onToggleSidebar={() => setLibraryPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })} onToggleQueue={() => setLibraryPrefs({ queueCollapsed: !prefs.queueCollapsed })} onManageTags={() => setTagsOpen(true)} searchRef={searchRef}
      heading={<>● {ev.name} › {res.stage.icon} {res.stage.name} <span className="hint">· {res.eligible.length} eligible · energy {res.stage.energy.min}–{res.stage.energy.max}</span></>}
      headingActions={() => <button className="lib-tool" onClick={() => { lastRoute.current = { tab: "tracks", eventId: ev.id, stageId: res.stage.id, view: null }; setLibraryPrefs({ section: "events" }); setView({ kind: "events", route: lastRoute.current }); }}>Edit in Event Sets</button>} />
      : <EmptyPane icon="●" title="No active event stage" body="Activate an event in Event Sets and choose a stage." />;
  } else if (view.kind === "assistant") centre = <div className="lib-pane ai-pane"><AssistantPanel tab={view.tab} preset={assistantPreset} onTab={(tab) => { setAssistantPreset(null); setView({ kind: "assistant", tab }); }} onOpenEditor={setEditor} onManageTags={() => setTagsOpen(true)} /></div>;
  else if (view.kind === "queue") centre = <div className="lib-pane"><AutoDJQueue /></div>;
  else if (view.kind === "manage") centre = <div className="lib-pane"><PlaylistManagement onOpen={openPlaylist} /></div>;
  else if (view.kind === "duplicates") centre = <div className="lib-pane"><DuplicatesPanel /></div>;
  else if (view.kind === "missing") centre = <div className="lib-pane"><MissingFilesPanel /></div>;
  else if (view.kind === "locations") centre = <div className="lib-pane"><FileLocationsPanel /></div>;
  else if (view.kind === "playlist") centre = view.id && playlistState.playlists.some((p) => p.id === view.id)
    ? <TrackBrowser scope={{ kind: "playlist", playlistId: view.id }} sidebarOpen={!prefs.sidebarCollapsed} queueOpen={!prefs.queueCollapsed} onToggleSidebar={() => setLibraryPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })} onToggleQueue={() => setLibraryPrefs({ queueCollapsed: !prefs.queueCollapsed })} onManageTags={() => setTagsOpen(true)} searchRef={searchRef} onOpenEditor={setEditor}
        heading={<>▤ {playlistState.playlists.find((p) => p.id === view.id)?.name}</>}
        headingActions={(selected) => <><PlaylistHeaderActions id={view.id!} selected={selected} onOpen={openPlaylist} onQueue={() => setView({ kind: "queue" })} /><LinkedPlaylistBanner playlistId={view.id!} onOpen={(job) => onOpenSpotifyLocal(job)} /></>} />
    : <EmptyPane icon="▤" title="Choose a playlist" body="Pick one from the list, or create a new one. Playlists keep their order and can repeat tracks." />;
  else if (view.kind === "crate") {
    const crate = view.id ? collections.collections.find((c) => c.id === view.id && c.kind === "crate") : undefined;
    centre = view.id && crate
      ? <TrackBrowser scope={{ kind: "crate", crateId: crate.id }} sidebarOpen={!prefs.sidebarCollapsed} queueOpen={!prefs.queueCollapsed} onToggleSidebar={() => setLibraryPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })} onToggleQueue={() => setLibraryPrefs({ queueCollapsed: !prefs.queueCollapsed })} onManageTags={() => setTagsOpen(true)} searchRef={searchRef}
          heading={<><span className="lib-swatch" style={crate.color ? { background: crate.color } : undefined} aria-hidden />{crate.icon || (crate.smart ? "⚡" : "▣")} {crate.name}</>}
          headingActions={(selected) => crate.smart ? <SmartOptions crate={crate} onEdit={() => setEditor({ crateId: crate.id })} onDeleted={() => setView({ kind: "crate", id: null })} /> : <CrateOptions crate={crate} selectedRefs={selected} onDeleted={() => setView({ kind: "crate", id: null })} />} onOpenEditor={setEditor} />
      : <EmptyPane icon="▣" title={crates.length ? "Choose a crate" : "No crates yet"} body={crates.length ? "Pick a crate from the sidebar to see its tracks." : "Use + Crate in the sidebar, then drag tracks onto it. Crates hold references only — audio files are never moved or changed."} />;
  } else {
    centre = <TrackBrowser onOpenEditor={setEditor} scope={{ kind: "collection", collection: view.key }} sidebarOpen={!prefs.sidebarCollapsed} queueOpen={!prefs.queueCollapsed} onToggleSidebar={() => setLibraryPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })} onToggleQueue={() => setLibraryPrefs({ queueCollapsed: !prefs.queueCollapsed })} onManageTags={() => setTagsOpen(true)} searchRef={searchRef} heading={<>{COLLECTION_LABEL[view.key]}</>}
      headingActions={view.key === "missing-key" ? () => <button className="lib-tool" title="Estimate the key from the audio for every track in this list. Tracks with unclear tonality may stay here." disabled={!counts["missing-key"]} onClick={() => void app.analysis.analyseTracks(lib.tracks.filter((t) => inCollection("missing-key", t, intel.records[t.ref], Date.now())), false, false, false)}>⚙ Analyse these tracks ({counts["missing-key"]})</button> : undefined} />;
  }

  const onTabKey = (e: React.KeyboardEvent) => {
    const i = SECTIONS.findIndex((s) => s.id === section);
    const to = e.key === "ArrowRight" ? SECTIONS[(i + 1) % SECTIONS.length] : e.key === "ArrowLeft" ? SECTIONS[(i + SECTIONS.length - 1) % SECTIONS.length] : null;
    if (!to) return;
    e.preventDefault(); switchSection(to.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-library-section="${to.id}"]`)?.focus());
  };

  const sidebarOpen = !prefs.sidebarCollapsed, queueOpen = !prefs.queueCollapsed;
  return (
    <div ref={root} className="music-library-workspace">
      <div className="library-sectionbar" title={onToggleExpanded ? `Double-click to ${expanded ? "show the decks" : "expand the library"}` : undefined} onDoubleClick={(e) => { if (e.target === e.currentTarget) onToggleExpanded?.(); }}>
        <nav className="library-section-tabs" role="tablist" aria-label="Music library sections" onKeyDown={onTabKey}>
          {SECTIONS.map((s) => <button key={s.id} role="tab" tabIndex={section === s.id ? 0 : -1} data-library-section={s.id} title={s.hint} className={section === s.id ? "active" : ""} aria-selected={section === s.id} onClick={() => switchSection(s.id)}>{s.label}</button>)}
        </nav>
        <button className="library-tags-btn" title="Manage tags: create, rename, colour, merge and delete the tags used for track intelligence" onClick={() => setTagsOpen(true)}># Tags</button>
        <ActiveEventBar browsing={view.kind === "eventstage"} onBrowse={() => setView({ kind: "eventstage" })} onOpen={() => { lastRoute.current = { tab: "overview", eventId: eventsActive.eventId, stageId: eventsActive.stageId, view: null }; setLibraryPrefs({ section: "events" }); setView({ kind: "events", route: lastRoute.current }); }} onBack={() => switchSection(section)} />
        {staged > 0 && !queueOpen && <button className="library-staged" onClick={() => setLibraryPrefs({ queueCollapsed: false })} title="Show the preparation queue">{staged} staged ◨</button>}
      </div>
      <LiveBar onOpenQueue={() => setLibraryPrefs({ queueCollapsed: false })} />
      <div className="library-three-panel" style={{ ["--lib-side" as string]: `${sidebarOpen ? prefs.sidebarWidth : 0}px`, ["--lib-queue" as string]: `${queueOpen ? prefs.queueWidth : 0}px` }}>
        <div className={`library-side${sidebarOpen ? "" : " collapsed"}`} hidden={!sidebarOpen}>{sidebar}</div>
        {sidebarOpen ? <ResizeHandle label="Resize library sidebar" value={prefs.sidebarWidth} min={SIDEBAR_LIMITS.min} max={SIDEBAR_LIMITS.max} grow="right" onChange={(w) => setLibraryPrefs({ sidebarWidth: w })} onDoubleClick={() => setLibraryPrefs({ sidebarWidth: SIDEBAR_LIMITS.default })} /> : <span />}
        <div className="library-centre">{centre}</div>
        {queueOpen ? <ResizeHandle label="Resize preparation queue" value={prefs.queueWidth} min={QUEUE_LIMITS.min} max={QUEUE_LIMITS.max} grow="left" onChange={(w) => setLibraryPrefs({ queueWidth: w })} onDoubleClick={() => setLibraryPrefs({ queueWidth: QUEUE_LIMITS.default })} /> : <span />}
        <div className="library-queue" hidden={!queueOpen}>{queueOpen && <PreparationQueue onCollapse={() => setLibraryPrefs({ queueCollapsed: true })} />}</div>
      </div>
      {templatesOpen && <TemplateGallery onClose={() => setTemplatesOpen(false)} onPick={(seed) => { setTemplatesOpen(false); setEditor({ seed, placement: "crate" }); }} />}
      {plMenu && (() => { const p = app.playlists.get(plMenu.id); if (!p) return null; const act = (fn: () => void) => () => { setPlMenu(null); fn(); }; return (
        <div className="collection-menu" role="menu" style={{ left: Math.min(plMenu.x, window.innerWidth - 190), top: Math.min(plMenu.y, window.innerHeight - 200) }}>
          <button role="menuitem" onClick={act(() => openPlaylist(p.id))}>Open</button>
          <button role="menuitem" onClick={act(() => { const copy = app.playlists.duplicate(p.id); if (copy) openPlaylist(copy.id); })}>Duplicate</button>
          <button role="menuitem" onClick={act(() => { app.collections.createCrate(p.name, p.refs); })}>Create Crate</button>
          {app.packages.available && <button role="menuitem" onClick={act(() => packageUi.exportItems([{ kind: "playlist", id: p.id }]))}>Export package…</button>}
          {app.packages.available && <button role="menuitem" onClick={act(() => packageUi.importPackage())}>Import package…</button>}
          <button role="menuitem" className="danger" onClick={act(() => { if (window.confirm(`Delete playlist “${p.name}”? Tracks and audio files stay in your library.`)) void app.playlists.remove(p.id); })}>Delete…</button>
        </div>); })()}
      {editor && <SmartCrateEditor key={editor.crateId ?? "new"} {...editor} onClose={() => setEditor(null)} onSaved={(id) => { const made = app.collections.get(id); if (made?.smart?.placement === "crate") { setLibraryPrefs({ section: "crates" }); openCrate(id); } }} />}
      {tagsOpen && <div className="modal-backdrop"><section className="modal library-tags-modal" role="dialog" aria-modal="true" aria-label="Tag manager"><TagManager forceOpen /><div className="modal-actions"><button onClick={() => setTagsOpen(false)}>Close</button></div></section></div>}
    </div>
  );
}

function EmptyPane({ icon, title, body }: { icon: string; title: string; body: string }) {
  return <div className="library-empty-pane" role="status"><span aria-hidden>{icon}</span><b>{title}</b><p>{body}</p></div>;
}

function PlaylistManagement({ onOpen }: { onOpen: (id: string) => void }) {
  const app = useApp(), state = usePlaylists(), lib = useLibraryState();
  const [query, setQuery] = useState(""), [renaming, setRenaming] = useState<string | null>(null), [name, setName] = useState(""), [deleting, setDeleting] = useState<string | null>(null);
  const visible = state.playlists.filter((p) => p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="playlist-manager" aria-label="Playlist management">
    <div className="playlist-manager-tools"><input autoFocus className="search-input" aria-label="Search playlists to manage" placeholder="Search playlists…" value={query} onChange={(e) => setQuery(e.target.value)} /><button className="primary" onClick={() => onOpen(app.playlists.create("New Playlist").id)}>＋ Create playlist</button><span className="hint">{visible.length} of {state.playlists.length} playlists</span></div>
    <div className="playlist-manager-list">
      {visible.map((p) => {
        const duration = p.refs.reduce((total, ref) => total + (lib.tracks.find((t) => t.ref === ref)?.durationMs ?? 0), 0);
        return <div className="playlist-manager-row" key={p.id}>
          <span className="playlist-manager-icon" aria-hidden>▤</span>
          <div className="playlist-manager-name">{renaming === p.id ? <form onSubmit={(e) => { e.preventDefault(); app.playlists.rename(p.id, name); setRenaming(null); }}><input autoFocus aria-label={`Rename ${p.name}`} value={name} onChange={(e) => setName(e.target.value)} /><button className="primary">Save</button><button type="button" onClick={() => setRenaming(null)}>Cancel</button></form> : <><b>{p.name}</b><small>{p.refs.length} tracks · {fmtDuration(duration)}</small></>}</div>
          <div className="playlist-manager-actions"><button onClick={() => onOpen(p.id)}>Open</button><button onClick={() => { setRenaming(p.id); setName(p.name); }}>Rename</button><button onClick={() => app.playlists.duplicate(p.id)}>Duplicate</button><button className="danger" onClick={() => setDeleting(p.id)}>Delete</button></div>
          {deleting === p.id && <div className="playlist-delete-confirm" role="alert"><strong>Delete “{p.name}”?</strong><span>Tracks and audio files stay in the library.</span><button className="danger delete-confirm-action" onClick={() => { void app.playlists.remove(p.id); setDeleting(null); }}>🗑 Delete playlist</button><button className="cancel prominent-cancel" onClick={() => setDeleting(null)}>✕ Cancel — keep playlist</button></div>}
        </div>;
      })}
      {!visible.length && <div className="playlist-home-empty">{state.playlists.length ? "No playlists match your search." : "No playlists yet. Create one to get started."}</div>}
    </div>
  </section>;
}
