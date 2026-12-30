# Online Media Studio (YTD): discovery report (YTD-00)

Date: 2026-12-31. No production code was written. Nothing was merged, pushed or released.

Companion documents: [architecture](YTD_ARCHITECTURE.md), [dependencies](YTD_DEPENDENCY_MANAGEMENT.md), [security and provenance](YTD_SECURITY_AND_PROVENANCE.md), [performance baseline](YTD_PERFORMANCE_BASELINE.md), [checkpoint report](YTD_CHECKPOINT_REPORTS.md).

## 1. Repository baseline

| Item | State |
|---|---|
| Main branch | `main` at `d92d254`, version 0.1.89, tag `v0.1.89` |
| Uncommitted in the main checkout | 23 modified and 13 untracked files, last edited shortly before midnight 2026-12-30 |
| Other worktree | `DonkeyBillabongDJ-lux` on `lux/redesign` |
| YTD worktree (new) | `../DonkeyBillabongDJ-ytd` on `feature/ytd-online-media-studio`, from `d92d254` |
| AGENTS.md / CLAUDE.md | none in the repository |
| Type check (working tree) | pass |
| Tests (working tree, including uncommitted work) | 311 files; 4,241 passed, 4 skipped, 0 failed; 160 s. `HEAD` alone was not tested |

### Uncommitted work that overlaps YTD

It covers library file relocation and home folder, duplicate handling, key detection and Projection Mapping visuals. It touches `electron/main.ts`, `electron/preload.ts`, `electron/library/db.ts`, `src/app/createApp.ts`, `src/analysis/*` and `src/ui/library/MusicBrowser.tsx`. YTD-04 needs most of these. The YTD branch starts without them. **Commit that work, then rebase the YTD branch, before YTD-04.**

## 2. What already exists

The brief describes much that the app already does, in the `acquire` module (`src/acquire`, `electron/acquire`):

- **High Speed Converter:** bundled FFmpeg, progress, cancellation, output verification, atomic rename, library import.
- **App Recorder:** Windows process loopback.
- **Spotify to Local:** matching, a persisted job list, provider rules that validate download URLs, watched folder ingestion, Audius downloads.
- **spotDL adapter:** runs the user's installed spotDL, which **already downloads YouTube audio through yt-dlp**. It has an injectable process runner, PATH discovery, process-tree kill and timeouts.

Two points conflict with the brief and need a decision (section 7):

- `docs/AUDIO-ACQUISITION.md` says universal streaming downloads are out of scope.
- The brief (10.3) says not to introduce automatic downloading of commercial tracks from alternative sites. The existing spotDL route does that today. YTD will not change it unless asked.

## 3. Reuse matrix

| Capability | Location | Reuse | Change needed | New work | Risk |
|---|---|---|---|---|---|
| Process runner, tool discovery, tree kill | `electron/acquire/spotdl.ts` | High | Move to a shared module; make spotDL use it | Priority and resource limits | spotDL regression |
| Concurrency, timeout, retry | `src/acquire/jobs.ts` | High | None | Persistent scheduler on top | Low |
| Filename and path safety, staging, stable-file wait, finalise | `electron/acquire/fileOps.ts` | High | Add junction/symlink check (`realpath`) | Video probe | Low |
| Audio conversion | `electron/acquire/converter.ts` | High | Add trim, fade, loudness and remux arguments; low priority | Video presets | Shared with the Converter UI |
| Library ingestion | `App.addFiles` | High | Accept provenance | None | Overlaps uncommitted work |
| Metadata, tag writing | `electron/library/tags.ts`, `tagWrite.ts` | High | None (MP3, WAV, FLAC, M4A, Opus, OGG, AIFF covered) | Do not overwrite existing values | Low |
| Matching and scoring | `src/matching`, `src/acquire/match.ts` | High | Accept online candidates | Version-difference labels | False positives |
| Duplicates | `src/library/duplicates.ts`, `duplicateRating.ts` (untracked) | Medium | Pre-import check | Source ID check | Uncommitted |
| Analysis (waveform, BPM, key, grid) | `src/analysis/AnalysisService.ts` | High | Add job mode to `deferWhile` | None | Low |
| Playback-aware deferral | `docs/architecture/PLAYBACK_AWARE_PROCESSING.md` | Medium | Today it counts playing decks only | Add underrun signal and three modes | Threshold tuning |
| Audio health | `WebAudioEngine.getPerformance()`, `src/vdj/engine/quality.ts` | High | Expose to scheduler | None | `renderCapacity` was null in this runtime |
| Visual media library | `electron/media/mediaStore.ts`, `src/vdj/layers/mediaLibrary.ts` | High. **Already shared by VDJ Studio and Projection Mapping** | Provenance link | Proxy relationship | Hash dedupe is partial-file |
| Sampler | `src/performance-keys/sampler/library.ts` `addSample` | High | None expected | Clip to sample hand-off; pad assignment UI | Sample memory size |
| Audio Sources navigation and landing tiles | `src/ui/LibraryPanel.tsx` (`SectionHome`) | High | One nav item, one tile | The workspace itself | Crowded nav at 1280x720 |
| Database | `electron/library/db.ts` (`node:sqlite`) | Medium | Additive tables | See architecture | `import_jobs` belongs to Spotify to Local; do not share it |
| Distributed Desktop / Remote | existing | Not used | Expose no YTD channels | None | Accidental exposure |

