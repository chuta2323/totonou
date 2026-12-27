/** @file @brief Shared document commands and view selection. */
import {useRef, type ChangeEvent} from 'react';
import {EditorIcon} from './EditorIcon.tsx';
import type {Platform, Snapshot} from '../platform/types.ts';

const FORMATS = ['json', 'md', 'opml', 'svg', 'png'] as const;
/** @brief Document output formats. */
export type OutputFormat = typeof FORMATS[number];

/** @brief Render host commands without accessing any storage APIs. */
export function Header({platform, state, editing, markdown, toggleView, copyDocument, print, shortcutHelp, toggleHelp}: {
  platform: Platform;
  state: Snapshot;
  editing: boolean;
  markdown: boolean;
  toggleView: () => void;
  copyDocument: (format: OutputFormat) => void;
  print?: () => void;
  shortcutHelp: boolean;
  toggleHelp: () => void;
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
    <button disabled={disabled} className="primary" popoverTarget={platform.exportFile ? 'save-options' : undefined}
      onClick={platform.exportFile ? undefined : () => platform.save()} title="保存" aria-label="保存"><EditorIcon name="save"/>{platform.exportFile && ' ▾'}</button>
    <button type="button" className="copy-document" disabled={state.busy} onMouseDown={event => event.preventDefault()}
      popoverTarget="copy-options" title="クリップボードにコピー" aria-label="クリップボードにコピー"><EditorIcon name="clipboard"/> ▾</button>
    {(['save', 'copy'] as const).map(action => (action === 'copy' || platform.exportFile) &&
      <div key={action} id={action + '-options'} className="output-options" popover="auto" role="group"
        aria-label={action === 'copy' ? 'コピー形式' : '保存形式'}>
        {FORMATS.map(format => <button key={format} type="button" onMouseDown={event => event.preventDefault()} onClick={event => {
          event.currentTarget.parentElement?.hidePopover();
          if (action === 'copy') {
            copyDocument(format);
          } else if (format === 'json') {
            platform.save();
          } else {
            void platform.exportFile?.(format);
          }
        }}>{format === 'md' ? 'Markdown' : format.toUpperCase()}</button>)}
      </div>)}
    {print && <button disabled={disabled} onClick={print} title="印刷" aria-label="印刷"><EditorIcon name="print"/></button>}
    </div>
    <div className="view-tools">
      <button className="view-switch" disabled={state.busy || (!markdown && editing)} onMouseDown={event => event.preventDefault()} title={markdown ? 'Mindmap（発散）' : 'Markdown（整理・保存）'}
        aria-label={markdown ? 'Mindmapへ' : 'Markdownへ'} onClick={toggleView}><EditorIcon name={markdown ? 'map' : 'markdown'}/></button>
      <div className="spacer"/>
      <button type="button" aria-label="キーボードショートカット" title="キーボードショートカット" aria-expanded={shortcutHelp} aria-controls="shortcutPanel" onClick={toggleHelp}><EditorIcon name="keyboard"/></button>
    <button disabled={disabled || state.canUndo === false} title="元に戻す" aria-label="Undo" onClick={platform.undo}><EditorIcon name="undo"/></button>
    <button disabled={disabled || state.canRedo === false} title="やり直す" aria-label="Redo" onClick={platform.redo}><EditorIcon name="redo"/></button>
    </div>
  </header>;
}
