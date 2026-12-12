import { Download, Languages, LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecognitionDevice, TranslationLine, TranslationMode, TranslationModel, TranslationProfile, TranslationProgress, TranslationResult, TranslationStatus } from '../desktop';
import type { Line } from '../lib/lrc';
import { parseLine } from '../lib/lrc';
import { exportGemini, geminiRecords } from '../lib/gemini';
import { translationLines } from '../lib/translation';
import { TranslationFrame } from './TranslationFrame';

interface Props { lines: Line[]; apply(lines: Line[]): void; close(): void }
const megabytes = (size: number) => Math.ceil(size / 1024 / 1024);
const modelIds: TranslationModel[] = ['qwen-4b', 'qwen-8b', 'qwen-14b'];
const phaseLabels: Record<string, string> = {
  prepare: '準備中', download: '下載資產', verify: '校驗資產', extract: '安裝引擎', load: '載入模型',
  translate: '初譯', polish: '歌詞潤飾', review: '原文校對', done: '完成', cancel: '已取消', error: '作業失敗'
};
const duration = (milliseconds: number) => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60]
    .slice(seconds >= 3600 ? 0 : 1).map(value => String(value).padStart(2, '0')).join(':');
};

function TranslationMetrics({ progress, working, updateAge }: { progress: TranslationProgress; working: boolean; updateAge: number }) {
  const { generation, gpu } = progress;
  if (!gpu) return null;
  const rate = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${value.toFixed(1)} token/s`;
  const generationAge = (generation?.ageMs || 0) + (working ? updateAge : 0);
  const gpuAge = gpu.ageMs + (working ? updateAge : 0);
  const speedStale = working && generation?.active && generation.tokensPerSecond !== null && generationAge >= 10000;
  const gpuStale = working && gpuAge >= 6000;
  const speed = working ? generation?.tokensPerSecond : generation?.averageTokensPerSecond;
  const gpuMessage = gpu.status === 'cpu' ? 'CPU 模式，未使用 GPU 推論'
    : gpu.status === 'loading' ? '正在讀取本機顯卡…' : '無法取得，請確認 NVIDIA 驅動程式';
  return <div className="translation-metrics" aria-live="off">
    <div className="translation-metrics-heading"><strong>翻譯效能</strong><span>{working ? '速度每秒更新 · GPU 約每 2 秒讀取' : '作業統計 · GPU 為最後讀值'}</span></div>
    <div className="translation-metrics-body">
      <div className="translation-generation">
        <span>{working ? generation?.active ? '本次生成速度' : '最近生成速度' : '平均生成速度'}</span>
        <strong className="translation-metric-value">{speedStale ? '等待新讀值' : rate(speed)}</strong>
        {generation && <span>已生成 {generation.totalGeneratedTokens.toLocaleString('en-US')} tokens</span>}
        {working && generation?.averageTokensPerSecond !== null && generation?.averageTokensPerSecond !== undefined &&
          <span>作業平均 {rate(generation.averageTokensPerSecond)}</span>}
        {working && (speedStale ? <span>上次 {rate(speed)} · {duration(generationAge)} 前</span>
          : speed === null || speed === undefined ? <span>模型載入或處理提示詞中，等待生成</span> : null)}
      </div>
      <div className="translation-gpu-devices">
        {gpu.status === 'ok' ? gpu.devices.map(item => <div className="translation-gpu" key={item.index}>
          <div className="translation-gpu-name"><span>GPU {item.index} · {item.name}</span>
            <span>{working ? `${duration(gpuAge)} 前${gpuStale ? ' · 讀值過期' : ''}` : '最後讀值'}</span></div>
          <dl className={`translation-gpu-values${gpuStale ? ' is-stale' : ''}`}>
            <div><dt>GPU 使用率</dt><dd>{item.utilization === null ? '無法取得' : `${item.utilization.toFixed(0)}%`}</dd></div>
            <div><dt>顯存用量</dt><dd>{item.memoryUsedMiB === null || item.memoryTotalMiB === null ? '無法取得'
              : `${item.memoryUsedMiB.toLocaleString('en-US')} / ${item.memoryTotalMiB.toLocaleString('en-US')} MiB`}</dd></div>
          </dl>
        </div>) : <div className="translation-gpu-unavailable"><span>GPU 使用率／顯存用量</span><strong>{gpuMessage}</strong></div>}
      </div>
    </div>
    <p>速度採引擎實際生成 token 計算，不含載入與提示詞處理；GPU 數據為整張顯卡，包含其他程式。</p>
  </div>;
}

export function TranslationDialog({ lines, apply, close }: Props) {
  const [status, setStatus] = useState<TranslationStatus | null>(null);
  const [device, setDevice] = useState<RecognitionDevice>('gpu');
  const [model, setModel] = useState<TranslationModel>('qwen-4b');
  const [profile, setProfile] = useState<TranslationProfile>('lyrics');
  const [target, setTarget] = useState('zh-TW');
  const [mode, setMode] = useState<TranslationMode>('bilingual');
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [stage, setStage] = useState<'final' | 'draft' | 'polished'>('final');
  const [progress, setProgress] = useState<TranslationProgress | null>(null);
  const [working, setWorking] = useState(false);
  const [clock, setClock] = useState(0);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const jobId = useRef('');
  const mounted = useRef(false);
  const closing = useRef(false);
  const startedAt = useRef<number | null>(null);
  const receivedAt = useRef(0);
  const source = useMemo(() => lines.map(line => ({ id: line.id, parsed: parseLine(line.raw) }))
    .filter(line => line.parsed.kind !== 'meta' && line.parsed.text.trim()), [lines]);
  const previewLines = stage === 'final' ? result?.lines : result?.stages?.[stage];
  const preview = useMemo(() => previewLines ? translationLines(lines, previewLines, mode, target) : [], [lines, previewLines, mode, target]);
  const previewText = useMemo(() => exportGemini(preview), [preview]);
  const stageLabel = stage === 'draft' ? '初譯' : stage === 'polished' ? '潤飾' : '最終結果';
  const stageChanges = useMemo(() => {
    if (!result?.stages) return null;
    const changes = (before: TranslationLine[], after: TranslationLine[]) => {
      const previous = new Map(before.map(line => [line.id, line.translation]));
      return after.filter(line => previous.get(line.id) !== line.translation).length;
    };
    return { polish: changes(result.stages.draft, result.stages.polished), review: changes(result.stages.polished, result.lines) };
  }, [result]);
  const changed = Boolean(result && (previewText !== exportGemini(lines) ||
    JSON.stringify(geminiRecords(preview)) !== JSON.stringify(geminiRecords(lines))));
  const engine = status?.engines.find(item => item.id === device);
  const selectedModel = status?.models.find(item => item.id === model);
  const selectedProfile = status?.profiles.find(item => item.id === profile);
  const installed = Boolean(selectedModel?.installed && engine?.installed);
  const downloadSize = (selectedModel?.installed ? 0 : selectedModel?.size || 0) + (engine?.installed ? 0 : engine?.size || 0);
  const elapsedMs = startedAt.current === null ? 0 : Math.max(0, clock - startedAt.current);
  const updateAge = Math.max(0, clock - receivedAt.current);
  const stageElapsedMs = progress?.stageElapsedMs === undefined ? null : progress.stageElapsedMs + (working ? updateAge : 0);
  let activityMessage = '背景作業處理中';
  if (canceling) activityMessage = '正在停止作業…';
  else if (updateAge >= 10000) activityMessage = `已 ${duration(updateAge)} 未收到背景狀態更新`;
  else if (progress?.processRunning) {
    const processLabel = progress.stage === 'extract' ? '安裝程序' : '引擎程序';
    const detail = progress.hasOutput ? `距上次引擎輸出 ${duration((progress.outputIdleMs || 0) + updateAge)}`
      : progress.stage === 'extract' ? '等待安裝完成' : '等待模型輸出';
    activityMessage = `${processLabel}仍在執行 · ${detail}`;
  } else if (progress?.stage === 'done') activityMessage = '正在整理結果';

  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => setClock(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [working]);

  useEffect(() => {
    mounted.current = true;
    if (typeof window.desktop.translationStatus !== 'function' || typeof window.desktop.translateLyrics !== 'function' ||
        typeof window.desktop.onTranslationProgress !== 'function') {
      setError('翻譯桌面介面尚未載入，請先儲存並完整重開程式。');
      return () => { mounted.current = false; };
    }
    const unsubscribe = window.desktop.onTranslationProgress(value => {
      if (mounted.current && value.requestId === jobId.current) {
        receivedAt.current = performance.now();
        setClock(receivedAt.current);
        setProgress(value);
      }
    });
    void window.desktop.translationStatus().then(response => {
      if (!mounted.current) return;
      if (response.ok) {
        if (response.value.rulesSupported !== false || !response.value.stagesSupported || !response.value.liveProgressSupported || !response.value.sessionSupported || !response.value.metricsSupported ||
            !Array.isArray(response.value.models) || !modelIds.every(id => response.value.models.some(item => item.id === id)) ||
            !Array.isArray(response.value.profiles) || !response.value.profiles.length) {
          setError('翻譯桌面介面尚未更新，請先儲存並完整重開程式。');
          return;
        }
        setStatus(response.value);
      }
      else setError(response.error);
    }).catch(() => { if (mounted.current) setError('無法連接本機翻譯引擎，請完整重開程式。'); });
    return () => {
      mounted.current = false;
      unsubscribe();
      if (jobId.current) void window.desktop.cancelTranslation(jobId.current).catch(() => {});
    };
  }, []);

  const cancel = async (shouldClose = false) => {
    closing.current = shouldClose;
    if (!jobId.current) { if (shouldClose) close(); return; }
    setCanceling(true);
    try {
      const response = await window.desktop.cancelTranslation(jobId.current);
      if (!response.ok) throw new Error(response.error);
    } catch (cause) {
      if (mounted.current) {
        setError(cause instanceof Error ? cause.message : '無法取消翻譯，請稍後重試。');
        setCanceling(false);
        closing.current = false;
      }
    }
  };

  const perform = async (install: boolean, replace = false) => {
    if (jobId.current) return;
    const requestId = crypto.randomUUID();
    jobId.current = requestId;
    startedAt.current = performance.now();
    receivedAt.current = startedAt.current;
    setClock(startedAt.current);
    setWorking(true);
    setCanceling(false);
    setError('');
    setResult(null);
    setStage('final');
    setProgress({ requestId, stage: 'prepare', message: install ? '正在準備下載翻譯模型' : '正在準備歌詞翻譯', percent: null });
    try {
      if (install) {
        const response = await window.desktop.installTranslation({ requestId, device, model, replace });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        setStatus(response.value);
      } else {
        const response = await window.desktop.translateLyrics({ requestId, device, model, profile, target,
          lines: source.map(line => ({ id: line.id, text: line.parsed.text })) });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        const value = response.value;
        const originals = new Map(source.map(line => [line.id, line.parsed.text]));
        const validLines = (items: TranslationLine[]) => Array.isArray(items) && items.length === source.length && !items.some(line => !line ||
              !originals.has(line.id) || originals.get(line.id) !== line.text || typeof line.translation !== 'string' ||
              !line.translation.trim() || Array.from(line.translation).length > 2000 || /[\r\n\0]/.test(line.translation) ||
              /^\s*\[(?:\d+:|[a-zA-Z][\w-]*:)/.test(line.translation)) && new Set(items.map(line => line.id)).size === source.length;
        if (!value || value.target !== target || value.model !== model || value.profile !== profile || !validLines(value.lines) ||
            (value.stages && (!validLines(value.stages.draft) || !validLines(value.stages.polished)))) throw new Error('翻譯結果與原歌詞不符，未套用任何內容。');
        setResult(value);
      }
    } catch (cause) {
      if (!mounted.current) return;
      const message = cause instanceof Error ? cause.message : 'AI 翻譯失敗，請重試。';
      if (message === '已取消 AI 翻譯。') setProgress(previous => ({ ...previous, requestId, stage: 'cancel', message, percent: null }));
      else { setError(message); setProgress(previous => ({ ...previous, requestId, stage: 'error', message: '作業已停止，原歌詞仍保留。', percent: null })); }
    } finally {
      if (mounted.current && !closing.current) {
        try {
          const response = await window.desktop.translationStatus();
          if (mounted.current && response.ok) setStatus(response.value);
        } catch {}
      }
      jobId.current = '';
      if (mounted.current) {
        setClock(performance.now());
        setWorking(false);
        setCanceling(false);
        if (closing.current) close();
      }
    }
  };

  return (
    <TranslationFrame provider="qwen" busy={working || (!status && !error)} title="AI翻譯" description="翻譯完成後先預覽，再選擇同一行加入譯文或以譯文取代原文。" onClose={() => working ? void cancel(true) : close()}>
      <div className="recognition-audio"><Languages size={18} /><span>{source.length} 行歌詞</span><span className="recognition-local">本機離線翻譯</span></div>
      <div className="translation-layout">
      <aside className="translation-settings" aria-label="本地翻譯設定">
      <h3 className="translation-section-heading">翻譯設定</h3>
      <fieldset className="recognition-options" disabled={working || !status}>
        <label className="field-label translation-wide">翻譯模型<select value={model} onChange={event => { setModel(event.target.value as TranslationModel); setResult(null); setProgress(null); }}>
          {status ? status.models.filter(item => modelIds.includes(item.id)).map(item => <option value={item.id} key={item.id}>{item.label} · {megabytes(item.size)} MB{item.installed ? ' · 已下載' : ''}</option>)
            : <option value="qwen-4b">Qwen3 4B Instruct · Q4_K_M</option>}
        </select></label>
        <label className="field-label">翻譯成<select value={target} onChange={event => { setTarget(event.target.value); setResult(null); setProgress(null); }}>
          <option value="zh-TW">繁體中文</option><option value="zh-CN">簡體中文</option><option value="ja">日文</option><option value="en">英文</option><option value="ko">韓文</option>
        </select></label>
        <label className="field-label">套用方式<select value={mode} onChange={event => setMode(event.target.value as TranslationMode)}>
          <option value="bilingual">原文 (譯文)</option><option value="replace">以譯文取代原文</option>
        </select></label>
        <label className="field-label translation-wide">運算硬體<select value={device} onChange={event => { setDevice(event.target.value as RecognitionDevice); setResult(null); setProgress(null); }}>
          {(status?.engines || [{ id: 'gpu', label: 'NVIDIA GPU · CUDA 12.4' }]).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <label className="field-label translation-wide">翻譯流程<select value={profile} onChange={event => { setProfile(event.target.value as TranslationProfile); setResult(null); setProgress(null); }}>
          {(status?.profiles || [{ id: 'lyrics', label: '歌詞潤飾＋原文校對' }]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></label>
      </fieldset>
      {selectedProfile && <p className="dialog-note recognition-mode-note">{selectedProfile.description}</p>}
      {device === 'gpu' && selectedModel?.note && <p className="dialog-note recognition-mode-note">{selectedModel.note}</p>}
      {status && <div className="recognition-setup">
        <div><strong>{installed ? '翻譯模型與引擎已就緒' : `需下載約 ${megabytes(downloadSize)} MB`}</strong>
          <p>{selectedModel?.label} · 權重 {megabytes(selectedModel?.size || 0)} MB</p>
          <p>模型來源：{selectedModel?.source}；引擎：llama.cpp。安裝後可離線使用。</p>
        </div>
        <button className="button secondary" disabled={working} title={installed ? `重新下載約 ${megabytes((selectedModel?.size || 0) + (engine?.size || 0))} MB` : undefined}
          onClick={() => void perform(true, installed)}><Download size={16} />{installed ? '重新下載' : '下載模型與引擎'}</button>
      </div>}
      </aside>
      <section className="translation-work" aria-label="本地翻譯進度與結果">
      {!source.length && <p className="dialog-note">請先貼上或開啟歌詞。</p>}
      {progress && <div className="recognition-progress translation-progress">
        <div className="translation-progress-heading"><strong>{canceling ? '取消中' : phaseLabels[progress.stage] || progress.stage}</strong>
          <span className="translation-elapsed" role="timer" aria-live="off">已耗 {duration(elapsedMs)}</span></div>
        <div className="translation-progress-details"><span role="status" aria-live="polite">{progress.message}</span>
          {progress.percent !== null && <span className="translation-elapsed">已完成 {progress.percent}%</span>}</div>
        {working && <div className="translation-activity" aria-live="off"><LoaderCircle size={14} className="spin" aria-hidden="true" />
          <span>{activityMessage}</span>{stageElapsedMs !== null && progress.stage !== 'done' && <span className="translation-elapsed">本階段 {duration(stageElapsedMs)}</span>}</div>}
        {working && <progress max={100} value={progress.percent === null ? undefined : progress.percent} aria-label={progress.message} />}
        <TranslationMetrics progress={progress} working={working} updateAge={updateAge} />
      </div>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {result && <div className="recognition-result translation-result"><div><strong>翻譯預覽</strong><span>{result.lines.length} 行 · 尚未套用</span></div>
        {result.stages && <label className="field-label translation-stage">預覽版本<select value={stage} onChange={event => setStage(event.target.value as typeof stage)}>
          <option value="final">最終校對結果</option><option value="draft">初譯</option><option value="polished">潤飾結果</option>
        </select></label>}
        {stageChanges && <p className="dialog-note">潤飾調整 {stageChanges.polish} 行，校對調整 {stageChanges.review} 行；修改行數不代表品質提升。</p>}
        <textarea className="recognition-preview" aria-label="翻譯套用結果預覽" value={previewText} readOnly spellCheck={false} />
        <p className="dialog-note">將套用目前預覽的「{stageLabel}」。時間軸與歌曲資訊保留，套用後可用 Ctrl Z 復原。請先校對譯文。</p>
      </div>}
      {!result && source.length > 0 && <div className="translation-source">
        <div className="translation-section-title"><h3>來源歌詞</h3><span>{source.length} 行 · 全曲翻譯</span></div>
        <p className="dialog-note">在左側選擇模型與翻譯流程，取得結果後可在這裡校對。</p>
        <ol className="translation-source-list">{source.map(line => <li key={line.id}>
          <span>{line.parsed.stamps.map(stamp => stamp.raw).join(' ') || '未標記'}</span><p>{line.parsed.text}</p>
        </li>)}</ol>
      </div>}
      </section>
      </div>
      <div className="modal-actions translation-footer">
        <span className="translation-footer-note">{working ? '正在處理，完成後先校對' : result ? '校對後再套用，可使用復原還原' : '使用本機模型，歌詞不上傳'} </span>
        {working ? <button className="button secondary" disabled={canceling} onClick={() => void cancel()}>{canceling ? '正在取消…' : '取消作業'}</button>
          : <button className="button secondary" onClick={close}>關閉</button>}
        <button className="button secondary" disabled={working || !installed || !source.length} onClick={() => void perform(false)}>{working ? <LoaderCircle size={16} className="spin" /> : <Languages size={16} />}{result ? '重新翻譯' : '開始翻譯'}</button>
        {result && <button className="button primary" disabled={working || !changed} onClick={() => apply(preview)}>{mode === 'bilingual' ? '套用雙語歌詞' : '覆蓋為譯文'}</button>}
      </div>
    </TranslationFrame>
  );
}
