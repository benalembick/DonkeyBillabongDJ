/**
 * Lower pane of the app. Two surfaces share it:
 *  - the Music Library (collections, crates, playlists, history, review) — see ./library/MusicBrowser.tsx;
 *  - the workspace browser for Mashup Projects, Learn and Audio Sources (Spotify, Apple Music, Audius, converter…).
 * Streaming tracks are browse-only; when a matching local file exists it can be loaded instead.
 *
 * Both surfaces stay mounted; switching between them only toggles visibility, so each keeps its state.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PROVIDER_CAPABILITIES } from "../providers/MusicProvider";
import { PROVIDER_NAMES, toTrackInfo, type ProviderView } from "../providers/StreamingStore";
import { summarize } from "../app/matching";
import { AudiusPane, useAudiusState } from "./AudiusPane";
import type { ResolutionResult } from "../matching/SmartTrackResolver";
import type { StreamingProviderId } from "../providers/streamingTypes";
import { useApp, useEngineState } from "./context";
import { useFrameStore } from "./hooks";
import { LearnNav, PlaylistNav } from "./PlaylistPanel";
import { deckCssLetter } from "./deckTheme";
import { useWorkspace } from "./workspaceHooks";
import { MashipsView } from "./MashipsPanel";
import { PracticePanel } from "./PracticePanel";
import { SpotifyLocalPanel, useSpotifyLocal } from "./SpotifyLocalPanel";
import { MediaStudioWorkspace } from "./media-studio/MediaStudioWorkspace";
import { mediaStudioStore } from "./media-studio/store";
import { PERMISSION_REMINDER } from "../acquire/providers";
import { PLAYABLE_STATES, STATE_LABEL } from "../acquire/types";
import type { StreamingTrack } from "../providers/streamingTypes";
import { TransitionWorkspace } from "./TransitionWorkspace";
import { ManualMashupWizard } from "./ManualMashupWizard";
import { AudioSourcesWorkspace } from "./AudioSourcesWorkspace";
import { LearnTabs } from "./LearnTabs";
import { TrainingWorkspace } from "./TrainingWorkspace";
import { TeachLoopWorkspace } from "./TeachLoopWorkspace";
import { MusicBrowser } from "./library/MusicBrowser";
import { fmtDuration } from "./library/TrackBrowser";

/** Workspace-browser sources. The Music Library surface has its own navigation. */
type Source = "audius" | "practice" | "transitions" | "training" | "teachloop" | "auto-mashups" | "manual-mashups" | "spotify-local" | "converter" | "recorder" | "online-media" | StreamingProviderId;
/** "transitions", "training" and "teachloop" open those Learn pages directly (they are not section homes). */
export type MainBrowserArea = "collections" | "playlists" | "mashups" | "practice" | "streaming" | "transitions" | "training" | "teachloop";
type WorkspaceArea = "mashups" | "practice" | "streaming";
const isWorkspaceArea = (a: MainBrowserArea | undefined): a is WorkspaceArea => a === "mashups" || a === "practice" || a === "streaming";

function useStreamingState() {
  const { streaming } = useApp();
  return useFrameStore(
    useCallback((cb) => streaming.on("change", cb), [streaming]),
    () => streaming.getState(),
  );
}

