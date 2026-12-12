// Matching keys are transient. Original lyric strings are returned untouched.
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, value => String.fromCharCode(value.charCodeAt(0) - 0x60));
}

function characters(text) {
  return Array.from(normalize(text)).filter(value => /[\p{L}\p{N}]/u.test(value));
}

function timedCharacters(words) {
  const target = [];
  for (const word of words) {
    const values = characters(word.text);
    for (const [index, value] of values.entries()) {
      // A segment start only anchors its first character; later characters lack their own time.
      target.push({ value, start: index > 0 && word.atSegmentStart ? null : word.start, end: word.end,
        tokenStart: index === 0, phraseStart: index === 0 && word.phraseStart, segment: word.segment });
      if (target.length > 40000) throw new Error('音訊時間資料過長，請分段對時。');
    }
  }
  return target;
}

function anchorPattern(text) {
  const parts = normalize(text).trim().split(/\s+/);
  const head = parts[0].match(/^[a-z]{3,}[\p{Script=Hiragana}\p{Script=Han}]/u)?.[0];
  if (!head || parts.length < 2) return null;
  const tail = characters(parts.at(-1));
  if (tail.length < 4 || !tail.every(value => japanese.test(value))) return null;
  return { head, tail: tail.join(''), length: tail.length };
}

function matchAnchors(range, mapped, target, opening) {
  const { head, length } = range.pattern;
  const tailMatches = [];
  for (let i = range.start + range.length - length; i < range.start + range.length; i++) {
    if (mapped[i] >= 0) tailMatches.push(mapped[i]);
  }
  if (!tailMatches.length) return null;
  const first = tailMatches[0];
  const last = tailMatches.at(-1);
  if (last - first + 1 > length + 2) return null;
  const tailStart = target[first].start;
  const end = target[last].end ?? target[last].start;
  if (tailStart === null || !Number.isFinite(end)) return null;
  const maxSpan = Math.min(12, Math.max(6, range.length * .6));
  let anchor = null;
  const prefix = Array.from(head);
  const leadLength = opening.length - target.length;
  const tailIndex = first + leadLength;
  for (let i = tailIndex - prefix.length; i >= Math.max(0, tailIndex - 80); i--) {
    const token = opening[i];
    if (token.start === null) continue;
    if (end - token.start > maxSpan) break;
    if (i + prefix.length <= leadLength) break;
    if (!token.tokenStart || token.start >= tailStart || !prefix.every((value, offset) => opening[i + offset].value === value)) continue;
    if (anchor) return null;
    anchor = { start: token.start, end };
  }
  return anchor;
}

function findPrefixStart(from, firstMatch, paired, target, previousMatch) {
  const matchIndex = paired[firstMatch];
  const match = target[matchIndex];
  let earliest = matchIndex;
  for (let i = firstMatch - 1; i >= from; i--) {
    const index = paired[i];
    if (index < 0) continue;
    if (index !== earliest - 1 || target[index].segment !== match.segment) break;
    earliest = index;
  }
  if (earliest === matchIndex) return null;

  // The first timed token in the aligned prefix can be a misheard word.
  // Prefer a marked phrase boundary when the alignment runs into preceding words.
  let start = target[earliest].tokenStart ? target[earliest].start : null;
  for (let i = earliest; i < matchIndex; i++) {
    const token = target[i];
    if (token.phraseStart && Number.isFinite(token.start)) {
      start = token.start;
      break;
    }
  }
  const previousStart = target[previousMatch]?.start;
  if (!Number.isFinite(start) || (Number.isFinite(previousStart) && start <= previousStart) ||
      (Number.isFinite(match.start) && start >= match.start)) return null;
  return start;
}

function endingTime(index, target) {
  const token = target[index];
  if (!token || !Number.isFinite(token.start) || !Number.isFinite(token.end) || token.end <= token.start ||
      (target[index + 1] && !target[index + 1].tokenStart)) return undefined;
  return token.end;
}

function timedSuffix(range, mapped, target, end) {
  const last = range.start + range.length - 1;
  if (end === undefined) return;
  let first = last;
  while (first > range.start && mapped[first - 1] >= 0 && mapped[first - 1] === mapped[first] - 1 &&
         target[mapped[first - 1]].segment === target[mapped[last]].segment) first--;
  if (first === range.start) return;

  while (last - first >= 2) {
    const token = target[mapped[first]];
    if (token.tokenStart && Number.isFinite(token.start) && token.start < target[mapped[last]].start) {
      return { start: token.start, end, chars: last - first + 1, missing: first - range.start };
    }
    first++;
  }
}

