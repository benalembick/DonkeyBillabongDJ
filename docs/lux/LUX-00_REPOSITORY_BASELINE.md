# LUX-00 Repository baseline and protection

Recorded 2026-12-30, 17:25 to 17:40.

## State

| Item | Value |
|---|---|
| Branch | `main`, 3 commits ahead of `origin/main` |
| Version (`package.json`) | 0.1.87 (local checkpoint) |
| Latest commit | `e6f9d72` Performance Keys WP18 |
| Latest release tag | `v0.1.84` |
| Other local branches | `creative-studio/show-designer`, `unified-show-control/usc-1`, `vml/visual-media-layering` |
| Stashes | none |
| Worktrees | the main one only |
| Repository instruction files | no `CLAUDE.md` or `AGENTS.md`; conventions come from `docs/` |

## Outstanding uncommitted work (preserve)

| Programme | Paths |
|---|---|
| Performance Keys WP19 | `src/performance-keys/**`, `src/ui/PerformanceKeys*`, `src/ui/pk/**`, `docs/PERFORMANCE_KEYS_*`, `docs/testing/pk/**`, related tests |
| Projection Mapping PM1 | `src/mapping/**`, `src/ui/mapping/**`, `src/unified/programFeed.ts`, `docs/testing/pm/**`, `tests/projection-mapping.test.ts` |
| Shared files touched by both | `src/ui/App.tsx`, `src/ui/NavIcons.tsx`, `src/ui/styles.css`, `docs/CHANGELOG.md` |

### Conflict: the tree is being edited now

Files in `src/mapping/**` were written at 17:32 and in `src/ui/mapping/**` at 17:35, during this discovery.
Another session is actively developing Projection Mapping in this working tree.

- LUX-00/01 only adds files under `docs/lux/`, so nothing collides.
- **LUX-02 must not start in this state.** It edits `App.tsx`, `styles.css` and `createApp.ts`. Commit or
  park the PK and PM work first, then run LUX in its own branch or git worktree.

## Running processes (leave untouched)

Electron and Node processes from this repository were running: one set since 2026-12-18 and a dev server started
2026-12-30 17:27. Neither was stopped or restarted.

## Build and test procedure

| Purpose | Command | Note |
|---|---|---|
| Typecheck | `npm run typecheck` | |
| All tests | `npx vitest run` from **PowerShell** | Git Bash path casing breaks Vitest here |
| Performance budgets | `npm run test:perf` | Serial project |
| Production build | `npm run build` | Writes `dist/` and `dist-electron/`, which running instances load. Do not use while the app is open |
| Safe build check | `npx vite build --outDir <scratch folder>` | Used for this baseline |
| Installer | `npm run dist:win` / `dist:mac` | Not run |

Isolated runtime testing for later phases: a worktree build plus a throwaway Electron profile (separate user data
folder), driven over CDP. Live data is in the Electron user data folder and in `localStorage` keys prefixed
`dbdj.` (see the data compatibility report). Neither was read or modified.

## Baseline results

| Check | Result |
|---|---|
| Typecheck, 17:31 | **Failed**, 4 errors in `src/ui/mapping/MappingStudio.tsx` (uncommitted PM work, mid-edit) |
| Typecheck, 17:35 | Passed |
| Full test run, 17:33 | 304 files passed; 4,187 tests passed, 4 skipped |
| Renderer build (scratch) | Passed; 13.2 MB without source maps; main chunk 5,025 kB (1,566 kB gzip) |
| Electron main/preload bundle | Not rebuilt |
| Installer | Latest in `release/` is 176.4 MB, dated 2026-12-20, older than the current source |

Because the tree was moving, treat these as a snapshot and repeat them on the frozen starting commit of LUX-02.

No version bump, commit, stash, tag, release or push was made.
