/** Launchpad profile guides: every factory profile is reachable from the dropdown and has a written guide. */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/ui/launchpad/hooks", () => ({ useLaunchpad: () => ({ profile: { id: "other" }, devices: [] }) }));

import { AppContext } from "../src/ui/context";
import { LaunchpadProfilesHelpArticle } from "../src/ui/help/LaunchpadProfilesHelpArticle";
import { PROFILE_GUIDES } from "../src/ui/help/launchpadProfileGuides";
import { factoryProfileList } from "../src/controllers/launchpad/profiles";
import type { App } from "../src/app/createApp";

describe("Launchpad profile guides", () => {
  it("has a guide for every factory profile except the plain-description ones", () => {
    const missing = factoryProfileList().filter((p) => !PROFILE_GUIDES[p.id]).map((p) => p.id);
    expect(missing).toEqual([]);
  });
  it("has no guide for a profile that does not exist", () => {
    const ids = new Set(factoryProfileList().map((p) => p.id));
    expect(Object.keys(PROFILE_GUIDES).filter((id) => !ids.has(id))).toEqual([]);
  });
  it("lists every profile in the dropdown and renders the first guide", () => {
    const app = { launchpad: { selectProfile: () => true } } as unknown as App;
    const html = renderToString(createElement(AppContext.Provider, { value: app }, createElement(LaunchpadProfilesHelpArticle))).replace(/<!-- -->/g, "");
    for (const p of factoryProfileList()) expect(html, p.id).toContain(`value="${p.id}"`);
    expect(html).toContain("Live Performance FX");
    expect(html).toContain("How to use it");
    expect(html).toContain("Show on the Launchpad");
  });
});
