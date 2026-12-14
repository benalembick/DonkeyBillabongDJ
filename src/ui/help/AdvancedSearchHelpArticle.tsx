export function AdvancedSearchHelpArticle() {
  return <article className="help-article">
    <h1>Advanced search and saved searches</h1>
    <p>The search bar, <b>Filters</b>, <b>⇄ Deck</b> and <b>⚙ Advanced</b> all use the same rules as Smart Crates, so what you build once can be saved and reused.</p>
    <h2>Searching</h2>
    <p>Search ignores case, accents and punctuation, needs every word, and forgives a typo in longer words. Exact matches are never hidden. <b>Filters</b> covers BPM, key, energy, genre, decade, mood, audience, occasion, rating, content, family and tags — <b>Choose filters…</b> decides which appear.</p>
    <h2>Chips and scope</h2>
    <p>Every active filter shows as a chip under the toolbar: click to edit, × to remove, <b>Clear all</b> to reset. The scope menu switches between <b>this crate / Smart Crate / view</b>, <b>this folder</b> and <b>All tracks</b>. Filtering inside a Smart Crate is temporary and never edits its rules.</p>
    <h2>Advanced search and saving</h2>
    <p><b>⚙ Advanced</b> opens the nested AND/OR builder. <b>Save search…</b> stores it under <b>☆ Searches</b> (favourite, edit, duplicate, delete) and <b>Create Smart Crate…</b> turns it into a crate. A saved search can also be promoted to a Smart Crate later. Recent searches are kept (up to 12) and can be cleared.</p>
    <h2>Finding compatible BPM and keys</h2>
    <p><b>⇄ Deck</b> snapshots the BPM and key of the track on a deck and finds tracks within a tempo tolerance (optionally half/double time) with a harmonically compatible key. It never loads a track or changes playback, and it doesn’t follow tempo nudges. An empty or unanalysed deck is reported.</p>
    <h2>Using the results</h2>
    <p><b>Actions → Results</b> saves what you see as a static crate or playlist, exports M3U8, or stages it in the Preparation Queue. Shortcut: <b>/</b> focuses the search box.</p>
  </article>;
}
