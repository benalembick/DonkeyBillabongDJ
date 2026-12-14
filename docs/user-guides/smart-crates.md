# Smart Crates and advanced search

A **Smart Crate** is a saved set of rules. Instead of adding tracks by hand, you describe the music you want — "energy 7+, family approved, from the 90s or 2000s" — and the library keeps the crate up to date. Nothing is copied, moved, renamed or deleted, and everything works offline.

## Manual crates versus Smart Crates

| | Manual crate | Smart Crate |
|---|---|---|
| Tracks come from | You add them | Your rules |
| Updates when metadata changes | No | Yes, automatically |
| Order | Your manual order | The sort order saved with the rules |
| Add / remove tracks by hand | Yes | No — use **Always include** / **Always exclude** |
| Icon in the tree | ▣ (or your icon) | ⚡ (italic name) |

## Creating your first Smart Crate

1. Open **Music Library → Crates** and choose **⚡ Smart Crate** (or **Templates…** for a ready-made one).
2. Name it. **Simple** mode offers the common filters (genre, decade, energy, BPM, rating, tags, family suitability).
3. Watch the **live preview** on the right: matching-track count, total time, warnings and the first tracks.
4. Press **Create Smart Crate**. It appears in the tree with a live count.

## Understanding AND and OR

Switch to **Advanced** to nest conditions. A group is either **ALL of these (AND)** or **ANY of these (OR)**, and a group can be marked **Not**.

> Match ALL: energy at least 7 · family approved · *Match ANY:* decade 1990s, decade 2000s, genre Disco · content is not Explicit

Groups are indented and coloured so you can see how they nest. **Simple** mode is only offered when a rule can be shown there without losing anything; nothing is ever discarded when you switch.

## Unknown values

A track with **unknown** metadata never satisfies a condition. "Energy is less than 5" does not match a track with no energy rating, and unverified content is never treated as clean. Use **is unknown** / **is empty** to find tracks that are missing something. The preview tells you how many tracks are skipped for a field because it has no value.

## Energy

- **Effective DJ energy** — your own rating wins; the audio estimate is used only when you haven't rated the track.
- **Energy (your rating)** and **Energy (audio estimate)** let you target one source. **Energy source** tells you which one a track is using.

## Membership overrides

Right-click a track in a Smart Crate:

- **Always include in this Smart Crate** — for a favourite that just misses the rules.
- **Always exclude from this Smart Crate** — for one song you never want in it.
- **Remove override** — go back to the rules.
- **Why is this track in this Smart Crate?** — shows each condition as it was evaluated, with the track's actual values.

Overrides are listed under **⚡ Smart Crate → Membership overrides**. If a track is somehow in both lists, exclusion wins.

## Templates

**Templates…** offers about 45 editable examples (genre and decade, energy, audience and occasion, performance, library maintenance). Nothing is created until you press **Customise & create…**. Templates that need tags you haven't made yet say so; templates that need play history (Forgotten Favourites, Never Played) are listed as not available yet.

## Advanced search

The search bar, **Filters**, **⇄ Deck** and **⚙ Advanced** all use the same rules engine as Smart Crates.

- **Search** ignores case, accents and punctuation, needs every word, and forgives a typo in longer words. Exact matches are never hidden.
- **Filters** — BPM, key, energy, genre, decade, mood, audience, occasion, rating, content, family and tags. **Choose filters…** decides which are shown.
- **Chips** under the toolbar show every active filter; click one to edit it, × to remove it, **Clear all** to reset.
- **Scope** — *This Smart Crate / crate / view*, *This folder*, or *All tracks*. Searching inside a Smart Crate adds temporary filters on top of its rules without changing them.
- **⚙ Advanced** opens the nested builder. From there, **Save search…** or **Create Smart Crate…**.
- **☆ Searches** lists saved searches (favourite, edit, duplicate, delete, or turn into a Smart Crate) and your recent searches.

### Match a deck (BPM and key)

**⇄ Deck** takes the BPM and key of the track on a deck and finds tracks that mix with it: BPM within a tolerance (optionally half-time / double-time) and a harmonically compatible key. It is a snapshot — it never loads a track, changes playback or follows tempo nudges. An empty or unanalysed deck is reported rather than guessed at.

## Results to crates, playlists and files

**Actions → Results** turns what you see into a **static crate** or **playlist** (same order), **M3U8 export**, or stages it in the **Preparation Queue**. A Smart Crate's **⚡ Smart Crate** menu has the same actions. Staging never changes a running Auto DJ.

## Dependencies

- Renaming a tag or crate never breaks rules (they use stable ids).
- **Merging** tags updates every rule that used the merged tag.
- **Deleting** a tag or crate that rules use leaves a ⚠ warning; that condition then matches nothing. A Smart Crate is never silently widened.
- A rule may refer to another crate, playlist or Smart Crate, but not to itself — directly or through other Smart Crates.

## What is not available yet

*Last played*, *play count* and *never played* need playback history, which isn't recorded yet. They are not offered, rather than showing unreliable data.
