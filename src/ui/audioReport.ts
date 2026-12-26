/** A plain-text audio report for troubleshooting output / headphone-cue problems: settings, live status, every output device with the channel count Chromium reports for it, recent log lines. */
import type { AudioConfig } from "../core/engine/types";

interface AudioLike { getConfig(): AudioConfig; getStatus(): unknown }
interface LogLike { all(): readonly { time: number; level: string; source: string; message: string }[] }
interface ControllersLike { getControllers(): { portName: string; connected: boolean; mappingName?: string | null }[] }

/** Opens a silent throw-away AudioContext on each output device to read how many channels it really exposes. Nothing is played. */
async function probeOutputs(): Promise<string[]> {
  const out: string[] = [];
  let devices: MediaDeviceInfo[] = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput"); } catch (e) { return [`could not list devices: ${String(e)}`]; }
  if (devices.length === 0) return ["no output devices were reported"];
  for (const d of devices) {
    let line = `- "${d.label || "(no label: permission not granted)"}" id=${d.deviceId.slice(0, 10)}${d.deviceId.length > 10 ? "…" : ""} group=${d.groupId.slice(0, 6)}`;
    try {
      const ctx = new AudioContext({ sinkId: d.deviceId === "default" ? undefined : d.deviceId } as AudioContextOptions);
      line += `  → channels exposed: ${ctx.destination.maxChannelCount}, sample rate ${ctx.sampleRate} Hz`;
      await ctx.close().catch(() => undefined);
    } catch (e) { line += `  → could not open: ${e instanceof Error ? e.message : String(e)}`; }
    out.push(line);
  }
  return out;
}

export async function buildAudioReport(app: { audio: AudioLike; log: LogLike; controllers: ControllersLike }): Promise<string> {
  const cfg = app.audio.getConfig();
  const lines: string[] = [];
  lines.push("DonkeyBillabongDJ audio report", `time: ${new Date().toISOString()}`);
  lines.push(`platform: ${(window as unknown as { dbdjDesktop?: { platform?: string } }).dbdjDesktop?.platform ?? "browser"}`, `user agent: ${navigator.userAgent}`);
  lines.push("", "settings:", JSON.stringify(cfg));
  lines.push("", "live status:", JSON.stringify(app.audio.getStatus()));
  lines.push("", "output devices (channels as reported by the browser engine):", ...(await probeOutputs()));
  const pads = app.controllers.getControllers();
  lines.push("", "controllers:", ...(pads.length ? pads.map((c) => `- ${c.portName} ${c.connected ? "connected" : "disconnected"} mapping=${c.mappingName ?? "none"}`) : ["none"]));
  const recent = app.log.all().slice(-60).filter((e) => /audio|output|channel|cue|headphone|sink|device|route|stereo/i.test(`${e.source} ${e.message}`));
  lines.push("", "recent audio-related log lines:", ...(recent.length ? recent.map((e) => `${new Date(e.time).toLocaleTimeString()} [${e.level}] [${e.source}] ${e.message}`) : ["none"]));
  return lines.join("\n");
}
