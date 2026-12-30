/**
 * Mixer channel providers (Phase 2C): the real channels of the application, adapted for the shared
 * MixerRegistry. Nothing here processes audio or keeps its own copy of a value — every read comes from the
 * owning engine/studio and every write goes through its existing action or setter.
 *
 *   Deck A–D     DJ mixer channel: volume, trim, pan, 3-band EQ + kills, filter, mute, PFL; post-fader meter.
 *                No channel solo exists in the DJ mixer — CUE (PFL) is the way to listen to one channel.
 *   Master       master level; meter before the clip guard (true peak of the mix).
 *   Headphones   level and cue/master blend (4-output routing only — otherwise unavailable, never re-routed).
 *   Crossfader   position (Auto DJ drives it mid-transition: refused then).
 *   Sampler      the Sampler's pad volume (capped at unity here); meter = the shared "studio" return, which
 *                Sampler pads, Production Studio playback and previews all use (one bus — shown as such).
 *   Live Looper  looper output level and mute (its existing bus); meter = the "looper" return.
 *   Looper 1–8   loop tracks: volume, mute, solo (existing track controls; no per-track meter).
 *   Vocal        Vocal Studio monitor level and monitor OFF. Controllers can never switch live monitoring ON
 *                (feedback risk — Vocal Studio checks for headphones first); meter = mic input after trim.
 */
import type { MixerChannel, MixerChannelState, MixerParam, MixerProvider, MixerRegistry, MixerReset, MixerToggle } from "./registry";
import { AMOUNT_FADER, CROSSFADER_FADER, EQ_FADER, FILTER_FADER, GAIN_FADER, PAN_FADER, TRIM_FADER, VOLUME_FADER } from "./virtualFader";

const letter = (d: number) => String.fromCharCode(65 + d);

/** Tiny change notifier for providers. */
function listeners() {
  const set = new Set<() => void>();
  return {
    add: (l: () => void) => {
      set.add(l);
      return () => void set.delete(l);
    },
    fire: () => {
      for (const l of set) l();
    },
  };
}

// ───────────── DJ mixer: decks, master, headphones, crossfader ─────────────

interface ChannelLike {
  gain: number;
  eqHigh: number;
  eqMid: number;
  eqLow: number;
  killHigh: boolean;
  killMid: boolean;
  killLow: boolean;
  filter: number;
  volume: number;
  pfl: boolean;
  mute: boolean;
  pan?: number;
}

export interface DjMixerDeps {
  deckCount: number;
  getState(): {
    mixer: { channels: ChannelLike[]; crossfader: number; masterLevel: number; headMix: number; headLevel: number };
    autoEq: { lowActive: boolean; midActive: boolean; highActive: boolean; lowDb: number; midDb: number; highDb: number }[];
  };
  subscribe(listener: () => void): () => void;
  /** Command bus: every write is the same action the DDJ-SB / keyboard / mouse send. */
  send(action: string, value: number): void;
  deckInWorkspace(deck: number): boolean;
  levels(): { channels: number[]; master: number };
  /** 4-output routing (headphone cue available). */
  quad(): boolean;
  /** Auto DJ: mid-transition on which decks, and its crossfader ownership. */
  autoDj(): { transitioning: boolean; decks: readonly number[] };
}

const DECK_PARAMS = { volume: VOLUME_FADER, gain: TRIM_FADER, pan: PAN_FADER, "eq.high": EQ_FADER, "eq.mid": EQ_FADER, "eq.low": EQ_FADER, filter: FILTER_FADER } as const;
const DECK_TOGGLES: readonly MixerToggle[] = ["mute", "pfl", "kill.high", "kill.mid", "kill.low"];
const BAND = { "eq.high": "high", "eq.mid": "mid", "eq.low": "low", "kill.high": "high", "kill.mid": "mid", "kill.low": "low" } as const;

