/** IPC for portable packages (see src/package/format.ts). The renderer assembles the documents; this side only touches files. */
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { extractAudio, hashFile, readPackage, statFiles, writePackage, type PackFile, type Progress } from "./packageFile";

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const safeName = (s: string) => String(s).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 120) || "package";

export function registerPackageIpc(): void {
  const progressTo = (e: IpcMainInvokeEvent): Progress => (p) => { if (!e.sender.isDestroyed()) e.sender.send("dbdj:package:progress", p); };
  const parent = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);

  ipcMain.handle("dbdj:package:stat", (_e, paths: unknown) => statFiles(strings(paths)));

  ipcMain.handle("dbdj:package:hash", async (e, paths: unknown) => {
    const list = strings(paths), progress = progressTo(e), out: { path: string; id: string | null }[] = [];
    for (const [i, p] of list.entries()) { progress({ phase: "Checking music files", done: i, total: list.length, name: p.split(/[\\/]/).pop() ?? "" }); out.push({ path: p, id: await hashFile(p) }); }
    progress({ phase: "Checking music files", done: list.length, total: list.length, name: "" });
    return out;
  });

  ipcMain.handle("dbdj:package:write", async (e, req: { defaultName: string; manifest: string; data: string; files: PackFile[] }) => {
    const w = parent(e);
    const opts = { defaultPath: `${safeName(req.defaultName)}.dbdjpack`, filters: [{ name: "Donkey Billabong DJ package", extensions: ["dbdjpack"] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    const files = (Array.isArray(req.files) ? req.files : []).map((f) => ({ entry: String(f.entry), src: String(f.src) }));
    const bytes = await writePackage(r.filePath, String(req.manifest), String(req.data), files, progressTo(e));
    return { path: r.filePath, bytes };
  });

  ipcMain.handle("dbdj:package:open", async (e) => {
    const w = parent(e);
    const opts = { properties: ["openFile" as const], filters: [{ name: "Donkey Billabong DJ package", extensions: ["dbdjpack", "zip"] }] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    return { path: r.filePaths[0], ...(await readPackage(r.filePaths[0])) };
  });

  ipcMain.handle("dbdj:package:read", async (_e, file: string) => ({ path: String(file), ...(await readPackage(String(file))) }));

  ipcMain.handle("dbdj:package:extract", (e, req: { path: string; destDir: string; entries: unknown }) =>
    extractAudio(String(req.path), String(req.destDir), strings(req.entries), progressTo(e)));
}
