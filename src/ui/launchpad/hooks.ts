import { useCallback, useEffect, useState } from "react";
import { useApp } from "../context";
import { useFrameStore } from "../hooks";
import type { InputEvent, LaunchpadSnapshot } from "../../controllers/launchpad/LaunchpadPerformance";
import type { LedFrame } from "../../controllers/launchpad/types";

/** Profile/bank/device state (re-renders at most once per animation frame). */
export function useLaunchpad(): LaunchpadSnapshot {
  const { launchpad } = useApp();
  return useFrameStore(
    useCallback((cb) => launchpad.on("change", cb), [launchpad]),
    () => launchpad.getSnapshot(),
  );
}

/** Current LED frame (the same one sent to the hardware). */
export function useLaunchpadFrame(): LedFrame {
  const { launchpad } = useApp();
  return useFrameStore(
    useCallback((cb) => launchpad.on("frame", cb), [launchpad]),
    () => launchpad.getFrame(),
  );
}

/** Recent Launchpad input events (newest first), refreshed at most every 150 ms. */
export function useLaunchpadEvents(limit = 60): readonly InputEvent[] {
  const { launchpad } = useApp();
  const [events, setEvents] = useState(() => launchpad.getEvents().slice(0, limit));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = launchpad.on("input", () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setEvents(launchpad.getEvents().slice(0, limit));
      }, 150);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [launchpad, limit]);
  return events;
}

export function identityText(identity: string): string {
  switch (identity) {
    case "confirmed":
      return "Identity confirmed";
    case "assumed":
      return "Not confirmed — trusted by port name";
    case "checking":
      return "Checking identity…";
    case "unconfirmed":
      return "Identity not confirmed — idle";
    default:
      return "Not a Launchpad MK2";
  }
}
