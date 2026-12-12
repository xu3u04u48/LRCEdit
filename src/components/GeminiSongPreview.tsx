import type { GeminiSong } from '../desktop';
import type { GeminiSnapshot } from '../lib/gemini';

interface Props {
  song: GeminiSong; rows: GeminiSnapshot[];
}

export function GeminiSongPreview({ song, rows }: Props) {
  const originals = new Map(rows.map(row => [row.id, row.text]));
  return <details className="translation-help translation-song">
    <summary>查看對齊前的整句譯文</summary>
    <textarea className="recognition-preview" aria-label="全曲整句譯文（逐字保存）" readOnly spellCheck={false}
      value={song.units.map(unit => unit.translation).join('\n\n')} />
    <details className="translation-help"><summary>查看各語意單位的原文對照</summary>
      {song.units.map(unit => <div className="gemini-song-unit" key={unit.id}>
        <strong>語意單位 {unit.id} · 原行 {unit.ids.join('、')}</strong>
        {unit.ids.map(id => <p key={id}>{originals.get(id)}</p>)}
        <p>{unit.translation}</p>
      </div>)}
    </details>
  </details>;
}
