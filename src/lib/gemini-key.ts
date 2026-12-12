const storageName = 'lrc-editor.gemini-api-key';
const valid = (value: string) => /^[\x21-\x7e]{1,1024}$/.test(value);

export function readGeminiKey(storage: Pick<Storage, 'getItem'>): string {
  const value = storage.getItem(storageName)?.trim() || '';
  return valid(value) ? value : '';
}

export function writeGeminiKey(storage: Pick<Storage, 'setItem' | 'removeItem'>, value: string): string {
  const key = value.trim();
  if (key && !valid(key)) throw new Error('API Key 格式不正確，未儲存。');
  if (key) storage.setItem(storageName, key);
  else storage.removeItem(storageName);
  return key;
}
