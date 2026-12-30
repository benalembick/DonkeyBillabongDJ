# YouTube (yt-dlp)

Library → AUDIO SOURCES → **YouTube (yt-dlp)** (desktop app only).

Search YouTube, or paste a link: a video, a playlist, a channel, or a page on any other site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports. Then:

- **⇩ Add** downloads the audio into the download folder and adds it to the library.
- **⇩ A / ⇩ B** (and C / D in 4 DECK) downloads it, then loads it onto that deck. Once downloaded, the buttons become **→ A / → B**.
- **Download all into playlist** (pasted playlists and channels) downloads every entry, in order, into a new local playlist.

Delete a file from the download folder and it leaves the library (and its playlists and crates) the next time the app starts or its window gets focus; its row can then be downloaded again. Downloads run one at a time. Each can be cancelled. An item downloaded before (same id, in the download folder) is reused, not downloaded again.

No Spotify, Apple or Google account is needed. **Only download audio you own or have permission to use** (your own uploads, Creative Commons or royalty-free music, and so on). The pane asks you to confirm this before it downloads anything. DonkeyBillabongDJ doesn't bypass DRM.

## Setting up

The app uses the yt-dlp installed on this computer; it never installs or updates it.

| System | Install |
|---|---|
| Windows | `winget install yt-dlp`, or with Python 3: `pip install -U "yt-dlp[default]"` |
| macOS | `brew install yt-dlp`, or `pip3 install -U "yt-dlp[default]"` |
| Arch Linux | `sudo pacman -S yt-dlp` |

Then press **Check again** in the pane. It shows *● Ready* and yt-dlp's version.

- **FFmpeg:** not needed separately. The app passes yt-dlp its own bundled FFmpeg (`--ffmpeg-location`).
- **JavaScript runtime:** current yt-dlp needs one for YouTube. [Deno](https://deno.com) is used automatically when installed (`winget install DenoLand.Deno`, `brew install deno`, `sudo pacman -S deno`). Without Deno, the app tells yt-dlp to use Node.js if it's on PATH (`--js-runtimes node`). The pane shows which runtime is used, and warns when there is none.
- **Download folder:** the same folder Spotify → Local uses. Choose it in the pane.

When YouTube changes and downloads start failing, update yt-dlp (`yt-dlp -U`, or `pip install -U "yt-dlp[default]"`). The error in the row says so.

## What is downloaded

`-f "bestaudio[ext=m4a]/bestaudio/best" -x`: YouTube's AAC stream (.m4a) where there is one, so the file plays on every platform. The audio is extracted without re-encoding. Files are named `Channel - Title [yt-dlp <id>].m4a`.

## How it runs

- `electron/acquire/ytdlp.ts` runs yt-dlp with an argument list, never a shell. `--ignore-config` keeps the user's yt-dlp config out of it, and `--` comes before every link or search so nothing can be read as an option. Only `http(s)` links are accepted.
- Searches and links are read with `-J --flat-playlist` (titles, channels and lengths only, so they're quick). Playlists are capped at 500 entries, searches at 25.
- Downloads go into a private temp folder under `<destination>/.dbdj-partial/`. The file is then checked (it must be readable audio with a duration) and moved into the download folder like every other download (`finalizeFile`). Leftovers of interrupted downloads are removed at start-up.
- Progress comes from a `--progress-template`. Cancel ends yt-dlp and the FFmpeg it started.
- `src/ui/YtDlpPane.tsx` is the pane. IPC: `dbdj:ytdlp:search`, `dbdj:ytdlp:resolve`, `dbdj:ytdlp:cancelRead`, `dbdj:ytdlp:download`; `dbdj:acquire:toolStatus` with `"ytdlp"`.

## Tests

`tests/ytdlp.test.ts` uses a fake process runner, so no yt-dlp runs and nothing is downloaded. It covers detection and setup messages per platform, the JavaScript-runtime choice, `--` before searches and links, link validation, parsing search / playlist / video dumps (unsafe ids are dropped), the bundled-FFmpeg path outside `app.asar`, progress parsing, error messages and cancel.
