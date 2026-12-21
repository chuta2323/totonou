/** @file @brief Structured table and embedded image controls. */
import {useEffect, useRef, useState, type ChangeEvent} from 'react';
import {prepareImage} from '../platform/browser/embedded-image.ts';
import {Tree, type Block} from '../domain/document.ts';

/** @brief Editable table data in the same format as the tree model. */
type Table = NonNullable<ReturnType<typeof Tree.tableInfo>>;
const ALIGNMENTS = [['', '指定なし'], ['left', '左揃え'], ['center', '中央揃え'], ['right', '右揃え']] as const;

/** @brief Edit individual cells while preserving the table's column alignment. */
export function TableFields({value, change, disabled}: {
  value: string; change: (value: string) => void; disabled: boolean;
}) {
  const table: Table = JSON.parse(value);
  const columns = table.rows[0].length;

  /** @brief Resize the grid using the existing format limits. */
  function resize(rows: number, width: number) {
    const next = Array.from({length: rows}, (_, row) =>
      Array.from({length: width}, (_, col) => table.rows[row]?.[col] ?? ''));
    change(JSON.stringify({rows: next, align: Array.from({length: width}, (_, col) => table.align[col] ?? '')}));
  }

  return <fieldset disabled={disabled} className="table-fields">
    <legend>表を編集</legend>
    <div className="table-scroll"><table><tbody>
      <tr>{table.align.map((align, col) => <td key={col}>
        <select aria-label={`${col + 1}列目の揃え方`} value={align} onChange={event => {
          const alignment = ALIGNMENTS.find(([key]) => key === event.target.value);
          if (!alignment) return;
          table.align[col] = alignment[0];
          change(JSON.stringify(table));
        }}>
          {ALIGNMENTS.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
        </select>
      </td>)}</tr>
      {table.rows.map((row, index) => <tr key={index}>{row.map((cell, col) => <td key={col}>
        <input aria-label={`${index + 1}行${col + 1}列`} maxLength={Tree.MAX_CELL_LENGTH}
          value={cell} onChange={event => {
            table.rows[index][col] = event.target.value;
            change(JSON.stringify(table));
          }}/>
      </td>)}</tr>)}
    </tbody></table></div>
    <div className="media-controls">
      <button type="button" disabled={table.rows.length >= Tree.MAX_TABLE_ROWS} onClick={() => resize(table.rows.length + 1, columns)}>行を追加</button>
      <button type="button" disabled={table.rows.length <= 1} onClick={() => resize(table.rows.length - 1, columns)}>末尾行を削除</button>
      <button type="button" disabled={columns >= Tree.MAX_TABLE_COLS} onClick={() => resize(table.rows.length, columns + 1)}>列を追加</button>
      <button type="button" disabled={columns <= 1} onClick={() => resize(table.rows.length, columns - 1)}>末尾列を削除</button>
    </div>
  </fieldset>;
}

/** @brief Select a local image or change its alternative text. */
export function ImageFields({value, change, disabled}: {
  value: string; change: (value: string) => void; disabled: boolean;
}) {
  const image: {src: string; alt: string} = JSON.parse(value);
  const latest = useRef(image);
  latest.current = image;
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);

  const active = useRef(false);
  const loading = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  /** @brief Read a supported image locally and enforce the document size limit.
   * @param [in] file Selected, captured or pasted image.
   */
  async function importImage(file: File) {
    if (loading.current || disabled) return;
    loading.current = true;
    setError('');
    setReading(true);
    try {
      const src = await prepareImage(file);
      if (active.current) {
        change(JSON.stringify({...latest.current, src}));
      }
    } catch (failure) {
      if (active.current) {
        setError(failure instanceof Error ? failure.message : '画像を読み込めませんでした。');
      }
    } finally {
      loading.current = false;
      if (active.current) {
        setReading(false);
      }
    }
  }

  /** @brief Read the picker selection and permit retrying the same file.
   * @param [in] event File input change.
   */
  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void importImage(file);
    }
  }

  return <fieldset disabled={disabled} className="image-fields" onPaste={event => {
    const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
    if (file) {
      event.preventDefault();
      void importImage(file);
    }
  }}>
    <legend>画像を編集</legend>
    {image.src && <img src={image.src} alt={image.alt}/>}
    <label>画像ファイル <input type="file" accept="image/png,image/jpeg,image/webp" disabled={reading} onChange={chooseFile}/></label>
    <label>カメラ <input type="file" accept="image/*" capture="environment" disabled={reading} onChange={chooseFile}/></label>
    <label>代替テキスト <input aria-label="代替テキスト" maxLength={100} value={image.alt}
      onChange={event => change(JSON.stringify({...image, alt: event.target.value}))}/></label>
    {error && <span role="alert">{error}</span>}
  </fieldset>;
}

/** @brief Edit Markdown block content using fields suited to the block type. */
export function BlockFields({value, change, disabled}: {
  value: string; change: (value: string) => void; disabled: boolean;
}) {
  const block = JSON.parse(value) as Block;
  return <fieldset disabled={disabled} className="block-fields">
    <legend>ブロックを編集</legend>
    <label>種類 <select value={block.kind} onChange={event =>
      change(JSON.stringify({...block, kind: event.target.value}))}>
      <option value="codeBlock">コードブロック</option>
      <option value="quote">引用</option>
      <option value="rule">水平線</option>
    </select></label>
    {block.kind === 'codeBlock' && <label>言語 <input value={block.language ?? ''} maxLength={32} placeholder="typescript"
      onChange={event => change(JSON.stringify({...block, language: event.target.value}))}/></label>}
    {block.kind !== 'rule' && <label>内容 <textarea value={block.body} rows={6} autoFocus
      onChange={event => change(JSON.stringify({...block, body: event.target.value}))}/></label>}
  </fieldset>;
}
