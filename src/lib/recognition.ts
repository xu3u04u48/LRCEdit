import type { LyricTiming } from '../desktop';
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
    return { ...line, raw: stamp + parsed.text };
  });
}
