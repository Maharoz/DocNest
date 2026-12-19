'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel) => (cb) => ipcRenderer.on(channel, (_e, ...args) => cb(...args));

contextBridge.exposeInMainWorld('docnest', {
  getLibrary: invoke('lib:get'),
  search: invoke('lib:search'),
  importPaths: invoke('lib:import'),
  pickAndImport: invoke('lib:pick-import'),

  open: invoke('doc:open'),
  reveal: invoke('doc:reveal'),
  copyPath: invoke('doc:copy-path'),
  rename: invoke('doc:rename'),
  move: invoke('doc:move'),
  remove: invoke('doc:delete'),
  updateMeta: invoke('doc:meta'),
  readText: invoke('doc:read-text'),
  readBytes: invoke('doc:read-bytes'),
  saveThumb: invoke('doc:save-thumb'),
  dragOut: (ids) => ipcRenderer.send('doc:drag-out', ids),

  createCategory: invoke('cat:create'),
  renameCategory: invoke('cat:rename'),
  deleteCategory: invoke('cat:delete'),

  getSettings: invoke('app:settings'),
  setSetting: invoke('app:set-setting'),
  setRules: invoke('app:set-rules'),
  openLibraryFolder: invoke('app:open-library'),
  changeLibrary: invoke('app:change-library'),
  backup: invoke('app:backup'),
  setTheme: invoke('app:set-theme'),

  pathForFile: (file) => webUtils.getPathForFile(file),
  onChanged: listen('lib:changed'),
  onIndex: listen('index:progress'),
  onCommand: listen('app:command'),
});
