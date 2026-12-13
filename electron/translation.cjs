const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app } = require('electron');
const { startSession } = require('./translation-session.cjs');
const { startAtomicSession } = require('./atomic-session.cjs');
const { startGpuMonitor } = require('./translation-metrics.cjs');

const { models, profiles, releases, defaultRelease, atomicRelease, chatOptions } = require('./translation-models.cjs');
const { languages, translateContext } = require('./translation-context.cjs');
const canceled = '已取消 AI 翻譯。';

function createTranslation(sendProgress) {
  let active = null;
  const folder = path.join(app?.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'), 'data', 'translation');
  const atomicFolder = path.join(app?.getPath('userData') || folder, 'translation', 'atomic');
  const storage = release => release === atomicRelease ? atomicFolder : folder;
  const modelPath = (id, file = models[id].file) => path.join(storage(models[id].release), 'models', file);
  const modelAssets = id => models[id].shards || [models[id]];
  const engineFolder = (release, device) => path.join(storage(release), 'engines', `${release}-${device}`);
  const signature = (release, device) => releases[release][device].assets.map(asset => asset.hash).join(':');

  function validate(request) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('本機翻譯引擎目前支援 Windows x64。');
    if (!request || typeof request.device !== 'string' || !Object.hasOwn(releases[defaultRelease], request.device) ||
        typeof request.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(request.requestId) ||
        (request.replace !== undefined && typeof request.replace !== 'boolean')) throw new Error('翻譯作業設定不正確。');
    const id = request.model === undefined ? 'qwen-4b' : request.model;
    if (typeof id !== 'string' || !Object.hasOwn(models, id)) throw new Error('請選擇有效的翻譯模型。');
    if (!Object.hasOwn(releases[models[id].release || defaultRelease], request.device)) {
      throw new Error('此模型不支援所選的運算硬體。');
    }
    return id;
  }

  async function isFile(target, size) {
    try { const stat = await fs.stat(target); return stat.isFile() && (size === undefined || stat.size === size); }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
  }

  async function remainingModelBytes(id) {
    let remaining = 0;
    for (const asset of modelAssets(id)) {
      if (!await isFile(modelPath(id, asset.file), asset.size)) remaining += asset.size;
    }
    return remaining;
  }

  async function executable(release, device) {
    const base = engineFolder(release, device);
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(base, 'installed.json'), 'utf8'));
      if (manifest.signature !== signature(release, device) || typeof manifest.executable !== 'string' ||
          !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 200) return null;
      const target = path.resolve(base, manifest.executable);
      const entrypoint = releases[release][device].entrypoint;
      const executableName = path.basename(target).toLowerCase();
      if (!target.startsWith(base + path.sep) ||
          (entrypoint ? executableName !== entrypoint : !/^llama-(cli|server)\.exe$/i.test(executableName))) return null;
      for (const file of manifest.files) {
        if (typeof file !== 'string') return null;
        const item = path.resolve(base, file);
        if (!item.startsWith(base + path.sep) || !await isFile(item)) return null;
      }
      const server = entrypoint ? target : path.join(path.dirname(target), 'llama-server.exe');
      if (!manifest.files.some(file => path.resolve(base, file) === server)) return null;
      return await isFile(server) ? server : null;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code) || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function status() {
    const engineSets = {};
    for (const [release, devices] of Object.entries(releases)) {
      engineSets[release] = await Promise.all(Object.entries(devices).map(async ([id, value]) => ({
        id, label: value.label, size: value.assets.reduce((sum, asset) => sum + asset.size, 0), installed: Boolean(await executable(release, id))
      })));
    }
    return {
      folder, wholeSongSupported: true, liveProgressSupported: true, sessionSupported: true, metricsSupported: true,
      models: await Promise.all(Object.entries(models).map(async ([id, value]) => {
        const downloadSize = await remainingModelBytes(id);
        return {
          id, label: value.label, file: value.file, size: value.size, source: value.source, note: value.note,
          release: value.release || defaultRelease, engineLabel: value.engineLabel, thinking: value.thinking === true,
          installed: downloadSize === 0, downloadSize
        };
      })),
      profiles: Object.entries(profiles).map(([id, value]) => ({ id, ...value })),
      engineSets
    };
  }

  const check = job => { if (job.signal.aborted) throw new Error(canceled); };
  const report = job => {
    if (job.signal.aborted || !job.progress) return;
    const now = performance.now();
    sendProgress({ ...job.progress, elapsedMs: Math.floor(now - job.startedAt), stageElapsedMs: Math.floor(now - job.stageStartedAt),
      processRunning: Boolean(job.process), hasOutput: Boolean(job.process?.hasOutput),
      outputIdleMs: job.process ? Math.floor(now - job.process.lastOutputAt) : undefined,
      generation: job.generation ? { ...job.generation, ageMs: Math.floor(now - job.generationUpdatedAt) } : undefined,
      gpu: job.gpu ? { ...job.gpu, ageMs: Math.floor(now - job.gpuUpdatedAt) } : undefined,
      modelLoadMs: job.modelLoadMs, ram: job.session ? { usedBytes: os.totalmem() - os.freemem(), totalBytes: os.totalmem() } : undefined });
  };
  const notify = (job, stage, message, percent = null) => {
    if (job.progress?.stage !== stage || job.progress?.message !== message) job.stageStartedAt = performance.now();
    job.progress = { requestId: job.id, stage, message, percent };
    report(job);
  };

  async function withJob(request, action) {
    const id = validate(request);
    if (active) throw new Error('已有 AI 翻譯作業進行中。');
    const jobs = path.join(storage(models[id].release), 'jobs');
    const controller = new AbortController();
    const startedAt = performance.now();
    const job = { id: request.requestId, signal: controller.signal, directory: path.join(jobs, `job-${randomUUID()}`),
      startedAt, stageStartedAt: startedAt, progress: null, process: null, session: null, stopMetrics: null };
    active = { id: job.id, controller };
    const timeout = setTimeout(() => controller.abort(), 2 * 60 * 60 * 1000);
    const heartbeat = setInterval(() => report(job), 1000);
    try {
      notify(job, 'prepare', '正在準備作業');
      await fs.mkdir(job.directory, { recursive: true });
      return await action(job);
    } catch (error) {
      if (job.signal.aborted) throw new Error(canceled);
      if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw new Error('翻譯資料夾無法寫入，請確認軟體 data 資料夾的權限。');
      throw error;
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      job.stopMetrics?.();
      if (job.session) await job.session.close();
      const target = path.resolve(job.directory);
      if (path.dirname(target) === path.resolve(jobs) && /^job-[a-f0-9-]+$/.test(path.basename(target))) {
        await fs.rm(target, { recursive: true, force: true }).catch(() => {});
      }
      active = null;
    }
  }

  async function download(job, asset, url, target) {
    check(job);
    notify(job, 'download', `正在下載 ${asset.file}`, 0);
    let response;
    try { response = await fetch(url, { signal: job.signal, headers: { 'User-Agent': 'LRC-Editor', 'Accept-Encoding': 'identity' } }); }
    catch (error) {
      if (job.signal.aborted) throw error;
      throw new Error('無法下載翻譯資產，請確認可連線至 GitHub 與 Hugging Face。');
    }
    if (!response.ok || !response.body) throw new Error(`下載 ${asset.file} 失敗（HTTP ${response.status}）。`);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== asset.size) {
      await response.body.cancel().catch(() => {});
      throw new Error(`${asset.file} 下載大小不符（HTTP ${response.status}，伺服器提供 ${length} 位元組，應為 ${asset.size}）。`);
    }
    await storeAsset(job, asset, Readable.fromWeb(response.body), target, 'download', `正在下載 ${asset.file}`);
  }

  async function storeAsset(job, asset, stream, target, stage, message) {
    const partial = path.join(job.directory, `${randomUUID()}.part`);
    const hash = createHash('sha256');
    let received = 0;
    let updated = 0;
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > asset.size) { callback(new Error(`${asset.file} 超過預期的 ${asset.size} 位元組。`)); return; }
        hash.update(chunk);
        if (Date.now() - updated > 200) {
          notify(job, stage, message, Math.min(99, Math.floor(received / asset.size * 100)));
          updated = Date.now();
        }
        callback(null, chunk);
      }
    });
    await pipeline(stream, counter, createWriteStream(partial, { flags: 'wx' }), { signal: job.signal });
    check(job);
    notify(job, 'verify', `正在校驗 ${asset.file}`);
    if (received !== asset.size) {
      throw new Error(`${asset.file} 檔案不完整（收到 ${received} 位元組，應為 ${asset.size}）。`);
    }
    if (hash.digest('hex') !== asset.hash) throw new Error(`${asset.file} 的 SHA-256 校驗不符，請確認檔案來源。`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.rename(partial, target);
  }

  function runProcess(job, command, args, env = {}) {
    check(job);
    return new Promise((resolve, reject) => {
      const output = [];
      let size = 0;
      let errorText = '';
      let errorLine = '';
      const diagnostics = [];
      const captureError = line => {
        if (diagnostics.length < 6 && /\berror\b|\bfailed\b|out of memory|number of repetitions/i.test(line)) {
          const detail = line.trim().slice(0, 500);
          if (detail && !diagnostics.includes(detail)) diagnostics.push(detail);
        }
      };
      let oversized = false;
      const child = spawn(command, args, { windowsHide: true, shell: false, cwd: job.directory, env: { ...process.env, ...env } });
      const activity = { lastOutputAt: performance.now(), hasOutput: false };
      const clearProcess = () => {
        if (job.process === activity) { job.process = null; report(job); }
      };
      child.once('spawn', () => { job.process = activity; report(job); });
      child.once('exit', clearProcess);
      const abort = () => child.kill();
      child.stdin.end();
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => {
        activity.lastOutputAt = performance.now();
        if (!activity.hasOutput && chunk.toString('utf8').trim()) { activity.hasOutput = true; report(job); }
        size += chunk.length;
        if (size > 2 * 1024 * 1024) { oversized = true; child.kill(); }
        else output.push(chunk);
      });
      child.stderr.on('data', chunk => {
        activity.lastOutputAt = performance.now();
        const text = chunk.toString('utf8');
        errorText = (errorText + text).slice(-6000);
        const lines = (errorLine + text).split(/\r?\n/);
        errorLine = lines.pop().slice(-2000);
        for (const line of lines) captureError(line);
      });
      job.signal.addEventListener('abort', abort, { once: true });
      if (job.signal.aborted) abort();
      child.once('error', error => {
        clearProcess();
        job.signal.removeEventListener('abort', abort);
        reject(new Error(`無法啟動翻譯工具：${error.message}`));
      });
      child.once('close', code => {
        clearProcess();
        job.signal.removeEventListener('abort', abort);
        captureError(errorLine);
        if (job.signal.aborted) reject(new Error(canceled));
        else if (oversized) reject(new Error('翻譯工具輸出超過上限，原歌詞仍保留。'));
        else if (code !== 0) {
          const detail = diagnostics.length ? diagnostics.join('\n') : errorText.trim().slice(-1800);
          const error = new Error(`翻譯工具執行失敗（${code}）。${detail}`);
          const messages = `${detail}\n${errorText}`;
          if (/number of repetitions|failed to parse grammar|error parsing grammar/i.test(messages)) error.code = 'TRANSLATION_GRAMMAR';
          else if (/(?:CUDA|cuBLAS|ggml_cuda).*?(?:error|fail|out of memory)|(?:error|fail|out of memory).*?(?:CUDA|cuBLAS|ggml_cuda)/i.test(messages)) error.code = 'TRANSLATION_GPU';
          reject(error);
        } else resolve(Buffer.concat(output).toString('utf8'));
      });
    });
  }

  async function findFiles(directory, pattern, depth = 0) {
    if (depth > 8) return [];
    const result = [];
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isFile() && pattern.test(entry.name)) result.push(target);
      else if (entry.isDirectory()) result.push(...await findFiles(target, pattern, depth + 1));
    }
    return result;
  }

  async function install(request) {
    const id = validate(request);
    const model = models[id];
    const release = model.release || defaultRelease;
    return withJob(request, async job => {
      if (request.replace || !await executable(release, request.device)) {
        const unpacked = [];
        const engine = releases[release][request.device];
        const script = await fs.readFile(path.join(__dirname, 'recognition-extract.ps1'), 'utf8');
        const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        for (const asset of engine.assets) {
          const archive = path.join(job.directory, asset.file);
          await download(job, asset, asset.url || `https://github.com/ggml-org/llama.cpp/releases/download/${release}/${asset.file}`, archive);
          const destination = path.join(job.directory, randomUUID());
          notify(job, 'extract', '正在安裝翻譯引擎');
          await runProcess(job, powershell, ['-NoProfile', '-NonInteractive', '-Command', `& { ${script} } -Archive $env:LRC_AI_ARCHIVE -Destination $env:LRC_AI_DESTINATION`],
            { LRC_AI_ARCHIVE: archive, LRC_AI_DESTINATION: destination });
          check(job);
          unpacked.push(destination);
        }
        const entrypoint = engine.entrypoint || 'llama-server.exe';
        const server = (await findFiles(unpacked[0], entrypoint === 'strata-poly.exe' ? /^strata-poly\.exe$/i : /^llama-server\.exe$/i))[0];
        if (!server) throw new Error(`引擎壓縮檔缺少 ${entrypoint}。`);
        for (const extra of unpacked.slice(1)) {
          const libraries = await findFiles(extra, /\.dll$/i);
          if (!libraries.length) throw new Error('CUDA 壓縮檔沒有運算函式庫。');
          for (const library of libraries) await fs.copyFile(library, path.join(path.dirname(server), path.basename(library)));
        }
        check(job);
        const destination = engineFolder(release, request.device);
        await fs.mkdir(destination, { recursive: true });
        await fs.rm(path.join(destination, 'installed.json'), { force: true });
        await fs.cp(unpacked[0], destination, { recursive: true });
        check(job);
        const files = await findFiles(unpacked[0], /\.(exe|dll)$/i);
        await fs.writeFile(path.join(destination, 'installed.json'), JSON.stringify({
          signature: signature(release, request.device), executable: path.relative(unpacked[0], server), files: files.map(file => path.relative(unpacked[0], file))
        }), 'utf8');
      }
      for (const asset of modelAssets(id)) {
        const target = modelPath(id, asset.file);
        if (request.replace || !await isFile(target, asset.size)) {
          await download(job, asset, `https://huggingface.co/${model.repo}/resolve/${model.revision}/${asset.file}`, target);
        }
      }
      notify(job, 'done', '翻譯模型與引擎已就緒', 100);
      return status();
    });
  }

  async function importWeights(request, directory) {
    const id = validate(request);
    if (models[id].release !== atomicRelease) throw new Error('目前僅支援匯入 Qwen4 權重。');
    return withJob(request, async job => {
      for (const asset of modelAssets(id)) {
        if (!await isFile(path.join(directory, asset.file), asset.size)) {
          throw new Error('請選擇含有完整兩個 Qwen4 AD-IQ3_S 權重分檔的資料夾。');
        }
      }
      for (const asset of modelAssets(id)) {
        check(job);
        const target = modelPath(id, asset.file);
        if (await isFile(target, asset.size)) continue;
        const message = `正在匯入 ${asset.file}`;
        notify(job, 'verify', message, 0);
        await storeAsset(job, asset, createReadStream(path.join(directory, asset.file)), target, 'verify', message);
      }
      notify(job, 'done', 'Qwen4 權重已匯入', 100);
      return status();
    });
  }

  async function translate(request) {
    const id = validate(request);
    const model = models[id];
    const profile = request.profile === undefined ? 'lyrics' : request.profile;
    if (typeof profile !== 'string' || !Object.hasOwn(profiles, profile)) throw new Error('請選擇有效的翻譯流程。');
    if (request.thinking !== undefined && (typeof request.thinking !== 'boolean' || request.thinking && !model.thinking)) {
      throw new Error('翻譯作業設定不正確。');
    }
    if (typeof request.target !== 'string' || !Object.hasOwn(languages, request.target) || !Array.isArray(request.lines) ||
        !request.lines.length || request.lines.length > 2000 || request.lines.some(line => !line || typeof line.id !== 'string' ||
          !/^[a-zA-Z0-9-]{1,80}$/.test(line.id) || typeof line.text !== 'string' || !line.text.trim() || line.text.length > 500 || /[\r\n\0]/.test(line.text) ||
          (line.breakBefore !== undefined && typeof line.breakBefore !== 'boolean')) ||
        new Set(request.lines.map(line => line.id)).size !== request.lines.length ||
        request.lines.reduce((sum, line) => sum + line.text.length, 0) > 20000) throw new Error('翻譯限 2,000 行、20,000 字元，每行最多 500 字元。');
    return withJob(request, async job => {
      const command = await executable(model.release || defaultRelease, request.device);
      if (!command || await remainingModelBytes(id)) throw new Error('請先下載所選翻譯模型與引擎。');
      job.gpu = { status: request.device === 'gpu' ? 'loading' : 'cpu', devices: [] };
      job.gpuUpdatedAt = performance.now();
      if (request.device === 'gpu') job.stopMetrics = startGpuMonitor({ signal: job.signal, onSample: value => {
        job.gpu = value;
        job.gpuUpdatedAt = performance.now();
        report(job);
      } });
      notify(job, 'load', `正在載入 ${model.label}（本作業僅載入一次）`, 0);
      const loadStarted = performance.now();
      const thinking = request.thinking === true;
      const reasoningBudget = thinking ? model.reasoningBudget : undefined;
      const atomic = model.release === atomicRelease;
      const openSession = atomic ? startAtomicSession : startSession;
      job.session = await openSession({ command, model: modelPath(id), gpuLayers: request.device === 'gpu' ? model.gpuLayers : 0,
        threads: Math.max(1, Math.min(8, os.availableParallelism() - 2)),
        batchThreads: model.batchThreads ? Math.max(1, Math.min(model.batchThreads, os.availableParallelism() - 2)) : undefined,
        flashAttention: request.device === 'gpu' ? model.flashAttention : undefined, contextSize: model.contextSize,
        reasoningBudget, directory: job.directory, signal: job.signal,
        onActivity: value => { job.process = value; report(job); },
        onMetrics: value => { job.generation = value; job.generationUpdatedAt = performance.now(); } });
      job.modelLoadMs = Math.floor(performance.now() - loadStarted);

      let translated;
      try {
        translated = await translateContext({
          session: job.session, target: request.target, profile, lines: request.lines,
          thinking, reasoningBudget, clauses: atomic && request.target === 'zh-TW', ...chatOptions(id, thinking), signal: job.signal,
          onBatch: (start, count, total) => notify(job, 'translate',
            start === 0 && count === total ? `正在依全曲上下文翻譯 ${count} 行` :
              `正在翻譯第 ${start + 1}–${start + count} 行（共 ${total} 行）`, Math.floor(start / total * 100))
        });
      } catch (error) {
        if (job.signal.aborted) throw error;
        if (error.code === 'TRANSLATION_GRAMMAR') throw new Error(`翻譯輸出格式規則初始化失敗。${error.message}`);
        if (!atomic && request.device === 'gpu' && error.code === 'TRANSLATION_GPU') throw new Error(`GPU 翻譯失敗，可改選 CPU 引擎後重試。${error.message}`);
        throw error;
      }
      notify(job, 'done', `已翻譯 ${translated.length} 行，請預覽後套用`, 100);
      return { target: request.target, model: id, profile, lines: translated };
    });
  }

  function cancel(requestId) {
    if (!active || (requestId !== undefined && requestId !== active.id)) return false;
    active.controller.abort();
    return true;
  }

  return { status, install, importWeights, translate, cancel };
}

module.exports = { createTranslation };
