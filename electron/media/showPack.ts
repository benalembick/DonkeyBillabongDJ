/**
 * Portable show packages (main process): writes/reads the zip described in src/unified/showPackage.ts. The renderer never supplies a path:
 * the file comes from a save/open dialog (or the smoke-test seam DBDJ_SMOKE_TEST + DBDJ_USC_PACK_PATH). Media bytes are read from the
 * managed store by asset id, hashed (sha256) into the manifest, and on import extracted to a private temp folder, verified against the
 * manifest, sniffed by the normal import checks and only then handed to the media store (which dedupes by hash and assigns NEW ids).
 */
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { assetFileInfo, importPaths } from "./mediaStore";
import { exportShowPackage, importShowPackage, type ExportResult, type ImportResultPack } from "./showPackCore";
const deps = { assetFileInfo, importPaths };

const testPath = (): string | null => process.env.DBDJ_SMOKE_TEST && process.env.DBDJ_USC_PACK_PATH ? process.env.DBDJ_USC_PACK_PATH : null;

export function registerShowPackIpc(getMain: () => BrowserWindow | null): void {
  const fromMain = (e: IpcMainInvokeEvent) => { const w = getMain(); return !!w && !w.isDestroyed() && e.sender === w.webContents; };
  const parent = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  ipcMain.handle("dbdj:showpack:export", async (e, req: unknown): Promise<ExportResult> => {
    const fail = (error: string): ExportResult => ({ ok: false, embedded: 0, missing: [], error });
    if (!fromMain(e) || !req || typeof req !== "object") return fail("Not allowed.");
    const r = req as Record<string, unknown>;
    try {
      let dest = testPath();
      if (!dest) {
        const w = parent(e); const name = String(r.name ?? "show").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80) || "show";
        const opts = { defaultPath: `${name}.dbdjshowpack`, filters: [{ name: "Unified show package", extensions: ["dbdjshowpack"] }] };
        const s = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
        if (s.canceled || !s.filePath) return fail("Cancelled.");
        dest = s.filePath;
      }
      return await exportShowPackage(dest, { name: String(r.name ?? ""), data: String(r.data ?? ""), assetIds: Array.isArray(r.assetIds) ? (r.assetIds as unknown[]).slice(0, 400).map(String) : [] }, deps);
    } catch (err) { return fail(err instanceof Error ? err.message.replace(/(?:[A-Za-z]:\\|\/(?:Users|home|Volumes|private|var|tmp)\/)[^\s'"]*/g, "…") : "Export failed."); }
  });
  ipcMain.handle("dbdj:showpack:import", async (e): Promise<ImportResultPack> => {
    const none = (error: string): ImportResultPack => ({ ok: false, added: 0, reused: 0, missingMedia: [], rejected: [], error });
    if (!fromMain(e)) return none("Not allowed.");
    try {
      let src = testPath();
      if (!src) {
        const w = parent(e); const opts = { properties: ["openFile" as const], filters: [{ name: "Unified show package", extensions: ["dbdjshowpack"] }] };
        const o = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
        if (o.canceled || !o.filePaths[0]) return none("Cancelled.");
        src = o.filePaths[0];
      }
      return await importShowPackage(src, app.getPath("temp"), deps);
    } catch (err) { return none(err instanceof Error ? err.message.replace(/(?:[A-Za-z]:\\|\/(?:Users|home|Volumes|private|var|tmp)\/)[^\s'"]*/g, "…") : "Import failed."); }
  });
}
