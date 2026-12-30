/**
 * Lighting navigation (LUX-02): the ten workspaces, their secondary views and the aliases that keep every
 * pre-redesign tab id working (saved preference and `dbdj:lighting-tab` jump events). Pure data, no React.
 */
export type Workspace = "overview" | "live" | "stage" | "studio" | "dj" | "pixel" | "laser" | "desk" | "fixtures" | "academy";

export interface LightingTarget {
  ws: Workspace;
  /** Secondary view; "" for workspaces without a secondary bar. */
  sub: string;
}

export const WORKSPACES: [Workspace, string][] = [
  ["overview", "Overview"],
  ["live", "Live Performance"],
  ["stage", "Virtual Stage"],
  ["studio", "Show Studio"],
  ["dj", "DJ Integration"],
  ["pixel", "Pixel Studio"],
  ["laser", "Laser Studio"],
  ["desk", "DMX Desk"],
  ["fixtures", "Fixtures & Patch"],
  ["academy", "Academy"],
];

export const SUBVIEWS: Partial<Record<Workspace, [string, string][]>> = {
  live: [["console", "Console"], ["sound", "Sound to Light"], ["looks", "Looks"], ["effects", "Effects"], ["heads", "Moving Heads"], ["params", "Parameters"], ["music", "Music Reactive"], ["mappings", "Mappings"], ["director", "Director"]],
  dj: [["integration", "Integration"], ["recording", "Rehearsal & Recording"]],
  fixtures: [["patch", "Patch"], ["profiles", "Profiles"], ["diagnostics", "Diagnostics"]],
};

/** Tab ids used before the redesign. */
const ALIASES: Record<string, LightingTarget> = {
  console: { ws: "live", sub: "console" },
  performance: { ws: "live", sub: "looks" },
  review: { ws: "dj", sub: "recording" },
  io: { ws: "fixtures", sub: "patch" },
  fixtures: { ws: "fixtures", sub: "patch" },
};

export const NAV_KEY = "dbdj.ui.lightingNav";
/** Read once when there is no new preference; never written, so an older build still finds its own tab. */
export const LEGACY_NAV_KEY = "dbdj.ui.lightingTab";

/** Resolve "ws", "ws/sub" or an old tab id; null when unknown. */
export function resolveTarget(id: string | null | undefined): LightingTarget | null {
  if (!id) return null;
  if (ALIASES[id]) return { ...ALIASES[id] };
  const [ws, sub] = id.split("/");
  if (!WORKSPACES.some(([w]) => w === ws)) return null;
  const views = SUBVIEWS[ws as Workspace];
  return { ws: ws as Workspace, sub: views ? (views.find(([s]) => s === sub) ?? views[0])[0] : "" };
}

/** Views that are now sections of the Patch page: the id still opens Patch, scrolled to the section. */
export type PatchSection = "groups" | "calibration" | "io";
export function patchSection(id: string | null | undefined): PatchSection | null {
  const s = id === "io" ? "io" : id?.startsWith("fixtures/") ? id.slice("fixtures/".length) : null;
  return s === "groups" || s === "calibration" || s === "io" ? s : null;
}

export const targetId = (t: LightingTarget): string => (t.sub ? `${t.ws}/${t.sub}` : t.ws);

/** The Help guide for a view (Tools → Help → Lighting). */
const HELP: Record<string, string> = {
  overview: "lighting-console",
  "live/console": "lighting-console",
  "live/looks": "lighting-performance",
  "live/effects": "lighting-performance",
  "live/heads": "lighting-performance",
  "live/params": "lighting-performance",
  "live/music": "lighting-performance",
  "live/mappings": "lighting-performance",
  "live/director": "lighting-performance",
  "live/sound": "lighting-console",
  stage: "virtual-stage",
  studio: "lighting-show-studio",
  "dj/integration": "lighting-dj-integration",
  "dj/recording": "lighting-creative",
  pixel: "lighting-creative",
  laser: "laser-getting-started",
  desk: "lighting-fixtures-io",
  "fixtures/patch": "lighting-fixtures-io",
  "fixtures/profiles": "lighting-fixtures-io",
  "fixtures/diagnostics": "lighting-fixtures-io",
  academy: "lighting-creative",
};
export const helpFor = (t: LightingTarget): string => HELP[targetId(t)];
