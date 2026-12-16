# Phase 7 decision register

Status: recommendations approved for Phase 7B and implemented in 0.1.59; later-package implementation still requires its package gate.

| ID | Decision required | Options and trade-offs | Recommendation and reason | Impact of delay |
|---|---|---|---|---|
| D7-01 | Frozen full-event representation | References only: small but can drift. Compact copies: immutable and recoverable but larger. Full duplicated documents: self-contained but creates competing ownership. | **Implemented:** compact `PreparedStageExecutionPlan` copies plus source IDs/revisions. | Coordinator consumption remains 7D. |
| D7-02 | Stage advancement default | Automatic is seamless but risky. Manual is safest but adds a click. Timed grace combines both but is more complex. | **Recorded in 7B plans:** manual confirmation; no advancement connection yet. | Live state machine remains 7D. |
| D7-03 | Event-wide optimisation apply model | Direct mutation is fast but surprising. Proposal/apply is reviewable. Copy-only is safest but cumbersome. | Preview/apply with undo; never replace locks or transitions silently. | Blocks 7C workflow and acceptance criteria. |
| D7-04 | Cross-stage duplicate policy | Always forbid; allow; or configurable by role/stage. | **Implemented foundation:** default forbid by stable reference with explicit, reasoned repeat exceptions. Content-identity expansion belongs with 7C optimisation. | 7C extends matching/explanations. |
| D7-05 | Adaptive authority | Advisory only; bounded pre-authorisation; fully autonomous. | Advisory default, bounded future-only policy opt-in. Fully autonomous is not recommended without Phase 8 evidence. | Blocks 7E; does not block 7B–7D. |
| D7-06 | Planning compute model | Renderer simplicity; transient worker; persistent compact worker index. | **Implemented:** persistent compact worker index, mirrored recovery copy, deltas, cancellation and superseded-result rejection. | Later planners consume it. |
| D7-07 | Recovery after restart | Auto-resume; discard; restore paused with revalidation. | Restore paused and require explicit recovery/resume. Avoids surprise audio and preserves context. | Blocks durable execution acceptance. |
| D7-08 | Performance-event persistence | Existing Live KV; append-only SQLite stream; external telemetry. | Local append-only versioned stream, off the audio path. Retention/privacy approval in Phase 8; no external telemetry by default. | Blocks Phase 8 schema, not basic planning. |
| D7-09 | Energy inheritance | Only stage targets; event curve overrides stages; event curve supplies defaults with per-stage customisation. | **Implemented:** event curve supplies inherited defaults; explicit stage overrides remain visible. | — |
| D7-10 | Hardware/lighting command path | Coordinator calls devices directly; command/event adapters; defer all seams. | Typed lifecycle events consumed through existing registries/integration; never direct calls. | Early contract delay is manageable; direct coupling would create rework. |

Approving the recommendations authorises design direction, not implementation beyond the separately approved Phase 7 package.

