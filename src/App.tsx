import { desktopText, t, useUiLanguage } from './i18n';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { DesktopPrompt, DraftSnapshot, UpdateStatus } from './desktop';
import { AlertCircle, Check, Copy, Eraser, FilePlus, FolderOpen, Keyboard, Languages, LoaderCircle, Minus, Music2, Plus, Redo2, Save, Settings2, Sparkles, Square, Undo2, Upload, X } from 'lucide-react';
import { ConfirmModal, DesktopPromptModal, Modal, ModalActions, ModalCloseButton } from './components/Modal';
import { LyricsTable } from './components/LyricsTable';
import type { RowSelectionMode } from './components/LyricsTable';
import { Player } from './components/Player';
import { SongInfoDialog } from './components/SongInfoDialog';
import { ToolsDialog } from './components/ToolsDialog';
import { RecognitionDialog } from './components/RecognitionDialog';
import { TranslationWorkspace } from './components/TranslationWorkspace';
import { activeTranslation, geminiRecords, isTranslationText, splitSavedTranslation } from './lib/gemini';
import { useAudio } from './hooks/useAudio';
import { useDialogLifecycle } from './hooks/useDialogLifecycle';
import { useDocument } from './hooks/useDocument';
import { useSync } from './hooks/useSync';
import { findLoopBounds } from './lib/playbackLoop';
import type { LoopPoint } from './lib/playbackLoop';
import type { Line, SongInfo } from './lib/lrc';
import { addLine, clearStamps, compactLyrics, formatStamp, getOffset, isBlankLine, parseLine, removeBlankLines, removeLine, serialize, shiftLine, writeSongInfo } from './lib/lrc';
import { Button, DialogError, TimeAdjustButtons, WindowCloseButton } from './components/UiControls';

type Dialog = 'paste' | 'time' | 'help' | 'info' | 'tools' | 'about' | 'clear' | 'clear-all' | 'clear-translations' | 'recognition' | 'translation' | 'update';
interface LoopSelection { first: LoopPoint; last?: LoopPoint }
interface RowSelection { focus: string; anchor: string; ids?: ReadonlySet<string> }
const shortcuts = [
  ['S / ↓', '標記目前歌詞時間'],
  ['W / ↑', '返回上一句重新標記'],
  ['Enter', '插入帶時間標記的空白段落'],
  ['Delete', '刪除編輯焦點所在行（可復原）'],
  ['R', '編輯歌名、演唱者、專輯與製作者'],
  ['X', '清除選取行的時間軸（需確認）'],
  ['Shift + 點選 / Shift + ↑ / ↓', '選取連續歌詞行'],
  ['Ctrl / ⌘ + 點選', '加入或取消選取歌詞行'],
  ['Ctrl / ⌘ + A', '選取全部歌詞行'],
  ['Esc', '回到單行選取'],
  ['Space', '播放／暫停'],
  ['← / →', '倒退／前進 0.5 秒'],
  ['Shift + ← / →', '倒退／前進 5 秒'],
  ['Ctrl + O / Ctrl + N', '開啟歌詞／新增歌詞'],
  ['Ctrl + S / Ctrl + Shift + S', '儲存／另存新檔'],
  ['Ctrl + Z / Ctrl + Shift + Z', '復原／重做']
];