async function alignLyrics(lyrics, words, { check, progress, strict = false, language, leadIn = [], reading = false }) {
  const japaneseRetry = strict && language === 'ja';
  const source = [];
  const tails = new Map();
  const readings = new Map();
  const ranges = lyrics.map(line => {
    const start = source.length;
    const text = reading ? line.matchText ?? line.text : line.text;
    const values = characters(text);
    source.push(...values);
    const readingKey = reading ? values.join('') : undefined;
    if (reading) readings.set(readingKey, (readings.get(readingKey) ?? 0) + 1);
    const pattern = japaneseRetry ? anchorPattern(text) : null;
    if (pattern) tails.set(pattern.tail, (tails.get(pattern.tail) ?? 0) + 1);
    return { start, length: values.length, pattern, readingKey };
  });
  if (source.length > 20000) throw new Error('歌詞過長，請分段對時；目前文件未修改。');
  const target = timedCharacters(words);
  const opening = japaneseRetry && leadIn.length ? [...timedCharacters(leadIn), ...target] : target;
  if (!source.length || !target.length) throw new Error('沒有足夠的歌詞文字或音訊時間資料可供對時。');
  const width = target.length + 1;
  const cells = (source.length + 1) * width;
  if (cells > 40000000) throw new Error('歌詞或音訊過長，請分段對時；目前文件未修改。');
  const trace = new Uint8Array(cells);
  let previous = new Int32Array(width);
  let current = new Int32Array(width);
  // Free leading/trailing audio allows instrumental introductions and outros.
  for (let i = 1; i <= source.length; i++) {
    check();
    current[0] = -2 * i;
    trace[i * width] = 2;
    for (let j = 1; j < width; j++) {
      const character = target[j - 1];
      const score = character.start === null ? 2 : 3;
      // Keep tied substitutions for timing. Only identical characters count as matches.
      const diagonal = previous[j - 1] + (source[i - 1] === character.value ? score : -2);
      const missing = previous[j] - 2;
      const extra = current[j - 1] - 1;
      if (diagonal >= missing && diagonal >= extra) {
        current[j] = diagonal;
        trace[i * width + j] = 1;
      } else if (missing >= extra) {
        current[j] = missing;
        trace[i * width + j] = 2;
      } else {
        current[j] = extra;
        trace[i * width + j] = 3;
      }
    }
    [previous, current] = [current, previous];
    if (i % 32 === 0) {
      progress(Math.floor(i / source.length * 99));
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  check();
  let column = 0;
  for (let j = 1; j < width; j++) if (previous[j] > previous[column]) column = j;
  const mapped = new Int32Array(source.length).fill(-1);
  const paired = new Int32Array(source.length).fill(-1);
  let row = source.length;
  while (row > 0) {
    const direction = trace[row * width + column];
    if (direction === 1) {
      paired[row - 1] = column - 1;
      if (source[row - 1] === target[column - 1].value) mapped[row - 1] = column - 1;
      row--;
      column--;
    } else if (direction === 2 || column === 0) row--;
    else column--;
  }
  let previousMatch = -1;
  let previousStart = -1;
  return lyrics.map((line, index) => {
    const range = ranges[index];
    let count = 0;
    let first = -1;
    let last = -1;
    for (let i = 0; i < range.length; i++) {
      const match = mapped[range.start + i];
      if (match < 0) continue;
      if (first < 0) first = i;
      last = match;
      count++;
    }
    const confidence = range.length ? Math.round(count * 100 / range.length) : 0;
    const firstMatchStart = first >= 0 ? target[mapped[range.start + first]].start : null;
    const prefixStart = first > 0 ?
      findPrefixStart(range.start, range.start + first, paired, target, previousMatch) : null;
    if (last >= 0) previousMatch = last;
    const start = first > 0 ? prefixStart : firstMatchStart;
    const end = last >= 0 ? target[last].start ?? target[last].end : null;
    const maxSpan = strict ? Math.max(6, range.length) : Math.max(30, range.length * 2);
    const reasons = [];
    if (first < 0) reasons.push('no-match');
    if (reading && readings.get(range.readingKey) > 1) reasons.push('ambiguous-reading');
    if (!Number.isFinite(start) || !Number.isFinite(end)) reasons.push('no-timing');
    else if (start <= previousStart) reasons.push('time-order');
    else if (end < start || end - start > maxSpan) reasons.push('span');
    const accepted = reasons.length === 0;
    const candidate = !accepted && range.pattern && tails.get(range.pattern.tail) === 1 && !reasons.includes('ambiguous-reading') ?
      matchAnchors(range, mapped, target, index === 0 ? opening : target) : null;
    const anchor = candidate && candidate.start > previousStart ? candidate : null;
    const alignedStart = accepted ? start : anchor?.start ?? null;
    if (alignedStart !== null) previousStart = alignedStart;
    const lineEnd = range.length ? endingTime(mapped[range.start + range.length - 1], target) : undefined;
    const suffix = alignedStart === null && first > 0 && reasons.length === 1 && reasons[0] === 'no-timing' ?
      timedSuffix(range, mapped, target, lineEnd) : undefined;
    return { id: line.id, text: line.text, start: alignedStart,
      end: accepted ? target[last].end ?? end : anchor?.end ?? null,
      confidence, evidence: { chars: count, total: range.length, first: first < 0 ? null : first + 1, start, end,
        lineEnd, suffix,
        ...(first > 0 ? { firstMatchStart, prefixStart: prefixStart ?? undefined } : {}),
        anchors: anchor ?? undefined, reading: range.readingKey, reasons } };
  });
}

module.exports = { alignLyrics, characters };
