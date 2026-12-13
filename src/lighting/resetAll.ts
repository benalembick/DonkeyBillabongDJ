/**
 * "Reset all lighting": take every automated or manual source of light control back to a clean state in one go.
 *
 * Each lighting source writes its own layer (desk, sound-to-light, performance looks and effects, shows, the
 * Lighting Director, reactive mappings, DJ integration). The DMX desk's RESET only clears the desk layer, so a
 * look held by another source stayed on. This stops every source.
 *
 * Deliberately NOT touched: output arming (never armed or disarmed here), blackout (a safety state — if it is on,
 * the result says so), the fixture patch, scenes, palettes, shows and saved settings. Nothing is deleted.
 */
import type { LightingService } from "./LightingService";
import type { LightingPerformance } from "./performance/LightingPerformance";
import type { IntelligentLighting } from "./intelligence/IntelligentLighting";
import type { ShowStudio } from "./show/ShowStudio";
import type { DjLightingIntegration } from "./integration/DjLightingIntegration";
import { LAYER_DESK, LAYER_IDENTIFY, LAYER_PERFORM, LAYER_SOUND } from "./DmxEngine";

export interface LightingResetParts {
  lighting: LightingService;
  lx: LightingPerformance;
  intel: IntelligentLighting;
  shows: ShowStudio;
  dj: DjLightingIntegration;
}

/** Returns a one-line summary of what was reset (also useful for a toast). */
export function resetAllLighting({ lighting, lx, intel, shows, dj }: LightingResetParts): string {
  const did: string[] = [];
  // 1. Automation first, so nothing re-applies a look while the rest is cleared.
  if (dj.config().enabled) {
    dj.update({ enabled: false });
    did.push("DJ lighting integration off");
  }
  shows.releaseAll();
  intel.setHold(false);
  if (intel.config.director.mode !== "manual") {
    intel.setMode("manual");
    did.push("Director set to Manual");
  }
  if (intel.config.reactiveOn) {
    intel.setReactive(false);
    did.push("reactive mappings off");
  }
  intel.releaseAutomation();
  // 2. Manual performance state: looks, effects, movement, per-fixture overrides, the active scene.
  lx.setManualOverride(false);
  lx.stopEffects("all");
  lx.release("all");
  lx.releaseOverrides(null);
  // 3. Sound-to-light.
  lighting.strobe(false);
  if (lighting.getConfig().sound.enabled) {
    lighting.setSound({ enabled: false });
    did.push("sound-responsive lights off");
  }
  // 4. Freeze would hold whatever look was on; a reset gives live control back.
  if (lighting.engine.isFrozen()) {
    lighting.setFrozen(false);
    did.push("freeze released");
  }
  // 5. Whatever is left in the layers (desk faders, identify flashes, stray performance values).
  for (const layer of [LAYER_DESK, LAYER_SOUND, LAYER_PERFORM, LAYER_IDENTIFY]) lighting.engine.clearLayer(layer);
  const notes: string[] = [];
  if (lighting.engine.isBlackout()) notes.push("BLACKOUT is still on");
  if (!lighting.isArmed()) notes.push("output is not armed");
  return `Lighting reset — all sources cleared${did.length ? ` (${did.join(", ")})` : ""}${notes.length ? `. Note: ${notes.join("; ")}.` : "."}`;
}
