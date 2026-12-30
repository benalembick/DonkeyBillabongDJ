/**
 * Launchpad Phase 2C: Channel Mixer, EQ Mixer, Filter & Pan, FX Mixer, Performance Mixer and Audio Meter
 * Bridge, driven through the same input() as the hardware and the Virtual Launchpad, on the real engine and
 * the shared mixer registry. Also: navigation, two-deck fallback, persistence/import, physical/virtual
 * parity, disconnection, and MIDI traffic with every meter live (real MK2 session, fake transport).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./helpers/launchpadHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { SEMANTIC } from "../src/controllers/launchpad/registry";
import { AUTOMATION_COLOUR } from "../src/controllers/launchpad/mixerActions";
import { scaleHex } from "../src/controllers/launchpad/palette";
import { faderToGain, eqKnobToDb } from "../src/core/engine/mixerMath";
import { Mk2Session } from "../src/controllers/launchpad/Mk2Driver";

let h: Harness;
const DECK_A = "#3070ff";
const press = (id: string, source: "hardware" | "virtual" = "hardware") => h.lp.input(id, true, source);
const release = (id: string, source: "hardware" | "virtual" = "hardware") => h.lp.input(id, false, source);
const tap = (id: string, source: "hardware" | "virtual" = "hardware") => {
  press(id, source);
  release(id, source);
};
const MIXER = topId(TOP.mixer);
const withModifier = (id: string) => {
  press(MIXER);
  tap(id);
  release(MIXER);
};
const led = (id: string) => {
  h.frame();
  return h.lp.getFrame()[id];
};
const column = (col: number) => {
  h.frame();
  return [0, 1, 2, 3, 4, 5, 6, 7].map((r) => h.lp.getFrame()[padId(r, col)].colour);
};
const ch = (d: number) => h.engine.getState().mixer.channels[d];
const dB = (fader: number) => Math.round(20 * Math.log10(faderToGain(fader)) * 10) / 10;
const OFF = "#000000";

beforeEach(async () => {
  h = await createHarness({ loadDecks: 2 });
  h.lp.setColours({ decks: [DECK_A, "#ff7040", "#30d060", "#a050ff"] });
});

describe("Channel Mixer", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.channelMixer));

  it("eight volume faders: top = unity, bottom = silent, perceptual dB steps", () => {
    tap(padId(7, 0));
    expect(ch(0).volume).toBe(0);
    tap(padId(2, 0)); // pad 5 from the bottom
    expect(dB(ch(0).volume)).toBe(-6);
    tap(padId(0, 0));
    expect(ch(0).volume).toBe(1);
    tap(padId(1, 1));
    expect(dB(ch(1).volume)).toBe(-3);
  });

  it("the column shows the actual value — also when another controller moved it", () => {
    h.bus.send("mixer.channel1.volume", Math.sqrt(Math.pow(10, -6 / 20))); // e.g. the DDJ-SB fader
    expect(column(0)).toEqual([OFF, OFF, DECK_A, scaleHex(DECK_A, 0.35), scaleHex(DECK_A, 0.35), scaleHex(DECK_A, 0.35), scaleHex(DECK_A, 0.35), scaleHex(SEMANTIC.warning, 0.1)]);
    h.bus.send("mixer.channel1.volume", 0);
    expect(column(0)[7]).toBe(SEMANTIC.warning); // silent
  });

  it("Mixer + pad = 1 dB fine step towards that pad", () => {
    tap(padId(2, 0)); // −6 dB
    withModifier(padId(0, 0));
    expect(dB(ch(0).volume)).toBe(-5);
    withModifier(padId(7, 0));
    expect(dB(ch(0).volume)).toBe(-6);
    // The active profile is unchanged by the modifier.
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.channelMixer);
  });

  it("side button mutes (press again to restore); muted faders show dim red", () => {
    tap(sideId(0));
    expect(ch(0).mute).toBe(true);
    expect(column(0)[0]).toBe(scaleHex("#ff1000", 0.6));
    tap(sideId(0));
    expect(ch(0).mute).toBe(false);
  });

  it("Mixer + side = CUE (PFL) with 4-output routing; refused without", () => {
    withModifier(sideId(0));
    expect(ch(0).pfl).toBe(false);
    expect(h.lp.getEvents().find((e) => e.button === sideId(0) && e.pressed)?.result).toBe("unavailable");
    h.audio.routing = "quad";
    withModifier(sideId(0));
    expect(ch(0).pfl).toBe(true);
  });

  it("master is never muted from the Launchpad; its fader works", () => {
    expect(h.lp.assignmentFor(sideId(7))).toBeNull();
    tap(padId(3, 7));
    expect(dB(h.engine.getState().mixer.masterLevel)).toBe(-10);
  });

  it("two-deck mode: decks C/D are dark and inactive; four-deck: live", () => {
    expect(column(2).every((c) => c === OFF)).toBe(true);
    tap(padId(7, 2));
    expect(ch(2).volume).toBe(1);
    h.workspace.setDeckMode(4);
    expect(column(2)[0]).toBe("#30d060");
    tap(padId(7, 2));
    expect(ch(2).volume).toBe(0);
  });

  it("studio columns: Sampler pad volume, Looper output; Vocal dark without a mic input", () => {
    tap(padId(4, 4));
    expect(Math.round(20 * Math.log10(h.studios.padVolume))).toBe(-15);
    tap(sideId(5));
    expect(h.studios.looperOutput.muted).toBe(true);
    expect(column(6).every((c) => c === OFF)).toBe(true);
    tap(sideId(4));
    expect(h.sampler.calls).toContain("stopall");
  });

  it("▼ bank 2: the loop tracks (mute on the side, Mixer + side = solo); missing tracks dark", () => {
    tap(topId(TOP.down));
    tap(padId(0, 1));
    expect(h.studios.tracks[1].volume).toBe(1);
    withModifier(sideId(0));
    expect(h.studios.tracks[0].solo).toBe(true);
    expect(column(3).every((c) => c === OFF)).toBe(true);
  });

  it("physical and virtual presses do the same thing", () => {
    tap(padId(5, 0), "virtual");
    const v = ch(0).volume;
    tap(padId(0, 0), "hardware");
    tap(padId(5, 0), "hardware");
    expect(ch(0).volume).toBe(v);
  });

  it("a Launchpad disconnect leaves the mixer exactly as it is (no un-muting, no resets)", () => {
    tap(sideId(1));
    tap(padId(4, 0));
    const before = structuredClone(h.engine.getState().mixer);
    h.lp.releaseAll("hardware");
    expect(h.engine.getState().mixer).toEqual(before);
  });
});

describe("EQ Mixer", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.eqMixer));

  it("High / Mid / Low pages on side 1–3; the middle pads are exactly flat", () => {
    tap(padId(0, 0)); // High +6
    expect(eqKnobToDb(ch(0).eqHigh)).toBeCloseTo(6);
    tap(sideId(2)); // Low page
    expect(h.lp.getSnapshot().bank).toBe(2);
    tap(padId(7, 1));
    expect(eqKnobToDb(ch(1).eqLow)).toBe(-40);
    tap(padId(4, 1));
    expect(ch(1).eqLow).toBe(0.5);
    expect(eqKnobToDb(ch(1).eqLow)).toBe(0);
    expect(led(padId(3, 1)).colour).toBe(scaleHex("#ffffff", 0.9));
  });

  it("kill, reset band, reset all bands (columns 5–8); Mixer + bottom pad = kill", () => {
    tap(padId(0, 4)); // High kill deck A
    expect(ch(0).killHigh).toBe(true);
    tap(padId(1, 4)); // reset High
    expect(ch(0).killHigh).toBe(false);
    withModifier(padId(7, 0)); // Mixer + bottom pad
    expect(ch(0).killHigh).toBe(true);
    h.bus.send("mixer.channel1.eq.mid", 0.9);
    tap(padId(2, 4)); // all bands flat
    expect(ch(0)).toMatchObject({ eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, killHigh: false });
  });

  it("columns 5–8 hold no faders for Sampler/Looper/Vocal/Master: they have no EQ", () => {
    for (const r of [3, 4, 5, 6]) expect(h.lp.assignmentFor(padId(r, 5))).toBeNull();
  });

  it("Auto DJ mid-transition: the band shows violet and needs the Mixer modifier (explicit takeover)", () => {
    h.autoDj.transitioning = true;
    h.bus.send("deck1.play"); // any engine change refreshes
    expect(led(padId(3, 0)).colour).toBe(AUTOMATION_COLOUR);
    tap(padId(0, 0));
    expect(ch(0).eqHigh).toBe(0.5);
    withModifier(padId(0, 0)); // fine step up + takeover
    expect(ch(0).eqHigh).toBeGreaterThan(0.5);
    expect(h.engine.getState().autoEq[0].highActive).toBe(false);
  });
});

describe("Filter & Pan", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.filterPan));

  it("filter page: up = high-pass, down = low-pass, middle = open; reset", () => {
    tap(padId(0, 0));
    expect(ch(0).filter).toBe(1);
    tap(padId(7, 0));
    expect(ch(0).filter).toBe(0);
    tap(padId(0, 4));
    expect(ch(0).filter).toBe(0.5);
  });

  it("pan page: up = right, down = left, middle = exact centre; steps and fine", () => {
    tap(sideId(1));
    tap(padId(0, 1));
    expect(ch(1).pan).toBe(1);
    expect(h.audio.channels[1].panL).toBe(0);
    tap(padId(3, 1));
    expect(ch(1).pan).toBe(0.5);
    tap(padId(1, 5)); // step right: the next fader position
    expect(ch(1).pan).toBeCloseTo(4 / 6, 12);
    withModifier(padId(2, 5)); // fine step left
    expect(ch(1).pan).toBeCloseTo(Math.round((4 / 6 - 1 / 64) * 64) / 64, 9);
    tap(padId(0, 5)); // centre
    expect(ch(1).pan).toBe(0.5);
  });
});

describe("FX Mixer", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.fxMixer));
  const fx = (u: number) => h.engine.getState().fx[u];

  it("page 1: level and slot parameter faders; side buttons switch slots and reset", () => {
    tap(padId(0, 0));
    expect(fx(0).mix).toBe(1);
    tap(padId(7, 5));
    expect(fx(1).slots[0].param).toBe(0);
    tap(sideId(0));
    expect(fx(0).slots[0].on).toBe(true);
    tap(sideId(3));
    expect(fx(0).slots.every((s) => !s.on)).toBe(true);
    expect(fx(0).mix).toBe(0.5);
  });

  it("page 2: deck assignment shown in deck colours, target and effect choice", () => {
    tap(topId(TOP.down));
    expect(led(padId(1, 4)).colour).toBe(DECK_A); // FX1 feeds deck A
    tap(padId(1, 5)); // assign deck B to FX1
    expect(fx(0).decks[1]).toBe(true);
    const type = fx(0).slots[1].type;
    tap(padId(1, 1)); // slot 2 next effect
    expect(fx(0).slots[1].type).not.toBe(type);
    tap(padId(0, 3));
    expect(fx(0).target).toBe("vocals");
  });

  it("an FX unit used by Auto DJ's Echo Out is violet and refused", () => {
    h.autoDj.echoUnit = 0;
    h.bus.send("deck1.play");
    expect(led(padId(4, 0)).colour).toBe(AUTOMATION_COLOUR); // the level's cap pad (50 %)
    tap(padId(7, 0));
    expect(fx(0).mix).toBe(0.5);
    tap(padId(7, 4)); // FX2 is free
    expect(fx(1).mix).toBe(0);
  });
});

describe("Performance Mixer", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.performanceMixer));

  it("two columns per deck: kills, play, CUE, mute, filter, pan, volume, effects", () => {
    tap(padId(0, 0));
    expect(ch(0).killHigh).toBe(true);
    withModifier(padId(0, 0)); // Mixer + kill = reset that band
    expect(ch(0).killHigh).toBe(false);
    tap(padId(0, 1));
    expect(h.engine.getState().decks[0].playing).toBe(true);
    tap(padId(3, 3));
    expect(ch(1).mute).toBe(true);
    tap(padId(4, 0));
    expect(ch(0).filter).toBeLessThan(0.5);
    withModifier(padId(4, 0));
    expect(ch(0).filter).toBe(0.5);
    tap(padId(5, 1));
    expect(ch(0).pan).toBeCloseTo(4 / 6, 12);
    tap(padId(6, 0));
    expect(dB(ch(0).volume)).toBe(-3);
    tap(padId(7, 0));
    expect(h.engine.deckFxActive(0, "echo")).toBe(true);
    tap(padId(7, 1));
    expect(h.engine.deckFxActive(0, "echo")).toBe(false);
  });

  it("decks C/D are dark in 2 DECK mode", () => {
    h.frame();
    for (let r = 0; r < 8; r++) for (const c of [4, 5, 6, 7]) expect(h.lp.getFrame()[padId(r, c)].colour).toBe(OFF);
  });
});

describe("Audio Meter Bridge", () => {
  beforeEach(() => h.lp.selectProfile(PROFILE_IDS.meterBridge));
  const lin = (db: number) => Math.pow(10, db / 20);

  it("columns follow the measured levels (dBFS), refreshed live without any state change", () => {
    h.audio.levels = { channels: [lin(-20), 0, 0, 0], master: lin(-5), buses: {} };
    h.timers.advance(60);
    const a = column(0);
    expect(a.slice(4)).toEqual([scaleHex("#00ff30", 0.55), scaleHex("#00ff30", 0.55), scaleHex("#00ff30", 0.55), scaleHex("#00ff30", 0.55)]);
    expect(a[0]).toBe(OFF);
    const m = column(7);
    expect(m[2]).toBe(scaleHex("#ffa000", 0.55)); // −6 dBFS: amber
    expect(m[0]).toBe(OFF); // not clipping
  });

  it("red only at full scale; the clip light latches; pressing a meter clears it without touching audio", () => {
    h.audio.levels = { channels: [1.0, 0, 0, 0], master: 0.5, buses: {} };
    h.timers.advance(60);
    expect(column(0)[0]).toBe("#ff0000");
    h.audio.levels = { channels: [0.01, 0, 0, 0], master: 0.5, buses: {} };
    h.timers.advance(500);
    expect(column(0)[0]).toBe("#ff0000"); // latched
    const before = structuredClone(h.engine.getState().mixer);
    const dispatched: string[] = [];
    h.bus.on("dispatched", (c) => dispatched.push(c.action));
    tap(padId(3, 0));
    expect(column(0)[0]).toBe(OFF);
    expect(h.engine.getState().mixer).toEqual(before);
    expect(dispatched).toEqual([]);
  });

  it("unavailable channels stay dark; a live silent channel keeps a faint base", () => {
    h.timers.advance(60);
    expect(column(2).every((c) => c === OFF)).toBe(true); // deck C hidden in 2 DECK mode
    expect(column(6).every((c) => c === OFF)).toBe(true); // Vocal: no input
    expect(column(1)[7]).toBe(scaleHex("#00ff30", 0.06));
  });
});

describe("navigation and profiles", () => {
  it("the mixer profiles are on selector page 2; User 1 / User 2 still go to DJ / Sampler", () => {
    tap(topId(TOP.session));
    tap(topId(TOP.down));
    tap(padId(5, 0)); // row 6 of page 2 = Performance Mixer (Live Performance FX sits after FX Mixer)
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.performanceMixer);
    tap(topId(TOP.user1));
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.dj);
    tap(topId(TOP.user2));
    expect(h.lp.activeProfile().id).toBe(PROFILE_IDS.sampler);
  });

  it("switching profiles never changes audio", () => {
    h.bus.send("mixer.channel1.volume", 0.4);
    const before = structuredClone(h.engine.getState().mixer);
    for (const id of [PROFILE_IDS.channelMixer, PROFILE_IDS.eqMixer, PROFILE_IDS.meterBridge, PROFILE_IDS.dj]) h.lp.selectProfile(id);
    expect(h.engine.getState().mixer).toEqual(before);
  });

  it("custom mixer mappings persist and export/import validates mixer parameters", () => {
    const copy = h.lp.duplicateProfile(PROFILE_IDS.channelMixer, "My mixer")!;
    copy.banks[0].pads[0] = { action: "mixer.fader", params: { channel: "deck2", param: "pan", pad: 7, mode: "set" } };
    expect(h.lp.saveProfile(copy)).toEqual({ ok: true });
    const again = h.makePerformance();
    const saved = again.getProfiles().find((p) => p.id === copy.id)!;
    expect(saved.banks[0].pads[0]?.params).toEqual({ channel: "deck2", param: "pan", pad: 7, mode: "set" });
    const json = again.exportProfile(saved.id)!;
    expect(json).toContain("mixer.fader");
    const ok = again.importProfile(json);
    expect(ok.ok).toBe(true);
    const bad = json.replace(/"channel":\s*"deck2"/, '"channel": "deck9"');
    expect(bad).not.toBe(json);
    const r = again.importProfile(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/channel/i);
  });
});

describe("MIDI traffic with every meter live", () => {
  it("stays incremental and well under MIDI DIN bandwidth at 20 fps; nothing is sent while levels are steady", () => {
    h.lp.selectProfile(PROFILE_IDS.meterBridge);
    h.workspace.setDeckMode(4);
    h.studios.vocal = { ...h.studios.vocal, input: { open: true } };
    const sent: number[][] = [];
    const session = new Mk2Session({ portName: "Launchpad MK2", hasOutput: true, sysex: true, send: (b) => void sent.push(b) }, h.lp, () => undefined, null, h.timers);
    session.identity = "confirmed";
    session.setActive(true);
    const off = h.lp.on("frame", (f) => session.applyFrame(f));
    h.timers.advance(100);
    sent.length = 0;
    // 10 s of music: every channel's level random-walks each 20 ms (faster than the meter refresh).
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const lv = Array.from({ length: 8 }, () => 0.3);
    for (let t = 0; t < 10000; t += 20) {
      for (let i = 0; i < 8; i++) lv[i] = Math.max(0.001, Math.min(0.99, lv[i] * (0.7 + rnd() * 0.6)));
      h.audio.levels = { channels: lv.slice(0, 4), master: lv[7], buses: { studio: lv[4], looper: lv[5] } };
      h.studios.vocal = { ...h.studios.vocal, level: { peak: lv[6] } };
      h.timers.advance(20);
    }
    const bytes = sent.reduce((n, m) => n + m.length, 0);
    const perSecond = bytes / 10;
    const msgsPerSecond = sent.length / 10;
    const leds = sent.reduce((n, m) => n + (m[6] === 0x0b ? (m.length - 8) / 4 : 1), 0) / 10;
    expect(msgsPerSecond).toBeGreaterThan(5); // the meters really are moving
    // MIDI 1.0 DIN carries 3125 bytes/s; the MK2 is USB (much faster), so this is a conservative ceiling.
    expect(perSecond).toBeLessThan(3125);
    expect(sent.length / 10).toBeLessThanOrEqual(21); // at most one RGB message per frame (8 columns ≤ 80 LEDs)
    // Steady levels: once peaks settle, nothing changes, nothing is sent.
    h.audio.levels = { channels: [0.2, 0.2, 0.2, 0.2], master: 0.2, buses: { studio: 0.2, looper: 0.2 } };
    h.studios.vocal = { ...h.studios.vocal, level: { peak: 0.2 } };
    h.timers.advance(4000);
    sent.length = 0;
    h.timers.advance(2000);
    expect(sent.length).toBe(0);
    off();
    console.log(`[meter MIDI] ${Math.round(perSecond)} bytes/s, ${msgsPerSecond.toFixed(1)} msgs/s, ${leds.toFixed(1)} LED updates/s while moving; ${(sent.length / 2).toFixed(1)} msgs/s steady`);
  });
});
