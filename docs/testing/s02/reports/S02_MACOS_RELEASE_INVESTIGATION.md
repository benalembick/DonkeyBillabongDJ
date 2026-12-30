# S02 – macOS release investigation (v0.1.79) – read-only

Date: 2026-12-28. Method: public GitHub REST API (read-only, no authentication, nothing re-run, no workflow/secret/tag/release changed). Job *logs* returned 403 (need repository access), so conclusions come from job/step/attempt metadata, annotations and the workflow file.

## Result: the cancellation was real but is **already recovered**. My S02-0 statement ("macOS build cancelled, release job in progress") described attempt 1 at the moment I looked and is now out of date.

Run `52287109285` ("Release desktop app", tag `v0.1.79`, commit 6acecdb), conclusion **success**, **2 attempts**:

| Attempt | Job | Created → started → completed (UTC) | Result |
|---|---|---|---|
| 1 | build (windows) | 11:38:41 → 11:38:43 → 11:47:26 | success |
| 1 | build (macos) | 11:38:42 → 11:38:42 → **11:53:43** | **cancelled** (≈15 min after creation) |
| 1 | release | 11:53:43 → 11:53:50 → 11:54:23 | success (published whatever had built: the Windows installer; this is the workflow's designed "one platform never blocks the other") |
| 2 | build (macos) | 12:12:52 → 12:12:56 → 12:19:47 | **success** (all steps: npm ci, Test, build, Build installer, **Verify macOS code signature**, upload) |
| 2 | build (windows) | reused from attempt 1 | success |
| 2 | release | 12:19:47 → 12:19:55 → 12:20:31 | **success** (softprops/action-gh-release updated the release) |

Published release `v0.1.79` (not a draft, not a pre-release, created 11:38:17, published 11:54:21): assets present and updated at 12:20 – `DonkeyBillabongDJ-Setup.exe` (196.6 MB) + `.blockmap`, `DonkeyBillabongDJ-macOS.dmg` (328.7 MB) + `.blockmap`, `latest.yml`, `latest-mac.yml`. So **both installers are published**. Download count 0 at the time of checking (nobody has downloaded them yet).

## Cancellation cause (what is established and what is not)
* **Established from the API:** the macOS job in attempt 1 had no step data (it never reached "Set up job" steps with results) and ended `cancelled` at 11:53:43 – the same second the release job began, i.e. the run finished attempt 1 without it. The annotation on the run says: *"Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times."*
* **Not established:** who or what cancelled it (GitHub's queue handling, a timeout, or a manual cancel), and who started attempt 2 (it was not me; I have not triggered any workflow). The log would say; it needs repository access.
* **Most likely** (inference, not proof): the macOS runner was queued behind the capacity constraint and the attempt was cancelled; a re-run later succeeded in 7 minutes.

## Other findings
* The release job condition `!cancelled()` and `fail-fast: false` are why a half-built release was published at 11:54 and then completed by the re-run; users who downloaded between 11:54 and 12:20 would have seen no macOS asset.
* macOS signing: the workflow signs ad-hoc (`-c.mac.identity=-`) unless Developer-ID secrets (`CSC_LINK`, `APPLE_ID`, …) exist; I cannot see repository secrets. The "Verify macOS code signature" step passed, which proves the bundle is validly (ad-hoc or Developer-ID) signed and has the audio-input entitlement. **It does not prove notarisation**; whether the DMG opens without a Gatekeeper warning on a clean Mac is **unverified**.
* Annotation: `actions/upload-artifact@v4` targets Node 20 (deprecated; forced to Node 24). Not a failure; worth updating the action version at some point.
* The `main` push run (`52287086964`) also succeeded.

## Recommended recovery plan
Nothing is required for 0.1.79: both installers exist. Suggested follow-ups, each needing separate approval:
1. (Verification, no change) On a Mac: download the DMG from the release, open it, confirm launch and the Gatekeeper behaviour, and run `codesign -dv --verbose=4` / `spctl -a -vv` to see whether it is Developer-ID/notarised or ad-hoc.
2. (Workflow hardening, optional) Add a `timeout-minutes` and, if desired, an automatic re-run or an "assets complete" gate so the release is not marked published until both installers exist (e.g. create it as a draft and publish after both jobs finish).
3. (Maintenance, optional) Bump `actions/upload-artifact`/`download-artifact` to a Node 24 version.
4. If an exact cause matters: someone with repository access opens `https://github.com/benalembick/DonkeyBillabongDJ/actions/runs/52287109285/attempts/1`, then the macOS job, and reads the first lines of the log ("Waiting for a runner…", "The operation was canceled" and who cancelled it).

Manual steps if API access ever fails again: repository → Actions → "Release desktop app" → the v0.1.79 run → pick the attempt in the top-right selector → open each job and its Annotations panel.
