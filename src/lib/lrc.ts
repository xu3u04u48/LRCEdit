export interface Line {
  id: string;
  raw: string;
  ending: string;
  timingReview?: number[];
  translation?: { source: string; text: string; target: string };
}

export interface Stamp {
  raw: string;
  time: number;
  precision: number;
}

export interface ParsedLine {
  kind: 'lyric' | 'meta' | 'plain' | 'blank';
  stamps: Stamp[];
  prefix: string;
  text: string;
}

export type SongInfo = Record<'ti' | 'ar' | 'al' | 'by', string>;

export function parseLines(text: string): Line[] {
  const parts = text.split(/(\r\n|\n|\r)/);
  const lines: Line[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push({ id: crypto.randomUUID(), raw: parts[i], ending: parts[i + 1] || '' });
  }
  return lines;
}

export function serialize(lines: Line[]): string {
  return lines.map(line => line.raw + line.ending).join('');
}

export function parseLine(raw: string): ParsedLine {
  const stamps: Stamp[] = [];
  let prefix = '';
  let rest = raw;
  while (true) {
    const match = /^\[(\d+):([0-5]\d)(?:\.(\d{1,3}))?\]/.exec(rest);
    if (!match) break;
    const time = Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] || '0'}`);
    if (!Number.isFinite(time) || time > Number.MAX_SAFE_INTEGER / 1000) break;
    stamps.push({ raw: match[0], time, precision: match[3]?.length ?? 0 });
    prefix += match[0];
    rest = rest.slice(match[0].length);
  }
  const kind = stamps.length ? 'lyric' : /^\[[a-zA-Z][\w-]*:[^\r\n]*\]$/.test(raw) ? 'meta' : raw.length ? 'plain' : 'blank';
  return { kind, stamps, prefix, text: rest };
}

export function formatStamp(time: number, precision = 2): string {
  const scale = 10 ** precision;
  const units = Math.round(Math.max(0, time) * scale);
  const minutes = Math.floor(units / (60 * scale));
  const seconds = Math.floor(units / scale) % 60;
  const fraction = precision ? `.${String(units % scale).padStart(precision, '0')}` : '';
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${fraction}]`;
}

export function displayTime(time: number, precise = false): string {
  if (!Number.isFinite(time)) return precise ? '00:00.00' : '00:00';
  return formatStamp(time, precise ? 2 : 0).slice(1, -1);
}

export function stampLine(raw: string, time: number): string {
  const parsed = parseLine(raw);
  if (parsed.kind === 'meta') return raw;
  const precision = parsed.stamps[0]?.precision ?? 2;
  // A newly recorded time always has enough precision for interactive timing.
  const stamp = formatStamp(time, Math.max(2, precision));
  return parsed.stamps.length ? stamp + raw.slice(parsed.stamps[0].raw.length) : stamp + raw;
}

export function shiftLine(raw: string, delta: number): string {
  const parsed = parseLine(raw);
  if (!parsed.stamps.length) return raw;
  return parsed.stamps.map(stamp => formatStamp(stamp.time + delta, Math.max(stamp.precision, 2))).join('') + parsed.text;
}

export function getOffset(lines: Line[]): number {
  let offset = 0;
  for (const line of lines) {
    const match = /^\[offset:([+-]?\d+)\]$/i.exec(line.raw);
    if (match && Number.isSafeInteger(Number(match[1]))) offset = Number(match[1]);
  }
  return offset;
}

export function preferredEnding(lines: Line[]): string {
  return lines.find(line => line.ending)?.ending || '\r\n';
}

export function addLine(lines: Line[], index: number): Line[] {
  const next = lines.map(line => ({ ...line }));
  const ending = preferredEnding(lines);
  const position = Math.min(next.length, Math.max(0, index + 1));
  if (position === next.length && next.length) next[next.length - 1].ending ||= ending;
  next.splice(position, 0, { id: crypto.randomUUID(), raw: '', ending: position < lines.length ? ending : '' });
  return next;
}

export function removeLine(lines: Line[], id: string): Line[] {
  if (lines.length === 1) return [{ ...lines[0], raw: '', ending: '', timingReview: undefined }];
  const index = lines.findIndex(line => line.id === id);
  if (index < 0) return lines;
  const next = lines.filter(line => line.id !== id).map(line => ({ ...line }));
  if (index === lines.length - 1) next[next.length - 1].ending = '';
  return next;
}

export function isBlankLine(line: Line): boolean {
  return !line.raw.trim() && !(line.translation?.source === line.raw && line.translation.text.trim());
}

export function removeBlankLines(lines: Line[]): Line[] {
  const next = lines.filter(line => !isBlankLine(line));
  if (!next.length) return [{ ...lines[0], raw: '', ending: '', timingReview: undefined }];
  const last = next.length - 1;
  if (next[last].ending) next[last] = { ...next[last], ending: '' };
  return next;
}

export function clearStamps(lines: Line[], selected?: ReadonlySet<string>): Line[] {
  return lines.map(line => {
    if (selected && !selected.has(line.id)) return line;
    const parsed = parseLine(line.raw);
    return parsed.stamps.length ? { ...line, raw: parsed.text, timingReview: undefined } : line;
  });
}

export function readSongInfo(lines: Line[]): SongInfo {
  const info: SongInfo = { ti: '', ar: '', al: '', by: '' };
  const found = new Set<string>();
  for (const line of lines) {
    const match = /^\[(ti|ar|al|by):([^\r\n]*)\]$/i.exec(line.raw);
    if (!match) continue;
    const key = match[1].toLowerCase() as keyof SongInfo;
    if (!found.has(key)) info[key] = match[2];
    found.add(key);
  }
  return info;
}

export function writeSongInfo(lines: Line[], info: SongInfo): Line[] {
  const found = new Set<string>();
  const next = lines.map(line => {
    const match = /^\[(ti|ar|al|by):([^\r\n]*)\]$/i.exec(line.raw);
    if (!match) return line;
    const key = match[1].toLowerCase() as keyof SongInfo;
    if (found.has(key)) return line;
    found.add(key);
    return info[key] === match[2] ? line : { ...line, raw: `[${match[1]}:${info[key]}]` };
  });
  const ending = preferredEnding(lines);
  const added = (Object.keys(info) as (keyof SongInfo)[]).filter(key => !found.has(key) && info[key] !== '')
    .map(key => ({ id: crypto.randomUUID(), raw: `[${key}:${info[key]}]`, ending }));
  return [...added, ...next];
}

export function compactLyrics(lines: Line[]): Line[] {
  const next: Line[] = [];
  const first = new Map<string, number>();
  for (const line of lines) {
    const parsed = parseLine(line.raw);
    if (!parsed.stamps.length || parsed.text.trim() === '') { next.push(line); continue; }
    const key = JSON.stringify([parsed.text, line.translation?.source === parsed.text ? line.translation : null]);
    const index = first.get(key);
    if (index === undefined) {
      first.set(key, next.length);
      next.push(line);
    } else {
      const original = next[index];
      const { prefix, stamps } = parseLine(original.raw);
      const timingReview = line.timingReview?.length
        ? [...(original.timingReview || []), ...line.timingReview.map(stamp => stamp + stamps.length)]
        : original.timingReview;
      next[index] = { ...original, raw: prefix + parsed.prefix + parsed.text, timingReview };
    }
  }
  if (next.length !== lines.length && next.length) {
    const last = next.length - 1;
    next[last] = { ...next[last], ending: lines[lines.length - 1].ending };
  }
  return next;
}
