import { useState } from 'react';
import { FileText, Info, Keyboard, RotateCcw, Trash2 } from 'lucide-react';
import type { Format, UpdateStatus } from '../desktop';
import { version } from '../../package.json';
import { Modal, ModalActions, ModalCloseButton } from './Modal';
import { Button, DialogError, TimeAdjustButtons } from './UiControls';

interface Props {
  format: Format;
  busy: boolean;
  timed: boolean;
  canCompact: boolean;
  error: string;
  update: UpdateStatus;
  checkUpdate(): void;
  downloadUpdate(): void;
  installUpdate(): void;
  setFormat(format: Format): void;
  shift(delta: number): void;
  compact(): void;
  showInfo(): void;
  showHelp(): void;
  showAbout(): void;
  clear(): void;
  reset(): void;
  close(): void;
}

export function ToolsDialog({ format, busy, timed, canCompact, error, update, checkUpdate, downloadUpdate, installUpdate,
  setFormat, shift, compact, showInfo, showHelp, showAbout, clear, reset, close }: Props) {
  const encoding = format.encoding === 'utf-8' && format.bom ? 'utf-8-bom' : format.encoding;
  const [openError, setOpenError] = useState('');
  const updateMessage = 'message' in update && update.message ? update.message :
    update.status === 'available' ? `有新版 ${update.latest}${update.canDownload ? '' : '，可到 GitHub 下載'}` :
    update.status === 'downloading' ? `正在下載 ${update.latest} · ${update.percent}%` :
    update.status === 'ready' ? `已下載並驗證 ${update.latest}` :
    update.status === 'installing' ? '正在啟動安裝程式…' :
    update.status === 'current' ? '目前沒有較新的正式版' : '';
  const updateBusy = ['checking', 'downloading', 'installing'].includes(update.status);
  const openReleases = async () => {
    setOpenError('');
    try {
      const result = await window.desktop.openReleases();
      if (!result.ok) setOpenError('無法開啟 GitHub 發行頁面。');
    } catch { setOpenError('無法開啟 GitHub 發行頁面。'); }
  };
  return (
    <Modal title="工具" onClose={close}>
      <fieldset className="tool-list" disabled={busy}>
        <Button className="tool-button" onClick={showInfo}><FileText size={17} /><span>歌曲資訊</span><kbd>R</kbd></Button>
        <Button className="tool-button" onClick={showHelp}><Keyboard size={17} /><span>操作與快捷鍵</span></Button>
        <Button className="tool-button" onClick={showAbout}><Info size={17} /><span>關於 LRCraft</span></Button>
        <div className="tool-row">
          <div><strong>LRCraft {version}</strong>{updateMessage && <p role="status">{updateMessage}</p>}
            {openError && <p role="alert">{openError}</p>}</div>
          <div className="tool-actions">
            {update.status === 'available' && update.canDownload ?
              <Button variant="primary" onClick={downloadUpdate}>下載更新</Button> :
              update.status === 'ready' ? <Button variant="primary" onClick={installUpdate}>關閉並安裝</Button> :
                <Button variant="secondary" disabled={updateBusy} onClick={checkUpdate}>
                  {update.status === 'checking' ? '檢查中…' : '檢查更新'}
                </Button>}
            <Button variant="secondary" onClick={() => void openReleases()}>GitHub 發行版</Button>
          </div>
        </div>
        <div className="tool-row">
          <div><strong>儲存編碼</strong><p>下次儲存時依此選擇轉換。</p></div>
          <select aria-label="儲存編碼" value={encoding} onChange={event => {
            const value = event.target.value;
            setFormat({ encoding: value === 'utf-8-bom' ? 'utf-8' : value as Format['encoding'], bom: value !== 'utf-8' });
          }}>
            <option value="utf-8">UTF-8</option><option value="utf-8-bom">UTF-8 BOM</option>
            <option value="utf-16le">UTF-16 LE BOM</option><option value="utf-16be">UTF-16 BE BOM</option>
          </select>
        </div>
        <div className="tool-row">
          <div><strong>整份歌詞時間微調</strong><p>調整全部時間軸，低於零設為零。</p></div>
          <div className="tool-actions">
            <TimeAdjustButtons variant="secondary" disabled={!timed} shift={shift} />
          </div>
        </div>
        <div className="tool-row">
          <div><strong>精簡歌詞</strong><p>合併文字完全相同的已標記歌詞，保留全部時間軸；空白段落不合併。</p></div>
          <Button variant="secondary" disabled={!canCompact} onClick={compact}>精簡歌詞</Button>
        </div>
        <Button className="tool-button danger-hover" disabled={!timed} onClick={clear}><Trash2 size={17} /><span>清除時間標記</span><kbd>X</kbd></Button>
        <Button className="tool-button danger-hover" onClick={reset}><RotateCcw size={17} /><span>重設全部</span></Button>
      </fieldset>
      {error && <DialogError>{error}</DialogError>}
      <ModalActions><ModalCloseButton disabled={busy} onClick={close} /></ModalActions>
    </Modal>
  );
}
