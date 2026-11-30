'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = ch => cb => { ipcRenderer.on(ch, (_e, data) => cb(data)); };

contextBridge.exposeInMainWorld('pip', {
  ready: () => ipcRenderer.send('pip:ready'),
  resize: (h, w) => ipcRenderer.send('pip:resize', h, w),
  notify: n => ipcRenderer.send('pip:notify', n),
  attention: n => ipcRenderer.send('pip:attention', n),
  hide: () => ipcRenderer.send('pip:hide'),
  setHooks: (add, target = 'claude') => ipcRenderer.invoke('pip:hooks', { add: !!add, target }),
  focusApp: app => ipcRenderer.invoke('pip:focus-app', app === 'codex' ? 'codex' : 'claude'),
  onEvents: on('pip:events'),
  onState: on('pip:state'),
  onFocusSession: on('pip:focus-session'),
});
