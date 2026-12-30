/**
 * Physical-output readiness checks (pure). It only READS the patch, the outputs and the unified mapping and says what
 * to fix before a supervised hardware test. It never arms, writes or changes anything.
 */
export type CheckLevel = "ok" | "warn" | "fail";
export interface Check { id: string; level: CheckLevel; message: string; fix?: string }
export interface ReadinessInput {
  fixtures: { id: string; name: string; type: string; universe: number; address: number; channelCount: number; canColour: boolean; moveReason?: string | null }[];
  universes: { universe: number; output: "none" | "artnet" | "sacn" | "usb" | string; host?: string }[];
  mappedFixtureIds: string[];
  hasMap: boolean;
  noRapidFlashing: boolean;
  maxOutput: number;
  armed: boolean;
  latency: { artnet: number; sacn: number; usb: number };
  stageFixtureIds: string[];
  blackout: boolean;
  /** Is the connection detail needed to reach each output present (e.g. Art-Net host). */
}

export function checkReadiness(i: ReadinessInput): Check[] {
  const out: Check[] = []; const add = (id: string, level: CheckLevel, message: string, fix?: string) => out.push({ id, level, message, ...(fix ? { fix } : {}) });
  const nonLaser = i.fixtures.filter((f) => f.type !== "laser");
  if (!nonLaser.length) add("patch", "fail", "No lights are patched.", "Patch your fixtures in Lighting → Fixtures & Patch.");
  else add("patch", "ok", `${nonLaser.length} light(s) patched${i.fixtures.length > nonLaser.length ? " (lasers are excluded from colour sync)" : ""}.`);
  // address ranges and overlaps
  const used = new Map<string, string>(); let overlap = 0, range = 0;
  for (const f of nonLaser) {
    if (f.address < 1 || f.address + Math.max(1, f.channelCount) - 1 > 512) { range++; add(`range:${f.id}`, "fail", `${f.name} runs past DMX channel 512 (address ${f.address}, ${f.channelCount} ch).`, "Change its address or mode."); continue; }
    for (let c = 0; c < Math.max(1, f.channelCount); c++) { const k = `${f.universe}:${f.address + c}`; const o = used.get(k); if (o && o !== f.id) { overlap++; add(`overlap:${f.id}:${o}`, "fail", `${f.name} overlaps another fixture on universe ${f.universe} at channel ${f.address + c}.`, "Give each fixture its own address range (or put them on purpose in the same range)."); break; } used.set(k, f.id); }
  }
  if (!range && !overlap && nonLaser.length) add("addresses", "ok", "No address overlaps or out-of-range fixtures.");
  // outputs
  const uni = new Set(nonLaser.map((f) => f.universe));
  for (const u of uni) {
    const io = i.universes.find((x) => x.universe === u);
    if (!io || io.output === "none") add(`out:${u}`, "warn", `Universe ${u} has no output selected: nothing can reach the lights.`, "Choose Art-Net, sACN or USB for it in Lighting → Fixtures & Patch → Inputs & Outputs (it still stays disarmed).");
    else if (io.output === "artnet" && !io.host) add(`host:${u}`, "warn", `Universe ${u} Art-Net has no node address; it will broadcast.`, "Enter your node's IP address for a supervised test.");
    else add(`out:${u}`, "ok", `Universe ${u} outputs over ${io.output}.`);
  }
  const colour = nonLaser.filter((f) => f.canColour);
  if (nonLaser.length && !colour.length) add("colour", "fail", "None of the patched lights can show a colour, so colour sync has nothing to drive.", "Check each fixture's definition and mode (RGB / colour channels).");
  else if (colour.length) {
    if (!i.hasMap) add("map", "warn", "No screen-region map yet.", "Use the quick start in Unified → Screen regions.");
    else { const un = colour.filter((f) => !i.mappedFixtureIds.includes(f.id)); if (un.length) add("unmapped", "warn", `${un.length} colour light(s) are not in any region: ${un.slice(0, 4).map((f) => f.name).join(", ")}${un.length > 4 ? "…" : ""}.`, "Assign them to a region or group."); else add("map", "ok", "Every colour light is assigned to a region."); }
  }
  for (const f of nonLaser) if (f.moveReason) add(`move:${f.id}`, "warn", `${f.name} cannot move yet: ${f.moveReason}.`, "Movement clips and presets skip it until calibrated.");
  // safety
  if (!i.noRapidFlashing) add("flash", "warn", "“No rapid flashing” is off in Lighting safety.", "Switch it on for audiences you do not know.");
  else add("flash", "ok", "No-rapid-flashing is on.");
  if (i.maxOutput >= 0.999) add("max", "warn", "The maximum output limit is 100%.", "Set a lower limit for the first supervised test.");
  else add("max", "ok", `Maximum output limited to ${Math.round(i.maxOutput * 100)}%.`);
  // latency
  const used2 = [...uni].map((u) => i.universes.find((x) => x.universe === u)?.output).filter((o): o is "artnet" | "sacn" | "usb" => o === "artnet" || o === "sacn" || o === "usb");
  const lat = used2.map((o) => i.latency[o]);
  if (used2.length && lat.every((v) => v === 0)) add("latency", "warn", "No lighting latency is entered, so combined scene takes cannot lead the lights.", "Measure your rig (see the hardware checklist) and enter it in Output readiness. Maximum 250 ms.");
  else if (used2.length) add("latency", "ok", `Lighting latency entered (${Math.max(...lat)} ms; coordinated takes lead the lights by this much).`);
  if (!i.stageFixtureIds.length && nonLaser.length) add("stage", "warn", "The Virtual Stage has none of your lights.", "Press “Build Virtual Stage from my patched lights”.");
  add("arm", i.armed ? "warn" : "ok", i.armed ? "Output is ARMED. For a first test, disarm and re-arm yourself with the lights in view." : "Output is DISARMED (safe).");
  if (i.blackout) add("blackout", "warn", "A blackout is active; the lights will stay dark until it is restored.");
  return out;
}
export const readinessSummary = (c: readonly Check[]): { fail: number; warn: number; ok: number; ready: boolean } => {
  const fail = c.filter((x) => x.level === "fail").length, warn = c.filter((x) => x.level === "warn").length; return { fail, warn, ok: c.length - fail - warn, ready: fail === 0 };
};

/** Distinct, easy-to-tell colours for the region test pattern. */
export const TEST_COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ff8000", "#ffffff"] as const;
