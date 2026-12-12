import { Download, LoaderCircle, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Line } from '../lib/lrc';
import { getOffset, parseLine, serialize } from '../lib/lrc';
import { alignmentLines } from '../lib/recognition';
import type { AudioFile, RecognitionDevice, RecognitionModel, RecognitionProfile, RecognitionProgress, RecognitionResult, RecognitionStatus } from '../desktop';
import { Modal } from './Modal';

interface Props { audio: AudioFile; lines: Line[]; apply(lines: Line[]): void; close(): void }
const megabytes = (value: number) => Math.ceil(value / 1024 / 1024);

export function RecognitionDialog({ audio, lines, apply, close }: Props) {
  const [status, setStatus] = useState<RecognitionStatus | null>(null);
  const [model, setModel] = useState<RecognitionModel>('turbo');
  const [device, setDevice] = useState<RecognitionDevice>('gpu');
  const [profile, setProfile] = useState<RecognitionProfile>('balanced');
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
  const changed = preview.filter((line, index) => line.raw !== lines[index].raw).length;
  const offset = getOffset(lines) / 1000;
  const unmatched = result ? source.filter(line => !result.matches.some(match => match.id === line.id && match.text === line.parsed.text && match.start !== null && match.start + offset >= 0)) : [];
  const selectedModel = status?.models.find(item => item.id === model);
  const selectedEngine = status?.engines.find(item => item.id === device);
  const selectedProfile = status?.profiles.find(item => item.id === profile);
  const installed = Boolean(selectedModel?.installed && selectedEngine?.installed);
  const downloadSize = (selectedModel?.installed ? 0 : selectedModel?.size || 0) + (selectedEngine?.installed ? 0 : selectedEngine?.size || 0);

  useEffect(() => {
    mounted.current = true;
    if (typeof window.desktop.alignLyrics !== 'function' || typeof window.desktop.recognitionStatus !== 'function' || typeof window.desktop.onRecognitionProgress !== 'function') {
      setError('自動對時桌面介面尚未載入，請先儲存並完整重開程式。');
      return () => { mounted.current = false; };
    }
    const unsubscribe = window.desktop.onRecognitionProgress(value => {
      if (mounted.current && value.requestId === jobId.current) setProgress(value);
    });
    void window.desktop.recognitionStatus().then(response => {
      if (!mounted.current) return;
      if (response.ok) {
        if (!Array.isArray(response.value.profiles) || !response.value.profiles.length) {
          setError('模型與運算模式的桌面介面尚未更新，請先儲存並完整重開程式。');
          return;
        }
        setStatus(response.value);
      }
      else setError(response.error);
    }).catch(() => { if (mounted.current) setError('無法連接本機對時引擎，請完整重開程式。'); });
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
    } catch { if (mounted.current) { setError('取消請求失敗，請稍後重試。'); setCanceling(false); closing.current = false; } }
  };

  const perform = async (install: boolean, replace = false) => {
    if (jobId.current) return;
    const requestId = crypto.randomUUID();
    jobId.current = requestId;
    setWorking(true);
    setCanceling(false);
    setError('');
    setResult(null);
    setProgress({ requestId, stage: 'prepare', message: install ? '正在準備下載' : '正在準備現有歌詞對時', percent: null });
    try {
      if (install) {
        const response = await window.desktop.installRecognition({ requestId, model, device, replace });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        setStatus(response.value);
      } else {
        const response = await window.desktop.alignLyrics({ requestId, model, device, profile, audioUrl: audio.url, language,
          lyrics: source.map(line => ({ id: line.id, text: line.parsed.text })) });
        if (!mounted.current) return;
        if (!response.ok) throw new Error(response.error);
        if (response.value.audioUrl !== audio.url) throw new Error('音訊已改變，請重新對時。');
        setResult(response.value);
      }
    } catch (cause) {
      if (!mounted.current) return;
      const message = cause instanceof Error ? cause.message : '自動對時失敗，請重試。';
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
    <Modal title="AI智慧對軸" description="完成對軸後預覽結果，再覆蓋編輯區歌詞。" onClose={() => working ? void cancel(true) : close()}>
      <div className="recognition-audio"><Sparkles size={18} /><span title={audio.name}>{audio.name}</span><span className="recognition-local">本機離線對時</span></div>
      <div className="alignment-summary">現有歌詞 {source.length} 行 · 文字與行序保留</div>
      <fieldset className="recognition-options" disabled={working || !status}>
        <label className="field-label">模型權重<select value={model} onChange={event => { setModel(event.target.value as RecognitionModel); setResult(null); setProgress(null); }}>
          {status ? status.models.map(item => <option value={item.id} key={item.id}>{item.label} · {megabytes(item.size)} MB{item.installed ? ' · 已下載' : ''}</option>) : <option value="turbo">Large v3 Turbo · Q5_0</option>}
        </select></label>
        <label className="field-label">運算硬體<select value={device} onChange={event => { setDevice(event.target.value as RecognitionDevice); setResult(null); setProgress(null); }}>
          {(status?.engines || [{ id: 'gpu', label: 'NVIDIA GPU' }]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></label>
        <label className="field-label">運算模式<select value={profile} onChange={event => { setProfile(event.target.value as RecognitionProfile); setResult(null); setProgress(null); }}>
          {(status?.profiles || [{ id: 'balanced', label: '平衡' }]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></label>
        <label className="field-label">歌曲語言<select value={language} onChange={event => { setLanguage(event.target.value); setResult(null); }}>
          <option value="auto">自動偵測</option><option value="ja">日文</option><option value="zh">中文</option><option value="en">英文</option><option value="ko">韓文</option><option value="fr">法文</option><option value="de">德文</option><option value="es">西班牙文</option>
        </select></label>
      </fieldset>
      {selectedProfile && <p className="dialog-note recognition-mode-note">{selectedProfile.description} 模式切換不需重新下載模型。</p>}
      {selectedModel && <p className="dialog-note recognition-weight-note">{selectedModel.file} · {megabytes(selectedModel.size)} MB（下載大小，非記憶體用量）。</p>}
      {!source.length && <p className="dialog-note">請先貼上或開啟歌詞，才能自動加入時間軸。</p>}
      {status && <div className="recognition-setup">
        <div><strong>{installed ? '模型與引擎已就緒' : `首次需下載約 ${megabytes(downloadSize)} MB`}</strong>
          <p>{installed ? '沿用本機已下載的模型，對時時不需要連線。' : '下載來源：Whisper 官方 GitHub 與 Hugging Face；完成後可離線使用。'}</p>
          {!status.ffmpegAvailable && <p className="recognition-warning">找不到 FFmpeg，請安裝並加入 PATH 後重開程式。</p>}
        </div>
        <button className="button secondary" disabled={working}
          title={installed ? `重新下載約 ${megabytes((selectedModel?.size || 0) + (selectedEngine?.size || 0))} MB` : undefined}
          onClick={() => void perform(true, installed)}><Download size={16} />{installed ? '重新下載' : '下載模型與引擎'}</button>
      </div>}
      {progress && <div className="recognition-progress" role="status" aria-live="polite"><span>{progress.message}</span>{progress.percent !== null && <span>{progress.percent}%</span>}
        {working && <progress max={100} value={progress.percent === null ? undefined : progress.percent} aria-label={progress.message} />}
      </div>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {result && <div className="recognition-result"><div><strong>預覽結果 · 更新 {changed} 行時間軸</strong><span>語言：{result.language}</span></div>
        <textarea className="recognition-preview" aria-label="覆蓋前的完整歌詞預覽" value={serialize(preview)} readOnly spellCheck={false} />
        {unmatched.length > 0 && <p className="alignment-unmatched">以下行未找到可靠時間，會維持原狀：{unmatched.slice(0, 30).map(line => line.number).join('、')}{unmatched.length > 30 ? ` 等 ${unmatched.length} 行` : ''}。可在歌詞區手動標記。</p>}
        <p className="dialog-note">按「覆蓋歌詞」會以整份預覽結果取代編輯區內容，可使用 Ctrl Z 復原。</p>
      </div>}
      <div className="modal-actions">
        {working ? <button className="button secondary" disabled={canceling} onClick={() => void cancel()}>{canceling ? '正在取消…' : '取消作業'}</button>
          : <button className="button secondary" onClick={close}>關閉</button>}
        <button className="button secondary" disabled={working || !installed || !status?.ffmpegAvailable || !source.length} onClick={() => void perform(false)}>{working ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{result ? '重新對軸' : '開始對軸'}</button>
        {result && <button className="button primary" title="以預覽結果取代編輯區整份歌詞，可復原" disabled={working || changed === 0} onClick={() => apply(preview)}>覆蓋歌詞</button>}
      </div>
    </Modal>
  );
}
