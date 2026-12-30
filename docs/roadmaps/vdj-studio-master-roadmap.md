# VDJ Studio master roadmap — Revision 2.0 / 2.1 (repository record)

Updated: 2026-12-28 (S01 External Audience Output). Application version unchanged at 0.1.78 (nothing committed, tagged or released by S01).

## Provenance and honesty note

The sprint briefs refer to a master roadmap (Revision 2.0 / 2.1) containing **48 approved prioritised work packages** and a **V9 Integrated Visual and Lighting Shows** epic. **No such file existed in this repository** (searched `docs/` for roadmap, "Revision 2.1", sprint tables and technical-debt identifiers before this file was created), and the 48-row table could not be reconstructed from the repository. This file therefore:

* uses the requested column layout (`Ref. | Work package | Description | Priority | Sprint | Dependencies | Status`);
* records only packages whose existence and status the repository evidence supports;
* keeps the **V9 epic** as a future epic and the delivery sequence from Revision 2.0 (S02 onward not started);
* does **not** invent the other approved work packages. The owner should paste the original 48-row table into the "Approved work packages not recorded in this repository" section so the two can be merged.

Status vocabulary: **Accepted** (verified on the evidence listed), **Implemented** (built and automatically tested; named acceptance outstanding), **Partial**, **Not started**, **Deferred**.

## Approved priorities (Roadmap Revision 2.0, recorded 2026-12-28)

The waterfall approach is replaced by **incremental, feature-prioritised delivery**; the sequence below is **not mandatory** and priorities are reviewed after every sprint. All original requirements, references, implemented functionality and outstanding acceptance items are retained. CR5 audio/rendering stability continues alongside every increment.

| Priority | Work packages |
|---|---|
| **P1 – Immediate** | V2.1, V2.2, VD1F.1, V5.1, V4.3, V6.1, V6.2, V6.4, V7.1, CV4.1, CV4.2, CR5 |
| **P2 – High** | VD1F.2, V5.2, V4.1, V4.2, V4.4, V4.5, V6.3, V7.2, V7.3, VD1E.1 |
| **P3 – Medium** | VD1F.3, V5.3, V7.4, CV4.3, VD1E.2, CV3.1–CV3.4, CR6–CR7, CV2C |
| **P4 – Later** | V3, CV5, V8 |

(The original descriptions of these references are not in this repository; only their identifiers and priorities are recorded. No descriptions have been invented.)

## Proposed incremental delivery sequence

| Sprint | Scope | Status |
|---|---|---|
| S01 | External audience output (V2.1, V2.2, relevant CV2B.5 corrections and CR5 items) | **Implemented — stopped for review** |
| S02 | Mini DJ console | Not started |
| S03 | Launchpad visual control | Not started |
| S04 | Visual layers | Not started |
| S05 | Image and logo import with basic media library | Not started |
| S06 | Video playback and expanded media library | Not started |
| S07 | Continuous Visual Journey and Surprise Me | Not started |
| S08 | Automatic visual selection | Not started |
| S09+ | Prioritised remaining backlog | Not started |

An earlier S01 brief named S02 "Mini DJ Console", S03 "Launchpad visual performance" and S03A "Integrated Lighting" and a V9 "Integrated Visual and Lighting Shows" epic; Revision 2.0 supersedes that ordering. V9 is kept as a future epic (no work done). Nothing from S02 onward was started.

## Work packages evidenced in the repository

| Ref. | Work package | Description | Priority | Sprint | Dependencies | Status |
|---|---|---|---|---|---|---|
| V2.1 | External audience display | Independent fullscreen/windowed audience window on a chosen display; operator renderer authoritative; display selection, identify, Fit/Fill/Stretch, aspect, test patterns, persisted preferences, disconnect/reconnect handling | High | S01 | VD0 renderer contract, transport, blackout state | **Implemented** — automated tests + isolated production Electron run on a *simulated* second display (20-item checklist, see `docs/testing/VDJ_S01_AUDIENCE_OUTPUT_ACCEPTANCE.md`). **Not accepted:** no physical TV/projector/second-monitor or macOS test. |
| V2.2 | Audience output quality, blackout and recovery | Low/Standard/Enhanced/Automatic profiles, independent preview quality, audience-only blackout (latched), recovery after renderer loss, status and diagnostics UI | High | S01 | V2.1 | **Implemented** — same evidence limits as V2.1; Automatic profile verified in unit tests and short runs only. |
| CV2B.5 | Automatic musical sensitivity and calibration | Per-band calibrated analysis, response styles, automatic sensitivity, quiet-music handling | High | CV2B | shared analysis | **Implemented** (S01 corrected the quiet-music/Silence defect, WP7, and the legacy-preset feedback handling, WP6). Boost evidence re-run in S01: all 54 variations reassessed at revision 5; 53 previously passing profile cells now fail (Magnetic Universe fully locked) — owner decision and visual fixes needed. |
| CV2B.4 | Classic visualiser creative refinement | Liquid Light / Harmonic Ribbons refinement, controls and demos | Medium | CV2B | — | Implemented; further Liquid Light viscosity and Harmonic Ribbons starburst redesign are **explicitly out of scope** until requested. |
| CR5 | Performance and audio health (cinematic) | Adaptive quality, audio-health investigation | Medium | CR | — | **Partial** — S01 fixed an audience failsafe latch and a dual-compile underrun burst; underruns remain intermittent and unattributed (TD-026); adaptive-quality question open (TD-027). |
| V9 | Integrated Visual and Lighting Shows (epic) | Visuals and lighting driven as one show. Future-reuse hooks only: the S01 transport carries `RenderState` with a scene/session identity so additional outputs (layers, dual decks, media, Virtual Stage, V9 lighting, LED wall) can subscribe later. **Nothing for these was implemented.** | — | Later | S01–S03A | Not started |

### Approved work packages not recorded in this repository
(The original 48-row table is not in the repository. Paste it here; no rows have been invented.)

## Deferred acceptance requirements (preserved)

* Physical second monitor / TV / projector, mixed-DPI and macOS multi-display acceptance for S01.
* Real-hardware lighting/laser, Launchpad, DDJ-SB checks recorded in the other status memos remain outstanding and are unaffected by S01.
* Long-duration (endurance) audience-output soak: S01 ran short measurements only.
* Cinematic acceptance items already listed in `docs/VDJ_CINEMATIC_WORKSTREAM_PROGRESS.md`.

## Owner-requested items outside the Revision 2.0 list

| Ref. | Work package | Description | Priority | Sprint | Dependencies | Status |
|---|---|---|---|---|---|---|
| UX-1 | VDJ Controls tab tidy-up | Icon section headers with control counts, a sticky jump bar, better spacing and slider layout (label above, value right, muted max hint), remembered open/closed groups per visual, tag-style boost/disabled notices. UI only; keep existing test ids. Requested by the owner 2026-12-28. | Medium (unranked) | Directly after S01 (owner's instruction) | S01 complete | **Implemented (2026-12-28)** — icon section and group headers with control counts, sticky scrolling jump bar, label-above-slider layout, per-visual remembered open/closed groups, "no boost" tag; existing test ids/aria labels unchanged. Verified visually in an isolated production build on five visuals; not user-accepted yet |
