const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { atomicWrite } = require('./files.cjs');
const { validTranslations, validTimingReviews } = require('./session.cjs');

const limit = 128 * 1024 * 1024;
const draftName = /^(\d+)-[a-f0-9-]{36}\.json$/;

function validFormat(format) {
  return format && ['utf-8', 'utf-16le', 'utf-16be'].includes(format.encoding) &&
    typeof format.bom === 'boolean' && (format.encoding === 'utf-8' || format.bom);
}

function validSnapshot(value) {
  return value && typeof value.text === 'string' && validFormat(value.format) && validTranslations(value.translations) &&
    (value.timingReviews === undefined || validTimingReviews(value.timingReviews));
}

function validPath(value) {
  return typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0');
}

function processActive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

function createDraftStore(folder) {
  const ownPath = path.join(folder, `${process.pid}-${randomUUID()}.json`);
  let pending = Promise.resolve();
  const enqueue = action => {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  };

  async function remove(filePath) {
    try { await fs.unlink(filePath); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  return {
    write: value => enqueue(async () => {
      if (value === null) return remove(ownPath);
      const bytes = Buffer.from(JSON.stringify({ version: 1, ...value }), 'utf8');
      if (bytes.length > limit) throw new Error('草稿內容過大，無法建立本機備份。');
      await fs.mkdir(folder, { recursive: true });
      await atomicWrite(ownPath, bytes);
    }),
    async latest() {
      let entries;
      try { entries = await fs.readdir(folder, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      const candidates = [];
      for (const entry of entries) {
        const pid = Number(draftName.exec(entry.name)?.[1]);
        if (!entry.isFile() || !Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) continue;
        const filePath = path.join(folder, entry.name);
        if (filePath !== ownPath && processActive(pid)) continue;
        try { candidates.push({ filePath, stat: await fs.stat(filePath) }); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      candidates.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
      let invalid = false;
      for (const { filePath, stat } of candidates) {
        if (stat.size > limit) { invalid = true; continue; }
        let raw;
        try { raw = await fs.readFile(filePath, 'utf8'); }
        catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        try {
          const value = JSON.parse(raw);
          const base = value?.source;
          if (value?.version !== 1 || !validSnapshot(value) ||
              (base !== null && (!validPath(base?.path) || !['.lrc', '.txt'].includes(path.extname(base.path).toLowerCase()) ||
                typeof base.digest !== 'string' || !/^[a-f0-9]{64}$/.test(base.digest) || !validFormat(base.format))) ||
              (value.audioPath !== null && !validPath(value.audioPath))) throw new Error('Invalid draft');
          return { filePath, value, modifiedAt: stat.mtime };
        } catch { invalid = true; }
      }
      if (invalid) throw new Error('本機草稿損毀或過大，無法復原。草稿檔仍保留在復原資料夾。');
      return null;
    },
    discard: candidate => enqueue(() => remove(candidate.filePath)),
    claim: candidate => enqueue(async () => {
      if (candidate.filePath !== ownPath) await fs.rename(candidate.filePath, ownPath);
    })
  };
}

module.exports = { createDraftStore, validSnapshot };
