import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { MixRecordingEntry } from "../../src/recording/types";

interface ActiveFile {
  id: string; name: string; partial: string; final: string; meta: string; sampleRate: number; channels: 2;
  createdAt: number; bytes: number; pendingBytes: number; droppedSamples: number; error: string | null; queue: Promise<void>;
}
const active = new Map<number, ActiveFile>();
const MAX_PENDING = 32 * 1024 * 1024;

const safe = (value: string) => value.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 120) || "DJ Mix";
const directory = () => path.join(app.getPath("music"), "Donkey Billabong DJ", "Recordings");
const header = (bytes: number, sampleRate: number, channels = 2): Buffer => {
  const out = Buffer.alloc(44); const block = channels * 2;
  out.write("RIFF", 0); out.writeUInt32LE(Math.min(0xffffffff, bytes + 36), 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * block, 28); out.writeUInt16LE(block, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(Math.min(0xffffffff, bytes), 40); return out;
};
const freeBytes = async (): Promise<number | null> => { try { const s = await fs.statfs(directory()); return s.bavail * s.bsize; } catch { return null; } };

async function recoverPartials(): Promise<void> {
  await fs.mkdir(directory(), { recursive: true });
  for (const name of await fs.readdir(directory())) {
    if (!name.endsWith(".partial.wav")) continue;
    const partial = path.join(directory(), name);
    try {
      const stat = await fs.stat(partial); if (stat.size < 44) { await fs.unlink(partial); continue; }
      const fh = await fs.open(partial, "r+"); const probe = Buffer.alloc(28); await fh.read(probe, 0, probe.length, 0);
      const rate = probe.readUInt32LE(24) || 48000; await fh.write(header(stat.size - 44, rate), 0, 44, 0); await fh.close();
      await fs.rename(partial, partial.replace(/\.partial\.wav$/, ".recovered.wav"));
    } catch { /* left in place for the next recovery attempt */ }
  }
}

async function entries(): Promise<MixRecordingEntry[]> {
  await recoverPartials(); const out: MixRecordingEntry[] = [];
  for (const name of await fs.readdir(directory())) {
    if (!name.endsWith(".json")) continue;
    try { const entry = JSON.parse(await fs.readFile(path.join(directory(), name), "utf8")) as MixRecordingEntry; if (entry?.id && entry.path) out.push(entry); } catch { /* invalid sidecar is ignored */ }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function registerMixRecorderIpc(): void {
  void recoverPartials();
  ipcMain.handle("dbdj:mixrec:start", async (event, raw: { name?: unknown; sampleRate?: unknown; channels?: unknown }) => {
    if (active.has(event.sender.id)) throw new Error("A DJ mix recording is already active");
    await fs.mkdir(directory(), { recursive: true });
    const createdAt = Date.now(), id = `mix-${createdAt.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const name = safe(String(raw?.name ?? "DJ Mix")), sampleRate = Math.max(8000, Math.min(192000, Math.round(Number(raw?.sampleRate) || 48000)));
    const base = `${name} ${new Date(createdAt).toISOString().replace(/[:.]/g, "-")}`;
    const partial = path.join(directory(), `${base}.partial.wav`), final = path.join(directory(), `${base}.wav`), meta = path.join(directory(), `${id}.json`);
    await fs.writeFile(partial, header(0, sampleRate));
    active.set(event.sender.id, { id, name, partial, final, meta, sampleRate, channels: 2, createdAt, bytes: 0, pendingBytes: 0, droppedSamples: 0, error: null, queue: Promise.resolve() });
    return { id, path: partial, destination: directory(), availableBytes: await freeBytes() };
  });
  ipcMain.on("dbdj:mixrec:chunk", (event, id: string, raw: ArrayBuffer, frames: number) => {
    const recording = active.get(event.sender.id); if (!recording || recording.id !== id || recording.error) return;
    const data = Buffer.from(raw); if (!data.length || data.length > 2 * 1024 * 1024 || data.length % 4) return;
    if (recording.pendingBytes + data.length > MAX_PENDING) { recording.droppedSamples += Math.max(0, Math.round(frames)); return; }
    recording.pendingBytes += data.length;
    recording.queue = recording.queue.then(async () => { await fs.appendFile(recording.partial, data); recording.bytes += data.length; }).catch((error) => { recording.error = String(error); }).finally(() => { recording.pendingBytes -= data.length; });
  });
  ipcMain.handle("dbdj:mixrec:status", async (event, id: string) => {
    const r = active.get(event.sender.id); if (!r || r.id !== id) return { bufferedBytes: 0, droppedSamples: 0, error: "Recording is no longer active", availableBytes: await freeBytes() };
    return { bufferedBytes: r.pendingBytes, droppedSamples: r.droppedSamples, error: r.error, availableBytes: await freeBytes() };
  });
  ipcMain.handle("dbdj:mixrec:stop", async (event, id: string, metadata: { durationMs?: unknown; peak?: unknown; droppedSamples?: unknown }) => {
    const r = active.get(event.sender.id); if (!r || r.id !== id) throw new Error("Recording is no longer active");
    await r.queue; active.delete(event.sender.id); if (r.error) throw new Error(r.error);
    const fh = await fs.open(r.partial, "r+"); await fh.write(header(r.bytes, r.sampleRate), 0, 44, 0); await fh.sync(); await fh.close(); await fs.rename(r.partial, r.final);
    const entry: MixRecordingEntry = { id: r.id, name: r.name, path: r.final, createdAt: r.createdAt, durationMs: Math.max(0, Math.round(Number(metadata?.durationMs) || 0)), sampleRate: r.sampleRate, channels: 2, format: "wav", bytes: r.bytes + 44, peak: Math.max(0, Math.min(1, Number(metadata?.peak) || 0)), droppedSamples: r.droppedSamples + Math.max(0, Math.round(Number(metadata?.droppedSamples) || 0)) };
    await fs.writeFile(r.meta, JSON.stringify(entry, null, 2), "utf8"); return entry;
  });
  ipcMain.handle("dbdj:mixrec:list", () => entries());
  ipcMain.handle("dbdj:mixrec:remove", async (_event, id: string) => {
    const entry = (await entries()).find((x) => x.id === String(id)); if (!entry) return false;
    await Promise.all([fs.unlink(entry.path).catch(() => undefined), fs.unlink(path.join(directory(), `${entry.id}.json`)).catch(() => undefined)]); return true;
  });
  ipcMain.handle("dbdj:mixrec:reveal", async (_event, id?: string) => {
    const entry = id ? (await entries()).find((x) => x.id === id) : null; if (entry) shell.showItemInFolder(entry.path); else await shell.openPath(directory());
  });
  ipcMain.handle("dbdj:mixrec:destination", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender); const result = win ? await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] }) : await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
}
