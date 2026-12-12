const { app, BrowserWindow, dialog, ipcMain, protocol, Menu, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, randomUUID } = require('node:crypto');
const { readLyrics, encode, atomicWrite } = require('./files.cjs');
const { createDraftStore, validSnapshot } = require('./draft.cjs');
const { serveAudio } = require('./audio.cjs');
const { readSession, writeSession, validTranslations, validTimingReviews } = require('./session.cjs');
const { readAudioInfo } = require('./audio-info.cjs');
const { createRecognition } = require('./recognition.cjs');
const { createTranslation } = require('./translation.cjs');
const { createGemini } = require('./gemini.cjs');
const { createUpdates, releasesUrl } = require('./updates.cjs');
const geminiModels = require('./gemini-models.json');

protocol.registerSchemesAsPrivileged([
  { scheme: 'lrc-audio', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let window;
let document = null;
let audio = null;
let dirty = false;
let closing = false;
let operation = false;
const recognition = createRecognition(progress => {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('recognition:progress', progress);
});
const translation = createTranslation(progress => {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('translation:progress', progress);
});
const geminis = new Map();
const geminiProgress = progress => {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('gemini:progress', progress);
};
function geminiFor(model = geminiModels[0].id) {
  if (!geminiModels.some(item => item.id === model)) throw new Error('不支援的 Gemini 模型；未切換模型或服務。');
  if (!geminis.has(model)) geminis.set(model, createGemini({ model, onProgress: geminiProgress }));
  return geminis.get(model);
}
const devUrl = !app.isPackaged && process.env.LRC_DEV_URL === 'http://127.0.0.1:5173' ? process.env.LRC_DEV_URL : null;
const rendererUrl = pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
const filters = [{ name: 'LRC 歌詞', extensions: ['lrc'] }, { name: '文字檔案', extensions: ['txt'] }];
const audioExtensions = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'webm'];
async function chooseFile(title, filters) {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, { title, filters, properties: ['openFile'] });
  return canceled ? null : filePaths[0] || null;
}

async function showChoice(options) {
  const { response } = await dialog.showMessageBox(window, { ...options, noLink: true });
  return response;
}

const drafts = createDraftStore(path.join(app.getPath('userData'), 'recovery'));
const digestLyrics = bytes => createHash('sha256').update(bytes).digest('hex');
const updates = createUpdates({
  enabled: app.isPackaged && process.platform === 'win32',
  version: () => app.getVersion(),
  setClosing: value => { closing = value; },
  notify: status => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('app:update-status', status);
  }
});
const fileErrors = {
  ENOENT: '找不到檔案或資料夾，可能已被移動或刪除。',
  EACCES: '沒有存取此位置的權限，請選擇其他檔案或另存位置。',
  EPERM: '無法存取此檔案，請確認權限及是否被其他程式鎖定。',
  EBUSY: '檔案正被其他程式使用，請稍後重試或另存新檔。',
  ENOSPC: '磁碟空間不足，請釋出空間或另存至其他磁碟。',
  EROFS: '此位置是唯讀，請另存至可寫入的資料夾。',
  ENOTDIR: '選取的路徑不是有效的資料夾。',
  EISDIR: '選取的位置是資料夾，請選擇歌詞檔案。'
};

function trusted(event) {
  return window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === (devUrl ? `${devUrl}/` : rendererUrl);
}

function handle(channel, callback, exclusive = true) {
  ipcMain.handle(channel, async (event, request) => {
    if (!trusted(event)) return { ok: false, error: '無法確認請求來源。' };
    if (exclusive && operation) return { ok: false, error: '請先完成目前的檔案操作。' };
    if (exclusive) operation = true;
    try {
      return { ok: true, value: await callback(request) };
    } catch (error) {
      return { ok: false, error: fileErrors[error?.code] || (error instanceof Error ? error.message : '檔案操作失敗。') };
    } finally {
      if (exclusive) operation = false;
    }
  });
}

function describeDocument() {
  return { id: document.id, name: path.basename(document.path), path: document.path, format: document.format };
}

