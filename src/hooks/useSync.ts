import { useMemo, useRef } from 'react';
import type { useAudio } from './useAudio';
import type { useDocument } from './useDocument';
import type { Line } from '../lib/lrc';
import { addLine, formatStamp, parseLine, serialize, stampLine } from '../lib/lrc';

interface Props {
  doc: ReturnType<typeof useDocument>;
  audio: ReturnType<typeof useAudio>;
  selected: string;
  offset: number;
  advance: boolean;
  select(id: string): void;
  report(message: string): void;
  notify(message: string): void;
}

interface Mark { after: Line[]; id: string }

export function useSync({ doc, audio, selected, offset, advance, select, report, notify }: Props) {
  const marks = useRef<Mark[]>([]);
  const retiming = useRef<string | null>(null);
  const index = Math.max(0, doc.lines.findIndex(line => line.id === selected));
  const line = doc.lines[index];
  const previousLine = useMemo(() => doc.lines.slice(0, index).reverse().find(item => parseLine(item.raw).kind !== 'meta'), [doc.lines, index]);

  const currentTime = () => {
    const time = (audio.element.current?.currentTime ?? audio.time) + offset / 1000;
    if (time < 0) { report('目前播放位置加上 offset 後小於零，請移動播放位置或調整 offset。'); return null; }
    return time;
  };

  const record = (next: Line[]) => {
    if (serialize(next) === serialize(doc.lines) &&
        next.every((item, index) => item.timingReview === doc.lines[index]?.timingReview)) return;
    doc.update(() => next);
    marks.current = [...marks.current.slice(-99), { after: next, id: selected }];
  };

  const stamp = () => {
    if (!audio.ready || parseLine(line.raw).kind === 'meta') return;
    const time = currentTime();
    if (time === null) return;
    const next = doc.lines.map(item => {
      if (item.id !== selected) return item;
      const pending = item.timingReview?.includes(0) ? item.timingReview.filter(index => index > 0) : item.timingReview;
      return { ...item, raw: stampLine(item.raw, time), timingReview: pending?.length ? pending : undefined };
    });
    record(next);
    retiming.current = null;
    if (advance) {
      const following = doc.lines.slice(index + 1).find(item => parseLine(item.raw).kind !== 'meta');
      if (following) select(following.id);
    }
    notify('已標記時間');
  };

  const blank = (after: boolean) => {
    if (!audio.ready || parseLine(line.raw).kind === 'meta') return;
    const time = currentTime();
    if (time === null) return;
    const append = index === doc.lines.length - 1;
    const position = after || append ? index + 1 : index;
    const next = addLine(doc.lines, position - 1);
    next[position] = { ...next[position], raw: formatStamp(time) };
    record(next);
    if (append) select(next[position].id);
    notify(append ? '已在最後一行下方新增空白段落' : after ? '已在目前行下方新增空白段落' : '已插入空白段落；下一句歌詞保持選取');
  };

  const previous = () => {
    const mark = marks.current.at(-1);
    const markedIndex = mark ? doc.lines.findIndex(item => item.id === mark.id) : -1;
    const following = markedIndex < 0 ? undefined : doc.lines.slice(markedIndex + 1).find(item => parseLine(item.raw).kind !== 'meta');
    let lines = doc.lines;
    let id = previousLine?.id || selected;
    const undoMark = mark && mark.after === doc.lines && (mark.id === selected || following?.id === selected) ? mark : undefined;
    if (undoMark) {
      lines = doc.undoLines || doc.lines;
      marks.current.pop();
      id = undoMark.id;
    }
    const targetLine = lines.find(item => item.id === id);
    const parsed = targetLine ? parseLine(targetLine.raw) : null;
    const clearTime = audio.ready && parsed && parsed.kind !== 'meta' && parsed.stamps.length > 0;
    if (clearTime) {
      lines = lines.map(item => item.id === id ? { ...item, raw: parsed.text, timingReview: undefined } : item);
      doc.update(() => lines);
    } else if (undoMark) doc.undo();
    retiming.current = audio.ready ? id : null;
    select(id);
    const target = lines.findIndex(item => item.id === id);
    const above = lines.slice(0, Math.max(0, target)).reverse().find(item => parseLine(item.raw).kind !== 'meta');
    const stamp = above ? parseLine(above.raw).stamps[0] : undefined;
    void audio.playFrom(stamp ? stamp.time - offset / 1000 : 0);
    notify(stamp ? '已返回待重標行，從上行時間重播；重新標記前保留選取' : '上行未標記或已在開頭，從頭重播；重新標記前保留選取');
  };

  return {
    stamp, blank, previous,
    isRetiming: () => retiming.current === selected && audio.ready && parseLine(line.raw).stamps.length === 0,
    resumeFollow: () => { retiming.current = null; },
    canPrevious: audio.ready || !!previousLine || marks.current.at(-1)?.after === doc.lines,
    reset: () => { marks.current = []; retiming.current = null; }
  };
}
