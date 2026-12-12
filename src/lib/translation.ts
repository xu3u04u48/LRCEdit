import type { TranslationLine, TranslationMode } from '../desktop';
import type { Line } from './lrc';
import { parseLine } from './lrc';
import { isTranslationText } from './gemini';

export function translationLines(lines: Line[], translations: TranslationLine[], mode: TranslationMode, target: string): Line[] {
  const entries = new Map(translations.map(line => [line.id, line]));
  return lines.map(line => {
    const parsed = parseLine(line.raw);
    const entry = entries.get(line.id);
    if (parsed.kind === 'meta' || !parsed.text.trim() || !entry || entry.text !== parsed.text ||
        typeof entry.translation !== 'string' || !entry.translation.trim() || /[\r\n\0]/.test(entry.translation)) return line;
    const translated = parseLine(entry.translation);
    if (translated.stamps.length || translated.kind === 'meta') return line;
    if (mode === 'replace') return { ...line, raw: parsed.prefix + entry.translation, translation: undefined };
    if (!isTranslationText(entry.translation)) return line;
    return { ...line, translation: { source: parsed.text, text: entry.translation, target } };
  });
}
