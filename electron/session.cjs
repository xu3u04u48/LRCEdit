const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { app } = require('electron');
const { atomicWrite } = require('./files.cjs');

function sessionPath(filePath) {
  const folder = app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..');
  const resolved = path.resolve(filePath);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const name = createHash('sha256').update(key).digest('hex');
  return path.join(folder, 'data', 'audio-links', `${name}.lrc.editor.json`);
}

async function readSettings(target) {
  let stat;
  try { stat = await fs.stat(target); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('編輯設定檔無法讀取。');
  const text = await fs.readFile(target, 'utf8');
  if (Buffer.byteLength(text, 'utf8') > 8 * 1024 * 1024) throw new Error('編輯設定檔過大。');
  const session = JSON.parse(text);
  if (!session || session.version !== 1 || (session.audioPath !== null &&
      (typeof session.audioPath !== 'string' || !path.isAbsolute(session.audioPath) || session.audioPath.includes('\0')))) {
    throw new Error('音訊位置設定格式不正確。');
  }
  return session;
}

async function readSession(filePath) {
  return await readSettings(sessionPath(filePath)) ?? await readSettings(`${filePath}.editor.json`);
}

function validTranslations(records) {
  return Array.isArray(records) && records.length <= 100000 && records.every(record => record && Object.keys(record).length === 3 &&
    Number.isSafeInteger(record.index) && record.index >= 0 && typeof record.raw === 'string' && record.raw.length <= 10000 &&
    record.translation && Object.keys(record.translation).length === 3 && typeof record.translation.source === 'string' &&
    record.translation.source.length <= 2000 && typeof record.translation.text === 'string' && record.translation.text.trim() &&
    record.translation.text.length <= 4000 && !/[\r\n\0]/.test(record.raw + record.translation.source + record.translation.text) &&
    ['zh-TW', 'zh-CN', 'ja', 'en', 'ko', 'und'].includes(record.translation.target)) &&
    new Set(records.map(record => record.index)).size === records.length;
}

function validTimingReviews(records) {
  return Array.isArray(records) && records.length <= 100000 && records.every(record => record &&
    Number.isSafeInteger(record.index) && record.index >= 0 && typeof record.raw === 'string' && !/[\r\n\0]/.test(record.raw) &&
    Array.isArray(record.stamps) && record.stamps.length > 0 && record.stamps.length <= 100000 &&
    record.stamps.every(stamp => Number.isSafeInteger(stamp) && stamp >= 0) &&
    new Set(record.stamps).size === record.stamps.length) &&
    new Set(records.map(record => record.index)).size === records.length;
}

async function writeSession(filePath, audioPath, translations = [], timingReviews = []) {
  if (!validTranslations(translations)) throw new Error('譯文設定格式不正確。');
  if (!validTimingReviews(timingReviews)) throw new Error('時間軸校對設定格式不正確。');
  const target = sessionPath(filePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const text = JSON.stringify({ version: 1, lyricsPath: path.resolve(filePath), audioPath,
    ...(translations.length ? { translations } : {}), ...(timingReviews.length ? { timingReviews } : {}) }, null, 2) + '\n';
  if (Buffer.byteLength(text, 'utf8') > 8 * 1024 * 1024) throw new Error('編輯設定檔過大。');
  await atomicWrite(target, Buffer.from(text, 'utf8'));
}

module.exports = { readSession, writeSession, validTranslations, validTimingReviews };
