# Pixel lighting and animation

`PixelStudio` models a versioned 8×8 canvas and frame animations. Art supports draw/erase, fill, clear, undo/redo, flips, rotate, shifts, save and non-overwriting JSON import. Animations are capped at 256 frames and 20 fps with per-frame duration, brightness, transition metadata and optional musical beats.

Launchpad output reuses `LaunchpadPerformance` and its one MIDI connection. Dedicated ownership is explicit. Hybrid mode paints only allowed unassigned cells; controller actions remain authoritative, and diagnostics bypass decoration. Exit or stop restores normal feedback. Music-reactive presets read the existing `IntelligentLighting.analysis.frame`; no analyser is duplicated and no strobe preset exists.

