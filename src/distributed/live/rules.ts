/**
 * WP3: what a Desktop Remote may press on the master's live engine. Wider than the phone's vocabulary
 * (src/remote/protocol.ts busRule, which stays frozen for mobile protocol v1) because a desktop operator uses the
 * full deck: loops, beat jump, slip, FX, stems, pan. It is still an allowlist; anything not matched is refused.
 *
 * Deliberately NOT remotely pressable here:
 *   deckN.jog.*          Jog wheel ticks. Network jitter makes remote jogging unsuitable; on-screen scratching has its
 *                        own bounded, host-supervised operation (scratch.step). No latency claim is made for either.
 *   browser.* / workspace.* / controller.*   Master-local UI and physical-controller state.
 *   lighting.* / laser.* / dmx.* / pixel.* / stage.*   Show output. Reaches no remote route (WP7 has its own rules).
 *   mixrec.* / sampler.* / looper.* / performance.*    Recording and studio paths (later work packages).
 */
import type { BusRule } from "../../remote/protocol";
import { BEATJUMP_SIZES, BEATLOOP_SIZES, DECK_FX_TYPES, MOTION_KINDS, PITCH_SHIFT_STEPS, STEM_NAMES, BUILT_IN_BLENDS, STEM_SEND_FX } from "../../core/actions";

const btn = (cap: BusRule["cap"], extra: Partial<BusRule> = {}): BusRule => ({ cap, kind: "button", ...extra });
const abs = (cap: BusRule["cap"]): BusRule => ({ cap, kind: "absolute" });

const oneOf = (list: readonly (string | number)[]) => new Set(list.map(String));
const FX = oneOf(DECK_FX_TYPES), MOTION = oneOf(MOTION_KINDS), PITCH = oneOf(PITCH_SHIFT_STEPS), JUMP = oneOf(BEATJUMP_SIZES), LOOPSZ = oneOf(BEATLOOP_SIZES);
const STEM = oneOf(STEM_NAMES), SEND = oneOf(STEM_SEND_FX), BLEND = oneOf(BUILT_IN_BLENDS.map(([id]) => id));

const DECK_BUTTONS = oneOf([
  "play", "sync", "master", "keylock", "vinyl", "slip", "quantize", "performance.exit", "tempo.range", "tempo.reset",
  "loop.in", "loop.out", "loop.exit", "loop.halve", "loop.double", "loop.move.back", "loop.move.forward",
  "beatjump.back", "beatjump.forward", "beatjump.size.halve", "beatjump.size.double",
  "pitchshift.reset", "motion.off", "fx.off", "stems", "stems.restore", "stems.cancel",
]);
const STEM_BUTTONS = oneOf(["toggle", "isolate", "mute", "unmute", "solo", "unsolo", "restore", "gain.reset"]);
const CHANNEL_ABS = oneOf(["gain", "eq.high", "eq.mid", "eq.low", "filter", "volume", "pan"]);
const CHANNEL_BUTTONS = oneOf([
  "cue", "mute", "xfader.a", "xfader.thru", "xfader.b", "xfader.cycle", "eq.high.kill", "eq.mid.kill", "eq.low.kill",
  "eq.reset", "eq.high.reset", "eq.mid.reset", "eq.low.reset", "filter.reset", "pan.reset", "pan.left", "pan.right", "volume.up", "volume.down",
]);