export function djMixerProvider(deps: DjMixerDeps): MixerProvider {
  const decks: MixerChannel[] = Array.from({ length: deps.deckCount }, (_, d) => ({
    id: `deck${d + 1}`,
    label: `Deck ${letter(d)}`,
    short: letter(d),
    group: "deck",
    deck: d,
    params: { ...DECK_PARAMS },
    toggles: DECK_TOGGLES,
    meter: "post-fader",
    note: "The DJ mixer has no channel solo — use CUE (PFL) to hear one channel in the headphones.",
  }));
  const fixed: MixerChannel[] = [
    { id: "master", label: "Master", short: "MST", group: "master", params: { volume: VOLUME_FADER }, toggles: [], meter: "master", note: "Master is never muted or soloed from a controller. Meter: the mix before the clip guard." },
    { id: "headphones", label: "Headphones", short: "PHN", group: "monitor", params: { volume: VOLUME_FADER, blend: AMOUNT_FADER }, toggles: [], meter: null, note: "Cue/master blend: 0 = cue only, 100% = master only." },
    { id: "crossfader", label: "Crossfader", short: "XF", group: "monitor", params: { position: CROSSFADER_FADER }, toggles: [], meter: null },
  ];
  const all = [...decks, ...fixed];
  const deckOf = (id: string) => (/^deck(\d)$/.exec(id) ? Number(id.slice(4)) - 1 : -1);

  return {
    id: "dj-mixer",
    channels: () => all,
    state(id) {
      const s = deps.getState();
      const mx = s.mixer;
      const auto = deps.autoDj();
      const d = deckOf(id);
      if (d >= 0) {
        const c = mx.channels[d];
        if (!c) return null;
        const owners: MixerChannelState["owners"] = {};
        if (auto.transitioning && auto.decks.includes(d)) {
          const a = s.autoEq[d];
          for (const [ctl, band] of Object.entries(BAND) as [MixerParam | MixerToggle, "high" | "mid" | "low"][]) {
            if (a?.[`${band}Active`]) owners[ctl] = `Auto EQ is shaping deck ${letter(d)}'s ${band} band during the Auto DJ transition`;
          }
        }
        return {
          unavailable: deps.deckInWorkspace(d) ? null : `Deck ${letter(d)} is hidden in 2 DECK mode — switch to 4 DECK to use it`,
          values: { volume: c.volume, gain: c.gain, pan: c.pan ?? 0.5, "eq.high": c.eqHigh, "eq.mid": c.eqMid, "eq.low": c.eqLow, filter: c.filter },
          toggles: { mute: c.mute, pfl: c.pfl, "kill.high": c.killHigh, "kill.mid": c.killMid, "kill.low": c.killLow },
          owners,
          // Auto EQ already hands a band over on manual input: the override is that existing takeover.
          overridable: ["eq.high", "eq.mid", "eq.low", "kill.high", "kill.mid", "kill.low"],
          disabled: deps.quad() ? {} : { pfl: "Headphone cue (PFL) needs a 4-output device (Settings → Audio → routing)" },
        };
      }
      switch (id) {
        case "master":
          return { unavailable: null, values: { volume: mx.masterLevel }, toggles: {}, owners: {} };
        case "headphones":
          return { unavailable: deps.quad() ? null : "Headphone cueing needs 4-output routing (Settings → Audio) — the master output is never used instead", values: { volume: mx.headLevel, blend: mx.headMix }, toggles: {}, owners: {} };
        case "crossfader":
          return { unavailable: null, values: { position: mx.crossfader }, toggles: {}, owners: auto.transitioning ? { position: "Auto DJ is moving the crossfader — stop Auto DJ to take it back" } : {} };
      }
      return null;
    },
    set(id, param, value) {
      const d = deckOf(id);
      if (d >= 0) {
        const action = { volume: "volume", gain: "gain", pan: "pan", "eq.high": "eq.high", "eq.mid": "eq.mid", "eq.low": "eq.low", filter: "filter" }[param as keyof typeof DECK_PARAMS];
        if (!action) return `Deck ${letter(d)} has no ${param} control`;
        deps.send(`mixer.channel${d + 1}.${action}`, value);
        return null;
      }
      const map: Record<string, string> = { "master:volume": "mixer.master.level", "headphones:volume": "mixer.headphone.level", "headphones:blend": "mixer.headphone.mix", "crossfader:position": "mixer.crossfader" };
      const action = map[`${id}:${param}`];
      if (!action) return `No ${param} on ${id}`;
      deps.send(action, value);
      return null;
    },
    toggle(id, t) {
      const d = deckOf(id);
      if (d < 0) return `${id} has no ${t} switch`;
      const action = { mute: "mute", pfl: "cue", "kill.high": "eq.high.kill", "kill.mid": "eq.mid.kill", "kill.low": "eq.low.kill" }[t as "mute"];
      if (!action) return `Deck ${letter(d)} has no ${t} switch`;
      deps.send(`mixer.channel${d + 1}.${action}`, 1);
      return null;
    },
    reset(id, what: MixerReset) {
      const d = deckOf(id);
      if (d >= 0) {
        const m = `mixer.channel${d + 1}`;
        // "all" = the channel's sound back to neutral (EQ flat, kills off, filter open, pan centre). Volume and
        // mute stay where they are: restoring them could suddenly bring a channel into the mix.
        const actions: Record<MixerReset, string[]> = { pan: [`${m}.pan.reset`], eq: [`${m}.eq.reset`], "eq.high": [`${m}.eq.high.reset`], "eq.mid": [`${m}.eq.mid.reset`], "eq.low": [`${m}.eq.low.reset`], filter: [`${m}.filter.reset`], volume: [], all: [`${m}.eq.reset`, `${m}.filter.reset`, `${m}.pan.reset`] };
        if (what === "volume") deps.send(`${m}.volume`, 1);
        for (const a of actions[what]) deps.send(a, 1);
        return null;
      }
      if (id === "crossfader") {
        deps.send("mixer.crossfader.center", 1);
        return null;
      }
      if (id === "headphones" && (what === "all" || what === "volume")) {
        deps.send("mixer.headphone.mix", 0.3);
        return null;
      }
      return `Nothing to reset on ${id}`;
    },
    level(id) {
      const d = deckOf(id);
      const lv = deps.levels();
      if (d >= 0) return lv.channels[d] ?? 0;
      return id === "master" ? lv.master : null;
    },
    subscribe: deps.subscribe,
  };
}

