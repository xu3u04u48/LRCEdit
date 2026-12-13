import { t } from '../i18n';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { TranslationMode } from '../desktop';
import type { Line } from '../lib/lrc';
import { parseLine } from '../lib/lrc';
import { activeTranslation, splitSavedTranslation } from '../lib/gemini';
import type { TranslationProvider, TranslationSource } from './TranslationFrame';
import { TranslationHost } from './TranslationFrame';
import { TranslationDialog } from './TranslationDialog';
import { GeminiDialog } from './GeminiDialog';
import { Modal } from './Modal';
import { Button, SelectField } from './UiControls';

interface Props {
  lines: Line[];
  getRevision(): number;
  commit(lines: Line[], revision: number): boolean;
  apply(lines: Line[]): void;
  close(): void;
}
type Tab = TranslationProvider;
const providers: Tab[] = ['local', 'gemini'];
const names = { local: '本地翻譯', gemini: '線上翻譯' };

export function TranslationWorkspace({ lines, getRevision, commit, apply, close }: Props) {
  const [tab, setTab] = useState<Tab>('local');
  const [target, setTarget] = useState('zh-TW');
  const [mode, setMode] = useState<TranslationMode>('bilingual');
  const [useInlineTranslations, setUseInlineTranslations] = useState(false);
  const [visited, setVisited] = useState(() => new Set<Tab>(['local']));
  const [busy, setBusy] = useState<Partial<Record<TranslationProvider, boolean>>>({ local: true, gemini: false });
  const handlers = useRef<Partial<Record<TranslationProvider, () => void>>>({});
  const register = useCallback((provider: TranslationProvider, handler: () => void) => {
    handlers.current[provider] = handler;
    return () => { if (handlers.current[provider] === handler) delete handlers.current[provider]; };
  }, []);
  const reportBusy = useCallback((provider: TranslationProvider, value: boolean) => {
    setBusy(previous => previous[provider] === value ? previous : { ...previous, [provider]: value });
  }, []);
  const host = useMemo(() => ({ register, reportBusy }), [register, reportBusy]);
  const [separated, inlineCount] = useMemo(() => {
    let count = 0;
    const converted = lines.map(line => {
      const candidate = splitSavedTranslation(line);
      if (!candidate) return line;
      count++;
      return candidate;
    });
    return [converted, count] as const;
  }, [lines]);
  const sourceLines = useInlineTranslations ? separated : lines;
  const source = useMemo(() => {
    const rows: TranslationSource[] = [];
    let breakBefore = false;
    for (const line of sourceLines) {
      const parsed = parseLine(line.raw);
      if (parsed.kind === 'meta') continue;
      if (!parsed.text.trim()) { breakBefore = rows.length > 0; continue; }
      rows.push({ id: line.id, text: parsed.text, time: parsed.stamps.map(stamp => stamp.raw).join(' '), ...(breakBefore ? { breakBefore } : {}) });
      breakBefore = false;
    }
    return rows;
  }, [sourceLines]);
  const hasOldTranslation = useMemo(() => sourceLines.some(line => activeTranslation(line)?.source.trim()), [sourceLines]);
  const locked = Object.values(busy).some(Boolean);
  const choose = (next: Tab) => {
    if (locked || next === tab) return;
    if (!visited.has(next)) {
      setVisited(previous => new Set([...previous, next]));
      reportBusy(next, true);
    }
    setTab(next);
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (locked) return;
    const next = event.key === 'Home' ? 'local' : event.key === 'End' ? 'gemini' : tab === 'local' ? 'gemini' : 'local';
    choose(next);
    document.getElementById(`translation-tab-${next}`)?.focus();
  };
  return <TranslationHost.Provider value={host}>
    <Modal className="translation-modal" title={t('AI翻譯')} onClose={() => (handlers.current[tab] ?? close)()}>
      <div className="translation-navigation">
        <div className="translation-tabs" role="tablist" aria-label={t('翻譯方式')}>
          {providers.map(provider => <Button key={provider} id={`translation-tab-${provider}`} role="tab"
            aria-selected={tab === provider} aria-controls={`translation-panel-${provider}`} tabIndex={tab === provider ? 0 : -1}
            disabled={locked} title={locked ? t('請先完成目前載入或翻譯作業，或取消作業後切換') : undefined}
            onClick={() => choose(provider)} onKeyDown={keyDown}>{t(names[provider])}</Button>)}
        </div>
      </div>
      <div className="translation-common-settings" role="group" aria-label={t('共用翻譯設定')}>
        <SelectField label={t('翻譯成')} value={target} disabled={locked} onChange={event => setTarget(event.target.value)}>
          <option value="zh-TW">{t('台灣繁體中文')}</option><option value="zh-CN">{t('簡體中文')}</option><option value="ja">{t('日文')}</option>
          <option value="en">{t('英文')}</option><option value="ko">{t('韓文')}</option>
        </SelectField>
        <SelectField label={t('套用方式')} value={mode} disabled={locked} onChange={event => setMode(event.target.value as TranslationMode)}>
          <option value="bilingual">{t('原文 (譯文)')}</option><option value="replace">{t('以譯文取代原文')}</option>
        </SelectField>
        {inlineCount > 0 && <label className="advance-label translation-inline-option">
          <input type="checkbox" checked={useInlineTranslations} disabled={locked}
            onChange={event => setUseInlineTranslations(event.target.checked)} />
          {t('將 {0} 行的行尾括號內容視為舊譯文', inlineCount)}
        </label>}
      </div>
      <div className="translation-tab-panel" id="translation-panel-local" role="tabpanel" aria-labelledby="translation-tab-local" hidden={tab !== 'local'}>
        <TranslationDialog lines={sourceLines} source={source} target={target} mode={mode}
          hasOldTranslation={hasOldTranslation} apply={apply} close={close} />
      </div>
      <div className="translation-tab-panel" id="translation-panel-gemini" role="tabpanel" aria-labelledby="translation-tab-gemini" hidden={tab !== 'gemini'}>
        {visited.has('gemini') && <GeminiDialog lines={sourceLines} source={source} target={target} mode={mode}
          hasOldTranslation={hasOldTranslation} getRevision={getRevision} commit={commit} close={close} />}
      </div>
    </Modal>
  </TranslationHost.Provider>;
}