handle('draft:recover', async () => {
  const candidate = await drafts.latest();
  if (!candidate) return null;
  const { text, format, translations, timingReviews, source, audioPath } = candidate.value;
  const response = await showChoice({
    type: 'question', title: '復原本機草稿', message: '發現未儲存的歌詞草稿。',
    detail: `${source ? path.basename(source.path) : '未命名.lrc'} · ${candidate.modifiedAt.toLocaleString('zh-TW')}\n復原會載入編輯器，按「儲存」才會寫入歌詞檔。`,
    buttons: ['復原草稿', '稍後處理', '捨棄草稿'], defaultId: 0, cancelId: 1
  });
  if (response === 1) return null;
  if (response === 2) { await drafts.discard(candidate); return null; }

  await drafts.claim(candidate);
  document = source ? { ...source, id: randomUUID() } : null;
  dirty = true;
  let linkedAudio = null;
  let warning;
  audio = null;
  if (audioPath) {
    try { linkedAudio = await loadAudio(audioPath); }
    catch { warning = '歌詞草稿已復原。無法載入原本的音訊，請重新選擇音訊檔。'; }
  }
  return { text, format, translations, timingReviews, file: document ? describeDocument() : null, audio: linkedAudio, warning };
});

handle('draft:write', request => {
  if (request === null) return drafts.write(null);
  if (!validSnapshot(request) || (request.id !== null && request.id !== document?.id) ||
      (request.audioUrl !== null && (!audio || request.audioUrl !== `lrc-audio://track/${audio.id}`))) {
    throw new Error('草稿資料或文件已變更，無法更新本機草稿。');
  }
  const { text, format, translations, timingReviews } = request;
  const source = request.id === null ? null : { path: document.path, digest: document.digest, format: document.format };
  const audioPath = request.audioUrl === null ? null : audio.path;
  return drafts.write({ text, format: { encoding: format.encoding, bom: format.bom }, translations, timingReviews, source, audioPath });
}, false);

handle('recognition:status', () => recognition.status());
handle('app:check-update', automatic => updates.check(automatic === true), false);
handle('app:download-update', () => updates.download(), false);
handle('app:install-update', () => updates.install());
handle('app:open-releases', () => shell.openExternal(releasesUrl), false);
handle('translation:status', () => translation.status());
handle('translation:install', request => translation.install(request));
handle('translation:run', request => translation.translate(request));
handle('gemini:status', () => ({ ...geminiFor().status(), modelSelectionSupported: true }));
handle('gemini:song-translate', request => geminiFor(request?.model).translateSong(request));
handle('gemini:help', page => {
  const links = { apikey: 'https://aistudio.google.com/apikey', projects: 'https://aistudio.google.com/projects' };
  if (typeof page !== 'string' || !Object.hasOwn(links, page)) throw new Error('無效的說明頁面。');
  return shell.openExternal(links[page]);
});
ipcMain.handle('gemini:cancel', (event, requestId) => {
  if (!trusted(event) || typeof requestId !== 'string') return { ok: false, error: '無法確認 Gemini 取消請求。' };
  return { ok: true, value: [...geminis.values()].some(instance => instance.cancel(requestId)) };
});
ipcMain.handle('translation:cancel', (event, requestId) => {
  if (!trusted(event) || typeof requestId !== 'string') return { ok: false, error: '無法確認 AI 翻譯取消請求。' };
  return { ok: true, value: translation.cancel(requestId) };
});
handle('recognition:install', request => recognition.install(request));
handle('recognition:align', request => recognition.align(request, audio));
ipcMain.handle('recognition:cancel', (event, requestId) => {
  if (!trusted(event) || typeof requestId !== 'string') return { ok: false, error: '無法確認 AI 取消請求。' };
  return { ok: true, value: recognition.cancel(requestId) };
});

handle('lyrics:open', async () => {
  const filePath = await chooseFile('開啟歌詞', filters);
  if (!filePath) return null;
  const loaded = await readLyrics(filePath);
  let linkedAudio = null;
  let warning;
  let translations = [];
  let timingReviews = [];
  try {
    const session = await readSession(filePath);
    if (session?.translations) {
      if (validTranslations(session.translations)) translations = session.translations;
      else warning = '譯文編輯設定格式不正確，已保留匯出檔文字；請確認譯文內容。';
    }
    if (session?.timingReviews !== undefined) {
      if (validTimingReviews(session.timingReviews)) timingReviews = session.timingReviews;
      else warning ??= '時間軸校對設定無法讀取，歌詞檔中的時間戳已載入。';
    }
    if (session?.audioPath) linkedAudio = await loadAudio(session.audioPath);
  } catch {
    warning = '歌詞已開啟，但音訊位置或編輯設定未能完整載入。請確認音訊位置與譯文；匯出檔內的文字仍保留。';
  }
  if (!linkedAudio) audio = null;
  document = { id: randomUUID(), path: filePath, digest: digestLyrics(loaded.bytes), format: loaded.format };
  return { ...describeDocument(), text: loaded.text, audio: linkedAudio, translations, timingReviews, warning };
});

