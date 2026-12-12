import { useCallback, useMemo, useRef, useState } from 'react';
import type { FileInfo, Format, SavedTimingReview } from '../desktop';
import { parseLines, serialize } from '../lib/lrc';
import type { Line } from '../lib/lrc';
import { exportGemini, geminiRecords, restoreGemini } from '../lib/gemini';
import { restoreTimingReviews, timingReviewRecords } from '../lib/recognition';

interface History {
  past: Line[][];
  present: Line[];
  future: Line[][];
  group: string | null;
}

interface RestoreOptions { translations?: unknown; timingReviews?: SavedTimingReview[]; draftFormat?: Format }

const defaultFormat: Format = { encoding: 'utf-8', bom: false };

export function useDocument() {
  const [history, setHistory] = useState<History>(() => ({ past: [], present: parseLines(''), future: [], group: null }));
  const [file, setFile] = useState<FileInfo | null>(null);
  const [saved, setSaved] = useState('');
  const [savedTranslations, setSavedTranslations] = useState('[]');
  const [savedTimingReviews, setSavedTimingReviews] = useState('[]');
  const [format, setFormat] = useState<Format>(defaultFormat);
  const [savedFormat, setSavedFormat] = useState<Format>(defaultFormat);
  const [recovered, setRecovered] = useState(false);
  const revision = useRef(0);
  const getRevision = useCallback(() => revision.current, []);
  const text = useMemo(() => exportGemini(history.present), [history.present]);
  const translations = useMemo(() => JSON.stringify(geminiRecords(history.present)), [history.present]);
  const timingReviews = useMemo(() => timingReviewRecords(history.present), [history.present]);
  const timingReviewKey = useMemo(() => JSON.stringify(timingReviews), [timingReviews]);
  const dirty = recovered || text !== saved || translations !== savedTranslations || timingReviewKey !== savedTimingReviews ||
    format.encoding !== savedFormat.encoding || format.bom !== savedFormat.bom;

  const update = useCallback((change: (lines: Line[]) => Line[], key?: string) => {
    revision.current++;
    setHistory(previous => {
      const next = change(previous.present);
      if (serialize(next) === serialize(previous.present) &&
          JSON.stringify(next.map(line => line.translation)) === JSON.stringify(previous.present.map(line => line.translation)) &&
          JSON.stringify(next.map(line => line.timingReview)) === JSON.stringify(previous.present.map(line => line.timingReview))) return previous;
      const merge = key !== undefined && previous.group === key;
      return {
        past: merge ? previous.past : [...previous.past.slice(-99), previous.present],
        present: next,
        future: [],
        group: key ?? null
      };
    });
  }, []);

  const reset = useCallback((content: string, info: FileInfo | null = null, isSaved = true, options: RestoreOptions = {}) => {
    revision.current++;
    const { translations, timingReviews, draftFormat } = options;
    const loaded = parseLines(content);
    const present = restoreTimingReviews(restoreGemini(loaded, translations, Boolean(info && isSaved)), loaded, timingReviews);
    setHistory({ past: [], present, future: [], group: null });
    setFile(info);
    setSaved(isSaved ? content : '');
    setSavedTranslations(isSaved ? JSON.stringify(geminiRecords(present)) : '[]');
    setSavedTimingReviews(isSaved ? JSON.stringify(timingReviewRecords(present)) : '[]');
    setFormat(draftFormat || info?.format || defaultFormat);
    setSavedFormat(info?.format || defaultFormat);
    setRecovered(Boolean(draftFormat));
  }, []);

  const markSaved = useCallback((info: FileInfo, content: string) => {
    setHistory(previous => ({ ...previous, group: null }));
    setFile(info);
    setSaved(content);
    setSavedTranslations(translations);
    setSavedTimingReviews(timingReviewKey);
    setFormat(info.format);
    setSavedFormat(info.format);
    setRecovered(false);
  }, [translations, timingReviewKey]);

  const undo = useCallback(() => {
    revision.current++;
    setHistory(previous => {
      const present = previous.past.at(-1);
      return present ? {
        past: previous.past.slice(0, -1), present,
        future: [previous.present, ...previous.future], group: null
      } : previous;
    });
  }, []);

  const redo = useCallback(() => {
    revision.current++;
    setHistory(previous => {
      const present = previous.future[0];
      return present ? {
        past: [...previous.past, previous.present], present,
        future: previous.future.slice(1), group: null
      } : previous;
    });
  }, []);

  const breakGroup = useCallback(() => {
    setHistory(previous => previous.group ? { ...previous, group: null } : previous);
  }, []);

  return {
    lines: history.present, text, file, format, setFormat, dirty, timingReviews, update, reset, markSaved, undo, redo, getRevision,
    undoLines: history.past.at(-1),
    canUndo: history.past.length > 0, canRedo: history.future.length > 0, breakGroup
  };
}
