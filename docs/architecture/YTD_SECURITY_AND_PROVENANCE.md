# YTD security, eligibility and provenance

## Boundaries

Renderer (untrusted input source) → validated IPC → main process → child processes and network → staging → library. No command arguments cross IPC. No YTD channel is exposed to Distributed Desktop or the remote companion.

## Controls

| Threat | Control |
|---|---|
| Command injection | `spawn` with argument arrays, no shell; URL passed after `--` |
| Hostile configuration or plugins | `--ignore-config --no-plugin-dirs --no-exec`; private working directory; minimal environment |
| Unwanted sites, generic extractor | `--use-extractors` allowlist. Checked locally: an unlisted host is rejected with "No suitable extractor". Plus our own host check first |
| URL tricks | `https` only; no credentials, IP literals or unusual ports |
| SSRF and redirects | yt-dlp makes its own requests, so checking the first URL is not enough. Pass `--proxy` to a loopback proxy that resolves every host, rejects private, loopback and link-local addresses, and connects to the address it checked. Force the native downloader so FFmpeg does not fetch on its own. **To be proven in C1** |
| Path escape | own file names from sanitised metadata, `safeJoin`, plus `realpath` check against junctions and symlinks |
| Bad or partial files | size and duration limits; extension and container check; probe before rename; only renamed files are imported |
| Metadata injection | rendered as text only; no HTML; lengths capped |
| Thumbnails | fetched by the main process through the same proxy, type and size checked, then served locally |
| Secrets in logs | no cookies, netrc or account login at all; strip query strings from stored URLs and tool output |
| Runaway processes | timeouts, tree kill, kill on app exit, concurrency limit |
| Tampered tool | signature and hash check; managed folder; rollback |

Cookies and browser-profile import are deliberately not offered.

## Eligibility

Decided in the main process, per provider and per item, and checked again when the job runs. States: `open-licence`, `link-only`, and `needs-statement` only if decision D1 = B. DRM-protected, paywalled, private and sign-in-only content is always `link-only`. Unknown licence means `link-only`.

An open-licence field is what the uploader declared. The app shows it and records it; it does not certify it.

## Provenance

Stored per imported file: provider, source id, URL without query string, licence URL, any user statement with date, tool name and version, original and saved format. Existing user-edited metadata always wins over online metadata.
