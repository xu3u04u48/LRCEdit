import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Languages, LoaderCircle } from 'lucide-react';
import type { GeminiSong, GeminiStatus, TranslationMode } from '../desktop';
import models from '../../electron/gemini-models.json';
import type { Line } from '../lib/lrc';
import { parseLine } from '../lib/lrc';
import type { GeminiSnapshot, GeminiPreview } from '../lib/gemini';
import { applyGeminiPreview, captureGemini, exportGemini } from '../lib/gemini';
import { readGeminiKey, writeGeminiKey } from '../lib/gemini-key';
import { defaultGeminiPrompt, readGeminiPrompt, writeGeminiPrompt } from '../lib/gemini-prompt';
import { TranslationFrame } from './TranslationFrame';
import { GeminiSongPreview } from './GeminiSongPreview';

interface Props {
  lines: Line[];
  getRevision(): number;
  commit(lines: Line[], revision: number): boolean;
  close(): void;
}
const duration = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export function GeminiDialog({ lines, getRevision, commit, close }: Props) {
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
  const [preview, setPreview] = useState<GeminiPreview | null>(null);
  const [target, setTarget] = useState('zh-TW');
  const [mode, setMode] = useState<TranslationMode>('bilingual');
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [song, setSong] = useState<{ data: GeminiSong; rows: GeminiSnapshot[] } | null>(null);
  const [phase, setPhase] = useState<0 | 1 | 2>(0);
  const latest = useRef(lines);
  const mounted = useRef(false);
  const active = useRef<{ id: string; controller: AbortController } | null>(null);
  const startedAt = useRef(0);
  const closeRequested = useRef(false);
  const source = useMemo(() => captureGemini(lines).map(row => ({
    id: row.lineId, time: parseLine(row.raw).stamps.map(stamp => stamp.raw).join(' '), text: row.text
  })), [lines]);
  const keyChanged = keyDraft.trim() !== savedKey;
  const keyReady = Boolean(savedKey || status?.keyConfigured) && !keyChanged;

  useLayoutEffect(() => { latest.current = lines; }, [lines]);
  useEffect(() => {
    mounted.current = true;
    if (typeof window.desktop.geminiStatus !== 'function' || typeof window.desktop.startGeminiSong !== 'function' ||
        typeof window.desktop.alignGeminiSong !== 'function' || typeof window.desktop.stopGeminiSong !== 'function' ||
        typeof window.desktop.onGeminiProgress !== 'function' || typeof window.desktop.cancelGemini !== 'function') {
      setError('Gemini 桌面介面尚未載入，請儲存並完整重開程式。');
      return () => { mounted.current = false; };
    }
    void window.desktop.geminiStatus().then(response => {
      if (!mounted.current) return;
      if (response.ok) {
        if (!response.value.songTranslationSupported || !response.value.browserKeySupported || !response.value.promptSupported || !response.value.modelSelectionSupported) setError('Gemini 桌面介面尚未更新，請儲存並完整重開程式。');
        else setStatus(response.value);
      }
      else setError(response.error);
    }).catch(() => { if (mounted.current) setError('無法取得 Gemini 設定，請完整重開程式。'); });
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
    } catch { if (mounted.current) setError('無法開啟說明頁面，請在瀏覽器前往 aistudio.google.com。'); }
  };
  const saveKey = () => {
    try {
      const value = writeGeminiKey(window.localStorage, keyDraft);
      setSavedKey(value); setKeyDraft(value); setKeyNotice('已儲存在此應用程式的瀏覽器本地儲存。');
      if (status) setError('');
    } catch { setKeyNotice('Key 儲存失敗。請確認格式正確，且瀏覽器本地儲存可寫入。'); }
  };
  const clearKey = () => {
    try {
      writeGeminiKey(window.localStorage, '');
      setSavedKey(''); setKeyDraft('');
      setKeyNotice(status?.keyConfigured ? '已清除瀏覽器 Key；目前可使用 GEMINI_API_KEY 環境變數。' : '已清除瀏覽器本地儲存的 Key。');
      if (status) setError('');
    } catch { setKeyNotice('Key 清除失敗，請確認瀏覽器本地儲存可寫入。'); }
  };
  const savePrompt = (reset = false) => {
    const value = reset ? defaultGeminiPrompt : prompt;
    try {
      writeGeminiPrompt(window.localStorage, value);
      setPrompt(value); setPromptNotice(reset ? '已還原並儲存預設翻譯規則。' : '已儲存提示詞，下次開啟會自動讀取。');
    } catch { setPromptNotice('提示詞儲存失敗，請確認長度不超過 20,000 字元，且本地儲存可寫入。'); }
  };
  const applyPreview = () => {
    if (!preview || working || active.current) return;
    try {
      const revision = getRevision();
      const next = applyGeminiPreview(latest.current, preview, revision, mode);
      if (!commit(next, revision)) throw new Error('文件狀態已變更，未套用預覽。請重新翻譯。');
      close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '預覽套用失敗，原內容保留。'); }
  };
  const clearResult = () => {
    setSong(null); setPreview(null); setPhase(0); setMessage(''); setError(''); setElapsed(0);
  };
  const perform = async () => {
    if (active.current || !confirmed || !status?.songTranslationSupported || !keyReady) return;
    const captured = captureGemini(latest.current);
    if (!captured.length) return;
    const revision = getRevision();
    const job = { id: crypto.randomUUID(), controller: new AbortController() };
    active.current = job;
    closeRequested.current = false;
    startedAt.current = performance.now();
    clearResult();
    setWorking(true); setCanceling(false); setPhase(1);
    setMessage(`正在一次翻譯 ${captured.length} 行原文。`);
    let sessionId: string | undefined;
    try {
      const settings = { requestId: job.id, model, ...(savedKey ? { apiKey: savedKey } : {}) };
      const translated = await window.desktop.startGeminiSong({ ...settings, target, prompt, items: captured.map(({ id, text }) => ({ id, text })) });
      if (!translated.ok) throw new Error(translated.error);
      sessionId = translated.value.id;
      if (!mounted.current) return;
      job.controller.signal.throwIfAborted();
      setSong({ data: translated.value, rows: captured });
      if (getRevision() !== revision || captured.some(row => {
        const line = latest.current[row.index];
        return !line || line.id !== row.lineId || line.raw !== row.raw || line.ending !== row.ending ||
          JSON.stringify(line.translation) !== JSON.stringify(row.previous);
      })) throw new Error('歌詞、時間軸、譯文或文件已變更。請重新翻譯目前的歌詞。');

      setPhase(2);
      setMessage('整句譯文已保存，正在對齊原時間軸。');
      const aligned = await window.desktop.alignGeminiSong({ ...settings, sessionId, confirmed: true });
      if (!aligned.ok) throw new Error(aligned.error);
      if (!mounted.current) return;
      job.controller.signal.throwIfAborted();
      const pending: GeminiPreview = { rows: captured, results: aligned.value.aligned, target: aligned.value.target, revision, verbatim: true };
      applyGeminiPreview(latest.current, pending, getRevision());
      setPreview(pending);
      setMessage('整首歌詞已對齊原時間軸，請校對後再套用。');
    } catch (cause) {
      if (mounted.current) {
        const canceled = job.controller.signal.aborted;
        setError(canceled ? '' : cause instanceof Error ? cause.message : 'Gemini 翻譯失敗，本次未寫入。');
        setMessage(canceled ? '已取消本輪。' : '本輪已停止。');
      }
    } finally {
      const elapsedMs = performance.now() - startedAt.current;
      if (sessionId) await window.desktop.stopGeminiSong(sessionId).catch(() => {});
      active.current = null;
      if (mounted.current) {
        setElapsed(elapsedMs);
        setWorking(false); setCanceling(false);
        if (closeRequested.current) close();
      }
    }
  };
  const enabled = Boolean(status?.songTranslationSupported && keyReady && confirmed && source.length);
  let previewLines: Line[] = [];
  let previewStale = false;
  if (preview) {
    try { previewLines = applyGeminiPreview(lines, preview, getRevision(), mode); }
    catch { previewStale = true; }
  }

  return <TranslationFrame provider="gemini" busy={working || (!status && !error)} title="AI翻譯 · Gemini" description="翻譯整首歌詞並對齊原時間軸，校對後再套用。" onClose={() => cancel(true)}>
    <div className="recognition-audio"><Languages size={18} /><span>{source.length} 行歌詞</span><span className="recognition-local">{models.find(item => item.id === model)?.label} · 線上翻譯</span></div>
    <div className="translation-layout">
    <aside className="translation-settings" aria-label="Gemini 翻譯設定">
    <h3 className="translation-section-heading">翻譯設定</h3>
    <label className="field-label">Gemini 模型<select value={model} disabled={working || !status?.modelSelectionSupported} onChange={event => {
      if (active.current) return;
      const next = event.target.value;
      clearResult();
      setModel(next); setStatus(previous => previous ? { ...previous, model: next } : previous);
    }}>{models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    {model === 'gemini-4-hydrogen' && <p className="dialog-note">正式兩階段翻譯要求 Priority；Google 可能降為 Standard。失敗不自動重送，程式不會啟用計費。</p>}
    <fieldset className="gemini-options" disabled={working}>
      <label className="field-label">翻譯成<select value={target} onChange={event => { setTarget(event.target.value); clearResult(); }}>
        <option value="zh-TW">台灣繁體中文</option><option value="zh-CN">簡體中文</option><option value="ja">日文</option><option value="en">英文</option><option value="ko">韓文</option>
      </select></label>
      <label className="field-label">套用方式<select value={mode} onChange={event => setMode(event.target.value as TranslationMode)}>
        <option value="bilingual">原文 (譯文)</option><option value="replace">以譯文取代原文</option>
      </select></label>
      <label className="gemini-consent"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>我確認使用未連結計費的 Free Tier 專案。程式無法從 Key 判定計費狀態；整首歌詞原文會傳給 Google，免費方案內容可能用於改善其產品。</span></label>
    </fieldset>
    <div className="translation-key-summary"><strong>{keyChanged ? 'Key 尚未儲存' : savedKey ? '使用瀏覽器本地儲存的 Key' : status ? status.keyConfigured ? '使用 GEMINI_API_KEY 環境變數' : '尚未設定 Gemini API Key' : '正在讀取設定…'}</strong>
      <button className="text-button" disabled={working} onClick={() => void help('apikey')}>建立 API Key</button></div>
    <div className="gemini-key">
      <label className="field-label">Gemini API Key<input type="password" value={keyDraft} disabled={working} maxLength={1024}
        autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="貼上你的 API Key"
        onChange={event => { setKeyDraft(event.target.value); setKeyNotice(''); }} /></label>
      <button className="button secondary" disabled={working || !keyDraft.trim() || !keyChanged} onClick={saveKey}>儲存 Key</button>
      <button className="button secondary" disabled={working || (!savedKey && !keyDraft)} onClick={clearKey}>清除 Key</button>
    </div>
    {keyNotice && <p className="dialog-note" role="status">{keyNotice}</p>}
    <details className="translation-help"><summary>服務與 Key 說明</summary>
      <p className="dialog-note">切換模型會清除本頁舊結果，已儲存的提示詞會保留。免費額度及可用性依 Google 專案而定。</p>
      <p className="dialog-note">每輪最多兩次請求，先翻譯整首，再以保存的整句譯文對齊原行。失敗不會自動重跑。</p>
      <p className="dialog-note">輸入自己的 Free Tier Key 並儲存，下次開啟會自動讀取。localStorage 未加密，僅適合在自己的電腦使用；Key 不寫入歌詞或編輯設定檔。</p>
      <button className="text-button" disabled={working} onClick={() => void help('projects')}>查看免費專案與額度</button>
    </details>
    <details className="gemini-prompt"><summary>翻譯提示詞 · 可編輯</summary>
      <p className="dialog-note">提示詞用於整句翻譯，修改後從下一輪生效。譯文保存前會移除標點，對齊時沿用同一份譯文。</p>
      <label className="field-label">給 Gemini 的翻譯規則<textarea value={prompt} disabled={working} rows={10} maxLength={20000} spellCheck={false}
        onChange={event => { setPrompt(event.target.value); setPromptNotice(''); }} /></label>
      <div className="gemini-prompt-actions"><button className="button secondary" disabled={working} onClick={() => savePrompt()}>儲存提示詞</button>
        <button className="button secondary" disabled={working} onClick={() => savePrompt(true)}>還原預設規則</button><span>{prompt.length.toLocaleString()} / 20,000</span></div>
      {promptNotice && <p className="dialog-note" role="status">{promptNotice}</p>}
    </details>
    </aside>
    <section className="translation-work" aria-label="線上翻譯進度與結果">
    {phase > 0 && <div className="recognition-progress translation-progress">
      <div className="translation-progress-heading"><strong>{working ? canceling ? '取消中' : phase === 1 ? '第 1 階段 · 整句翻譯' : '第 2 階段 · 時間軸對齊' : preview ? '已完成' : '已停止'}</strong>
        <span className="translation-elapsed" role="timer" aria-live="off">已耗 {duration(elapsed)}</span></div>
      <div className="translation-progress-details"><span role="status">{message}</span><span className="translation-elapsed">{phase} / 2 次請求</span></div>
      {working && <progress max={2} aria-label={phase === 1 ? '整句翻譯中' : '時間軸對齊中'} />}
    </div>}
    {error && <p className="dialog-error" role="alert">{error}</p>}
    {preview && <div className="recognition-result translation-result"><div><strong>翻譯預覽</strong><span>{preview.results.length} 行 · 尚未套用</span></div>
      {previewStale ? <p className="dialog-error" role="alert">文件已變更，這份預覽不能套用，請重新翻譯。</p>
        : <textarea className="recognition-preview" aria-label="Gemini 歌詞套用前預覽" value={exportGemini(previewLines)} readOnly spellCheck={false} />}
      <p className="dialog-note">{mode === 'replace' ? '套用後會以譯文取代原文。' : '套用後會在原文後加入括號譯文。'}時間軸與行序保留，可用 Ctrl Z 復原。</p>
    </div>}
    {song && !working && <GeminiSongPreview song={song.data} rows={song.rows} />}
    {!source.length && <p className="dialog-note">請先貼上或開啟歌詞。</p>}
    {!preview && source.length > 0 && <div className="translation-source">
      <div className="translation-section-title"><h3>來源歌詞</h3><span>{source.length} 行 · 全曲翻譯</span></div>
      {phase === 0 && <p className="dialog-note">翻譯完成後會自動對齊原時間軸，結果可在這裡校對。</p>}
      <ol className="translation-source-list">{source.map(row => <li key={row.id}>
        <span>{row.time || '未標記'}</span><p>{row.text}</p>
      </li>)}</ol>
    </div>}
    </section>
    </div>
    <div className="modal-actions translation-footer">
      <span className="translation-footer-note">{working ? '正在處理，完成後先校對' : preview ? '校對後再套用，可使用復原還原' : '使用 Gemini 翻譯整首歌詞'}</span>
      {working ? <button className="button secondary" disabled={canceling} onClick={() => cancel()}>{canceling ? '正在取消…' : '取消作業'}</button>
        : <button className="button secondary" onClick={close}>關閉</button>}
      <button className={`button ${preview ? 'secondary' : 'primary'}`} disabled={working || !enabled} onClick={() => void perform()}>
        {working ? <LoaderCircle size={16} className="spin" /> : <Languages size={16} />}{phase > 0 && !working ? '重新翻譯整首' : '翻譯整首歌詞'}</button>
      {preview && <button className="button secondary" disabled={working} onClick={() => { setPreview(null); setPhase(0); setMessage(''); }}>放棄預覽</button>}
      {preview && <button className="button primary" disabled={working || previewStale} onClick={applyPreview}>
        {mode === 'replace' ? '覆蓋為譯文' : '套用雙語歌詞'}
      </button>}
    </div>
  </TranslationFrame>;
}
