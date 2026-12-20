/** @file @brief Shared Markdown source and local preview. */
import {useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent} from 'react';
import MarkdownEdit, {type InlineCommand, type ListCommand} from '../../domain/markdown-edit.ts';
import Preview from './preview.ts';
import {Tree} from '../../domain/document.ts';

/** @brief Render Markdown alongside its source without writing to the host. */
export function MarkdownEditor({source, disabled, dirty, change, commit, cancel, arrowLoss, confirmArrowLoss, dismissArrowLoss}: {
  source: string;
  disabled: boolean;
  dirty: boolean;
  change: (source: string) => void;
  commit: () => void;
  cancel: () => void;
  arrowLoss: number;
  confirmArrowLoss: () => void;
  dismissArrowLoss: () => void;
}) {
  const preview = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<{start: number; end: number} | undefined>(undefined);
  const [clipboardMessage, setClipboardMessage] = useState('');
  const compact = useMemo(() => {
    try {
      return MarkdownEdit.compactImages(source, new Map(), Tree.imageInfo);
    } catch {
      return {source, refs: new Map<string, string>()};
    }
  }, [source]);

  /** @brief Keep embedded image bytes in the shared draft while displaying short references.
   * @param [in] value Text visible in the edit field.
   */
  function editSource(value: string) {
    try {
      change(MarkdownEdit.expandImages(value, compact.refs));
      setClipboardMessage('');
    } catch (error) {
      setClipboardMessage(error instanceof Error ? error.message : String(error));
    }
  }

  /** @brief Copy real image data instead of editor-only references.
   * @param [in] event Copy or cut event.
   * @param [in] cut Remove the selection after copying.
   */
  function copySelection(event: ClipboardEvent<HTMLTextAreaElement>, cut = false) {
    if (!compact.refs.size) return;
    const {selectionStart: start, selectionEnd: end} = event.currentTarget;
    if (start === end) return;
    const protectedLines = MarkdownEdit.literalBlockLines(compact.source.split('\n'));
    const isProtected = (offset: number) => protectedLines.has(compact.source.slice(0, start + offset).split('\n').length - 1);
    try {
      const selected = MarkdownEdit.expandImages(compact.source.slice(start, end), compact.refs, true, isProtected);
      event.preventDefault();
      event.clipboardData.setData('text/plain', selected);
      if (cut && !disabled) {
        apply({source: compact.source.slice(0, start) + compact.source.slice(end), start, end: start});
      }
    } catch (error) {
      event.preventDefault();
      setClipboardMessage(error instanceof Error ? error.message : String(error));
    }
  }

  /** @brief Copy the complete Markdown source with embedded images intact. */
  async function copySource() {
    try {
      await navigator.clipboard.writeText(source);
      setClipboardMessage('Markdownをコピーしました。');
    } catch {
      setClipboardMessage('クリップボードにコピーできませんでした。');
    }
  }

  const previewSource = useDeferredValue(source);
  useLayoutEffect(() => {
    if (!selection.current || !field.current) return;
    const {start, end} = selection.current;
    selection.current = undefined;
    field.current.focus({preventScroll: true});
    field.current.setSelectionRange(start, end);
  }, [source]);
  useEffect(() => {
    const target = preview.current;
    if (!target) return;
    if (!Preview.render(target, previewSource)) {
      target.textContent = 'プレビューの表示上限を超えています。';
    }
  }, [previewSource]);

  /** @brief Apply and restore the resulting caret after React renders the new value. */
  function apply(result: {source: string; start: number; end: number} | null) {
    if (!result || result.source === compact.source) return;
    selection.current = result;
    editSource(result.source);
  }

  /** @brief Reuse the legacy list behavior and skip active IME composition. */
  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && dirty) {
      event.preventDefault();
      commit();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    let command: ListCommand | undefined;
    if (!event.altKey && event.key === 'Tab') {
      command = event.shiftKey ? 'outdent' : 'indent';
    } else if (!event.altKey && event.key === 'Enter') {
      command = event.shiftKey ? 'break' : 'enter';
    } else if (event.altKey && !event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      command = event.key === 'ArrowUp' ? 'up' : 'down';
    }
    if (!command) return;
    const {selectionStart, selectionEnd} = event.currentTarget;
    const result = MarkdownEdit.apply(compact.source, selectionStart, selectionEnd, command);
    if (!result) return;
    event.preventDefault();
    apply(result);
  }

  /** @brief Apply a list command to the current textarea selection.
   * @param [in] command Requested list operation.
   */
  function changeList(command: ListCommand) {
    if (!field.current) return;
    const {selectionStart, selectionEnd} = field.current;
    apply(MarkdownEdit.apply(compact.source, selectionStart, selectionEnd, command));
  }

  /** @brief Format the source selection with the same notation as the existing editor. */
  function format(command: InlineCommand) {
    if (!field.current) return;
    const {selectionStart, selectionEnd} = field.current;
    const input = MarkdownEdit.inlineSelection(compact.source, selectionStart, selectionEnd, true);
    if (input) {
      apply(MarkdownEdit.formatInline(input, command));
    }
  }

  return <main className="markdown-view" aria-label="Markdown">
    <div className="actions" role="toolbar" aria-label="Markdownの書式">
      <button disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format('bold')}>太字</button>
      <button disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format('italic')}>斜体</button>
      <button disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format('strike')}>取り消し線</button>
      <button disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format('code')}>インラインコード</button>
      {([['indent', '字下げ'], ['outdent', '字下げを戻す'], ['up', '行を上へ'], ['down', '行を下へ']] as const)
        .map(([command, label]) => <button key={command} disabled={disabled}
          onMouseDown={event => event.preventDefault()} onClick={() => changeList(command)}>{label}</button>)}
    </div>
    <div className="actions">
      <button type="button" onClick={() => void copySource()}>Markdownをコピー</button>
      {compact.refs.size > 0 && <span>画像は短い参照で表示し、コピー・保存時に復元します。</span>}
      {clipboardMessage && <span aria-live="polite">{clipboardMessage}</span>}
    </div>
    <textarea ref={field} className="source" aria-label="Markdown原文" disabled={disabled}
      value={compact.source} onKeyDown={handleKey} onCopy={copySelection} onCut={event => copySelection(event, true)}
      onChange={event => editSource(event.target.value)}/>
    <div className="preview" data-markdown-preview ref={preview} aria-label="Markdownプレビュー"/>
    {arrowLoss > 0 && <div className="actions" role="alertdialog" aria-label="矢印の解除を確認">
      <span>接続先を特定できない矢印が{arrowLoss}件あります。</span>
      <button disabled={disabled} onClick={confirmArrowLoss}>該当する矢印を解除して反映</button>
      <button disabled={disabled} onClick={dismissArrowLoss}>編集に戻る</button>
    </div>}
    {dirty && <div className="actions">
      <button disabled={disabled} onClick={commit}>確定</button>
      <button disabled={disabled} onClick={cancel}>取消</button>
    </div>}
  </main>;
}
