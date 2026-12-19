/** @file @brief Shared Markdown source and local preview. */
import {useEffect, useRef} from 'react';
import Preview from './preview.mjs';

/** @brief Render Markdown alongside its source without writing to the host. */
export function MarkdownEditor({source, disabled, dirty, change, commit, cancel}: {
  source: string;
  disabled: boolean;
  dirty: boolean;
  change: (source: string) => void;
  commit: () => void;
  cancel: () => void;
}) {
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = preview.current;
    if (!target) return;
    if (!Preview.render(target, source)) {
      target.textContent = 'プレビューの表示上限を超えています。';
    }
  }, [source]);

  return <main className="markdown-view" aria-label="Markdown">
    <textarea className="source" aria-label="Markdown原文" disabled={disabled}
      value={source} onChange={event => change(event.target.value)}/>
    <div className="preview" ref={preview} aria-label="Markdownプレビュー"/>
    {dirty && <div className="actions">
      <button disabled={disabled} onClick={commit}>確定</button>
      <button disabled={disabled} onClick={cancel}>取消</button>
    </div>}
  </main>;
}
