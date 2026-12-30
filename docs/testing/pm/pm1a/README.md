# PM1a proof of concept (not part of the app or the build)

Report: `PM1A_ASSESSMENT.md`. Raw data: `results/`.

* `harness/`: standalone Electron app.
  `electron docs/testing/pm/pm1a/harness <gpu|bench|transport|multi|recovery|load|soak> <outDir> <tmpDir> <seconds> [video.mp4]`
* `audio/audio_matrix.mjs`: drives an **isolated copy** of the app (set `S02_ISO` to it) using `docs/testing/s02/scripts/cdp_lib.mjs`.
  `node audio_matrix.mjs <outDir> <tmpDir> [rounds] [seconds]`; needs `<tmpDir>/pm_tone_124.wav`. `PM_ONLY=A,D,H` runs a key-lock-on subset.

The isolated copy is the tracked and untracked source files, plus the few `docs/` files the source imports and `tests/fixtures`, built with `npm run build`.