**Genuinely new:** provider interfaces and yt-dlp adapter, dependency manager, eligibility policy, filtering network proxy, persistent media job queue, the seven-screen UI, Clip Studio.

**Not yet inspected** (inspect before YTD-09/10): Creative Studio and Show Designer asset handling, Virtual Stage media, Production Studio and Track Tracer project storage, AI Set Studio missing-track reports, pad assignment persistence.

## 4. Provider capabilities and terms

Capabilities come from yt-dlp's README and supported-sites list. Terms were read on the providers' pages (some only in part). This is not legal advice.

| Provider | Search through yt-dlp | What the terms say | Proposed default |
|---|---|---|---|
| Internet Archive | No. The site has its own JSON search with a `licenseurl` field | Terms page could not be read. Licence values are not guaranteed accurate | Search, inspect, import items that declare an open licence. Does not need yt-dlp |
| YouTube | Yes (`ytsearch:`) | Terms forbid downloading without YouTube's permission or as the service expressly allows, and forbid automated access. API policies (summary read) forbid offline copies and separating audio | Open in browser; metadata only if you accept the automated-access point; no acquisition |
| SoundCloud | Yes (`scsearch:`) | **Not read** (page failed to load) | Metadata only until reviewed |
| Vimeo | No | Forbids downloading and automated access except as the service authorises; uploaders can enable download | URL inspection and link to the site |
| Bandcamp | No | Personal, non-commercial use; buyers are encouraged to download purchases | Link to the site; import the purchased file through the watched folder |
| Audius (existing) | Own API | Artist-enabled downloads only (already enforced) | Keep as is |
| Local files | n/a | User's own | Full support |

## 5. Blockers and risks

**B1. The headline use case is not permitted by the provider's terms.** Downloading from YouTube breaks its terms even when you hold rights to the content, unless YouTube permits it. Possible consequences are blocked requests or account action, and reputational or legal exposure for a publicly released app. The app cannot determine whether a user is authorised; it can only record what they state. Decision D1.

**B2. Overlapping uncommitted work** (section 1). Blocks YTD-04.

| # | Risk | Likelihood | Mitigation |
|---|---|---|---|
| R1 | Audio dropouts under background load (seen once in six encode runs, cause unproven) | Medium | Low process priority, limit of one conversion, defer while playing, repeat baseline at each checkpoint |
| R2 | Sites change and yt-dlp stops working (the installed copy is already over 90 days old) | High | Managed updates, rollback, clear error text |
| R3 | yt-dlp follows a redirect to a private network address | Medium | Filtering proxy (security design), to be proven in C1 |
| R4 | GPL obligations: the standalone yt-dlp binary is GPLv3+, and the FFmpeg already bundled is a GPL build | Needs review | yt-dlp downloaded by the user, never bundled; have the existing FFmpeg bundling reviewed |
| R5 | No `ffprobe` is bundled | Certain | Do probing with `music-metadata`, FFmpeg output and the Chromium probe; avoid yt-dlp post-processing |
| R6 | 17.5 GB free on the development disk | Medium | Size checks before jobs; staging cleanup |
| R7 | macOS cannot be verified here | Certain | Report macOS as not tested; app recorder and signing are already platform-gated |
| R8 | Running an unsigned downloaded binary on macOS | Unknown | Test on a Mac before claiming support |

## 6. Updated work package estimates

Sizes are relative (S, M, L, XL), not durations.

| WP | Size | Change from the brief |
|---|---|---|
| 01 Engine | M | Runner is mostly reusable; proxy adds work |
| 02 Inspector | M | |
| 03 Jobs | L | Persistence and recovery are new |
| 04 Library | M | Ingestion reused; blocked by B2 |
| 05 Discover | M | Smaller: only two yt-dlp search sources plus Internet Archive |
| 06 Playlists | M | |
| 07 Matching | M | Reuses scoring |
| 08 Clip Studio | XL | Largest new surface |
| 09 Visual media | M | One media library already serves VDJ and Mapping |
| 10 Performance Keys | S–M | |
| 11 Metadata | S | |
| 12 Advanced sources | Not estimated | Separate approval |
| 13 Hardening | L | |
| 14 Release | M | |

## 7. Decisions needed

1. **D1, acquisition scope.** (A, recommended) Import from local files, open-licence Internet Archive items and Audius; YouTube, Vimeo, SoundCloud and Bandcamp are discovery and links only. (B) Also allow acquisition from those platforms, behind a per-import statement that you have permission, knowing B1.
2. **D2.** Commit the uncommitted library and mapping work so YTD can rebase on it.
3. **D3.** Approve YTD-C1 (engine detection, inspection, format listing; no downloading).
4. **D4.** Leave the existing spotDL route unchanged (recommended), or bring it under the same eligibility policy.