export function LibraryPanel({ navigation, onNavigateArea, expanded = false, onToggleExpanded }: { navigation?: { area: MainBrowserArea; id: number; open?: "all-tracks" | "learn-practice" | "learn-history" }; onNavigateArea?: (area: MainBrowserArea) => void; expanded?: boolean; onToggleExpanded?: () => void }) {
  const navRef = useRef<HTMLElement>(null);
  // Finished downloads are imported even when the Online Media workspace is closed.
  const studioApp = useApp();
  useEffect(() => { mediaStudioStore(studioApp); }, [studioApp]);
  /** Which workspace source is open; `null` = the Music Library surface. */
  const [source, setSource] = useState<Source | null>(() => navigation?.area === "transitions" || navigation?.area === "training" || navigation?.area === "teachloop" ? navigation.area : null);
  const [home, setHome] = useState<WorkspaceArea | null>(isWorkspaceArea(navigation?.area) ? navigation!.area as WorkspaceArea : null);
  const [practiceView, setPracticeView] = useState<"practice" | "history">("practice");
  const [creatingMashup, setCreatingMashup] = useState(false);
  const [spotifyLocalJob, setSpotifyLocalJob] = useState<string | null>(null);
  useEffect(() => { const show = () => setCreatingMashup(true); window.addEventListener("dbdj:create-mashup", show); return () => window.removeEventListener("dbdj:create-mashup", show); }, []);
  /** Back to the Music Library surface, optionally opening a playlist there (e.g. from Spotify → Local). */
  const toLibrary = useCallback((open?: { kind: "playlist"; id: string }) => {
    setHome(null); setSource(null);
    if (open) window.dispatchEvent(new CustomEvent("dbdj:library-open", { detail: open }));
  }, []);
  const openSpotifyLocal = (jobId: string | null = null) => { setHome(null); setSpotifyLocalJob(jobId); setSource("spotify-local"); };
  const openMaships = (kind: "auto" | "manual") => { setHome(null); setSource(kind === "manual" ? "manual-mashups" : "auto-mashups"); };
  const streams = useStreamingState();
  const audiusState = useAudiusState();
  /** Connection status on the right of a streaming item (text, so it doesn't rely on colour). */
  const status = (v: ProviderView) =>
    v.status?.connected ? <span className="count nav-status on" title="Connected">● on</span>
    : v.status?.configured ? <span className="count nav-status" title="Set up, not signed in">◐ sign in</span>
    : <span className="count nav-status" title="Not set up">○ off</span>;
  const label = (icon: string, text: string) => <span><span className="nav-icon" aria-hidden>{icon}</span>{text}</span>;
  const choose = (s: Source) => setSource(s);
  useEffect(() => {
    if (!navigation) return;
    const a = navigation.area;
    if (a === "transitions" || a === "training" || a === "teachloop") { setHome(null); setSource(a); }
    else if (isWorkspaceArea(a)) { setHome(a); }
    else if (navigation.open === "learn-practice" || navigation.open === "learn-history") { setHome(null); setPracticeView(navigation.open === "learn-practice" ? "practice" : "history"); choose("practice"); }
    else toLibrary();
  }, [navigation, toLibrary]);
  useLayoutEffect(() => {
    if (!navigation) return;
    const nav = navRef.current, area = navigation.area === "transitions" || navigation.area === "training" || navigation.area === "teachloop" ? "practice" : navigation.area;
    const start = nav?.querySelector<HTMLElement>(`[data-nav-area="${area}"]`), end = nav?.querySelector<HTMLElement>(`[data-nav-end="${area}"]`) ?? start;
    if (!nav || !start || !end) return;
    const navBox = nav.getBoundingClientRect(), startBox = start.getBoundingClientRect(), endBox = end.getBoundingClientRect();
    const top = startBox.top - navBox.top + nav.scrollTop, bottom = endBox.bottom - navBox.top + nav.scrollTop, sectionHeight = bottom - top, room = nav.clientHeight - 8;
    nav.scrollTop = sectionHeight <= room ? Math.max(0, Math.min(top - 4, bottom - nav.clientHeight + 4)) : Math.max(0, top - 4);
  }, [navigation?.area, navigation?.id]);
  const open = (s: Source) => { setHome(null); choose(s); if (s === "online-media") window.dispatchEvent(new Event("dbdj:maximise-lower")); };
  useEffect(() => {
    const onFindOnline = () => open("online-media");
    window.addEventListener("dbdj:open-online-media", onFindOnline);
    return () => window.removeEventListener("dbdj:open-online-media", onFindOnline);
  });
  const workspace = home !== null || source !== null;
  const activeArea: WorkspaceArea = home ?? (source === "auto-mashups" || source === "manual-mashups" ? "mashups" : source === "practice" || source === "transitions" || source === "training" || source === "teachloop" ? "practice" : "streaming");
  const item = (s: Source, label: React.ReactNode, navEnd?: WorkspaceArea) => (
    <button data-source={s} data-nav-end={navEnd} className={!home && source === s ? "active" : ""} onClick={() => open(s)}>
      {label}
    </button>
  );
  return (
    <>
      <div className="library-surface" hidden={workspace}>
        <MusicBrowser onOpenSpotifyLocal={(job) => openSpotifyLocal(job)} onToggleExpanded={onToggleExpanded} expanded={expanded} />
      </div>
      <div className="library-surface workspace-surface" hidden={!workspace}>
        <div className="browser header-navigation workspace-browser">
          <nav className="browser-sources" ref={navRef}>
            <PlaylistNav showPlaylists={false} mashipsSelected={!home && source === "manual-mashups" ? "manual" : !home && source === "auto-mashups" ? "auto" : null} playlistsSelected={null} activeArea={activeArea === "mashups" || activeArea === "practice" ? activeArea : null} onMaships={openMaships} onQueue={() => toLibrary()} onArea={(area) => { setHome(area as WorkspaceArea); onNavigateArea?.(area); }} onManage={() => toLibrary()} onDownloads={() => toLibrary()} onMashups={() => toLibrary()} onYourPlaylists={() => toLibrary()} />
            <button data-nav-area="streaming" className={`browser-heading browser-section-link${activeArea === "streaming" ? " active" : ""}`} onClick={() => { setHome("streaming"); onNavigateArea?.("streaming"); }}>AUDIO SOURCES <span>›</span></button>
            {item("spotify", <>{label("◉", "Spotify")}{status(streams.spotify)}</>)}
            {item("spotify-local", <>{label("⇄", "Spotify → Local")}</>)}
            {item("apple-music", <>{label("♪", "Apple Music")}{status(streams["apple-music"])}</>)}
            {item("audius", <>{label("◎", "Audius")}<span className={`count nav-status${audiusState.connection === "ok" ? " on" : ""}`} title={audiusState.connection === "error" ? "Can't reach Audius" : "Free streaming"}>{audiusState.connection === "ok" ? "● free" : audiusState.connection === "error" ? "▲ offline" : "○ free"}</span></>)}
            {item("converter", <>{label("⇩", "High Speed Converter")}</>)}
            {item("recorder", <>{label("●", "App Recorder")}</>)}
            {item("online-media", <>{label("☁", "Online Media")}</>, "streaming")}
            <LearnNav learnSelected={!home && (source === "transitions" || source === "training" || source === "teachloop") ? source : !home && source === "practice" ? practiceView : null} activeArea={activeArea === "mashups" || activeArea === "practice" ? activeArea : null} onArea={(area) => { setHome(area as WorkspaceArea); onNavigateArea?.(area); }} onLearn={(view) => { if (view === "training" || view === "teachloop") window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: view })); else if (view === "transitions") { open("transitions"); onNavigateArea?.("transitions"); } else { setPracticeView(view); open("practice"); } }} />
          </nav>
          <div className="browser-body">
            {home ? <SectionHome area={home} open={open} openPractice={(view) => { setPracticeView(view); open("practice"); }} /> : source === "spotify-local" ? <SpotifyLocalPanel jobId={spotifyLocalJob} onOpenPlaylist={(id) => toLibrary({ kind: "playlist", id })} /> : source === "practice" ? <div className="learn-area"><LearnTabs active={practiceView} /><div className="learn-area-body"><PracticePanel key={practiceView} initialView={practiceView} /></div></div> : source === "transitions" ? <div className="learn-area"><LearnTabs active="transitions" /><div className="learn-area-body"><TransitionWorkspace /></div></div> : source === "training" ? <div className="learn-area"><LearnTabs active="training" /><div className="learn-area-body"><TrainingWorkspace /></div></div> : source === "teachloop" ? <div className="learn-area"><LearnTabs active="teachloop" /><div className="learn-area-body"><TeachLoopWorkspace /></div></div> : source === "auto-mashups" ? <MashipsView kind="auto" /> : source === "manual-mashups" ? <MashipsView kind="manual" /> : source === "audius" ? <AudiusPane /> : source === "online-media" ? <MediaStudioWorkspace /> : source === "converter" || source === "recorder" ? <AudioSourcesWorkspace mode={source} /> : source ? <ProviderPane id={source} onPrepare={() => openSpotifyLocal(null)} /> : null}
          </div>
          {creatingMashup && <ManualMashupWizard onClose={() => setCreatingMashup(false)} />}
        </div>
      </div>
    </>
  );
}

