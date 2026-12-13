const { BrowserWindow } = require('electron');
const path = require('node:path');
const { translate } = require('./i18n/locale.cjs');

const escapeHtml = text => String(text).replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);

async function showStartupProblem({ title, detail }, editor, language) {
  title = translate(language, title);
  const alert = new BrowserWindow({
    title, width: 500, height: 320, frame: false, show: false, resizable: false, maximizable: false,
    backgroundColor: '#f5f5f6', icon: path.join(__dirname, 'assets/lrcraft.ico'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'startup-problem' }
  });
  alert.setMenu(null);
  alert.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  alert.webContents.on('will-navigate', event => {
    event.preventDefault();
    if (event.url === 'about:blank') alert.close();
  });
  alert.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    event.preventDefault();
    alert.close();
  });
  if (editor && !editor.isDestroyed()) editor.destroy();

  const html = `<!doctype html><html lang="${language}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${escapeHtml(title)}</title>
<style>
* { box-sizing: border-box }
body { margin: 0; height: 100dvh; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; gap: 18px; padding: 24px;
  background: #f5f5f6; color: #20242b; font: 15px/1.5 'Segoe UI', 'Microsoft JhengHei', sans-serif }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; app-region: drag }
h1 { margin: 0; font-size: 19px }
p { margin: 0; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: #596575 }
a { app-region: no-drag; text-decoration: none }
a:focus-visible { outline: 2px solid #007fa8; outline-offset: 2px }
.close { display: grid; place-items: center; flex: 0 0 34px; height: 34px; border-radius: 5px; color: #596575; font-size: 19px }
.close:hover { background: #c43849; color: white }
.done { justify-self: end; border-radius: 5px; padding: 8px 18px; background: #007fa8; color: white }
.done:hover { background: #006b8e }
</style>
<header><h1>${escapeHtml(title)}</h1><a class="close" href="about:blank" aria-label="${escapeHtml(translate(language, '關閉視窗'))}">×</a></header>
<p>${escapeHtml(detail)}</p>
<a class="done" href="about:blank">${escapeHtml(translate(language, '關閉'))}</a></html>`;
  try {
    await alert.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    alert.show();
  } catch (error) {
    if (!alert.isDestroyed()) alert.destroy();
    throw error;
  }
}

module.exports = { showStartupProblem };