// ───────────── studio channels ─────────────

export interface SamplerDeps {
  getPadVolume(): number;
  setPadVolume(v: number): void;
  subscribe(listener: () => void): () => void;
  /** The shared "studio" return's peak level, or null before it exists. */
  level(): number | null;
}

export function samplerProvider(deps: SamplerDeps): MixerProvider {
  const ch: MixerChannel = {
    id: "sampler",
    label: "Sampler",
    short: "SMPL",
    group: "studio",
    params: { volume: GAIN_FADER },
    toggles: [],
    meter: "bus",
    note: "Volume = the Sampler's pad volume (shown at most 100%; a higher setting made in the Sampler shows as full). Meter = the shared studio return: Sampler pads, Production Studio playback and previews use one output.",
  };
  const n = listeners();
  let last = deps.getPadVolume();
  deps.subscribe(() => {
    const v = deps.getPadVolume();
    if (v !== last) {
      last = v;
      n.fire();
    }
  });
  return {
    id: "sampler",
    channels: () => [ch],
    state: (id) => (id === "sampler" ? { unavailable: null, values: { volume: Math.min(1, deps.getPadVolume()) }, toggles: {}, owners: {} } : null),
    set: (_id, param, value) => {
      if (param !== "volume") return "The Sampler only has a volume";
      deps.setPadVolume(Math.max(0, Math.min(1, value)));
      return null;
    },
    toggle: () => "The Sampler has no mute switch — turn its volume down",
    reset: (_id, what) => {
      if (what !== "volume" && what !== "all") return "Nothing to reset";
      deps.setPadVolume(1);
      return null;
    },
    level: () => deps.level(),
    subscribe: n.add,
  };
}

export interface LooperDeps {
  getOutput(): { level: number; muted: boolean };
  setOutput(patch: Partial<{ level: number; muted: boolean }>): void;
  onOutput(listener: () => void): () => void;
  tracks(): readonly { id: string; name: string; volume: number; muted: boolean; solo: boolean; loop: unknown }[];
  setTrack(id: string, patch: Partial<{ volume: number; muted: boolean; solo: boolean }>): void;
  /** Project changes (tracks added, renamed, volume…). */
  subscribe(listener: () => void): () => void;
  level(): number | null;
}

export const LOOPER_TRACK_SLOTS = 8;