function SectionHome({ area, open, openPractice }: { area: WorkspaceArea; open: (s: Source) => void; openPractice: (view: "practice" | "history") => void }) {
  const app = useApp();
  const mashups = useFrameStore(useCallback((cb) => app.liveMashup.on("change", cb), [app.liveMashup]), () => app.liveMashup.getState());
  const practice = useFrameStore(useCallback((cb) => app.practice.on("change", cb), [app.practice]), () => app.practice.getState());
  const streams = useStreamingState(), audius = useAudiusState();
  const Tile = ({ icon, title, detail, onClick, accent, featured = false }: { icon: string; title: string; detail: string; onClick: () => void; accent?: string; featured?: boolean }) => <button className={`nav-tile${featured ? " featured" : ""}`} onClick={onClick} style={{ ["--tile-accent" as string]: accent }}><span className="nav-tile-icon">{icon}</span><span><b>{title}</b><small>{detail}</small></span><i>›</i></button>;
  let title = "MASHUP PROJECTS", tiles: React.ReactNode;
  if (area === "mashups") { tiles = <><Tile icon="＋" title="Create New Mashup" detail="Choose two tracks and build a manual mashup step by step" onClick={() => window.dispatchEvent(new Event("dbdj:create-mashup"))} accent="#39dca0" featured /><Tile icon="⚡" title="Auto Mashups" detail={`${mashups.recipes.filter((r) => !r.manual).length} saved projects`} onClick={() => open("auto-mashups")} accent="#ff9f43" /><Tile icon="🎚" title="Manual Mashups" detail={`${mashups.recipes.filter((r) => !!r.manual).length} saved deck setups`} onClick={() => open("manual-mashups")} accent="#d16cff" /></>; }
  else if (area === "practice") { title = "LEARN"; tiles = <><Tile icon="⇄" title="Transition Guides" detail="Plan and rehearse transitions using both tracks' beat grids, phrases, energy and vocals" onClick={() => open("transitions")} accent="#ff6bd6" /><Tile icon="◇" title="DJ Training Curriculum" detail="Seven guided lessons, from beatmatching to effects transitions" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: "training" }))} accent="#ffd166" /><Tile icon="🎓" title="Teach Me: Live Looping" detail="Hands-on lessons in the real Looper engine — no microphone needed" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:navigate", { detail: "teachloop" }))} accent="#ff9f43" /><Tile icon="▶" title="Start or Continue Practice" detail="Choose difficulty and begin a mixing challenge" onClick={() => openPractice("practice")} accent="#39dca0" /><Tile icon="↗" title="Practice History" detail={`${practice.history.length} sessions · review your progress`} onClick={() => openPractice("history")} accent="#4ca8ff" /></>; }
  else { title = "AUDIO SOURCES"; tiles = <><Tile icon="◉" title="Spotify" detail={streams.spotify.status?.connected ? "Connected" : "Browse and configure Spotify"} onClick={() => open("spotify")} accent="#1ed760" /><Tile icon="♪" title="Apple Music" detail={streams["apple-music"].status?.connected ? "Connected" : "Browse and configure Apple Music"} onClick={() => open("apple-music")} accent="#fa586a" /><Tile icon="●" title="Audius" detail={audius.connection === "ok" ? "Connected · free streaming" : "Free music discovery"} onClick={() => open("audius")} accent="#8b5cf6" /><Tile icon="☁" title="Online Media Studio" detail="Discover online media, import authorised audio and video, batch playlists and prepare clips and samples" onClick={() => open("online-media")} accent="#5ab4ff" /><Tile icon="⇩" title="High Speed Converter" detail="Convert local audio and import it into your library" onClick={() => open("converter")} accent="#39dca0" /><Tile icon="●" title="App Recorder" detail="Record permitted Vivaldi audio as MP3 or WAV" onClick={() => open("recorder")} accent="#4ca8ff" /></>; }
  return <div className="section-home"><div className="section-home-title"><b>{title}</b><span>Choose where you want to go</span></div><div className="nav-tiles">{tiles}</div></div>;
}

