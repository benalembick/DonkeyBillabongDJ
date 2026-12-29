import { afterEach, describe, expect, it } from "vitest";
import { setAllowFlashRestricted, variationAvailability } from "../src/vdj/safety/configGuard";
import { ASSESSMENT_TABLE } from "../src/vdj/presets/assessmentStatus";
import { parseVdjSettings } from "../src/vdj/settings/settings";

const failing = Object.entries(ASSESSMENT_TABLE).filter(([, r]) => r.profiles.performance === "fail").map(([id]) => id);
afterEach(() => setAllowFlashRestricted(false));

describe("allow locked looks (Performance)", () => {
  it("there are looks that fail Performance", () => { expect(failing.length).toBeGreaterThan(0); });
  it("off: they stay restricted", () => {
    for (const id of failing) { const a = variationAvailability(id, "performance"); if (a.state !== "caution") expect(a.state).toBe("restricted"); }
  });
  it("on: Performance allows them as caution, other profiles are unchanged", () => {
    setAllowFlashRestricted(true);
    for (const id of failing) {
      const a = variationAvailability(id, "performance");
      expect(a.state === "restricted").toBe(false);
    }
    const stdFail = Object.entries(ASSESSMENT_TABLE).find(([, r]) => r.profiles.standard === "fail");
    if (stdFail) expect(variationAvailability(stdFail[0], "standard").state).toBe("restricted");
  });
  it("setting defaults on, round-trips and rejects non-boolean", () => {
    expect(parseVdjSettings(null).settings.allowLockedLooks).toBe(true);
    expect(parseVdjSettings(JSON.stringify({ version: 1, allowLockedLooks: false })).settings.allowLockedLooks).toBe(false);
    expect(parseVdjSettings(JSON.stringify({ version: 1, allowLockedLooks: "no" })).settings.allowLockedLooks).toBe(true);
  });
});
