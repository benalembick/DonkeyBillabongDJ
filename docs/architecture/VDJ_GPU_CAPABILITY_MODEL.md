# VDJ Studio — GPU Capability Model (V1.2F)

`src/vdj/engine/gpuCaps.ts`. A classification is a **recommended quality ceiling**, never a performance promise.

| Class | Rule | Max level |
|---|---|---|
| unsupported | no WebGL2, or a software renderer (SwiftShader, llvmpipe, WARP, Microsoft Basic Render…) | minimal |
| basic | texture < 4096, viewport < 1920, or a measured 1080p shader frame > 10 ms | low |
| standard | hardware WebGL2 with adequate limits; **inferred** when not benchmarked, or measured 4–10 ms | standard |
| enhanced | measured 1080p shader frame ≤ 4 ms only | high |

An unmeasured GPU is never Enhanced; unknown renderers are not assumed fast. Each classification carries `basis: measured | inferred` and its reasons so the UI can show "why".

Probe (real Electron 44 on this machine): ANGLE Direct3D11, Intel(R) Graphics (0x00007D45); WebGL2 yes; max texture 16384; float render targets yes → **standard (inferred)**. Not tested: discrete GPUs, Apple silicon/Metal, low-end iGPUs, remote desktop / virtual GPUs. The benchmark mode (`mode=bench` in the scratch harness; productised in a later phase) supplies the measured figure.