handle('lyrics:save', async request => {
  if (!request || typeof request.text !== 'string' || typeof request.saveAs !== 'boolean' ||
      (request.id !== null && typeof request.id !== 'string') ||
      (request.audioUrl !== null && (!audio || typeof request.audioUrl !== 'string' || request.audioUrl !== `lrc-audio://track/${audio.id}`))) {
    throw new Error('儲存資料格式不正確。請完整關閉並重新開啟 LRCEdit 後重試。');
  }
  if (Buffer.byteLength(request.text, 'utf8') > 10 * 1024 * 1024) throw new Error('歌詞超過第一版 10 MB 的限制。');
  if (request.translations !== undefined && !validTranslations(request.translations)) throw new Error('譯文儲存資料格式不正確。');
  const timingReviews = request.timingReviews ?? [];
  if (!validTimingReviews(timingReviews)) throw new Error('時間軸校對資料格式不正確。');
  if (request.id !== null && request.id !== document?.id) throw new Error('檔案狀態已改變，請另存為新檔。');
  if (timingReviews.length) {
    const response = await showChoice({
      type: 'warning', title: '時間軸尚未校對',
      message: `仍有 ${timingReviews.length} 行紅色時間軸待校對`,
      detail: '你可以取消儲存並回到歌詞區校對，或保留紅色標記繼續儲存',
      buttons: ['取消', '繼續儲存'], defaultId: 0, cancelId: 0
    });
    if (response !== 1) return null;
  }
  const current = request.id === document?.id ? document : null;
  let target = current?.path;
  if (request.saveAs || !target) {
    const track = request.audioUrl === null ? null : audio;
    const suggested = track ? `${path.parse(track.path).name}.lrc` : target ? path.basename(target) : '未命名.lrc';
    const defaultPath = target ? path.join(path.dirname(target), suggested) : track ? path.join(path.dirname(track.path), suggested) : suggested;
    const choice = await dialog.showSaveDialog(window, {
      title: '儲存歌詞', defaultPath, filters,
      properties: ['showOverwriteConfirmation', 'createDirectory']
    });
    if (choice.canceled || !choice.filePath) return null;
    target = choice.filePath;
  }
  if (!['.lrc', '.txt'].includes(path.extname(target).toLowerCase())) throw new Error('歌詞只能儲存為 .lrc 或 .txt，不會覆寫音訊或其他類型檔案。');
  if (audio && path.resolve(target).toLowerCase() === path.resolve(audio.path).toLowerCase()) throw new Error('無法覆寫目前開啟的音訊檔案。');
  if (current && path.resolve(target).toLowerCase() === path.resolve(current.path).toLowerCase()) {
    let disk = null;
    try { disk = await fs.readFile(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!disk || digestLyrics(disk) !== current.digest) {
      const response = await showChoice({
        type: 'warning', title: '原始檔案已變更',
        message: '此歌詞檔已被其他程式修改或移除。', detail: '覆寫會以目前編輯內容取代磁碟上的版本。選擇取消可保留內容並改用另存新檔。',
        buttons: ['取消', '覆寫檔案'], defaultId: 0, cancelId: 0
      });
      if (response !== 1) return null;
    }
  }
  const format = request.format || current?.format || { encoding: 'utf-8', bom: false };
  if (!['utf-8', 'utf-16le', 'utf-16be'].includes(format.encoding) || typeof format.bom !== 'boolean' ||
      (format.encoding !== 'utf-8' && !format.bom)) throw new Error('請選擇 UTF-8 或帶有 BOM 的 UTF-16 編碼。');
  const bytes = encode(request.text, format);
  await atomicWrite(target, bytes);
  document = { id: current?.id || randomUUID(), path: target, digest: digestLyrics(bytes), format };
  try { await writeSession(target, request.audioUrl === null ? null : audio.path, request.translations || [], timingReviews); }
  catch {
    dirty = true;
    return { ...describeDocument(), audioSaved: false, warning: '歌詞已儲存，但音訊位置或本機編輯設定儲存失敗。請確認軟體的 data 資料夾可寫入，再按儲存重試。' };
  }
  let warning;
  try { await drafts.write(null); }
  catch { warning = '歌詞已儲存，但無法清除本機草稿。'; }
  dirty = false;
  return { ...describeDocument(), audioSaved: true, warning };
});

async function loadAudio(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || filePath.includes('\0')) throw new Error('請從檔案總管拖入本機音訊檔案。');
  if (!audioExtensions.includes(path.extname(filePath).slice(1).toLowerCase())) throw new Error('請選擇支援的音訊檔案。');
  if (!(await fs.stat(filePath)).isFile()) throw new Error('選取的音訊不是一般檔案。');
  const info = await readAudioInfo(filePath);
  audio = { id: randomUUID(), path: filePath };
  return { name: path.basename(filePath), url: `lrc-audio://track/${audio.id}`, ...info };
}

