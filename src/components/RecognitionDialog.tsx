import { desktopText, t } from '../i18n';
import { Download, LoaderCircle, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Line } from '../lib/lrc';
import { getOffset, parseLine, serialize } from '../lib/lrc';
import { alignmentLines } from '../lib/recognition';
import type { AudioFile, RecognitionDevice, RecognitionProgress, RecognitionResult, RecognitionStatus } from '../desktop';
import { Modal, ModalActions, ModalCloseButton } from './Modal';
import { AiInputSummary, Button, CancelOperationButton, DialogError, LyricsPreview, LyricsResult, ProgressBar, SelectField } from './UiControls';
import { DeviceSelect, megabytes, ModelSetup } from './ModelControls';

interface Props { audio: AudioFile; lines: Line[]; apply(lines: Line[]): void; close(): void }

export function RecognitionDialog({ audio, lines, apply, close }: Props) {
  const [status, setStatus] = useState<RecognitionStatus | null>(null);
  const [device, setDevice] = useState<RecognitionDevice>('gpu');
  const [language, setLanguage] = useState('auto');
  const [result, setResult] = useState<RecognitionResult | null>(null);
  const [progress, setProgress] = useState<RecognitionProgress | null>(null);
  const [working, setWorking] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const jobId = useRef('');
  const mounted = useRef(false);
  const closing = useRef(false);
  const source = useMemo(() => lines.map((line, index) => ({ id: line.id, number: index + 1, parsed: parseLine(line.raw) }))
    .filter(line => line.parsed.kind !== 'meta' && line.parsed.text.trim()), [lines]);
  const preview = useMemo(() => result ? alignmentLines(lines, result.matches) : [], [lines, result]);
  const changed = preview.filter((line, index) => line !== lines[index]).length;
  const offset = getOffset(lines) / 1000;
  const timed = new Map(result?.matches.filter(match => match.start !== null && Number.isFinite(match.start) &&
    match.start + offset >= 0).map(match => [match.id, match]));
  const unmatched = result ? source.filter(line => timed.get(line.id)?.text !== line.parsed.text) : [];
  const estimated = source.filter(line => {
    const match = timed.get(line.id);
    return match?.estimated && match.text === line.parsed.text;
  });
  const beatAssisted = estimated.filter(line => timed.get(line.id)?.beatAssisted);
  const model = status?.model;
  const selectedEngine = status?.engines.find(item => item.id === device);
  const installed = Boolean(model?.installed && selectedEngine?.installed);
  const downloadSize = (model?.installed ? 0 : model?.size || 0) + (selectedEngine?.installed ? 0 : selectedEngine?.size || 0);

  useEffect(() => {
    mounted.current = true;
    if (typeof window.desktop.alignLyrics !== 'function' || typeof window.desktop.recognitionStatus !== 'function' || typeof window.desktop.onRecognitionProgress !== 'function') {
      setError(t('自動對時桌面介面尚未載入，請先儲存並完整重開程式。'));
      return () => { mounted.current = false; };
    }
    const unsubscribe = window.desktop.onRecognitionProgress(value => {
      if (mounted.current && value.requestId === jobId.current) setProgress(value);
    });
    void window.desktop.recognitionStatus().then(response => {
      if (!mounted.current) return;
      if (response.ok) {
        if (!response.value.model || !response.value.profile) {
          setError(t('模型與運算模式的桌面介面尚未更新，請先儲存並完整重開程式。'));
          return;
        }
        setStatus(response.value);
      }
      else setError(response.error);
    }).catch(() => { if (mounted.current) setError(t('無法連接本機對時引擎，請完整重開程式。')); });
    return () => {
      mounted.current = false;
      unsubscribe();
      if (jobId.current) void window.desktop.cancelRecognition(jobId.current).catch(() => {});
    };
  }, []);

  const cancel = async (shouldClose = false) => {
    closing.current = shouldClose;
    if (!jobId.current) { if (shouldClose) close(); return; }
    setCanceling(true);
    try {
      const response = await window.desktop.cancelRecognition(jobId.current);
      if (!response.ok && mounted.current) { setError(response.error); setCanceling(false); closing.current = false; }
    } catch { if (mounted.current) { setError(t('取消請求失敗，請稍後重試。')); setCanceling(false); closing.current = false; } }
  };

  const perform = async (operation: 'align' | 'model' | 'ffmpeg', replace = false) => {
    if (jobId.current) return;
    const requestId = crypto.randomUUID();
    jobId.current = requestId;
    setWorking(true);
    setCanceling(false);
    setError('');
    setResult(null);
    const message = operation === 'align' ? t('正在準備現有歌詞對時') : operation === 'ffmpeg' ? t('正在準備下載 FFmpeg') : t('正在準備下載');
    setProgress({ requestId, stage: 'prepare', message, percent: null });
    try {
      if (operation !== 'align') {
        const response = await window.desktop.installRecognition({ requestId, device,
          ...(operation === 'ffmpeg' ? { component: 'ffmpeg' } : { replace }) });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        setStatus(response.value);
      } else {
        const response = await window.desktop.alignLyrics({ requestId, device, audioUrl: audio.url, language,
          lyrics: source.map(line => ({ id: line.id, text: line.parsed.text })) });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        if (response.value.audioUrl !== audio.url) throw new Error(t('音訊已改變，請重新對時。'));
        setResult(response.value);
      }
    } catch (cause) {
      if (!mounted.current) return;
      const message = cause instanceof Error ? cause.message : t('自動對時失敗，請重試。');
      if (message === '已取消 AI 作業。') setProgress({ requestId, stage: 'cancel', message, percent: null });
      else { setError(message); setProgress(null); }
    } finally {
      if (mounted.current && !closing.current) {
        try {
          const current = await window.desktop.recognitionStatus();
          if (mounted.current && current.ok) setStatus(current.value);
        } catch {}
      }
      jobId.current = '';
      if (mounted.current) {
        setWorking(false);
        setCanceling(false);
        if (closing.current) close();
      }
    }
  };

  return (
    <Modal title={t('AI智慧對軸')} description={t('完成對軸後預覽結果，再覆蓋編輯區歌詞。')} onClose={() => working ? void cancel(true) : close()}>
      <AiInputSummary icon={<Sparkles size={18} />} text={audio.name} title={audio.name} service={t('本機離線對軸')} />
      <div className="alignment-summary">{t('現有歌詞')} {source.length} {t('行 · 文字與行序保留')}</div>
      <fieldset className="recognition-options" disabled={working || !status}>
        <DeviceSelect value={device} options={status?.engines} fallback="NVIDIA GPU"
          onChange={value => { setDevice(value); setResult(null); setProgress(null); }} />
        <SelectField label={t('歌曲語言')} value={language} onChange={event => { setLanguage(event.target.value); setResult(null); }}>
          <option value="auto">{t('自動偵測')}</option><option value="ja">{t('日文')}</option><option value="zh">{t('中文')}</option><option value="en">{t('英文')}</option><option value="ko">{t('韓文')}</option><option value="fr">{t('法文')}</option><option value="de">{t('德文')}</option><option value="es">{t('西班牙文')}</option>
        </SelectField>
      </fieldset>
      {status && <p className="dialog-note recognition-mode-note">Whisper {status.model.label} · {t(status.profile.label)}{t('模式。')}{t(status.profile.description)}</p>}
      {model && <p className="dialog-note recognition-weight-note">{model.file} · {megabytes(model.size)} {t('MB（下載大小）')}{model.installed ? t(' · 已下載') : ''}</p>}
      {!source.length && <p className="dialog-note">{t('請先貼上或開啟歌詞，才能自動加入時間軸。')}</p>}
      {status && <ModelSetup working={working} installed={installed} size={status.model.size + (selectedEngine?.size || 0)}
        title={installed ? t('模型與引擎已就緒') : t('首次需下載約 {0} MB', megabytes(downloadSize))} onClick={() => void perform('model', installed)}>
        <p>{installed ? t('沿用本機已下載的模型，對時時不需要連線。') : t('下載來源：Whisper 官方 GitHub 與 Hugging Face；完成後可離線使用。')}</p>
      </ModelSetup>}
      {status && !status.ffmpegAvailable && <div className="recognition-setup">
        <div><strong>{t('對軸需要 FFmpeg')}</strong>
          <p>{status.ffmpegDownloadSize ? t('從 Gyan.dev 下載 Windows 版（約 {0} MB），安裝後可直接對軸。', megabytes(status.ffmpegDownloadSize))
            : t('請完整重開新版 LRCraft，讓 App 內下載功能載入。')}</p>
        </div>
        {status.ffmpegDownloadSize && <Button variant="primary" disabled={working}
          onClick={() => void perform('ffmpeg')}><Download size={16} />{t('下載 FFmpeg')}</Button>}
      </div>}
      {progress && <div className="recognition-progress" role="status" aria-live="polite"><span>{desktopText(progress.message)}</span>{progress.percent !== null && <span>{progress.percent}%</span>}
        {working && <ProgressBar percent={progress.percent} label={desktopText(progress.message)} />}
      </div>}
      {error && <DialogError>{error}</DialogError>}
      {result && <LyricsResult title={t('預覽結果 · 更新 {0} 行時間軸', changed)}
        summary={t('語言：{0} · {1}', result.language, result.bpm ? t('約 {0} BPM', result.bpm) : t('未偵測到穩定節拍'))}>
        <LyricsPreview label={t('覆蓋前的完整歌詞預覽')} value={serialize(preview)} />
        {estimated.length > 0 && <p className="alignment-unmatched">{t('推估起點的行')} {estimated.slice(0, 30).map(line => line.number).join('、')}{estimated.length > 30 ? t(' 等 {0} 行', estimated.length) : ''}。{beatAssisted.length > 0 && t('其中 {0} 行採用節拍輔助。', beatAssisted.length)}{t('請校對起點後再套用。')}</p>}
        {unmatched.length > 0 && <p className="alignment-unmatched">{t('以下行未找到可靠時間，會維持原狀：')}{unmatched.slice(0, 30).map(line => line.number).join('、')}{unmatched.length > 30 ? t(' 等 {0} 行', unmatched.length) : ''}{t('。可在歌詞區手動標記。')}</p>}
        {result.diagnostic && <details className="dialog-note">
          <summary>{t('對軸診斷資料')}</summary>
          <p>{t('包含本次歌詞及辨識文字。點入下方資料後，可按 Ctrl+A、Ctrl+C 複製。')}</p>
          <LyricsPreview label={t('本次對軸診斷資料')} value={result.diagnostic} />
        </details>}
        <p className="dialog-note">{t('按「覆蓋歌詞」會以整份預覽結果取代編輯區內容，可使用 Ctrl Z 復原。')}</p>
      </LyricsResult>}
      <ModalActions>
        {working ? <CancelOperationButton canceling={canceling} onClick={() => void cancel()} />
          : <ModalCloseButton variant="secondary" onClick={close} />}
        <Button variant="primary" disabled={working || !installed || !status?.ffmpegAvailable || !source.length} onClick={() => void perform('align')}>{working ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{result ? t('重新對軸') : t('開始對軸')}</Button>
        {result && <Button variant="primary" title={t('以預覽結果取代編輯區整份歌詞，可復原')} disabled={working || changed === 0} onClick={() => apply(preview)}>{t('覆蓋歌詞')}</Button>}
      </ModalActions>
    </Modal>
  );
}
