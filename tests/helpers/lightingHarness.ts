/**
 * Lighting test rig (Phase L1): the real LightingService + DmxEngine + LightingPerformance on top of the Launchpad
 * harness (real CommandBus, DJEngine, shared scheduler, manual clock), with a fake main-process bridge that records
 * every transmitted DMX frame. Nothing here touches real lighting hardware.
 */
import { LightingService, type LightingBridge, type LightingConfig } from "../../src/lighting/LightingService";
import { LightingPerformance } from "../../src/lighting/performance/LightingPerformance";
import { LaunchpadPerformance } from "../../src/controllers/launchpad/LaunchpadPerformance";
import { createPerformanceHost } from "../../src/controllers/launchpad/host";
import type { IoStatus } from "../../src/lighting/io";
import type { PatchedFixture } from "../../src/lighting/fixtures";
import { createHarness, MemoryStorage, type Harness } from "./launchpadHarness";
import type { IntelligentLighting } from "../../src/lighting/intelligence/IntelligentLighting";
import type { ShowStudio } from "../../src/lighting/show/ShowStudio";
import type { LaserOutputPolicy } from "../../src/laser/policy";

export class FakeBridge implements LightingBridge {
  saved: unknown;
  frames: { universe: number; data: Uint8Array }[] = [];
  private statusCbs: ((u: number, s: IoStatus) => void)[] = [];
  constructor(public stored: unknown = null) {}
  async load() {
    return this.stored;
  }
  async save(cfg: LightingConfig) {
    this.saved = JSON.parse(JSON.stringify(cfg));
  }
  laserDark: { universe: number; channel: number; value: number }[] = [];
  async configure(_io?: unknown, _exit?: unknown, laserDark?: { universe: number; channel: number; value: number }[]) {
    this.laserDark = laserDark ?? [];
  }
  frame(universe: number, data: Uint8Array) {
    this.frames.push({ universe, data: data.slice() });
  }
  onStatus(cb: (u: number, s: IoStatus) => void) {
    this.statusCbs.push(cb);
    return () => undefined;
  }
  onInput() {
    return () => undefined;
  }
  status(u: number, s: IoStatus) {
    for (const cb of this.statusCbs) cb(u, s);
  }
}

/** Fixtures used across the lighting tests (universe 1). */
export const RIG: PatchedFixture[] = [
  { id: "par1", name: "Front PAR L", defId: "generic/rgb-par", mode: "5-channel (RGB + dimmer + strobe)", universe: 1, address: 1, channelCount: 5 },
  { id: "par2", name: "Front PAR R", defId: "generic/rgbw-par", mode: "6-channel (dimmer + RGBW + strobe)", universe: 1, address: 10, channelCount: 6 },
  { id: "bar1", name: "LED Bar", defId: "generic/led-bar", mode: "12-channel (4 × RGB segments)", universe: 1, address: 20, channelCount: 12 },
  { id: "dim1", name: "Dimmer", defId: "generic/dimmer", mode: "1-channel", universe: 1, address: 40, channelCount: 1 },
  { id: "head1", name: "Spot", defId: "generic/moving-head", mode: "11-channel", universe: 1, address: 50, channelCount: 11 },
];

export interface LightingRig {
  h: Harness;
  svc: LightingService;
  lx: LightingPerformance;
  bridge: FakeBridge;
  lp: LaunchpadPerformance;
  /** One 40 Hz output tick (transmits when armed). */
  tick(): void;
  /** DMX value now computed for channel `ch` (1-based) of universe 1 (what would be transmitted). */
  out(ch: number): number;
  /** A Launchpad on this rig (Phase L3: with the intelligent lighting controller when given). */
  makeLaunchpad(intel?: IntelligentLighting, show?: ShowStudio): LaunchpadPerformance;
}

export async function createLightingRig(opts: { stored?: unknown; fixtures?: PatchedFixture[]; armed?: boolean; laserPolicy?: LaserOutputPolicy } = {}): Promise<LightingRig> {
  const h = await createHarness({ loadDecks: 2 });
  const bridge = new FakeBridge(opts.stored ?? null);
  const audio = { getAnalysisTap: () => null, getLevels: () => ({ channels: [0, 0, 0, 0], master: 0 }) };
  const svc = new LightingService({ bus: h.bus, log: h.log, dj: h.engine, audio, bridge, laserPolicy: opts.laserPolicy });
  await (svc as unknown as { load(): Promise<void> }).load();
  if (!opts.stored) {
    svc.setIo(1, { output: "artnet" });
    for (const f of opts.fixtures ?? RIG) svc.saveFixture(f, true);
  }
  const lx = new LightingPerformance({ host: svc, scheduler: h.scheduler, log: h.log, now: () => h.timers.now() });
  lx.registerBusActions(h.bus);
  if (opts.armed) svc.arm();
  const tick = () => (svc as unknown as { tick(): void }).tick();
  const makeLaunchpad = (intel?: IntelligentLighting, show?: ShowStudio) =>
    new LaunchpadPerformance({ host: createPerformanceHost({ bus: h.bus, engine: h.engine, production: h.sampler, workspace: h.workspace, lighting: lx, intel, show, now: () => h.timers.now() }), log: h.log, storage: new MemoryStorage(), timers: h.timers });
  return { h, svc, lx, bridge, lp: makeLaunchpad(), tick, out: (ch) => svc.engine.compute(1)[ch - 1], makeLaunchpad };
}
