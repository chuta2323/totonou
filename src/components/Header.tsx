/** @file @brief Shared document commands and view selection. */
import {useRef, useState, type ChangeEvent} from 'react';
import type {ImportFormat, Platform, Snapshot} from '../platform/types.ts';

/** @brief Render host commands without accessing any storage APIs. */
export function Header({platform, state, editing, markdown, toggleView, print, zoom, changeZoom, mapControls}: {
  platform: Platform;
  state: Snapshot;
  editing: boolean;
  markdown: boolean;
  toggleView: () => void;
  print?: () => void;
  zoom: number;
  changeZoom: (value: number) => void;
  mapControls?: React.ReactNode;
}) {
  const importDialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState('');
  const [format, setFormat] = useState<ImportFormat>('auto');
  const file = useRef<HTMLInputElement>(null);
  const disabled = state.busy || editing;

  /** @brief Open the browser file picker. */
  function openFile() {
    file.current?.click();
  }
  /** @brief Pass the selected file to the current host. */
  function importFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (selected) {
      void platform.open?.(selected);
    }
    event.target.value = '';
  }
  /** @brief Request a new document after confirming replacement of the current browser document. */
  function newDocument() {
    if (window.confirm('新規文書を作成しますか？ 現在の文書を手元に残す場合は先にJSONで保存してください。')) {
      platform.newDocument?.();
    }
  }
  /** @brief Save or export the current document. */
  function saveDocument() {
    platform.save();
  }

  return <header>
    <strong>&gt; totonou.</strong>
    <button disabled={disabled} onClick={toggleView}>{markdown ? 'Mindmapへ' : 'Markdownへ'}</button>
    {!markdown && <label className="zoom-control">倍率 <input aria-label="倍率" type="range" min="5" max="200"
      value={Math.round(zoom * 100)} onChange={event => changeZoom(Number(event.target.value) / 100)}/>
      <span aria-hidden="true">{Math.round(zoom * 100)}%</span>
    </label>}
    {!markdown && mapControls}
    <div className="spacer"/>
    {platform.newDocument && <button disabled={disabled} onClick={newDocument}>新規</button>}
    {platform.open && <>
      <button disabled={disabled} onClick={openFile}>開く</button>
      <input ref={file} hidden type="file" accept=".json,.md,.markdown,.opml,.mm,.txt,.xml" onChange={importFile}/>
    </>}
    {platform.importText && <>
      <button disabled={disabled} onClick={() => {
        setSource('');
        setFormat('auto');
        importDialog.current?.showModal();
      }}>貼り付けて開く</button>
      <dialog ref={importDialog} aria-label="文書の読み込み">
        <form className="import-form" onSubmit={event => {
          event.preventDefault();
          platform.importText?.(source, format);
          importDialog.current?.close();
        }}>
          <label>形式 <select value={format} onChange={event => setFormat(event.target.value as ImportFormat)}>
            <option value="auto">自動判定</option>
            <option value="json">JSON</option>
            <option value="markdown">Markdown</option>
            <option value="opml">OPML</option>
            <option value="mindmap">FreeMind</option>
            <option value="outline">インデント付きテキスト</option>
          </select></label>
          <textarea aria-label="読み込むテキスト" value={source} onChange={event => setSource(event.target.value)} rows={7}/>
          <div>
            <button type="submit" disabled={!source.trim()}>読み込む</button>
            <button type="button" onClick={() => importDialog.current?.close()}>取消</button>
          </div>
        </form>
      </dialog>
    </>}
    <button disabled={disabled} onClick={saveDocument}>保存</button>
    {print && <button disabled={disabled} onClick={print}>印刷</button>}
    {platform.exportFile && <select aria-label="書き出し形式" disabled={disabled} value=""
      onChange={event => {
        const format = event.target.value;
        if (format === 'md' || format === 'opml' || format === 'svg' || format === 'png') {
          void platform.exportFile?.(format);
        }
      }}>
      <option value="" disabled>書き出す</option>
      <option value="md">Markdown</option>
      <option value="opml">OPML</option>
      <option value="svg">SVG</option>
      <option value="png">PNG</option>
    </select>}
    <button disabled={disabled || state.canUndo === false} onClick={platform.undo}>Undo</button>
    <button disabled={disabled || state.canRedo === false} onClick={platform.redo}>Redo</button>
  </header>;
}
