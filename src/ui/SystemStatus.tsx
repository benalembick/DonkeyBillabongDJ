/**
 * Hardware and connection status. The top bar shows a short overview (one dot per item);
 * Diagnostics → Connected hardware shows the full wording, each linking to its settings.
 */
import { useCallback, useEffect, useState } from "react";
import type { ControllerInfo } from "../controllers/ControllerManager";
import { useApp } from "./context";
import { useFrameStore, useTick } from "./hooks";
import { useLaunchpad } from "./launchpad/hooks";
import { RemoteStatusBadge } from "./remote/RemoteStatusBadge";
import { useRemoteStatus } from "./remote/useRemote";
import { ScreenWallBadge } from "./screenwall/ScreenWallBadge";
import { useScreenWall } from "./screenwall/ScreenWallPanel";
import { showSettingsCategory } from "./SystemPanels";

/** Open Tools → Settings and scroll to a section (a CSS selector inside the Settings panel). */
export function openSettingsAt(selector: string) {
  showSettingsCategory(selector === ".launchpad-settings" || selector.includes("controllers") ? "controllers" : "audio");
  window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Settings" }));
  // The panel mounts after the tab opens; retry briefly until the section exists.
  let tries = 0;
  const go = () => {
    const el = document.querySelector(selector);
    if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
    else if (++tries < 15) setTimeout(go, 50);
  };
  setTimeout(go, 50);
}

interface Status {
  level: "ok" | "warn" | "idle";
  /** Full wording, shown in Diagnostics. */
  text: string;
  title: string;
  open: () => void;
}

const SYMBOL = { ok: "●", warn: "▲", idle: "○" } as const;

function useAudioStatus(): Status {
  const { audio } = useApp();
  useTick(1000);
  const s = audio.getStatus();
  const open = () => openSettingsAt("[data-settings='audio']");
  if (s.state === "suspended") return { level: "warn", text: "Audio suspended — click to start", title: "Start audio", open: () => void audio.start() };
  if (s.state !== "running") return { level: "warn", text: `Audio ${s.state}${s.error ? `: ${s.error}` : ""}`, title: "Open the audio settings", open };
  return { level: "ok", text: `Audio ${s.sampleRate / 1000} kHz · ${((s.baseLatency + s.outputLatency) * 1000).toFixed(0)} ms · ${s.routing}`, title: s.backend, open };
}

function useControllerStatus(): Status {
  const { controllers } = useApp();
  const list = useFrameStore<ControllerInfo[]>(
    useCallback((cb) => controllers.on("controllers", cb), [controllers]),
    () => controllers.getControllers(),
  );
  useTick(1000);
  const mapped = list.filter((c) => c.mappingId);
  const connected = mapped.find((c) => c.connected);
  const base = { title: "Open the controller settings", open: () => openSettingsAt("[data-settings='controllers']") };
  if (controllers.getAvailability() === "unsupported") return { ...base, level: "warn", text: "MIDI unavailable" };
  if (controllers.getAvailability() === "denied") return { ...base, level: "warn", text: "MIDI access denied" };
  if (connected) return { ...base, level: "ok", text: `${connected.mappingName} — Connected` };
  const lost = mapped.find((c) => !c.connected);
  if (lost) return { ...base, level: "warn", text: `${lost.mappingName} disconnected — playback continues` };
  return { ...base, level: "idle", text: "No DJ Controller Detected" };
}

/** Launchpad hardware link. The on-screen Launchpad works without it, so "none" is neutral, not an error. */
function useLaunchpadStatus(): Status {
  const snap = useLaunchpad();
  const open = () => openSettingsAt(".launchpad-settings");
  const connected = snap.devices.filter((d) => d.connected);
  const active = connected.find((d) => d.active) ?? connected[0];
  if (active) return { level: active.active ? "ok" : "warn", text: `Launchpad — ${active.active ? "Connected" : "Connected, idle"}`, title: `${active.portName} — click for the Launchpad connection settings`, open };
  return { level: "idle", text: "No Launchpad Detected", title: "No Launchpad detected — the on-screen Launchpad still works. Click for the Launchpad connection settings", open };
}

