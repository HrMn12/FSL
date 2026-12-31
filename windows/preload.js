"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("finedesk", {
  getState: () => ipcRenderer.invoke("state:get"),
  createInvite: (pin) => ipcRenderer.invoke("invite:create", pin),
  cancelInvite: () => ipcRenderer.invoke("invite:cancel"),
  confirmPair: () => ipcRenderer.invoke("pair:confirm"),
  rejectPair: () => ipcRenderer.invoke("pair:reject"),
  unpair: (deviceId) => ipcRenderer.invoke("pair:unpair", deviceId),
  allowSession: () => ipcRenderer.invoke("session:allow"),
  denySession: () => ipcRenderer.invoke("session:deny"),
  stopSession: () => ipcRenderer.invoke("session:stop"),
  viewPhone: (payload) => ipcRenderer.invoke("session:view-phone", payload),
  shareSession: (payload) => ipcRenderer.invoke("session:share", payload),
  ringPhone: (payload) => ipcRenderer.invoke("session:ring-phone", payload),
  chooseFolder: () => ipcRenderer.invoke("folder:choose"),
  listLocalFiles: (rel) => ipcRenderer.invoke("files:local-list", rel),
  listRemoteFiles: (payload) => ipcRenderer.invoke("files:list-remote", payload),
  pullFile: (payload) => ipcRenderer.invoke("files:pull", payload),
  pushFile: (payload) => ipcRenderer.invoke("files:push", payload),
  incomingFiles: (payload) => ipcRenderer.invoke("files:incoming", payload),
  readClipboard: () => ipcRenderer.invoke("clipboard:read"),
  copyClipboard: (payload) => ipcRenderer.invoke("clipboard:copy", payload),
  incomingClipboard: (payload) => ipcRenderer.invoke("clipboard:incoming", payload),
  pasteClipboard: () => ipcRenderer.invoke("clipboard:paste"),
  sendOfferReady: () => ipcRenderer.invoke("session:viewer-ready"),
  sendAnswer: (payload) => ipcRenderer.invoke("rtc:answer", payload),
  sendOffer: (payload) => ipcRenderer.invoke("rtc:offer", payload),
  sendIce: (payload) => ipcRenderer.invoke("rtc:ice", payload),
  getDesktopSource: () => ipcRenderer.invoke("capture:source"),
  injectInput: (payload) => ipcRenderer.invoke("input:event", payload),
  onEvent: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on("finedesk:event", wrapped);
    return () => ipcRenderer.removeListener("finedesk:event", wrapped);
  },
});
