const releasesUrl = 'https://github.com/xu3u04u48/LRCEdit/releases/latest';
const latestReleaseApi = 'https://api.github.com/repos/xu3u04u48/LRCEdit/releases/latest';

function versionParts(version) {
  if (typeof version !== 'string') return null;
  const match = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

async function checkForUpdate(current) {
  const installed = versionParts(current);
  if (!installed) throw new Error('無法辨識目前的 LRCEdit 版本。');

  const signal = AbortSignal.timeout(10000);
  let response;
  try {
    response = await fetch(latestReleaseApi, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'LRCEdit',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      redirect: 'error',
      signal
    });
  } catch {
    throw new Error(signal.aborted ? '檢查更新逾時。' : '無法連線到 GitHub。');
  }
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    throw new Error('GitHub 暫時限制請求次數。請稍後再檢查。');
  }
  if (response.status === 404) throw new Error('GitHub 上找不到 LRCEdit 的公開正式版。');
  if (!response.ok) throw new Error(`GitHub 暫時無法回應更新檢查（HTTP ${response.status}）。`);

  let release;
  try { release = await response.json(); }
  catch { throw new Error(signal.aborted ? '檢查更新逾時。' : '無法讀取 GitHub 發行資訊。'); }
  const latest = versionParts(release?.tag_name);
  if (!latest || release.draft !== false || release.prerelease !== false) {
    throw new Error('GitHub 發行版的版本格式不受支援。');
  }
  const [major, minor, patch] = latest.map((part, index) => part - installed[index]);
  return (major || minor || patch) > 0 ? { status: 'available', latest: latest.join('.') } : { status: 'current' };
}

module.exports = { checkForUpdate, releasesUrl };
