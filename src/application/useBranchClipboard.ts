/** @file @brief Bind branch clipboard commands to the current document and selection. */
import {useRef, useState, type ClipboardEvent} from 'react';
import {BRANCH_TYPE, copyBranch, readBranch, readDeviceBranch, writeBranch} from './branch-clipboard.ts';
import type {Edit} from '../domain/document.ts';
import type {Snapshot} from '../platform/types.ts';

/** @brief Reject asynchronously read clipboard content if the selected target changes. */
export function useBranchClipboard({state, id, enabled, notify, apply}: {
  state: Snapshot | undefined;
  id: string;
  enabled: boolean;
  notify: (message: string) => void;
  apply: (edit: Edit) => Promise<void>;
}) {
  const [copied, setCopied] = useState<ReturnType<typeof copyBranch>>();
  const clipboardContext = useRef<{revision: number; id: string; enabled: boolean} | undefined>(undefined);
  clipboardContext.current = {revision: state?.revision ?? -1, id, enabled};

  /** @brief Keep the copied branch locally if the device clipboard is unavailable. */
  async function copySelection() {
    if (!enabled) return;
    const data = state && copyBranch(state.doc, id);
    if (!data) return;
    setCopied(data);
    try {
      await writeBranch(data);
      notify('枝をコピーしました。');
    } catch {
      notify('枝をアプリ内にコピーしました。「直前の枝を貼り付け」を使えます。');
    }
  }

  /** @brief Apply validated clipboard data as one editing operation. */
  function pasteValue(json: string, html = '', plain = '') {
    try {
      const branch = readBranch(json, html, plain);
      if (!branch) throw Error('貼り付けできる枝やテキストがありません。');
      void apply({kind: 'paste', id, branch});
    } catch (failure) {
      notify(String(failure));
    }
  }

  /** @brief Paste from the device only if the original target is still active. */
  async function pasteDevice() {
    if (!enabled || !state) return;
    const revision = state.revision;
    try {
      const branch = await readDeviceBranch();
      const current = clipboardContext.current;
      if (!current?.enabled || current.revision !== revision || current.id !== id) return;
      if (!branch) throw Error('貼り付けできる枝やテキストがありません。');
      await apply({kind: 'paste', id, branch});
    } catch (failure) {
      notify(String(failure));
    }
  }

  /** @brief Respect native copy and paste inside text fields and native selections. */
  function clipboardAllowed(event: ClipboardEvent) {
    if (!enabled || event.defaultPrevented) return false;
    const target = event.target;
    return !(target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select')));
  }

  /** @brief Handle Ctrl/Cmd+C for the selected branch. */
  function handleCopy(event: ClipboardEvent) {
    if (!clipboardAllowed(event) || window.getSelection()?.toString()) return;
    const data = state && copyBranch(state.doc, id);
    if (!data) return;
    setCopied(data);
    event.clipboardData.setData(BRANCH_TYPE, data.json);
    event.clipboardData.setData('text/html', data.html);
    event.clipboardData.setData('text/plain', data.markdown);
    event.preventDefault();
    notify('枝をコピーしました。');
  }

  /** @brief Handle Ctrl/Cmd+V for structured and plain clipboard content. */
  function handlePaste(event: ClipboardEvent) {
    if (!clipboardAllowed(event) || event.clipboardData.files.length) return;
    const json = event.clipboardData.getData(BRANCH_TYPE);
    const html = event.clipboardData.getData('text/html');
    const plain = event.clipboardData.getData('text/plain');
    if (!json && !plain) return;
    event.preventDefault();
    pasteValue(json, html, plain);
  }

  return {copied, copySelection, pasteDevice, pasteValue, handleCopy, handlePaste};
}
