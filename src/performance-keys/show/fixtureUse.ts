/** Plain-language answer to "which of my lights does the keyboard actually move, and why not the others?". Pure: callers pass what Lighting and Unified know. */
export interface FixtureUseInput {
  id: string; name: string; type: string; excluded: string | null; hasDimmer: boolean; canColour: boolean; canDim: boolean;
  outputOk: boolean; warnings: string[]; groups: string[];
  colourBlack: boolean; selected: boolean; owner: string | null; dimmerOverride: boolean; colourOverride: boolean;
}
export interface FixtureUseContext {
  /** Brightness-from-keys uses the Lighting selection. */
  brightnessFromKeys: boolean;
  /** Colour sync is on. */
  colourOn: boolean; hasMap: boolean;
  regionTargets: { kind: "fixture" | "group"; id: string }[];
  skipped: { id: string; reason: string }[]; driven: string[];
}
export interface FixtureUse { id: string; name: string; type: string; brightness: { ok: boolean; text: string }; colour: { ok: boolean; text: string } | null; }

export function fixtureUse(fx: FixtureUseInput[], c: FixtureUseContext): FixtureUse[] {
  const targeted = (f: FixtureUseInput) => c.regionTargets.some((t) => (t.kind === "fixture" ? t.id === f.id : f.groups.includes(t.id)));
  return fx.map((f) => {
    let brightness: FixtureUse["brightness"];
    if (f.excluded) brightness = { ok: false, text: `Not controllable: ${f.excluded}` };
    else if (!f.outputOk) brightness = { ok: false, text: "Its universe has no output, so nothing is sent" };
    else if (f.dimmerOverride) brightness = { ok: false, text: "A manual brightness override is holding it" };
    else if (f.owner) brightness = { ok: false, text: f.owner };
    else if (!f.canDim) brightness = { ok: false, text: "Has no dimmer or colour channels to dim" };
    else if (f.canColour && f.colourBlack && !c.driven.includes(f.id)) brightness = { ok: false, text: "Its colour is black (red, green and blue are all 0%), so it stays dark. Use “Set selected fixtures to white” or take the colours from the VDJ visuals" };
    else if (c.brightnessFromKeys && !f.selected) brightness = { ok: false, text: "Not selected in Lighting, so the brightness mapping skips it" };
    else brightness = { ok: true, text: f.selected ? "Follows the keys (selected)" : "Responds to master brightness" };
    let colour: FixtureUse["colour"] = null;
    if (c.colourOn) {
      const sk = c.skipped.find((s) => s.id === f.id);
      if (f.excluded) colour = { ok: false, text: "Not controllable" };
      else if (sk) colour = { ok: false, text: sk.reason };
      else if (c.driven.includes(f.id)) colour = { ok: true, text: "Colour comes from the VDJ visuals" };
      else if (!f.canColour) colour = { ok: false, text: "Has no RGB channels, so it cannot take a colour" };
      else if (f.colourOverride) colour = { ok: false, text: "A manual colour override is holding it" };
      else if (!c.hasMap) colour = { ok: false, text: "No Unified region map yet" };
      else if (!targeted(f)) colour = { ok: false, text: "Not in any Unified region. Add it in VDJ Studio → Unified (or press Auto-assign)" };
      else colour = { ok: false, text: "In a region but not being driven yet (play some video, or check colour sync status)" };
    }
    return { id: f.id, name: f.name, type: f.type, brightness, colour };
  });
}
