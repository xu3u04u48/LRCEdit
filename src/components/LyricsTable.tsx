import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { AudioLines, Eraser, Pencil, Play, Plus, Repeat2, Tag, Trash2 } from 'lucide-react';
import type { Line, ParsedLine } from '../lib/lrc';
import type { LoopCue } from '../lib/playbackLoop';
import { activeTranslation, splitSavedTranslation } from '../lib/gemini';
import { Button } from './UiControls';

export interface Row extends Line { parsed: ParsedLine }
export type RowSelectionMode = 'single' | 'range' | 'toggle';

function selectionMode(event: MouseEvent): RowSelectionMode {
  return event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'single';
}

interface Props {
  rows: Row[];
  selected: string;
  selectedIds: ReadonlySet<string>;
  active: Set<string>;
  loopRows: Set<string>;
  loop?: {
    picking: boolean;
    active: boolean;
    canStart: boolean;
    canEnd: boolean;
    canSetRange: boolean;
    description: string;
    playLine(): void;
    pickStart(): void;
    pickEnd(): void;
    setRange(): void;
    stop(): void;
  };
  playingCue?: LoopCue;
  follow: boolean;
  busy: boolean;
  canSeek: boolean;
  canRemoveBlank: boolean;
  hasTranslations: boolean;
  hasTimestamps: boolean;
  select(id: string, mode?: RowSelectionMode): void;
  change(id: string, text: string): void;
  changeTranslation(id: string, text: string): void;
  separateTranslation(id: string): boolean;
  removeTranslations(): void;
  editTime(id: string): void;
  seek(id: string): void;
  insert(): void;
  remove(): void;
  removeBlank(): void;
  clearAll(): void;
  breakGroup(): void;
  report(message: string): void;
}

