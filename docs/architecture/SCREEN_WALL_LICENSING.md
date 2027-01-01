# Screen Wall: licensing

Not legal advice. Figures and licences as fetched or read on 2026-12-31.

| Component | Licence | Position |
|---|---|---|
| Original Junkyard Jumbotron | AGPL-3.0-or-later | **Do not use, copy or port.** Its network clause would reach this app's users |
| jyjt.video | none found | Treat as proprietary; no code, assets, design or internal endpoints |
| `ws`, `qrcode-generator`, `bonjour-service`, Electron, three | MIT | Already shipped |
| `zxing-wasm` (zxing-cpp) | MIT wrapper, Apache-2.0 core | Acceptable; add notices |
| OpenCV / `@techstark/opencv-js` | Apache-2.0 | Acceptable; add notices |
| `js-aruco2` | npm: MIT; LICENSE.txt also includes BSD and LGPL v3 text | Do not adopt without checking which code ships |
| `jsQR` | Apache-2.0 | Not suitable (one code per image) |

* The feature is to be designed independently, with its own name, interface and assets. "Junkyard Jumbotron" is not used in the product.
* The idea of calibrating screens from a photo is prior art. No patent search was done.
* The project is `UNLICENSED` (proprietary) and the bundled FFmpeg is a GPL build; that existing question is separate and still open.
