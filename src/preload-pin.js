"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("musePin", {
  close: () => ipcRenderer.send("pin:close"),
  zoomWindow: (delta) => ipcRenderer.send("pin:zoom", delta),
  copyPath: (filePath) => ipcRenderer.invoke("pin:copy-path", filePath),
  onImage: (fn) => ipcRenderer.on("pin:set-image", (_e, payload) => fn(payload)),
  onLangChanged: (fn) => ipcRenderer.on("i18n:changed", (_e, payload) => fn(payload)),
});
