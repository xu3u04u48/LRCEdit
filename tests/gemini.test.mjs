import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../electron/files.cjs';
import { createGemini, endpoint } from '../electron/gemini.cjs';
import { captureGemini, makeGeminiPlan, runGeminiPlan, previewGemini, applyGeminiPreview, exportGemini, geminiRecords, restoreGemini } from '../src/lib/gemini.ts';
import { parseLines, parseLine, serialize, compactLyrics } from '../src/lib/lrc.ts';
import { readGeminiKey, writeGeminiKey } from '../src/lib/gemini-key.ts';
import { defaultGeminiPrompt, readGeminiPrompt, writeGeminiPrompt } from '../src/lib/gemini-prompt.ts';

const reply = items => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ items }) }] } }] }));
const items = [{ id: 1, text: '風が汗を乾かして' }, { id: 2, text: 'いつも通りの君を見送った' }];
const translated = [{ id: 2, translation: '目送一如往常的你離去' }, { id: 1, translation: '風吹乾了汗水' }];
const request = { requestId: 'job-1', target: 'zh-TW', items };
const api = (fetchImpl, options = {}) => createGemini({ fetchImpl, getKey: () => 'mock-secret-never-log', sleep: async () => {}, ...options });

test('Gemini 成功只產生預覽，明確套用前原文、譯文與時間軸皆不變', async () => {
  const lines = parseLines('[00:01.123]原文\r\n\r\n[00:02.00][01:02.3]次行');
  const original = structuredClone(lines);
  const plan = makeGeminiPlan(captureGemini(lines));
  let calls = 0;
  const preview = await previewGemini(plan, { target: 'zh-TW', signal: new AbortController().signal,
    current: () => ({ lines, revision: 7 }), commit: () => assert.fail('預覽不能提交文件'),
    send: async rows => { calls++; return rows.map(row => ({ id: row.id, translation: '新譯文' })).reverse(); }
  });
  assert.equal(calls, 1); assert.deepEqual(lines, original);
  const next = applyGeminiPreview(lines, preview, 7);
  assert.equal(next[0].translation.text, '新譯文');
  assert.deepEqual(next.map(({ translation, ...line }) => line), original);
  assert.deepEqual(lines, original);
});

test('預覽後文件或譯文變更，套用時拒絕舊結果', async () => {
  const lines = parseLines('[00:01.00]原文');
  const preview = await previewGemini(makeGeminiPlan(captureGemini(lines)), { target: 'zh-TW', signal: new AbortController().signal,
    current: () => ({ lines, revision: 1 }), send: async rows => rows.map(row => ({ id: row.id, translation: '譯文' }))
  });
  assert.throws(() => applyGeminiPreview(lines, preview, 2), /變更/);
  assert.throws(() => applyGeminiPreview([{ ...lines[0], raw: '[00:03.00]原文' }], preview, 1), /變更/);
  assert.throws(() => applyGeminiPreview([], preview, 1), /變更/);
  assert.equal(lines[0].translation, undefined);
});

test('預覽請求取消或結果無效時，不產生可套用結果，也不改文件', async () => {
  for (const cancel of [false, true]) {
    const lines = parseLines('[00:01.00]原文\n[00:02.123]次行');
    const original = structuredClone(lines);
    const controller = new AbortController();
    const plan = makeGeminiPlan(captureGemini(lines));
    await assert.rejects(previewGemini(plan, { target: 'zh-TW', signal: controller.signal,
      current: () => ({ lines, revision: 0 }), commit: () => assert.fail('不得提交'),
      send: async rows => { if (cancel) controller.abort(); return cancel ? rows.map(row => ({ id: row.id, translation: '譯文' })) : []; }
    }));
    assert.deepEqual(lines, original); assert.equal(plan.completed.size, 0);
  }
});

test('提示詞預設取回先前品質規則，可持久化、清空與還原', () => {
  const values = new Map();
  const storage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
  assert.equal(readGeminiPrompt(storage), defaultGeminiPrompt);
  assert.match(defaultGeminiPrompt, /台灣/); assert.match(defaultGeminiPrompt, /上下文/); assert.match(defaultGeminiPrompt, /省略/);
  writeGeminiPrompt(storage, '自訂規則\n保留情緒與歧義');
  assert.equal(readGeminiPrompt(storage), '自訂規則\n保留情緒與歧義');
  writeGeminiPrompt(storage, ''); assert.equal(readGeminiPrompt(storage), '');
  writeGeminiPrompt(storage, defaultGeminiPrompt); assert.equal(readGeminiPrompt(storage), defaultGeminiPrompt);
});

