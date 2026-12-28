const { contextBridge, ipcRenderer } = require("electron");
// Deliver the MessagePort to the page (isolated world -> main world via window.postMessage with transfer).
ipcRenderer.on("port", (e) => { window.postMessage("port", "*", e.ports); });
contextBridge.exposeInMainWorld("host", { on: (ch, cb) => ipcRenderer.on(ch, (e, v) => cb(v)), send: (ch, v) => ipcRenderer.send(ch, v) });