function deckRule(rest: string): BusRule | null {
  if (rest === "cue") return btn("decks", { momentary: true });
  if (rest === "tempo" || rest === "seek") return abs("decks");
  if (rest === "eject" || rest === "stems.prepare") return btn("decks", { confirm: true });
  if (DECK_BUTTONS.has(rest)) return btn("decks");
  let m = /^hotcue\.([1-8])(\.clear)?$/.exec(rest);
  if (m) return m[2] ? btn("decks", { confirm: true }) : btn("decks", { momentary: true });
  m = /^beatjump\.(?:back|forward)\.(\d+)$/.exec(rest);
  if (m) return JUMP.has(m[1]) ? btn("decks") : null;
  m = /^beatloop\.(roll\.)?([0-9.]+)$/.exec(rest);
  if (m) return LOOPSZ.has(m[2]) ? btn("decks", m[1] ? { momentary: true } : {}) : null;
  m = /^fx\.([a-z]+)(\.toggle)?$/.exec(rest);
  if (m && FX.has(m[1])) return btn("decks", m[2] ? {} : { momentary: true });
  m = /^pitchshift\.(?:up|down)\.(\d+)$/.exec(rest);
  if (m) return PITCH.has(m[1]) ? btn("decks", { momentary: true }) : null;
  m = /^motion\.([a-z]+)$/.exec(rest);
  if (m && MOTION.has(m[1])) return btn("decks", { momentary: true });
  m = /^stem\.([a-z]+)\.(.+)$/.exec(rest);
  if (m && STEM.has(m[1])) {
    const tail = m[2];
    if (tail === "volume") return abs("decks");
    if (tail === "hold") return btn("decks", { momentary: true });
    if (STEM_BUTTONS.has(tail)) return btn("decks");
    const f = /^fx\.([a-z]+)(\.toggle)?$/.exec(tail);
    if (f && SEND.has(f[1])) return btn("decks", f[2] ? {} : { momentary: true });
  }
  return null;
}

/** Rule for an action id given how many decks the master exposes, or null when it is not remotely controllable. */
export function deskBusRule(action: string, deckCount: number): BusRule | null {
  if (typeof action !== "string" || action.length > 64) return null;
  let m = /^deck([1-4])\.(.+)$/.exec(action);
  if (m) return Number(m[1]) > deckCount ? null : deckRule(m[2]);
  m = /^mixer\.channel([1-4])\.(.+)$/.exec(action);
  if (m) {
    if (Number(m[1]) > deckCount) return null;
    if (CHANNEL_ABS.has(m[2])) return abs("mixer");
    return CHANNEL_BUTTONS.has(m[2]) ? btn("mixer") : null;
  }
  if (action === "mixer.crossfader" || action === "mixer.headphone.mix" || action === "mixer.headphone.level") return abs("mixer");
  if (action === "mixer.crossfader.center") return btn("mixer");
  if (action === "mixer.master.level") return abs("master");
  m = /^fx\.unit([12])\.(.+)$/.exec(action);
  if (m) {
    const rest = m[2];
    if (/^button[1-3]$/.test(rest) || /^slot[1-3]\.(toggle|next|prev)$/.test(rest)) return btn("mixer");
    if (/^slot[1-3]\.param$/.test(rest) || rest === "knob" || rest === "knob.shift" || rest === "mix" || rest === "param") return abs("mixer");
    if (["chain.next", "chain.prev", "on", "beats.next", "beats.prev", "target.next", "reset"].includes(rest)) return btn("mixer");
    const a = /^assign\.deck([1-4])$/.exec(rest);
    if (a) return Number(a[1]) > deckCount ? null : btn("mixer");
    return null;
  }
  m = /^stems\.swap\.(ab|cd)\.(.+)$/.exec(action);
  if (m) {
    if (m[1] === "cd" && deckCount < 3) return null;
    if (m[2] === "cancel") return btn("decks");
    const p = /^([a-z]+)\.(a|b|both|none)$/.exec(m[2]);
    return p && STEM.has(p[1]) ? btn("decks") : null;
  }
  m = /^stems\.blend\.(ab|cd)\.([a-z-]+)$/.exec(action);
  if (m) return (m[1] === "cd" && deckCount < 3) || !BLEND.has(m[2]) ? null : btn("decks");
  return null;
}

/** Controls that are sent as absolute values: only the newest matters while one is in flight (never a button). */
export function deskCoalesceKey(op: string, input: unknown): string | null {
  if (op !== "bus.send") return null;
  const a = (input as { action?: unknown } | null)?.action;
  if (typeof a !== "string") return null;
  const r = deskBusRule(a, 4);
  return r?.kind === "absolute" ? `bus:${a}` : null;
}

/** For the UI and the docs: operations a desktop remote refuses and why (kept next to the rules so they cannot drift). */
export const NOT_REMOTE_PERFORMANCE: readonly { what: string; why: string }[] = [
  { what: "Jog wheel ticks", why: "Network jitter makes them unsuitable; on-screen scratching is bounded and supervised by the master." },
  { what: "Sample-accurate scratching", why: "Not claimed: no end-to-end scratch latency has been measured." },
  { what: "Lighting, laser and DMX output", why: "Never reachable from a remote; see the show-safety work package." },
];