export function looperProvider(deps: LooperDeps): MixerProvider {
  const out: MixerChannel = {
    id: "looper",
    label: "Live Looper",
    short: "LOOP",
    group: "studio",
    params: { volume: GAIN_FADER },
    toggles: ["mute"],
    meter: "bus",
    note: "The Looper's output: every loop track passes through it.",
  };
  const slot = (i: number): MixerChannel => {
    const t = deps.tracks()[i];
    return { id: `looper.track${i + 1}`, label: t ? `Loop ${i + 1}: ${t.name}` : `Loop ${i + 1}`, short: `L${i + 1}`, group: "looper-track", params: { volume: GAIN_FADER }, toggles: ["mute", "solo"], meter: null };
  };
  const n = listeners();
  let sig = "";
  const signature = () => JSON.stringify([deps.getOutput(), deps.tracks().slice(0, LOOPER_TRACK_SLOTS).map((t) => [t.id, t.name, t.volume, t.muted, t.solo])]);
  const check = () => {
    const s = signature();
    if (s !== sig) {
      sig = s;
      n.fire();
    }
  };
  deps.onOutput(check);
  deps.subscribe(check);
  const track = (id: string) => {
    const m = /^looper\.track(\d+)$/.exec(id);
    return m ? deps.tracks()[Number(m[1]) - 1] ?? null : null;
  };
  return {
    id: "looper",
    channels: () => [out, ...Array.from({ length: LOOPER_TRACK_SLOTS }, (_, i) => slot(i))],
    state(id) {
      if (id === "looper") {
        const o = deps.getOutput();
        return { unavailable: null, values: { volume: o.level }, toggles: { mute: o.muted }, owners: {} };
      }
      if (!/^looper\.track\d+$/.test(id)) return null;
      const t = track(id);
      if (!t) return { unavailable: "No loop track here (Live Looper)", values: {}, toggles: {}, owners: {} };
      return { unavailable: null, values: { volume: Math.min(1, t.volume) }, toggles: { mute: t.muted, solo: t.solo }, owners: {} };
    },
    set(id, param, value) {
      if (param !== "volume") return "Looper channels only have a volume";
      if (id === "looper") deps.setOutput({ level: value });
      else {
        const t = track(id);
        if (!t) return "No loop track here";
        deps.setTrack(t.id, { volume: Math.max(0, Math.min(1, value)) });
      }
      return null;
    },
    toggle(id, t) {
      if (id === "looper") {
        if (t !== "mute") return "The Looper output has no solo";
        deps.setOutput({ muted: !deps.getOutput().muted });
        return null;
      }
      const tr = track(id);
      if (!tr) return "No loop track here";
      if (t === "mute") deps.setTrack(tr.id, { muted: !tr.muted });
      else if (t === "solo") deps.setTrack(tr.id, { solo: !tr.solo });
      else return `Loop tracks have no ${t} switch`;
      return null;
    },
    reset(id, what) {
      if (what !== "volume" && what !== "all") return "Nothing to reset";
      return this.set(id, "volume", 1);
    },
    level: (id) => (id === "looper" ? deps.level() : null),
    subscribe: n.add,
  };
}

// ───────────── Performance Keys channel ─────────────

export interface KeysDeps {
  getVolume(): number;
  setVolume(v: number): void;
  isMuted(): boolean;
  setMuted(m: boolean): void;
  subscribe(listener: () => void): () => void;
  level(): number | null;
}

/** The Performance Keys instrument channel: volume and mute (the same values the Performance Keys screen and its volume knob drive). */
export function keysProvider(deps: KeysDeps): MixerProvider {
  const ch: MixerChannel = { id: "keys", label: "Performance Keys", short: "KEYS", group: "studio", params: { volume: GAIN_FADER }, toggles: ["mute"], meter: "bus", note: "The Performance Keys instruments. Not affected by the crossfader. Pan, tone, limiter and headphone routing are on the Performance Keys screen." };
  const n = listeners();
  let sig = "";
  const check = () => { const s = `${deps.getVolume()}|${deps.isMuted()}`; if (s !== sig) { sig = s; n.fire(); } };
  deps.subscribe(check);
  return {
    id: "keys",
    channels: () => [ch],
    state: (id) => (id === "keys" ? { unavailable: null, values: { volume: deps.getVolume() }, toggles: { mute: deps.isMuted() }, owners: {} } : null),
    set: (_id, param, value) => { if (param !== "volume") return "Performance Keys only has a volume"; deps.setVolume(Math.max(0, Math.min(1, value))); return null; },
    toggle: (_id, tg) => { if (tg !== "mute") return "Performance Keys only has a mute switch"; deps.setMuted(!deps.isMuted()); return null; },
    reset: (_id, what) => { if (what !== "volume" && what !== "all") return "Nothing to reset"; deps.setVolume(0.5); return null; },
    level: () => deps.level(),
    subscribe: n.add,
  };
}

