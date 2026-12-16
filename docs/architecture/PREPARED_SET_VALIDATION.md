# Prepared Set Validation and Execution

`PreparedSetValidation.ts` is the side-effect-free contract shared by Event Sets, AI Set Studio and final Auto DJ start. A report identifies event, stage, project, project revision, snapshot/version, restrictions, ordered references, availability, current eligibility, duration, must-play coverage, transition results, blockers and warnings.

Snapshot candidate membership is historical planning context. Current file availability and mandatory event eligibility always win. Membership-only changes warn; invalid/missing context, files, sources or mandatory eligibility block. An unusable saved transition warns when the existing safe Auto DJ fallback is available.

The confirmation fingerprint prevents stale reports authorising playback. Final start recomputes the report and returns the changed report rather than starting if its fingerprint differs. Only a non-blocked current report can produce an immutable `PreparedStageExecutionPlan`.

Auto DJ is the sole execution owner. It copies the ordered references, project/event/snapshot identities and prepared-transition definitions at start. The queue is locked for the run. It rechecks event/stage/source context and track eligibility at every load boundary and before a preloaded transition. Project, snapshot and Transition Lab edits do not mutate the running copy.

Recovery uses existing Auto DJ semantics: pause/resume, skip, stop/restart and manual deck intervention. Manual intervention can mark execution diverged but never edits the project. An audible track is never cut merely because metadata changed; the operator gets a warning and future automated use is blocked. Completion retains context and never advances stages or lighting.
