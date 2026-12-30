// The colour a DMX Desk fader is drawn in: the colour it mixes, or a family colour for what it does.
import { capabilityAt, type FixtureChannelDef } from "../../lighting/fixtures";

const WORDS: [RegExp, string][] = [
  [/\bred\b/i, "#ff4d4d"],
  [/\bgreen\b/i, "#35d072"],
  [/\bblue\b/i, "#3d8bff"],
  [/\bwhite\b/i, "#e6ecf5"],
  [/\b(amber|orange)\b/i, "#ff9d2e"],
  [/\b(yellow|golden?)\b/i, "#ffd93b"],
  [/\b(uv|violet|purple)\b/i, "#9a63ff"],
  [/\bcyan\b/i, "#2fd8e8"],
  [/\b(magenta|pink)\b/i, "#ff5ec4"],
];

const BRIGHTNESS = "#ffbe3d";
const MOVEMENT = "#a97cf0";
const PATTERN = "#35bfe0";
const BEAM = "#4fd0b4";
const EFFECT = "#e0639f";

const FAMILY: Partial<Record<FixtureChannelDef["type"], string>> = {
  intensity: BRIGHTNESS,
  red: "#ff4d4d",
  green: "#35d072",
  blue: "#3d8bff",
  white: "#e6ecf5",
  amber: "#ff9d2e",
  uv: "#9a63ff",
  strobe: "#f1ee9a",
  pan: MOVEMENT,
  panFine: MOVEMENT,
  tilt: MOVEMENT,
  tiltFine: MOVEMENT,
  speed: MOVEMENT,
  colorWheel: PATTERN,
  gobo: PATTERN,
  goboRotation: PATTERN,
  prism: PATTERN,
  prismRotation: PATTERN,
  zoom: BEAM,
  focus: BEAM,
  iris: BEAM,
  frost: BEAM,
};

export function channelTint(channel: FixtureChannelDef | undefined, value: number): { colour: string; brightness: boolean } {
  if (!channel) return { colour: "#7d8797", brightness: false };
  if (channel.type === "intensity") return { colour: BRIGHTNESS, brightness: true };
  // A colour wheel takes the colour of the slot it is on; other channels the colour named on them ("Red laser").
  const named = channel.type === "colorWheel" ? (capabilityAt(channel, value) ?? "") : channel.name;
  const word = WORDS.find(([re]) => re.test(named));
  return { colour: word?.[1] ?? FAMILY[channel.type] ?? EFFECT, brightness: false };
}