export function LyricsTable({ rows, selected, selectedIds, active, loopRows, loop, playingCue, follow, busy, canSeek, canRemoveBlank, hasTranslations,
  hasTimestamps, select, change, changeTranslation, separateTranslation, removeTranslations, editTime, seek, insert, remove, removeBlank, clearAll,
  breakGroup, report }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ id: string; field: 'source' | 'translation' } | null>(null);
  const [tailSpace, setTailSpace] = useState(0);
  const multipleSelected = selectedIds.size > 1;
  const loopActive = Boolean(loop?.active);
  const playingId = playingCue?.id;
  const scrollTarget = follow && playingId && !editing ? null : selected;
  const selectedRow = rows.find(row => row.id === selected);
  const canSeparateTranslation = Boolean(selectedRow && splitSavedTranslation(selectedRow));
  const editTranslation = (id: string) => {
    select(id);
    setEditing({ id, field: 'translation' });
  };

  useLayoutEffect(() => {
    const list = container.current;
    if (!list) return;
    const resize = () => setTailSpace(Math.ceil(list.clientHeight / 2));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!scrollTarget) return;
    const row = container.current?.querySelector<HTMLElement>(`[data-line="${scrollTarget}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [scrollTarget, editing]);

  useEffect(() => {
    const list = container.current;
    if (!list || !follow || !playingId || editing) return;
    const row = list.querySelector<HTMLElement>(`[data-line="${playingId}"]`);
    if (!row) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - list.clientTop;
    list.scrollTo({ top: top - (list.clientHeight - row.offsetHeight) / 2, behavior: 'instant' });
  }, [playingId, editing, tailSpace, rows, follow]);

  return (
    <section className="lyrics-panel" aria-label={t('歌詞編輯器')}>
      <div className="panel-heading">
        <div className="section-title"><h2>{t('歌詞編輯')}</h2><span className="count-badge" aria-live="polite">
          {multipleSelected ? t('已選取 {0} 行', selectedIds.size) : `${rows.length} ${t('行')}`}
        </span></div>
        <div className="lyric-actions">
          <Button variant="text" disabled={busy} title={t('在編輯焦點下方新增沒有時間軸的歌詞行')} onClick={insert}><Plus size={15} />{t('新增歌詞行')}</Button>
          {loop && <div className="loop-controls" role="group" aria-label={t('A–B 循環試聽')}
            onClick={event => {
              if (event.target instanceof Element && event.target.closest('button')) container.current?.focus({ preventScroll: true });
            }}>
            {loop.picking && !multipleSelected ? (
              <>
                <Button variant="secondary" disabled={busy || !loop.canStart} onClick={loop.pickStart}>{t('改設起點')}</Button>
                <Button variant="primary" disabled={busy || !loop.canEnd} onClick={loop.pickEnd}>{t('循環至此行')}</Button>
              </>
            ) : (
              <>
                {!multipleSelected && <Button variant="secondary" disabled={busy || !loop.canStart} onClick={loop.playLine}><Repeat2 size={15} />{t('循環本句')}</Button>}
                <Button variant="secondary" disabled={busy || !loop.canSetRange} onClick={loop.setRange}
                  title={multipleSelected && !loop.canSetRange ? t('請選取至少兩行有時間軸的歌詞') : undefined}>
                  <span className="loop-ab-icon" aria-hidden="true">A/B</span>{t('設定循環段落')}
                </Button>
              </>
            )}
            {(loop.picking || loop.active) &&
              <Button variant="secondary" disabled={busy} onClick={loop.stop} aria-keyshortcuts={loop.picking ? 'Escape' : undefined}>
                {loop.picking ? <>{t('取消')} <kbd>Esc</kbd></> : t('結束循環')}
              </Button>
            }
            {loop.description && <span className="loop-description" role="status">{loop.description}</span>}
          </div>}
        </div>
        <div className="toolbar-group">
          {canSeparateTranslation && (
            <Button variant="text" disabled={busy} title={t('將行尾括號內的內容設為譯文')}
              onClick={() => { if (separateTranslation(selected)) editTranslation(selected); }}><Pencil size={15} />{t('分離譯文')}</Button>
          )}
          <Button variant="text" className="danger-hover" disabled={busy || !hasTranslations}
            title={t('刪除目前歌詞檔的全部譯文（可復原）')} onClick={removeTranslations}><Trash2 size={15} />{t('刪除全部譯文')}</Button>
          <Button variant="text" className="danger-hover" disabled={busy || !hasTimestamps} onClick={clearAll}><Eraser size={15} />{t('刪除全部時間軸')}</Button>
          <Button variant="text" className="danger-hover" disabled={busy || !canRemoveBlank} onClick={removeBlank}
            title={t('刪除全部空白行；保留有時間軸的行，可使用復原還原')}><Trash2 size={15} />{t('刪除空白行')}</Button>
          <Button variant="icon" className="danger-hover" disabled={busy} onClick={remove} title={t('刪除編輯焦點所在行（Delete，可復原）')}><Trash2 size={16} /></Button>
        </div>
      </div>
      <div className="table-labels"><span>#</span><span>{t('時間軸')}</span><span>{t('歌詞內容')}</span><span /></div>
      <div className="lyrics-scroll" ref={container} tabIndex={-1}>
        {rows.map((row, index) => {
          const { parsed } = row;
          const meta = parsed.kind === 'meta';
          const content = meta ? row.raw : parsed.text;
          const translation = activeTranslation(row, parsed);
          const empty = !meta && content.trim() === '';
          const isSelected = selectedIds.has(row.id);
          const inLoop = loopRows.has(row.id);
          const isSelectionFocus = (multipleSelected || inLoop) && selected === row.id;
          const atPlaybackPosition = active.has(row.id);
          const showPlaying = !loopActive && !isSelected && atPlaybackPosition;
          const showLoopPlaying = loopActive && inLoop && atPlaybackPosition;
          const showSelectedPlayback = !loopActive && multipleSelected && isSelected && atPlaybackPosition;
          const playingStamp = playingId === row.id && (!loopActive || inLoop) ? playingCue?.stamp : undefined;
          return (
            <div key={row.id} data-line={row.id} className={`lyric-row ${isSelected ? 'selected' : ''} ${isSelectionFocus ? 'selection-focus' : ''} ${showPlaying ? 'is-playing' : ''} ${inLoop ? 'in-loop' : ''} ${showLoopPlaying ? 'is-loop-playing' : ''} ${meta ? 'meta-row' : ''}`}
              onClick={event => {
                if (busy) return;
                select(row.id, selectionMode(event));
                container.current?.focus({ preventScroll: true });
              }}>
              <span className="line-number" title={showLoopPlaying || showSelectedPlayback ? t('音訊播放位置') : undefined}>
                {showPlaying || showLoopPlaying ? <AudioLines size={14} /> : String(index + 1).padStart(2, '0')}
                {showSelectedPlayback && <AudioLines className="selected-playback-icon" size={13} aria-hidden="true" />}
              </span>
              {meta ? <span className="meta-label"><Tag size={12} />{t('標籤')}</span> : (
                <Button className={`stamp-button ${!parsed.stamps.length ? 'empty-stamp' : ''}`} disabled={busy}
                  aria-label={parsed.prefix ? t('編輯時間 {0}{1}', parsed.prefix, row.timingReview?.length ? t(' · 含待校對時間') : '') : t('新增時間')}
                  title={parsed.prefix ? t('{0} · 編輯時間軸；{1}', parsed.prefix, row.timingReview?.length ? t('紅色時間戳由 AI 補修，待校對') : t('多個時間軸會保留在同一行')) : t('新增時間 · 點此編輯時間軸')}
                  onClick={event => {
                    if (selectionMode(event) !== 'single') return;
                    event.stopPropagation();
                    editTime(row.id);
                  }}>
                  <span>{parsed.stamps.length ? parsed.stamps.map((stamp, position) =>
                    <span key={position} className={row.timingReview?.includes(position) ? 'stamp-needs-review' : position === playingStamp ? 'stamp-playing' : undefined}>{stamp.raw}</span>
                  ) : '--:--.--'}</span><Pencil size={12} />
                </Button>
              )}
              {editing?.id === row.id && !meta && row.translation?.source === parsed.text ? (
                <div className="lyric-translation-editor" onClick={event => event.stopPropagation()}
                  onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) { setEditing(null); breakGroup(); }
                  }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229 || !['Enter', 'Escape'].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    container.current?.focus({ preventScroll: true });
                  }}
                  onPaste={event => {
                    if (/[\r\n]/.test(event.clipboardData.getData('text/plain'))) {
                      event.preventDefault();
                      report(t('這裡一次編輯一行歌詞或譯文'));
                    }
                  }}>
                  <label><span>{t('原文')}</span><input autoFocus={editing.field === 'source'} className="lyric-input" value={parsed.text}
                    disabled={busy} spellCheck={false} onChange={event => change(row.id, parsed.prefix + event.target.value)} /></label>
                  <label><span>{t('譯文')}</span><input autoFocus={editing.field === 'translation'} className="lyric-input" value={row.translation.text}
                    disabled={busy} spellCheck={false} onChange={event => changeTranslation(row.id, event.target.value)} /></label>
                </div>
              ) : editing?.id === row.id ? <input autoFocus className="lyric-input" aria-label={t('第 {0} 行{1}', index + 1, meta ? t('標籤') : t('歌詞'))} value={meta ? row.raw : parsed.text}
                placeholder={meta ? t('中繼資料標籤') : index === 0 ? t('輸入歌詞，或點「貼上歌詞」一次匯入多行…') : t('輸入歌詞…')}
                disabled={busy} spellCheck={false} onFocus={() => select(row.id)} onBlur={() => { setEditing(null); breakGroup(); }}
                onClick={event => event.stopPropagation()}
                onKeyDown={event => {
                  if (!event.nativeEvent.isComposing && ['Enter', 'Escape'].includes(event.key)) {
                    event.preventDefault();
                    event.stopPropagation();
                    setEditing(null);
                    breakGroup();
                    container.current?.focus();
                  }
                }}
                onPaste={event => {
                  if (/[\r\n]/.test(event.clipboardData.getData('text/plain'))) {
                    event.preventDefault();
                    report(t('這裡一次編輯一行。多行歌詞請使用左側「貼上歌詞」，以保留完整文字及換行。'));
                  }
                }}
                onChange={event => change(row.id, meta ? event.target.value : parsed.prefix + event.target.value)} /> : (
                <Button className={`lyric-text ${empty ? 'empty-lyric' : ''}`} disabled={busy} aria-pressed={isSelected}
                  title={content + t('（點兩下或按右鍵編輯原文）')}
                  onDoubleClick={event => { if (selectionMode(event) === 'single') setEditing({ id: row.id, field: 'source' }); }}
                  onContextMenu={event => { event.preventDefault(); select(row.id); setEditing({ id: row.id, field: 'source' }); }}>
                  {empty && !translation ? parsed.stamps.length ? t('空白段落') : t('空白行 · 點兩下編輯') : content}
                  {translation && <span className="lyric-translation" title={t('{0}（點兩下編輯譯文）', translation.text)}
                    onDoubleClick={event => { event.stopPropagation(); if (selectionMode(event) === 'single') editTranslation(row.id); }}
                    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); editTranslation(row.id); }}> ({translation.text})</span>}
                </Button>
              )}
              {!meta && parsed.stamps.length > 0 && <Button variant="icon" className="row-play" title={t('從此行開始播放')} disabled={busy || !canSeek}
                onClick={event => {
                  if (selectionMode(event) !== 'single') return;
                  event.stopPropagation();
                  select(row.id);
                  seek(row.id);
                  container.current?.focus({ preventScroll: true });
                }}><Play size={14} /></Button>}
            </div>
          );
        })}
        <Button className="append-line" disabled={busy} onClick={insert}><Plus size={15} />{t('在選取行下方新增歌詞行')}</Button>
        <div aria-hidden="true" style={{ height: tailSpace, pointerEvents: 'none' }} />
      </div>
    </section>
  );
}
