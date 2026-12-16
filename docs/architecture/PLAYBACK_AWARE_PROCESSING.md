# Playback-aware Background Processing

Playback has priority over background intelligence work. The performance preference exposes three simple policies:

- **Prioritise Playback** (default): defer heavy background work when one deck is playing.
- **Balanced**: defer when two decks are playing.
- **Maximum Background Processing**: do not defer based on deck count.

Analysis and STEMS use the shared background-deferral callback. AI Assistant write-behind reduces its batch size and adds delay while playback is active. These controls affect scheduling only: they do not change analysis results, playback algorithms or saved data. Manual work and explicit playback actions remain available.

The default favours low-latency audio on typical laptops. A future worker split must preserve deterministic results, cancellation, generation checks, persistence ordering, bounded memory and fail-safe fallback to the in-process path.
