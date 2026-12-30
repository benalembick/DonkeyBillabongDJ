# YTD dependency management

Checked 2026-12-31 against yt-dlp's README, EJS wiki page and release assets.

## Inventory

| Component | Needed for | Decision | Size |
|---|---|---|---|
| yt-dlp standalone, stable channel | inspection, acquisition | Optional, downloaded on approval into app data | Windows x64 22.6 MiB; macOS universal 36.2 MiB; Windows ARM64 21.8 MiB (release 2026.12.12) |
| yt-dlp-ejs | full YouTube support | Already inside the official executables | 0 |
| JavaScript runtime | YouTube | Try Electron's own Node (below); Deno only if that fails | 0 (Deno size not checked) |
| FFmpeg | conversion, merging | Reuse bundled `ffmpeg-static` (6.0, GPL build) | 0 |
| ffprobe | yt-dlp audio post-processing | Not needed: take single streams and process them ourselves | 0 |
| Python | only for a pip-installed copy | Not needed with the standalone | 0 |

## JavaScript runtime

yt-dlp enables Deno by default; Node 22 or later works with `--js-runtimes node:<path>`. Tested locally: with `ELECTRON_RUN_AS_NODE=1`, a pip-installed yt-dlp 2026.08.19 reported `JS runtimes: node-24.21.0` when pointed at `electron.exe`.

Not yet proven, and required before relying on it (C1): a real challenge solve; behaviour in the packaged app (the `runAsNode` fuse must stay enabled); macOS.

## Existing installations

This machine has yt-dlp 2026.08.19 (pip), spotDL, Python 3.13 and Node 24; no Deno, FFmpeg or ffprobe on PATH. An existing yt-dlp may be offered for use, shown with its path and version. The app never updates a copy it did not install. Because a PATH copy can be anything, the managed copy is the default.

## Install and update

1. Never during Live Performance mode; always on explicit approval, showing version, size and source.
2. Download the named asset, `SHA2-256SUMS` and `SHA2-256SUMS.sig` from the official GitHub release, by tag.
3. Verify the signature with a public key **shipped in the app** (not fetched at run time), then the file hash. Node has no OpenPGP support, so C1 must choose between a small verification library and, as a weaker fallback, hash only over HTTPS. This affects core size and is a review point.
4. Run `--version` from staging, then rename into `bin/yt-dlp/<version>/`.
5. Keep the previous version for rollback. `-U` self-update is not used.
6. Removal deletes the managed folder only.

Licence: yt-dlp source is Unlicense; the official executables are GPLv3+ as combined works. The app does not redistribute them. The licence is linked at install.

## Platforms

Windows x64: to be verified in C1. macOS Intel and Apple Silicon: not tested, no claim. Windows ARM64: the app is not currently built for it.
