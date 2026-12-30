/**
 * Desktop Remote: lighting status and the Virtual Stage.
 *
 * Output is armed, blackout-controlled and transmitted ONLY on the master; this panel shows that state and never offers a
 * control for it. The Virtual Stage below is this computer's own copy of the master's venues, drawn locally from the master's
 * live DMX values; changes to venues are design data and sync both ways. Camera, view and window layout stay on this computer.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { RemoteLive } from "../../distributed/live/client";
import type { LightingStatusWire } from "../../distributed/lighting/ops";
import type { StageSyncState } from "../../distributed/lighting/client";
import { VirtualStageTab } from "../lighting/VirtualStageTab";

const useLive = (): RemoteLive => (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;

export function RemoteLightingPanel({ canEdit }: { canEdit: boolean }) {
  const live = useLive();
  const [st, setSt] = useState<LightingStatusWire | null>(live.lighting.status());
  const [sync, setSync] = useState<StageSyncState>(live.stageSync.state());
  useEffect(() => live.lighting.on("status", () => setSt(live.lighting.status())), [live]);
  useEffect(() => live.stageSync.on("state", setSync), [live]);
  const out = st?.universes.map((u) => u.output) ?? [];
  const bad = out.filter((o) => o === "error").length;
  return (
    <div className="ra">
      <p className="ra-note"><b>Lighting output is controlled on the master only.</b> This computer can look at the rig and edit the Virtual Stage, but it cannot arm output, change blackout, send DMX or run a laser.</p>
      {!st && <p className="hint">Waiting for the master's lighting state…</p>}
      {st && (
        <div className="ms-grid" aria-label="Master lighting status">
          <div className={`ms-stat${st.armed ? " warn" : ""}`}><span>Output</span><b>{st.armed ? "ARMED (transmitting)" : "disarmed"}</b></div>
          <div className={`ms-stat${st.blackout ? " warn" : ""}`}><span>Blackout</span><b>{st.blackout ? "ON" : "off"}</b></div>
          <div className="ms-stat"><span>Frozen</span><b>{st.frozen ? "yes" : "no"}</b></div>
          <div className="ms-stat"><span>Master level</span><b>{Math.round(st.master * 100)}%</b></div>
          <div className={`ms-stat${bad ? " warn" : ""}`}><span>Universes</span><b>{out.length} · {bad ? `${bad} with errors` : "no errors"}</b></div>
          <div className="ms-stat"><span>Fixtures patched</span><b>{st.fixtures.length}</b></div>
        </div>
      )}
      {st?.notice && <p className="remote-warn">{st.notice}</p>}
      <p className="hint">Virtual Stage sync: <b>{sync.status}</b>{sync.lastSyncAt ? ` · ${new Date(sync.lastSyncAt).toLocaleTimeString()}` : ""}{!canEdit ? " · view only (this role cannot change the master's venues)" : ""}{sync.conflicts ? ` · ${sync.conflicts} kept as copies` : ""}</p>
      {sync.notice && <p className="remote-warn">{sync.notice}</p>}
      <div className="ra-stage"><VirtualStageTab /></div>
    </div>
  );
}
