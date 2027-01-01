/**
 * Electron main process.
 *
 * Responsibilities are deliberately small: window lifecycle, OS permissions
 * (MIDI / audio output selection), and filesystem access for the renderer via
 * a narrow IPC surface. All DJ, audio and controller logic lives in the
 * renderer's engine layers so it can also run in browser mode.
 */
import { app, BrowserWindow, dialog, ipcMain, screen, session, shell, systemPreferences, type IpcMainInvokeEvent, type OpenDialogOptions } from "electron";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerStreamingIpc } from "./streaming/ipc";
import { registerAcquireIpc } from "./acquire/ipc";
import { registerMediaStudioIpc } from "./media-studio/ipc";
import { registerStemIpc } from "./stems/host";
import { registerPackageIpc } from "./package/ipc";
import { registerShowPackIpc } from "./media/showPack";
import { registerRemoteIpc } from "./remote/ipc";
import { registerScreenWallIpc } from "./screenwall/ipc";
import { registerDistributedIpc } from "./distributed/ipc";
import { registerLightingIpc } from "./lighting/ipc";
import { registerAudienceOutput } from "./audienceOutput";
import { registerConsoleWindow } from "./consoleWindow";
import { registerUpdater } from "./updater";
import { transcodeToWav } from "./audio/transcode";
import { initialWindowState, trackWindowState } from "./windowState";
import { handleArtProtocol, registerArtScheme } from "./library/artwork";
import { attachMediaProtocol, registerMediaIpc, registerMediaScheme } from "./media/mediaStore";

registerArtScheme();
registerMediaScheme();
import * as libraryDb from "./library/db";
import * as aiProvider from "./ai/complete";
import * as musicBrainz from "./ai/musicbrainz";
import { readTags } from "./library/tags";
import { readEmbeddedCues, writeEmbeddedCues } from "./library/cueTags";
import { writeTags } from "./library/tagWrite";
import { moveToDelete } from "./library/toDelete";
import { transferFiles, type TransferItem } from "./library/relocate";
import type { TagPatch } from "../src/library/tags";
import { autoDJFixtures, runAutoDJSmoke } from "./autodjSmoke";
import { runLightingSmoke } from "./lightingSmoke";
import { runKnobSmoke } from "./knobSmoke";
import { runScratchSmoke } from "./scratchSmoke";
import { runKeylockSmoke } from "./keylockSmoke";
import { runBigLibrarySmoke } from "./libSmoke";
import { runMovementSmoke } from "./movementSmoke";
import { runDeskLinkSmoke } from "./deskLinkSmoke";
import { runTransitionSmoke } from "./transitionSmoke";
import { runTrainingSmoke } from "./trainingSmoke";
import { dropWatchedFile, runSpotifyLocalSmoke, spotifyLocalFixtures } from "./spotifyLocalSmoke";
import { runLooksSmoke } from "./looksSmoke";
import { runDeckThemeSmoke } from "./deckThemeSmoke";
import { runDrumsSmoke } from "./drumsSmoke";
import { registerMixRecorderIpc } from "./recording/mixRecorder";

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".m4a", ".aac", ".mp4", ".flac", ".ogg", ".opus", ".aif", ".aiff"]);
// "media" (microphone/camera) is deliberately NOT here: granting it made Chromium touch the
// microphone at startup (device enumeration), and macOS showed a permission prompt for each
// attempt. Output devices only need "speaker-selection". See micAllowed() below.
const ALLOWED_PERMISSIONS = new Set(["midi", "midiSysex", "speaker-selection", "clipboard-sanitized-write", "serial"]);

/** Set once the user picks the microphone (lighting sound-to-light source). */
let micWanted = false;
let micAsk: Promise<boolean> | null = null;

/** One system prompt at most (macOS): concurrent callers share the same request. */
async function ensureMicAccess(): Promise<{ granted: boolean; status: string }> {
  if (process.platform !== "darwin") return { granted: true, status: "granted" };
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (status === "granted") return { granted: true, status };
  if (status === "denied" || status === "restricted") return { granted: false, status };
  micAsk ??= systemPreferences.askForMediaAccess("microphone").finally(() => { micAsk = null; });
  const granted = await micAsk;
  return { granted, status: granted ? "granted" : "denied" };
}

/** Audio capture only once the user asked for the microphone; never the camera. */
function micAllowed(details: { mediaType?: string; mediaTypes?: string[] } | undefined): boolean {
  const types = details?.mediaTypes ?? (details?.mediaType ? [details.mediaType] : []);
  return micWanted && !types.includes("video") && (types.length === 0 || types.includes("audio"));
}

// Smoke tests run in a throwaway profile so they never touch the user's library, settings or credentials.
if (process.env.DBDJ_SMOKE_TEST) {
  app.setPath("userData", process.env.DBDJ_SMOKE_USERDATA ?? path.join(os.tmpdir(), `dbdj-smoke-${process.pid}`));
}

// A DJ app must keep processing controller input and audio when not focused / minimised.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// Audio monitoring (phones and Desktop Remotes) negotiates WebRTC on the local network. Chromium hides LAN addresses behind random ".local" names that many peers cannot resolve; this app is not a web page that needs that privacy, so offer the real LAN address.
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");

function isAudioFile(p: string): boolean {
  return AUDIO_EXTENSIONS.has(path.extname(p).toLowerCase());
}

