# YTD architecture (proposed; nothing here is implemented)

## Context

```mermaid
flowchart LR
  U[User] --> UI[Online Media Studio, renderer]
  UI -- typed IPC only --> M[Media service, Electron main]
  M --> P[Filtering proxy on 127.0.0.1] --> S[(Provider sites)]
  M --> Y[yt-dlp process] --> P
  M --> F[FFmpeg process, bundled]
  M --> DB[(library.sqlite)]
  M --> L[Existing library ingestion and analysis]
  M --> V[Existing visual media library]
```

## Components

```mermaid
flowchart TB
  subgraph Renderer
    W[OnlineMediaWorkspace] --> C[MediaStudioStore]
    C --> ING[App.addFiles / MediaLibrary / sampler addSample]
  end
  subgraph Main
    IPC[ipc] --> POL[EligibilityPolicy]
    IPC --> Q[JobQueue] --> SCH[Scheduler: mode and audio health]
    Q --> REG[ProviderRegistry]
    REG --> A1[YtDlpProvider]
    REG --> A2[InternetArchiveProvider]
    Q --> STG[Staging and validation]
    Q --> CONV[converter]
    DEP[DependencyManager] --> A1
    RUN[ProcessRunner] --- A1
    RUN --- CONV
  end
```

Proposed paths: `src/media-studio/` (types, policy, queue state machine; pure and testable), `electron/media-studio/` (processes, network, files), `src/ui/media-studio/`. yt-dlp is named only inside its adapter and the dependency manager.

## Provider interfaces

```ts
type Capability = "search" | "inspect" | "playlist" | "acquire";

interface MediaProvider {
  id: string;
  capabilities: ReadonlySet<Capability>;
  accepts(url: URL): boolean;
  search?(q: SearchQuery, signal: AbortSignal): Promise<SearchPage>;
  inspect(url: URL, signal: AbortSignal): Promise<SourceInspection>;
  listCollection?(url: URL, page: PageRef, signal: AbortSignal): Promise<CollectionPage>;
  acquire?(plan: AcquisitionPlan, stagingDir: string, on: ProgressSink, signal: AbortSignal): Promise<StagedFile[]>;
}

type Eligibility =
  | { state: "open-licence"; licenceUrl: string }
  | { state: "needs-statement" }          // only if decision D1 = B
  | { state: "link-only"; reason: string };
```

The renderer never sends a URL to be downloaded. It sends an inspection id and a format id held by the main process; the main process builds the plan and applies the policy again.

## Job states and sequence

`pending → inspecting → awaiting-review → queued → acquiring → converting → validating → importing → analysing → completed`, with `deferred`, `failed`, `cancelled` and `interrupted`. On start-up any running state becomes `interrupted`. Progress is shown only when the tool reports it.

```mermaid
sequenceDiagram
  participant UI
  participant Main
  participant Tool as yt-dlp / FFmpeg
  participant Lib as Library
  UI->>Main: inspect(url)
  Main->>Tool: dump JSON, no download
  Main-->>UI: inspection + eligibility
  UI->>Main: enqueue(inspectionId, options)
  Main->>Main: wait for scheduler
  Main->>Tool: acquire into staging
  Main->>Main: validate, convert, atomic rename
  Main-->>UI: completed file
  UI->>Lib: addFiles, then existing analysis
```

## Media lifecycle

Staged (`.dbdj-partial`) → validated → finalised in the destination → imported → analysed. Clips and proxies are new files that point to their parent. Deleting history never deletes media. A missing file is shown as missing and can be relinked with the library's relocate feature (uncommitted work).

## Scheduler modes

| Mode | Entered when | Behaviour |
|---|---|---|
| Preparation | no deck playing, no Program output | one download and one conversion (configurable) |
| Background | one deck playing | one job at a time, below-normal priority |
| Live Performance | two or more decks playing, Program output live, user switch, or new underruns | no new acquisition or conversion, no install or update; running jobs finish or can be cancelled |

yt-dlp cannot pause a transfer safely, so "pause" means pause scheduling.

## Data model (additive tables, isolated profile until approved)

| Table | Key fields |
|---|---|
| `media_jobs` | id, state, provider, source id, options JSON, progress, error, position, timestamps |
| `media_history` | id, job id, sanitised source URL, formats, destination, size, duplicate outcome |
| `media_provenance` | track ref or asset id, provider, source id, licence URL, user statement, acquired at |
| `media_clips` | id, parent ref, in, out, fades, output ref |

Inspections are held in memory only. Dependency state is a JSON file beside the binaries.

## UI wireframes

Audio Sources nav gains **Online Media** (cloud-download icon) and a matching landing tile.

```
ONLINE MEDIA STUDIO · Powered by yt-dlp          [Engine: ready] [Mode: Preparation]
[Discover] [URL Import] [Playlists] [Clip Studio] [Queue 2] [History] [Settings]
```

```
URL IMPORT
[ paste a link ______________________________________ ] [Inspect] [Cancel]
+--------+  Title · Creator · 4:12 · Source            Eligibility: open licence
| thumb  |  Description (plain text, two lines)        Library: no match
+--------+
 Format            Codec   Rate    Size      |  Save as  [Original ▾]
 (•) audio         opus    48 kHz  3.9 MB    |  Playlist [none ▾]
 ( ) audio         mp3     44.1    7.1 MB    |  Folder   [...\Imports] [Change]
                                             |                [Add to queue]
```

```
DISCOVER
[keywords________] Source[▾] Type[▾] Length[▾] Sort[▾] [Search]
thumb | title / creator | length | source | match | eligibility | [Inspect][Open]
```

```
QUEUE                                  [Pause scheduling] [Clear completed]
title | source → destination | stage | progress | speed | [↑][↓][Cancel/Retry]
```

```
CLIP STUDIO
[waveform ▓▓▓[in──────out]▓▓▓]  zoom −/+   In 0:12.400  Out 0:20.400
Fade in ▢  out ▢  Normalise ▢  Trim silence ▢  Loop ▢
Export [WAV ▾] to [Library | Sampler | Visual media]            [Export]
```

Playlists reuses the Discover table with checkboxes and a footer (selected count, estimated size, destination playlist). Settings is a two-column list: engine, updates, folders, limits, cache, diagnostics. At 1280x720 the tables scroll and the options column moves below.

## Isolated development environment (YTD-01 to 04)

- Worktree `../DonkeyBillabongDJ-ytd`, own `node_modules` (`npm ci`).
- Launch with `--user-data-dir=<dir outside both checkouts>`. This separates settings, `library.sqlite`, media database, logs and the dependency cache. Verified in the baseline run.
- Test music, download and staging folders inside that same directory. Folders are chosen in the app and never default to the real music library.
- A launch guard: in development builds of this branch, refuse to start on the default profile.
- Vite dev server on a different port from the main checkout.
