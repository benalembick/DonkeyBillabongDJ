/** Lets the header badge open the Screen Wall tab, whether or not the (lazy) Mapping workspace is mounted yet. */
export const OPEN_WALL_EVENT = "dbdj:screenwall:open";
let asked = false;
export function askForScreenWall(): void { asked = true; window.dispatchEvent(new Event(OPEN_WALL_EVENT)); }
export function takeScreenWallRequest(): boolean { const was = asked; asked = false; return was; }
