import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { RemoteBridge, RemoteStatusDto } from "../../remote/bridge";

/** The desktop bridge's remote namespace, or null in browser mode. */
export function useRemoteBridge(): RemoteBridge | null {
  const { platform } = useApp();
  return platform.kind === "desktop" ? (window.dbdjDesktop?.remote ?? null) : null;
}

/** Live Remote Access status (pushed by the main process; a 1 s refresh keeps the PIN countdown honest). */
export function useRemoteStatus(): RemoteStatusDto | null {
  const bridge = useRemoteBridge();
  const [status, setStatus] = useState<RemoteStatusDto | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.status().then((s) => alive && setStatus(s)).catch(() => undefined);
    const off = bridge.onStatus((s) => alive && setStatus(s));
    return () => { alive = false; off(); };
  }, [bridge]);
  return status;
}
