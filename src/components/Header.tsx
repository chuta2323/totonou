/** @file @brief Shared document commands and view selection. */
import {useRef, useState, type ChangeEvent} from 'react';
import {EditorIcon} from './EditorIcon.tsx';
import type {ImportFormat, Platform, Snapshot} from '../platform/types.ts';

/** @brief Render host commands without accessing any storage APIs. */
export function Header({platform, state, editing, markdown, toggleView, print, zoom, changeZoom, mapControls, renameTitle}: {
  platform: Platform;
  state: Snapshot;
  editing: boolean;
  markdown: boolean;
  toggleView: () => void;
  print?: () => void;
  zoom: number;
  changeZoom: (value: number) => void;
  mapControls?: React.ReactNode;
  renameTitle: (title: string, revision: number) => void;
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

  return <header className="editor-header">
    <div className="brand-row">
    <strong className="brand"><span>&gt;</span> totonou<span>.</span></strong>
    <span className="tagline">思考が、整う。</span>
    <div className="spacer"/>
    {platform.newDocument && <button disabled={disabled} onClick={newDocument} title="新規作成" aria-label="新規"><EditorIcon name="new"/></button>}
    {platform.open && <>
      <button disabled={disabled} onClick={openFile} title="開く" aria-label="開く"><EditorIcon name="open"/></button>
      <input ref={file} hidden type="file" accept=".json,.md,.markdown,.opml,.mm,.txt,.xml" onChange={importFile}/>
    </>}
    {platform.importText && <>
      <button disabled={disabled} className="paste-import" title="貼り付けて開く" aria-label="貼り付けて開く" onClick={() => {
        setSource('');
        setFormat('auto');
        importDialog.current?.showModal();
      }}><EditorIcon name="paste"/></button>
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
    <button disabled={disabled} className="primary" onClick={saveDocument} title="保存" aria-label="保存"><EditorIcon name="save"/></button>
    {print && <button disabled={disabled} onClick={print} title="印刷・PDF保存" aria-label="印刷"><EditorIcon name="print"/></button>}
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
    </div>
    <div className="document-line">
      <input key={state.doc.title} aria-label="ドキュメント名" defaultValue={state.doc.title} maxLength={120} disabled={disabled}
        onFocus={event => {event.currentTarget.dataset.revision = String(state.revision);}}
        onBlur={event => {
          const field = event.currentTarget;
          const title = field.value.trim();
          if (title && title !== state.doc.title) {
            renameTitle(title, Number(field.dataset.revision));
          }
          field.value = state.doc.title;
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') {
            event.currentTarget.value = state.doc.title;
            event.currentTarget.blur();
          } else if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}/>
      <span>{editing ? '編集中' : state.status}</span>
    </div>
    <div className="view-tools">
      <button disabled={disabled} title={markdown ? 'Mindmap（発散）' : 'Markdown（整理・保存）'}
        aria-label={markdown ? 'Mindmapへ' : 'Markdownへ'} onClick={toggleView}><EditorIcon name={markdown ? 'map' : 'markdown'}/></button>
      <div className="spacer"/>
    <button disabled={disabled || state.canUndo === false} title="元に戻す" aria-label="Undo" onClick={platform.undo}><EditorIcon name="undo"/></button>
    <button disabled={disabled || state.canRedo === false} title="やり直す" aria-label="Redo" onClick={platform.redo}><EditorIcon name="redo"/></button>
    </div>
    {!markdown && <div className="map-tools">
      {mapControls}
      <div className="zoom-control"><button aria-label="縮小" onClick={() => changeZoom(Math.max(.05, zoom - .1))}>−</button><input aria-label="倍率" type="range" min="5" max="200"
        value={Math.round(zoom * 100)} onChange={event => changeZoom(Number(event.target.value) / 100)}/>
        <span aria-hidden="true">{Math.round(zoom * 100)}%</span>
      <button aria-label="拡大" onClick={() => changeZoom(Math.min(2, zoom + .1))}>＋</button></div>
    </div>}
  </header>;
}
