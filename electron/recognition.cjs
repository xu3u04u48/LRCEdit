const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app } = require('electron');
const { alignLyrics, characters } = require('./align.cjs');
const { detectBeats, beatNear } = require('./beats.cjs');
const { loadJapaneseReader } = require('./japanese-reading.cjs');

const release = 'b5907';
const revision = '5359861c739e955e79d9a303bcbc70fb988958b1';
const model = {
  label: 'Medium · Q5_0', file: 'ggml-medium-q5_0.bin', size: 539212467,
  hash: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f', dtw: 'medium'
};
const ffmpegBuild = {
  url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
  size: 119467219, hash: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
};
const engines = {
  gpu: { label: 'NVIDIA GPU · CUDA 12.4', file: 'whisper-bin-win-cuda-12.4.0-x64.zip', size: 735571214, hash: '34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039' },
  cpu: { label: 'CPU · 通用模式', file: 'whisper-bin-x64.zip', size: 9168428, hash: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' }
};
const languages = new Set(['auto', 'ja', 'zh', 'en', 'ko', 'fr', 'de', 'es']);
const quality = {
  label: '品質', description: '使用 8 路搜尋，並針對未對上的段落補辨識。', args: ['-bs', '8', '-bo', '8']
};
const canceled = '已取消 AI 作業。';
const maxRetrySeconds = 120;
const maxRetryRanges = 3;
const maxReadingRetrySeconds = 30;

function retryRanges(matches, duration) {
  const ranges = [];
  for (let first = 0; first < matches.length;) {
    if (matches[first].start !== null) { first++; continue; }
    let last = first + 1;
    while (last < matches.length && matches[last].start === null) last++;
    const before = matches[first - 1];
    const after = matches[last];
    // The previous token can extend into the next sung line. Keep its last matched onset as a lower bound.
    const from = before ? Math.max(before.evidence.end, before.end - 1.25) : 0;
    const to = after?.start ?? duration;
    let skip;
    if (!before && !after) skip = 'no-anchor';
    else if (to - from < 1) skip = 'gap-too-short';
    else if (to - from > maxRetrySeconds) skip = 'gap-too-long';
    ranges.push({ first, last, from, to, previous: before?.start ?? -1, skip });
    first = last;
  }
  return ranges;
}

function latinHints(lyrics) {
  const words = new Map();
  for (const line of lyrics) {
    const terms = line.text.normalize('NFKC').match(/[A-Za-z][A-Za-z0-9]*(?:['’-][A-Za-z0-9]+)*/g) ?? [];
    for (const term of terms) {
      if (term.length < 2 || term.length > 24 || words.has(term.toLowerCase())) continue;
      words.set(term.toLowerCase(), term);
      if (words.size >= 12) return [...words.values()].join('、');
    }
  }
  return [...words.values()].join('、');
}

function reportRow(match, line, applied = match.start, reasons = match.evidence.reasons) {
  return JSON.stringify({ line, text: match.text, applied, ...match.evidence, reasons });
}

function mergeReadings(candidates, matches, range, report) {
  const nextStarts = [];
  let next = range.to;
  for (let row = range.last - 1; row >= range.first; row--) {
    nextStarts[row - range.first] = next;
    next = matches[row].start ?? next;
  }

  let previousStart = range.previous;
  let previousEnd = Math.max(range.from, matches[range.first - 1]?.end ?? 0);
  let recovered = 0;
  for (const [index, candidate] of candidates.entries()) {
    const row = range.first + index;
    const existing = matches[row];
    if (existing.start !== null) {
      previousStart = existing.start;
      previousEnd = Math.max(previousEnd, existing.end ?? existing.start);
      continue;
    }
    if (candidate.start === null || candidate.start <= previousStart || candidate.start < previousEnd ||
        candidate.start >= nextStarts[index] || candidate.end > nextStarts[index]) {
      report.push(reportRow(candidate, row + 1, null, candidate.start === null ? candidate.evidence.reasons : ['reading-overlap']));
      continue;
    }
    matches[row] = candidate;
    previousStart = candidate.start;
    previousEnd = candidate.end;
    recovered++;
    report.push(reportRow(candidate, row + 1));
  }
  return recovered;
}

function estimateFromSuffixes(matches, candidates, rhythm, report) {
  let estimated = 0;
  for (let row = 1; row + 1 < matches.length; row++) {
    const before = matches[row - 1];
    const after = matches[row + 1];
    if (matches[row].start !== null || before.start === null || before.estimated || after.start === null) continue;
    const from = Math.max(before.start, before.evidence.lineEnd ?? before.start);
    const options = candidates[row].sort((a, b) => b.evidence.chars / b.evidence.total - a.evidence.chars / a.evidence.total);
    for (const candidate of options) {
      const { suffix } = candidate.evidence;
      // Extrapolate from this sung suffix, within the already aligned neighbouring lines.
      const estimate = suffix.start - (suffix.end - suffix.start) * suffix.missing / suffix.chars;
      if (suffix.end > after.start) continue;
      const inGap = start => start >= from && start > before.start && start < suffix.start;
      const beat = beatNear(rhythm, estimate);
      const beatAssisted = beat !== undefined && inGap(beat);
      const start = beatAssisted ? beat : estimate;
      if (!inGap(start)) continue;
      matches[row] = { ...candidate, start, end: suffix.end, estimated: true, beatAssisted,
        evidence: { ...candidate.evidence, start, estimated: true,
          ...(beatAssisted ? { bpm: rhythm.bpm, beforeBeat: estimate } : {}), reasons: [] } };
      report.push(reportRow(matches[row], row + 1));
      estimated++;
      break;
    }
  }
  return estimated;
}

function limitReportLines(lines, limit) {
  let size = 0;
  for (const [index, line] of lines.entries()) {
    size += line.length + 1;
    if (size > limit) return [...lines.slice(0, index), `（另有 ${lines.length - index} 筆資料，已超過診斷篇幅）`];
  }
  return lines;
}

function diagnosticReport(request, language, initial, matches, transcript, retries, bpm) {
  const missing = matches.flatMap((match, index) => match.start === null ? [index + 1] : []);
  const estimated = matches.flatMap((match, index) => match.estimated ? [index + 1] : []);
  if (!missing.length && !estimated.length) return;
  const skipped = missing.length > 100 ? ` 等 ${missing.length} 行` : '';
  return [
    'LRCraft 智慧對軸漏配診斷 · 時間以秒計 · 行號依非空歌詞順序',
    `Whisper ${release} · ${model.label} · ${engines[request.device].label} · ${quality.label} · ${request.language} → ${language}`,
    ...(bpm === undefined ? [] : [`音樂節拍約 ${bpm} BPM`]),
    `首輪 ${initial.filter(match => match.start !== null).length} / ${matches.length} · 最終 ${matches.length - missing.length} / ${matches.length}`,
    ...(missing.length ? [`最終漏配行 ${missing.slice(0, 100).join('、')}${skipped}`] : []),
    ...(estimated.length ? [`依句尾推估 ${estimated.length} 行：${estimated.slice(0, 100).join('、')}`] : []),
    '\n--- 首輪逐行比對 ---', ...limitReportLines(initial.map((match, index) => reportRow(match, index + 1)), 24_000),
    '\n--- 首輪 Whisper 原始文字與時間 ---', ...transcript,
    '\n--- 補辨識區段與結果 ---', ...limitReportLines(retries, 55_000),
  ].join('\n');
}

function createRecognition(sendProgress) {
  let active = null;
  const folder = path.join(app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'), 'data', 'recognition');
  const jobs = path.join(folder, 'jobs');
  const engineFolder = device => path.join(folder, 'engines', `${release}-${device}`);
  const modelPath = path.join(folder, 'models', model.file);
  const localFfmpeg = path.join(folder, 'tools', 'ffmpeg.exe');

  function validate(request) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('本機 AI 引擎目前支援 Windows x64。');
    if (!request || !Object.hasOwn(engines, request.device) ||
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
      folder, ffmpegAvailable: Boolean(await ffmpegPath()), ffmpegDownloadSize: ffmpegBuild.size,
      model: { label: model.label, file: model.file, size: model.size, installed: await isFile(modelPath, model.size) },
      profile: { label: quality.label, description: quality.description },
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
      if (error instanceof TypeError) throw new Error(`無法下載${label}。請確認可連線至 ${new URL(url).hostname}。`);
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

  async function findExecutable(directory, name, depth = 0) {
    if (depth > 8) return null;
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === name) return target;
      if (entry.isDirectory()) { const found = await findExecutable(target, name, depth + 1); if (found) return found; }
    }
    return null;
  }

  async function unpack(job, archive, destination) {
    const script = await fs.readFile(path.join(__dirname, 'recognition-extract.ps1'), 'utf8');
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await runProcess(job, powershell, ['-NoProfile', '-NonInteractive', '-Command', `& { ${script} } -Archive $env:LRC_AI_ARCHIVE -Destination $env:LRC_AI_DESTINATION`],
      undefined, { LRC_AI_ARCHIVE: archive, LRC_AI_DESTINATION: destination });
    check(job);
  }

  async function installFfmpeg(job) {
    if (!await ffmpegPath()) {
      const archive = path.join(job.directory, 'ffmpeg.zip');
      const unpacked = path.join(job.directory, 'ffmpeg');
      await download(job, ffmpegBuild, ffmpegBuild.url, archive, 'FFmpeg');
      notify(job, 'extract', '正在安裝 FFmpeg');
      await unpack(job, archive, unpacked);
      const executable = await findExecutable(unpacked, 'ffmpeg.exe');
      if (!executable) throw new Error('FFmpeg 壓縮檔未包含 ffmpeg.exe。');
      await fs.mkdir(path.dirname(localFfmpeg), { recursive: true });
      if (!await isFile(localFfmpeg)) {
        check(job);
        await fs.rename(executable, localFfmpeg);
      }
    }
    notify(job, 'done', 'FFmpeg 已就緒', 100);
    return status();
  }

  async function install(request) {
    return withJob(request, async job => {
      if (request.component === 'ffmpeg') return installFfmpeg(job);
      if (request.component !== undefined) throw new Error('不支援的安裝項目。');
      if (request.replace || !await executable(request.device)) {
        const asset = engines[request.device];
        const archive = path.join(job.directory, 'engine.zip');
        await download(job, asset, `https://github.com/ggml-org/whisper.cpp/releases/download/${release}/${asset.file}`, archive, '辨識引擎');
        notify(job, 'extract', '正在安裝本機引擎');
        const unpacked = path.join(job.directory, 'engine');
        await unpack(job, archive, unpacked);
        const cli = await findExecutable(unpacked, 'whisper-cli.exe');
        if (!cli) throw new Error('引擎壓縮檔未包含 whisper-cli.exe。');
        const destination = engineFolder(request.device);
        await fs.mkdir(destination, { recursive: true });
        await fs.cp(unpacked, destination, { recursive: true });
        check(job);
        await fs.writeFile(path.join(destination, 'installed.json'), JSON.stringify({ hash: asset.hash, executable: path.relative(unpacked, cli) }), 'utf8');
      }
      if (request.replace || !await isFile(modelPath, model.size)) {
        await download(job, model, `https://huggingface.co/ggerganov/whisper.cpp/resolve/${revision}/${model.file}`, modelPath, '語音模型');
      }
      notify(job, 'done', '模型與引擎已就緒', 100);
      return status();
    });
  }

  async function transcribe(job, command, args, output, report, dtw) {
    let pending = '';
    if (dtw) args = [...args, '-dtw', dtw, '-nfa'];
    await runProcess(job, command, [...args, '-of', output], text => {
      pending = (pending + text).slice(-2000);
      const end = pending.lastIndexOf('\n');
      for (const match of pending.slice(0, end + 1).matchAll(/progress\s*=\s*(\d+)%/g)) {
        report(Math.min(99, Number(match[1])));
      }
      pending = pending.slice(end + 1);
    });
    check(job);
    const resultFile = output + '.json';
    const stat = await fs.stat(resultFile);
    if (stat.size > 20 * 1024 * 1024) throw new Error('音訊時間資料過大，請改用較短的音訊。');
    const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
    if (!Array.isArray(result.transcription) || result.transcription.length > 20000) throw new Error('音訊時間資料格式不正確。');
    const words = [];
    const transcript = [];
    let reportLength = 0;
    let omitted = 0;
    let lastStart = null;
    for (const [segment, item] of result.transcription.entries()) {
      if (!item) continue;
      const segmentStart = item.offsets?.from / 1000;
      const segmentEnd = item.offsets?.to / 1000;
      const hasSegmentTime = segmentStart >= 0 && segmentEnd > segmentStart && segmentEnd <= 86400;
      const firstWord = words.length;
      let separated = true;
      for (const token of Array.isArray(item.tokens) ? item.tokens : []) {
        if (token?.id >= 50257 || typeof token?.text !== 'string' || /^\[.*\]$/.test(token.text)) continue;
        if (!/[\p{L}\p{N}]/u.test(token.text.normalize('NFKC'))) {
          separated ||= /\s/u.test(token.text);
          continue;
        }
        const phraseStart = separated || /^\s/u.test(token.text);
        separated = /\s$/u.test(token.text);
        const from = token.offsets?.from / 1000;
        const to = token.offsets?.to / 1000;
        const earliest = lastStart ?? 0;
        // DTW reports absolute centiseconds; ordinary token offsets use milliseconds.
        const dtwStart = dtw && Number.isInteger(token.t_dtw) ? token.t_dtw / 100 : -1;
        const hasDtw = hasSegmentTime && dtwStart >= earliest && dtwStart >= segmentStart && dtwStart < segmentEnd;
        const hasTokenTime = from >= earliest && to >= from && to <= 86400;
        const atSegmentStart = !hasDtw && !hasTokenTime && hasSegmentTime && words.length === firstWord && segmentStart >= earliest &&
          typeof item.text === 'string' && item.text.trimStart().startsWith(token.text.trimStart());
        const start = hasDtw ? dtwStart : hasTokenTime ? from : atSegmentStart ? segmentStart : null;
        if (start === null && !hasSegmentTime) continue;
        if (start !== null) lastStart = start;
        const end = hasDtw ? (to >= dtwStart && to <= segmentEnd ? to : dtwStart) : hasTokenTime ? to : segmentEnd;
        words.push({ start, from: start ?? segmentStart, end, text: token.text, atSegmentStart, phraseStart, segment });
        if (words.length > 40000) throw new Error('音訊時間資料過長，請分段對時。');
      }
      if (reportLength >= 16_000) { omitted++; continue; }
      const retained = words.slice(firstWord);
      const text = typeof item.text === 'string' ? item.text : '';
      const line = JSON.stringify({ from: segmentStart, to: segmentEnd, text: text.slice(0, 1400),
        retained: retained.map(word => word.text).join('').slice(0, 1400),
        timed: retained.filter(word => word.start !== null).length, tokens: retained.length });
      reportLength += line.length;
      transcript.push(line);
    }
    if (omitted) transcript.push(`（另有 ${omitted} 個辨識片段，已超過診斷篇幅）`);
    return { words, hasTimings: lastStart !== null, language: result.result?.language, transcript };
  }

  async function align(request, audio) {
    validate(request);
    if (!audio || request.audioUrl !== `lrc-audio://track/${audio.id}`) throw new Error('音訊已改變，請重新載入音訊後辨識。');
    if (!languages.has(request.language) || !Array.isArray(request.lyrics) || !request.lyrics.length || request.lyrics.length > 3000 ||
        request.lyrics.some(line => !line || typeof line.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(line.id) ||
          typeof line.text !== 'string' || !line.text.trim() || line.text.length > 2000) ||
        new Set(request.lyrics.map(line => line.id)).size !== request.lyrics.length ||
        request.lyrics.reduce((total, line) => total + line.text.length, 0) > 20000) throw new Error('請載入有效歌詞，每次對時以 20,000 字元為限。');
    return withJob(request, async job => {
      const command = await executable(request.device);
      if (!command || !await isFile(modelPath, model.size)) throw new Error('請先下載 Whisper Medium 與運算引擎。');
      const ffmpeg = await ffmpegPath();
      if (!ffmpeg) throw new Error('找不到 FFmpeg，請在 AI 智慧對軸視窗下載。');
      const wave = path.join(job.directory, 'audio.wav');
      notify(job, 'convert', '正在準備對時音訊');
      await runProcess(job, ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', audio.path, '-map', '0:a:0', '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wave]);
      const message = `正在分析音訊中的人聲時間位置（${quality.label}模式）`;
      notify(job, 'analyze', message, 0);
      // Full JSON already enables token times. Keep natural segments so the CLI can rejoin split UTF-8 tokens.
      const args = ['-m', modelPath, '-f', wave, '-ojf', '-pp', '-t', String(Math.max(1, Math.min(8, os.availableParallelism() - 2))), ...quality.args];
      if (request.device === 'cpu') args.push('-ng');
      let result;
      try {
        result = await transcribe(job, command, [...args, '-l', request.language],
          path.join(job.directory, 'result'), percent => notify(job, 'analyze', message, percent));
      } catch (error) {
        if (job.signal.aborted) throw error;
        throw new Error(`${request.device === 'gpu' ? 'GPU 分析失敗，可改選 CPU 並下載 CPU 引擎後重試。' : '音訊分析失敗。'}${error.message}`);
      }
      if (!result.hasTimings) throw new Error('模型未提供可用的人聲時間位置。請指定歌曲語言或更換模型後重試。');
      notify(job, 'align', '正在逐行對齊現有歌詞', 0);
      const matches = await alignLyrics(request.lyrics, result.words, {
        check: () => check(job), progress: percent => notify(job, 'align', '正在逐行對齊現有歌詞', percent)
      });
      const initial = matches.slice();
      const suffixes = initial.map(match => match.evidence.suffix ? [match] : []);
      const language = result.language || request.language;
      const retries = [];
      let reader;
      let recovered = 0;
      let readingRecovered = 0;
      let readingFailed = false;
      let failed = 0;
      if (matches.some(match => match.start === null)) {
        // The WAV is 16 kHz, mono, 16-bit PCM. Whisper clamps the read to the actual audio end.
        const duration = (await fs.stat(wave)).size / 32000;
        const gaps = retryRanges(matches, duration);
        const ranges = gaps.filter(gap => !gap.skip).sort((a, b) => (b.last - b.first) - (a.last - a.first)).slice(0, maxRetryRanges);
        for (const gap of gaps) {
          if (ranges.includes(gap)) continue;
          retries.push(JSON.stringify({ lines: [gap.first + 1, gap.last], from: gap.from, to: gap.to, skip: gap.skip ?? 'retry-limit' }));
        }
        const retryLanguage = languages.has(language) ? language : request.language;
        const retryOptions = { strict: true, language: retryLanguage, check: () => check(job) };

        async function recognizeRange(range, name, label, hints, readingHint = false) {
          // A little audio context helps decoding. Matching uses only words inside the original gap.
          const offset = Math.max(0, Math.floor((range.from - 1) * 1000));
          const length = Math.ceil(Math.min(duration, range.to + 1) * 1000) - offset;
          const retryArgs = [...args, '-l', retryLanguage, '-ot', String(offset), '-d', String(length)];
          if (hints) retryArgs.push('--prompt', hints);
          if (hints && !readingHint) retryArgs.push('--carry-initial-prompt');
          notify(job, 'reanalyze', label, 0);
          const output = path.join(job.directory, name);
          const report = percent => notify(job, 'reanalyze', label, percent);
          const retry = await transcribe(job, command, retryArgs, output, report, model.dtw).catch(error => {
            check(job);
            if (readingHint) throw error;
            retries.push(JSON.stringify({ lines: [range.first + 1, range.last], method: 'dtw-fallback' }));
            return transcribe(job, command, retryArgs, `${output}-standard`, report);
          });
          const words = retry.words.filter(word => word.from >= range.from && word.end <= range.to);
          // Keep the already decoded lead-in available only to the first line's opening anchor.
          const leadIn = retry.words.filter(word => word.start !== null && word.start >= offset / 1000 && word.start < range.from && word.end <= range.to);
          retries.push(JSON.stringify({ lines: [range.first + 1, range.last], from: range.from, to: range.to, hints,
            ...(readingHint ? { method: 'hiragana-dtw' } : {}),
            leadInTokens: leadIn.length, tokensInGap: words.length, timedInGap: words.filter(word => word.start !== null).length }), ...retry.transcript);
          return { words, leadIn, offset };
        }

        async function prepareReadings(lyrics) {
          reader ??= loadJapaneseReader();
          const prepare = await reader;
          return prepare(lyrics, retryOptions.check);
        }

        async function mergeGapReadings(range, input, label) {
          if (!input) return;
          const heardReading = characters(input.words.map(word => word.text).join('')).slice(0, 3000).join('');
          retries.push(JSON.stringify({ lines: [range.first + 1, range.last], method: 'hiragana', heardReading }));
          const readings = await alignLyrics(input.lyrics, input.words, { ...retryOptions, reading: true,
            progress: percent => notify(job, 'reading', label, percent) });
          for (const [index, candidate] of readings.entries()) {
            if (candidate.evidence.suffix) suffixes[range.first + index].push(candidate);
          }
          const count = mergeReadings(readings, matches, range, retries);
          readingRecovered += count;
          recovered += count;
        }

        for (const [index, range] of ranges.entries()) {
          const label = `正在補辨識漏配區段 ${index + 1} / ${ranges.length}`;
          const lyrics = request.lyrics.slice(range.first, range.last);
          const hints = retryLanguage === 'ja' ? latinHints(lyrics) : '';
          try {
            const { words, leadIn, offset } = await recognizeRange(range, `retry-${index}`, label, hints);
            if (!words.some(word => word.start !== null)) continue;
            const candidates = await alignLyrics(lyrics, words, { ...retryOptions, leadIn, progress: () => {} });
            let previous = range.previous;
            let previousEnd = offset / 1000;
            for (const [localIndex, candidate] of candidates.entries()) {
              const row = range.first + localIndex;
              if (matches[row].start !== null) continue;
              if (candidate.evidence.suffix) suffixes[row].push(candidate);
              const inferredStart = candidate.evidence.anchors || candidate.evidence.prefixStart !== undefined;
              const overlaps = inferredStart && candidate.start < previousEnd - .15;
              if (candidate.start === null || candidate.start <= previous || candidate.start >= range.to || overlaps) {
                retries.push(reportRow(candidate, row + 1, null, candidate.start === null ? candidate.evidence.reasons : ['gap-order']));
                continue;
              }
              matches[row] = candidate;
              previous = candidate.start;
              previousEnd = candidate.end;
              recovered++;
              retries.push(reportRow(candidate, row + 1));
            }
            if (retryLanguage === 'ja' && matches.slice(range.first, range.last).some(match => match.start === null)) {
              const readingLabel = `正在比對平假名讀音 ${index + 1} / ${ranges.length}`;
              notify(job, 'reading', readingLabel, 0);
              try {
                const reading = await prepareReadings(lyrics);
                await mergeGapReadings(range, await reading.compare(words, retryOptions.check), readingLabel);
              } catch {
                check(job);
                readingFailed = true;
                retries.push(JSON.stringify({ lines: [range.first + 1, range.last], error: 'hiragana-failed' }));
              }
            }
          } catch {
            check(job);
            failed++;
            retries.push(JSON.stringify({ lines: [range.first + 1, range.last], error: 'retry-failed' }));
          }
        }

        if (retryLanguage === 'ja') {
          // A phonetic prompt can change the transcript. Only use it after preserving the earlier matches.
          const remaining = retryRanges(matches, duration).filter(range => !range.skip && range.to - range.from <= maxReadingRetrySeconds)
            .sort((a, b) => (b.last - b.first) - (a.last - a.first)).slice(0, maxRetryRanges);
          for (const [index, range] of remaining.entries()) {
            const lyrics = request.lyrics.slice(range.first, range.last);
            const label = `正在以平假名補辨識 ${index + 1} / ${remaining.length}`;
            try {
              const reading = await prepareReadings(lyrics);
              if (!reading.hints) continue;
              const hints = [latinHints(lyrics), reading.hints].filter(Boolean).join('、');
              const { words } = await recognizeRange(range, `retry-reading-${index}`, label, hints, true);
              if (!words.some(word => word.start !== null)) continue;
              const input = await reading.compare(words, retryOptions.check) ?? { lyrics, words };
              await mergeGapReadings(range, input, label);
            } catch {
              check(job);
              readingFailed = true;
              retries.push(JSON.stringify({ lines: [range.first + 1, range.last], method: 'hiragana-dtw', error: 'retry-failed' }));
            }
          }
        }
      }
      check(job);
      notify(job, 'rhythm', '正在分析音樂節拍');
      let rhythmFailed = false;
      const rhythm = await detectBeats(wave, () => check(job)).catch(() => {
        check(job);
        rhythmFailed = true;
        return undefined;
      });
      check(job);
      const bpm = rhythm && Math.round(rhythm.bpm * 10) / 10;
      const estimated = estimateFromSuffixes(matches, suffixes, rhythm, retries);
      const matched = matches.filter(line => line.start !== null).length;
      const readingSummary = readingRecovered ? `（平假名 ${readingRecovered} 行）` : '';
      const recovery = recovered ? ` · 補回 ${recovered} 行${readingSummary}` : '';
      const estimation = estimated ? ` · 依句尾推估 ${estimated} 行` : '';
      const warning = [failed ? `${failed} 段補辨識失敗` : '', readingFailed ? '部分平假名比對失敗' : '',
        rhythmFailed ? '音樂節拍分析失敗' : ''].filter(Boolean).join(' · ');
      notify(job, 'done', `已找到 ${matched} / ${matches.length} 行的時間位置${recovery}${estimation}${warning ? ` · ${warning}` : ''}`, 100);
      const diagnostic = diagnosticReport(request, language, initial, matches, result.transcript, retries, bpm);
      return { audioUrl: request.audioUrl, language, bpm, diagnostic,
        matches: matches.map(({ id, text, start, confidence, estimated, beatAssisted, evidence }, index) => ({
          id, text, start, confidence, estimated, beatAssisted,
          repaired: start !== null && (initial[index].start === null || evidence.prefixStart !== undefined || Boolean(evidence.anchors))
        })) };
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
