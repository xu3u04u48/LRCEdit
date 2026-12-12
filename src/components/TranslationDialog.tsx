import { LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecognitionDevice, TranslationLine, TranslationMode, TranslationModel, TranslationProfile, TranslationProgress, TranslationResult, TranslationStatus } from '../desktop';
import type { Line } from '../lib/lrc';
import { exportGemini, geminiRecords } from '../lib/gemini';
import { translationLines } from '../lib/translation';
import { TranslationFrame, TranslationProgressCard, translationDuration as duration } from './TranslationFrame';
import type { TranslationSource } from './TranslationFrame';
import { SelectField } from './UiControls';
import { DeviceSelect, megabytes, ModelSelect, ModelSetup } from './ModelControls';

interface Props {
  lines: Line[]; source: TranslationSource[]; target: string; mode: TranslationMode; hasOldTranslation: boolean;
  apply(lines: Line[]): void;
  close(): void;
}
const modelIds: TranslationModel[] = ['qwen-4b', 'qwen-8b', 'qwen-14b'];
const phaseLabels: Record<string, string> = {
  prepare: '準備中', download: '下載資產', verify: '校驗資產', extract: '安裝引擎', load: '載入模型',
  translate: '初譯', polish: '歌詞潤飾', review: '原文校對', done: '完成', cancel: '已取消', error: '作業失敗'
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

export function TranslationDialog({ lines, source, target, mode, hasOldTranslation, apply, close }: Props) {
  const [status, setStatus] = useState<TranslationStatus | null>(null);
  const [device, setDevice] = useState<RecognitionDevice>('gpu');
  const [model, setModel] = useState<TranslationModel>('qwen-4b');
  const [profile, setProfile] = useState<TranslationProfile>('lyrics');
  const [savedResult, setResult] = useState<{ source: Line[]; value: TranslationResult } | null>(null);
  const result = savedResult?.source === lines && savedResult.value.target === target ? savedResult.value : null;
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

  useEffect(() => { setResult(null); setProgress(null); }, [target]);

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
          lines: source.map(({ id, text }) => ({ id, text })) });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        const value = response.value;
        const originals = new Map(source.map(line => [line.id, line.text]));
        const validLines = (items: TranslationLine[]) => Array.isArray(items) && items.length === source.length && !items.some(line => !line ||
              !originals.has(line.id) || originals.get(line.id) !== line.text || typeof line.translation !== 'string' ||
              !line.translation.trim() || Array.from(line.translation).length > 2000 || /[\r\n\0]/.test(line.translation) ||
              /^\s*\[(?:\d+:|[a-zA-Z][\w-]*:)/.test(line.translation)) && new Set(items.map(line => line.id)).size === source.length;
        if (!value || value.target !== target || value.model !== model || value.profile !== profile || !validLines(value.lines) ||
            (value.stages && (!validLines(value.stages.draft) || !validLines(value.stages.polished)))) throw new Error('翻譯結果與原歌詞不符，未套用任何內容。');
        setResult({ source: lines, value });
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

  const settings = <>
      <fieldset className="recognition-options" disabled={working || !status}>
        <ModelSelect label="翻譯模型" labelClassName="translation-wide" value={model}
          options={status?.models.filter(item => modelIds.includes(item.id))} fallback={{ id: 'qwen-4b', label: 'Qwen3 4B Instruct · Q4_K_M' }}
          onChange={value => { setModel(value as TranslationModel); setResult(null); setProgress(null); }} />
        <DeviceSelect labelClassName="translation-wide" value={device} options={status?.engines} fallback="NVIDIA GPU · CUDA 12.4"
          onChange={value => { setDevice(value); setResult(null); setProgress(null); }} />
        <SelectField label="翻譯流程" labelClassName="translation-wide" value={profile}
          onChange={event => { setProfile(event.target.value as TranslationProfile); setResult(null); setProgress(null); }}>
          {(status?.profiles || [{ id: 'lyrics', label: '歌詞潤飾＋原文校對' }]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </SelectField>
      </fieldset>
      {selectedProfile && <p className="dialog-note recognition-mode-note">{selectedProfile.description}</p>}
      {device === 'gpu' && selectedModel?.note && <p className="dialog-note recognition-mode-note">{selectedModel.note}</p>}
      {status && <ModelSetup working={working} installed={installed} size={(selectedModel?.size || 0) + (engine?.size || 0)}
        title={installed ? '翻譯模型與引擎已就緒' : `需下載約 ${megabytes(downloadSize)} MB`} onClick={() => void perform(true, installed)}>
        <p>{selectedModel?.label} · 權重 {megabytes(selectedModel?.size || 0)} MB</p>
        <p>模型來源：{selectedModel?.source}；引擎：llama.cpp。安裝後可離線使用。</p>
      </ModelSetup>}
  </>;
  const progressCard = progress && (!savedResult || result) && <TranslationProgressCard
    title={canceling ? '取消中' : phaseLabels[progress.stage] || progress.stage} elapsed={elapsedMs}
    message={progress.message} percent={progress.percent} working={working}>
    {working && <div className="translation-activity" aria-live="off"><LoaderCircle size={14} className="spin" aria-hidden="true" />
      <span>{activityMessage}</span>{stageElapsedMs !== null && progress.stage !== 'done' && <span className="translation-elapsed">本階段 {duration(stageElapsedMs)}</span>}</div>}
    <TranslationMetrics progress={progress} working={working} updateAge={updateAge} />
  </TranslationProgressCard>;
  const details = result?.stages && <>
    <SelectField label="預覽版本" labelClassName="translation-stage" value={stage} onChange={event => setStage(event.target.value as typeof stage)}>
      <option value="final">最終校對結果</option><option value="draft">初譯</option><option value="polished">潤飾結果</option>
    </SelectField>
    {stageChanges && <p className="dialog-note">潤飾調整 {stageChanges.polish} 行，校對調整 {stageChanges.review} 行。</p>}
  </>;
  const discard = () => { setResult(null); setProgress(null); };

  return <TranslationFrame provider="qwen" source={source} service="本機離線翻譯" settings={settings} progress={progressCard} error={error}
    preview={result ? { count: result.lines.length, text: previewText, details, note: `將套用目前預覽的「${stageLabel}」。` } : undefined}
    mode={mode} hasOldTranslation={hasOldTranslation} busy={working || (!status && !error)} working={working} canceling={canceling}
    canTranslate={installed && source.length > 0} canApply={changed} repeat={false}
    onClose={() => working ? void cancel(true) : close()} onCancel={() => void cancel()} onTranslate={() => void perform(false)}
    onDiscard={discard} onApply={() => apply(preview)} />;
}
