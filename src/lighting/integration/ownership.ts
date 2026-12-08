/**
 * Integrated performance ownership (L5 §32): one read-only, deterministic view of WHO is driving the
 * lighting right now, in precedence order. Nothing here decides ownership — each layer is resolved where
 * it always was (LightingPerformance overrides via held(), ShowStudio's single ShowLayer, the Director's
 * side overlay); this only reports it, so the UI, dashboard and Launchpad agree.
 *
 * Precedence (highest first) — documented in docs/architecture/dj-lighting-integration.md:
 *   1. Blackout / output safety        (always authoritative; never stops DJ audio)
 *   2. Manual overrides                (held until released — automation never overwrites them)
 *   3. DJ performance triggers         (temporarily own their assigned parameters)
 *   4. Auto DJ / Transition Lab lighting (only the parameters its lanes / preset assign)
 *   5. Playing show (track / set / arranged show and launched clips)
 *   6. Lighting Director and reactive mappings (on compatible parameters nobody above owns)
 *   7. Manual desk / sound-to-light base look
 */

export type OwnerLayer = "safety" | "manual" | "trigger" | "transition" | "show" | "director" | "base";

export const OWNER_LAYERS: readonly OwnerLayer[] = ["safety", "manual", "trigger", "transition", "show", "director", "base"];
export const OWNER_LABELS: Record<OwnerLayer, string> = {
  safety: "Blackout / output safety",
  manual: "Manual overrides",
  trigger: "DJ performance triggers",
  transition: "Auto DJ / Transition Lab lighting",
  show: "Lighting show",
  director: "Lighting Director / reactive",
  base: "Manual desk / sound-to-light",
};

export interface OwnerRow {
  layer: OwnerLayer;
  label: string;
  /** Contributing now. */
  active: boolean;
  detail: string;
}

export interface OwnershipSources {
  lx: { isBlackout(): boolean; isArmed(): boolean; manualOverride(): boolean; overriddenFixtures(): string[]; isPreview(): boolean };
  shows?: { transport: { showId: string | null; playing: boolean; target: "live" | "preview" }; show(id: string): { name: string } | null } | null;
  intel?: { active(): boolean; effectiveMode(): string; mappings(): readonly { enabled: boolean }[]; config: { reactiveOn: boolean } } | null;
  dj?: {
    config(): { enabled: boolean; autoDj: { mode: string } };
    transition(): { state: string; progress: number };
    lightingControlState(): "hold" | "release" | "finish" | null;
    triggers: { active(): readonly { trigger: { name: string } }[] };
    isRehearsal(): boolean;
    labPreviewActive(): boolean;
  } | null;
}

const RUNNING = new Set(["started", "progressing", "resumed", "held"]);

/** The ownership stack, highest precedence first. Inactive layers are kept (shown dimmed) so the order is visible. */
export function ownershipSummary(s: OwnershipSources): OwnerRow[] {
  const rows: OwnerRow[] = [];
  const add = (layer: OwnerLayer, active: boolean, detail: string) => rows.push({ layer, label: OWNER_LABELS[layer], active, detail });

  const bo = s.lx.isBlackout();
  add("safety", bo, bo ? "BLACKOUT — every fixture dark; DJ audio carries on" : s.lx.isArmed() ? "Output armed" : "Output not armed — nothing reaches the fixtures");

  const ov = s.lx.overriddenFixtures().length;
  const manual = s.lx.manualOverride();
  add("manual", manual || ov > 0, manual ? `MANUAL mode${ov ? ` · ${ov} fixture(s) held` : ""}` : ov ? `${ov} fixture(s) held until released` : "None");

  const dj = s.dj;
  const on = !!dj?.config().enabled;
  const accents = on ? dj!.triggers.active() : [];
  add("trigger", accents.length > 0, accents.length ? accents.slice(0, 3).map((a) => a.trigger.name).join(", ") + (accents.length > 3 ? ` +${accents.length - 3}` : "") : on ? "None active" : "Integration off");

  const t = dj?.transition();
  const ctl = dj?.lightingControlState() ?? null;
  const lab = !!dj?.labPreviewActive();
  const running = on && !!t && RUNNING.has(t.state) && dj!.config().autoDj.mode !== "disabled";
  const tDetail = lab
    ? "Transition Lab preview (lighting preview only)"
    : running
      ? `Transition ${Math.round(t!.progress * 100)} %${ctl ? ` · lighting ${ctl === "hold" ? "held" : ctl === "release" ? "released" : "finished"}` : ""}${dj!.isRehearsal() ? " · rehearsal (preview only)" : ""}`
      : on
        ? `Auto DJ lighting: ${dj!.config().autoDj.mode}`
        : "Integration off";
  add("transition", lab || (running && ctl !== "release"), tDetail);

  const tr = s.shows?.transport;
  const showName = tr?.showId ? (s.shows!.show(tr.showId)?.name ?? "show") : null;
  add("show", !!tr?.playing, tr?.playing ? `${showName}${tr.target === "preview" ? " (preview only)" : ""}` : showName ? `${showName} (stopped)` : "No show loaded");

  const intel = s.intel;
  const maps = intel ? intel.mappings().filter((m) => m.enabled).length : 0;
  const dirOn = !!intel?.active();
  add("director", dirOn, intel ? `Director: ${intel.effectiveMode()}${intel.config.reactiveOn ? ` · ${maps} reactive mapping(s)` : " · reactive off"}` : "Not available");

  add("base", true, s.lx.isPreview() ? "Editing in PREVIEW" : "Desk / sound-to-light");
  return rows;
}

/** The highest active layer below safety (what the audience mostly sees), or null. */
export function topOwner(rows: readonly OwnerRow[]): OwnerRow | null {
  return rows.find((r) => r.active && r.layer !== "safety" && r.layer !== "base") ?? null;
}
