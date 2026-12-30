import { contextBridge, ipcRenderer } from "electron";

/**
 * Audience window preload (S01): the minimum possible surface. It forwards the MessagePort the main process creates (the only way the
 * audience renderer receives anything) to the page, and lets the page tell main it is ready. No files, devices, network or app state.
 */
ipcRenderer.on("dbdj-audience-port", (e, info: { session?: unknown }) => {
  window.postMessage({ kind: "dbdj-audience-port", session: typeof info?.session === "string" ? info.session : "" }, "*", e.ports);
});
contextBridge.exposeInMainWorld("dbdjAudience", { version: 1 });