// ─────────────────────────────── Streaming ───────────────────────────────

function ProviderPane({ id, onPrepare }: { id: StreamingProviderId; onPrepare: () => void }) {
  const { streaming } = useApp();
  const view = useStreamingState()[id];
  const name = PROVIDER_NAMES[id];

  useEffect(() => {
    void streaming.refresh(id);
  }, [streaming, id]);

  if (!streaming.available) {
    return (
      <div className="provider-msg">
        <h3>{name}</h3>
        <p>Connecting streaming accounts needs the desktop app (npm run dev / the installed app). It isn't available in browser mode.</p>
      </div>
    );
  }
  if (!view.status) return <div className="provider-msg">{view.error ? `⚠ ${view.error}` : "Loading…"}</div>;

  return (
    <div className="provider">
      <RestrictionBanner id={id} />
      {view.error && <div className="provider-error">⚠ {view.error}</div>}
      {!view.status.configured ? (
        id === "spotify" ? <SpotifySetup view={view} /> : <AppleSetup view={view} />
      ) : !view.status.connected ? (
        <ConnectStep id={id} view={view} />
      ) : (
        <ConnectedView id={id} view={view} onPrepare={onPrepare} />
      )}
    </div>
  );
}

function RestrictionBanner({ id }: { id: StreamingProviderId }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="restriction">
      🔎 <b>Smart Match:</b> {PROVIDER_NAMES[id]} is your discovery &amp; playlist source. When you load a track, the app finds the same
      recording (by ISRC, then title/artist/version/length) in your <b>local library</b> and plays that file. {PROVIDER_NAMES[id]} audio itself is
      never used — its terms don't allow mixing in third-party apps.{" "}
      <button className="linklike" onClick={() => setOpen((o) => !o)}>{open ? "Hide details" : "Why?"}</button>
      {open && <p className="hint">{PROVIDER_CAPABILITIES[id].restriction}</p>}
    </div>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copy-field">
      <code>{value}</code>
      <button
        className="tiny"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </span>
  );
}

