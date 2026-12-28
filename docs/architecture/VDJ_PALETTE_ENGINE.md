# VDJ Studio — Shared Palette Engine (V1.5A)

Source: `src/vdj/palette/palette.ts`. Tests: `tests/vdj-presets.test.ts` ("palette engine").

## Model
A palette is data: `id`, `name`, `version`, `owner` (`factory` | `user`), optional `parent`, 2–8 `stops` (`pos` 0..1, `color` `#rrggbb`),
`primary`, `secondary`, `accent`, `background`, optional `progression` (0..0.5, how far the colour position may drift with audio/time).
Factory palettes are frozen and cannot be edited; a user palette is a copy (`createCustomPalette`) with `owner: "user"` and `parent` set.
At most **16** custom palettes (`MAX_CUSTOM_PALETTES`), names ≤ 32 characters. No gradient-designer features.

## Factory palettes (12)
Neon, Rainbow, Ocean, Fire, Sunset, Pastel, Monochrome, Gold, Purple & Pink, Christmas, Cool Blue, DonkeyBillabong.
*DonkeyBillabong* is derived from the application's deck/accent tokens (`#38A4FF`, `#B38AFF`, `#48D69A`, `#FF7956`); no formal brand
guide exists, so this is an interpretation, listed as an outstanding decision for you.

## Colour space (documented, single place)
* Palettes are stored and edited as **sRGB hex**.
* Interpolation (gradient sampling, crossfade) is done in **linear light** (`srgbToLinear` with the IEC 61966-2-1 transfer function).
* The shader receives 8 evenly spaced LINEAR stops (`paletteUniform`) and the background in linear light, and re-encodes to sRGB **once** at
  output (`enc()` in `shaders.ts`).
* Simplification: the Particle Galaxy's additive point blending happens in display (encoded) space, because WebGL blending operates on the
  framebuffer values. This only affects how overlapping particles sum; it is documented rather than hidden.

## Transitions
`PaletteTransition` always crossfades (smoothstep) and never faster than **1 s** (`MIN_PALETTE_TRANSITION_S`); default 1.5 s. A change
requested mid-fade starts from the current blended colours. Only the very first palette of a freshly selected preset is applied immediately,
because there is nothing to fade from. Palette changes therefore cannot cause hard luminance steps.

## Safety interaction
Palettes cannot change any safety limit. Colour only reaches the screen through the same brightness cap (`safety.brightness × safety.intensity`,
applied once as `uBright`) as everything else. The safety assessment (VDJ_FACTORY_PRESET_ASSESSMENT.md) includes every factory palette,
including high-contrast ones (Christmas, Rainbow) and red-heavy ones (Fire, Christmas), against the red-flash check.
