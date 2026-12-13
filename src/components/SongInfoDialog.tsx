import { t } from '../i18n';
import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Line, SongInfo } from '../lib/lrc';
import type { AudioMetadata } from '../desktop';
import { readSongInfo } from '../lib/lrc';
import { Modal, ModalActions } from './Modal';
import { Button, DialogError } from './UiControls';

interface Props {
  lines: Line[];
  metadata?: AudioMetadata;
  apply(info: SongInfo): void;
  close(): void;
}

const fields: [keyof SongInfo, string][] = [['ti', '歌名'], ['ar', '演唱者'], ['al', '專輯'], ['by', '歌詞製作者']];

export function SongInfoDialog({ lines, metadata, apply, close }: Props) {
  const [info, setInfo] = useState(() => {
    const saved = readSongInfo(lines);
    return { ...saved, ti: saved.ti || metadata?.title || '', ar: saved.ar || metadata?.artist || '', al: saved.al || metadata?.album || '' };
  });
  const [error, setError] = useState('');
  const submit = () => {
    if (Object.values(info).some(value => /[\r\n\0]/.test(value))) {
      setError(t('歌曲資訊不能包含換行或 NUL 字元。'));
      return;
    }
    apply(info);
  };

  return (
    <Modal title={t('歌曲資訊')} description={t('音訊資訊僅預填空白欄位；按「套用資訊」才寫入 LRC。已有相同標籤時只編輯第一筆，其他內容保留。')} onClose={close}>
      <form onSubmit={event => { event.preventDefault(); submit(); }}>
        <div className="song-fields">
          {fields.map(([key, label], index) => (
            <label key={key} className="field-label" htmlFor={`song-${key}`}>{t(label)}
              <input id={`song-${key}`} autoFocus={index === 0} value={info[key]} onChange={event => setInfo({ ...info, [key]: event.target.value })} />
            </label>
          ))}
        </div>
        {error && <DialogError>{error}</DialogError>}
        <ModalActions><Button type="button" variant="secondary" onClick={close}>{t('取消')}</Button><Button type="submit" variant="primary"><Check size={15} />{t('套用資訊')}</Button></ModalActions>
      </form>
    </Modal>
  );
}