test('自訂提示詞確實送進 systemInstruction，來源資料與輸出契約仍保留', async () => {
  const prompt = '使用台灣繁體中文，依整首上下文保留曖昧與悲傷，不增添人物。';
  const client = api(async (_url, options) => {
    const body = JSON.parse(options.body);
    const instructions = body.systemInstruction.parts.map(part => part.text).join('\n');
    assert.ok(instructions.includes(prompt)); assert.match(instructions, /id/); assert.match(instructions, /JSON/);
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), { items });
    assert.ok(!instructions.includes('mock-secret-never-log'));
    return reply(translated);
  });
  assert.equal(client.status().promptSupported, true);
  await client.translateBatch({ ...request, prompt });
});

test('無效或過長提示詞不送出，也不覆寫已存提示詞', async () => {
  const client = api(() => assert.fail('無效提示詞不可送出'));
  for (const prompt of [123, '規'.repeat(20001), 'bad\0rules']) await assert.rejects(client.translateBatch({ ...request, prompt }), { code: 'PROMPT_INVALID' });
  const values = new Map();
  const storage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
  writeGeminiPrompt(storage, '有效規則');
  assert.throws(() => writeGeminiPrompt(storage, '規'.repeat(20001)));
  assert.equal(readGeminiPrompt(storage), '有效規則');
});

test('Key 可本地儲存、重新讀取及清除；格式錯誤不覆寫已存 Key', () => {
  const values = new Map();
  const storage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value), removeItem: name => values.delete(name) };
  assert.equal(readGeminiKey(storage), '');
  assert.equal(writeGeminiKey(storage, ' local-mock-key '), 'local-mock-key');
  assert.equal(readGeminiKey(storage), 'local-mock-key');
  assert.throws(() => writeGeminiKey(storage, 'bad\nkey'));
  assert.equal(readGeminiKey(storage), 'local-mock-key');
  writeGeminiKey(storage, '');
  assert.equal(readGeminiKey(storage), '');
  assert.equal(values.size, 0);
});

test('瀏覽器 Key 優先於環境變數，只進入 header；狀態與錯誤不洩漏 Key', async () => {
  let called = 0;
  const client = api(async (_url, options) => {
    called++;
    assert.equal(options.headers['x-goog-api-key'], 'browser-mock-key');
    assert.ok(!options.body.includes('browser-mock-key'));
    if (called === 1) return reply(translated);
    return new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID browser-mock-key' } }), { status: 400 });
  });
  assert.equal(client.status().browserKeySupported, true);
  assert.ok(!JSON.stringify(client.status()).includes('mock-secret-never-log'));
  await client.translateBatch({ ...request, apiKey: 'browser-mock-key' });
  await assert.rejects(client.translateBatch({ ...request, apiKey: 'browser-mock-key' }), error => {
    assert.equal(error.code, 'KEY_INVALID'); assert.ok(!error.message.includes('browser-mock-key')); return true;
  });
  await assert.rejects(client.translateBatch({ ...request, apiKey: {} }), { code: 'KEY_INVALID' });
  assert.equal(called, 2);
});

test('固定模型、Key header、JSON schema；只送 ID 與原文，依 ID 回填亂序結果', async () => {
  const client = api(async (url, options) => {
    assert.equal(url, endpoint);
    assert.match(url, /gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], 'mock-secret-never-log');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.ok(body.generationConfig.responseJsonSchema.properties.items);
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), { items });
    assert.ok(!JSON.stringify(body).includes('mock-secret-never-log'));
    return reply(translated);
  });
  assert.deepEqual(await client.translateBatch(request), translated.slice().reverse());
});

for (const [label, values] of [
  ['缺少 ID', translated.slice(0, 1)], ['重複 ID', [translated[0], translated[0]]],
  ['未知 ID', [{ id: 99, translation: '錯行' }, translated[1]]],
  ['空譯文', [{ id: 2, translation: ' ' }, translated[1]]],
  ['多行譯文', [{ id: 2, translation: '一\n二' }, translated[1]]],
  ['時間軸注入', [{ id: 2, translation: '[00:01.00]錯誤' }, translated[1]]],
  ['不完整 Unicode', [{ id: 2, translation: '\ud800' }, translated[1]]]
]) test(`拒絕${label}，不做網路重試`, async () => {
  let calls = 0;
  await assert.rejects(api(async () => { calls++; return reply(values); }).translateBatch(request), { code: 'INVALID_RESPONSE' });
  assert.equal(calls, 1);
});

