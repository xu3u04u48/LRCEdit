const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function openDroppedFile(file, open) {
  let filePath;
  try { filePath = webUtils.getPathForFile(file); } catch {}
  if (!filePath) return { ok: false, error: '無法讀取拖入的檔案，請從檔案總管拖入本機檔案。' };
  try { return await open(filePath); }
  catch {
    return { ok: false, error: '無法連接桌面檔案拖放介面。請先儲存歌詞，再完整關閉並重新開啟 LRCraft 後重試。' };
  }
}

contextBridge.exposeInMainWorld('desktop', {
  uiLanguage: process.argv?.find(arg => arg.startsWith('--lrcraft-ui-language='))?.split('=')[1],
  setUiLanguage: language => ipcRenderer.invoke('app:set-ui-language', language),
  checkForUpdate: automatic => ipcRenderer.invoke('app:check-update', automatic),
  downloadUpdate: () => ipcRenderer.invoke('app:download-update'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onUpdateStatus: listener => {
    const handler = (_event, status) => listener(status);
    ipcRenderer.on('app:update-status', handler);
    return () => ipcRenderer.removeListener('app:update-status', handler);
  },
  openReleases: () => ipcRenderer.invoke('app:open-releases'),
  openLyrics: () => ipcRenderer.invoke('lyrics:open'),
  openDroppedLyrics: file => openDroppedFile(file, filePath => ipcRenderer.invoke('lyrics:drop', filePath)),
  saveLyrics: request => ipcRenderer.invoke('lyrics:save', request),
  recoverDraft: () => ipcRenderer.invoke('draft:recover'),
  writeDraft: draft => ipcRenderer.invoke('draft:write', draft),
  openAudio: documentId => ipcRenderer.invoke('audio:open', documentId),
  translationStatus: () => ipcRenderer.invoke('translation:status'),
  installTranslation: request => ipcRenderer.invoke('translation:install', request),
  translateLyrics: request => ipcRenderer.invoke('translation:run', request),
  cancelTranslation: requestId => ipcRenderer.invoke('translation:cancel', requestId),
  geminiStatus: () => ipcRenderer.invoke('gemini:status'),
  translateGeminiSong: request => ipcRenderer.invoke('gemini:song-translate', request),
  cancelGemini: requestId => ipcRenderer.invoke('gemini:cancel', requestId),
  geminiHelp: page => ipcRenderer.invoke('gemini:help', page),
  onGeminiProgress: listener => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('gemini:progress', handler);
    return () => ipcRenderer.removeListener('gemini:progress', handler);
  },
  onTranslationProgress: listener => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('translation:progress', handler);
    return () => ipcRenderer.removeListener('translation:progress', handler);
  },
  recognitionStatus: () => ipcRenderer.invoke('recognition:status'),
  installRecognition: request => ipcRenderer.invoke('recognition:install', request),
  alignLyrics: request => ipcRenderer.invoke('recognition:align', request),
  cancelRecognition: requestId => ipcRenderer.invoke('recognition:cancel', requestId),
  onRecognitionProgress: listener => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('recognition:progress', handler);
    return () => ipcRenderer.removeListener('recognition:progress', handler);
  },
  openDroppedAudio: (file, documentId) => openDroppedFile(file, filePath => ipcRenderer.invoke('audio:drop', { filePath, documentId })),
  confirmUnsaved: keepDraft => ipcRenderer.invoke('document:confirm', keepDraft),
  onPrompt: listener => {
    const handler = (_event, prompt) => listener(prompt);
    ipcRenderer.on('window:show-prompt', handler);
    return () => ipcRenderer.removeListener('window:show-prompt', handler);
  },
  answerPrompt: (id, index, filename) => ipcRenderer.send('window:answer-prompt', id, index, filename),
  setDirty: dirty => ipcRenderer.send('document:dirty', dirty),
  closeWindow: () => ipcRenderer.send('window:close'),
  ...(process.platform === 'win32' && {
    controlWindow: action => ipcRenderer.send('window:control', action),
    onWindowMaximized: listener => {
      const handler = (_event, value) => listener(value);
      ipcRenderer.on('window:maximized', handler);
      ipcRenderer.send('window:control', 'state');
      return () => ipcRenderer.removeListener('window:maximized', handler);
    }
  }),
  onCloseRequest: listener => {
    const handler = () => listener();
    ipcRenderer.on('window:close-request', handler);
    return () => { ipcRenderer.removeListener('window:close-request', handler); };
  }
});
