/**
 * Phase L5D: hybrid DJ + lighting Launchpad profiles, the integration pad actions (Auto DJ transport,
 * lighting-only transition controls, track lighting), and the integrated ownership summary.
 * The fake bridge is never armed here; arming is asserted to stay off.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "./helpers/lightingHarness";
import { MemoryStorage } from "./helpers/launchpadHarness";
import { padId, sideId, topId, TOP } from "../src/controllers/launchpad/surface";
import { factoryProfile, factoryProfileList, profileCategory, PROFILE_IDS, CATEGORY_LABELS } from "../src/controllers/launchpad/profiles";
import { LaunchpadPerformance } from "../src/controllers/launchpad/LaunchpadPerformance";
import { createPerformanceHost } from "../src/controllers/launchpad/host";
import type { AutoDjControl, AutoDjSettingsView } from "../src/controllers/launchpad/integrationActions";
import { ShowStudio } from "../src/lighting/show/ShowStudio";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../src/lighting/integration/DjLightingIntegration";
import { DEFAULT_INTEGRATION } from "../src/lighting/integration/types";
import { ownershipSummary, topOwner, OWNER_LAYERS } from "../src/lighting/integration/ownership";
import { Emitter } from "../src/core/events";
import { DEFAULT_AUTO_EQ } from "../src/autodj/autoEq";

const HYBRID = [PROFILE_IDS.djLighting, PROFILE_IDS.autoDjLighting, PROFILE_IDS.stemsLighting, PROFILE_IDS.transitionLighting, PROFILE_IDS.setLighting, PROFILE_IDS.hybridCreative];
const L6_HYBRID = [...HYBRID, PROFILE_IDS.avPerformance];

class FakeAutoDj extends Emitter<{ change: void }> implements AutoDjControl {
  calls: string[] = [];
  status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING" = "ACTIVE";
  settings: AutoDjSettingsView = { style: "smart", bars: "auto", autoEq: { ...DEFAULT_AUTO_EQ }, preparedTransitions: true };
  getState() {
    return { status: this.status, message: "", preparing: false, settings: this.settings };
  }
  configure(p: Partial<AutoDjSettingsView>) {
    this.calls.push(`configure:${JSON.stringify(p)}`);
    this.settings = { ...this.settings, ...p };
  }
  pause() {
    this.calls.push("pause");
  }
  resume() {
    this.calls.push("resume");
  }
  skip() {
    this.calls.push("skip");
  }
  stop() {
    this.calls.push("stop");
  }
}

describe("hybrid factory profiles (pure)", () => {
  it("keeps the six L5 hybrids and adds the L6 A/V profile in the same category", () => {
    const ids = factoryProfileList().map((p) => p.id);
    expect(ids.filter((id) => profileCategory(factoryProfile(id)!) === "hybrid")).toEqual(L6_HYBRID);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of L6_HYBRID) expect(profileCategory(factoryProfile(id)!)).toBe("hybrid");
    expect(CATEGORY_LABELS.hybrid).toMatch(/Hybrid/);
    expect(factoryProfile(PROFILE_IDS.dj)!.name).toBe("DJ Performance"); // untouched
  });

  it("side button 8 is lighting BLACKOUT on every bank of every hybrid profile", () => {
    for (const id of HYBRID)
      for (const bank of factoryProfile(id)!.banks) {
        expect(bank.side[7]).toMatchObject({ action: "lighting.control", params: { control: "blackout.on" } });
        expect(bank.side[7]?.modifier).toMatchObject({ action: "lighting.control", params: { control: "blackout.off" } });
      }
  });

  it("stopping Auto DJ is never a plain press — only Mixer + pad", () => {
    for (const id of HYBRID)
      for (const bank of factoryProfile(id)!.banks) for (const p of [...bank.pads, ...bank.side]) if (p) expect(p.action).not.toBe("autodj.stop");
  });

  it("DJ + Lighting and Stems + Lighting bank 2 drive decks C / D", () => {
    const dl = factoryProfile(PROFILE_IDS.djLighting)!;
    expect(dl.banks[1].pads[0]).toMatchObject({ action: "deck.hotcue", params: { deck: 2, slot: 1 } });
    expect(dl.banks[1].side[0]).toMatchObject({ action: "deck.play", params: { deck: 2 } });
    const sl = factoryProfile(PROFILE_IDS.stemsLighting)!;
    expect(sl.banks[1].pads[0]).toMatchObject({ action: "stem.mute", params: { deck: 2 } });
  });

  it("Hybrid Creative exposes only the supported shared Live Looper actions", () => {
    const pads = factoryProfile(PROFILE_IDS.hybridCreative)!.banks[0].pads;
    const looper = [4, 5, 6, 7].flatMap((r) => [0, 1, 2, 3].map((c) => pads[r * 8 + c]));
    expect(looper.filter(Boolean).map((p) => p?.params?.command)).toEqual(["looper.record", "looper.overdub", "looper.play", "looper.stop", "looper.mute", "looper.solo", "looper.undo", "looper.redo", "looper.clear"]);
  });
});

describe("integration pad actions", () => {
  let r: LightingRig;
  let shows: ShowStudio;
  let dj: DjLightingIntegration;
  let lp: LaunchpadPerformance;
  let auto: FakeAutoDj;
  let snap: AutoDjSnapshot;
  let decks: DjDeckSnapshot[];
  let setShow: string | null;
  const deck = (ref: string | null): DjDeckSnapshot => ({ ready: !!ref, playing: !!ref, ref, title: ref, outputGain: 1, assign: "A", hotcues: [], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] });
  const press = (id: string) => lp.input(id, true, "hardware");
  const release = (id: string) => lp.input(id, false, "hardware");
  const tap = (id: string) => {
    press(id);
    release(id);
  };
  const MIXER = topId(TOP.mixer);
  const withMixer = (id: string) => {
    press(MIXER);
    tap(id);
    release(MIXER);
  };
  const led = (id: string) => {
    r.h.frame();
    return lp.getFrame()[id];
  };
  const run = (s: number) => {
    for (let i = 0; i < Math.round(s * 40); i++) {
      r.h.timers.advance(25);
      r.tick();
    }
  };

  beforeEach(async () => {
    r = await createLightingRig();
    auto = new FakeAutoDj();
    snap = { status: "ACTIVE", deck: 0, current: "a", next: "b", transition: null, nextSeconds: 60, message: "" };
    decks = [deck("a"), deck("b")];
    setShow = null;
    shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now() });
    dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0, masterDeck: () => snap.deck, autoDj: () => snap, trackLighting: () => null, setShowFor: () => setShow } });
    lp = new LaunchpadPerformance({ host: createPerformanceHost({ bus: r.h.bus, engine: r.h.engine, production: r.h.sampler, workspace: r.h.workspace, lighting: r.lx, show: shows, dj, autoDj: auto, now: () => r.h.timers.now() }), log: r.h.log, storage: new MemoryStorage(), timers: r.h.timers });
  });

  it("every hybrid profile validates against the real registry and saves", () => {
    for (const id of HYBRID) {
      lp.selectProfile(id);
      expect(lp.saveProfile(structuredClone(lp.getProfiles().find((p) => p.id === id)!))).toEqual({ ok: true });
    }
  });

  it("blackout (side 8) affects lighting only: the playing deck keeps playing and deck pads stay usable", () => {
    lp.selectProfile(PROFILE_IDS.djLighting);
    r.h.bus.send("deck1.play");
    expect(r.h.engine.getState().decks[0].playing).toBe(true);
    tap(sideId(7));
    expect(r.lx.isBlackout()).toBe(true);
    expect(r.h.engine.getState().decks[0].playing).toBe(true);
    expect(led(padId(0, 0))?.colour).not.toBe("#000000"); // hot cue pad still lit / available
    expect(r.svc.isArmed()).toBe(false);
  });

  it("Auto DJ + Lighting: HOLD pauses (never stops); Mixer + HOLD stops; RESUME / MIX NOW; settings pads", () => {
    lp.selectProfile(PROFILE_IDS.autoDjLighting);
    tap(padId(0, 0));
    expect(auto.calls).toEqual(["pause"]);
    withMixer(padId(0, 0));
    expect(auto.calls).toEqual(["pause", "stop"]);
    tap(padId(0, 1));
    tap(padId(0, 2));
    expect(auto.calls.slice(2)).toEqual(["resume", "skip"]);
    tap(padId(1, 2)); // crossfade
    expect(auto.settings.style).toBe("crossfade");
    tap(padId(0, 6)); // Auto EQ toggle
    expect(auto.settings.autoEq.enabled).toBe(!DEFAULT_AUTO_EQ.enabled);
    expect(led(padId(1, 2))?.colour).toBe("#40e0ff");
  });

  it("lighting mode / enable pads change the integration config and never arm output", () => {
    lp.selectProfile(PROFILE_IDS.autoDjLighting);
    tap(padId(2, 5)); // hybrid
    tap(padId(2, 6)); // DJ LIGHT on
    expect(dj.config().autoDj.mode).toBe("hybrid");
    expect(dj.config().enabled).toBe(true);
    expect(r.svc.isArmed()).toBe(false);
  });

  it("transition LIGHTING hold / release / finish never touch the Auto DJ audio transition", () => {
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "hybrid" } });
    lp.selectProfile(PROFILE_IDS.transitionLighting);
    tap(padId(3, 4)); // no transition yet: refused politely
    expect(dj.lightingControlState()).toBeNull();
    snap = { ...snap, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.3, incoming: "b", preparedId: null } };
    run(0.1);
    expect(dj.transition().state).toMatch(/started|progressing/);
    tap(padId(3, 4)); // L HOLD
    expect(dj.lightingControlState()).toBe("hold");
    expect(led(padId(3, 4))?.colour).toBeTruthy();
    tap(padId(3, 6)); // L RELEASE
    expect(dj.lightingControlState()).toBe("release");
    tap(padId(3, 7)); // L FINISH
    expect(dj.lightingControlState()).toBe("finish");
    tap(padId(3, 5)); // L RESUME
    expect(dj.lightingControlState()).toBeNull();
    expect(auto.calls).toEqual([]); // audio never paused, stopped or skipped
    expect(r.svc.isArmed()).toBe(false);
  });

  it("a new transition clears a lighting-only control from the previous one", () => {
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "hybrid" } });
    snap = { ...snap, status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.3, incoming: "b", preparedId: null } };
    run(0.1);
    dj.lightingControl("release");
    snap = { ...snap, status: "ACTIVE", deck: 1, current: "b", next: "c", transition: null };
    run(0.1);
    snap = { ...snap, status: "TRANSITIONING", transition: { outDeck: 1, inDeck: 0, progress: 0.1, incoming: "c", preparedId: null } };
    run(0.1);
    expect(dj.lightingControlState()).toBeNull();
  });

  it("NOW / NEXT track lighting: readiness LED; press LOADS the show stopped (no deck, no set started); Mixer → preview", () => {
    const s = shows.createShow({ name: "B show" }, 0)!;
    setShow = s.id;
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "setShow" } });
    lp.selectProfile(PROFILE_IDS.setLighting);
    const sent: string[] = [];
    r.h.bus.on("dispatched", (c: { action: string }) => sent.push(c.action));
    tap(padId(1, 1)); // NEXT LX
    expect(shows.transport.showId).toBe(s.id);
    expect(shows.transport.playing).toBe(false);
    expect(shows.transport.target).toBe("live");
    expect(sent.filter((a) => /^deck\d\.play$/.test(a))).toEqual([]);
    withMixer(padId(1, 1));
    expect(shows.transport.target).toBe("preview");
    expect(auto.calls).toEqual([]);
  });

  it("an unavailable Auto DJ (off) leaves its pads dark / refused, lighting still works", () => {
    auto.status = "OFF";
    lp.selectProfile(PROFILE_IDS.autoDjLighting);
    tap(padId(0, 0));
    expect(auto.calls).toEqual([]);
    tap(padId(6, 0)); // scene pad — lighting unaffected by Auto DJ being off
    expect(r.lx.isBlackout()).toBe(false);
  });
});

describe("integrated ownership summary", () => {
  it("lists every layer in precedence order and reports what is active", async () => {
    const r = await createLightingRig();
    const shows = new ShowStudio({ lx: r.lx, host: r.svc, scheduler: r.h.scheduler, now: () => r.h.timers.now() });
    const snap: AutoDjSnapshot = { status: "TRANSITIONING", deck: 0, current: "a", next: "b", transition: { outDeck: 0, inDeck: 1, progress: 0.4, incoming: "b", preparedId: null }, nextSeconds: null, message: "" };
    const decks: DjDeckSnapshot[] = [];
    const dj = new DjLightingIntegration({ host: r.svc, lx: r.lx, shows, now: () => r.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0, masterDeck: () => 0, autoDj: () => snap, trackLighting: () => null } });
    let rows = ownershipSummary({ lx: r.lx, shows, dj });
    expect(rows.map((x) => x.layer)).toEqual(OWNER_LAYERS);
    expect(topOwner(rows)).toBeNull();
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "hybrid" } });
    for (let i = 0; i < 4; i++) {
      r.h.timers.advance(25);
      r.tick();
    }
    rows = ownershipSummary({ lx: r.lx, shows, dj });
    expect(rows.find((x) => x.layer === "transition")!.active).toBe(true);
    expect(topOwner(rows)!.layer).toBe("transition");
    dj.lightingControl("release");
    rows = ownershipSummary({ lx: r.lx, shows, dj });
    expect(rows.find((x) => x.layer === "transition")!.active).toBe(false);
    expect(rows.find((x) => x.layer === "transition")!.detail).toMatch(/released/);
    r.lx.setManualOverride(true);
    r.h.bus.send("lighting.blackout");
    rows = ownershipSummary({ lx: r.lx, shows, dj });
    expect(rows[0]).toMatchObject({ layer: "safety", active: true });
    expect(topOwner(rows)!.layer).toBe("manual");
  });
});
