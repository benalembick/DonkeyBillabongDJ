# AI Library Assistant

Open **Music Library → AI Assistant** (or right-click tracks → *Classify with AI Assistant…*, or *Suggest metadata…* in the Track Intelligence editor).

**Suggestions never change your metadata until you accept them.** Accepted changes record where they came from and can be undone. Your own values are protected: bulk accept never replaces them, and replacing one needs an explicit confirmation.

## Offline first
Local rules (embedded tags, analysis estimates, title patterns) need no network. The simulated provider in Settings is for testing the workflow; it is not real AI.

## Tabs
Overview (Library Health: *complete* = genre + year + DJ energy) · Analyse (scope, fields, Quick/Enhanced/Custom depth, fill-missing vs improve, pause/resume/cancel/retry/skip) · Review Suggestions · Family Review (explicit approval only) · Ask AI (offline natural-language search, chips, save as Smart Crate) · Smart Crate Assistant (event plans) · Settings.

## Privacy
Optional providers need explicit consent per provider/model/endpoint. Only title, artist, album, year, genre, BPM, key and energy are sent under anonymous ids. Audio, file paths, notes and lyrics are never sent; there is no audio-upload option. Offline mode blocks all requests. API keys live in the app’s secure store in the main process only.

## Limits
Evidence strength is a category, not a probability. Real providers have not been exercised during development. Optional MusicBrainz lookup (Analyse → Depth and evidence, off by default) fills genre and year from artist and title only, about one track per second, as suggestions to review; it has been tested against a mock, not yet against the live service. AcoustID is not implemented. No play-history features exist.
