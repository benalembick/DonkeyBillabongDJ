const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("harness", {
  report: (r) => ipcRenderer.invoke("vdj:result", r),
  progress: (r) => ipcRenderer.invoke("vdj:progress", r),
  file: (kind, name, b64) => ipcRenderer.invoke("vdj:file", kind, name, b64),
});
