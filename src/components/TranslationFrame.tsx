import { desktopText, t } from '../i18n';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Languages } from 'lucide-react';
import type { TranslationMode } from '../desktop';
import { ModalActions } from './Modal';
import { AiInputSummary, Button, CancelOperationButton, DialogError, LyricsPreview, LyricsResult, ProgressBar } from './UiControls';

export type TranslationProvider = 'qwen' | 'gemini';
export interface TranslationSource { id: string; text: string; time: string }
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
  preview?: { count: number; text: string; note: string; details?: ReactNode; stale?: boolean };
  mode: TranslationMode;
  hasOldTranslation: boolean;
  busy: boolean;
  working: boolean;
  canceling: boolean;
  canTranslate: boolean;
  canApply: boolean;
  repeat: boolean;
  onClose(): void;
  onCancel(): void;
  onTranslate(): void;
  onDiscard(): void;
  onApply(): void;
}

export function TranslationFrame({ provider, source, service, settings, progress, error, preview, mode, hasOldTranslation,
  busy, working, canceling, canTranslate, canApply, repeat, onClose, onCancel, onTranslate, onDiscard, onApply }: Props) {
  const host = useContext(TranslationHost);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => host?.register(provider, () => close.current()), [host, provider]);
  useLayoutEffect(() => { host?.reportBusy(provider, busy); }, [host, provider, busy]);
  const providerName = provider === 'qwen' ? t('本地翻譯') : t('線上翻譯');
  const applyLabel = mode === 'replace' ? t('覆蓋為譯文') : hasOldTranslation ? t('取代舊譯文') : t('套用雙語歌詞');
  const applyNote = mode === 'replace' ? t('套用後會以譯文取代原文。') :
    hasOldTranslation ? t('新譯文會取代對應行的舊譯文，保留原文。') : t('譯文會加在原文後方。');

  return <div className="translation-page">
    <AiInputSummary icon={<Languages size={18} />} text={t('{0} 行歌詞', source.length)} service={service} />
    <div className="translation-layout">
      <aside className="translation-settings" aria-label={t('{0}設定', providerName)}>
        <h3 className="translation-section-heading">{t('翻譯設定')}</h3>
        {settings}
      </aside>
      <section className="translation-work" aria-label={t('{0}進度與結果', providerName)}>
        {progress}
        {error && <DialogError>{error}</DialogError>}
        {preview ? <LyricsResult className="translation-result" title={t('翻譯預覽')} summary={t('{0} 行 · 尚未套用', preview.count)}>
          {preview.details}
          {preview.stale ? <DialogError>{t('文件已變更，請重新翻譯。')}</DialogError>
            : <LyricsPreview label={t('翻譯套用前預覽')} value={preview.text} />}
          {!preview.stale && <p className="dialog-note">{applyNote}{preview.note}</p>}
        </LyricsResult> : source.length > 0 ? <div className="translation-source">
          <div className="translation-section-title"><h3>{t('來源歌詞')}</h3><span>{source.length} {t('行 · 全曲翻譯')}</span></div>
          <ol className="translation-source-list">{source.map(row => <li key={row.id}>
            <span>{row.time || t('未標記')}</span><p>{row.text}</p>
          </li>)}</ol>
        </div> : <p className="dialog-note">{t('請先貼上或開啟歌詞。')}</p>}
      </section>
    </div>
    <ModalActions className="translation-footer">
      {preview && <span className="translation-footer-note">{t('校對後再套用，可使用復原還原')}</span>}
      {working ? <CancelOperationButton canceling={canceling} onClick={onCancel} />
        : <Button variant="primary" disabled={!canTranslate} onClick={onTranslate}>
          <Languages size={16} />{repeat || preview || hasOldTranslation ? t('翻譯') : t('翻譯整首歌詞')}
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
