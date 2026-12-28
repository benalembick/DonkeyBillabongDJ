import { contextBridge, ipcRenderer } from "electron";

/** Detached console preload: hands the page its MessagePort (the only data channel) and exposes two window actions. No files, devices, network or app state. */
ipcRenderer.on("dbdj-console-port", (e, info: { session?: unknown }) => {
  window.postMessage({ kind: "dbdj-console-port", session: typeof info?.session === "string" ? info.session : "" }, "*", e.ports);
});
contextBridge.exposeInMainWorld("dbdjConsoleWin", {
  dock: () => ipcRenderer.invoke("dbdj:console:dock"),
  setAlwaysOnTop: (on: boolean) => ipcRenderer.invoke("dbdj:console:setOnTop", on === true),
});
