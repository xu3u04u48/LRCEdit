const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

// Match b7336 CLI -f: remove its final LF, then process supported escapes.
function cliPrompt(prompt) {
  const source = Buffer.from(prompt.endsWith('\n') ? prompt.slice(0, -1) : prompt, 'utf8');
  const output = Buffer.alloc(source.length);
  const escapes = new Map([[110, 10], [114, 13], [116, 9], [39, 39], [34, 34], [92, 92]]);
  let length = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] !== 92 || index + 1 >= source.length) { output[length++] = source[index]; continue; }
    const escaped = source[++index];
    if (escapes.has(escaped)) { output[length++] = escapes.get(escaped); continue; }
    if (escaped === 120 && index + 2 < source.length) {
      const hex = source.subarray(index + 1, index + 3).toString('latin1');
      if (/^[\t\n\v\f\r ]*[+-]?[0-9a-f]+$/i.test(hex)) {
        output[length++] = Number.parseInt(hex, 16) & 255;
        index += 2;
        continue;
      }
    }
    output[length++] = 92;
    output[length++] = escaped;
  }
  const bytes = output.subarray(0, length);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error('提示詞跳脫處理後包含無效的 UTF-8，未套用任何結果。');
  return text;
}

async function availablePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      const port = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function startSession({ command, model, gpuLayers, threads, batchThreads, flashAttention, contextSize = 16384,
  reasoningBudget, directory, signal, onActivity = () => {}, onMetrics }) {
  signal.throwIfAborted();
  const port = await availablePort();
  signal.throwIfAborted();
  const key = randomUUID();
  const alias = `lrc-${randomUUID()}`;
  const keyFile = path.join(directory, 'engine.key');
  await fs.writeFile(keyFile, key, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  signal.throwIfAborted();
  const activity = { lastOutputAt: performance.now(), hasOutput: false };
  const stopped = new AbortController();
  const requestSignal = AbortSignal.any([signal, stopped.signal]);
  let errorText = '';
  let failure = null;
  let stopping = false;
  let exited = false;
  let closed = false;
  let closing = null;
  let totalTokens = 0;
  let totalGenerationMs = 0;
  let resolveClosed;
  const closedPromise = new Promise(resolve => { resolveClosed = resolve; });
  const engineError = message => {
    const detail = `${message}\n${errorText.trim().slice(-1800)}`.trim().replaceAll(key, '[hidden]');
    const error = new Error(detail);
    if (/number of repetitions|failed to parse grammar|error parsing grammar/i.test(detail)) error.code = 'TRANSLATION_GRAMMAR';
    else if (/(?:CUDA|cuBLAS|ggml_cuda).*?(?:error|fail|out of memory)|(?:error|fail|out of memory).*?(?:CUDA|cuBLAS|ggml_cuda)/i.test(detail)) error.code = 'TRANSLATION_GPU';
    return error;
  };
  const child = spawn(command, ['-m', model, '--host', '127.0.0.1', '--port', String(port), '--alias', alias,
    '--api-key-file', keyFile, '--no-webui', '--no-slots', '--offline', '--no-warmup', '--no-context-shift',
    '-c', String(contextSize), '-np', '1', '--cache-ram', '0', '--timeout', '7200',
    '-ngl', String(gpuLayers), '-t', String(threads),
    ...(batchThreads ? ['-tb', String(batchThreads)] : []),
    ...(reasoningBudget === undefined ? [] : ['--reasoning-budget', String(reasoningBudget)]),
    ...(flashAttention ? ['-fa', flashAttention] : [])], {
    windowsHide: true, shell: false, cwd: directory, env: { ...process.env, LLAMA_OFFLINE: '1', LLAMA_API_KEY: '' }
  });
  const kill = () => { if (!exited && child.pid) child.kill(); };
  const abort = () => { stopping = true; kill(); };
  const finish = () => {
    if (closed) return;
    closed = true;
    process.removeListener('exit', kill);
    signal.removeEventListener('abort', abort);
    stopped.abort();
    onActivity(null);
    resolveClosed();
  };
  process.once('exit', kill);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  child.stdin.end();
  child.stdin.on('error', () => {});
  child.once('spawn', () => onActivity(activity));
  child.stdout.on('data', () => { activity.lastOutputAt = performance.now(); });
  child.stderr.on('data', chunk => {
    activity.lastOutputAt = performance.now();
    errorText = (errorText + chunk.toString('utf8')).slice(-6000);
  });
  child.on('error', error => {
    failure ||= engineError(`翻譯引擎程序錯誤：${error.message}`);
    stopped.abort();
    if (!child.pid) { exited = true; finish(); }
  });
  child.once('exit', code => {
    exited = true;
    if (!stopping && !signal.aborted) failure = engineError(`翻譯引擎提前結束（${code}），未套用任何結果。`);
    stopped.abort();
  });
  child.once('close', finish);

  async function request(endpoint, body, onEvent, timeout = 0) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    let outgoing;
    try {
      const incoming = await new Promise((resolve, reject) => {
        outgoing = http.request({ hostname: '127.0.0.1', port, path: endpoint, method: payload ? 'POST' : 'GET',
          agent: false, signal: requestSignal, headers: { Authorization: `Bearer ${key}`, Accept: onEvent ? 'text/event-stream' : 'application/json',
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}) } }, resolve);
        outgoing.once('error', reject);
        if (timeout) outgoing.setTimeout(timeout, () => outgoing.destroy(Object.assign(new Error('本機引擎回應逾時。'), { code: 'ETIMEDOUT' })));
        outgoing.end(payload);
      });
      incoming.setEncoding('utf8');
      const streaming = Boolean(onEvent && incoming.statusCode === 200);
      if (streaming && !String(incoming.headers['content-type']).startsWith('text/event-stream')) {
        incoming.destroy();
        throw new Error('本機引擎未回傳預期的串流格式。');
      }
      let text = '';
      let size = 0;
      const event = frame => {
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!data || data === '[DONE]') return;
        let packet;
        try { packet = JSON.parse(data); }
        catch { throw new Error('本機引擎的串流資料格式不完整。'); }
        if (packet.error) throw engineError(`翻譯失敗：${String(packet.error.message || packet.error).slice(0, 1000)}`);
        onEvent(packet);
      };
      for await (const chunk of incoming) {
        activity.lastOutputAt = performance.now();
        size += Buffer.byteLength(chunk, 'utf8');
        if (size > 8 * 1024 * 1024) throw new Error('本機引擎回應超過上限，原歌詞仍保留。');
        text += chunk;
        if (streaming) {
          let boundary;
          while ((boundary = /\r?\n\r?\n/.exec(text))) {
            event(text.slice(0, boundary.index));
            text = text.slice(boundary.index + boundary[0].length);
          }
          if (text.length > 1024 * 1024) throw new Error('本機引擎串流片段超過上限。');
        }
      }
      if (streaming) {
        if (text.trim()) event(text);
        return;
      }
      let value;
      try { value = JSON.parse(text); }
      catch { throw new Error('本機引擎未回傳有效的回應格式。'); }
      if (incoming.statusCode !== 200) {
        const error = engineError(`翻譯引擎回應失敗（HTTP ${incoming.statusCode}）：${String(value.error?.message || '未知錯誤').slice(0, 1000)}`);
        error.status = incoming.statusCode;
        throw error;
      }
      return value;
    } catch (error) {
      if (failure) throw failure;
      if (signal.aborted) throw new Error('已取消 AI 翻譯。');
      throw error;
    } finally {
      outgoing?.destroy();
    }
  }

  async function close() {
    if (closing) return closing;
    closing = (async () => {
      stopping = true;
      stopped.abort();
      kill();
      if (closed) return;
      let force;
      let timeout;
      try {
        await Promise.race([closedPromise, new Promise((_, reject) => {
          force = setTimeout(() => { if (!exited && child.pid) child.kill('SIGKILL'); }, 2000);
          timeout = setTimeout(() => reject(new Error('翻譯引擎尚未停止，請完整關閉程式後重試。')), 5000);
        })]);
      } finally {
        clearTimeout(force);
        clearTimeout(timeout);
      }
    })();
    return closing;
  }

  try {
    const deadline = performance.now() + 5 * 60 * 1000;
    while (true) {
      if (failure) throw failure;
      requestSignal.throwIfAborted();
      if (performance.now() >= deadline) throw new Error('翻譯模型載入超過 5 分鐘，已停止作業；原歌詞仍保留。');
      try {
        const health = await request('/health', undefined, undefined, 2000);
        if (health.status !== 'ok') throw new Error('本機引擎尚未就緒。');
        const info = await request('/v1/models', undefined, undefined, 2000);
        if (!Array.isArray(info.data) || info.data.length !== 1 || info.data[0].id !== alias) throw new Error('無法確認本機翻譯引擎的作業身分。');
        break;
      } catch (error) {
        if (failure) throw failure;
        if (![503, 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(error.status || error.code)) throw error;
      }
      await delay(500, undefined, { signal: requestSignal });
    }
    async function generate(endpoint, payload, decode) {
      if (failure) throw failure;
      requestSignal.throwIfAborted();
      activity.hasOutput = false;
      activity.lastOutputAt = performance.now();
      let timings = null;
      const metrics = active => {
        if (!onMetrics) return;
        const generatedTokens = timings?.predicted_n || 0;
        const generationMs = timings?.predicted_ms || 0;
        const elapsed = totalGenerationMs + generationMs;
        onMetrics({ active, tokensPerSecond: timings?.predicted_per_second ?? null, generatedTokens,
          averageTokensPerSecond: elapsed > 0 ? (totalTokens + generatedTokens) * 1000 / elapsed : null,
          totalGeneratedTokens: totalTokens + generatedTokens,
          promptTokens: timings?.prompt_n ?? null, promptMs: timings?.prompt_ms ?? null,
          promptTokensPerSecond: timings?.prompt_per_second ?? null, generationMs: elapsed || null });
      };
      metrics(true);
      onActivity(activity);
      let output = '';
      let size = 0;
      let finished = false;
      await request(endpoint, { ...payload, stream: true, cache_prompt: false,
        ...(onMetrics ? { timings_per_token: true } : {}) }, packet => {
        const event = decode(packet);
        if (!event) return;
        if (event.truncated) throw new Error('翻譯內容超過模型上下文上限，未套用任何結果。');
        const value = event.timings;
        // The first token can have a near-zero decode time; wait for another token or the final timing.
        if (onMetrics && value && Number.isSafeInteger(value.predicted_n) && value.predicted_n > 0 &&
            (value.predicted_n > 1 || event.finished) &&
            Number.isFinite(value.predicted_ms) && value.predicted_ms > 0 &&
            Number.isFinite(value.predicted_per_second) && value.predicted_per_second >= 0) {
          timings = value;
          metrics(true);
        }
        if (typeof event.content === 'string' && event.content) {
          if (finished) throw new Error('翻譯引擎回傳重複的完成內容。');
          output += event.content;
          size += Buffer.byteLength(event.content, 'utf8');
          if (size > 2 * 1024 * 1024) throw new Error('翻譯工具輸出超過上限，原歌詞仍保留。');
          if (!activity.hasOutput) { activity.hasOutput = true; onActivity(activity); }
        }
        if (event.finished) {
          if (event.limit) throw new Error('模型譯文達到輸出上限，未套用任何結果。');
          finished = true;
        }
      });
      if (!finished) throw new Error('翻譯串流中斷，未收到完整結果；原歌詞仍保留。');
      metrics(false);
      if (timings) { totalTokens += timings.predicted_n; totalGenerationMs += timings.predicted_ms; }
      return output;
    }

    async function countTokens(content, addSpecial = false) {
      const result = await request('/tokenize', { content, add_special: addSpecial, parse_special: addSpecial }, undefined, 15000);
      if (!Array.isArray(result.tokens)) throw new Error('本機引擎未回傳有效的回應格式。');
      return result.tokens.length;
    }

    return {
      close, contextSize, countTokens,
      async countPrompt(messages, template) {
        const result = await request('/apply-template', { messages, ...template }, undefined, 15000);
        if (typeof result.prompt !== 'string') throw new Error('本機引擎未回傳有效的回應格式。');
        return countTokens(result.prompt, true);
      },
      complete(prompt, schema, tokens) {
        return generate('/completion', { prompt: cliPrompt(prompt), json_schema: schema, id_slot: 0,
          n_predict: tokens, temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, seed: 1, repeat_penalty: 1 },
        packet => ({ ...packet, finished: packet.stop === true, limit: packet.stop_type === 'limit' }));
      },
      chat({ messages, schema, tokens, template, sampling }) {
        return generate('/v1/chat/completions', { ...sampling, ...template, model: alias, messages, max_tokens: tokens,
          response_format: { type: 'json_schema', json_schema: { name: 'lyrics_translation', strict: true, schema } }
        }, packet => {
          const choice = packet.choices?.[0];
          if (!choice && !packet.timings) return null;
          const reason = choice?.finish_reason;
          if (reason && reason !== 'stop' && reason !== 'length') throw new Error('翻譯串流中斷，未收到完整結果；原歌詞仍保留。');
          return { content: choice?.delta?.content, timings: packet.timings, truncated: packet.truncated,
            finished: Boolean(reason), limit: reason === 'length' };
        });
      }
    };
  } catch (error) {
    await close();
    if (signal.aborted) throw new Error('已取消 AI 翻譯。');
    throw failure || error;
  }
}

module.exports = { startSession };
