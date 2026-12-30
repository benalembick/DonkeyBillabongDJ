/**
 * Holds the VDJ Program engine open for Projection Mapping, so leaving the workspace no longer stops it. It reuses the engine's own
 * retain mechanism: nothing is started here, and releasing it lets the engine close as usual if nothing else needs it.
 */
let release: (() => void) | null = null;
export const programHeld = (): boolean => release !== null;
export function holdProgram(studio: { retain(id: string): () => void }): void { release ??= studio.retain("projection-mapping"); }
export function releaseProgram(): void { release?.(); release = null; }
