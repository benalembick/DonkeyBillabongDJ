# Prepared Event Stage Workflow

This is the end-to-end workflow from event planning to controlled Auto DJ playback.

1. In **Music Library → Event Sets**, create an event and define its stages, pools, energy journey and mandatory restrictions.
2. Check **Readiness**. Candidate Pool describes available eligible music; Prepared Sequence and Execution Validation describe the optional Set Studio path. Manual performance does not require a prepared project.
3. Choose **Build Stage in AI Set Studio**. Opening or activating an event never starts audio.
4. Build the order, review transition checks, add cues and prepare pair-specific transitions where useful.
5. If the event changes, open **Review changes…**. Inspect old and proposed versions, candidate changes, current mandatory eligibility, missing files, duration/energy changes and affected prepared work. Retain or explicitly refresh the snapshot.
6. Choose **Start Prepared Stage Set…**. Validation checks the linked event/stage, snapshot freshness, current files and restrictions, ordered tracks, must-play coverage, duration, prepared-transition usability and Auto DJ state.
7. Resolve blockers. Review and acknowledge warnings. Opening validation still does not start audio.
8. Press the final **Start Prepared Stage Set** button. The app validates again; if anything changed, the updated report is shown and warning acknowledgement is reset.
9. Auto DJ runs the frozen order on decks A/B. The queue remains locked. Project edits, requests, recommendations, pool refreshes and Transition Lab edits cannot rewrite the active plan. Current event/stage/source validity, file availability and track eligibility are checked at load boundaries.
10. Use existing Pause, Resume, Skip, Stop and manual deck controls for recovery. A blocked upcoming track pauses before it becomes audible. A current audible track that becomes ineligible produces a warning instead of an abrupt cut. Completion does not advance the event stage or arm lighting.

The Live Performance Browser shows project, execution status, position, tracks/time remaining, prepared and target durations, and any warning. Its recommendations remain advisory while the prepared queue is locked.

## Preparing the complete event before stage playback

Use **Event Sets → Event Plan** after preparing individual stages. Review stage timing, gaps/overlaps, the inherited event energy curve, cross-stage allocations and per-stage validation. Generate a validated Event Execution Plan draft, resolve blockers, acknowledge warnings and confirm it to preserve a compact immutable reference version for the event.

That confirmed full-event plan is not consumed by Auto DJ in Phase 7B. It does not replace steps 6–10 above, and it cannot start or advance a stage. It exists so the complete schedule, objectives, constraints and prepared stage identities can be reviewed and versioned safely before later execution-coordination work.
