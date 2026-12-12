import { useCallback, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Line } from '../lib/lrc';
import type { TranslationProvider } from './TranslationFrame';
import { TranslationHost } from './TranslationFrame';
import { TranslationDialog } from './TranslationDialog';
import { GeminiDialog } from './GeminiDialog';
import { Modal } from './Modal';

interface Props {
  lines: Line[];
  getRevision(): number;
  commit(lines: Line[], revision: number): boolean;
  apply(lines: Line[]): void;
  close(): void;
}
type Tab = 'qwen' | 'gemini';
const providers: Tab[] = ['qwen', 'gemini'];
const names = { qwen: '本地翻譯', gemini: '線上翻譯' };

export function TranslationWorkspace({ lines, getRevision, commit, apply, close }: Props) {
  const [tab, setTab] = useState<Tab>('qwen');
  const [visited, setVisited] = useState(() => new Set<Tab>(['qwen']));
  const [busy, setBusy] = useState<Partial<Record<TranslationProvider, boolean>>>({ qwen: true, gemini: false });
  const handlers = useRef<Partial<Record<TranslationProvider, () => void>>>({});
  const register = useCallback((provider: TranslationProvider, handler: () => void) => {
    handlers.current[provider] = handler;
    return () => { if (handlers.current[provider] === handler) delete handlers.current[provider]; };
  }, []);
  const reportBusy = useCallback((provider: TranslationProvider, value: boolean) => {
    setBusy(previous => previous[provider] === value ? previous : { ...previous, [provider]: value });
  }, []);
  const host = useMemo(() => ({ register, reportBusy }), [register, reportBusy]);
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
    const next = event.key === 'Home' ? 'qwen' : event.key === 'End' ? 'gemini' : tab === 'qwen' ? 'gemini' : 'qwen';
    choose(next);
    document.getElementById(`translation-tab-${next}`)?.focus();
  };
  return <TranslationHost.Provider value={host}>
    <Modal className="translation-modal" title="AI翻譯" description="保留原時間軸，校對譯文後再套用。"
      onClose={() => (handlers.current[tab] ?? close)()}>
      <div className="translation-navigation">
        <div className="translation-tabs" role="tablist" aria-label="翻譯方式">
          {providers.map(provider => <button key={provider} id={`translation-tab-${provider}`} role="tab"
            aria-selected={tab === provider} aria-controls={`translation-panel-${provider}`} tabIndex={tab === provider ? 0 : -1}
            disabled={locked} title={locked ? '請先完成目前載入或翻譯作業，或取消作業後切換' : undefined}
            onClick={() => choose(provider)} onKeyDown={keyDown}>{names[provider]}</button>)}
        </div>
      </div>
      <div className="translation-tab-panel" id="translation-panel-qwen" role="tabpanel" aria-labelledby="translation-tab-qwen" hidden={tab !== 'qwen'}>
        <TranslationDialog lines={lines} apply={apply} close={close} />
      </div>
      <div className="translation-tab-panel" id="translation-panel-gemini" role="tabpanel" aria-labelledby="translation-tab-gemini" hidden={tab !== 'gemini'}>
        {visited.has('gemini') && <GeminiDialog lines={lines} getRevision={getRevision} commit={commit} close={close} />}
      </div>
    </Modal>
  </TranslationHost.Provider>;
}