function SpotifySetup({ view }: { view: ProviderView }) {
  const { streaming, platform } = useApp();
  const [clientId, setClientId] = useState("");
  const redirect = view.status?.redirectUri ?? "http://127.0.0.1:43821/callback";
  return (
    <div className="setup">
      <h3>Connect Spotify Premium</h3>
      <p className="hint">Spotify only lets apps sign in with a Client ID you create (free, about 2 minutes). You only need to do this once.</p>
      <ol>
        <li>
          Open the{" "}
          <button className="linklike" onClick={() => platform.openExternal("https://developer.spotify.com/dashboard")}>
            Spotify Developer Dashboard
          </button>{" "}
          and log in with your Premium account → <b>Create app</b>.
        </li>
        <li>
          Name it anything (e.g. "My DJ app"). Under <b>Redirect URIs</b> add exactly: <CopyField value={redirect} />
        </li>
        <li>
          Tick <b>Web API</b>, accept the terms and save.
        </li>
        <li>
          Open <b>Settings</b> of the new app, copy the <b>Client ID</b> and paste it here:
        </li>
      </ol>
      <div className="row">
        <input className="wide" placeholder="Spotify Client ID (32 characters)" value={clientId} onChange={(e) => setClientId(e.target.value)} />
        <button className="primary" disabled={view.busy || clientId.trim().length < 32} onClick={() => void streaming.configure("spotify", { clientId })}>
          Save
        </button>
      </div>
      <p className="hint">
        Spotify limits personal ("development mode") apps to 5 accounts and requires Premium. To let another account connect, add
        its email under <b>User Management</b> in the dashboard.
      </p>
    </div>
  );
}

function AppleSetup({ view }: { view: ProviderView }) {
  const { streaming, platform } = useApp();
  const [mode, setMode] = useState<"key" | "token">("key");
  const [teamId, setTeamId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [token, setToken] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const ready = mode === "token" ? token.trim().length > 20 : teamId.trim() && keyId.trim() && privateKey.includes("PRIVATE KEY");
  return (
    <div className="setup">
      <h3>Connect Apple Music</h3>
      <p className="hint">
        Apple requires every app that reads Apple Music to have a <b>MusicKit key</b> from an{" "}
        <button className="linklike" onClick={() => platform.openExternal("https://developer.apple.com/programs/")}>
          Apple Developer Program
        </button>{" "}
        membership. Your Apple Music subscription alone is not enough — this is Apple's rule, not ours.
      </p>
      <div className="row">
        <label>
          <input type="radio" checked={mode === "key"} onChange={() => setMode("key")} /> I have a MusicKit key (.p8)
        </label>
        <label>
          <input type="radio" checked={mode === "token"} onChange={() => setMode("token")} /> I have a developer token
        </label>
      </div>
      {mode === "key" ? (
        <>
          <ol>
            <li>
              In{" "}
              <button className="linklike" onClick={() => platform.openExternal("https://developer.apple.com/account/resources/authkeys/list")}>
                Certificates, IDs &amp; Profiles → Keys
              </button>{" "}
              create a key with <b>Media Services (MusicKit)</b> enabled and download the <code>AuthKey_XXXXXXXXXX.p8</code> file.
            </li>
            <li>Your <b>Team ID</b> is shown under Membership details; the <b>Key ID</b> is shown next to the key.</li>
          </ol>
          <div className="form-grid">
            <span>Team ID</span>
            <input value={teamId} onChange={(e) => setTeamId(e.target.value)} placeholder="e.g. A1B2C3D4E5" />
            <span>Key ID</span>
            <input value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="e.g. 9Z8Y7X6W5V" />
            <span>Private key</span>
            <span>
              <button onClick={() => fileRef.current?.click()}>{privateKey ? "✓ Key loaded — change…" : "Choose .p8 file…"}</button>
              <input
                ref={fileRef}
                type="file"
                accept=".p8"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then(setPrivateKey);
                }}
              />
            </span>
          </div>
          <p className="hint">The key is stored encrypted by your operating system's keychain and only used to sign Apple Music API requests.</p>
        </>
      ) : (
        <textarea className="wide" rows={4} placeholder="Paste a MusicKit developer token (JWT)" value={token} onChange={(e) => setToken(e.target.value)} />
      )}
      <div className="row">
        <button
          className="primary"
          disabled={view.busy || !ready}
          onClick={() => void streaming.configure("apple-music", mode === "token" ? { developerToken: token } : { teamId, keyId, privateKey })}
        >
          {view.busy ? "Checking with Apple…" : "Save & verify"}
        </button>
      </div>
    </div>
  );
}

