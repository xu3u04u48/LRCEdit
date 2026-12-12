const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app } = require('electron');
const { alignLyrics } = require('./align.cjs');

const release = 'b5907';
const revision = '5359861c739e955e79d9a303bcbc70fb988958b1';
const models = {
  turbo: { label: 'Large v3 Turbo · Q5_0', file: 'ggml-large-v3-turbo-q5_0.bin', size: 574041195, hash: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
  'medium-q5': { label: 'Medium · Q5_0', file: 'ggml-medium-q5_0.bin', size: 539212467, hash: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f' }
};
const engines = {
  gpu: { label: 'NVIDIA GPU · CUDA 12.4', file: 'whisper-bin-win-cuda-12.4.0-x64.zip', size: 735571214, hash: '34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039' },
  cpu: { label: 'CPU · 通用模式', file: 'whisper-bin-x64.zip', size: 9168428, hash: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' }
};
const languages = new Set(['auto', 'ja', 'zh', 'en', 'ko', 'fr', 'de', 'es']);
const profiles = {
  fast: { label: '速度', description: '單一路徑解碼，略過重試以減少運算；難辨識的段落可能較容易漏配。', args: ['-bs', '1', '-bo', '1', '-nf'] },
  balanced: { label: '平衡', description: '使用 5 路搜尋並允許重試，延續原本的運算設定。', args: ['-bs', '5', '-bo', '5'] },
  quality: { label: '品質', description: '使用 8 路搜尋並允許重試，增加運算量；仍需試聽校對時間軸。', args: ['-bs', '8', '-bo', '8'] }
};
const canceled = '已取消 AI 作業。';

function createRecognition(sendProgress) {
  let active = null;
  const folder = path.join(app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'), 'data', 'recognition');
  const jobs = path.join(folder, 'jobs');
  const engineFolder = device => path.join(folder, 'engines', `${release}-${device}`);
  const modelPath = model => path.join(folder, 'models', models[model].file);

  function validate(request) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('本機 AI 引擎目前支援 Windows x64。');
    if (!request || !Object.hasOwn(models, request.model) || !Object.hasOwn(engines, request.device) ||
        typeof request.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(request.requestId) ||
        (request.replace !== undefined && typeof request.replace !== 'boolean')) {
      throw new Error('AI 作業設定不正確。');
    }
  }

  async function isFile(target, size) {
    try { const stat = await fs.stat(target); return stat.isFile() && (size === undefined || stat.size === size); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false; throw error; }
  }

  async function executable(device) {
    try {
      const base = engineFolder(device);
      const manifest = JSON.parse(await fs.readFile(path.join(base, 'installed.json'), 'utf8'));
      if (manifest.hash !== engines[device].hash || typeof manifest.executable !== 'string') return null;
      const target = path.resolve(base, manifest.executable);
      if (!target.startsWith(base + path.sep) || path.basename(target).toLowerCase() !== 'whisper-cli.exe') return null;
      return await isFile(target) ? target : null;
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function ffmpegPath() {
    const directories = [path.join(folder, 'tools'), ...(process.env.PATH || '').split(path.delimiter)];
    for (const directory of directories) {
      if (!directory) continue;
      const target = path.resolve(directory.replace(/^"|"$/g, ''), 'ffmpeg.exe');
      if (await isFile(target)) return target;
    }
    return null;
  }

  async function status() {
    return {
      folder, ffmpegAvailable: Boolean(await ffmpegPath()),
      models: await Promise.all(Object.entries(models).map(async ([id, value]) => ({ id, label: value.label, file: value.file, size: value.size, installed: await isFile(modelPath(id), value.size) }))),
      profiles: Object.entries(profiles).map(([id, value]) => ({ id, label: value.label, description: value.description })),
      engines: await Promise.all(Object.entries(engines).map(async ([id, value]) => ({ id, label: value.label, size: value.size, installed: Boolean(await executable(id)) })))
    };
  }

  function notify(job, stage, message, percent = null) {
    if (!job.signal.aborted) sendProgress({ requestId: job.id, stage, message, percent });
  }

  function check(job) { if (job.signal.aborted) throw new Error(canceled); }

  async function withJob(request, action) {
    validate(request);
    if (active) throw new Error('已有 AI 作業進行中。');
    const controller = new AbortController();
    const job = { id: request.requestId, signal: controller.signal, controller, directory: path.join(jobs, `job-${randomUUID()}`) };
    active = job;
    const timeout = setTimeout(() => controller.abort(), 2 * 60 * 60 * 1000);
    try {
      await fs.mkdir(job.directory, { recursive: true });
      return await action(job);
    } catch (error) {
      if (job.signal.aborted) throw new Error(canceled);
      if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw new Error('AI 資料夾無法寫入。請確認軟體 data 資料夾有寫入權限。');
      throw error;
    } finally {
      clearTimeout(timeout);
      const target = path.resolve(job.directory);
      // Only this job's verified, randomly named directory may be removed recursively.
      if (path.dirname(target) === path.resolve(jobs) && /^job-[a-f0-9-]+$/.test(path.basename(target))) {
        await fs.rm(target, { recursive: true, force: true }).catch(() => {});
      }
      active = null;
    }
  }

  async function download(job, asset, url, target, label) {
    check(job);
    notify(job, 'download', `下載${label}`, 0);
    const partial = path.join(job.directory, `${randomUUID()}.part`);
    let received = 0;
    let updated = 0;
    const hash = createHash('sha256');
    try {
      const response = await fetch(url, { signal: job.signal, headers: { 'User-Agent': 'LRC-Editor' } });
      if (!response.ok || !response.body) throw new Error(`下載${label}失敗（HTTP ${response.status}）。`);
      const counter = new Transform({
        transform(chunk, _encoding, callback) {
          received += chunk.length;
          if (received > asset.size) { callback(new Error(`下載${label}的大小不正確。`)); return; }
          hash.update(chunk);
          if (Date.now() - updated > 200) {
            notify(job, 'download', `下載${label}`, Math.min(99, Math.floor(received / asset.size * 100)));
            updated = Date.now();
          }
          callback(null, chunk);
        }
      });
      await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(partial, { flags: 'wx' }), { signal: job.signal });
      check(job);
      notify(job, 'verify', `校驗${label}`, null);
      if (received !== asset.size || hash.digest('hex') !== asset.hash) throw new Error(`${label}校驗失敗，請重新下載。`);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(partial, target);
    } catch (error) {
      if (job.signal.aborted) throw error;
      if (error instanceof TypeError) throw new Error(`無法下載${label}。請確認可連線至 GitHub 與 Hugging Face。`);
      throw error;
    }
  }

  function runProcess(job, command, args, onOutput, env = {}) {
    check(job);
    return new Promise((resolve, reject) => {
      let details = '';
      const child = spawn(command, args, { windowsHide: true, shell: false, cwd: job.directory, env: { ...process.env, ...env } });
      const abort = () => child.kill();
      const collect = buffer => {
        const text = buffer.toString('utf8');
        details = (details + text).slice(-6000);
        onOutput?.(text);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      job.signal.addEventListener('abort', abort, { once: true });
      if (job.signal.aborted) abort();
      child.once('error', error => {
        job.signal.removeEventListener('abort', abort);
        reject(new Error(error.code === 'ENOENT' ? '找不到本機辨識工具，請重新下載引擎並確認 FFmpeg 可用。' : `無法啟動本機工具：${error.message}`));
      });
      child.once('close', code => {
        job.signal.removeEventListener('abort', abort);
        if (job.signal.aborted) reject(new Error(canceled));
        else if (code !== 0) reject(new Error(`本機工具執行失敗（${code}）。${details.trim().slice(-1800)}`));
        else resolve();
      });
    });
  }

  async function findCli(directory, depth = 0) {
    if (depth > 8) return null;
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === 'whisper-cli.exe') return target;
      if (entry.isDirectory()) { const found = await findCli(target, depth + 1); if (found) return found; }
    }
    return null;
  }

  async function install(request) {
    return withJob(request, async job => {
      if (request.replace || !await executable(request.device)) {
        const asset = engines[request.device];
        const archive = path.join(job.directory, 'engine.zip');
        await download(job, asset, `https://github.com/ggml-org/whisper.cpp/releases/download/${release}/${asset.file}`, archive, '辨識引擎');
        notify(job, 'extract', '正在安裝本機引擎');
        const unpacked = path.join(job.directory, 'engine');
        const script = await fs.readFile(path.join(__dirname, 'recognition-extract.ps1'), 'utf8');
        const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        await runProcess(job, powershell, ['-NoProfile', '-NonInteractive', '-Command', `& { ${script} } -Archive $env:LRC_AI_ARCHIVE -Destination $env:LRC_AI_DESTINATION`], undefined,
          { LRC_AI_ARCHIVE: archive, LRC_AI_DESTINATION: unpacked });
        check(job);
        const cli = await findCli(unpacked);
        if (!cli) throw new Error('引擎壓縮檔未包含 whisper-cli.exe。');
        const destination = engineFolder(request.device);
        await fs.mkdir(destination, { recursive: true });
        await fs.cp(unpacked, destination, { recursive: true });
        check(job);
        await fs.writeFile(path.join(destination, 'installed.json'), JSON.stringify({ hash: asset.hash, executable: path.relative(unpacked, cli) }), 'utf8');
      }
      if (request.replace || !await isFile(modelPath(request.model), models[request.model].size)) {
        const asset = models[request.model];
        await download(job, asset, `https://huggingface.co/ggerganov/whisper.cpp/resolve/${revision}/${asset.file}`, modelPath(request.model), '語音模型');
      }
      notify(job, 'done', '模型與引擎已就緒', 100);
      return status();
    });
  }

  async function align(request, audio) {
    validate(request);
    const profile = request.profile === undefined ? 'balanced' : request.profile;
    if (typeof profile !== 'string' || !Object.hasOwn(profiles, profile)) throw new Error('請選擇有效的運算模式。');
    if (!audio || request.audioUrl !== `lrc-audio://track/${audio.id}`) throw new Error('音訊已改變，請重新載入音訊後辨識。');
    if (!languages.has(request.language) || !Array.isArray(request.lyrics) || !request.lyrics.length || request.lyrics.length > 3000 ||
        request.lyrics.some(line => !line || typeof line.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(line.id) ||
          typeof line.text !== 'string' || !line.text.trim() || line.text.length > 2000) ||
        new Set(request.lyrics.map(line => line.id)).size !== request.lyrics.length ||
        request.lyrics.reduce((total, line) => total + line.text.length, 0) > 20000) throw new Error('請載入有效歌詞，每次對時以 20,000 字元為限。');
    return withJob(request, async job => {
      const command = await executable(request.device);
      if (!command || !await isFile(modelPath(request.model), models[request.model].size)) throw new Error('請先下載所選模型與引擎。');
      const ffmpeg = await ffmpegPath();
      if (!ffmpeg) throw new Error('找不到 FFmpeg。請安裝並加入 PATH，或放入軟體 data/recognition/tools/ffmpeg.exe。');
      const wave = path.join(job.directory, 'audio.wav');
      const output = path.join(job.directory, 'result');
      notify(job, 'convert', '正在準備對時音訊');
      await runProcess(job, ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', audio.path, '-map', '0:a:0', '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wave]);
      const message = `正在分析音訊中的人聲時間位置（${profiles[profile].label}模式）`;
      notify(job, 'analyze', message, 0);
      const args = ['-m', modelPath(request.model), '-f', wave, '-l', request.language, '-ojf', '-of', output, '-pp', '-ml', '1', '-t', String(Math.max(1, Math.min(8, os.availableParallelism() - 2))), ...profiles[profile].args];
      if (request.device === 'cpu') args.push('-ng');
      let pending = '';
      try {
        await runProcess(job, command, args, text => {
          pending = (pending + text).slice(-2000);
          for (const match of pending.matchAll(/progress\s*=\s*(\d+)%/g)) {
            notify(job, 'analyze', message, Math.min(99, Number(match[1])));
          }
          pending = pending.slice(pending.lastIndexOf('\n') + 1);
        });
      } catch (error) {
        if (job.signal.aborted) throw error;
        throw new Error(`${request.device === 'gpu' ? 'GPU 分析失敗，可改選 CPU 並下載 CPU 引擎後重試。' : '音訊分析失敗。'}${error.message}`);
      }
      check(job);
      const resultFile = output + '.json';
      const stat = await fs.stat(resultFile);
      if (stat.size > 20 * 1024 * 1024) throw new Error('音訊時間資料過大，請改用較短的音訊。');
      const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
      if (!Array.isArray(result.transcription) || result.transcription.length > 20000) throw new Error('音訊時間資料格式不正確。');
      const words = [];
      for (const item of result.transcription) {
        if (!Array.isArray(item.tokens)) continue;
        for (const token of item.tokens) {
          const start = token.offsets?.from / 1000;
          const end = token.offsets?.to / 1000;
          if (token.id >= 50257 || typeof token.text !== 'string' || /^\[.*\]$/.test(token.text) ||
              !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end > 86400 ||
              (words.length && start < words.at(-1).start)) continue;
          words.push({ start, text: token.text });
          if (words.length > 40000) throw new Error('音訊時間資料過長，請分段對時。');
        }
      }
      if (!words.length) throw new Error('模型未提供可用的人聲時間位置。請指定歌曲語言或更換模型後重試。');
      notify(job, 'align', '正在逐行對齊現有歌詞', 0);
      const matches = await alignLyrics(request.lyrics, words, {
        check: () => check(job), progress: percent => notify(job, 'align', '正在逐行對齊現有歌詞', percent)
      });
      const matched = matches.filter(line => line.start !== null).length;
      notify(job, 'done', `已找到 ${matched} / ${matches.length} 行的時間位置，歌詞文字未修改`, 100);
      return { audioUrl: request.audioUrl, language: result.result?.language || request.language, matches };
    });
  }

  function cancel(requestId) {
    if (!active || (requestId !== undefined && requestId !== active.id)) return false;
    active.controller.abort();
    return true;
  }

  return { status, install, align, cancel };
}

module.exports = { createRecognition };
