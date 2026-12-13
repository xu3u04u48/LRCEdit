const { spawn } = require('node:child_process');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { loadTokenizer } = require('./atomic-tokenizer.cjs');

async function startAtomicSession({ command, model, contextSize, signal, onActivity, onMetrics }) {
  signal?.throwIfAborted();
  const tokenizer = await loadTokenizer(model);
  signal?.throwIfAborted();
  const { encode, decode, tokenId } = tokenizer;
  const begin = tokenId('<|im_start|>');
  const end = tokenId('<|im_end|>');
  const stop = tokenId('<|endoftext|>');
  const think = tokenId('<think>');
  const thinkEnd = tokenId('</think>');
  const newline = encode('\n');
  function encodePrompt(messages) {
    return [
      begin, ...encode('system\nReasoning effort is set to off.'), end, ...newline,
      ...messages.flatMap(({ role, content }) => [begin, ...encode(role + '\n' + content), end, ...newline]),
      begin, ...encode('assistant\n'), think, thinkEnd, ...encode('{')
    ];
  }

  const child = spawn(command, ['--serve', '--model', model, '--max-context', String(contextSize)], {
    cwd: path.dirname(command), windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe']
  });
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const activity = { lastOutputAt: performance.now(), hasOutput: false };
  let pending;
  let failure;
  let closing = false;
  let stderr = '';
  let generatedTotal = 0;
  let decodeTotal = 0;

  function settle(error, line) {
    if (!pending) return;
    const request = pending;
    pending = undefined;
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve(line);
  }
  function fail(error) {
    failure ||= error;
    settle(failure);
  }
  function waitFor(prefix, timeout, write, onToken) {
    signal?.throwIfAborted();
    if (failure) return Promise.reject(failure);
    if (pending) throw new Error('Atomic Engine 已有推論進行中。');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        fail(new Error('Atomic Engine 等候逾時。請確認模型存放於 SSD 且有足夠的記憶體。'));
        child.kill();
      }, timeout);
      pending = { prefix, resolve, reject, timer, onToken };
      if (write) child.stdin.write(write, error => { if (error) fail(error); });
    });
  }
  const abort = () => {
    fail(new Error('已取消 AI 翻譯。'));
    child.kill();
  };
  const closed = new Promise(resolve => child.once('close', code => {
    if (!closing) fail(new Error(`Atomic Engine 已停止（${code ?? '未知'}）。${stderr.trim().slice(-700)}`));
    onActivity(null);
    resolve();
  }));
  child.on('error', error => fail(new Error(`無法啟動 Atomic Engine：${error.message}`)));
  child.stdin.on('error', error => { if (!closing) fail(error); });
  child.once('spawn', () => onActivity(activity));
  child.stderr.on('data', chunk => {
    activity.lastOutputAt = performance.now();
    stderr = (stderr + chunk.toString('utf8')).slice(-2000);
  });
  output.on('line', line => {
    activity.lastOutputAt = performance.now();
    activity.hasOutput = true;
    if (/^(?:ERR(?:OR)?|BADM)\b/i.test(line)) { fail(new Error(`Atomic Engine 回報錯誤：${line.slice(0, 300)}`)); return; }
    if (!pending) return;
    if (line.startsWith(pending.prefix)) settle(null, line);
    else if (/^T \d+$/.test(line)) pending.onToken?.(Number(line.slice(2)));
  });
  signal?.addEventListener('abort', abort, { once: true });
  async function close() {
    if (!closing) {
      closing = true;
      signal?.removeEventListener('abort', abort);
      settle(new Error('Atomic Engine 工作階段已結束。'));
      child.kill();
    }
    await closed;
  }

  try {
    const ready = await waitFor('READY ', 10 * 60_000);
    const actualContext = Number(ready.split(' ')[1]);
    if (!Number.isInteger(actualContext) || actualContext < 512) throw new Error('Atomic Engine 回傳的上下文容量不正確。');

    async function chat({ messages, tokens, sampling }) {
      const ids = encodePrompt(messages);
      if (!Number.isInteger(tokens) || tokens < 1 || ids.length + tokens > actualContext) {
        throw new Error('翻譯內容超過 Qwen4 上下文上限，未套用任何結果。');
      }
      const { temperature, top_p, top_k } = sampling;
      const args = `temperature=${temperature} top_p=${top_p} top_k=${top_k} penalty_present=1.5 penalty_last_n=64 seed=112`;
      const answer = [];
      const started = performance.now();
      let firstToken;
      const done = await waitFor('DONE ', 15 * 60_000, `GEN ${tokens} ${args} ${ids.join(',')}\n`, id => {
        firstToken ??= performance.now();
        answer.push(id);
        if (answer.length === 1 || answer.length % 25 === 0) {
          onMetrics({ active: true, tokensPerSecond: answer.length > 1 ? (answer.length - 1) * 1000 /
            Math.max(1, performance.now() - firstToken) : null, generatedTokens: answer.length,
          averageTokensPerSecond: decodeTotal ? generatedTotal * 1000 / decodeTotal : null,
          totalGeneratedTokens: generatedTotal + answer.length });
        }
      });
      const [, rawCount, rawPrompt, rawPromptMs, rawDecodeMs, status] = done.split(/\s+/);
      const count = Number(rawCount), prompt = Number(rawPrompt), promptMs = Number(rawPromptMs), decodeMs = Number(rawDecodeMs);
      if (status !== 'stop' || !answer.length || ![count, prompt, promptMs, decodeMs].every(Number.isFinite)) {
        throw new Error('Qwen4 未回傳完整譯文，未套用任何結果。');
      }
      const duration = decodeMs || Math.max(1, performance.now() - (firstToken ?? started));
      generatedTotal += count;
      decodeTotal += duration;
      onMetrics({ active: false, tokensPerSecond: count * 1000 / duration, generatedTokens: count,
        averageTokensPerSecond: generatedTotal * 1000 / decodeTotal, totalGeneratedTokens: generatedTotal,
        promptTokensPerSecond: promptMs > 0 ? prompt * 1000 / promptMs : null });
      while (answer.at(-1) === end || answer.at(-1) === stop) answer.pop();
      const text = decode(answer).trim();
      return text.startsWith('{') ? text : '{' + text;
    }
    return { contextSize: actualContext, countPrompt: messages => encodePrompt(messages).length,
      countTokens: text => encode(text).length, chat, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { startAtomicSession };