function ConnectStep({ id, view }: { id: StreamingProviderId; view: ProviderView }) {
  const { streaming } = useApp();
  return (
    <div className="setup">
      <h3>{PROVIDER_NAMES[id]} is set up — sign in to your account</h3>
      <p className="hint">
        Your web browser will open for you to sign in to {PROVIDER_NAMES[id]} and approve <b>read-only</b> access to your library and playlists.
        Then come back here.
      </p>
      <div className="row">
        <button className="primary big" disabled={view.busy} onClick={() => void streaming.connect(id)}>
          {view.busy ? "Waiting for you to sign in in the browser…" : `Connect ${PROVIDER_NAMES[id]} account`}
        </button>
        <button disabled={view.busy} onClick={() => void streaming.disconnect(id, true)}>
          Change credentials
        </button>
      </div>
    </div>
  );
}

const LOCKED_HELP =
  "Spotify only gives this app the tracks of playlists you own or collaborate on. To use one fully, copy its tracks into one of your playlists in Spotify (select all → Add to playlist → New playlist).";

function ConnectedView({ id, view, onPrepare }: { id: StreamingProviderId; view: ProviderView; onPrepare: () => void }) {
  const { streaming } = useApp();
  const [q, setQ] = useState("");
  // Locked playlists can still be read with an installed spotDL (desktop), slowly the first time.
  const sl = useSpotifyLocal();
  const viaSpotdl = id === "spotify" && !!sl.providers.find((p) => p.id === "spotdl")?.state?.available;
  return (
    <div className="connected">
      <div className="toolbar">
        <span className="status ok">● {view.status?.account ?? "Connected"}</span>
        {view.status?.detail && <span className="warn">⚠ {view.status.detail}</span>}
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            if (q.trim()) void streaming.search(id, q);
          }}
        >
          <input placeholder={`Search ${PROVIDER_NAMES[id]}…`} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="submit">Search</button>
        </form>
        <button onClick={() => void streaming.loadPlaylists(id)}>↻</button>
        <button onClick={() => void streaming.disconnect(id)}>Disconnect</button>
      </div>
      <div className="provider-split">
        <ul className="playlists">
          {view.playlists.filter((p) => p.readable).map((p) => (
            <li key={p.id}>
              <button className={view.selected === p.id ? "active" : ""} onClick={() => void streaming.openPlaylist(id, p.id)}>
                {p.name}
                {p.trackCount ? <span className="count">{p.trackCount}</span> : null}
              </button>
            </li>
          ))}
          {view.playlists.some((p) => !p.readable) && (
            <li className="playlists-locked-heading" title={LOCKED_HELP}>
              🔒 By other people <span className="hint">({view.playlists.filter((p) => !p.readable).length})</span>
              <div className="hint">{viaSpotdl ? "Spotify doesn't share their tracks with this app. Click one to read it with spotDL (the first read can take several minutes)." : "Spotify doesn't share their tracks with this app."}</div>
            </li>
          )}
          {view.playlists.filter((p) => !p.readable).map((p) => (
            <li key={p.id}>
              <button
                className={`locked ${view.selected === p.id ? "active" : ""}`}
                disabled={!viaSpotdl}
                title={`${p.note ?? ""} — ${viaSpotdl ? "read with spotDL (slow the first time, then cached)" : LOCKED_HELP}`}
                onClick={() => void streaming.openPlaylist(id, p.id)}
              >
                <span>🔒 {p.name}</span>
                {p.trackCount ? <span className="count">{p.trackCount}</span> : null}
              </button>
            </li>
          ))}
          {view.playlists.length === 0 && !view.loading && <li className="hint">No playlists</li>}
        </ul>
        <StreamingTracks view={view} onPrepare={id === "spotify" ? onPrepare : undefined} />
      </div>
    </div>
  );
}