/** DMX lighting link: outputs configured, their state, and whether output is armed (nothing is sent while disarmed). */
function useLightsStatus(): Status {
  const { lighting } = useApp();
  const [, bump] = useState(0);
  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const offs = [lighting.on("status", refresh), lighting.on("config", refresh)];
    return () => offs.forEach((off) => off());
  }, [lighting]);
  useTick(1000);
  const open = () => window.dispatchEvent(new CustomEvent("dbdj:open-lighting-io"));
  const outs = lighting.getConfig().universes.filter((u) => u.output !== "none").map((u) => ({ u: u.universe, st: lighting.statusOf(u.universe) }));
  const detail = outs.map((o) => `Universe ${o.u}: ${o.st.output}${o.st.detail ? ` (${o.st.detail})` : ""}`).join("\n");
  const title = `${detail ? detail + "\n" : ""}Click for the lighting inputs / outputs settings`;
  const base = { title, open };
  if (!outs.length) return { ...base, level: "idle", text: "No DMX Lights Set Up" };
  const bad = outs.find((o) => o.st.output === "error");
  if (bad) return { ...base, level: "warn", text: `DMX error${bad.st.detail ? ` — ${bad.st.detail}` : ""}` };
  const down = outs.find((o) => o.st.output === "disconnected" || o.st.output === "unavailable");
  if (down) return { ...base, level: "warn", text: `DMX ${down.st.output === "unavailable" ? "unavailable" : "disconnected"}` };
  if (lighting.engine.isBlackout()) return { ...base, level: "warn", text: "DMX Connected — BLACKOUT" };
  if (!lighting.isArmed()) return { level: "warn", text: "DMX Connected — output OFF", title: `${title}\nOutput is not armed: nothing is being sent to the lights (arm it in Lighting).`, open };
  return { ...base, level: "ok", text: "DMX Lights — Sending" };
}

/**
 * Top bar: a short dot per item. Clicking goes to Diagnostics for the details; while audio is suspended
 * it starts audio first, because that needs a click. Remote and Screen Wall appear only while they are on.
 */
export function SystemStatusOverview({ onOpen }: { onOpen: () => void }) {
  const { audio } = useApp();
  const items: { short: string; level: Status["level"]; text: string }[] = [
    { short: "Audio", ...useAudioStatus() },
    { short: "DJ", ...useControllerStatus() },
    { short: "Pad", ...useLaunchpadStatus() },
    { short: "DMX", ...useLightsStatus() },
  ];
  const remote = useRemoteStatus();
  if (remote && (remote.running || remote.error)) {
    const warn = !remote.running || remote.locked || remote.approvals.length > 0;
    items.push({ short: "Remote", level: warn ? "warn" : "ok", text: !remote.running ? "Remote — not running" : remote.locked ? "Remote — locked" : remote.approvals.length ? `Remote — ${remote.approvals.length} waiting` : `Remote — ${remote.clients.length} connected` });
  }
  const { status: wall } = useScreenWall();
  if (wall?.running) items.push({ short: "Wall", level: "ok", text: "Screen Wall is open to devices on your network" });
  const suspended = audio.getStatus().state === "suspended";
  const summary = items.map((i) => i.text).join("\n");
  return (
    <button className="system-overview" data-testid="system-overview" title={`${summary}\n${suspended ? "Click to start audio" : "Click for details in Diagnostics"}`} aria-label={`System status: ${items.map((i) => i.text).join(", ")}. ${suspended ? "Start audio" : "Open Diagnostics"}`} onClick={() => (suspended ? void audio.start() : onOpen())}>
      {items.map((i) => (
        <span key={i.short} className={`so-item ${i.level}`}><span aria-hidden>{SYMBOL[i.level]}</span> {i.short}</span>
      ))}
    </button>
  );
}

function StatusButton({ s }: { s: Status }) {
  return <button className={`status ${s.level}`} title={s.title} onClick={s.open}>{SYMBOL[s.level]} {s.text}</button>;
}

/** Diagnostics: the full wording for every connection. */
export function ConnectedHardware() {
  return (
    <>
      <h4>Connected hardware</h4>
      <div className="hardware-list">
        <StatusButton s={useAudioStatus()} />
        <StatusButton s={useControllerStatus()} />
        <StatusButton s={useLaunchpadStatus()} />
        <StatusButton s={useLightsStatus()} />
        <RemoteStatusBadge onOpen={() => openSettingsAt("[data-settings='remote']")} />
        <ScreenWallBadge onOpen={() => window.dispatchEvent(new CustomEvent("dbdj:open-screen-wall-area"))} />
      </div>
    </>
  );
}
