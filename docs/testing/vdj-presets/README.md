# Real renderer screenshots (VD1C)

Each PNG is a frame of the real engine rendered by the real WebGL2 renderer in Chromium (1920×1080 canvas, representative synthetic audio,
the engine default safety profile), produced by `npm run test:vdj-chromium -- presets --shots=docs/testing/vdj-presets`.
They are not mock-ups. One PNG per variation: `factory.<preset>.<variation>.png`. `perf-table.md` holds every preset × quality cell.
