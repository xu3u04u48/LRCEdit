const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function decode(buffer) {
  let encoding = 'utf-8';
  let bom = false;
  let start = 0;
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    bom = true;
    start = 3;
  } else if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    encoding = 'utf-16le';
    bom = true;
    start = 2;
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    encoding = 'utf-16be';
    bom = true;
    start = 2;
  }
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(buffer.subarray(start));
  } catch {
    throw new Error('無法無損讀取此檔案。第一版支援 UTF-8，以及帶有 BOM 的 UTF-16 LE／BE；請先以文字編輯器另存為這些編碼。原檔未變更。');
  }
  if (text.includes('\0')) throw new Error('檔案含有 NUL 字元，可能是未標示編碼的 UTF-16 或非文字檔。請另存為 UTF-8 後開啟。');
  return { text, format: { encoding, bom } };
}

function encode(text, format) {
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text)) {
    throw new Error('歌詞含有不完整的 Unicode 字元，請修正後再儲存。');
  }
  if (text.includes('\0')) throw new Error('歌詞含有 NUL 字元，請移除後再儲存。');
  if (format.encoding === 'utf-8') {
    const body = Buffer.from(text, 'utf8');
    return format.bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
  }
  const body = Buffer.from(text, 'utf16le');
  if (format.encoding === 'utf-16be') body.swap16();
  if (!format.bom) return body;
  const prefix = format.encoding === 'utf-16be' ? [0xfe, 0xff] : [0xff, 0xfe];
  return Buffer.concat([Buffer.from(prefix), body]);
}

async function readLyrics(filePath) {
  if (!['.lrc', '.txt'].includes(path.extname(filePath).toLowerCase())) throw new Error('請選擇 .lrc 或 .txt 歌詞檔。');
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error('請選擇 10 MB 以內的歌詞文字檔。');
  const bytes = await fs.readFile(filePath);
  return { bytes, ...decode(bytes) };
}

async function atomicWrite(filePath, bytes) {
  const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, 'wx');
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, filePath);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(temporary).catch(error => {
      if (error.code !== 'ENOENT') console.error('暫存檔清理失敗：', error.message);
    });
  }
}

module.exports = { readLyrics, encode, atomicWrite };