function useMatchingTick(): void {
  const { matching } = useApp();
  const [, force] = useState(0);
  useEffect(() => {
    let frame = 0;
    return matching.on("change", () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        force((n) => n + 1);
      });
    });
  }, [matching]);
}

function MatchBadge({ r }: { r: ResolutionResult | undefined }) {
  const { matching } = useApp();
  if (!r) return <span className="match-badge pending">…</span>;
  const srcId = r.best?.source ?? r.cachedMapping?.audioSource;
  const src = srcId ? matching.sourceName(srcId).toUpperCase().replace("LOCAL LIBRARY", "LOCAL") : "";
  switch (r.status) {
    case "resolved":
      return <span className="match-badge ok" title={`${r.confidence}% · ${r.method}${r.userConfirmed ? " · your saved match" : ""}`}>✓ {src} {r.confidence}%</span>;
    case "possible":
      return <span className="match-badge warn" title="Check before loading">⚠ {src} POSSIBLE {r.confidence}%</span>;
    case "ambiguous":
      return <span className="match-badge warn" title="Several versions match">⇆ {r.candidates.length} MATCHES</span>;
    default:
      return <span className="match-badge none">✕ NO PLAYABLE SOURCE</span>;
  }
}

/** Per-row Spotify → Local download into the "Downloads" playlist, showing that track's live state. */
function DownloadButton({ track }: { track: StreamingTrack }) {
  const { spotifyLocal } = useApp();
  useSpotifyLocal(); // re-render as the entry moves through its states
  const e = spotifyLocal.downloadEntry(track.id);
  const go = () => spotifyLocal.downloadTrack(track);
  if (!e) {
    return (
      <button className="tiny sl-dl" onClick={go} title={`Download into the "Downloads" playlist (library → watched folder → download providers). ${PERMISSION_REMINDER}`}>
        ⇩ Download
      </button>
    );
  }
  const busy = e.state === "pending" || e.state === "matching" || e.state === "importing" || e.state === "downloading";
  const label =
    e.state === "downloading" ? `⇩ ${Math.round((e.progress ?? 0) * 100)}%`
    : busy ? "⇩ …"
    : PLAYABLE_STATES.has(e.state) ? "✓ Downloaded"
    : e.state === "needs-review" ? "? Review"
    : e.state === "awaiting-file" ? "⏳ Retry"
    : "✕ Retry";
  const retry = e.state === "failed" || e.state === "cancelled" || e.state === "awaiting-file";
  return (
    <button
      className={`tiny sl-dl st-${e.state}`}
      disabled={busy || PLAYABLE_STATES.has(e.state) || e.state === "needs-review"}
      onClick={retry ? go : undefined}
      title={`${STATE_LABEL[e.state]}${e.detail ? ` — ${e.detail}` : ""}${e.state === "needs-review" ? " (open Spotify → Local → Downloads to choose)" : ""}`}
    >
      {label}
    </button>
  );
}