export interface VocalDeps {
  getState(): { settings: { monitor: boolean; monitorLevel: number }; input: { open: boolean }; level: { peak: number } };
  setSettings(patch: { monitor?: boolean; monitorLevel?: number }): void;
  subscribe(listener: () => void): () => void;
}

export function vocalProvider(deps: VocalDeps): MixerProvider {
  const ch: MixerChannel = {
    id: "vocal",
    label: "Vocal",
    short: "VOX",
    group: "studio",
    params: { volume: GAIN_FADER },
    toggles: ["mute"],
    meter: "input",
    note: "Volume = Vocal Studio's monitor level. Mute = monitoring OFF. Controllers never switch live mic monitoring ON (feedback risk): do that in Vocal Studio, which checks for headphones. Meter = the microphone after trim.",
  };
  const n = listeners();
  let sig = "";
  deps.subscribe(() => {
    const s = deps.getState();
    const next = `${s.input.open}|${s.settings.monitor}|${s.settings.monitorLevel}`;
    if (next !== sig) {
      sig = next;
      n.fire();
    }
  });
  return {
    id: "vocal",
    channels: () => [ch],
    state(id) {
      if (id !== "vocal") return null;
      const s = deps.getState();
      return {
        unavailable: s.input.open ? null : "No microphone input is open (Vocal Studio)",
        values: { volume: Math.min(1, s.settings.monitorLevel) },
        toggles: { mute: !s.settings.monitor },
        owners: {},
        disabled: s.settings.monitor ? {} : { mute: "Monitoring is off — switch it on in Vocal Studio (it checks for headphones first)" },
      };
    },
    set(_id, param, value) {
      if (param !== "volume") return "Vocal only has a monitor level";
      deps.setSettings({ monitorLevel: Math.max(0, Math.min(1, value)) });
      return null;
    },
    toggle(_id, t) {
      if (t !== "mute") return "Vocal has no such switch";
      if (!deps.getState().settings.monitor) return "Monitoring is off — switch it on in Vocal Studio (it checks for headphones first)";
      deps.setSettings({ monitor: false });
      return null;
    },
    reset: () => "Nothing to reset on Vocal",
    level: () => {
      const s = deps.getState();
      return s.input.open ? s.level.peak : null;
    },
    subscribe: n.add,
  };
}

/**
 * Command-bus actions for the studio channels (catalogue: mixer.sampler.*, mixer.looper.*, mixer.vocal.*), so
 * MIDI Learn, the keyboard and any controller reach them too. They go through the registry (availability,
 * safety: the Vocal action can only switch monitoring OFF).
 */
export function registerMixerBusActions(bus: { handle(action: string, fn: (v: number) => void): void }, registry: MixerRegistry, warn: (msg: string) => void = () => undefined): void {
  const report = (why: string | null) => {
    if (why) warn(why);
  };
  const pressed = (fn: () => void) => (v: number) => {
    if (v > 0) fn();
  };
  bus.handle("mixer.sampler.volume", (v) => report(registry.set("sampler", "volume", v)));
  bus.handle("mixer.looper.volume", (v) => report(registry.set("looper", "volume", v)));
  bus.handle("mixer.looper.mute", pressed(() => report(registry.toggle("looper", "mute"))));
  bus.handle("mixer.vocal.monitor.level", (v) => report(registry.set("vocal", "volume", v)));
  bus.handle("mixer.vocal.monitor.off", pressed(() => {
    if (registry.state("vocal")?.toggles.mute) return; // already off: never toggles it back on
    report(registry.toggle("vocal", "mute"));
  }));
}

/** Default Channel Mixer columns (left → right) and the second bank (loop tracks). */
export const CHANNEL_MIXER_COLUMNS = ["deck1", "deck2", "deck3", "deck4", "sampler", "looper", "vocal", "master"] as const;
export const LOOPER_TRACK_COLUMNS = Array.from({ length: LOOPER_TRACK_SLOTS }, (_, i) => `looper.track${i + 1}`);
/** Every channel id a pad action may name (validation for profiles and imports). */
export const MIXER_CHANNEL_IDS: readonly string[] = [...CHANNEL_MIXER_COLUMNS, "headphones", "crossfader", ...LOOPER_TRACK_COLUMNS];
