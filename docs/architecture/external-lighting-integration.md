# External lighting integration and ownership

L6 retains existing Art-Net input/output, sACN output, USB DMX and MIDI actions. An explicit external-input gate controls allowed universes, fixture groups, timeout and loss behaviour before Art-Net reaches the existing input layer. Disabling it releases that layer. External input cannot arm output or clear blackout; downstream output limits, flash guard and blackout still apply.

OSC and new protocols were not added without a demonstrated requirement. No unauthenticated public control server was introduced.

Per-output advance remains shared. The logical engine produces one state per tick. Independent advance requires evaluating future semantic state per output plus safety-aware queue invalidation—a material redesign documented for review rather than a duplicate engine.

