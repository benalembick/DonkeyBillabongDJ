# YTD checkpoint reports

## YTD-C0: discovery (2026-12-31)

| # | Item | Result |
|---|---|---|
| 1–2 | Checkpoint, work packages | C0; YTD-00 |
| 3 | Features implemented | None |
| 4 | Architecture decisions | Proposed only ([architecture](YTD_ARCHITECTURE.md)) |
| 5–6 | Services reused, modified | Reuse proposed; none modified |
| 7 | New dependencies | None |
| 8–9 | Size impact | None; estimates in the [baseline](YTD_PERFORMANCE_BASELINE.md) |
| 10 | Automated tests | 4,241 passed, 4 skipped, 0 failed; type check clean (existing tests, working tree) |
| 11 | Real application | Launch and playback exercised for the baseline only |
| 12 | Audio | Intermittent underruns in the existing build; see baseline |
| 13 | Security | Designed; extractor allowlist and plugin disabling checked against local yt-dlp; proxy unproven |
| 14 | Limitations | SoundCloud and Internet Archive terms unread; some terms pages read in part; yt-dlp README end not read; no security advisories reviewed; macOS untested; several integrations not inspected |
| 15 | Outstanding | All implementation |
| 16 | Files | `docs/architecture/YTD_*.md` (6), `scripts/ytd-baseline.mjs` |
| 17–18 | Branch, commits | `feature/ytd-online-media-studio`; uncommitted, no commits |
| 19 | Prototype | None yet |
| 21 | Next | YTD-C1 |
| 22 | Decisions | D1–D4 in the [discovery report](YTD_DISCOVERY.md#7-decisions-needed) |

No screenshots: no UI changed.

### Review checklist

- [ ] D1 acquisition scope chosen
- [ ] Reuse matrix and risks accepted
- [ ] Uncommitted work committed, or a plan agreed
- [ ] Provider defaults accepted
- [ ] C1 approved

## Implementation build, YTD-C1 onwards (2026-12-31, overnight)

One combined report: the packages were built without stopping between them, as approved.

Decisions applied: D1 option B (open licence, or the user confirms permission); D2 outstanding work preserved; D3 continue through the packages; D4 spotDL unchanged.

| # | Item | Result |
|---|---|---|
| 1-2 | Checkpoint, work packages | C1 onwards; YTD-01 to 11, partial as in the register |
| 3 | Features | Audio Sources card and sidebar entry; seven tabs; engine detect/install/update/remove; search (YouTube, SoundCloud, Internet Archive); URL inspection and format choice; playlists; job queue with cancel, retry, reorder; history; convert; library, playlist and visual-media import; library match badges; Clip Studio; "Find online" on missing Spotify → Local tracks |
| 4 | Architecture | As proposed. The loopback proxy is now proven with yt-dlp and needs a random password per session |
| 5 | Services reused | Library import, playlists, library analysis, visual media library, Performance Keys samples, bundled FFmpeg, Electron's Node runtime |
| 6 | Existing files modified | `electron/main.ts`, `electron/preload.ts`, `scripts/run-electron.mjs`, `src/ui/App.tsx`, `src/ui/LibraryPanel.tsx`, `src/ui/SpotifyLocalPanel.tsx` |
| 7 | New dependencies | No npm packages. yt-dlp 2026.12.12 is downloaded only when the user asks, with signature and checksum checks |
| 8-9 | Size impact | yt-dlp.exe 22.6 MiB in the user profile, not in the installer. Packaged app.asar 43.3 MiB; installer size change not measured |
| 10 | Automated tests | Type check clean; build succeeds; Online Media, Spotify and acquire tests 92 passed, 0 failed (7 files). Full suite not run since the changes |
| 11 | Real application | See "Checked in the app" below |
| 12 | Audio | No underruns in one short check with a deck playing during a job. Not listened to |
| 13 | Security | HTTPS only, extractor allowlist, no plugins/config/exec, private-address blocking, no renderer-supplied arguments or folders, redacted logs. No independent review |
| 14 | Limitations | See "Not built" and "Not tested" |
| 15 | Outstanding | User review; the items below |
| 16 | Files | New: `src/media-studio/`, `electron/media-studio/`, `src/ui/media-studio/`, `tests/media-studio.test.ts`, `tests/fixtures/ytd/`; modified: row 6 |
| 17-18 | Branch, commits | `feature/ytd-online-media-studio` from d92d254; uncommitted, no commits, nothing pushed; version unchanged |
| 19 | Prototype | Run it as below |
| 20 | Screenshots | Taken in a temporary folder, not kept in the repository |
| 21 | Next | Review, then YTD-13 hardening |
| 22 | Decisions | See "Decisions for review" |

### Run it

In `DonkeyBillabongDJ-ytd`: `npm run build`, then `npm start`. It uses its own profile, `DBDJ-YTD-Profile` in your home folder, so the library starts empty. Install the engine once under Online Media → Settings. Instructions: [user guide](../ONLINE_MEDIA_STUDIO_USER_GUIDE.md).

### Checked in the app (Windows, throwaway profile)

| Check | Result |
|---|---|
| Engine install from the official release, signature and checksum | Pass |
| Search: Internet Archive, YouTube, SoundCloud | Pass |
| Inspect: YouTube, SoundCloud, Internet Archive; unsupported site refused | Pass |
| YouTube playlist listing (17 items); batch refused without permission statement; repeat skipped | Pass |
| Download, convert, import: Internet Archive audio and video; YouTube open-licence audio and video (Caminandes 3, CC BY 3.0) | Pass |
| Library analysis and playlist add | Pass |
| Clip Studio 8 s WAV to Music Library and Performance Keys samples | Pass |
| Job waits while two decks play, then runs | Pass |
| Cancel leaves no temporary files | Pass |
| App closed mid-job is shown as Interrupted | Pass (after a fix) |
| Packaged build: engine, YouTube inspect, MP3 download and convert, repeat skipped | Pass (built before "Find online" was added) |

### Found in user testing

YouTube downloads failed with 403 when the app fell back to an older yt-dlp on the computer (2026.08.19). That copy fails only through the app's proxy; 2026.12.12 works through it. The root cause inside the old copy is not identified. The app now warns when it is using the computer's copy and explains the 403.

### Media browser and artwork (added after user feedback)

Clip Studio now opens on a browser with artwork, preview, filter, sort, show file and delete. Artwork is saved at download and embedded in MP3, M4A, FLAC, Opus and Ogg. Checked in the app: thumbnails, audio preview, opening the editor, deleting an exported clip, artwork in the Music Library. Automated: 31 Online Media tests pass. Not checked in the app: video preview.

### Not tested

SoundCloud, Vimeo and Bandcamp downloads; retry and reorder buttons; engine rollback and removal; "Choose a file" in Clip Studio; clip preview playback; exporting a video clip; the "Find online" button (type check and build only); audible quality; long runs; macOS.

### Not built

- Captions and subtitle import; metadata export (chapters and captions are only listed).
- Performance Keys pad or key assignment, root note, loop points.
- Video presets (projection, proxy, vertical, loop).
- AI Set Studio and Show Designer links.
- YTD-12 live capture and source monitoring (needs separate approval).

### Decisions for review

1. Commit this branch? Uncommitted work on `main` also edits `electron/main.ts` and `electron/preload.ts`, so commit that first and then merge these small additions.
2. Remove the separate-profile line in `scripts/run-electron.mjs` before merging.
3. The bundled FFmpeg is a GPL build; its distribution terms need your review.
4. YouTube and Vimeo terms forbid downloading. Keep them enabled under option B?

### Recorded separately

Intermittent key-lock underruns exist in the current build without this module ([baseline](YTD_PERFORMANCE_BASELINE.md)). Not investigated, as instructed.

## Second build after user approval (2026-12-31)

The user approved merging into the live app, keeping YouTube and Vimeo enabled, and completing the partial and unbuilt items, including YTD-12. The separate development profile override is removed.

Added: subtitles and lyrics with karaoke in VDJ Studio; video presets; Performance Keys pad and key assignment; live stream recording; watched channels and playlists (notify only); links from AI Set Studio, Creative Studio and Show Designer. This replaces the "Not built" list above, except metadata export.

Checks: type check clean; full suite 314 files, 4,292 passed, 4 skipped, 0 failed; build succeeds. In the real app with a test profile: subtitles fetched; karaoke on the preview and audience window; blackout; pad assignment; vertical export; a 35 s recording of a real live stream; a channel watch; the Creative Studio link.

Not checked in the app: lyrics attached automatically at import; loading a lyrics file through the picker; the AI Set Studio and Show Designer buttons; a new upload appearing in a watch; long recordings; how anything sounds.

## Work package and acceptance register

"Verified in app" covers only the checks listed above. Audible, user and release acceptance are **Not tested** for every package.

| WP | Implementation | Automated tests | Verified in app | Real provider |
|---|---|---|---|---|
| 00 Discovery | Complete | Not applicable | Not applicable | Not applicable |
| 01 Engine | Done | Partial | Partial (rollback, remove untested) | Pass |
| 02 URL inspector | Done | Pass | Pass | Partial (Vimeo, Bandcamp untested) |
| 03 Jobs | Done | Partial | Partial (retry, reorder untested) | Pass |
| 04 Library | Done | Not tested | Pass | Pass |
| 05 Discover | Done | Partial | Pass | Pass |
| 06 Playlists | Done | Partial | Partial | Pass (listing only for YouTube) |
| 07 Matching | Partial | Pass | Partial | Not applicable |
| 08 Clip Studio | Partial | Partial | Partial | Not applicable |
| 09 Visual media | Partial | Not tested | Partial | Pass |
| 10 Performance Keys | Partial | Not tested | Partial | Not applicable |
| 11 Metadata | Partial | Not tested | Not tested | Not tested |
| 12 Advanced sources | Not started (separate approval) | Not applicable | Not applicable | Not applicable |
| 13 Hardening | Not started | Not tested | Not tested | Not tested |
| 14 Release | Not started | Not applicable | Not applicable | Not applicable |

## Test strategy

- Pure unit tests in `src/media-studio` (policy, queue states, parsing of recorded JSON fixtures).
- Provider contract tests run against every adapter with a fake process runner.
- Security tests: URL and redirect cases against a local server, path and junction escapes, proxy rejection of private addresses.
- Recovery: kill mid-job, restart, full disk (simulated), missing or wrong tool.
- Network tests off by default behind an environment flag, using open-licence test items, reported separately.
- Real-app checks through the existing smoke harness in a throwaway profile, plus the baseline script before and after each checkpoint.
- Timing-sensitive tests go in the existing serial Vitest project.