handle('audio:open', async () => {
  const filePath = await chooseFile('開啟音訊', [{ name: '音訊檔案', extensions: audioExtensions }]);
  return filePath ? loadAudio(filePath) : null;
});

handle('audio:drop', loadAudio);

handle('document:confirm', async keepDraft => {
  const choices = keepDraft === true ? ['save', 'keep', 'discard', 'cancel'] : ['save', 'discard', 'cancel'];
  const labels = { save: '儲存', keep: '保留草稿', discard: '不儲存', cancel: '取消' };
  const response = await showChoice({
    type: 'question', title: '尚有未儲存的變更', message: '要先儲存目前的歌詞與音訊位置嗎？',
    detail: keepDraft === true ? '可保留本機草稿，下次開啟時選擇復原。選擇不儲存會捨棄目前的變更。' :
      '選擇不儲存並離開目前文件會捨棄尚未寫入檔案的歌詞或音訊位置變更。',
    buttons: choices.map(choice => labels[choice]), defaultId: 0, cancelId: choices.length - 1
  });
  return choices[response];
});

ipcMain.on('document:dirty', (event, value) => {
  if (!trusted(event) || typeof value !== 'boolean') return;
  dirty = value;
  if (process.platform === 'darwin') window.setDocumentEdited(value);
});
ipcMain.on('window:close', event => {
  if (!trusted(event) || operation) return;
  closing = true;
  window.close();
});
ipcMain.on('window:control', (event, action) => {
  if (process.platform !== 'win32' || !trusted(event)) return;
  if (action === 'minimize') window.minimize();
  if (action === 'toggle-maximize') {
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  }
  if (action === 'close') window.close();
  if (action === 'state') event.reply('window:maximized', window.isMaximized());
});

async function createWindow() {
  closing = false;
  dirty = false;
  window = new BrowserWindow({
    width: 1440, height: 940, minWidth: 800, minHeight: 520,
    frame: process.platform !== 'win32',
    title: 'LRCEdit', backgroundColor: '#f5f5f6', icon: path.join(__dirname, 'assets/lrc-editor.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  window.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const flags = params.editFlags;
    Menu.buildFromTemplate([
      { label: '剪下', role: 'cut', enabled: flags.canCut },
      { label: '複製', role: 'copy', enabled: flags.canCopy },
      { label: '貼上', role: 'paste', enabled: flags.canPaste },
      { type: 'separator' },
      { label: '全選', role: 'selectAll', enabled: flags.canSelectAll }
    ]).popup({ window });
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.on('maximize', () => window.webContents.send('window:maximized', true));
  window.on('unmaximize', () => window.webContents.send('window:maximized', false));
  window.on('close', event => {
    if (closing) return;
    if (operation || dirty) {
      event.preventDefault();
      if (!operation) window.webContents.send('window:close-request');
    }
  });
  if (devUrl) await window.loadURL(devUrl);
  else await window.loadFile(path.join(__dirname, '../dist/index.html'));
}

app.whenReady().then(async () => {
  protocol.handle('lrc-audio', async request => {
    const url = new URL(request.url);
    if (!audio || url.hostname !== 'track' || url.pathname !== `/${audio.id}` || !['GET', 'HEAD'].includes(request.method)) {
      return new Response('找不到音訊', { status: 404 });
    }
    try {
      return await serveAudio(request, audio.path);
    } catch {
      return new Response('無法讀取音訊', { status: 500 });
    }
  });
  await createWindow();
}).catch(error => {
  dialog.showErrorBox('無法啟動 LRCEdit', `${error.message}\n請確認已安裝依賴並執行 npm run build。`);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { recognition.cancel(); translation.cancel(); for (const instance of geminis.values()) instance.cancel(); });
