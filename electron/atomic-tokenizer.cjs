const fs = require('node:fs/promises');

const metadataLimit = 64 * 1024 * 1024;
const widths = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
const tokenizerKeys = new Set([
  'general.architecture', 'tokenizer.ggml.model', 'tokenizer.ggml.pre',
  'tokenizer.ggml.tokens', 'tokenizer.ggml.merges', 'tokenizer.ggml.token_type'
]);
// Qwen4 uses the Qwen35 byte-level pattern and bypasses merges for whole vocabulary pieces.
// Reference: Atomic Engine tools/strata_tokenizer.py and the GGUF tokenizer metadata.
const pieces = /(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|\p{N}| ?[^\s\p{L}\p{M}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;

const byteAlphabet = [];
let extra = 256;
for (let byte = 0; byte < 256; byte++) {
  const printable = (byte >= 33 && byte <= 126) || (byte >= 161 && byte <= 172) || byte >= 174;
  byteAlphabet.push(String.fromCharCode(printable ? byte : extra++));
}
const bytes = new Map(byteAlphabet.map((character, byte) => [character, byte]));

async function readMetadata(file) {
  const handle = await fs.open(file, 'r');
  const buffer = Buffer.allocUnsafe(metadataLimit);
  let size = 0;
  try {
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
  } finally {
    await handle.close();
  }
  const input = buffer.subarray(0, size);
  if (input.toString('ascii', 0, 4) !== 'GGUF' || input.readUInt32LE(4) !== 3) {
    throw new Error('Qwen4 權重格式不正確。');
  }
  let offset = 16;
  const take = length => {
    if (offset + length > input.length) throw new Error('Qwen4 詞彙資料超出可讀範圍。');
    const start = offset;
    offset += length;
    return start;
  };
  const count = () => {
    const value = input.readBigUInt64LE(take(8));
    if (value > BigInt(metadataLimit)) throw new Error('Qwen4 權重中繼資料不正確。');
    return Number(value);
  };
  const uint32 = () => input.readUInt32LE(take(4));
  const value = (type, keep) => {
    if (type === 8) {
      const length = count();
      const start = take(length);
      return keep ? input.toString('utf8', start, offset) : undefined;
    }
    if (type === 9) {
      const inner = uint32();
      const length = count();
      if (inner === 9 || length > 1_000_000) throw new Error('Qwen4 詞彙陣列不正確。');
      if (!keep && widths[inner]) { take(length * widths[inner]); return undefined; }
      if (keep) return Array.from({ length }, () => value(inner, true));
      for (let i = 0; i < length; i++) value(inner, false);
      return undefined;
    }
    if (!widths[type]) throw new Error('Qwen4 權重含不支援的中繼資料。');
    const start = take(widths[type]);
    if (keep && type !== 4 && type !== 5) throw new Error('Qwen4 詞彙類型不正確。');
    return keep ? input.readInt32LE(start) : undefined;
  };
  const entries = count();
  if (entries > 10_000) throw new Error('Qwen4 權重中繼資料不正確。');
  const metadata = new Map();
  for (let i = 0; i < entries && metadata.size < tokenizerKeys.size; i++) {
    const key = value(8, true);
    const keep = tokenizerKeys.has(key);
    const item = value(uint32(), keep);
    if (keep) metadata.set(key, item);
  }
  return metadata;
}

async function loadTokenizer(file) {
  const metadata = await readMetadata(file);
  const tokens = metadata.get('tokenizer.ggml.tokens');
  const merges = metadata.get('tokenizer.ggml.merges');
  const types = metadata.get('tokenizer.ggml.token_type');
  if (metadata.get('general.architecture') !== 'qwen4exp' || metadata.get('tokenizer.ggml.pre') !== 'qwen4' ||
      metadata.get('tokenizer.ggml.model') !== 'gpt2' || !tokens?.length || !merges?.length || types?.length !== tokens.length) {
    throw new Error('Qwen4 權重缺少相容的詞彙資料。');
  }
  const ids = new Map(tokens.map((token, id) => [token, id]));
  const ranks = new Map(merges.map((merge, rank) => [merge, rank]));
  const cache = new Map();
  const tokenId = text => {
    const id = ids.get(text);
    if (id === undefined) throw new Error('Qwen4 權重缺少必要詞彙。');
    return id;
  };

  function encode(text) {
    const result = [];
    for (const [piece] of text.matchAll(pieces)) {
      let encoded = cache.get(piece);
      if (!encoded) {
        const letters = Array.from(Buffer.from(piece, 'utf8'), byte => byteAlphabet[byte]);
        const whole = ids.get(letters.join(''));
        if (whole !== undefined) encoded = [whole];
        else {
          while (letters.length > 1) {
            let best = -1;
            let rank = Infinity;
            for (let i = 0; i < letters.length - 1; i++) {
              const next = ranks.get(letters[i] + ' ' + letters[i + 1]);
              if (next !== undefined && next < rank) { best = i; rank = next; }
            }
            if (best < 0) break;
            letters.splice(best, 2, letters[best] + letters[best + 1]);
          }
          encoded = letters.map(tokenId);
        }
        if (cache.size < 20_000) cache.set(piece, encoded);
      }
      for (const id of encoded) result.push(id);
    }
    return result;
  }

  function decode(tokenIds) {
    return Buffer.concat(tokenIds.map(id => {
      const token = tokens[id];
      if (token === undefined) throw new Error('Atomic Engine 回傳了無效的詞彙。');
      if (types[id] === 3 || types[id] === 4) return Buffer.from(token, 'utf8');
      const result = Array.from(token, character => bytes.get(character));
      if (result.includes(undefined)) throw new Error('Atomic Engine 回傳了無法解碼的詞彙。');
      return Buffer.from(result);
    })).toString('utf8');
  }

  return { encode, decode, tokenId };
}

module.exports = { loadTokenizer };
