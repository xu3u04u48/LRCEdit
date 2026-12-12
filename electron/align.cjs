// Matching keys are transient. Original lyric strings are returned untouched.
function characters(text) {
  return Array.from(text.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, value => String.fromCharCode(value.charCodeAt(0) - 0x60)))
    .filter(value => /[\p{L}\p{N}]/u.test(value));
}

async function alignLyrics(lyrics, words, { check, progress }) {
  const source = [];
  const ranges = lyrics.map(line => {
    const start = source.length;
    source.push(...characters(line.text));
    return { start, length: source.length - start };
  });
  if (source.length > 20000) throw new Error('歌詞過長，請分段對時；目前文件未修改。');
  const target = [];
  for (const word of words) {
    for (const value of characters(word.text)) {
      target.push({ value, start: word.start });
      if (target.length > 40000) throw new Error('音訊時間資料過長，請分段對時。');
    }
  }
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
      const equal = source[i - 1] === target[j - 1].value;
      const diagonal = previous[j - 1] + (equal ? 3 : -3);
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
  let row = source.length;
  while (row > 0) {
    const direction = trace[row * width + column];
    if (direction === 1) {
      if (source[row - 1] === target[column - 1].value) mapped[row - 1] = column - 1;
      row--;
      column--;
    } else if (direction === 2 || column === 0) row--;
    else column--;
  }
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
    const coverage = range.length ? count / range.length : 0;
    const confidence = Math.round(coverage * 100);
    const prefixLimit = Math.min(2, Math.floor(range.length * .15));
    const matched = range.length > 0 && coverage >= (range.length <= 3 ? 1 : .7) && first <= prefixLimit && first >= 0;
    const start = matched ? target[mapped[range.start + first]].start : null;
    const span = matched ? target[last].start - start : 0;
    const coherent = matched && span <= Math.max(30, range.length * 2);
    return { id: line.id, text: line.text, start: coherent ? start : null, confidence };
  });
}

module.exports = { alignLyrics };
