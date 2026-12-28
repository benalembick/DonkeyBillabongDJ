# S02-B0 – macOS notarisation investigation and release-workflow hardening proposal (read-only)

Date: 2026-12-28. Builds on `S02_MACOS_RELEASE_INVESTIGATION.md` (retained unchanged). Method: public GitHub REST API (unauthenticated GET only), the repository's `.github/workflows/release.yml`, `package.json` build configuration and the installed electron-builder source. **Nothing was changed, re-run, downloaded-and-executed, signed or published.** No credentials were read or exposed (repository secrets are not visible to an unauthenticated client and were not requested).

## 1. Published assets for v0.1.79 (verified again today)
Release `v0.1.79`: not draft, not pre-release, published 2026-12-28 11:54:21 UTC. Assets (state `uploaded`, last updated 12:20 UTC after the second macOS attempt):

| Asset | Size | SHA-256 (GitHub `digest`) |
|---|---|---|
| DonkeyBillabongDJ-Setup.exe | 187.5 MiB | 96120ded090b256021688e0a9f95afaa2bd166714f5470ffbd49163df54a981b |
| DonkeyBillabongDJ-Setup.exe.blockmap | 0.2 MiB | d9b4b66c… |
| DonkeyBillabongDJ-macOS.dmg | 313.5 MiB (328,701,876 bytes, matches `latest-mac.yml`) | d4fbfa48599d28621b9172460ecbc7c5d4a908c9fa67bdc0234f3a1cb10e569a |
| DonkeyBillabongDJ-macOS.dmg.blockmap | 0.3 MiB | da54ad77… |
| latest.yml | – | e170400d… |
| latest-mac.yml | – | c2fd8d93… (references the .dmg, version 0.1.79, size above) |

Complete: Windows installer, macOS installer, both update manifests and both blockmaps. (The .dmg has been downloaded once; I did not download it.)

## 2. Signing and notarisation – what the evidence says
| Question | Evidence | Status |
|---|---|---|
| Is the macOS app signed? | The workflow's "Verify macOS code signature" step (`codesign --verify --deep --strict` + audio-input entitlement check) passed in attempt 2. | **Signed** (valid signature). Identity type not visible. |
| Developer-ID or ad-hoc? | Workflow signs ad-hoc (`-c.mac.identity=-`) whenever `CSC_LINK` is empty. Whether the repository has the secrets cannot be seen without access. | **Unknown** (likely ad-hoc: the release body text says *not notarised yet* and tells users to right-click → Open). |
| Is it notarised? | `package.json` has **no** `mac.notarize` block; electron-builder 26.15.3 notarises only when Apple credentials are present in the environment (`notarizeIfProvided`), and the workflow unsets `APPLE_*` variables whose secrets are empty. The published release notes (written by the workflow) explicitly state "not notarised yet". | **Not notarised, with high probability. Not independently proven** (job logs return 403; I cannot run `spctl`/`stapler` on this Windows host). |
| Is a ticket stapled? | No stapling step exists in the workflow (electron-builder staples only after a successful notarisation). | **No** (consistent with the above). |
| Hardened runtime / entitlements | `hardenedRuntime: true`, `build/entitlements.mac.plist` (audio-input verified by the workflow). | Configured; passes the workflow check. |

**Limitation:** a Windows host cannot run `codesign`, `spctl` or `stapler`, and inspecting a DMG without macOS tooling would not prove Gatekeeper behaviour. The conclusion above is from configuration + the workflow's own published statement, not from inspecting the installer.

### Manual verification procedure (user, on a Mac; read-only)
1. Download `DonkeyBillabongDJ-macOS.dmg` from the release; compare `shasum -a 256` with the table above.
2. `codesign -dv --verbose=4 /Volumes/<mounted>/DonkeyBillabongDJ.app` – look at `Authority=` (Developer ID Application … = real identity; `Signature=adhoc` = ad-hoc) and `flags=…(runtime)`.
3. `spctl -a -vv -t exec /Applications/DonkeyBillabongDJ.app` – `accepted source=Notarized Developer ID` means notarised; `rejected` is expected for ad-hoc.
4. `xcrun stapler validate /Applications/DonkeyBillabongDJ.app` – "The validate action worked!" means a ticket is stapled.
5. Open the app from a freshly downloaded DMG (quarantined) – note whether Gatekeeper blocks it or only needs right-click → Open.
6. `codesign --verify --deep --strict --verbose=2` on the app (same check the workflow runs).

