export function AiSetStudioHelpArticle() {
  return <article className="help-article">
    <h1>AI Set Studio</h1>
    <p>AI Set Studio helps you prepare an ordered DJ set from music already in your library. It analyses locally, explains its recommendations, previews changes before applying them, and keeps playback under your control. Open it with <b>AI Set Studio</b> in the main navigation.</p>
    <div className="help-callout note"><b>Available now:</b> library intelligence, energy-curve Set Builder, explained recommendations, Next Move, Auto Fill, Auto Cue, Transition Lab, Blend Groups, event-stage snapshots, immutable Prepared Stage Set execution, full-event planning and editable lighting preparation. Full-event playback coordination, automatic stage advancement and adaptive queue changes are planned work, not current features.</div>

    <div className="help-cards">
      <div className="help-card"><b>Set Builder</b><span>Plan an energy journey, choose tracks, check every transition and hand the finished order to playlists or Auto DJ.</span></div>
      <div className="help-card"><b>Auto Cue</b><span>Generate reviewable hot-cue suggestions and mix regions from cached analysis.</span></div>
      <div className="help-card"><b>Transition Lab</b><span>Prepare and audition the exact tempo, crossfader, EQ and effect automation Auto DJ can perform.</span></div>
      <div className="help-card"><b>Blend Groups</b><span>Build reusable track pools and journeys for a style, mood, energy band or part of a performance.</span></div>
      <div className="help-card"><b>Library Intelligence</b><span>Derive set-planning features and keep your own energy, mood and genre overrides.</span></div>
    </div>

    <h2>Start with Library Intelligence</h2>
    <ol className="help-steps">
      <li>Open <b>Library Intelligence</b> and choose <b>Analyse Library</b>. Existing cached analysis is reused; audio is not decoded again when only set features need deriving.</li>
      <li>Watch per-track status, cancel when needed, resume a paused job after restarting the app, or retry failed tracks.</li>
      <li>In <b>Tracks &amp; overrides</b>, review energy, brightness, bass and vocal information. Add your own energy, moods, genre or sub-genre; your values remain separate and win over estimates.</li>
    </ol>
    <div className="help-callout note"><b>What analysis changes:</b> it adds cached analysis and set intelligence. It does not change the audio file, cues, beat grid or tags. Vocal information is available only after STEMS separation.</div>

    <h2>Resolved Track Intelligence</h2>
    <p>Your approved Music Library energy, genre and normalised mood/subgenre tags are used by Set Builder, Next Move and Auto Fill. Audio estimates remain separate. Older Set Studio overrides are labelled <b>legacy</b> and conflicts remain visible. New manual edits here save through Track Intelligence. Open <b>Library Intelligence → Legacy review</b> to compare Library, legacy and audio values and adopt a legacy value explicitly without deleting the original.</p>

    <h2>Build an Event stage</h2>
    <p>In Music Library → Event Sets choose <b>Build Stage in AI Set Studio</b>. The linked project opens with the stage duration, energy target and a versioned snapshot of eligible candidates. When sources or rules change, <b>Review changes…</b> shows old/proposed versions, source and membership changes, mandatory eligibility, missing files, planning targets and affected selected/locked/must-play tracks and transitions. Retain or explicitly refresh; neither choice silently resequences the project or overwrites prepared transitions.</p>

    <h2>Plan a complete multi-stage event</h2>
    <p>Open the event’s <b>Event Plan</b> tab to work across every stage in one place. Set sequential or explicit start times, mark timing fixed or flexible, see gaps and overlaps, compare the scheduled total with the event target, and edit an event-wide 1–10 energy curve. A stage can inherit the curve or keep an explicit override.</p>
    <p>The allocation table brings together tracks already selected, locked or placed in linked Set Studio projects. Filter by stage, preparation state, energy, title, artist or genre; review missing/ineligible/stale items and cross-stage duplicates; and authorise a deliberate repeat with a recorded exception. The dashboard shows candidate coverage, linked-project validation and prepared duration without redistributing or resequencing anything.</p>
    <p><b>Generate validated draft</b> creates a versioned Event Execution Plan containing compact frozen copies of prepared stage orders, source revisions, schedule, energy objectives and constraints. Resolve blockers and explicitly acknowledge warnings before confirming. A confirmed plan is immutable and remains available in history when the event or projects change. In this phase it is planning evidence only: confirmation does not start Auto DJ, advance stages, load decks, arm lighting or alter the editable sources.</p>

    <h2>Create and shape a set</h2>
    <p><b>Create a Set</b> starts a four-step wizard. Choose a predefined energy curve, locked anchor tracks, or flexible groups; set the duration and energy range; then choose a curve such as Slow Burn, Peak &amp; Valley, Man in Hole, The Opener, The Closer or Freehand. The track estimate uses the real durations in your library and your transition overlap.</p>
    <ul className="help-list">
      <li><b>Energy Arc Map:</b> compare target and actual energy over cumulative time. Drag curve points, add or remove Freehand points, and zoom long sets.</li>
      <li><b>Timeline:</b> add, remove, reorder and replace slots; lock anchors; mark intentionally flexible slots; write notes; and use undo, redo and autosave.</li>
      <li><b>Recommendations:</b> select a slot to rank library tracks by both neighbours, tempo, harmonic relation, target energy, genre, mood, structure and duration. Missing information lowers confidence instead of pretending to be a match.</li>
      <li><b>Next Move:</b> steer suggestions with Lift the Floor, Keep the Groove, Cool It Down, Build Tension, Go Darker/Brighter, More/Less Vocals, Peak Time or Surprise Me. Use Rules for hard BPM, energy, key, harmonic and tempo-jump limits.</li>
      <li><b>Auto Fill Empty Slots:</b> optimise the whole sequence while retaining placed tracks and anchors, avoiding duplicate audio and respecting the planned duration. Review the proposal before applying it.</li>
      <li><b>Transition checks:</b> click the green, amber or red badge between tracks to inspect score, BPM change, key relation, energy change and the main warning. These checks are advice, not an automatic mix.</li>
    </ul>

    <h2>Improve an existing order</h2>
    <p><b>Improve a Set</b> imports a playlist or saved set into a new working copy. It plots the real energy curve, lists weak transitions, suggests replacements, and can preview a resequence of unlocked tracks with before/after transition statistics. The source playlist is not rewritten unless you explicitly choose <b>Update original</b> and confirm.</p>

    <h2>Auto Cue</h2>
    <p>Choose an analysed track to generate staged suggestions for intros, first beat and phrase, vocal entry, builds, breakdowns, drops, outro and final mix-out, plus suggested mix-in and mix-out regions. Unavailable suggestions explain what is missing. Review, rename, move, audition, accept or reject each cue; nothing is put on a hot-cue pad until you accept it.</p>
    <ul className="help-list">
      <li><b>Recommended layout</b> plans the eight pads, keeps your own pads, combines cues at the same moment and explains replacements or omissions before applying.</li>
      <li><b>Accept All</b> prioritises the most useful moments and can replace older auto-suggested pads only after confirmation.</li>
      <li><b>Restore original pads</b> restores the saved pad bank while preserving pads you changed afterward.</li>
      <li>Bar and phrase cues assume 4/4 and need a trusted beat grid. Use <b>Fix grid…</b> when shown. Vocal Entry needs STEMS separation.</li>
    </ul>

    <h2>Transition Lab and Auto DJ</h2>
    <p>Open Transition Lab from a transition badge, a track menu, the Auto DJ queue, or its pair picker. Drag the two waveforms to choose mix-out and mix-in points and change the transition length. Set tempo behavior (Off, Beat, Beat + Phrase or Manual), key lock, crossfader automation, cut-only high/mid/low EQ curves and Echo Out. Built-in and user presets speed up common blends, and Compare lets you audition alternatives.</p>
    <p><b>Play Preview</b> uses the real deck and mixer engine. If a deck or Auto DJ is active, the Lab asks before taking over; it snapshots and restores the mixer, deck, key-lock and FX state when stopped. Save the result for the set pair or as a set-independent track-pair transition. Earlier versions remain restorable.</p>
    <p>When Auto DJ plays a playlist created from the set and <b>Prepared transitions</b> is enabled, it validates and performs the saved timing, crossfader, EQ and echo automation. If the transition cannot safely fit the loaded tracks or tempo range, Auto DJ falls back to its normal transition.</p>
    <h2>Validate and start a prepared event stage</h2>
    <ol><li>Complete the ordered sequence and prepare any pair-specific transitions.</li><li>Choose <b>Start Prepared Stage Set…</b>.</li><li>Review current file availability, event eligibility, duration, must-play coverage, transition readiness, blockers and warnings.</li><li>Acknowledge warnings where appropriate, then press <b>Start Prepared Stage Set</b>. The final click revalidates again and is the only step that starts audio.</li></ol>
    <p>The running plan is an immutable copy. Project edits, Smart Crate updates, snapshot refreshes, requests and recommendations cannot rewrite its queue. Current restrictions are checked again before every automated load and transition. An ineligible upcoming or preloaded track pauses automation with a reason; an audible track produces an immediate warning without an abrupt cut. Stop, pause/resume and manual recovery remain the existing Auto DJ controls. Completion never advances an event stage or starts lighting.</p>

    <h2>Blend Groups and journeys</h2>
    <p>A Blend Group is a reusable pool, not necessarily a fixed playlist. Define energy and BPM ranges, keys, genres, sub-genres, moods, vocal preference and flexible, ordered or suggested ordering. Add anchors, lock membership, inspect statistics and pair compatibility, or ask for similar, bridging, forgotten and higher/lower-energy tracks. Suggestions use the same explained scorer as Set Builder.</p>
    <p>Arrange groups into a <b>Journey</b>, preview its energy path and bridges, then create a set with one section per group. In Set Builder, linked sections can be collapsed, restricted to that group and Auto Filled independently.</p>

    <h2>Lighting preparation</h2>
    <p>In a set, expand <b>Lighting Preparation</b> to generate editable Show Studio lighting from track order, energy, sections and lighting preferences. Choose one or more generation modes, preview the per-track shows and transition choices, then save. Existing set lighting is never silently replaced. Readiness reports audio, lighting and hardware separately, and a lighting gap never prevents a track from playing. Lighting preparation never arms output.</p>

    <h2>Save, audition and hand off</h2>
    <table className="help-table"><tbody>
      <tr><td>Preview / Deck A / Deck B</td><td>Hear a track privately when 4-channel headphone routing is available, or load it to a deck. Without headphone routing, audition uses a safe free-deck fallback and will not interrupt a live mix.</td></tr>
      <tr><td>Queue next</td><td>Add the selected track to the Auto DJ queue.</td></tr>
      <tr><td>Load into playlist</td><td>Create a new playlist in the set order; it never silently overwrites one.</td></tr>
      <tr><td>Open in Auto DJ</td><td>Standalone sets use the normal playlist workflow. Event-linked sets use <b>Start Prepared Stage Set…</b> with current validation and explicit confirmation.</td></tr>
      <tr><td>Save as new version</td><td>Keep the current set and continue in a versioned copy.</td></tr>
      <tr><td>M3U8 export</td><td>Export order, duration, title and local file path. Cues, beat grids and analysis are not included.</td></tr>
      <tr><td>DonkeyBillabong set file</td><td>Export or import the full set document, including curve, slots, anchors, notes and rules.</td></tr>
    </tbody></table>

    <div className="help-callout warn"><b>Important limits:</b> recommendations and Auto Fill are deterministic planning aids, not guarantees. Mood is rule-based, vocals require STEMS, phrases assume 4/4, EQ automation is cut-only, and private preview requires 4-channel routing. Prepared Stage Set is a fixed validated order, not adaptive queue steering. Durable performance analytics, controller changes and third-party DJ-library adapters are not part of this phase.</div>
  </article>;
}
