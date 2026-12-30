import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { App } from "../app/createApp";
import type { EngineState } from "../core/engine/DJEngine";
import type { LibraryState } from "../library/LibraryStore";
import { useFrameStore } from "./hooks";
import type { AppService, TopicUpdate } from "../distributed/service";
import type { DesktopOps } from "../distributed/live/ops";

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("AppContext missing");
  return app;
}

export function useEngineState(): EngineState {
  const { engine } = useApp();
  return useFrameStore(
    useCallback((cb) => engine.on("state", cb), [engine]),
    () => engine.getState(),
  );
}

export function useLibraryState(): LibraryState {
  const { library } = useApp();
  return useFrameStore(
    useCallback((cb) => library.on("change", cb), [library]),
    () => library.getState(),
  );
}

/** Dispatch helper for UI controls. */
export function useSend(): (action: string, value?: number) => void {
  const { bus } = useApp();
  return useCallback((action: string, value = 1) => void bus.send(action, value, "ui"), [bus]);
}

/** The common application service: local adapter today; a RemoteAdapter when this computer is a Desktop Remote. */
export function useAppService(): AppService<DesktopOps> {
  return useApp().service;
}

/** Live, revisioned master state for a topic. `stale` is true while the link is down or resynchronising. Null until the first snapshot. */
export function useTopic<S>(topic: string): TopicUpdate<S> | null {
  const service = useAppService();
  const [u, setU] = useState<TopicUpdate<S> | null>(null);
  useEffect(() => service.subscribe<S>(topic, setU), [service, topic]);
  return u;
}
