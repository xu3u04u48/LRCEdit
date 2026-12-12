import type { LyricTiming, SavedTimingReview } from '../desktop';
import { formatStamp, getOffset, parseLine } from './lrc';
import type { Line } from './lrc';

// Alignment replaces the complete timestamp prefix, preserving the original text and ending.
export function alignmentLines(lines: Line[], matches: LyricTiming[]): Line[] {
  const timings = new Map(matches.map(match => [match.id, match]));
  const offset = getOffset(lines) / 1000;
  return lines.map(line => {
    const parsed = parseLine(line.raw);
    const match = timings.get(line.id);
    if (parsed.kind === 'meta' || !parsed.text.trim() || !match || match.text !== parsed.text ||
        match.start === null || !Number.isFinite(match.start) || match.start < 0 || match.start + offset < 0) return line;
    const first = parsed.stamps[0];
    const stamp = formatStamp(match.start + offset, first?.precision ?? 2);
    const raw = stamp + parsed.text;
    if (raw === line.raw && Boolean(line.timingReview?.length) === Boolean(match.repaired)) return line;
    return { ...line, raw, timingReview: match.repaired ? [0] : undefined };
  });
}

export function timingReviewRecords(lines: Line[]): SavedTimingReview[] {
  return lines.flatMap((line, index) => line.timingReview?.length ? [{ index, raw: line.raw, stamps: line.timingReview }] : []);
}

export function restoreTimingReviews(lines: Line[], loaded: Line[], records: SavedTimingReview[] = []): Line[] {
  if (!records.length) return lines;
  const pending = new Map(records.map(record => [record.index, record]));
  return lines.map((line, index) => {
    const record = pending.get(index);
    if (!record || (record.raw !== line.raw && record.raw !== loaded[index]?.raw)) return line;
    const count = parseLine(line.raw).stamps.length;
    const stamps = record.stamps.filter(stamp => stamp < count);
    return stamps.length ? { ...line, timingReview: stamps } : line;
  });
}
