/** Live FX panel: server-render smoke test (no DOM in the unit project) with a real LiveFx service. */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// useFrameStore has no server snapshot; the panel only needs the active profile id from it.
vi.mock("../src/ui/launchpad/hooks", () => ({ useLaunchpad: () => ({ profile: { id: "other" } }) }));

import { AppContext } from "../src/ui/context";
import { LaunchpadLiveFxPanel } from "../src/ui/launchpad/LaunchpadLiveFxPanel";
import { LiveFx } from "../src/controllers/launchpad/liveFx";
import type { App } from "../src/app/createApp";
import type { PerformanceHost } from "../src/controllers/launchpad/types";

const host = {
  dispatch: () => true, hasAction: () => true, deckCount: 4,
  deck: (i: number) => ({ status: "ready", playing: i === 1, hasBpm: true, blocked: null, pitchShift: 0, roll: null }),
  deckInWorkspace: () => true, feedback: () => 0, samplerSlots: () => [], beatClock: () => null, subscribe: () => () => undefined,
} as unknown as PerformanceHost;

describe("Live FX panel", () => {
  it("renders target, mode, build length, test buttons, status and the eight combination tabs", () => {
    const fx = new LiveFx(host, { get: () => null, set: () => undefined });
    const app = { launchpad: { liveFx: () => fx, selectProfile: () => true, on: () => () => undefined, getSnapshot: () => ({ profile: { id: "other" } }) } } as unknown as App;
    const html = renderToString(createElement(AppContext.Provider, { value: app }, createElement(LaunchpadLiveFxPanel))).replace(/<!-- -->/g, "");
    for (const text of ["Effect target", "Activation mode", "Hold", "Latch", "Test flanger", "Test pitch +12", "Reset FX", "Ready · No performance effects active", "Acting on: Deck B", "Show profile on the Launchpad", "The Drop", "Goodbye", "+ Add step", "Save"]) expect(html, text).toContain(text);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(8);
  });
});
