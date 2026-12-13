import { desktopText, t } from '../i18n';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Languages } from 'lucide-react';
import type { TranslationMode } from '../desktop';
import { activeTranslation } from '../lib/gemini';
import { parseLine } from '../lib/lrc';
import type { Line } from '../lib/lrc';
import { ModalActions } from './Modal';
import { AiInputSummary, Button, CancelOperationButton, DialogError, ProgressBar } from './UiControls';

export type TranslationProvider = 'local' | 'gemini';
interface LyricsRow { id: string; text: string; time: string | null }
export interface TranslationSource extends LyricsRow { time: string; breakBefore?: boolean }
export const TranslationHost = createContext<{
  register(provider: TranslationProvider, close: () => void): () => void;
  reportBusy(provider: TranslationProvider, busy: boolean): void;
} | null>(null);

interface Props {
  provider: TranslationProvider;
  source: TranslationSource[];
  service: string;
  settings: ReactNode;
  progress: ReactNode;
  error: string;
  preview?: { count: number; lines: Line[]; note: string; stale?: boolean };
  mode: TranslationMode;
  hasOldTranslation: boolean;
  busy: boolean;
  working: boolean;
  canceling: boolean;
  canTranslate: boolean;
  canApply: boolean;
  onClose(): void;
  onCancel(): void;
  onTranslate(): void;
  onDiscard(): void;
  onApply(): void;
}

function TranslationLyrics({ title, summary, rows, children }: {
  title: string; summary: string; rows?: readonly LyricsRow[]; children?: ReactNode;
}) {
  return <div className="translation-lyrics">
    <div className="translation-section-title"><h3>{title}</h3><span>{summary}</span></div>
    {rows && <ol className="translation-lyrics-list" aria-label={title}>{rows.map(row => <li key={row.id}>
      <span>{row.time === '' ? t('未標記') : row.time}</span><p>{row.text}</p>
    </li>)}</ol>}
    {children}
  </div>;
}

export function TranslationFrame({ provider, source, service, settings, progress, error, preview, mode, hasOldTranslation,
  busy, working, canceling, canTranslate, canApply, onClose, onCancel, onTranslate, onDiscard, onApply }: Props) {
  const host = useContext(TranslationHost);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => host?.register(provider, () => close.current()), [host, provider]);
  useLayoutEffect(() => { host?.reportBusy(provider, busy); }, [host, provider, busy]);
  const providerName = provider === 'local' ? t('本地翻譯') : t('線上翻譯');
  const applyLabel = mode === 'replace' ? t('覆蓋為譯文') : hasOldTranslation ? t('取代舊譯文') : t('套用雙語歌詞');
  const applyNote = mode === 'replace' ? t('套用後會以譯文取代原文。') :
    hasOldTranslation ? t('新譯文會取代對應行的舊譯文，保留原文。') : t('譯文會加在原文後方。');
  const previewRows = preview && !preview.stale ? preview.lines.map(line => {
    const parsed = parseLine(line.raw);
    const translation = activeTranslation(line, parsed);
    const time = parsed.stamps.map(stamp => stamp.raw).join(' ');
    return { id: line.id, time: time || (parsed.kind === 'meta' || !parsed.text.trim() ? null : ''),
      text: translation ? `${parsed.text} (${translation.text})` : parsed.text };
  }) : undefined;

  return <div className="translation-page">
    <AiInputSummary icon={<Languages size={18} />} text={t('{0} 行歌詞', source.length)} service={service} />
    <div className="translation-layout">
      <aside className="translation-settings" aria-label={t('{0}設定', providerName)}>
        <h3 className="translation-section-heading">{t('翻譯設定')}</h3>
        {settings}
      </aside>
      <section className="translation-work" aria-label={t('{0}進度與結果', providerName)}>
        <p className="dialog-note translation-guide">{t('保留原時間軸，校對譯文後再套用。')}</p>
        {progress}
        {error && <DialogError>{error}</DialogError>}
        {preview ? <TranslationLyrics title={t('翻譯預覽')} summary={t('{0} 行 · 尚未套用', preview.count)} rows={previewRows}>
          {preview.stale ? <DialogError>{t('文件已變更，請重新翻譯。')}</DialogError>
            : <p className="dialog-note">{applyNote}{preview.note}</p>}
        </TranslationLyrics> : source.length > 0
          ? <TranslationLyrics title={t('來源歌詞')} summary={`${source.length} ${t('行 · 全曲翻譯')}`} rows={source} />
          : <p className="dialog-note">{t('請先貼上或開啟歌詞。')}</p>}
      </section>
    </div>
    <ModalActions className="translation-footer">
      {preview && <span className="translation-footer-note">{t('校對後再套用，可使用復原還原')}</span>}
      {working ? <CancelOperationButton canceling={canceling} onClick={onCancel} />
        : <Button variant="primary" disabled={!canTranslate} onClick={onTranslate}>
          <Languages size={16} />{t('翻譯')}
        </Button>}
      {preview && !working && <>
        <Button variant="secondary" onClick={onDiscard}>{t('放棄預覽')}</Button>
        <Button variant="primary" disabled={!canApply || preview.stale} onClick={onApply}>{applyLabel}</Button>
      </>}
    </ModalActions>
  </div>;
}

export function translationDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60]
    .slice(seconds >= 3600 ? 0 : 1).map(value => String(value).padStart(2, '0')).join(':');
}

export function TranslationProgressCard({ title, elapsed, message, percent, working, children }: {
  title: string; elapsed: number; message: string; percent?: number | null; working: boolean; children?: ReactNode;
}) {
  return <div className="recognition-progress translation-progress">
    <div className="translation-progress-heading"><strong>{title}</strong>
      <span className="translation-elapsed" role="timer" aria-live="off">{t('已耗')} {translationDuration(elapsed)}</span></div>
    <div className="translation-progress-details"><span role="status">{desktopText(message)}</span>
      {percent != null && <span className="translation-elapsed">{t('已完成')} {percent}%</span>}</div>
    {working && <ProgressBar percent={percent} label={t('作業進度')} />}
    {children}
  </div>;
}
