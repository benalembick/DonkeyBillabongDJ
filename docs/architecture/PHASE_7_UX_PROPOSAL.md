# Phase 7 UX and workflow proposal

Status: proposed; no Phase 7 screens are implemented

## Navigation principle

Keep advanced event preparation inside **Music Library → Event Sets**. Keep detailed sequence/cue/transition work in **AI Set Studio**. Extend the existing **Live** browser for the compact execution dashboard. Do not add another top-level module that duplicates those jobs.

## Planning journey

1. Create/select event and define audience, restrictions, stages and candidate sources.
2. Open **Event plan** to see schedule, energy line, coverage and conflicts across all stages.
3. Generate snapshots, then request an allocation proposal. Results show hard exclusions separately from ranked preferences and missing evidence.
4. Review a stage card and open its linked Set Studio project for curve, order, cues, transitions and Blend Groups.
5. Return to Event Sets for aggregate readiness. Confirming creates a frozen plan; it does not start playback.
6. In Live, explicitly start/resume a confirmed stage. At its end, review the hand-off and start the next stage.
7. End the event, review actual timing and export/retain the plan. Durable analytics are Phase 8.

## Proposed layouts

```text
EVENT PLAN
┌ Event / date / mode / plan revision ───── [Refresh] [Validate] [Confirm] ┐
│ Timeline + event energy curve + current schedule variance                │
├ Stages ────────────────────────────────┬ Inspector ──────────────────────┤
│ 18:00 Arrival   Ready  45m  E 2→4      │ Sources / restrictions          │
│ 18:45 Dinner    Warn   60m  E 3→5      │ Coverage / must-play conflicts  │
│ 19:45 Dance     Block 120m  E 5→9      │ Allocation reasons + alternates │
│ 21:45 Finale    Draft  15m  E 8→10     │ [Open linked Set Studio]        │
└────────────────────────────────────────┴─────────────────────────────────┘
```

```text
LIVE EVENT
┌ Event · Prepared mode · running/paused/diverged ─────────────────────────┐
│ Stage 3 Dance  42:18 / 120:00   plan ± actual   [Pause] [Stop]           │
│ NOW track / committed transition  | NEXT track | NEXT STAGE              │
│ Warnings and recovery action      | requests / must-play reminders        │
│ [Extend 5m] [Shorten 5m] [Finish early] [Review hand-off]                │
└ Existing advisory Live recommendations and explanations below ───────────┘
```

## Modes and controls

- **Manual:** dashboard/timing only; DJ chooses and loads tracks.
- **Assisted:** advisory recommendations and recovery proposals; explicit action required.
- **Prepared Auto DJ:** immutable confirmed stage; existing pause/skip/stop/manual takeover.
- **Adaptive Auto DJ:** future-only proposal under visible policy; default is review-before-apply.

The mode is always visible. Switching to a more automated mode requires confirmation; switching down never stops audio. Stage advance defaults to a confirmation sheet showing current completion, next-stage blockers, first track/transition and schedule variance.

## Empty, stale and failure states

- Empty pool: show which sources/rules yielded zero and provide navigation to edit them.
- Missing analysis: show reduced evidence and a cancellable analysis action; never invent a score.
- Stale snapshot/project: compare membership, eligibility and planning changes; Retain or Refresh.
- Persistence failure: retain the reviewed draft, show retry/export, and do not label it confirmed.
- Interrupted planning: retain last good result, label it with revisions, offer Resume/Restart.
- Running-plan source edit: show “saved source changed; running plan protected” with no mutation action.

Accessibility: keyboard-operable stage list and dialogs, text/status in addition to colour, stable focus after refresh, screen-reader announcement for blockers and execution changes, and reduced-motion support for the live timeline.

