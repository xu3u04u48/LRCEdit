const path = require('node:path');
const { characters } = require('./align.cjs');

const han = /\p{Script=Han}/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const content = /[\p{L}\p{N}]/u;

function readingParts(tokenizer, text) {
  const literal = [{ surface: text, reading: text }];
  if (!han.test(text)) return literal;
  const parts = [];
  let offset = 0;
  for (const token of tokenizer.tokenize(text)) {
    const surface = token.surface_form;
    // Check the token text against the input before using its span as a timing reference.
    if (!surface || !text.startsWith(surface, offset)) return literal;
    const reading = han.test(surface) && typeof token.reading === 'string' && kana.test(token.reading) ? token.reading : surface;
    parts.push({ surface, reading });
    offset += surface.length;
  }
  return offset === text.length ? parts : literal;
}

function readingSupport(context, text, before, after) {
  if (!text) return 0;
  let best = 0;
  for (let from = context.indexOf(text); from >= 0; from = context.indexOf(text, from + 1)) {
    let left = 0;
    let right = 0;
    while (left < before.length && context[from - left - 1] === before[before.length - left - 1]) left++;
    while (right < after.length && context[from + text.length + right] === after[right]) right++;
    best = Math.max(best, left + right);
    if (best === before.length + after.length) break;
  }
  return best;
}

function contextualParts(tokenizer, text, parts, context) {
  if (!han.test(text) || !context) return parts;
  const boundaries = new Map([[0, 0]]);
  const keyOffsets = [0];
  const keys = parts.map(part => characters(part.reading).join(''));
  const key = keys.join('');
  let position = 0;
  for (const [index, part] of parts.entries()) {
    position += part.surface.length;
    boundaries.set(position, index + 1);
    keyOffsets.push(keyOffsets.at(-1) + keys[index].length);
  }
  const codeUnits = [0];
  for (const value of text) codeUnits.push(codeUnits.at(-1) + value.length);

  const choices = new Map();
  for (const nodes of tokenizer.getLattice(text).nodes_end_at) {
    for (const node of nodes ?? []) {
      if (node.type !== 'KNOWN' || !han.test(node.surface_form)) continue;
      const offset = codeUnits[node.start_pos - 1];
      const first = boundaries.get(offset);
      const last = boundaries.get(offset + node.surface_form.length);
      if (first === undefined || last === undefined || !text.startsWith(node.surface_form, offset)) continue;
      const reading = tokenizer.token_info_dictionary.getFeatures(node.name)?.split(',')[8];
      if (!reading || !kana.test(reading)) continue;
      const start = keyOffsets[first];
      const end = keyOffsets[last];
      const alternative = characters(reading).join('');
      const current = key.slice(start, end);
      if (!alternative || alternative === current) continue;

      const before = key.slice(Math.max(0, start - 6), start);
      const after = key.slice(end, end + 6);
      const strength = readingSupport(context, alternative, before, after);
      if (!strength || alternative.length + strength < 4) continue;
      const improvement = strength - readingSupport(context, current, before, after);
      if (improvement <= 0) continue;
      const previous = choices.get(first);
      if (!previous || improvement > previous.improvement) {
        choices.set(first, { last, reading, alternative, surface: node.surface_form, improvement });
      } else if (improvement === previous.improvement && (last !== previous.last || alternative !== previous.alternative)) {
        previous.ambiguous = true;
      }
    }
  }
  if (!choices.size) return parts;
  const result = [];
  for (let i = 0; i < parts.length;) {
    const choice = choices.get(i);
    if (!choice || choice.ambiguous) { result.push(parts[i++]); continue; }
    result.push({ surface: choice.surface, reading: choice.reading });
    i = choice.last;
  }
  return result;
}

function timedPart(word, text, prefix, end = word.end, reading = false) {
  return { ...word, text, end, start: content.test(prefix) ? null : word.start, atSegmentStart: reading || word.atSegmentStart };
}

function readSegment(words, texts, parts) {
  const offsets = [0];
  if (!parts.some(part => part.surface !== part.reading)) return words;
  for (const text of texts) offsets.push(offsets.at(-1) + text.length);

  const result = [];
  let from = 0;
  let first = 0;
  for (const part of parts) {
    const to = from + part.surface.length;
    while (offsets[first + 1] <= from) first++;
    let last = first;
    while (offsets[last + 1] < to) last++;
    if (part.surface !== part.reading) {
      const prefix = texts[first].slice(0, from - offsets[first]);
      const end = Math.max(words[first].end, words[last].end);
      // A reading can contain more kana than the original surface form. Only its onset has a known time.
      result.push(timedPart(words[first], part.reading, prefix, end, true));
    } else {
      for (let i = first; i <= last; i++) {
        const start = Math.max(0, from - offsets[i]);
        const text = texts[i].slice(start, to - offsets[i]);
        if (content.test(text)) result.push(timedPart(words[i], text, texts[i].slice(0, start)));
      }
    }
    from = to;
    first = last;
  }
  return result;
}

function readingContext(groups) {
  return groups.map(group => characters(group.parts.map(part => part.reading).join('')).join('')).join('\n');
}

function openingHints(sources) {
  const hints = new Set();
  for (const { parts } of sources) {
    const text = characters(parts.map(part => part.reading).join('')).join('');
    const opening = text.match(/^[\p{Script=Hiragana}ー]{3,8}/u)?.[0];
    if (opening) hints.add(opening);
    if (hints.size === 4) break;
  }
  return [...hints].join('、');
}

async function loadJapaneseReader() {
  const kuromoji = require('kuromoji');
  const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
  const tokenizer = await new Promise((resolve, reject) => {
    kuromoji.builder({ dicPath }).build((error, value) => error ? reject(error) : resolve(value));
  });

  async function prepare(lyrics, check) {
    const sources = [];
    for (const line of lyrics) {
      check();
      const text = line.text.normalize('NFKC');
      sources.push({ line, text, parts: readingParts(tokenizer, text) });
      if (sources.length % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    check();
    return { hints: openingHints(sources), compare: (words, check) => compare(sources, words, check) };
  }

  async function compare(sources, words, check) {
    const segments = [];
    for (let first = 0; first < words.length;) {
      check();
      let last = first + 1;
      while (last < words.length && words[last].segment === words[first].segment) last++;
      const segment = words.slice(first, last);
      const texts = segment.map(word => word.text.normalize('NFKC'));
      const text = texts.join('');
      segments.push({ segment, texts, text, parts: readingParts(tokenizer, text) });
      first = last;
      if (segments.length % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    const written = readingContext(sources);
    const spoken = readingContext(segments);
    const lines = [];
    for (const { line, text, parts } of sources) {
      check();
      const matchText = contextualParts(tokenizer, text, parts, spoken).map(part => part.reading).join('');
      lines.push(matchText === text ? line : { ...line, matchText });
      if (lines.length % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    const readings = [];
    let changed = lines.some((line, index) => line !== sources[index].line);
    for (const [index, { segment, texts, text, parts }] of segments.entries()) {
      check();
      const read = readSegment(segment, texts, contextualParts(tokenizer, text, parts, written));
      changed ||= read !== segment;
      readings.push(...read);
      if ((index + 1) % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    check();
    return changed ? { lyrics: lines, words: readings } : null;
  }

  return prepare;
}

module.exports = { loadJapaneseReader };
