export function SmartCratesHelpArticle() {
  return <article className="help-article">
    <h1>Understanding Smart Crates</h1>
    <p>A Smart Crate is a saved set of rules. Instead of adding tracks by hand you describe the music you want and the library keeps the crate up to date as your metadata changes. Nothing is copied, moved or deleted, and it all works offline.</p>
    <h2>Manual crates versus Smart Crates</h2>
    <p>A <b>manual crate</b> holds exactly the tracks you put in it, in your order. A <b>Smart Crate</b> (⚡, italic name) derives its tracks from rules and its order from a saved sort. You can’t drag tracks into a Smart Crate — use <b>Always include</b> instead.</p>
    <h2>Creating your first Smart Crate</h2>
    <ol><li>Open <b>Music Library → Crates</b> and choose <b>⚡ Smart Crate</b>.</li><li>Name it and tick the filters you want in <b>Simple</b> mode.</li><li>Watch the live preview: count, total time, warnings and the first tracks.</li><li>Press <b>Create Smart Crate</b>.</li></ol>
    <h2>Using templates</h2>
    <p><b>Templates…</b> offers editable starting points such as “Peak-Time Bangers”, “Family-Approved Party Music” and “Missing Energy”. Nothing is created until you press <b>Customise &amp; create…</b>. If a template needs tags you haven’t made, it says so. Templates that need play history aren’t available yet.</p>
    <h2>Understanding AND and OR</h2>
    <p>In <b>Advanced</b> mode a group matches <b>ALL</b> (AND) or <b>ANY</b> (OR) of its conditions, and groups can nest and be marked <b>Not</b>. Example: energy at least 7 <i>and</i> family approved <i>and</i> (decade 1990s <i>or</i> 2000s).</p>
    <p>A track with <b>unknown</b> metadata never satisfies a condition — “energy under 5” does not match an unrated track. Use “is unknown” to find those.</p>
    <h2>Understanding energy filters</h2>
    <p><b>Effective DJ energy</b> uses your own rating and falls back to the audio estimate only when you haven’t rated the track. You can also target <b>Energy (your rating)</b> or <b>Energy (audio estimate)</b> directly.</p>
    <h2>Membership overrides</h2>
    <p>Right-click a track: <b>Always include</b>, <b>Always exclude</b> or <b>Remove override</b>. <b>Why is this track in this Smart Crate?</b> shows each condition with the track’s real values. Exclusion wins if both somehow apply.</p>
    <h2>Managing dependencies</h2>
    <p>Rules use stable ids, so renaming a tag or crate never breaks them. Merging tags updates the rules. Deleting something a rule uses leaves a ⚠ warning and that condition matches nothing — the crate is never quietly widened. A rule can’t refer to itself, even through other Smart Crates.</p>
    <h2>Exporting Smart Crates</h2>
    <p>Open <b>⚡ Smart Crate</b> (or <b>Actions → Results</b>) to create a <b>static crate</b> or <b>playlist</b>, export <b>M3U8</b>, or stage the results in the Preparation Queue. A running Auto DJ is never changed.</p>
  </article>;
}
