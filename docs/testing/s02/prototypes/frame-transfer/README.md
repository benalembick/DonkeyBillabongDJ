# S02-B0 detached-preview frame-transfer prototype (NOT part of the app or the build)

Two throwaway experiments. Nothing here is imported by `src/` or `electron/`, nothing is packaged (`package.json` `build.files` does not include `docs/`), and no production file was changed.

* `partB-main.cjs` + `producer.html` + `consumer.html` – a standalone Electron app (run with the repo's electron binary) that proves the **mechanism**: `createImageBitmap` -> web `MessagePort` obtained from `MessageChannelMain` -> a second renderer *process*, with latest-frame-only back-pressure (1 frame in flight, ack from the consumer), hidden-consumer suspension, consumer-close detection, reconnect and bitmap disposal. The producer draws a stand-in animation (no VDJ) so it can run without the DJ app.
* `partA-inject.mjs` – drives the **isolated** DJ build over CDP and, without changing any app file, taps the *real* VDJ canvas from a `requestAnimationFrame` callback registered after the app's own (so it runs in the same task right after the app has drawn, which `preserveDrawingBuffer:false` requires) and measures the read-back cost and the app's audio/frame health while capturing.

Run: `node_modules/electron/dist/electron.exe docs/testing/s02/prototypes/frame-transfer <out.json>` (part B) and `node partA-inject.mjs` from the scratchpad with the harness libs (part A).