function StreamingTracks({ view, onPrepare }: { view: ProviderView; onPrepare?: () => void }) {
  const { platform, matching, spotifyLocal, spotifySession } = useApp();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => setPicked(new Set()), [view.selected]);
  const prepare = () => {
    if (!onPrepare) return;
    if (view.selected === "search") {
      const chosen: StreamingTrack[] = view.tracks.filter((t) => picked.has(t.id));
      if (!chosen.length) return;
      spotifyLocal.previewSelection(chosen, `Spotify picks ${new Date().toLocaleDateString()}`);
    } else if (view.selected) void spotifyLocal.preview(view.selected === "__liked__" ? { type: "liked", id: "__liked__" } : { type: "playlist", id: view.selected });
    onPrepare();
  };
  const engineState = useEngineState();
  const { deckMode } = useWorkspace();
  useMatchingTick();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [resolving, setResolving] = useState(false);
  useEffect(() => matching.on("progress", setProgress), [matching]);
  // Resolve the visible list against the local library as soon as it's shown (instant, all local).
  useEffect(() => {
    if (view.tracks.length) void matching.resolveList(view.tracks);
  }, [view.tracks, matching]);

  if (view.loading) {
    const theirs = view.playlists.find((p) => p.id === view.selected)?.note;
    return (
      <div className="provider-msg">
        Loading…
        {theirs && <p className="hint">{theirs}: Spotify doesn't share other people's playlists with this app, so the desktop app reads it with your installed spotDL. The first time can take a few minutes for a big playlist; after that it opens instantly.</p>}
      </div>
    );
  }
  if (!view.selected) return <div className="provider-msg">Choose a playlist or search.</div>;
  const results = view.tracks.map((t) => matching.resultFor(t));
  const sum = summarize(results);
  const review = results.filter((r) => r && (r.status === "possible" || r.status === "ambiguous")).length;

  return (
    <div className="table-wrap">
      <div className="toolbar match-summary">
        <b>{view.tracks.length}</b> tracks ·{" "}
        {Object.entries(sum.bySource).map(([s, n]) => (
          <span key={s} className="ok-text">
            {n} {matching.sourceName(s).replace("Local Library", "Local")} ·{" "}
          </span>
        ))}
        <span className="warn">{review} to review</span> · <span className="hint">{sum.unavailable} unavailable</span> ·{" "}
        <b>
          {sum.playable} / {view.tracks.length} PLAYABLE
        </b>
        {progress && <span className="hint"> · matching {progress.done}/{progress.total}…</span>}
        <button
          disabled={resolving}
          title="Match every track now (local library + connected DJ services) and cache the results before your set"
          onClick={() => {
            setResolving(true);
            void matching.preResolve(view.tracks).finally(() => setResolving(false));
          }}
        >
          {resolving ? "Resolving…" : "⟳ Resolve playlist"}
        </button>
        {onPrepare && (
          <button
            className="primary"
            disabled={view.selected === "search" && picked.size === 0}
            title={view.selected === "search" ? "Tick the tracks to prepare as a local playlist" : "Create a local playlist of real files in this playlist's order"}
            onClick={prepare}
          >
            ⇄ Prepare Local Playlist{view.selected === "search" ? ` (${picked.size})` : ""}
          </button>
        )}
      </div>
      {onPrepare && <p className="sl-permission sl-permission-compact">⚖ ⇩ Download saves a track into your “Downloads” playlist. {PERMISSION_REMINDER}</p>}
      <table>
        <thead>
          <tr>
            {onPrepare && view.selected === "search" && <th />}
            <th />
            <th>Title</th>
            <th>Artist</th>
            <th>Time</th>
            <th>Metadata</th>
            <th>Playable source</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {view.tracks.map((t, i) => {
            const r = results[i];
            return (
              <tr
                key={t.id}
                className={r?.status === "resolved" ? "" : "stream-only"}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-dbdj-track", JSON.stringify(toTrackInfo(t)));
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onDoubleClick={() => matching.inspect(t)}
              >
                {onPrepare && view.selected === "search" && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${t.title} for a local playlist`}
                      checked={picked.has(t.id)}
                      onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(t.id); else n.delete(t.id); return n; })}
                    />
                  </td>
                )}
                <td>{t.artworkUrl ? <img className="art" src={t.artworkUrl} alt="" loading="lazy" /> : null}</td>
                <td>{t.title}</td>
                <td>{t.artist}</td>
                <td>{fmtDuration(t.durationMs)}</td>
                <td>
                  <span className={`source-badge ${t.provider}`}>{t.provider === "spotify" ? "SPOTIFY" : "APPLE MUSIC"}</span>
                </td>
                <td>
                  <button className="linklike badge-btn" onClick={() => matching.inspect(t)} title="Match details">
                    <MatchBadge r={r} />
                  </button>
                </td>
                <td className="row-actions">
                  {engineState.decks.slice(0, deckMode).map((d, deck) => (
                    <button
                      key={deck}
                      className={`tiny deck-${deckCssLetter(deck)}-btn`}
                      disabled={d.playing}
                      title={r?.status === "resolved" ? `Load the matched file into deck ${String.fromCharCode(65 + deck)}` : "Find a playable version first"}
                      onClick={() => void matching.loadToDeck(deck, toTrackInfo(t), t)}
                    >
                      → {String.fromCharCode(65 + deck)}
                    </button>
                  ))}
                  {onPrepare && t.provider === "spotify" && <DownloadButton track={t} />}
                  {t.externalUrl && (
                    <button className="tiny" title="Open in the service's own app" onClick={() => t.provider === "spotify" ? void spotifySession.playback.openTrack(t) : platform.openExternal(t.externalUrl!)}>
                      ↗
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