async function scanFolder(root: string, maxDepth = 6): Promise<{ path: string; name: string; size: number }[]> {
  const out: { path: string; name: string; size: number }[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // unreadable folder: skip, never fail the whole scan
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      // Rejected duplicates are parked in "ToDelete" folders; scanning a parent must not bring them back.
      if (e.isDirectory() && e.name === "ToDelete") continue;
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && isAudioFile(e.name)) {
        try {
          const st = await fs.stat(full);
          out.push({ path: full, name: e.name, size: st.size });
        } catch {
          /* ignore */
        }
      }
    }
  }
  await walk(root, 0);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function registerIpc(): void {
  registerMixRecorderIpc();
  registerPackageIpc();
  registerRemoteIpc();
  registerDistributedIpc();
  ipcMain.handle("dbdj:preparation:load", () => libraryDb.loadPreparationChunked());
  ipcMain.handle("dbdj:preparation:save", (_e, r) => libraryDb.savePreparation(r));
  ipcMain.handle("dbdj:preparation:waveform", (_e, id: string) => libraryDb.loadWaveform(String(id)));
  ipcMain.handle("dbdj:preparation:waveform-save", (_e, r) => libraryDb.saveWaveform(r));
  ipcMain.handle("dbdj:mashups:load", () => libraryDb.loadMashupRecipes());
  ipcMain.handle("dbdj:mashups:save", (_e, r) => libraryDb.saveMashupRecipe(r));
  ipcMain.handle("dbdj:mashups:remove", (_e, id: string) => libraryDb.removeMashupRecipe(String(id)));
  ipcMain.handle("dbdj:sets:load", () => libraryDb.loadDjSets());
  ipcMain.handle("dbdj:sets:save", (_e, s) => libraryDb.saveDjSet(s));
  ipcMain.handle("dbdj:sets:remove", (_e, id: string) => libraryDb.removeDjSet(String(id)));
  // AI Library Assistant: provider calls and API keys stay in the main process.
  ipcMain.handle("dbdj:ai:complete", (_e, req) => aiProvider.complete(req));
  ipcMain.handle("dbdj:ai:mbLookup", (_e, q) => musicBrainz.lookup(q));
  ipcMain.handle("dbdj:ai:hasKey", (_e, p: string) => aiProvider.hasKey(String(p)));
  ipcMain.handle("dbdj:ai:setKey", (_e, p: string, key: string | null) => aiProvider.setKey(String(p), key === null ? null : String(key)));
  ipcMain.handle("dbdj:docs:load", (_e, kind: string) => libraryDb.loadDocs(kind));
  ipcMain.handle("dbdj:docs:save", (_e, kind: string, d) => libraryDb.saveDoc(kind, d));
  ipcMain.handle("dbdj:docs:remove", (_e, kind: string, id: string) => libraryDb.removeDoc(kind, String(id)));
  ipcMain.handle("dbdj:file:saveText", async (e, name: string, text: string, ext: string) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    const extension = String(ext).replace(/[^a-z0-9]/gi, "").slice(0, 8) || "txt";
    const opts = { defaultPath: String(name).replace(/[<>:"/\\|?*]/g, "_"), filters: [{ name: extension.toUpperCase(), extensions: [extension] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return false;
    await fs.writeFile(r.filePath, String(text), "utf8");
    return true;
  });
  // Production Studio exports (sampler sample / arrangement mix): Save dialog, then the bytes as they are.
  ipcMain.handle("dbdj:file:saveAudio", async (e, name: string, data: ArrayBuffer, ext: string) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    const extension = String(ext).toLowerCase() === "mp3" ? "mp3" : "wav";
    const opts = { defaultPath: String(name).replace(/[<>:"/\\|?*]/g, "_"), filters: [{ name: extension === "mp3" ? "MP3 audio" : "WAV audio", extensions: [extension] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    await fs.writeFile(r.filePath, Buffer.from(data));
    return r.filePath;
  });
  ipcMain.handle("dbdj:mashup:saveFile", async (e, name: string, data: ArrayBuffer) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    const opts = { defaultPath: String(name).replace(/[<>:"/\\|?*]/g, "_"), filters: [{ name: "MP3 audio", extensions: ["mp3"] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    await fs.writeFile(r.filePath, Buffer.from(data));
    return { ref: r.filePath, name: path.basename(r.filePath) };
  });
  // Dialogs are parented to the app window; unparented dialogs can open behind it on Windows.
  const open = (e: IpcMainInvokeEvent, opts: OpenDialogOptions) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    return w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts);
  };

  ipcMain.handle("dbdj:openAudioFiles", async (e) => {
    const r = await open(e, {
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Audio", extensions: [...AUDIO_EXTENSIONS].map((x) => x.slice(1)) }],
    });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle("dbdj:openFolder", async (e) => {
    const r = await open(e, { properties: ["openDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle("dbdj:scanFolder", async (_e, dir: string) => scanFolder(String(dir)));

  // Expand paths dropped from Explorer/Finder: audio files are kept, folders are scanned.
  ipcMain.handle("dbdj:expandPaths", async (_e, paths: unknown) => {
    const out: { path: string; name: string; size: number }[] = [];
    for (const raw of Array.isArray(paths) ? paths : []) {
      const p = String(raw);
      try {
        const st = await fs.stat(p);
        if (st.isDirectory()) out.push(...(await scanFolder(p)));
        else if (st.isFile() && isAudioFile(p)) out.push({ path: p, name: path.basename(p), size: st.size });
      } catch {
        /* vanished or unreadable: skip */
      }
    }
    return out;
  });

  // Local library database + tag reading (all local; nothing is uploaded anywhere).
  ipcMain.handle("dbdj:library:load", () => libraryDb.loadTracks());
  ipcMain.handle("dbdj:library:upsert", (_e, rows: libraryDb.TrackRow[]) => libraryDb.upsertTracks(Array.isArray(rows) ? rows : []));
  ipcMain.handle("dbdj:library:remove", (_e, refs: string[]) => libraryDb.removeTracks(Array.isArray(refs) ? refs.map(String) : []));
  ipcMain.handle("dbdj:library:moveToDelete", (_e, file: string, keep: string) => {
    if (!isAudioFile(String(file)) || !isAudioFile(String(keep))) return { ok: false, error: "Not a supported audio file" };
    return moveToDelete(String(file), String(keep), path.join(app.getPath("music"), "ToDelete"));
  });
  ipcMain.handle("dbdj:library:fileSizes", (_e, paths: string[]) => Promise.all((Array.isArray(paths) ? paths : []).map(String).map((p) => (isAudioFile(p) ? fs.stat(p).then((s) => s.size, () => null) : null))));
  // Home music folder: check for missing files, reconnect moved ones, and gather files into one place.
  ipcMain.handle("dbdj:files:exists", (_e, paths: string[]) => Promise.all((Array.isArray(paths) ? paths : []).map((p) => fs.stat(String(p)).then((s) => s.isFile(), () => false))));
  ipcMain.handle("dbdj:files:relink", async (_e, links: { from: string; to: string }[]) => {
    const map = new Map<string, string>();
    for (const l of Array.isArray(links) ? links : []) {
      const from = String(l.from), to = String(l.to);
      if (!isAudioFile(to) || !(await fs.stat(to).then((s) => s.isFile(), () => false))) throw new Error(`Not an audio file: ${to}`);
      map.set(from, to);
    }
    libraryDb.relocateRefs(map);
  });
  ipcMain.handle("dbdj:files:transfer", (_e, items: TransferItem[], folder: string, mode: string, record: boolean) => {
    if (!path.isAbsolute(String(folder))) throw new Error("Choose a home music folder first.");
    const safe = (Array.isArray(items) ? items : []).map((i) => ({ from: String(i.from), subfolder: i.subfolder ? String(i.subfolder) : undefined })).filter((i) => isAudioFile(i.from));
    return transferFiles(safe, String(folder), mode === "move" ? "move" : "copy", record ? libraryDb.relocateRefs : null);
  });
  ipcMain.handle("dbdj:playlists:load", () => libraryDb.loadPlaylists());
  ipcMain.handle("dbdj:playlists:save", (_e, p: libraryDb.PlaylistRow) => {
    if (!p || typeof p.id !== "string" || !Array.isArray(p.refs)) throw new Error("invalid playlist");
    libraryDb.savePlaylist({ id: p.id, name: String(p.name ?? "Playlist"), created_at: Number(p.created_at) || Date.now(), updated_at: Date.now(), refs: p.refs.map(String) });
  });
  ipcMain.handle("dbdj:playlists:remove", (_e, id: string) => libraryDb.removePlaylist(String(id)));
  ipcMain.handle("dbdj:collections:load", () => libraryDb.loadCollections());
  ipcMain.handle("dbdj:collections:save", (_e, c: libraryDb.CollectionRow) => libraryDb.saveCollection(c));
  ipcMain.handle("dbdj:collections:remove", (_e, id: string) => libraryDb.removeCollection(String(id)));
  ipcMain.handle("dbdj:intelligence:load", () => libraryDb.loadIntelligence());
  ipcMain.handle("dbdj:intelligence:saveRecords", (_e, rows: libraryDb.TrackIntelligenceRow[]) => libraryDb.saveIntelligenceRecords(Array.isArray(rows)?rows:[]));
  ipcMain.handle("dbdj:intelligence:saveTag", (_e, tag: libraryDb.TagRow) => libraryDb.saveIntelligenceTag(tag));
  ipcMain.handle("dbdj:intelligence:removeTag", (_e, id: string) => libraryDb.removeIntelligenceTag(String(id)));
  ipcMain.handle("dbdj:intelligence:mergeTags", (_e, fromId: string, toId: string) => libraryDb.mergeIntelligenceTags(String(fromId),String(toId)));
  ipcMain.handle("dbdj:mappings:load", () => libraryDb.loadMappings());
  ipcMain.handle("dbdj:mappings:put", (_e, row: libraryDb.MappingRow) => libraryDb.putMapping(row));
  ipcMain.handle("dbdj:mappings:remove", (_e, key: string) => libraryDb.removeMapping(String(key)));
  ipcMain.handle("dbdj:tags:read", (_e, paths: string[]) => readTags((Array.isArray(paths) ? paths : []).map(String).filter(isAudioFile)));
  ipcMain.handle("dbdj:tags:write", (_e, filePath: string, patch: Record<string, unknown>) => {
    const p = String(filePath);
    if (!isAudioFile(p)) return { ok: false, error: `Not a supported audio file: ${p}` };
    const raw = patch && typeof patch === "object" ? patch : {};
    const clean: TagPatch = {};
    for (const key of ["title", "artist", "album", "genre"] as const) {
      if (typeof raw[key] === "string") clean[key] = raw[key] as string;
    }
    if ("year" in raw) clean.year = raw.year === null ? null : Number(raw.year);
    if ("artwork" in raw) {
      const art = raw.artwork;
      clean.artwork = art === null ? null : art && typeof art === "object" && typeof (art as { path?: unknown }).path === "string" ? { path: (art as { path: string }).path } : null;
    }
    return writeTags(p, clean);
  });
  ipcMain.handle("dbdj:pickArtworkFile", async (e) => {
    const r = await open(e, {
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "gif", "bmp", "webp"] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    const buf = await fs.readFile(p);
    return { path: p, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  });
  ipcMain.handle("dbdj:cues:read", (_e, filePath: string) => readEmbeddedCues(String(filePath)));
  ipcMain.handle("dbdj:cues:write", (_e, filePath: string, cues: unknown) => writeEmbeddedCues(String(filePath), Array.isArray(cues) ? cues : []));

  ipcMain.handle("dbdj:openExternal", async (_e, url: string) => {
    const u = new URL(String(url));
    const allowed = ["open.spotify.com", "developer.spotify.com", "music.apple.com", "developer.apple.com", "audius.co", "docs.audius.co", "api.audius.co"];
    if (u.protocol !== "https:" || !allowed.includes(u.hostname)) throw new Error("URL not allowed");
    await shell.openExternal(u.toString());
  });

  ipcMain.handle("dbdj:readAudioFile", async (_e, filePath: string) => {
    const p = String(filePath);
    // Only audio files are readable through this channel. Original files are never modified.
    if (!isAudioFile(p)) throw new Error(`Not a supported audio file: ${p}`);
    const buf = await fs.readFile(p);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  // macOS: audio Chromium can't decode (Apple Lossless…) → WAV via afconvert. null elsewhere / on failure.
  ipcMain.handle("dbdj:audio:transcode", async (_e, data: ArrayBuffer) => {
    const wav = await transcodeToWav(new Uint8Array(data));
    return wav ? wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) : null;
  });

  ipcMain.handle("dbdj:readTextFile", async (_e, filePath: string) => {
    const p = String(filePath);
    if (![".xml", ".json"].includes(path.extname(p).toLowerCase())) throw new Error("Only .xml/.json mapping files");
    return fs.readFile(p, "utf8");
  });

  ipcMain.handle("dbdj:openMappingFile", async (e) => {
    const r = await open(e, {
      properties: ["openFile"],
      filters: [{ name: "Controller mappings", extensions: ["xml", "json"] }],
    });
    return r.canceled ? null : r.filePaths[0];
  });
}

/**
 * `npm run smoke`: launch, let the engines start, print a JSON health report
 * (audio status, MIDI devices, errors) to stdout and exit. Used to verify
 * the desktop build on each OS / CI without clicking through the UI.
 */
function runSmokeTest(win: BrowserWindow): void {
  const errors: string[] = [];
  let smokeLighting: unknown = null;
  let smokeKnobs: unknown = null;
  let smokeScratch: unknown = null;
  let smokeKeylock: unknown = null;
  let smokeBigLib: unknown = null;
  let smokeMovement: unknown = null;
  let smokeDeskLink: unknown = null;
  let smokeTransitions: unknown = null;
  let smokeTraining: unknown = null;
  let smokeLooks: unknown = null;
  let smokeDecks: unknown = null;
  let smokeDrums: unknown = null;
  // Peak renderer memory (MB) while the smoke test runs, for the analysis memory check.
  let peakRendererMb = 0;
  const rendererMbTimeline: number[] = []; // once a second
  let memTicks = 0;
  const memTimer = setInterval(() => {
    for (const m of app.getAppMetrics()) {
      if (m.type !== "Tab") continue;
      const mb = Math.round(m.memory.workingSetSize / 1024);
      peakRendererMb = Math.max(peakRendererMb, mb);
      if (memTicks++ % 10 === 0) rendererMbTimeline.push(mb);
    }
  }, 100);
  win.webContents.on("console-message", (details) => {
    // Chromium reports this benign layout-cycle notification as an error while WebGL/canvas
    // panes are resizing. It is not an application exception and should not fail smoke runs.
    if (details.level === "error" && !/ResizeObserver loop (completed|limit exceeded)/i.test(details.message)) errors.push(details.message);
  });
  win.webContents.once("did-finish-load", () => {
    setTimeout(async () => {
      let report: unknown = null;
      try {
        // Optional playback check: DBDJ_SMOKE_TRACK=/path/to/file.wav loads it into deck A,
        // plays ~1.5 s through the real output device and reports playhead/levels.
        const track = JSON.stringify(process.env.DBDJ_SMOKE_TRACK ?? "");
        const autoFixtures = process.env.DBDJ_SMOKE_AUTODJ ? await autoDJFixtures() : null;
        const slFixtures = process.env.DBDJ_SMOKE_SPOTIFY_LOCAL ? await spotifyLocalFixtures() : null;
        if (slFixtures) void dropWatchedFile(win, slFixtures.watchDir);
        if (process.env.DBDJ_SMOKE_KNOBS) smokeKnobs = await runKnobSmoke(win).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_SCRATCH) smokeScratch = await runScratchSmoke(win, process.env.DBDJ_SMOKE_SCRATCH).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_KEYLOCK) smokeKeylock = await runKeylockSmoke(win, process.env.DBDJ_SMOKE_KEYLOCK).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_BIGLIB) smokeBigLib = await runBigLibrarySmoke(win, Number(process.env.DBDJ_SMOKE_BIGLIB)).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_MOVEMENT) smokeMovement = await runMovementSmoke(win, process.env.DBDJ_SMOKE_MOVEMENT).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_DESKLINK) smokeDeskLink = await runDeskLinkSmoke(win, process.env.DBDJ_SMOKE_DESKLINK).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_TRANSITIONS) smokeTransitions = await runTransitionSmoke(win, process.env.DBDJ_SMOKE_TRANSITIONS).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_TRAINING) smokeTraining = await runTrainingSmoke(win, process.env.DBDJ_SMOKE_TRAINING, process.env.DBDJ_SMOKE_TRAINING_STOP ?? "").catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_LOOKS) smokeLooks = await runLooksSmoke(win, process.env.DBDJ_SMOKE_LOOKS).catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_DRUMS) smokeDrums = await runDrumsSmoke(win, process.env.DBDJ_SMOKE_DRUMS, process.env.DBDJ_SMOKE_DRUMS_SHOTS ?? "").catch((e) => ({ error: String(e) }));
        if (process.env.DBDJ_SMOKE_DECKS) smokeDecks = await runDeckThemeSmoke(win, process.env.DBDJ_SMOKE_DECKS, process.env.DBDJ_SMOKE_DECKS_SHOTS ?? "").catch((e) => ({ error: String(e) }));
        smokeLighting = process.env.DBDJ_SMOKE_LIGHTING ? await runLightingSmoke(win, process.env.DBDJ_SMOKE_LIGHTING, process.env.DBDJ_SMOKE_LIGHTING_TRACK ?? "").catch((e) => ({ error: String(e) })) : null;
        report = await win.webContents.executeJavaScript(`(async () => {
          const a = window.dbdj;
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          let playback = null;
          const ref = ${track};
          if (ref) {
            await a.engine.loadTrack(0, { ref, title: "smoke", artist: "", album: "", source: "local", bpm: null, key: null });
            a.bus.send("mixer.channel1.volume", 0.3);
            a.bus.send("deck1.play");
            let peak = 0;
            for (let i = 0; i < 15; i++) { await sleep(100); peak = Math.max(peak, a.audio.getLevels().channels[0]); }
            const pos1 = a.engine.getPosition(0);
            a.bus.send("deck1.tempo", 1);
            const rate = a.engine.getState().decks[0].rate;
            a.bus.send("deck1.play");
            await sleep(300);
            const posPaused = a.engine.getPosition(0);
            await sleep(300);
            playback = { state: a.engine.getState().decks[0].status, duration: a.engine.getState().decks[0].duration,
              positionAfter1500ms: pos1, peakLevel: peak, rateAtTempoMax: rate,
              pausedPositionStable: Math.abs(a.engine.getPosition(0) - posPaused) < 0.001 };
          }
          // Audius end-to-end (DBDJ_SMOKE_AUDIUS="search words"): search → controller LOAD A → play and
          // control via simulated DDJ-SB MIDI (same mapping path as the hardware) → measured output.
          const audiusQuery = ${JSON.stringify(process.env.DBDJ_SMOKE_AUDIUS ?? "")};
          let audius = null;
          if (audiusQuery) {
            const midi = (...b) => a.controllers.simulate("pioneer-ddj-sb", b);
            const level = async (ms) => { let p = 0; for (let i = 0; i < ms / 50; i++) { await sleep(50); p = Math.max(p, a.audio.getLevels().channels[0]); } return p; };
            const speed = async (ms) => { const p0 = a.engine.getPosition(0); await sleep(ms); return (a.engine.getPosition(0) - p0) / (ms / 1000); };
            audius = { steps: {} };
            const t0 = performance.now();
            await a.audius.search(audiusQuery);
            const st = a.audius.getState();
            audius.searchMs = Math.round(performance.now() - t0);
            audius.results = st.tracks.length;
            const idx = st.tracks.findIndex((t) => t.streamable && t.durationMs > 60000 && t.durationMs < 420000);
            audius.track = st.tracks[idx] && { id: st.tracks[idx].id, title: st.tracks[idx].title, artist: st.tracks[idx].artist, durationMs: st.tracks[idx].durationMs, bpm: st.tracks[idx].bpm, key: st.tracks[idx].key, isrc: st.tracks[idx].isrc };
            if (idx >= 0) {
              a.browser.setActive(a.audius);
              a.audius.select(idx);
              const progress = new Set();
              const off = a.engine.on("state", (s) => { const d = s.decks[0]; if (d.status === "loading") progress.add(d.loadProgress == null ? "?" : Math.round(d.loadProgress * 10) * 10); });
              const tl = performance.now();
              midi(0x96, 0x46, 0x7f); midi(0x96, 0x46, 0x00);                       // LOAD A
              for (let i = 0; i < 1200 && a.engine.getState().decks[0].status !== "ready" && a.engine.getState().decks[0].status !== "error"; i++) await sleep(50);
              off();
              const d = a.engine.getState().decks[0];
              audius.steps.load = { status: d.status, error: d.error, source: d.track?.source, loadMs: Math.round(performance.now() - tl), progressSeen: [...progress].join(","), duration: d.duration, stream: a.audius.client.stats.lastStream };
              if (d.status === "ready") {
                midi(0xb6, 0x1f, 0x00); midi(0xb6, 0x3f, 0x00);                     // crossfader full A
                midi(0xb0, 0x13, 0x5a); midi(0xb0, 0x33, 0x00);                     // channel fader A ~0.7
                midi(0x90, 0x0b, 0x7f); midi(0x90, 0x0b, 0x00);                     // PLAY A
                audius.steps.play = { playing: a.engine.getState().decks[0].playing, speed: +(await speed(1500)).toFixed(3), peak: +(await level(800)).toFixed(3) };
                midi(0xb0, 0x00, 0x7f); midi(0xb0, 0x20, 0x7f);                     // tempo slider fully down (+10%)
                audius.steps.tempo = { rate: a.engine.getState().decks[0].rate, measuredSpeed: +(await speed(1500)).toFixed(3) };
                midi(0xb0, 0x00, 0x40); midi(0xb0, 0x20, 0x00);                     // tempo centre
                const p0 = a.engine.getPosition(0);
                for (let i = 0; i < 25; i++) { midi(0xb0, 0x21, 0x48); await sleep(8); } // jog ring forward (nudge)
                const nudged = a.engine.getPosition(0) - p0;
                audius.steps.jog = { advancedDuring200ms: +nudged.toFixed(3), note: ">0.2 means the nudge sped playback up" };
                const before = await level(600);
                midi(0xb6, 0x17, 0x00); midi(0xb6, 0x37, 0x00);                     // FILTER A full left (low-pass)
                const filtered = await level(800);
                midi(0xb6, 0x17, 0x40); midi(0xb6, 0x37, 0x00);                     // FILTER centre
                midi(0xb0, 0x0f, 0x00); midi(0xb0, 0x2f, 0x00); midi(0xb0, 0x0b, 0x00); midi(0xb0, 0x2b, 0x00); midi(0xb0, 0x07, 0x00); midi(0xb0, 0x27, 0x00); // all EQs full cut
                const eqCut = await level(800);
                for (const cc of [0x07, 0x0b, 0x0f]) { midi(0xb0, cc, 0x40); midi(0xb0, cc + 0x20, 0x00); } // EQs centre
                audius.steps.eqFilter = { peakBefore: +before.toFixed(3), peakFilterLowpass: +filtered.toFixed(3), peakAllEqCut: +eqCut.toFixed(3) };
                midi(0xb6, 0x1f, 0x7f); midi(0xb6, 0x3f, 0x7f);                     // crossfader full B
                audius.steps.crossfader = { peakWithCrossfaderOnB: +(await level(600)).toFixed(4) };
                midi(0xb6, 0x1f, 0x00); midi(0xb6, 0x3f, 0x00);
                midi(0x97, 0x00, 0x7f); midi(0x97, 0x00, 0x00);                     // PAD A1 (hot cue 1)
                audius.steps.hotcue = { hotcue1: a.engine.getState().decks[0].hotcues[0] };
                a.bus.send("deck1.seek", 0.5);
                await sleep(300);
                audius.steps.seek = { requested: d.duration / 2, position: +a.engine.getPosition(0).toFixed(2) };
                midi(0x90, 0x0b, 0x7f); midi(0x90, 0x0b, 0x00);                     // PLAY A again → pause
                await sleep(300); const pp = a.engine.getPosition(0); await sleep(400); // let already-queued output drain first
                audius.steps.pause = { playing: a.engine.getState().decks[0].playing, stable: Math.abs(a.engine.getPosition(0) - pp) < 0.01 };
                audius.steps.waveform = { overviewReady: !!a.analysis.get(0) };
                audius.deckTrack = { title: a.engine.getState().decks[0].track?.title, bpm: a.engine.getState().decks[0].track?.bpm, key: a.engine.getState().decks[0].track?.key };
              }
            }
            audius.apiStats = { ...a.audius.client.stats, lastStream: undefined };
          }

          // STEMS (DBDJ_SMOKE_STEMS=/path/local.wav; model from DBDJ_STEMS_MODEL_PATH or userData): the deck keeps
          // playing normally while separating; then DDJ-SB STEMS pads (simulated MIDI) mute/solo stems and the output changes.
          const stemFile = ${JSON.stringify(process.env.DBDJ_SMOKE_STEMS ?? "")};
          let stems = null;
          if (stemFile) {
            const midi = (...b) => a.controllers.simulate("pioneer-ddj-sb", b);
            const lvl = async (ms) => { let p = 0; for (let i = 0; i < ms / 50; i++) { await sleep(50); p = Math.max(p, a.audio.getLevels().channels[1]); } return +p.toFixed(4); };
            const speed = async (ms) => { const p0 = a.engine.getPosition(1); await sleep(ms); return +((a.engine.getPosition(1) - p0) / (ms / 1000)).toFixed(3); };
            const deckStems = () => { const st = a.engine.getState().decks[1].stems; return { status: st.status, progress: +st.progress.toFixed(2), enabled: st.enabled, muted: st.muted.join(","), message: st.message }; };
            stems = { steps: {} };
            for (let i = 0; i < 100 && !a.stems.status.available; i++) await sleep(100);
            stems.available = a.stems.status.available;
            stems.reason = a.stems.status.reason;
            const t0 = performance.now();
            await a.engine.loadTrack(1, { ref: stemFile, title: "stems", artist: "", album: "", source: "local", bpm: null, key: null });
            a.bus.send("mixer.channel2.volume", 0.5);
            a.bus.send("mixer.crossfader", 1);
            a.bus.send("deck2.play");
            // 1. Normal playback while the worker loads the model and starts separating.
            stems.steps.playingWhileSeparating = { speeds: [await speed(2000), await speed(2000), await speed(2000)], peak: await lvl(500), stems: deckStems(), worker: a.stems.status.worker };
            a.bus.send("deck2.play"); // pause
            a.bus.send("deck2.seek", 0);
            let firstMs = null;
            for (let i = 0; i < 1500; i++) { await sleep(100); if (a.audio.stemsReadyAtPlayhead(1)) { firstMs = Math.round(performance.now() - t0); break; } }
            stems.steps.firstStems = { msFromLoad: firstMs, stems: deckStems(), worker: a.stems.status.worker, rtf: a.stems.status.rtf };
            a.bus.send("deck2.play");
            const original = await lvl(1500);
            midi(0x98, 0x30, 0x7f); midi(0x98, 0x30, 0x00);           // pad 1: vocals mute (switches STEMS on)
            const noVocals = await lvl(1500);
            const afterMute = deckStems();
            midi(0x98, 0x30, 0x7f); midi(0x98, 0x30, 0x00);           // vocals back: all four stems
            const allStems = await lvl(1500);
            const solo = {};
            for (const [n, note] of [["vocals", 0x38], ["drums", 0x39], ["bass", 0x3a], ["instruments", 0x3b]]) {
              midi(0x98, note, 0x7f); midi(0x98, note, 0x00);         // SHIFT + pad: solo
              solo[n] = await lvl(1500);
              midi(0x98, note, 0x7f); midi(0x98, note, 0x00);         // again: all back
            }
            stems.steps.mixing = { peakOriginal: original, peakVocalsMuted: noVocals, stateAfterPad1: afterMute, peakAllStems: allStems, peakSolo: solo,
              speedWithStems: await speed(1500), leds: ["vocals", "drums", "bass", "instruments"].map((n) => a.engine.getFeedback("deck2.stem." + n)) };
            // Per-stem FX: echo on vocals only.
            a.bus.send("fx.unit1.target.next", 1);
            a.bus.send("fx.unit1.assign.deck2", 1);
            a.bus.send("fx.unit1.on", 1);
            stems.steps.stemFx = { target: a.engine.getState().fx[0].target, peak: await lvl(1000) };
            a.bus.send("fx.unit1.on", 1);
            const env = a.stems.envelopes(1);
            if (env) {
              const sum = (x) => { let t = 0; for (let i = 0; i < x.length; i++) t += x[i]; return +t.toFixed(1); };
              stems.envelopeEnergy = { vocals: sum(env.vocals), drums: sum(env.drums), bass: sum(env.bass), instruments: sum(env.instruments) };
            }
            // 2. Seek ahead: separation re-prioritises from the new playhead.
            a.bus.send("deck2.seek", 0.75);
            const ts = performance.now();
            let seekMs = null;
            for (let i = 0; i < 600; i++) { await sleep(100); if (a.audio.stemsReadyAtPlayhead(1)) { seekMs = Math.round(performance.now() - ts); break; } }
            stems.steps.seek = { stemsAtNewPlayheadMs: seekMs, speed: await speed(1000) };
            // 3. Finish and reload: the second load comes from the cache.
            for (let i = 0; i < 2400 && a.engine.getState().decks[1].stems.status !== "ready" && a.engine.getState().decks[1].stems.status !== "error"; i++) await sleep(100);
            stems.steps.complete = { stems: deckStems(), msFromLoad: Math.round(performance.now() - t0), cache: await window.dbdjDesktop.stems.cacheInfo(), index: a.stems.index() };
            a.bus.send("deck2.play"); // pause so the reload is allowed
            const tc = performance.now();
            await a.engine.loadTrack(1, { ref: stemFile, title: "stems", artist: "", album: "", source: "local", bpm: null, key: null });
            for (let i = 0; i < 300 && a.engine.getState().decks[1].stems.status !== "ready"; i++) await sleep(50);
            stems.steps.cachedReload = { ms: Math.round(performance.now() - tc), stems: deckStems(), readyAtPlayhead: a.audio.stemsReadyAtPlayhead(1) };
            // 4. Library: Remove STEM Cache, then Analyse STEMS in the background (deck B keeps playing).
            a.bus.send("deck2.seek", 0.1);
            a.bus.send("deck2.play");
            await a.stems.removeCache([stemFile]);
            const removed = a.stems.index()[stemFile] ?? "none";
            const tl = performance.now();
            a.stems.analyse([{ ref: stemFile, title: "stems", artist: "", album: "", source: "local", bpm: null, key: null }], (r) => a.platform.readAudio(r));
            for (let i = 0; i < 1200 && a.stems.index()[stemFile] !== "complete"; i++) await sleep(100);
            stems.steps.libraryAnalyse = { indexAfterRemove: removed, index: a.stems.index()[stemFile] ?? "none", ms: Math.round(performance.now() - tl), deckSpeedMeanwhile: await speed(1000), worker: a.stems.status.worker };
            a.bus.send("mixer.channel2.volume", 0);
            // Leave the STEM waveform view on (screenshot), with drums muted to show the dimmed lane.
            document.querySelector(".wave-mode")?.click();
            a.bus.send("deck2.stem.drums.toggle", 1);
            await sleep(500);
          }

          // Demo (DBDJ_SMOKE_DEMO=1): two Audius tracks playing, hot cues and FX set — for layout screenshots.
          let demo = null;
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_DEMO)}) {
            const pool = (await a.audius.client.searchTracks("deep house", 20)).filter((t) => t.streamable && t.durationMs > 120000 && t.durationMs < 420000);
            for (let d = 0; d < 2 && pool[d]; d++) {
              const t = pool[d];
              await a.engine.loadTrack(d, { ref: "audius:" + t.id, title: t.title, artist: t.artist, album: "", source: "audius", bpm: t.bpm, key: t.key, durationMs: t.durationMs, artworkUrl: t.artworkUrl });
            }
            for (let i = 0; i < 600 && a.engine.getState().decks.some((d) => d.status === "loading"); i++) await sleep(50);
            for (let i = 0; i < 100 && a.engine.getState().decks.some((d) => d.status === "ready" && !d.beatGrid); i++) await sleep(50);
            a.bus.send("deck1.seek", 0.3); a.bus.send("deck2.seek", 0.45);
            a.bus.send("deck1.hotcue.1", 1); a.bus.send("deck1.hotcue.1", 0);
            a.bus.send("deck2.hotcue.3", 1); a.bus.send("deck2.hotcue.3", 0);
            a.bus.send("mixer.channel1.volume", 0.25); a.bus.send("mixer.channel2.volume", 0.25);
            a.bus.send("deck1.play"); a.bus.send("deck2.play");
            a.bus.send("fx.unit1.on");
            await sleep(1500);
            demo = a.engine.getState().decks.map((d) => ({ title: d.track?.title, status: d.status, playing: d.playing, grid: d.beatGrid }));
          }

          // Isolation (DBDJ_SMOKE_ISOLATION=/path/local.wav): local track plays on deck B while an Audius load fails on deck A.
          let isolation = null;
          const isoFile = ${JSON.stringify(process.env.DBDJ_SMOKE_ISOLATION ?? "")};
          if (isoFile) {
            await a.engine.loadTrack(1, { ref: isoFile, title: "local", artist: "", album: "", source: "local", bpm: null, key: null });
            a.bus.send("mixer.crossfader", 0.5);
            a.bus.send("deck2.play");
            await sleep(300);
            const p0 = a.engine.getPosition(1);
            const tl = performance.now();
            await a.engine.loadTrack(0, { ref: "audius:doesNotExist123", title: "Broken Audius track", artist: "", album: "", source: "audius", bpm: null, key: null });
            const loadFailMs = Math.round(performance.now() - tl);
            let peak = 0;
            for (let i = 0; i < 10; i++) { await sleep(50); peak = Math.max(peak, a.audio.getLevels().channels[1]); }
            const dA = a.engine.getState().decks[0];
            const dB = a.engine.getState().decks[1];
            isolation = { deckA: { status: dA.status, error: dA.error, failedAfterMs: loadFailMs },
              deckB: { playing: dB.playing, advancedSeconds: +(a.engine.getPosition(1) - p0).toFixed(2), peak: +peak.toFixed(3) } };
            a.bus.send("deck2.play");
          }

          // Milestone 2 (DBDJ_SMOKE_SPOTIFY_AUDIUS=1): Spotify-shaped metadata with no local file → Audius.
          let spotifyAudius = null;
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_SPOTIFY_AUDIUS)}) {
            spotifyAudius = {};
            let prompt = null;
            const offPrompt = a.matching.on("prompt", (p) => { prompt = p; });
            const summarize = (r) => r && { status: r.status, confidence: r.confidence, source: r.best?.source,
              candidates: r.candidates.slice(0, 3).map((c) => ({ source: c.source, title: c.identity.title, artist: c.identity.artists.join(", "), score: c.score, reasons: c.reasons.map((x) => (x.points > 0 ? "+" : "") + x.points + " " + x.label) })),
              notes: r.sourceNotes.map((n) => n.name + ": " + n.message.slice(0, 60)) };
            // Positive: a real Audius original presented as if Spotify supplied its metadata.
            const pool = (await a.audius.client.trending(undefined, 30)).filter((t) => t.streamable && !t.coverOf && !t.remixOf && t.durationMs > 60000 && t.durationMs < 420000);
            const src = pool[0];
            const sp = { provider: "spotify", id: "sp-positive", title: src.title, artist: src.artist, artists: [src.artist], album: "", durationMs: src.durationMs + 700 };
            const info = (t) => ({ ref: "spotify:" + t.id, title: t.title, artist: t.artist, album: t.album, source: "spotify", bpm: null, key: null, durationMs: t.durationMs, isrc: t.isrc ?? null });
            const t1 = performance.now();
            await a.matching.loadToDeck(1, info(sp), sp);
            for (let i = 0; i < 1200 && a.engine.getState().decks[1].status === "loading"; i++) await sleep(50);
            const dB = a.engine.getState().decks[1];
            spotifyAudius.positive = { requested: sp.title + " — " + sp.artist, deckStatus: dB.status, deckSource: dB.track?.source, resolvedFrom: dB.track?.resolvedFrom,
              ms: Math.round(performance.now() - t1), resolution: summarize(a.matching.resultFor(sp)) };
            // Negative: a famous track Audius only has covers/flips of — must not auto-load.
            const neg = { provider: "spotify", id: "sp-negative", title: "Get Lucky (feat. Pharrell Williams)", artist: "Daft Punk, Pharrell Williams",
              artists: ["Daft Punk", "Pharrell Williams"], album: "Random Access Memories", durationMs: 369626, isrc: "USQX91300108" };
            const before = a.engine.getState().decks[0].track?.ref;
            prompt = null;
            await a.matching.loadToDeck(0, info(neg), neg);
            spotifyAudius.negative = { deckAUnchanged: a.engine.getState().decks[0].track?.ref === before, promptedUser: !!prompt, resolution: summarize(a.matching.resultFor(neg)) };
            // Repeat → served from cache, no new API search.
            const reqs = a.audius.client.stats.requests;
            await a.matching.resolver.resolve(a.matching.resultFor(neg).requested);
            spotifyAudius.repeatSearchRequests = a.audius.client.stats.requests - reqs;
            offPrompt();
          }

          // File loading path used by drag & drop: expand a folder, add to library, load into deck B.
          const checks = {};
          if (ref && window.dbdjDesktop) {
            const dir = ref.replace(/[\\\\/][^\\\\/]+$/, "");
            const refs = (await window.dbdjDesktop.expandPaths([dir])).map((f) => ({ ref: f.path, name: f.name }));
            checks.expandedFolderFiles = refs.length;
            await a.addFiles(refs, 1);
            checks.deckBAfterDropLoad = a.engine.getState().decks[1].status;
            checks.libraryCount = a.library.getState().tracks.length;
          }
          // Smart Match demo: a Spotify track (metadata + ISRC only) resolved to a tagged local file and loaded.
          const matchFile = ${JSON.stringify(process.env.DBDJ_SMOKE_MATCH_FILE ?? "")};
          if (matchFile) {
            await a.addFiles([{ ref: matchFile, name: matchFile.split(/[\/]/).pop() }]);
            for (let i = 0; i < 50 && !a.library.getByRef(matchFile)?.tagsRead; i++) await sleep(100);
            await sleep(500); // local index refresh is debounced
            const sp = { provider: "spotify", id: "smoke-sp-1", title: "Get Lucky (feat. Pharrell Williams)", artist: "Daft Punk, Pharrell Williams",
              artists: ["Daft Punk", "Pharrell Williams"], album: "Random Access Memories", durationMs: 2000, isrc: "USQX91300809" };
            await a.matching.loadToDeck(1, { ref: "spotify:smoke-sp-1", title: sp.title, artist: sp.artist, album: sp.album, source: "spotify", bpm: null, key: null, durationMs: 2000, isrc: sp.isrc }, sp);
            const d = a.engine.getState().decks[1];
            const lt = a.library.getByRef(matchFile);
            checks.smartMatch = { deckStatus: d.status, deckTitle: d.track?.title, audioSource: d.track?.source, resolvedFrom: d.track?.resolvedFrom,
              localTags: { title: lt?.title, artist: lt?.artist, isrc: lt?.isrc, durationMs: lt?.durationMs } };
          }
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_INSPECT)} && a.matching.resolver.recent[0]) a.matching.emit("prompt", { deck: 1, result: a.matching.resolver.recent[0] });
          const persisted = ${JSON.stringify(process.env.DBDJ_SMOKE_EXPECT_LIBRARY ?? "")};
          if (persisted) checks.libraryAfterRestart = a.library.getState().tracks.map((t) => ({ title: t.title, isrc: t.isrc }));

          // Streaming IPC round-trips (no network sign-in).
          const bridge = window.dbdjDesktop;
          if (bridge) {
          checks.spotifyStatus = await bridge.streaming.status("spotify");
          checks.appleStatus = await window.dbdjDesktop.streaming.status("apple-music");
          try { await window.dbdjDesktop.streaming.configure("spotify", { clientId: "not-an-id" }); checks.badClientIdRejected = false; }
          catch { checks.badClientIdRejected = true; }
          }
          // Streaming track must be refused by the engine.
          await a.engine.loadTrack(0, { ref: "spotify:x", title: "Streamed", artist: "", album: "", source: "spotify", bpm: null, key: null });
          checks.streamingRefused = a.engine.getState().decks[0].track?.title !== "Streamed";

          // Render every tool tab, every layout and every library source once; collect crashes.
          const tabErrors = [];
          const crash = (what) => { const err = document.querySelector(".panel-error"); if (err) tabErrors.push(what + ": " + err.textContent); };
          document.querySelector(".open-tools")?.click();
          await sleep(200);
          for (const btn of document.querySelectorAll(".tools-overlay .tabs button")) { btn.click(); await sleep(250); crash(btn.textContent); }
          document.querySelector(".tools-overlay .modal-close")?.click();
          for (const btn of document.querySelectorAll(".browser-sources button[data-source]")) { btn.click(); await sleep(200); crash("library " + btn.textContent); }
          document.querySelector('.browser-sources [data-source="local-all"]')?.click();
          // Layout switching must not touch the engine: same tracks, positions and play state before/after.
          const snap = () => JSON.stringify(a.engine.getState().decks.map((d) => [d.track?.ref, d.status, d.playing, d.hotcues]));
          const before = snap();
          const layoutFps = {};
          for (const mode of ["vertical", "classic", "horizontal"]) {
            document.querySelectorAll(".layout-switch > button").forEach((b) => b.textContent === mode.toUpperCase() && b.click());
            await sleep(300);
            crash("layout " + mode);
            await sleep(1500); // steady state, not the mount
            if (window.__waveStats) window.__waveStats.samples.length = 0;
            let frames = 0; let worst = 0; let last = performance.now(); const t0 = last;
            await new Promise((r) => { const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; frames++; if (now - t0 < 2000) requestAnimationFrame(tick); else r(); }; requestAnimationFrame(tick); });
            layoutFps[mode] = Math.round(frames / 2) + " fps (worst frame " + worst.toFixed(0) + " ms)" + " fps, wave draw " + (window.__waveStats ? window.__waveStats.avg().toFixed(2) : "?") + " ms";
          }
          checks.layoutSwitchPreservedEngineState = snap() === before;
          checks.layoutFps = layoutFps;
          const wantLayout = ${JSON.stringify(process.env.DBDJ_SMOKE_LAYOUT ?? "")};
          if (wantLayout) {
            // Layout buttons live in the VIEW menu.
            document.querySelector(".view-menu-trigger")?.click();
            await sleep(200);
            document.querySelectorAll(".view-popover .layout-switch:not(.wave-style-picker) > button").forEach((b) => b.textContent.trim().toUpperCase() === wantLayout.toUpperCase() && b.click());
            await sleep(400);
          }
          // Microphone (DBDJ_SMOKE_MIC=1): only requested when Lighting's sound source is the mic.
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_MIC)}) {
            const l = a.lighting;
            const before = l.mic.state;
            l.setSound({ source: "mic" });
            if (!l.getConfig().sound.enabled) a.bus.send("lighting.sound.enable");
            for (let i = 0; i < 60 && (l.mic.state === "off" || l.mic.state === "starting"); i++) await sleep(100);
            checks.mic = { beforeChoosingMic: before, afterChoosingMic: l.mic.state, message: l.mic.message };
            a.bus.send("lighting.sound.enable");
            await sleep(200);
            checks.mic.afterTurningOff = l.mic.state;
          }
          // Library height (DBDJ_SMOKE_LIBH=420): as if dragged/saved that tall — the decks must still fit.
          const libH = ${JSON.stringify(process.env.DBDJ_SMOKE_LIBH ?? "")};
          if (libH) { document.querySelector(".app")?.style.setProperty("--lib-h", libH + "px"); await sleep(300); }
          // EQ-reactive waveform (DBDJ_SMOKE_EQ=1): sweep deck A's LOW/MID through the DDJ-SB mapping while
          // playing, measure frame times + playback speed, then kill LOW on deck A only for the screenshot.
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_EQ)} && a.engine.getState().decks[0].status === "ready") {
            const midi = (...b) => a.controllers.simulate("pioneer-ddj-sb", b);
            a.bus.send("mixer.channel1.volume", 0.3);
            if (!a.engine.getState().decks[0].playing) a.bus.send("deck1.play");
            await sleep(300);
            const p0 = a.engine.getPosition(0), t0 = performance.now();
            let frames = 0, worst = 0, last = performance.now(), running = true;
            const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; frames++; if (running) requestAnimationFrame(tick); };
            requestAnimationFrame(tick);
            for (let i = 0; i < 150; i++) {
              const v = Math.round(64 + 63 * Math.sin(i / 5));
              if (${JSON.stringify(process.env.DBDJ_SMOKE_EQ ?? "")} === "filter") { midi(0xb6, 0x17, v); midi(0xb6, 0x37, 0); midi(0xb6, 0x17, 127 - v); midi(0xb6, 0x37, 0); } // baseline: FILTER A (no waveform change)
              else {
              midi(0xb0, 0x0f, v); midi(0xb0, 0x2f, 0);         // LOW knob A (14-bit MSB/LSB)
              midi(0xb0, 0x0b, 127 - v); midi(0xb0, 0x2b, 0);   // MID knob A
              }
              await sleep(16);
            }
            running = false;
            const secs = (performance.now() - t0) / 1000;
            checks.eqSweep = { midiMessages: 600, fps: Math.round(frames / secs), worstFrameMs: Math.round(worst), playbackSpeed: +((a.engine.getPosition(0) - p0) / secs).toFixed(3), waveDrawMs: window.__waveStats ? +window.__waveStats.avg().toFixed(2) : null };
            midi(0xb0, 0x0b, 0x40); midi(0xb0, 0x2b, 0);         // MID centre
            midi(0xb0, 0x0f, 0x00); midi(0xb0, 0x2f, 0);         // LOW fully down = kill
            await sleep(400);
            const c = a.engine.getState().mixer.channels;
            checks.eqState = { deckA: { low: c[0].eqLow, mid: c[0].eqMid }, deckB: { low: c[1].eqLow, mid: c[1].eqMid } };
          }
          // Headphone routing (DBDJ_SMOKE_HEADPHONES=1, no track loaded — nothing plays): 4-channel routing
          // on a 2-channel device falls back to stereo; switching only the device to the DDJ-SB must enable it.
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_HEADPHONES)}) {
            const outs = await a.audio.listOutputDevices();
            const ddj = outs.find((d) => /ddj[- ]?sb/i.test(d.label) && d.id !== "default" && !/^communications/i.test(d.id));
            const other = outs.find((d) => !/ddj[- ]?sb/i.test(d.label) && d.id !== "default" && !/^communications/i.test(d.id));
            const st = () => { const s = a.audio.getStatus(); return { routing: s.routing, channels: s.maxOutputChannels, state: s.state }; };
            const base = a.audio.getConfig();
            const hp = { devices: outs.map((d) => d.label) };
            if (ddj && other) {
              await a.audio.reconfigure({ ...base, outputDeviceId: other.id, routing: "quad" });
              hp.quadOnTwoChannelDevice = { device: other.label, ...st() };
              await a.audio.reconfigure({ ...a.audio.getConfig(), outputDeviceId: ddj.id }); // device-only change
              hp.thenDeviceOnlySwitchToDdj = { device: ddj.label, ...st() };
              await a.audio.reconfigure({ ...base, routing: "stereo" });
              hp.stereo = st();
              await a.audio.reconfigure({ ...a.audio.getConfig(), outputDeviceId: ddj.id, routing: "quad" }); // the Settings one-click button
              hp.oneClickDdjHeadphoneCue = st();
              a.bus.send("mixer.channel1.cue", 1); a.bus.send("mixer.channel1.cue", 0);
              await a.audio.reconfigure({ ...base, routing: "stereo" });
              a.bus.send("mixer.channel2.cue", 1); a.bus.send("mixer.channel2.cue", 0);
              hp.cueWarningWhenStereo = a.log.all().filter((e) => e.source === "audio" && /Headphone CUE/.test(e.message)).map((e) => e.message);
              await a.audio.reconfigure(base);
            }
            checks.headphones = hp;
          }
          // Waveform style (DBDJ_SMOKE_WAVESTYLE=Simple|Filtered|RGB|RGB L/R|HSV), picked in the VIEW menu like a user would.
          const wantStyle = ${JSON.stringify(process.env.DBDJ_SMOKE_WAVESTYLE ?? "")};
          if (wantStyle) {
            if (!document.querySelector(".view-popover")) document.querySelector(".view-menu-trigger")?.click();
            await sleep(200);
            document.querySelectorAll(".wave-style-picker > button").forEach((b) => b.textContent.trim() === wantStyle && b.click());
            await sleep(100);
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            await sleep(500);
            checks.waveStyle = JSON.parse(localStorage.getItem("dbdj.ui.layout.v1") || "{}").waveStyle;
          }
          // Library analysis (DBDJ_SMOKE_ANALYSIS=/folder): background-analyse every audio file in it, as an import does.
          const analysisDir = ${JSON.stringify(process.env.DBDJ_SMOKE_ANALYSIS ?? "")};
          if (analysisDir && window.dbdjDesktop) {
            const files = await window.dbdjDesktop.scanFolder(analysisDir);
            const tracks = files.map((f) => ({ ref: f.path, title: f.name, artist: "", album: "", source: "local", bpm: null, key: null }));
            const t0 = performance.now();
            await a.analysis.analyseTracks(tracks);
            const st = a.analysis.getState();
            checks.analysis = { files: files.map((f) => f.name), ms: Math.round(performance.now() - t0), runs: st.runs, errors: st.errors, skipped: st.skipped };
          }
          // App updates (DBDJ_SMOKE_UPDATES=1): a real check against GitHub Releases, then the About page
          // (an installed Windows build downloads the update; set DBDJ_SMOKE_UPDATES_WAIT_MS to wait for it).
          if (${JSON.stringify(!!process.env.DBDJ_SMOKE_UPDATES)} && window.dbdjDesktop?.updates) {
            const u = window.dbdjDesktop.updates;
            const seen = [];
            const off = u.onStatus((s) => seen.push(s.state + (s.percent != null ? " " + s.percent + "%" : "")));
            await u.check();
            const until = performance.now() + ${Number(process.env.DBDJ_SMOKE_UPDATES_WAIT_MS ?? 0)};
            while (performance.now() < until && (await u.status()).state === "downloading") await sleep(250);
            off();
            checks.updates = { final: await u.status(), seen: [...new Set(seen)] };
            document.querySelector(".statuses .utility-button:last-child")?.click();
            await sleep(400);
          }
          // Stage Capture Phase 2A.1: a real renderer journey using a generated, local JPEG.
          // A mode ending in "wizard" leaves the split preview open for a screenshot;
          // any other non-empty value completes generation and reselects the persisted scene.
          const stageCaptureMode = ${JSON.stringify(process.env.DBDJ_SMOKE_STAGE_CAPTURE ?? "")};
          if (stageCaptureMode) {
            const clickText = (selector, text) => { const el = [...document.querySelectorAll(selector)].find((x) => x.textContent.includes(text)); el?.click(); return !!el; };
            const textureCapture = stageCaptureMode.startsWith("texture");
            const guidedCapture = stageCaptureMode.startsWith("guided") || textureCapture;
            clickText(".main-navigation button", "Lighting"); await sleep(350);
            clickText(".lx-tabs button", "Virtual Stage"); await sleep(500);
            clickText("button", "+ Create stage"); await sleep(150);
            clickText(".capture-start-grid > button", guidedCapture ? "Guided Photo-to-3D" : "Quick Photo Stage"); await sleep(200);
            document.querySelector(".capture-walkthrough button")?.click();
            if (guidedCapture) { document.querySelector(".capture-shell > footer button.primary")?.click(); await sleep(100); }
            const canvas = document.createElement("canvas"); canvas.width = 1800; canvas.height = 1100; const cx = canvas.getContext("2d");
            cx.fillStyle = "#182331"; cx.fillRect(0, 0, canvas.width, canvas.height); cx.fillStyle = "#31485e"; cx.fillRect(180, 170, 1440, 760); cx.fillStyle = "#171b22"; cx.fillRect(340, 690, 1120, 240); cx.fillStyle = "#d29b4b"; cx.fillRect(680, 570, 440, 170); cx.strokeStyle = "#cbd6df"; cx.lineWidth = 24; cx.beginPath(); cx.moveTo(300, 300); cx.lineTo(1500, 300); cx.stroke();
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", .92)); const input = document.querySelector('.capture-file input[type="file"]'); const transfer = new DataTransfer(); transfer.items.add(new File([blob], "synthetic-mobile-dj.jpg", { type: "image/jpeg" })); input.files = transfer.files; input.dispatchEvent(new Event("change", { bubbles: true })); await sleep(900);
            if (guidedCapture) clickText(".capture-shell > nav button", "Trace"); else document.querySelector(".capture-shell > footer button.primary")?.click(); await sleep(100);
            const svg = document.querySelector(".capture-canvas svg"); const r = svg.getBoundingClientRect(); let pointer = 1; const point = async (x, y) => { const init = { bubbles: true, clientX: r.left + r.width * x, clientY: r.top + r.height * y, pointerId: pointer++ }; svg.dispatchEvent(new PointerEvent("pointerdown", init)); svg.dispatchEvent(new PointerEvent("pointerup", init)); await sleep(40); };
            if (textureCapture) { clickText(".capture-tool-grid button", "DJ booth"); await point(.378,.518); await point(.622,.518); await point(.622,.673); await point(.378,.673); await point(.378,.518); }
            else { await point(.2,.65); await point(.8,.65); await point(.9,.88); await point(.1,.88); }
            await sleep(350);
            if (textureCapture) { clickText(".capture-shell > nav button", "Textures"); await sleep(100); const mode = document.querySelector('.capture-tools select'); mode.value = 'textured'; mode.dispatchEvent(new Event('change', { bubbles: true })); await sleep(900); }
            else { if (guidedCapture) clickText(".capture-shell > nav button", "Fixtures"); else document.querySelector(".capture-shell > footer button.primary")?.click(); await sleep(100); await point(.35,.32); await point(.65,.32); await sleep(500); }
            checks.stageCapture = { photoStored: !!document.querySelector('.capture-canvas img'), annotations: document.querySelectorAll('.capture-canvas svg polygon,.capture-canvas svg circle').length, livePreview: !!document.querySelector('.capture-3d-pane canvas'), summary: document.querySelector('.stage-setup-summary')?.innerText, mode: stageCaptureMode };
            if (!stageCaptureMode.endsWith("wizard")) {
              if (guidedCapture) clickText(".capture-shell > nav button", "Review"); else document.querySelector(".capture-shell > footer button.primary")?.click(); await sleep(100); document.querySelector(".capture-shell > footer button.success")?.click(); await sleep(900);
              const saved = a.virtualStage.active(); const savedId = saved.id; a.virtualStage.create("Empty custom venue"); a.virtualStage.select(savedId); const reopened = a.virtualStage.active();
              checks.stageCapture.completed = { scene: reopened.name, objects: reopened.objects.length, fixtures: reopened.fixtures.length, capture: reopened.capture?.schemaVersion, assetId: reopened.capture?.sourcePhoto?.assetId, physicalLinks: reopened.fixtures.filter((f) => f.fixtureId).length, selectedAgain: reopened.id === savedId };
            }
          }
          // Simulate what an OS file drop does by default: navigate to the file. Must be blocked.
          if (ref) location.href = "file:///" + ref.replace(/\\\\/g, "/");
          await sleep(800);
          checks.stillOnAppAfterNavigationAttempt = !!document.querySelector(".topbar");
          const clickSel = ${JSON.stringify(process.env.DBDJ_SMOKE_BROWSER_CLICK ?? "")};
          const autoDJ = ${process.env.DBDJ_SMOKE_AUTODJ ? `await (${runAutoDJSmoke.toString()})(a, ${JSON.stringify(autoFixtures)})` : "null"};
          const spotifyLocal = ${slFixtures ? `await (${runSpotifyLocalSmoke.toString()})(a, ${JSON.stringify(slFixtures)})` : "null"};
          if (clickSel) { document.querySelector(clickSel)?.click(); await sleep(1500); }
          return {
            autoDJ,
            spotifyLocal,
            stems,
            demo,
            isolation,
            spotifyAudius,
            audius,
            checks,
            tabErrors,
            audio: a.audio.getStatus(),
            midi: a.controllers.getAvailability(),
            controllers: a.controllers.getControllers(),
            playback,
            log: a.log.all().map(e => e.level + " [" + e.source + "] " + e.message),
          };
        })()`);
      } catch (err) {
        errors.push(String(err));
      }
      for (const e of (report as { tabErrors?: string[] } | null)?.tabErrors ?? []) errors.push(`panel crashed: ${e}`);
      const shot = process.env.DBDJ_SMOKE_SCREENSHOT;
      if (shot) {
        try {
          await fs.writeFile(shot, (await win.webContents.capturePage()).toPNG());
        } catch (err) {
          errors.push(`screenshot: ${String(err)}`);
        }
      }
      const gpuStatus = app.getGPUFeatureStatus() as unknown as Record<string, string>;
      const gpu = { canvas: gpuStatus["2d_canvas"], compositing: gpuStatus.gpu_compositing, rasterization: gpuStatus.rasterization };
      process.stdout.write(`DBDJ_SMOKE ${JSON.stringify({ drums: smokeDrums, report, errors, gpu, lighting: smokeLighting, knobs: smokeKnobs, scratch: smokeScratch, keylock: smokeKeylock, bigLibrary: smokeBigLib, movement: smokeMovement, deskLink: smokeDeskLink, transitions: smokeTransitions, training: smokeTraining, looks: smokeLooks, decks: smokeDecks, peakRendererMb, rendererMbTimeline }, null, 2)}\n`);
      clearInterval(memTimer);
      app.exit(errors.length ? 1 : 0);
    }, Number(process.env.DBDJ_SMOKE_WAIT_MS ?? 8000));
  });
}

// S01: the audience output window manager needs the operator window (narrowly scoped; see electron/audienceOutput.ts).
let mainWin: BrowserWindow | null = null;
let audienceOutput: { closeAll(): void } | null = null;
let consoleWindow: { closeAll(): void } | null = null;

function createWindow(): void {
  // Sized to the screen (and remembered between sessions); smoke tests use a fixed 1440×900.
  const smoke = !!process.env.DBDJ_SMOKE_TEST;
  const state = smoke ? null : initialWindowState();
  const win = new BrowserWindow({
    ...(state ? state.bounds : { width: 1440, height: 900 }),
    show: smoke,
    icon: WINDOW_ICON,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#0d0f12",
    title: "Donkey Billabong DJ",
    webPreferences: {
      // DBDJ_SMOKE_BROWSER=1 omits the desktop bridge to exercise browser mode in smoke tests.
      preload: process.env.DBDJ_SMOKE_BROWSER ? undefined : path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWin = win;
  win.on("closed", () => { audienceOutput?.closeAll(); consoleWindow?.closeAll(); if (mainWin === win) mainWin = null; });

  if (state) {
    win.once("ready-to-show", () => {
      if (state.maximized) win.maximize();
      win.show();
    });
    trackWindowState(win);
  }

  // Dropping a file on the window must never navigate away from the app (Electron's default).
  // A reload of the page itself (same URL) is allowed: switching to or from Desktop Remote mode rebuilds the window with window.location.reload().
  win.webContents.on("will-navigate", (e, url) => {
    const devServer = process.env.DBDJ_DEV_SERVER;
    if (devServer && url.startsWith(devServer)) return;
    const strip = (u: string) => u.split("#")[0];
    if (strip(url) === strip(win.webContents.getURL())) return;
    e.preventDefault();
  });
  // Performance Keys panels can be popped out into their own windows (about:blank, named "pkx-panel-*", same renderer and session).
  // Everything else stays denied.
  // Projection Mapping output (about:blank, named "pm-output-<display id>") is allowed too: full screen on another display,
  // an ordinary window on the app's own.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === "about:blank" && frameName.startsWith("pkx-panel-"))
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#0d1117", minWidth: 240, minHeight: 160 } };
    if (url !== "about:blank" || !frameName.startsWith("pm-output-")) return { action: "deny" };
    const own = screen.getDisplayMatching(win.getBounds()).id;
    const d = screen.getAllDisplays().find((x) => `pm-output-${x.id}` === frameName && x.id !== own);
    return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#000000", ...(d ? { ...d.bounds, frame: false, fullscreen: true } : { width: 960, height: 540, useContentSize: true }) } };
  });
  win.webContents.on("did-create-window", (child, { frameName }) => {
    if (!frameName.startsWith("pm-output-")) return;
    const shut = (): void => { if (!child.isDestroyed()) child.destroy(); };
    // An unplugged projector would otherwise leave its full-screen picture on top of the app.
    const unplugged = (_e: unknown, gone: Electron.Display): void => { if (frameName === `pm-output-${gone.id}`) shut(); };
    screen.on("display-removed", unplugged);
    win.once("closed", shut);
    child.once("closed", () => { screen.removeListener("display-removed", unplugged); win.removeListener("closed", shut); });
  });

  // If the page crashes (e.g. out of memory) reload it rather than leaving a black window.
  // The analysis crash guard then skips the file that was being processed.
  const crashes: number[] = [];
  win.webContents.on("render-process-gone", (_e, details) => {
    process.stderr.write(`[renderer] gone: ${details.reason} (exit ${details.exitCode})\n`);
    if (details.reason === "clean-exit" || process.env.DBDJ_SMOKE_TEST || win.isDestroyed()) return;
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
    if (crashes.length > 3) {
      void dialog.showMessageBox(win, {
        type: "error",
        message: "Donkey Billabong DJ keeps stopping",
        detail: `The window crashed ${crashes.length} times in a minute (${details.reason}). Please quit and reopen the app.`,
      });
      return;
    }
    win.webContents.reload();
  });

  const smokeSize = /^(\d+)x(\d+)$/.exec(process.env.DBDJ_SMOKE_SIZE ?? "");
  if (process.env.DBDJ_SMOKE_TEST && smokeSize) win.setContentSize(Number(smokeSize[1]), Number(smokeSize[2]));
  if (process.env.DBDJ_SMOKE_TEST) runSmokeTest(win);

  const devServer = process.env.DBDJ_DEV_SERVER;
  if (devServer) {
    void win.loadURL(devServer);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    void win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

// One running copy: opening the app again brings the existing window forward (two copies
// would share — and fight over — the same library database). Smoke tests use their own profiles.
const primaryInstance = process.env.DBDJ_SMOKE_TEST ? true : app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
app.on("second-instance", () => {
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
});

/** Title bar / taskbar icon (the packaged app also has it built into the .exe / .app). */
const WINDOW_ICON = path.join(__dirname, "..", "build", "window-icon.png");

app.whenReady().then(() => {
  if (!primaryInstance) return;
  if (process.platform === "darwin" && !app.isPackaged) app.dock?.setIcon(WINDOW_ICON);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission !== "media") return callback(ALLOWED_PERMISSIONS.has(permission));
    if (!micAllowed(details as { mediaTypes?: string[] })) return callback(false);
    void ensureMicAccess().then((r) => callback(r.granted));
  });
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) =>
    permission === "media" ? micAllowed(details as { mediaType?: string }) : ALLOWED_PERMISSIONS.has(permission),
  );
  ipcMain.handle("dbdj:media:microphone", async () => {
    micWanted = true;
    return ensureMicAccess();
  });

  handleArtProtocol();
  attachMediaProtocol(session.defaultSession);
  registerMediaIpc(() => mainWin);
  registerMediaStudioIpc(() => mainWin);
  registerScreenWallIpc(() => mainWin);
  registerShowPackIpc(() => mainWin);
  // USB DMX (Web Serial): choose a DMX interface automatically — FTDI-based interfaces
  // (Enttec DMX USB Pro, DMXking…) or ports that say DMX/Enttec — never an arbitrary COM port.
  ses.on("select-serial-port", (event, portList, _wc, callback) => {
    event.preventDefault();
    const text = (p: (typeof portList)[number]) => `${p.displayName ?? ""} ${p.portName ?? ""}`;
    // Electron reports vendorId in decimal ("1027" = 0x0403, FTDI); accept hex too, and the Windows device id.
    const isFtdi = (p: (typeof portList)[number]) =>
      Number(p.vendorId) === 0x0403 || (p.vendorId ?? "").toLowerCase() === "0403" || /VID_0403/i.test((p as { deviceInstanceId?: string }).deviceInstanceId ?? "");
    const pick = portList.find((p) => /dmx|enttec|ultradmx/i.test(text(p))) ?? portList.find(isFtdi);
    if (process.env.DBDJ_SMOKE_TEST) process.stderr.write(`[serial] ports: ${JSON.stringify(portList)} → ${pick?.portId ?? "none"}\n`);
    callback(pick ? pick.portId : "");
  });
  ses.setDevicePermissionHandler((details) => details.deviceType === "serial");
  registerIpc();
  registerStreamingIpc();
  void registerAcquireIpc();
  registerLightingIpc();
  audienceOutput = registerAudienceOutput(() => mainWin, path.join(__dirname, "..", "dist"));
  consoleWindow = registerConsoleWindow(() => mainWin, path.join(__dirname, "..", "dist"));
  registerUpdater();
  void registerStemIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