test('錯誤 JSON、截斷及安全封鎖不寫入', async () => {
  for (const body of [
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{bad' }] } }] },
    { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: JSON.stringify({ items: translated }) }] } }] },
    { promptFeedback: { blockReason: 'SAFETY' } },
    { candidates: [{ finishReason: 'SAFETY' }] },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({ items: translated }) }] } }] }
  ]) await assert.rejects(api(async () => new Response(JSON.stringify(body))).translateBatch(request));
});

test('錯誤的 candidate／parts／安全欄位視為無效回應，不誤判成網路問題', async () => {
  for (const body of [
    { candidates: [null] }, { candidates: [{ finishReason: 'STOP', content: { parts: [null] } }] },
    { candidates: [{ finishReason: 'STOP', safetyRatings: {}, content: { parts: [{ text: '{}' }] } }] },
    { promptFeedback: { safetyRatings: {} } }, { promptFeedback: { safetyRatings: [null] } }
  ]) {
    let calls = 0;
    await assert.rejects(api(async () => { calls++; return new Response(JSON.stringify(body)); }).translateBatch(request), { code: 'INVALID_RESPONSE' });
    assert.equal(calls, 1);
  }
});

test('mock HTTP 端到端：31 行日文單次送出，額度錯誤零回填，整份重試保留編碼／時間軸', async () => {
  let lines = parseLines('[ti:歌名]\r\n' + Array.from({ length: 31 }, (_, i) => `[01:${String(i).padStart(2, '0')}.123]風が汗を乾かして`).join('\r\n'));
  const original = structuredClone(lines);
  let revision = 0;
  let failWhole = true;
  const sent = [];
  const client = api(async (_url, options) => {
    const rows = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).items;
    sent.push(rows);
    if (failWhole) return new Response(JSON.stringify({ error: { message: 'Requests per day quota exhausted' } }), { status: 429 });
    return reply(rows.map(row => ({ id: row.id, translation: '風吹乾了汗水' })).reverse());
  });
  const plan = makeGeminiPlan(captureGemini(lines));
  const options = { target: 'zh-TW', signal: new AbortController().signal,
    current: () => ({ lines, revision }), send: items => client.translateBatch({ ...request, items }),
    commit: (next, expected) => { if (revision !== expected) return false; lines = next; revision++; return true; }
  };
  await assert.rejects(runGeminiPlan(plan, options), { code: 'QUOTA_EXHAUSTED' });
  assert.equal(lines.filter(line => line.translation).length, 0);
  failWhole = false;
  await runGeminiPlan(plan, options);
  assert.deepEqual(sent.map(rows => rows.length), [31, 31]);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(lines.map(({ translation, ...line }) => line), original);
  for (const format of [{ encoding: 'utf-8', bom: false }, { encoding: 'utf-8', bom: true }, { encoding: 'utf-16le', bom: true }, { encoding: 'utf-16be', bom: true }]) {
    const output = new TextDecoder(format.encoding, { fatal: true }).decode(encode(exportGemini(lines), format));
    const restored = restoreGemini(parseLines(output), geminiRecords(lines));
    assert.equal(serialize(restored), serialize(original));
  }
});

test('長期限流不等待或重試；服務錯誤格式損毀也不洩漏內容', async () => {
  let calls = 0;
  await assert.rejects(api(async () => { calls++; return new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } }); }).translateBatch(request), { code: 'RATE_LIMITED' });
  assert.equal(calls, 1);
  await assert.rejects(api(async () => new Response(JSON.stringify({ error: { details: {}, message: 'mock-secret-never-log' } }), { status: 403 })).translateBatch(request), error => {
    assert.equal(error.code, 'PERMISSION_DENIED'); assert.ok(!error.message.includes('mock-secret-never-log')); return true;
  });
});

test('Key 缺少、無效、權限、免費驗證及額度錯誤分開；錯誤不洩漏 Key', async () => {
  const cases = [
    [400, 'API_KEY_INVALID mock-secret-never-log', 'KEY_INVALID'],
    [403, 'PERMISSION_DENIED mock-secret-never-log', 'PERMISSION_DENIED'],
    [403, 'FREE_TIER_VERIFICATION_REQUIRED mock-secret-never-log', 'VERIFICATION_REQUIRED'],
    [429, 'quota exhausted requests per day limit: 0 mock-secret-never-log', 'QUOTA_EXHAUSTED']
  ];
  await assert.rejects(api(() => assert.fail('缺 Key 不應發出請求'), { getKey: () => '' }).translateBatch(request), { code: 'KEY_MISSING' });
  for (const [status, message, code] of cases) {
    let calls = 0;
    await assert.rejects(api(async () => { calls++; return new Response(JSON.stringify({ error: { message } }), { status }); }).translateBatch(request), error => {
      assert.equal(error.code, code); assert.ok(!error.message.includes('mock-secret-never-log')); return true;
    });
    assert.equal(calls, 1);
  }
});

