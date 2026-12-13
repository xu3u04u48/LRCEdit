import { t } from '../i18n';
import { Music2, Pause, Play, RotateCcw, RotateCw, Square, Upload, Volume2 } from 'lucide-react';
import { useState } from 'react';
import type { useAudio } from '../hooks/useAudio';
import type { CSSProperties } from 'react';
import { displayTime } from '../lib/lrc';
import { Button } from './UiControls';

interface Props {
  audio: ReturnType<typeof useAudio>;
  busy: boolean;
  dragging: boolean;
  focusEditor(): void;
}

export function Player({ audio, busy, dragging, focusEditor }: Props) {
  const [failedCover, setFailedCover] = useState('');
  const file = audio.file;
  const cover = file?.cover;
  const title = file?.metadata?.title || file?.name || t('開啟或拖入音訊');
  const details = [file?.metadata?.artist && t('演唱者：{0}', file.metadata.artist), file?.metadata?.album && t('專輯：{0}', file.metadata.album)].filter(Boolean).join(' · ');
  const warning = file?.warning ? t(file.warning) : file && file.metadata === undefined
    ? t('請先儲存並完整重開程式，再載入音訊以讀取封面與資訊。') : '';
  return (
    <section className="player" aria-label={t('音訊播放器')}
      onPointerDown={event => { if (event.target instanceof Element && event.target.closest('button')) event.preventDefault(); }}
      onPointerUp={event => { if (event.target instanceof HTMLInputElement && event.target.type === 'range') focusEditor(); }}
      onClick={event => { if (event.target instanceof Element && event.target.closest('button')) focusEditor(); }}>
      {dragging && <div className="file-drop-overlay" role="status"><Upload size={32} /><strong>{t('放開以載入檔案')}</strong><span>{t('一次拖入一個 LRC 歌詞或本機音訊檔案')}</span></div>}
      <div className="player-top">
        <div className="track-info">
          <div className={`track-art ${audio.playing ? 'playing' : ''}`}>
            {cover && cover !== failedCover ? <img src={cover} alt={file?.metadata?.album ? t('{0} 專輯封面', file.metadata.album) : t('專輯封面')} onError={() => setFailedCover(cover)} /> : <Music2 size={26} strokeWidth={1.5} />}
          </div>
          <div className="track-copy"><h2 title={title}>{title}</h2>
            {details && <p className="track-details" title={details}>{details}</p>}
            {file?.metadata?.title && <p className="track-file" title={file.name}>{file.name}</p>}
            {!details && !file?.metadata?.title && <p>{file ? audio.ready ? t('音訊已載入；拖入其他音訊即可更換') : t('正在讀取音訊；若無法播放會顯示錯誤') : t('開啟音訊，或將音訊檔案拖入視窗')}</p>}
          </div>
        </div>
      </div>
      <div className="seek-area">
        <span className="current-time">{displayTime(audio.time, true)}</span>
        <input className="seek" aria-label={t('音訊播放位置')} type="range" min="0" max={audio.duration || 1} step="0.01" value={audio.time}
          disabled={!audio.ready || busy} onChange={event => audio.seek(Number(event.target.value))}
          style={{ '--progress': `${audio.duration ? audio.time / audio.duration * 100 : 0}%` } as CSSProperties} />
        <span className="duration-time">{displayTime(audio.duration, true)}</span>
      </div>
      <div className="transport">
        <div className="speed-control"><label htmlFor="playback-rate">{t('播放速度')}</label><select id="playback-rate" value={audio.rate} disabled={busy} onChange={event => { audio.setRate(Number(event.target.value)); focusEditor(); }}>
          {[0.5, 0.75, 1, 1.25, 1.5].map(rate => <option key={rate} value={rate}>{rate.toFixed(2).replace(/0$/, '')}×</option>)}</select></div>
        <div className="play-controls">
          <Button className="player-icon" title={t('倒退 5 秒')} disabled={!audio.ready || busy} onClick={() => audio.seek(audio.time - 5)}><RotateCcw size={19} /><small>5</small></Button>
          <Button className="play-button" title={audio.playing ? t('暫停（Space）') : t('播放（Space）')} disabled={!audio.ready || busy} onClick={() => void audio.toggle()}>
            {audio.playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
          </Button>
          <Button className="player-icon" title={t('前進 5 秒')} disabled={!audio.ready || busy} onClick={() => audio.seek(audio.time + 5)}><RotateCw size={19} /><small>5</small></Button>
          <Button className="player-icon stop-button" title={t('停止並回到開頭')} disabled={!audio.ready || busy} onClick={audio.stop}><Square size={16} fill="currentColor" /></Button>
        </div>
        <div className="volume-control"><Volume2 size={16} /><input aria-label={t('音量')} type="range" min="0" max="1" step="0.01" value={audio.volume} disabled={busy} onChange={event => audio.setVolume(Number(event.target.value))} /></div>
      </div>
      {warning && <p className="track-warning" role="status">{warning}</p>}
    </section>
  );
}
