import type { TranslationMode } from '../desktop';
import type { Line, ParsedLine } from './lrc';
import { parseLine, serialize } from './lrc.ts';

export interface GeminiItem { id: number; text: string }
export interface GeminiResult { id: number; translation: string }
export interface GeminiSnapshot extends GeminiItem { lineId: string; index: number; raw: string; ending: string; previous: Line['translation'] }
export interface GeminiPlan { batches: GeminiSnapshot[][]; completed: Set<number> }
export interface GeminiPreview { rows: GeminiSnapshot[]; results: GeminiResult[]; target: string; revision: number; verbatim?: boolean }
export interface TranslationRecord { index: number; raw: string; translation: NonNullable<Line['translation']> }
const stale = () => new Error('歌詞、時間軸、譯文或文件已變更，未套用舊結果。請重新翻譯。');
export const isTranslationText = (text: unknown): text is string => typeof text === 'string' && Boolean(text.trim()) && text.length <= 4000 &&
  !/[\r\n\0]/.test(text) && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text) &&
  !/^\s*\[(?:\d+:|[a-zA-Z][\w-]*:)/.test(text);

export function captureGemini(lines: Line[], selected?: Set<string>): GeminiSnapshot[] {
  return lines.flatMap((line, index) => {
    const parsed = parseLine(line.raw);
    return parsed.kind !== 'meta' && parsed.text.trim() && (!selected || selected.has(line.id))
      ? [{ id: index + 1, lineId: line.id, index, raw: line.raw, ending: line.ending, text: parsed.text, previous: line.translation }] : [];
  });
}

export function makeGeminiPlan(rows: GeminiSnapshot[]): GeminiPlan {
  return { batches: rows.length ? [rows] : [], completed: new Set() };
}

export function applyGeminiBatch(lines: Line[], batch: GeminiSnapshot[], results: GeminiResult[], target: string,
  verbatim = false, mode: TranslationMode = 'bilingual'): Line[] {
  for (const row of batch) {
    const line = lines[row.index];
    if (!line || line.id !== row.lineId || line.raw !== row.raw || line.ending !== row.ending ||
        JSON.stringify(line.translation) !== JSON.stringify(row.previous)) throw stale();
  }
  if (!Array.isArray(results) || results.length !== batch.length) throw new Error('Gemini 回填行數不符，本次未寫入。');
  const expected = new Set(batch.map(row => row.id));
  const entries = new Map<number, string>();
  for (const result of results) {
    if (!result || !expected.has(result.id) || entries.has(result.id) || !isTranslationText(result.translation)) throw new Error('Gemini 回填 ID 或譯文無效，本次未寫入。');
    entries.set(result.id, verbatim ? result.translation : result.translation.trim());
  }
  const updates = new Map(batch.map(row => [row.lineId, { source: row.text, text: entries.get(row.id)!, target }]));
  return lines.map(line => {
    const translation = updates.get(line.id);
    if (!translation) return line;
    return mode === 'replace'
      ? { ...line, raw: parseLine(line.raw).prefix + translation.text, translation: undefined }
      : { ...line, translation };
  });
}

interface RunOptions {
  target: string; signal: AbortSignal;
  current(): { lines: Line[]; revision: number };
  send(items: GeminiItem[]): Promise<GeminiResult[]>;
  commit(lines: Line[], revision: number): boolean;
  progress?(completed: number, total: number, batch: number): void;
}

export async function runGeminiPlan(plan: GeminiPlan, options: RunOptions): Promise<void> {
  for (const [index, batch] of plan.batches.entries()) {
    if (plan.completed.has(index)) continue;
    options.signal.throwIfAborted();
    const before = options.current();
    // Check before sending too: an old retry must not upload changed or deleted rows.
    for (const row of batch) {
      const line = before.lines[row.index];
      if (!line || line.id !== row.lineId || line.raw !== row.raw || line.ending !== row.ending ||
          JSON.stringify(line.translation) !== JSON.stringify(row.previous)) throw stale();
    }
    options.progress?.(plan.completed.size, plan.batches.length, index + 1);
    const results = await options.send(batch.map(({ id, text }) => ({ id, text })));
    options.signal.throwIfAborted();
    const after = options.current();
    if (after.revision !== before.revision) throw stale();
    const next = applyGeminiBatch(after.lines, batch, results, options.target);
    if (!options.commit(next, after.revision)) throw stale();
    plan.completed.add(index);
    options.progress?.(plan.completed.size, plan.batches.length, index + 1);
  }
}

export async function previewGemini(plan: GeminiPlan, options: Omit<RunOptions, 'commit'>): Promise<GeminiPreview> {
  if (plan.batches.length !== 1) throw new Error('全曲翻譯預覽只接受單次請求，請重新選取歌詞。');
  let preview: GeminiPreview | null = null;
  let results: GeminiResult[] = [];
  await runGeminiPlan(plan, { ...options,
    send: async items => { results = await options.send(items); return results; },
    commit: (_next, revision) => {
      preview = { rows: plan.batches[0], results, target: options.target, revision };
      return true;
    }
  });
  if (!preview) throw new Error('這次翻譯沒有新的預覽結果，請重新翻譯。');
  return preview;
}

export function applyGeminiPreview(lines: Line[], preview: GeminiPreview, revision: number, mode: TranslationMode = 'bilingual'): Line[] {
  if (revision !== preview.revision) throw stale();
  return applyGeminiBatch(lines, preview.rows, preview.results, preview.target, preview.verbatim, mode);
}

export function activeTranslation(line: Line, parsed: ParsedLine = parseLine(line.raw)): Line['translation'] {
  const entry = line.translation;
  return entry && parsed.kind !== 'meta' && entry.source === parsed.text && isTranslationText(entry.text)
    ? entry : undefined;
}

export function geminiRecords(lines: Line[]): TranslationRecord[] {
  return lines.flatMap((line, index) => {
    const entry = activeTranslation(line);
    return entry ? [{ index, raw: line.raw, translation: entry }] : [];
  });
}

export function exportGemini(lines: Line[]): string {
  const entries = new Map(geminiRecords(lines).map(entry => [entry.index, entry.translation.text]));
  return serialize(lines.map((line, index) => entries.has(index) ? { ...line, raw: `${line.raw} (${entries.get(index)})` } : line));
}

export function splitSavedTranslation(line: Line): Line | undefined {
  const parsed = parseLine(line.raw);
  if (line.translation || parsed.kind === 'meta' || !parsed.text.endsWith(')')) return;
  let depth = 1;
  for (let i = parsed.text.length - 2; i > 0; i--) {
    const char = parsed.text[i];
    if (char === ')') depth++;
    if (char !== '(') continue;
    depth--;
    if (depth !== 0) continue;
    if (parsed.text[i - 1] !== ' ') return;
    const source = parsed.text.slice(0, i - 1);
    const raw = parsed.prefix + source;
    const text = parsed.text.slice(i + 1, -1);
    if (!source.trim() || source.length > 2000 || raw.length > 10000 || parseLine(raw).kind === 'meta' || !isTranslationText(text)) return;
    return { ...line, raw, translation: { source, text, target: 'und' } };
  }
}

export function restoreGemini(lines: Line[], records: unknown, recoverBilingual = false): Line[] {
  if (!Array.isArray(records) || records.length > 100000) return lines;
  if (!records.length && recoverBilingual) {
    const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
    const han = /\p{Script=Han}/u;
    let japaneseLines = 0;
    const split = lines.map(line => {
      const candidate = splitSavedTranslation(line);
      const entry = candidate?.translation;
      const parsed = parseLine(line.raw);
      if (parsed.kind === 'meta' || !kana.test(entry?.source ?? parsed.text)) return;
      japaneseLines++;
      return entry && han.test(entry.text) && !kana.test(entry.text) ? candidate : undefined;
    });
    // Require a file-wide pattern before treating parentheses as translations.
    const pairs = split.filter(Boolean).length;
    if (pairs >= 2 && pairs * 2 >= japaneseLines) return lines.map((line, index) => split[index] ?? line);
    return lines;
  }
  const seen = new Set<number>();
  const updates = new Map<number, Line>();
  for (const record of records) {
    if (!record || !Number.isSafeInteger(record.index) || record.index < 0 || seen.has(record.index)) return lines;
    seen.add(record.index);
    const line = lines[record.index];
    const entry = record.translation;
    if (!line || typeof record.raw !== 'string' || record.raw.length > 10000 || !entry || typeof entry.source !== 'string' ||
        !['zh-TW', 'zh-CN', 'ja', 'en', 'ko', 'und'].includes(entry.target) || !isTranslationText(entry.text)) continue;
    const parsed = parseLine(record.raw);
    if (parsed.kind === 'meta' || entry.source !== parsed.text || `${record.raw} (${entry.text})` !== line.raw) continue;
    updates.set(record.index, { ...line, raw: record.raw, translation: { source: entry.source, text: entry.text, target: entry.target } });
  }
  return lines.map((line, index) => updates.get(index) || line);
}
