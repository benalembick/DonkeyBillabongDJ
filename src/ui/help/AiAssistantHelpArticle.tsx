export function AiAssistantHelpArticle() {
  return <article className="help-article">
    <h1>AI Library Assistant</h1>
    <p>The assistant lives in <b>Music Library → AI Assistant</b>. It finds gaps in your metadata, proposes fixes for you to review, answers plain-English searches and helps plan crates. <b>It suggests; you decide.</b> Nothing changes until you press Accept, and every accept can be undone.</p>
    <h2>Works offline</h2>
    <p>Out of the box the assistant uses local rules only: the tags already in your files, the audio analysis estimates and patterns in titles (for example “(Radio Edit)”). No network is used, and the Library Health, Review and Ask tabs all work without any AI provider.</p>
    <h2>The tabs</h2>
    <ul>
      <li><b>Overview</b> — Library Health. “Complete” means a track has genre, year and a DJ energy value. Each tile opens the matching track list.</li>
      <li><b>Analyse</b> — choose tracks (a crate, the current results, the whole library), fields and depth, then run a job. Jobs can be paused, resumed, cancelled and skipped, and they pick up after a restart.</li>
      <li><b>Review Suggestions</b> — filter by field, strength or source, accept, edit, reject or skip one at a time or in bulk. Decided items can be undone.</li>
      <li><b>Family Review</b> — suitability for family audiences is never suggested automatically. You approve each track yourself here.</li>
      <li><b>Ask AI</b> — type “high-energy 90s dance tracks missing a year”. You see exactly how it was understood as removable chips and can save the result as a Smart Crate.</li>
      <li><b>Smart Crate Assistant</b> — describe an event and tick the crates you want created.</li>
      <li><b>Settings</b> — provider, privacy, limits, learned preferences and data deletion.</li>
    </ul>
    <h2>Evidence strength</h2>
    <p>Each suggestion shows <b>strong, moderate, limited, conflicting</b> or <b>insufficient</b> evidence. These are plain-language categories, not probabilities. Year, familiarity, sing-along and content status are never rated higher than “limited” unless they come straight from your file’s own tags.</p>
    <h2>Your values are protected</h2>
    <p>Values you typed or verified are never overwritten by bulk actions. In <b>Improve</b> mode a suggestion over your value is flagged and needs an explicit “replace my value”. Rejected suggestions do not come back unless the evidence changes or you re-open them.</p>
    <h2>Using an AI provider (optional)</h2>
    <p>In Settings choose Anthropic or an OpenAI-compatible endpoint and paste a key. The key is stored by the app’s secure store, never shown again and never written to logs. Before the first request you see exactly what would be sent and must agree. <b>Audio, file paths, your notes and lyrics are never sent</b> — only title, artist, album, year, genre, BPM, key and energy, under anonymous ids. <b>Offline mode</b> blocks every network request. Providers may charge for use; set a track limit per job.</p>
    <h2>Tags</h2>
    <p>Suggested tags reuse your existing tags (case and punctuation are ignored). A genuinely new tag is only created when you accept it, and bulk accept skips those.</p>
  </article>;
}
