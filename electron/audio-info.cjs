const fs = require('node:fs/promises');
const path = require('node:path');
const { nativeImage } = require('electron');

const maxImageBytes = 16 * 1024 * 1024;
const coverNames = ['cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.jpeg', 'folder.png', 'front.jpg', 'front.jpeg', 'front.png'];
const text = value => typeof value === 'string' ? value.replace(/[\r\n\0]+/g, ' ').trim() : '';

function thumbnail(bytes) {
  if (!bytes?.length || bytes.length > maxImageBytes) return null;
  try {
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    const scale = Math.min(1, 256 / Math.max(width, height));
    return image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'best' }).toDataURL();
  } catch {
    return null;
  }
}

async function folderCover(filePath) {
  try {
    const folder = path.dirname(filePath);
    const entries = await fs.readdir(folder, { withFileTypes: true });
    for (const name of coverNames) {
      const entry = entries.find(item => item.isFile() && item.name.toLowerCase() === name);
      if (!entry) continue;
      try {
        const target = path.join(folder, entry.name);
        const stat = await fs.stat(target);
        if (!stat.isFile() || stat.size > maxImageBytes) continue;
        const cover = thumbnail(await fs.readFile(target));
        if (cover) return cover;
      } catch {}
    }
  } catch {}
  return null;
}

async function readAudioInfo(filePath) {
  let metadata = {};
  let cover = null;
  let warning;
  try {
    const { parseFile, selectCover } = await import('music-metadata');
    const { common } = await parseFile(filePath, { duration: false, skipCovers: false, maxMemoryAllocation: maxImageBytes });
    metadata = { title: text(common.title), artist: text(common.artist || common.artists?.join('、')), album: text(common.album) };
    const picture = selectCover(common.picture);
    if (picture) cover = thumbnail(picture.data);
  } catch {
    warning = '無法讀取音訊標籤，改以檔名顯示。';
  }
  if (!cover) cover = await folderCover(filePath);
  return { metadata, cover, warning };
}

module.exports = { readAudioInfo };
