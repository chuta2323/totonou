/** @file @brief Shared Markdown source and local preview. */
import {useDeferredValue, useEffect, useLayoutEffect, useRef, type KeyboardEvent} from 'react';
import MarkdownEdit, {type InlineCommand, type ListCommand} from '../../domain/markdown-edit.mjs';
import Preview from './preview.mjs';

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
    if (!result || result.source === source) return;
    selection.current = result;
    change(result.source);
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
    const result = MarkdownEdit.apply(source, selectionStart, selectionEnd, command);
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
    apply(MarkdownEdit.apply(source, selectionStart, selectionEnd, command));
  }

  /** @brief Format the source selection with the same notation as the existing editor. */
  function format(command: InlineCommand) {
    if (!field.current) return;
    const {selectionStart, selectionEnd} = field.current;
    const input = MarkdownEdit.inlineSelection(source, selectionStart, selectionEnd, true);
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
    <textarea ref={field} className="source" aria-label="Markdown原文" disabled={disabled}
      value={source} onKeyDown={handleKey} onChange={event => change(event.target.value)}/>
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
