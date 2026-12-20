/** @file @brief Shared document commands and view selection. */
import {useRef, type ChangeEvent} from 'react';
import type {Platform, Snapshot} from '../platform/types.ts';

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
    {!markdown && <label className="zoom-control">倍率 <input aria-label="倍率" type="range" min="5" max="250"
      value={Math.round(zoom * 100)} onChange={event => changeZoom(Number(event.target.value) / 100)}/>
      <span aria-hidden="true">{Math.round(zoom * 100)}%</span>
    </label>}
    {!markdown && mapControls}
    <div className="spacer"/>
    {platform.newDocument && <button disabled={disabled} onClick={newDocument}>新規</button>}
    {platform.open && <>
      <button disabled={disabled} onClick={openFile}>開く</button>
      <input ref={file} hidden type="file" accept=".json,.md,.opml,.mm,.txt" onChange={importFile}/>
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
