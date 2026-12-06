"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("museCapture", {
  getSource: () => ipcRenderer.invoke("capture:get-source"),
  ready: () => ipcRenderer.send("capture:ready"),
  done: (rect) => ipcRenderer.send("capture:done", rect),
  cancel: () => ipcRenderer.send("capture:cancel"),
});
