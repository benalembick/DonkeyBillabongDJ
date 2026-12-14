# Portable packages (.dbdjpack)

A **package** is one file that holds a playlist, crate, folder, Smart Crate, Blend Group, AI set or Event Set **together with its music** and everything the app knows about those tracks. Import it on another Windows or Mac computer and it all appears: the music, the crates and playlists, and each track's ratings, energy, tags, cue points and beat grid. Nothing has to be re-analysed.

## Exporting

- **Crates, folders, Smart Crates:** right-click in the Crates tree → **Export package…**
- **Playlists:** **Package…** next to Rename / Delete.
- **Blend Groups:** **Package…** in the group toolbar.
- **AI sets:** **Package** on the set's row in the set list, or **⇩ Export → Package with music**.
- **Event Sets:** **Package…** on the event.

The dialog shows what will be included and the size before anything is written; then you choose where to save it.

**What comes along automatically**
- A folder brings everything inside it.
- A Smart Crate brings its rules *and* the tracks it matches today.
- Anything the item depends on is added too — a Smart Crate that reads "in crate X" brings crate X; a set built on a Blend Group brings the group; an Event Set brings the crates and playlists its pools use.

**What can't be packaged**
- Streaming tracks (only music files on your computer can be). They're counted and listed as left out.
- Tracks whose file is missing from disk (their details travel, their audio doesn't).
- Event pools defined only by a rule (no crate) bring the rule, not the matching tracks.

## Importing

**Crates tree → Import package…**, pick the file, check the summary, choose a folder for the new music, press **Import**.

- Tracks you already own (same audio content) are **reused**, not copied again, and the imported crates point at your copy. Your own cues, grids and ratings for those tracks are never replaced.
- Everything else is **added alongside** what you have. Nothing existing is overwritten; a crate with a name already in use becomes "Name 2".
- Tags are matched by category and name, and created if you don't have them.
- Music files are copied into the folder you choose and never overwrite a file already there. If the import fails part-way, the files it copied are removed again.

## Notes

- Desktop app only (the browser version has no access to your music files).
- The file is a standard zip, so it can be opened with any zip tool.
- Packages carry your track details but not waveform pictures; those are redrawn on first use.
