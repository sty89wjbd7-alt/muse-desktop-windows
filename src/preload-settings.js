"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("museSettings", {
  get: () => ipcRenderer.invoke("settings:get"),
  setSemantic: (roots) => ipcRenderer.invoke("settings:set-semantic", roots),
  addRoot: () => ipcRenderer.invoke("settings:add-root"),
  removeRoot: (id) => ipcRenderer.invoke("settings:remove-root", id),
  set: (patch) => ipcRenderer.invoke("settings:set", patch),
  rotateToken: () => ipcRenderer.invoke("settings:rotate-token"),
  ensureHost: () => ipcRenderer.invoke("settings:ensure-host"),
});
