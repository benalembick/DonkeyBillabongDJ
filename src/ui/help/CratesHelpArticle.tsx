export function CratesHelpArticle() {
  return <article className="help-article">
    <h1>Getting started with crates</h1>
    <p>A crate is a reusable group of tracks. It stores references to your library: adding or removing a track never copies, moves, renames or deletes its audio file.</p>
    <h2>Crates versus playlists</h2>
    <p>Use a crate for flexible discovery and preparation. Use a playlist when the playing order is intentional. A track can be in any number of crates and playlists, and you can convert a crate to a playlist.</p>
    <h2>Create and organise</h2>
    <ol><li>In the library sidebar, choose <b>+ Folder</b> or <b>+ Crate</b>.</li><li>Drag crates onto folders to nest them.</li><li>Drag selected library tracks onto a crate, or right-click and choose <b>Add to Crate</b>.</li><li>Favourite or pin the crates you need quickly.</li></ol>
    <h2>Prepare music</h2>
    <p>Choose <b>Prepare</b> beside a crate track to put it in the existing persistent Auto DJ queue. From a crate you can also import that queue, load a track to a deck, or create an ordered playlist.</p>
    <h2>Browse and Prepare views</h2>
    <p>Use the <b>PERFORM / BROWSE / PREPARE</b> switch in the separator (or double-click it) to give the library more room. Audio keeps playing and decks stay loaded. <b>Music Library</b> in the main navigation opens the same library full-page.</p>
    <p>Shortcuts: <b>/</b> search, <b>Alt+B</b> sidebar, <b>Alt+Q</b> Preparation Queue, <b>Esc</b> back to Perform. The queue locks while Auto DJ is playing from it.</p>
    <h2>Safe removal</h2>
    <p><b>Remove</b> only removes crate membership. <b>Delete Crate</b> deletes the virtual crate and its memberships. Neither operation removes a track from the master library or deletes an audio file.</p>
  </article>;
}
