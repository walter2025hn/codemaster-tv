const { contextBridge } = require('electron');

// A narrow bridge for future native features. Keep Node.js unavailable to the UI.
contextBridge.exposeInMainWorld('codeMaster', {
  appName: 'CodeMaster TV',
  version: '0.1.0',
  platform: process.platform
});