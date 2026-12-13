import { t } from '../i18n';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GeminiStatus, TranslationMode } from '../desktop';
import models from '../../electron/gemini-models.json';
import type { Line } from '../lib/lrc';
import { removeBlankLines } from '../lib/lrc';
import type { GeminiPreview } from '../lib/gemini';
import { applyGeminiPreview, captureGemini, exportGemini } from '../lib/gemini';
import { readGeminiKey, writeGeminiKey } from '../lib/gemini-key';
import { defaultGeminiPrompt, readGeminiPrompt, writeGeminiPrompt } from '../lib/gemini-prompt';
import { TranslationFrame, TranslationProgressCard } from './TranslationFrame';
import type { TranslationSource } from './TranslationFrame';
import { Button, SelectField } from './UiControls';

interface Props {
  lines: Line[];
  source: TranslationSource[];
  target: string;
  mode: TranslationMode;
  hasOldTranslation: boolean;
  getRevision(): number;
  commit(lines: Line[], revision: number): boolean;
  close(): void;
}

export function GeminiDialog({ lines, source, target, mode, hasOldTranslation, getRevision, commit, close }: Props) {
  const [status, setStatus] = useState<GeminiStatus | null>(null);
  const [model, setModel] = useState(models[0].id);
  const [savedKey, setSavedKey] = useState(() => {
    try { return readGeminiKey(window.localStorage); } catch { return ''; }
  });
  const [keyDraft, setKeyDraft] = useState(savedKey);
  const [keyNotice, setKeyNotice] = useState('');
  const [prompt, setPrompt] = useState(() => {
    try { return readGeminiPrompt(window.localStorage); } catch { return defaultGeminiPrompt; }
  });
  const [promptNotice, setPromptNotice] = useState('');
  const [savedPreview, setPreview] = useState<{ source: Line[]; value: GeminiPreview } | null>(null);
  const preview = savedPreview?.source === lines && savedPreview.value.target === target ? savedPreview.value : null;
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const latest = useRef(lines);
  const mounted = useRef(false);
  const active = useRef<{ id: string; controller: AbortController } | null>(null);
  const startedAt = useRef(0);
  const closeRequested = useRef(false);
  const keyChanged = keyDraft.trim() !== savedKey;
  const keyReady = Boolean(savedKey || status?.keyConfigured) && !keyChanged;

  useLayoutEffect(() => { latest.current = lines; }, [lines]);
  useEffect(() => {
    mounted.current = true;
    if (typeof window.desktop.geminiStatus !== 'function' || typeof window.desktop.translateGeminiSong !== 'function' ||
        typeof window.desktop.onGeminiProgress !== 'function' || typeof window.desktop.cancelGemini !== 'function') {
      setError(t('Gemini 桌面介面尚未載入，請儲存並完整重開程式。'));
      return () => { mounted.current = false; };
    }
    void window.desktop.geminiStatus().then(response => {
      if (!mounted.current) return;
      if (response.ok) {
        if (!response.value.singleRequestSupported || !response.value.browserKeySupported || !response.value.promptSupported || !response.value.modelSelectionSupported) setError(t('Gemini 桌面介面尚未更新，請儲存並完整重開程式。'));
        else setStatus(response.value);
      }
      else setError(response.error);
    }).catch(() => { if (mounted.current) setError(t('無法取得 Gemini 設定，請完整重開程式。')); });
    const unsubscribe = window.desktop.onGeminiProgress(value => {
      if (mounted.current && active.current?.id === value.requestId) setMessage(value.message);
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      if (active.current) {
        active.current.controller.abort();
        void window.desktop.cancelGemini(active.current.id).catch(() => {});
      }
    };
  }, []);
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => {
      setElapsed(performance.now() - startedAt.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [working]);

  const cancel = (shouldClose = false) => {
    if (!active.current) { if (shouldClose) close(); return; }
    closeRequested.current = shouldClose;
    setCanceling(true);
    active.current.controller.abort();
    void window.desktop.cancelGemini(active.current.id).catch(() => {});
  };
  const help = async (page: 'apikey' | 'projects') => {
    try {
      const response = await window.desktop.geminiHelp(page);
      if (!response.ok && mounted.current) setError(response.error);
    } catch { if (mounted.current) setError(t('無法開啟說明頁面，請在瀏覽器前往 aistudio.google.com。')); }
  };
  const saveKey = () => {
    try {
      const value = writeGeminiKey(window.localStorage, keyDraft);
      setSavedKey(value); setKeyDraft(value); setKeyNotice(t('已儲存在此應用程式的瀏覽器本地儲存。'));
      if (status) setError('');
    } catch { setKeyNotice(t('Key 儲存失敗。請確認格式正確，且瀏覽器本地儲存可寫入。')); }
  };
  const clearKey = () => {
    try {
      writeGeminiKey(window.localStorage, '');
      setSavedKey(''); setKeyDraft('');
      setKeyNotice(status?.keyConfigured ? t('已清除瀏覽器 Key；目前可使用 GEMINI_API_KEY 環境變數。') : t('已清除瀏覽器本地儲存的 Key。'));
      if (status) setError('');
    } catch { setKeyNotice(t('Key 清除失敗，請確認瀏覽器本地儲存可寫入。')); }
  };
  const savePrompt = (reset = false) => {
    const value = reset ? defaultGeminiPrompt : prompt;
    try {
      writeGeminiPrompt(window.localStorage, value);
      setPrompt(value); setPromptNotice(reset ? t('已還原並儲存預設翻譯規則。') : t('已儲存提示詞，下次開啟會自動讀取。'));
    } catch { setPromptNotice(t('提示詞儲存失敗，請確認長度不超過 20,000 字元，且本地儲存可寫入。')); }
  };
  const applyPreview = () => {
    if (!preview || working || active.current) return;
    try {
      const revision = getRevision();
      const next = removeBlankLines(applyGeminiPreview(latest.current, preview, revision, mode));
      if (!commit(next, revision)) throw new Error(t('文件狀態已變更，未套用預覽。請重新翻譯。'));
      close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('預覽套用失敗，原內容保留。')); }
  };
  const clearResult = useCallback(() => {
    setPreview(null); setAttempted(false); setMessage(''); setError(''); setElapsed(0);
  }, []);
  useEffect(() => { clearResult(); }, [target, clearResult]);
  const perform = async () => {
    if (active.current || !confirmed || !status?.singleRequestSupported || !keyReady) return;
    const sourceLines = latest.current;
    const captured = captureGemini(sourceLines);
    if (!captured.length) return;
    const revision = getRevision();
    const job = { id: crypto.randomUUID(), controller: new AbortController() };
    active.current = job;
    closeRequested.current = false;
    startedAt.current = performance.now();
    clearResult();
    setWorking(true); setCanceling(false); setAttempted(true);
    setMessage(t('正在翻譯並對齊 {0} 行原文', captured.length));
    try {
      const translated = await window.desktop.translateGeminiSong({
        requestId: job.id, model, target, prompt, ...(savedKey ? { apiKey: savedKey } : {}),
        items: captured.map(({ id, text }) => ({ id, text }))
      });
      if (!translated.ok) throw new Error(translated.error);
      if (!mounted.current) return;
      job.controller.signal.throwIfAborted();
      const pending: GeminiPreview = { rows: captured, results: translated.value, target, revision };
      applyGeminiPreview(latest.current, pending, getRevision());
      setPreview({ source: sourceLines, value: pending });
      setMessage(t('整首歌詞已對齊原時間軸，請校對後再套用。'));
    } catch (cause) {
      if (mounted.current) {
        const canceled = job.controller.signal.aborted;
        setError(canceled ? '' : cause instanceof Error ? cause.message : t('Gemini 翻譯失敗，本次未寫入。'));
        setMessage(canceled ? t('已取消本輪。') : t('本輪已停止。'));
      }
    } finally {
      const elapsedMs = performance.now() - startedAt.current;
      active.current = null;
      if (mounted.current) {
        setElapsed(elapsedMs);
        setWorking(false); setCanceling(false);
        if (closeRequested.current) close();
      }
    }
  };
  const enabled = Boolean(status?.singleRequestSupported && keyReady && confirmed && source.length);
  let previewLines: Line[] = [];
  let previewStale = false;
  if (preview) {
    try { previewLines = removeBlankLines(applyGeminiPreview(lines, preview, getRevision(), mode)); }
    catch { previewStale = true; }
  }

  const settings = <>
    <SelectField label={t('Gemini 模型')} value={model} disabled={working || !status?.modelSelectionSupported} onChange={event => {
      if (active.current) return;
      const next = event.target.value;
      clearResult();
      setModel(next); setStatus(previous => previous ? { ...previous, model: next } : previous);
    }}>{models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectField>
    {model === 'gemini-4-hydrogen' && <p className="dialog-note">{t('翻譯請求使用 Priority，Google 可能降為 Standard。失敗不自動重送，程式不會啟用計費。')}</p>}
    <label className="gemini-consent"><input type="checkbox" checked={confirmed} disabled={working} onChange={event => setConfirmed(event.target.checked)} />
      <span>{t('我確認使用未連結計費的 Free Tier 專案。程式無法從 Key 判定計費狀態；整首歌詞原文會傳給 Google，免費方案內容可能用於改善其產品。')}</span></label>
    <div className="translation-key-summary"><strong>{keyChanged ? t('Key 尚未儲存') : savedKey ? t('使用瀏覽器本地儲存的 Key') : status ? status.keyConfigured ? t('使用 GEMINI_API_KEY 環境變數') : t('尚未設定 Gemini API Key') : t('正在讀取設定…')}</strong>
      <Button variant="text" disabled={working} onClick={() => void help('apikey')}>{t('建立 API Key')}</Button></div>
    <div className="gemini-key">
      <label className="field-label">Gemini API Key<input type="password" value={keyDraft} disabled={working} maxLength={1024}
        autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={t('貼上你的 API Key')}
        onChange={event => { setKeyDraft(event.target.value); setKeyNotice(''); }} /></label>
      <Button variant="secondary" disabled={working || !keyDraft.trim() || !keyChanged} onClick={saveKey}>{t('儲存 Key')}</Button>
      <Button variant="secondary" disabled={working || (!savedKey && !keyDraft)} onClick={clearKey}>{t('清除 Key')}</Button>
    </div>
    {keyNotice && <p className="dialog-note" role="status">{keyNotice}</p>}
    <details className="translation-help"><summary>{t('服務與 Key 說明')}</summary>
      <p className="dialog-note">{t('切換模型會清除本頁舊結果，已儲存的提示詞會保留。免費額度及可用性依 Google 專案而定。')}</p>
      <p className="dialog-note">{t('整首歌詞一次送出，Gemini 會直接回傳對應各行的譯文。失敗不會自動重跑。')}</p>
      <p className="dialog-note">{t('輸入自己的 Free Tier Key 並儲存，下次開啟會自動讀取。localStorage 未加密，僅適合在自己的電腦使用；Key 不寫入歌詞或編輯設定檔。')}</p>
      <Button variant="text" disabled={working} onClick={() => void help('projects')}>{t('查看免費專案與額度')}</Button>
    </details>
    <details className="gemini-prompt"><summary>{t('翻譯提示詞 · 可編輯')}</summary>
      <p className="dialog-note">{t('提示詞用於全曲翻譯，修改後從下一輪生效。程式會在產生預覽前移除譯文標點。')}</p>
      <label className="field-label">{t('給 Gemini 的翻譯規則')}<textarea value={prompt} disabled={working} rows={10} maxLength={20000} spellCheck={false}
        onChange={event => { setPrompt(event.target.value); setPromptNotice(''); }} /></label>
      <div className="gemini-prompt-actions"><Button variant="secondary" disabled={working} onClick={() => savePrompt()}>{t('儲存提示詞')}</Button>
        <Button variant="secondary" disabled={working} onClick={() => savePrompt(true)}>{t('還原預設規則')}</Button><span>{prompt.length.toLocaleString()} / 20,000</span></div>
      {promptNotice && <p className="dialog-note" role="status">{promptNotice}</p>}
    </details>
  </>;
  const progressCard = attempted && (!savedPreview || preview) && <TranslationProgressCard
    title={working ? canceling ? t('取消中') : t('全曲翻譯與對齊') : preview ? t('已完成') : t('已停止')}
    elapsed={elapsed} message={message} working={working} />;

  return <TranslationFrame provider="gemini" source={source} service={t('{0} · 線上翻譯', models.find(item => item.id === model)?.label)}
    settings={settings} progress={progressCard} error={error}
    preview={preview ? { count: preview.results.length, text: exportGemini(previewLines), stale: previewStale, note: t('套用時去除無時間戳的空行。') } : undefined}
    mode={mode} hasOldTranslation={hasOldTranslation} busy={working || (!status && !error)} working={working} canceling={canceling}
    canTranslate={enabled} canApply={!previewStale} repeat={attempted}
    onClose={() => cancel(true)} onCancel={() => cancel()} onTranslate={() => void perform()} onDiscard={clearResult} onApply={applyPreview} />;
}
