const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { unlink } = require('node:fs/promises');

const owner = 'xu3u04u48';
const preferredRepo = 'LRCraft';
const legacyRepo = 'LRCEdit';
const releaseRoot = repo => `https://github.com/${owner}/${repo}/releases`;
const sha512Pattern = /^[A-Za-z0-9+/]{86}==$/;

function versionParts(version) {
  if (typeof version !== 'string') return null;
  const match = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

function releaseUpdate(current, release) {
  const installed = versionParts(current);
  if (!installed) throw new Error('無法辨識目前的 LRCraft 版本。');
  const latest = versionParts(release?.tag_name);
  if (!latest || release.draft !== false || release.prerelease !== false) {
    throw new Error('GitHub 發行版的版本格式不受支援。');
  }
  const [major, minor, patch] = latest.map((part, index) => part - installed[index]);
  if ((major || minor || patch) <= 0) return null;
  const version = latest.join('.');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const uploaded = file => assets.some(asset => asset?.name === file && asset.state === 'uploaded');
  const names = [`LRCEdit.Setup.${version}.exe`, `LRCraft.Setup.${version}.exe`].filter(uploaded);
  const notes = typeof release.body === 'string' ?
    release.body.replace(/^[ \t]*\*\*Full Changelog\*\*:[^\r\n]*$/gim, '').trim() : '';
  return { version, names, notes, downloadable: names.length > 0 && uploaded('latest.yml') };
}

function updateFile(release, info) {
  const files = info?.files;
  if (info?.version !== release.version || !Array.isArray(files) || files.length !== 1) return null;
  const file = files[0];
  if (!file || !release.names.includes(file.url) || typeof file.sha512 !== 'string' || !sha512Pattern.test(file.sha512) ||
      (info.path !== undefined && info.path !== file.url) || (info.sha512 !== undefined && info.sha512 !== file.sha512) ||
      (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size <= 0))) return null;
  return file;
}

async function verifyInstaller(installer, file) {
  const hash = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(installer)) {
    hash.update(chunk);
    size += chunk.length;
  }
  if (hash.digest('base64') !== file.sha512 || (file.size !== undefined && file.size !== size)) {
    throw new Error('Installer digest or size mismatch');
  }
}

async function checkForUpdate(current) {
  if (!versionParts(current)) throw new Error('無法辨識目前的 LRCraft 版本。');
  const signal = AbortSignal.timeout(10000);
  const request = repo => fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'LRCraft',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    redirect: 'error',
    signal
  });
  let repo = preferredRepo;
  let response;
  try {
    response = await request(repo);
    // Keep the current repository usable until its new name is live.
    if (response.status === 404) {
      repo = legacyRepo;
      response = await request(repo);
    }
  } catch {
    throw new Error(signal.aborted ? '檢查更新逾時。' : '無法連線到 GitHub。');
  }
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    throw new Error('GitHub 暫時限制請求次數。請稍後再檢查。');
  }
  if (response.status === 404) throw new Error('GitHub 上找不到公開正式版。');
  if (!response.ok) throw new Error(`GitHub 暫時無法回應更新檢查（HTTP ${response.status}）。`);

  let release;
  try { release = await response.json(); }
  catch { throw new Error(signal.aborted ? '檢查更新逾時。' : '無法讀取 GitHub 發行資訊。'); }
  return { repo, update: releaseUpdate(current, release) };
}

function createUpdates({ enabled, version, notify, setClosing }) {
  const updater = enabled ? require('electron-updater').autoUpdater : null;
  let state = { status: 'idle' };
  let release;
  let sourceRepo = legacyRepo;
  let installerFile;
  let started = false;
  const setStatus = next => { state = next; notify(next); return next; };
  const available = message => setStatus({
    status: 'available', latest: release.version, canDownload: Boolean(updater && release.downloadable), notes: release.notes, message
  });

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    updater.disableWebInstaller = true;
    updater.on('download-progress', progress => {
      if (state.status === 'downloading' && Number.isFinite(progress.percent)) {
        setStatus({ ...state, percent: Math.max(0, Math.min(100, Math.floor(progress.percent))) });
      }
    });
    updater.on('error', () => {
      if (state.status === 'installing') {
        setClosing(false);
        setStatus({ status: 'ready', latest: release.version, message: '無法啟動安裝程式。請重試或到 GitHub 下載。' });
      }
    });
  }

  return {
    releasesUrl: () => `${releaseRoot(sourceRepo)}/latest`,
    async check(automatic = false) {
      if ((automatic && (!updater || started)) || ['checking', 'downloading', 'ready', 'installing'].includes(state.status)) return state;
      started = true;
      setStatus({ status: 'checking' });
      try {
        const result = await checkForUpdate(version());
        sourceRepo = result.repo;
        release = result.update;
        return release ? available() : setStatus({ status: 'current' });
      } catch (error) {
        return setStatus({ status: 'error', message: error.message });
      }
    },
    async download() {
      if (state.status !== 'available' || !state.canDownload) return state;
      setStatus({ status: 'downloading', latest: release.version, percent: 0 });
      try {
        updater.setFeedURL({ provider: 'generic', url: `${releaseRoot(sourceRepo)}/download/v${release.version}/`, useMultipleRangeRequest: false });
        const result = await updater.checkForUpdates();
        const file = updateFile(release, result?.updateInfo);
        if (!file) {
          return available('更新資訊與發行版不符。可前往 GitHub 發行頁下載。');
        }
        await updater.downloadUpdate();
        installerFile = file;
        return setStatus({ status: 'ready', latest: release.version });
      } catch {
        return available('下載或驗證更新失敗。請稍後重試。');
      }
    },
    async install() {
      if (state.status !== 'ready') throw new Error('請先下載並驗證新版安裝檔。');
      setStatus({ status: 'installing', latest: release.version });
      const installer = updater.installerPath;
      try {
        await verifyInstaller(installer, installerFile);
      } catch {
        if (installer) {
          try { await unlink(installer); }
          catch (error) {
            if (error.code !== 'ENOENT') return available('無法清除驗證失敗的安裝檔。請關閉 LRCraft 後重試，或到 GitHub 下載。');
          }
        }
        return available('安裝檔無法驗證，請重新下載。');
      }
      try {
        setClosing(true);
        updater.quitAndInstall(false, true);
        return state;
      } catch {
        setClosing(false);
        return setStatus({ status: 'ready', latest: release.version, message: '無法啟動安裝程式。請重試或到 GitHub 下載。' });
      }
    }
  };
}

module.exports = { createUpdates, releaseUpdate, updateFile, verifyInstaller };