test('5xx／網路錯誤有限退避，短期限流可恢復，持續限流停止', async () => {
  for (const failure of [() => new Response('{}', { status: 503 }), () => { throw new Error('network mock-secret-never-log'); },
    () => new Response('{}', { status: 429, headers: { 'Retry-After': '1' } })]) {
    let calls = 0;
    const delays = [];
    const client = api(async () => ++calls < 3 ? failure() : reply(translated), { sleep: async ms => { delays.push(ms); } });
    await client.translateBatch(request);
    assert.equal(calls, 3); assert.equal(delays.length, 2); assert.ok(delays[1] >= delays[0]);
  }
  let calls = 0;
  await assert.rejects(api(async () => { calls++; return new Response('{}', { status: 429 }); }).translateBatch(request), { code: 'RATE_LIMITED' });
  assert.equal(calls, 3);
});

test('逾時有限重試；取消立即中止並可開始新批次', async () => {
  let calls = 0;
  const hanging = async (_url, { signal }) => {
    calls++;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  await assert.rejects(api(hanging, { timeoutMs: 10 }).translateBatch(request), { code: 'TIMEOUT' });
  assert.equal(calls, 3);
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const client = api(async (...args) => { started(); return hanging(...args); });
  const pending = client.translateBatch(request);
  await ready;
  assert.equal(client.cancel('wrong-job'), false);
  assert.equal(client.cancel(request.requestId), true);
  await assert.rejects(pending, { code: 'CANCELED' });
  assert.equal(client.cancel(request.requestId), false);
});

test('跨空白與不連續選取仍只用一次請求，超過 30 行不拆批，不傳標籤與未選取內容', () => {
  const lines = parseLines('[ti:歌名]\r\n[00:01.123]甲\r\n[00:02]乙\r\n\r\n[00:03.00]丙');
  const selected = new Set([lines[1].id, lines[4].id]);
  const captured = captureGemini(lines, selected);
  assert.deepEqual(captured.map(row => row.text), ['甲', '丙']);
  assert.deepEqual(makeGeminiPlan(captured).batches.map(batch => batch.length), [2]);
  const many = parseLines(Array.from({ length: 65 }, (_, i) => `[00:01.00]歌詞${i}`).join('\n'));
  assert.deepEqual(makeGeminiPlan(captureGemini(many)).batches.map(batch => batch.length), [65]);
});

test('單次請求超過容量時直接拒絕，不上傳或自動拆批', async () => {
  const client = api(() => assert.fail('超限資料不得上傳或拆成其他請求'));
  assert.equal(client.status().singleRequestSupported, true);
  await assert.rejects(client.translateBatch({ ...request, items: [{ id: 1, text: '歌'.repeat(2001) }] }), { code: 'INPUT_LIMIT' });
  const tooLong = Array.from({ length: 101 }, (_, index) => ({ id: index + 1, text: '歌'.repeat(2000) }));
  await assert.rejects(client.translateBatch({ ...request, items: tooLong }), { code: 'INPUT_LIMIT' });
});

test('35 行整份翻譯失敗不部分回填，重試整份；原文、時間精度、多時間軸、行序及數量不變', async () => {
  let lines = parseLines(Array.from({ length: 35 }, (_, i) => `[00:${String(i).padStart(2, '0')}.123][01:01.2]歌詞${i}`).join('\r\n'));
  const original = structuredClone(lines);
  let revision = 0;
  const plan = makeGeminiPlan(captureGemini(lines));
  const sent = [];
  let fail = true;
  const options = {
    target: 'zh-TW', signal: new AbortController().signal,
    current: () => ({ lines, revision }),
    send: async rows => {
      sent.push(rows.map(row => row.id));
      if (fail) throw new Error('本次失敗');
      return rows.map(row => ({ id: row.id, translation: `譯文${row.id}` })).reverse();
    },
    commit: (next, expected) => { if (expected !== revision) return false; lines = next; revision++; return true; }
  };
  await assert.rejects(runGeminiPlan(plan, options), /本次失敗/);
  assert.equal(lines.filter(line => line.translation).length, 0);
  fail = false;
  await runGeminiPlan(plan, options);
  assert.equal(sent.length, 2); assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(lines.map(({ translation, ...line }) => line), original);
  const exported = exportGemini(lines);
  assert.equal(parseLines(exported).length, original.length);
  assert.deepEqual(parseLines(exported).map(line => parseLine(line.raw).prefix), original.map(line => parseLine(line.raw).prefix));
  const restored = restoreGemini(parseLines(exported), geminiRecords(lines));
  assert.equal(serialize(restored), serialize(original));
  assert.deepEqual(restored.map(line => line.translation), lines.map(line => line.translation));
});

test('請求途中改字、改時間、刪行、換文件或改譯文均拒絕舊結果', async () => {
  for (const mutate of [
    rows => rows.map((row, i) => i === 0 ? { ...row, raw: '[00:01.00]改字' } : row),
    rows => rows.map((row, i) => i === 0 ? { ...row, raw: '[00:09.00]原文' } : row),
    rows => rows.slice(1), rows => parseLines(serialize(rows)),
    rows => rows.map(row => ({ ...row, translation: { source: '原文', text: '另一次譯文', target: 'zh-TW' } }))
  ]) {
    let lines = parseLines('[00:01.00]原文\n[00:02.00]次行');
    let revision = 0;
    const plan = makeGeminiPlan(captureGemini(lines));
    await assert.rejects(runGeminiPlan(plan, { target: 'zh-TW', signal: new AbortController().signal,
      current: () => ({ lines, revision }), commit: () => assert.fail('舊結果不可提交'),
      send: async rows => { lines = mutate(lines); revision++; return rows.map(row => ({ id: row.id, translation: '舊譯文' })); }
    }), /變更/);
    assert.equal(plan.completed.size, 0);
  }
});

test('整份取消不寫入任何新譯文，保留作業前譯文及未選取行', async () => {
  let lines = parseLines('[00:01.00]甲\n[00:02.00]乙\n[00:03.00]丙');
  lines[0] = { ...lines[0], translation: { source: '甲', text: '原有譯文', target: 'zh-TW' } };
  const original = structuredClone(lines);
  const untouched = lines[1];
  const plan = makeGeminiPlan(captureGemini(lines, new Set([lines[0].id, lines[2].id])));
  let revision = 0;
  const controller = new AbortController();
  await assert.rejects(runGeminiPlan(plan, { target: 'zh-TW', signal: controller.signal,
    current: () => ({ lines, revision }),
    send: async rows => { controller.abort(); return rows.map(row => ({ id: row.id, translation: '譯文' })); },
    commit: next => { lines = next; revision++; return true; }
  }));
  assert.deepEqual(lines, original); assert.equal(lines[1], untouched);
  assert.equal(plan.completed.size, 0);
});

test('損毀或已被外部修改的匯出檔不以 metadata 覆寫原文', () => {
  const lines = parseLines('[00:01.00]原文 (譯文)');
  assert.equal(serialize(restoreGemini(lines, [{ index: 0, raw: '[00:01.00]其他原文', translation: { source: '其他原文', text: '譯文', target: 'zh-TW' } } ])), serialize(lines));
  assert.equal(serialize(restoreGemini(lines, [{ index: 0, raw: '[00:01.00]原文', translation: { source: '原文', text: '[00:99]注入', target: 'zh-TW' } } ])), serialize(lines));
});

test('舊快照即使未回報 revision，也不會上傳已刪除或切換文件的行', async () => {
  const original = parseLines('[00:01.00]原文');
  const plan = makeGeminiPlan(captureGemini(original));
  await assert.rejects(runGeminiPlan(plan, { target: 'zh-TW', signal: new AbortController().signal,
    current: () => ({ lines: parseLines('[00:01.00]原文'), revision: 0 }),
    send: () => assert.fail('舊文件不可上傳'), commit: () => assert.fail('舊文件不可提交')
  }), /變更/);
});

test('精簡重複歌詞不丟失不同譯文；譯文相同時保留原有合併行為', () => {
  const lines = parseLines('[00:01.00]君\r\n[00:02.123]君').map((line, index) => ({ ...line,
    translation: { source: '君', text: index ? '妳' : '你', target: 'zh-TW' }
  }));
  assert.equal(compactLyrics(lines).length, 2);
  const same = lines.map(line => ({ ...line, translation: { ...line.translation, text: '你' } }));
  const compacted = compactLyrics(same);
  assert.equal(compacted.length, 1);
  assert.equal(compacted[0].raw, '[00:01.00][00:02.123]君');
  assert.equal(compacted[0].translation.text, '你');
});