export default function App() {
  const uiLanguage = useUiLanguage();
  const doc = useDocument();
  const editor = useRef<HTMLElement>(null);
  const lock = useRef(false);
  const dragDepth = useRef(0);
  const recovery = useRef<ReturnType<typeof window.desktop.recoverDraft> | null>(null);
  const latestDraft = useRef<DraftSnapshot | null>(null);
  const attemptedDraft = useRef<DraftSnapshot | null>(null);
  const draftWriting = useRef(false);
  const [selection, setSelection] = useState<RowSelection>({ focus: '', anchor: '' });
  const setSelected = useCallback((id: string) => setSelection(previous =>
    previous.focus === id && previous.anchor === id && !previous.ids ? previous : { focus: id, anchor: id }), []);
  const [working, setBusy] = useState(false);
  const [loadingDraft, setLoadingDraft] = useState(() => Boolean(window.desktop?.recoverDraft));
  const busy = working || loadingDraft;
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(() => document.hasFocus());
  const [maximized, setMaximized] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { setNotice(''); }, [uiLanguage]);
  const [update, setUpdate] = useState<UpdateStatus>({ status: 'idle' });
  const [updatePrompt, setUpdatePrompt] = useState<{ version: string; notes: string } | null>(null);
  const [desktopPrompt, setDesktopPrompt] = useState<DesktopPrompt | null>(null);
  const { dialog, open: openDialog, close: goBack, dismissAll: dismissDialogs } = useDialogLifecycle<Dialog>();
  const [draft, setDraft] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [loop, setLoop] = useState<LoopSelection | null>(null);
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null);
  const [audioSaveFailed, setAudioSaveFailed] = useState(false);
  const report = useCallback((message: string) => setError(message), []);
  const clearLoopSelection = useCallback(() => setLoop(null), []);
  const audio = useAudio(report, clearLoopSelection);
  const audioUrl = audio.file?.url || null;
  const fileName = doc.file?.name || (audio.file ? audio.file.name.replace(/\.[^.]+$/, '') + '.lrc' : t('未命名.lrc'));
  const dirty = doc.dirty || audioUrl !== savedAudioUrl || audioSaveFailed;
  const snapshot = useMemo<DraftSnapshot | null>(() => dirty ? {
    id: doc.file?.id || null, text: doc.text, format: doc.format, audioUrl, translations: geminiRecords(doc.lines), timingReviews: doc.timingReviews
  } : null, [dirty, doc.file, doc.text, doc.format, audioUrl, doc.lines, doc.timingReviews]);
  const rows = useMemo(() => doc.lines.map(line => ({ ...line, parsed: parseLine(line.raw) })), [doc.lines]);
  const translationCount = useMemo(() => rows.reduce((count, row) => count + Number(Boolean(activeTranslation(row, row.parsed))), 0), [rows]);
  const selectedRow = rows.find(row => row.id === selection.focus) ||
    (selection.ids && rows.find(row => selection.ids?.has(row.id))) || rows.find(row => row.parsed.kind !== 'meta') || rows[0];
  const selectedId = selectedRow.id;
  const selectedIndex = rows.findIndex(row => row.id === selectedId);
  const selectedIds = useMemo(() => {
    const ids = new Set(selection.ids ? rows.filter(row => selection.ids?.has(row.id)).map(row => row.id) : []);
    ids.add(selectedId);
    return ids;
  }, [rows, selectedId, selection.ids]);
  const multipleSelected = selectedIds.size > 1;
  const offset = useMemo(() => getOffset(doc.lines), [doc.lines]);
  const sync = useSync({ doc, audio, selected: selectedId, offset, advance: autoAdvance, select: setSelected, report, notify: setNotice });
  const timedCount = useMemo(() => rows.filter(row => row.parsed.stamps.length > 0).length, [rows]);
  const selectedTimedRows = useMemo(() => rows.filter(row => selectedIds.has(row.id) && row.parsed.stamps.length > 0), [rows, selectedIds]);
  const selectedTimedCount = selectedTimedRows.length;
  const timed = timedCount > 0;
  const canRemoveBlank = doc.text.length > 0 && rows.some(isBlankLine);
  const compacted = useMemo(() => compactLyrics(doc.lines), [doc.lines]);
  const timeline = useMemo(() => rows.flatMap(row => row.parsed.stamps.map((stamp, index) => ({
    id: row.id, stamp: index, time: stamp.time - offset / 1000
  }))).sort((a, b) => a.time - b.time), [rows, offset]);
  const loopFirstIndex = loop ? rows.findIndex(row => row.id === loop.first.id) : -1;
  const loopLastIndex = loop?.last ? rows.findIndex(row => row.id === loop.last?.id) : loopFirstIndex;
  const pickingLoop = Boolean(loop && !loop.last);
  const followPlayback = autoAdvance && !pickingLoop && !multipleSelected;
  const loopBounds = useMemo(() => audio.ready && loop?.last ?
    findLoopBounds(timeline, loop.first, loop.last, audio.duration) : null, [audio.ready, audio.duration, loop, timeline]);
  const loopRows = useMemo(() => new Set(loopFirstIndex < 0 || loopLastIndex < loopFirstIndex ? [] :
    rows.slice(loopFirstIndex, loopLastIndex + 1).map(row => row.id)), [loopFirstIndex, loopLastIndex, rows]);
  const playbackTimeline = useMemo(() => loopBounds ? timeline.filter(cue => loopRows.has(cue.id)) : timeline, [loopBounds, loopRows, timeline]);
  const canLoop = !busy && audio.ready && selectedRow.parsed.stamps.length > 0;
  const loopDescription = loopBounds ? `A ${formatStamp(loopBounds.start, 3).slice(1, -1)} → B ${formatStamp(loopBounds.end, 3).slice(1, -1)}` :
    pickingLoop && !multipleSelected ? t('起點為第 {0} 行，可改設起點或選取同一行及之後的終點', loopFirstIndex + 1) : '';
  const currentIndex = useMemo(() => {
    let low = 0;
    let high = playbackTimeline.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (playbackTimeline[middle].time <= audio.time) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }, [playbackTimeline, audio.time]);
  const current = playbackTimeline[currentIndex];
  const currentId = current?.id;
  const loopEndId = loopBounds ? loop?.last?.id : undefined;
  const followId = useMemo(() => {
    if (loopEndId && currentId === loopEndId) return currentId;
    const index = rows.findIndex(row => row.id === currentId);
    return rows.slice(index + 1).find(row => row.parsed.kind !== 'meta')?.id ?? currentId;
  }, [rows, currentId, loopEndId]);
  const active = useMemo(() => new Set(current ? playbackTimeline.filter(item => item.time === current.time).map(item => item.id) : []), [playbackTimeline, current]);
  const unavailable = !window.desktop;
  const controlWindow = window.desktop?.controlWindow;
  const maximizeLabel = maximized ? t('還原視窗') : t('最大化');
  const encodingLabel = doc.format.encoding.toUpperCase() + (doc.format.bom ? ' BOM' : '');

  useLayoutEffect(() => {
    document.getElementById('startup-brand')?.classList.add('ready');
  }, []);
  useLayoutEffect(() => window.desktop?.onPrompt?.(setDesktopPrompt), []);

  useEffect(() => {
    if (loadingDraft || typeof window.desktop?.onUpdateStatus !== 'function') return;
    const unsubscribe = window.desktop.onUpdateStatus(setUpdate);
    void window.desktop.checkForUpdate(true).then(result => { if (result.ok) setUpdate(result.value); }).catch(() => {});
    return unsubscribe;
  }, [loadingDraft]);

  useEffect(() => {
    if (update.status !== 'available' || update.latest === updatePrompt?.version || busy || lock.current ||
        (dialog !== null && dialog !== 'tools')) return;
    setUpdatePrompt({ version: update.latest, notes: update.notes || '' });
    openDialog('update');
  }, [update, busy, dialog, updatePrompt, openDialog]);

  useEffect(() => {
    if (!window.desktop?.recoverDraft) return;
    let active = true;
    recovery.current ??= window.desktop.recoverDraft();
    void recovery.current.then(result => {
      if (!active) return;
      if (!result.ok) { setError(t('無法讀取本機草稿：') + result.error); return; }
      if (!result.value) return;
      const { text, file, translations, timingReviews, format, audio: linkedAudio, warning } = result.value;
      doc.reset(text, file, false, { translations, timingReviews, draftFormat: format });
      if (linkedAudio) audio.load(linkedAudio);
      setNotice(t('已復原本機草稿，尚未儲存至歌詞檔'));
      if (warning) setError(warning);
    }).catch(() => {
      if (active) setError(t('無法讀取本機草稿。'));
    }).finally(() => { if (active) setLoadingDraft(false); });
    return () => { active = false; };
  }, []);

  const writeRecovery = useCallback(async (value: DraftSnapshot | null) => {
    const result = await window.desktop.writeDraft(value);
    if (!result.ok) throw new Error(result.error);
  }, []);

  useLayoutEffect(() => {
    latestDraft.current = snapshot;
    if (!loadingDraft && !snapshot && attemptedDraft.current && typeof window.desktop?.writeDraft === 'function') {
      attemptedDraft.current = null;
      void writeRecovery(null).catch(() => report(t('無法清除本機草稿。')));
    }
  }, [snapshot, loadingDraft, writeRecovery, report]);

  useEffect(() => {
    if (loadingDraft || !dirty || !window.desktop?.writeDraft) return;
    const backup = () => {
      const value = latestDraft.current;
      if (lock.current || draftWriting.current || !value || value === attemptedDraft.current) return;
      attemptedDraft.current = value;
      draftWriting.current = true;
      void writeRecovery(value).catch(cause => report(t('無法備份本機草稿：') +
        (cause instanceof Error ? cause.message : t('請確認本機資料夾可寫入。')))).finally(() => { draftWriting.current = false; });
    };
    backup();
    const interval = window.setInterval(backup, 750);
    return () => window.clearInterval(interval);
  }, [loadingDraft, dirty, writeRecovery, report]);

  useEffect(() => {
    document.title = (dirty ? '● ' : '') + fileName + ' — LRCraft';
  }, [dirty, fileName]);

  useLayoutEffect(() => { window.desktop?.setDirty(dirty); }, [dirty]);
  useLayoutEffect(() => {
    audio.setLoop(loopBounds);
    if (!loop) return;
    const valid = loop.last ? loopBounds : findLoopBounds(timeline, loop.first, loop.first, audio.duration);
    if (!audio.ready || !valid) {
      if (loop.last) audio.element.current?.pause();
      clearLoopSelection();
      setNotice(t('循環範圍已失效。請重新選取有時間軸的歌詞。'));
    }
  }, [audio.setLoop, audio.element, audio.ready, audio.duration, clearLoopSelection, loop, loopBounds, timeline]);
  useEffect(() => window.desktop?.onWindowMaximized?.(setMaximized), []);

  useLayoutEffect(() => {
    if (!followPlayback || !audio.playing || audio.element.current?.paused || !followId || dialog || sync.isRetiming()) return;
    const element = document.activeElement;
    if (element instanceof HTMLElement && (element.isContentEditable || element.matches('.lyric-input, textarea'))) return;
    setSelected(followId);
  }, [audio.playing, audio.element, followPlayback, currentId, followId, dialog, setSelected]);

  useEffect(() => {
    const focus = () => setFocused(true);
    const blur = () => { setFocused(false); setDragging(false); dragDepth.current = 0; };
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); };
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (loadingDraft || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setDialogError('');
    setNotice('');
    try { await action(); }
    catch (cause) {
      const message = cause instanceof Error ? cause.message : t('操作失敗，編輯內容仍保留。');
      setError(message);
      if (dialog) setDialogError(message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const save = async (saveAs = false): Promise<boolean> => {
    const text = doc.text;
    const format = doc.format;
    const result = await window.desktop.saveLyrics({ id: doc.file?.id || null, text, saveAs, format, audioUrl,
      translations: geminiRecords(doc.lines), timingReviews: doc.timingReviews });
    if (!result.ok) throw new Error(result.error);
    if (!result.value) return false;
    doc.markSaved(result.value, text);
    if (result.value.audioSaved !== true) {
      setAudioSaveFailed(true);
      setError(result.value.warning || t('歌詞已儲存，但桌面程式尚未支援儲存音訊位置。請完整關閉並重新開啟 LRCraft，再按儲存。'));
      return false;
    }
    setSavedAudioUrl(audioUrl);
    setAudioSaveFailed(false);
    if (result.value.format.encoding !== format.encoding || result.value.format.bom !== format.bom) {
      doc.setFormat(format);
      throw new Error(t('歌詞文字已儲存，但桌面程式尚未套用所選編碼。請完整關閉並重新開啟 LRCraft 後再儲存。'));
    }
    setNotice(t('已儲存 ') + result.value.name);
    if (result.value.warning) setError(result.value.warning);
    return true;
  };

  const canLeave = async (closing = false) => {
    if (!dirty) return true;
    audio.element.current?.pause();
    const keepDraft = closing && typeof window.desktop.writeDraft === 'function';
    const result = await window.desktop.confirmUnsaved(keepDraft);
    if (!result.ok) throw new Error(result.error);
    if (result.value === 'cancel') return false;
    if (result.value === 'save') return save();
    if (keepDraft) await writeRecovery(result.value === 'keep' ? snapshot : null);
    return true;
  };

  const openLyrics = (dropped?: File) => run(async () => {
    if (!await canLeave()) return;
    if (!dropped) audio.element.current?.pause();
    const result = dropped ? await window.desktop.openDroppedLyrics(dropped) : await window.desktop.openLyrics();
    if (!result.ok) throw new Error(result.error);
    if (!result.value) return;
    const { text, audio: linkedAudio, translations, timingReviews, warning, ...file } = result.value;
    doc.reset(text, file, true, { translations, timingReviews });
    if (linkedAudio) audio.load(linkedAudio);
    else audio.clear();
    setSavedAudioUrl(linkedAudio?.url || null);
    setAudioSaveFailed(false);
    sync.reset();
    setSelected('');
    setNotice(t('已開啟 ') + file.name);
    if (warning) setError(warning);
  });

  const newDocument = (all = false) => run(async () => {
    if (!await canLeave()) return;
    doc.reset('');
    setSavedAudioUrl(null);
    setAudioSaveFailed(false);
    sync.reset();
    setSelected('');
    dismissDialogs();
    audio.clear();
    if (all) {
      audio.setRate(1);
      audio.setVolume(0.8);
      setAutoAdvance(true);
    }
    setNotice(all ? t('已重設歌詞與音訊') : t('已建立空白歌詞並清除音訊'));
  });

  const openAudio = (file?: File) => run(async () => {
    if (file && typeof window.desktop.openDroppedAudio !== 'function') {
      throw new Error(t('音訊拖放功能尚未載入。請先儲存歌詞，再完整關閉並重新開啟 LRCraft；重新整理畫面不會更新桌面橋接。'));
    }
    const documentId = doc.file?.id ?? null;
    const result = file ? await window.desktop.openDroppedAudio(file, documentId) : await window.desktop.openAudio(documentId);
    if (!result.ok) throw new Error(result.error);
    if (result.value) audio.load(result.value);
  });

  const close = () => run(async () => { if (await canLeave(true)) window.desktop.closeWindow(); });
  useEffect(() => window.desktop?.onCloseRequest(() => { void close(); }));

  const requestUpdate = async (action: 'checkForUpdate' | 'downloadUpdate' | 'installUpdate') => {
    try {
      const result = await window.desktop[action]();
      setUpdate(result.ok ? result.value : { status: 'error', message: result.error });
    } catch { setUpdate({ status: 'error', message: t('無法處理更新。請重新開啟 LRCraft 後再試。') }); }
  };
  const installUpdate = () => void run(async () => { if (await canLeave(true)) await requestUpdate('installUpdate'); });

  const dragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(!lock.current && !dialog && !unavailable);
  };
  const dragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  };
  const dragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const allowed = !lock.current && !dialog && !unavailable;
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
    setDragging(allowed);
  };
  const dropFile = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('Files') && !event.dataTransfer.files.length) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (lock.current || dialog || unavailable) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1) { setError(t('一次請拖入一個檔案。')); return; }
    const file = files[0];
    if (/\.lrc$/i.test(file.name)) void openLyrics(file);
    else void openAudio(file);
  };

  const selectRow = (id: string, mode: RowSelectionMode = 'single') => {
    if (busy || lock.current) return;
    doc.breakGroup();
    if (mode === 'single') { setSelected(id); return; }
    if (mode === 'range') {
      const index = rows.findIndex(row => row.id === id);
      if (index < 0) return;
      const anchorIndex = rows.findIndex(row => row.id === selection.anchor);
      const anchor = anchorIndex < 0 ? selectedIndex : anchorIndex;
      const ids = new Set(rows.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map(row => row.id));
      setSelection({ focus: id, anchor: rows[anchor].id, ids });
      return;
    }
    const ids = new Set(selectedIds);
    if (ids.has(id)) {
      if (ids.size === 1) return;
      ids.delete(id);
    } else ids.add(id);
    const focus = ids.has(id) ? id : ids.has(selectedId) ? selectedId : ids.values().next().value ?? selectedId;
    setSelection({ focus, anchor: focus, ids });
  };

  const applyLines = (next: Line[], message: string) => {
    if (lock.current) return;
    const kept = new Set(next.map(line => line.id));
    doc.update(() => next);
    if (serialize(next) !== serialize(doc.lines)) sync.reset();
    if (!kept.has(selectedId)) {
      const following = doc.lines.slice(selectedIndex + 1).find(line => kept.has(line.id));
      setSelected(following?.id || next[next.length - 1].id);
    }
    setNotice(message);
  };
  const change = (id: string, raw: string) => {
    if (lock.current) return;
    const row = rows.find(row => row.id === id);
    if (!row) return;
    let translation = row.translation;
    if (translation?.source === row.parsed.text) {
      const parsed = parseLine(raw);
      if (translation.text.trim() && (parsed.kind === 'meta' || parsed.text.length > 2000 || raw.length > 10000)) {
        report(t('有譯文的原文須為單行歌詞，最多 2000 字元'));
        return;
      }
      translation = { ...translation, source: parsed.text };
    }
    doc.update(lines => lines.map(line => line.id === id ? { ...line, raw, translation } : line), id);
    setNotice('');
  };
  const separateTranslation = (id: string) => {
    if (lock.current) return false;
    const row = doc.lines.find(line => line.id === id);
    const separated = row && splitSavedTranslation(row);
    if (!separated) return false;
    doc.update(lines => lines.map(line => line === row ? separated : line));
    setNotice(t('已分離原文與譯文，可使用復原還原'));
    return true;
  };
  const changeTranslation = (id: string, text: string) => {
    if (lock.current) return;
    const row = rows.find(row => row.id === id);
    const entry = row?.translation;
    if (!entry || entry.source !== row.parsed.text || entry.text === text) return;
    if (text.trim() && (row.parsed.text.length > 2000 || row.raw.length > 10000)) {
      report(t('有譯文的原文最多 2000 字元'));
      return;
    }
    if (text.trim() && !isTranslationText(text)) {
      report(t('請輸入有效的單行譯文，最多 4000 字元'));
      return;
    }
    doc.update(lines => lines.map(line => line.id === id && line.translation === entry
      ? { ...line, translation: { ...entry, text } } : line), `translation:${id}`);
    setNotice('');
  };
  const removeTranslations = () => {
    if (busy || lock.current || !translationCount) return;
    doc.update(lines => lines.map(line => line.translation ? { ...line, translation: undefined } : line));
    setNotice(t('已刪除 {0} 行譯文，可使用復原還原', translationCount));
    dismissDialogs();
  };
  const insert = () => {
    if (lock.current) return;
    const next = addLine(doc.lines, selectedIndex);
    doc.update(() => next);
    setSelected(next[selectedIndex + 1].id);
  };
  const remove = () => applyLines(removeLine(doc.lines, selectedId), t('已刪除編輯焦點所在行，可使用復原還原'));
  const removeBlank = () => {
    if (canRemoveBlank) applyLines(removeBlankLines(doc.lines), t('已刪除空白行，可使用復原還原'));
  };
  const shiftAll = (delta: number) => {
    applyLines(doc.lines.map(line => ({ ...line, raw: shiftLine(line.raw, delta) })), t('已調整全部時間軸 ') + (delta > 0 ? '+' : '') + delta.toFixed(2) + t(' 秒'));
  };
  const seekLine = (id: string) => {
    const row = rows.find(item => item.id === id);
    if (!row?.parsed.stamps.length) return;
    void audio.playFrom(row.parsed.stamps[0].time - offset / 1000);
  };
  const stopLoop = () => {
    if (loop?.last) audio.element.current?.pause();
    audio.setLoop(null);
    clearLoopSelection();
  };
  const playLoop = (first: LoopPoint, last: LoopPoint) => {
    const bounds = findLoopBounds(timeline, first, last, audio.duration);
    if (!bounds) { report(t('這個循環範圍無法播放，請確認兩端的時間軸和順序。')); return; }
    setError('');
    if (multipleSelected) setSelected(first.id);
    setLoop({ first, last });
    audio.setLoop(bounds);
    void audio.playFrom(bounds.start);
  };
  const loopStart = (id: string, latest = audio.duration) => {
    const cues = timeline.filter(cue => cue.id === id && cue.time < audio.duration && cue.time <= latest);
    const position = audio.element.current?.currentTime ?? audio.time;
    const candidate = cues.filter(cue => cue.time <= position).at(-1) ?? cues[0];
    return candidate && findLoopBounds(timeline, candidate, candidate, audio.duration) ? candidate :
      cues.find(cue => cue.time >= 0);
  };
  const pickLoopStart = (single: boolean) => {
    if (!canLoop) return;
    const first = loopStart(selectedId);
    if (!first) { report(t('目前行沒有可循環播放的時間。')); return; }
    if (single) playLoop(first, first);
    else {
      stopLoop();
      setError('');
      setLoop({ first });
    }
  };
  const pickLoopEnd = () => {
    if (!loop || !pickingLoop || !canLoop || selectedIndex < loopFirstIndex) return;
    const first = timeline.find(cue => cue.id === loop.first.id && cue.stamp === loop.first.stamp);
    if (!first) return;
    const last = first.id === selectedId ? first : timeline.find(cue => cue.id === selectedId && cue.time >= first.time);
    if (!last) { report(t('最後一行的時間早於起點，請選取範圍內較晚的歌詞。')); return; }
    playLoop(first, last);
  };
  const setLoopRange = () => {
    if (!multipleSelected) { pickLoopStart(false); return; }
    if (busy || !audio.ready || selectedTimedCount < 2) return;
    const endId = selectedTimedRows[selectedTimedCount - 1].id;
    const endCues = timeline.filter(cue => cue.id === endId && cue.time < audio.duration);
    const latestEnd = endCues.at(-1);
    const first = latestEnd && loopStart(selectedTimedRows[0].id, latestEnd.time);
    const last = first && endCues.find(cue => cue.time >= first.time);
    if (!first || !last) { report(t('這個循環範圍無法播放，請確認兩端的時間軸和順序。')); return; }
    playLoop(first, last);
  };
  const syncAction = (action: () => void) => {
    if (lock.current) return;
    action();
    editor.current?.focus();
  };
  const insertBlank = () => {
    const playingIndex = rows.findIndex(row => row.id === current?.id);
    syncAction(() => sync.blank(active.has(selectedId) || playingIndex > selectedIndex));
  };
  const changeFollow = (enabled: boolean) => {
    if (lock.current) return;
    if (enabled) sync.resumeFollow();
    setAutoAdvance(enabled);
    editor.current?.focus({ preventScroll: true });
  };
  const showDialog = (kind: Dialog, { id, root = false }: { id?: string; root?: boolean } = {}) => {
    doc.breakGroup();
    setDialogError('');
    if (id) setSelected(id);
    setDraft(kind === 'time' ? rows.find(row => row.id === id)?.parsed.prefix || '' : '');
    audio.element.current?.pause();
    openDialog(kind, root ? 'root' : 'child');
  };
  const closeDialog = () => {
    if (busy) return;
    setDialogError('');
    goBack();
  };
  const applyInfo = (info: SongInfo) => {
    applyLines(writeSongInfo(doc.lines, info), t('已更新歌曲資訊'));
    dismissDialogs();
  };
  const applyDraft = () => {
    if (dialog === 'time') {
      const parsed = parseLine(draft);
      if (draft && (!parsed.stamps.length || parsed.prefix !== draft)) {
        setDialogError(t('請輸入完整時間軸，例如 [00:12.34] 或 [00:12.34][01:24.56]；留白可移除此行時間軸。'));
        return;
      }
      applyLines(doc.lines.map(line => line.id === selectedId
        ? { ...line, raw: draft + parseLine(line.raw).text, timingReview: undefined }
        : line), t('已更新時間軸'));
      dismissDialogs();
    } else if (dialog === 'paste') {
      void run(async () => {
        if (!await canLeave()) return;
        doc.reset(draft.replace(/\r\n|\r|\n/g, '\r\n'), null, false);
        stopLoop();
        sync.reset();
        setSelected('');
        dismissDialogs();
        setNotice(t('已匯入文字，請儲存為新的歌詞檔'));
      });
    }
  };

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || busy || lock.current || dialog || desktopPrompt || !document.hasFocus()) return;
      const element = event.target as HTMLElement;
      const typing = element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName);
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (modifier && key === 's') { event.preventDefault(); void run(async () => { await save(event.shiftKey); }); return; }
      if (modifier && key === 'o') { event.preventDefault(); void openLyrics(); return; }
      if (modifier && key === 'n') { event.preventDefault(); void newDocument(); return; }
      if (typing) return;
      if (modifier && key === 'z') { event.preventDefault(); event.shiftKey ? doc.redo() : doc.undo(); return; }
      if (modifier && key === 'y') { event.preventDefault(); doc.redo(); return; }
      if (modifier && key === 'a' && !event.altKey) {
        event.preventDefault();
        doc.breakGroup();
        setSelection({ focus: selectedId, anchor: selectedId, ids: new Set(rows.map(row => row.id)) });
        return;
      }
      if (modifier || event.altKey) return;
      if (event.shiftKey && (key === 'arrowup' || key === 'arrowdown')) {
        event.preventDefault();
        const next = rows[selectedIndex + (key === 'arrowup' ? -1 : 1)];
        if (next) selectRow(next.id, 'range');
        return;
      }
      if (key === 'escape' && multipleSelected) { event.preventDefault(); selectRow(selectedId); return; }
      if (event.repeat && ['s', 'w', 'r', 'x', 'arrowdown', 'arrowup', 'enter', 'delete'].includes(key)) { event.preventDefault(); return; }
      if (key === 's' || key === 'arrowdown') { event.preventDefault(); syncAction(sync.stamp); }
      else if (key === 'w' || key === 'arrowup') { event.preventDefault(); syncAction(sync.previous); }
      else if (key === 'r') { event.preventDefault(); showDialog('info'); }
      else if (key === 'x' && selectedTimedCount) { event.preventDefault(); showDialog('clear'); }
      else if (key === 'enter' && element.tagName !== 'BUTTON') { event.preventDefault(); insertBlank(); }
      else if (key === 'delete') { event.preventDefault(); syncAction(remove); }
      else if (event.code === 'Space' && element.tagName !== 'BUTTON') { event.preventDefault(); void audio.toggle(); }
      else if (key === 'arrowleft') { event.preventDefault(); audio.seek(audio.time - (event.shiftKey ? 5 : 0.5)); }
      else if (key === 'arrowright') { event.preventDefault(); audio.seek(audio.time + (event.shiftKey ? 5 : 0.5)); }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  });

  const canMark = !busy && audio.ready && selectedRow.parsed.kind !== 'meta';
  const parsedTime = dialog === 'time' ? parseLine(draft) : null;
  const canAdjustTime = parsedTime !== null && parsedTime.stamps.length > 0 && parsedTime.prefix === draft;
  return (
    <div className="app" onDragEnter={dragEnter} onDragLeave={dragLeave} onDragOver={dragOver} onDrop={dropFile}
      onKeyDownCapture={event => {
        if (!pickingLoop || dialog || busy || lock.current || event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        stopLoop();
        editor.current?.focus({ preventScroll: true });
      }}>
      <audio ref={audio.element} src={audio.file?.url} preload="metadata" />
      <main className="workspace" ref={editor} tabIndex={-1}>
        <header className={`workspace-header${controlWindow ? ' custom-titlebar' : ''}`}>
          <div className="document-title">
            <img className="app-logo" src="./branding/lrcraft.svg" width="91" height="22" alt="LRCraft" />
            <span className="document-divider" aria-hidden="true" />
            <span className="document-name" title={doc.file?.path || fileName}>{fileName}</span>
            {dirty && <span className="dirty-dot" role="img" aria-label={t('尚未儲存')} title={t('尚未儲存')}>●</span>}
          </div>
          <div className="header-actions">
            <div className="action-group" role="group" aria-label={t('新增與開啟')}>
              <Button variant="secondary" title={t('新增歌詞（Ctrl N）')} disabled={busy || unavailable} onClick={() => void newDocument()}><FilePlus size={16} />{t('新增歌詞')}</Button>
              <Button variant="secondary" title={t('開啟歌詞（Ctrl O）')} disabled={busy || unavailable} onClick={() => void openLyrics()}><FolderOpen size={16} />{t('開啟歌詞')}</Button>
              <Button variant="secondary" disabled={busy || unavailable} onClick={() => showDialog('paste')}><Upload size={16} />{t('貼上歌詞')}</Button>
              <Button variant="secondary" disabled={busy || unavailable} onClick={() => { void openAudio(); editor.current?.focus({ preventScroll: true }); }}><Music2 size={16} />{audio.file ? t('更換音訊') : t('開啟音訊')}</Button>
            </div>
            <div className="action-group" role="group" aria-label={t('儲存檔案')}>
              <Button variant="secondary" title={t('另存新檔（Ctrl Shift S）')} disabled={busy || unavailable} onClick={() => void run(async () => { await save(true); })}>{t('另存新檔')}</Button>
              <Button variant="primary" title={t('儲存（Ctrl S）')} disabled={busy || unavailable} onClick={() => void run(async () => { await save(); })}>
                {busy ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}{t('儲存')}
              </Button>
            </div>
            <div className="action-group" role="group" aria-label={t('設定與工具')}>
              <Button variant="icon" title={t('設定、工具與操作說明')} disabled={busy} onClick={() => showDialog('tools')}><Settings2 size={16} /></Button>
            </div>
          </div>
          {controlWindow && <div className="window-controls" role="group" aria-label={t('視窗控制')}>
            <Button type="button" className="window-control" aria-label={t('最小化')} title={t('最小化')} onClick={() => controlWindow('minimize')}><Minus size={15} /></Button>
            <Button type="button" className="window-control" aria-label={maximizeLabel} title={maximizeLabel} onClick={() => controlWindow('toggle-maximize')}>
              {maximized ? <Copy size={13} /> : <Square size={13} />}
            </Button>
            <WindowCloseButton onClick={() => controlWindow('close')} />
          </div>}
        </header>

        {(error || unavailable) && (
          <div className="error-banner" role="alert">
            <AlertCircle size={18} /><span>{unavailable ? t('桌面檔案介面尚未連接，請使用 Electron 開啟此應用程式。') : desktopText(error)}</span>
            {!unavailable && <Button title={t('關閉錯誤訊息')} onClick={() => setError('')}><X size={16} /></Button>}
          </div>
        )}
        <Player audio={audio} busy={busy || unavailable} dragging={dragging && !busy && dialog === null}
          focusEditor={() => editor.current?.focus({ preventScroll: true })} />
        <div className="editor-toolbar">
          <div className="action-group" role="group" aria-label={t('復原與重做')}>
            <Button variant="icon" title={t('復原（Ctrl Z）')} disabled={busy || !doc.canUndo} onClick={doc.undo}><Undo2 size={16} /></Button>
            <Button variant="icon" title={t('重做（Ctrl Shift Z）')} disabled={busy || !doc.canRedo} onClick={doc.redo}><Redo2 size={16} /></Button>
          </div>
          <div className="sync-controls">
            <Button variant="secondary" disabled={busy || !sync.canPrevious} onClick={() => syncAction(sync.previous)}>{t('上一句')}<kbd>W / ↑</kbd></Button>
            <Button variant="secondary" title={t('以目前播放時間標記空白段落（Enter）')} disabled={!canMark} onClick={insertBlank}>{t('標記空白段落')}<kbd>Enter</kbd></Button>
            <Button variant="mark" disabled={!canMark} onClick={() => syncAction(sync.stamp)}><Plus size={16} />{t('標記時間')}<kbd>S / ↓</kbd></Button>
            <Button variant="secondary" className="recognition-entry" title={audio.ready ? t('為現有歌詞自動加入時間軸，保留歌詞文字') : t('請先載入音訊與歌詞')} disabled={busy || !audio.ready || unavailable} onClick={() => showDialog('recognition')}><Sparkles size={16} />{t('AI智慧對軸')}</Button>
            <Button variant="secondary" title={t('翻譯現有歌詞，保留時間軸')} disabled={busy || unavailable || !rows.some(row => row.parsed.kind !== 'meta' && row.parsed.text.trim())} onClick={() => showDialog('translation')}><Languages size={16} />{t('AI翻譯')}</Button>
            <Button variant="secondary" className="danger-hover" title={t('清除選取行的時間軸（需確認）')} disabled={busy || !selectedTimedCount} onClick={() => showDialog('clear')}><Eraser size={16} />{t('清除時間軸')}<kbd>X</kbd></Button>
          </div>
          <label className="advance-label"><input type="checkbox" checked={autoAdvance} disabled={busy} onChange={event => changeFollow(event.target.checked)} />{t('滾動編輯焦點')}</label>
        </div>

        <div className="editor-grid">
          <LyricsTable rows={rows} selected={selectedId} selectedIds={selectedIds} active={audio.ready ? active : new Set<string>()} loopRows={loopRows}
            loop={audio.ready ? { picking: pickingLoop, active: Boolean(loopBounds), canStart: canLoop, canEnd: canLoop && selectedIndex >= loopFirstIndex,
              canSetRange: multipleSelected ? selectedTimedCount >= 2 : canLoop, description: loopDescription,
              playLine: () => pickLoopStart(true), pickStart: () => pickLoopStart(false), pickEnd: pickLoopEnd, setRange: setLoopRange, stop: stopLoop } : undefined}
            playingCue={audio.playing ? current : undefined} follow={followPlayback} busy={busy} canSeek={audio.ready}
            canRemoveBlank={canRemoveBlank} hasTranslations={translationCount > 0} hasTimestamps={timed}
            select={selectRow} change={change} changeTranslation={changeTranslation}
            separateTranslation={separateTranslation} removeTranslations={() => showDialog('clear-translations')} editTime={id => showDialog('time', { id })}
            seek={seekLine} insert={insert} remove={remove} removeBlank={removeBlank} clearAll={() => showDialog('clear-all')}
            breakGroup={doc.breakGroup} report={report} />
        </div>

        <footer className="workspace-footer">
          <span className={dirty ? 'status-summary status-dirty' : 'status-summary'}>{busy ? <LoaderCircle size={12} className="spin" /> : <Check size={12} />}{busy ? t('正在處理…') : dirty ? t('尚未儲存') : t('已就緒')}<span className="status-divider" aria-hidden="true" /><span className="encoding-label">{encodingLabel}</span></span>
          <span role="status" aria-live="polite">{focused ? desktopText(notice) : t('點一下視窗，啟用快捷鍵')}</span>
          <Button onClick={() => showDialog('help')} disabled={busy}><Keyboard size={13} />{t('快捷鍵')}</Button>
        </footer>
      </main>

      {dialog === 'update' && updatePrompt && (
        <Modal className="update-prompt" title={t('發現新版')} description={t('LRCraft {0} 已發行', updatePrompt.version)} onClose={closeDialog}>
          <section className="update-notes" aria-labelledby="update-notes-title">
            <h3 id="update-notes-title">{t('更新說明')}</h3>
            <p className="update-notes-content" tabIndex={updatePrompt.notes ? 0 : undefined}>
              {updatePrompt.notes || t('這個版本尚未提供更新說明')}
            </p>
          </section>
          <ModalActions>
            <Button variant="secondary" onClick={closeDialog}>{t('稍後')}</Button>
            <Button variant="primary" onClick={() => showDialog('tools', { root: true })}>{t('查看更新')}</Button>
          </ModalActions>
        </Modal>
      )}
      {dialog === 'info' && <SongInfoDialog lines={doc.lines} metadata={audio.file?.metadata} apply={applyInfo} close={closeDialog} />}
      {dialog === 'translation' && <TranslationWorkspace lines={doc.lines} getRevision={doc.getRevision}
        apply={next => { applyLines(next, t('已套用翻譯歌詞，可使用復原還原')); dismissDialogs(); }}
        commit={(next, revision) => {
          if (lock.current || doc.getRevision() !== revision) return false;
          doc.update(() => next);
          setNotice(t('已套用 Gemini 翻譯，時間軸保留。可用 Ctrl Z 復原'));
          return true;
        }} close={closeDialog} />}
      {dialog === 'recognition' && audio.file && <RecognitionDialog audio={audio.file} lines={doc.lines}
        apply={next => { applyLines(next, t('已用預覽結果覆蓋歌詞，可使用復原還原')); dismissDialogs(); }} close={closeDialog} />}
      {dialog === 'tools' && (
        <ToolsDialog format={doc.format} busy={busy} timed={timed} canClearSelected={selectedTimedCount > 0}
          canCompact={compacted.length < doc.lines.length} error={dialogError}
          update={update} checkUpdate={() => void requestUpdate('checkForUpdate')}
          downloadUpdate={() => void requestUpdate('downloadUpdate')} installUpdate={installUpdate}
          setFormat={doc.setFormat} shift={shiftAll} compact={() => { applyLines(compacted, t('已精簡重複歌詞，可使用復原還原')); dismissDialogs(); }}
          showInfo={() => showDialog('info')} showHelp={() => showDialog('help')} showAbout={() => showDialog('about')} clear={() => showDialog('clear')}
          reset={() => void newDocument(true)} close={closeDialog} />
      )}
      {dialog === 'about' && (
        <Modal title={t('關於 LRCraft')} onClose={closeDialog}>
          <div className="about-brand">
            <img src="./branding/lrcraft.svg" width="220" height="53" alt="LRCraft" />
            <h3>{t('智慧歌詞編輯器')}</h3>
            <p>{t('精準對軸，打造每一句歌詞。')}</p>
            <p>{t('整合歌詞編輯、音訊同步、AI 智慧對軸、AI 翻譯及雙語校對的 Windows 桌面應用程式。')}</p>
            <p lang="en">Intelligent Lyrics Editor · Craft Your Lyrics.</p>
          </div>
          <ModalActions><ModalCloseButton onClick={closeDialog} /></ModalActions>
        </Modal>
      )}
      {(dialog === 'clear' || dialog === 'clear-all') && (
        <ConfirmModal title={dialog === 'clear-all' ? t('刪除全部時間軸？') : t('清除選取行的時間軸？')}
          description={dialog === 'clear-all' ? t('保留歌詞文字、空白行與中繼標籤，只移除可辨識的行首時間軸；此操作可復原。')
            : t('將清除選取範圍內 {0} 行的時間軸，保留歌詞與譯文，此操作可復原。', selectedTimedCount)}
          action={dialog === 'clear-all' ? t('刪除全部時間軸') : t('清除時間軸')} onClose={closeDialog}
          disabled={busy || !(dialog === 'clear-all' ? timedCount : selectedTimedCount)}
          onConfirm={() => {
            const all = dialog === 'clear-all';
            applyLines(clearStamps(doc.lines, all ? undefined : selectedIds), t('已清除 {0} 行時間軸，可使用復原還原', all ? timedCount : selectedTimedCount));
            dismissDialogs();
          }} />
      )}
      {dialog === 'clear-translations' && (
        <ConfirmModal title={t('刪除全部譯文？')} description={t('將刪除目前歌詞檔的 {0} 行譯文，保留原文與時間軸，可使用復原還原', translationCount)}
          action={t('刪除全部譯文')} disabled={busy || !translationCount} onClose={closeDialog} onConfirm={removeTranslations} />
      )}
      {(dialog === 'paste' || dialog === 'time' || dialog === 'help') && (
        <Modal key={dialog} title={dialog === 'paste' ? t('貼上歌詞') : dialog === 'time' ? t('編輯時間軸') : t('操作與快捷鍵')}
          description={dialog === 'paste' ? t('建立 UTF-8（無 BOM）、CRLF 換行的新文件；目前變更會先詢問是否儲存。')
            : dialog === 'time' ? t('第 ') + (selectedIndex + 1) + t(' 行 · ') + (selectedRow.parsed.text || t('空白歌詞'))
              : undefined}
          onClose={closeDialog}>
          {dialog === 'help' ? (
            <>
              <div className="shortcut-list">{shortcuts.map(([key, description]) => <div key={key}><span>{t(description)}</span><kbd>{t(key)}</kbd></div>)}</div>
              <ModalActions><ModalCloseButton onClick={closeDialog} /></ModalActions>
            </>
          ) : (
            <>
              {dialog === 'paste' ? (
                <textarea autoFocus className="paste-input" aria-label={t('歌詞文字')} spellCheck={false} placeholder={t('貼上歌詞，每行一句…')} value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} />
              ) : (
                <>
                  <label className="field-label" htmlFor="timestamp-draft">{t('時間軸（留白可移除）')}</label>
                  <input id="timestamp-draft" autoFocus className="timestamp-input" value={draft} disabled={busy}
                    placeholder={formatStamp(audio.time + offset / 1000)} onChange={event => setDraft(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) applyDraft(); }} />
                  <p className="dialog-note">{t('多時間軸請連續填入，例如 [00:12.34][01:24.56]。')}</p>
                  <div className="adjust-buttons">
                    <TimeAdjustButtons disabled={busy || !canAdjustTime} shift={delta => setDraft(value => shiftLine(value, delta))} />
                  </div>
                </>
              )}
              {dialogError && <DialogError>{dialogError}</DialogError>}
              <ModalActions><Button variant="secondary" disabled={busy} onClick={closeDialog}>{t('取消')}</Button><Button variant="primary" disabled={busy || (dialog === 'paste' && !draft)} onClick={applyDraft}>{t('套用')}</Button></ModalActions>
            </>
          )}
        </Modal>
      )}
      {desktopPrompt && <DesktopPromptModal key={desktopPrompt.id} prompt={desktopPrompt} answer={(index, filename) => {
        setDesktopPrompt(null);
        window.desktop.answerPrompt?.(desktopPrompt.id, index, filename);
      }} />}
    </div>
  );
}