## 3. Workflow review (`.github/workflows/release.yml`) – hardening proposal
Observed weaknesses, ordered by impact. **None changed; each needs separate approval.**

| # | Observation | Risk | Proposal |
|---|---|---|---|
| 1 | The `release` job runs `if: !cancelled()` and publishes **whatever** built (by design: "one platform never blocks the other"). On 0.1.79 the macOS job was cancelled, so a *published, "latest"* release existed for ~26 min (11:54→12:20) with no macOS asset; `latest-mac.yml` was (inferred from the upload timestamps) absent, so Mac users' auto-update would have found nothing/404. | Partial release visible to users | Create the release as **draft** in the first publish; a final `finalize` job (needs: build, `if: all assets present`) flips it to published and only then sets `make_latest`. Keep the "publish what built" behaviour as an explicit manual `workflow_dispatch` input. |
| 2 | No `timeout-minutes` on the build job (default 360). A queued/starved macOS runner (the run carried a "capacity constraints" annotation) sits idle for a long time. | Long hangs; unclear cancellation | `timeout-minutes: 45` on `build`; consider a `concurrency` group per tag with `cancel-in-progress: false` so a re-run does not cancel a healthy run. |
| 3 | No retry/re-run automation. Attempt 2 (manual) succeeded in 7 min. | Operator toil | Optional: a scheduled/`workflow_run` watcher that re-runs failed *cancelled* jobs once. Not recommended before items 1–2. |
| 4 | No asset-completeness gate. | A release could miss an installer, manifest or blockmap silently (`fail_on_unmatched_files: false`). | `finalize` job asserts the exact set: `Setup.exe`, `Setup.exe.blockmap`, `macOS.dmg`, `macOS.dmg.blockmap`, `latest.yml`, `latest-mac.yml`; checks `latest*.yml` version == tag; checks sizes vs manifest. Fail the release otherwise. |
| 5 | Signing is ad-hoc/none unless secrets exist; the workflow cannot tell the user which happened except by log text. | Silent downgrade of signing | Add an explicit "signing mode" step that writes `Developer-ID|ad-hoc` and `notarised|not notarised` to the job summary, and (if Developer-ID secrets are expected) fail when they are missing. |
| 6 | "Verify macOS code signature" proves validity only. | Notarisation never checked | When Developer-ID + Apple credentials are configured: add `xcrun stapler validate` and `spctl -a -vv -t install` on the DMG as hard gates; keep the current verify as the ad-hoc-mode gate. |
| 7 | `actions/upload-artifact@v4` / `download-artifact@v4` target Node 20 (deprecation annotation). | Future breakage | Bump to the Node-24 majors in a low-risk change. |
| 8 | Test job runs the full suite on both OS runners. | Load-sensitive perf tests could fail only on the runner (known: events perf, stem-mix) and block a release | Keep the thresholds; consider running `tests/perf` in a separate non-blocking job on a pinned runner class. **Do not loosen thresholds.** |
| 9 | Job logs are not readable without repository access (403); only annotations surface. | Hard to diagnose | Keep the existing `::error` annotation step; add `$GITHUB_STEP_SUMMARY` output (signing mode, asset table, checksums). |

Recommended order if approved: **#1 + #4 + #2** (one small change set), then #5/#6 once the owner decides whether to obtain a Developer ID and notarise, then #7.

## 4. Decision requested at CP1.5
* Approve workflow hardening (#1/#2/#4 first) – yes/no.
* Decide whether to pursue Developer-ID signing + notarisation (needs an Apple Developer account and repository secrets; the owner must supply and store them – I will not handle credentials).
