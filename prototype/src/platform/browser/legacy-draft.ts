/** @file @brief Convert unfinished input from the existing browser recovery record. */
import {ROOT_ID, Tree, type Document} from '../../domain/document.ts';
import type {EditorDraft} from '../types.ts';
import MarkdownEdit from '../../domain/markdown-edit.mjs';

/** @brief Subset of the old editor recovery record used to recover uncommitted input. */
interface LegacyRecord {
  document: unknown;
  path?: number[] | null;
  title?: string;
  view?: string;
  node?: string;
  markdown?: string;
  refs?: [string, string][];
  dialog?: {kind: string; text?: string; existing?: boolean; rows?: number; cols?: number; cells?: string[][]; language?: string; body?: string};
}

/** @brief Preserve supported legacy drafts without changing their source record. */
export function readLegacyDraft(record: LegacyRecord, doc: Document): EditorDraft | undefined {
  const path = record.path ?? [];
  if (!Array.isArray(path) || !path.every(index => Number.isSafeInteger(index) && index >= 0)) return;
  let nodes = doc.roots;
  let id = ROOT_ID;
  for (const index of path) {
    const node = nodes[index];
    if (!node) return;
    nodes = node.children;
    id = node.id;
  }

  if (record.view === 'markdown' && typeof record.markdown === 'string') {
    const source = MarkdownEdit.expandImages(record.markdown, new Map(record.refs ?? []));
    return {kind: 'markdown', value: source, path: [], insert: false};
  }

  const dialog = record.dialog;
  if (dialog?.kind === 'table' && dialog.cells && Number.isInteger(dialog.rows) && Number.isInteger(dialog.cols)) {
    const rows = dialog.rows!, cols = dialog.cols!;
    if (rows < 1 || rows > Tree.MAX_TABLE_ROWS || cols < 1 || cols > Tree.MAX_TABLE_COLS) return;
    const saved = dialog.cells.slice(0, rows).map(row => row.slice(0, cols));
    if (saved.length !== rows || !saved.every(row => row.length === cols && row.every(cell => typeof cell === 'string'))) return;
    const node = Tree.find(doc.roots, id)?.item;
    const align = node ? Tree.tableInfo(node.text)?.align : undefined;
    return {kind: 'table', value: JSON.stringify({rows: saved, align: Array.from({length: cols}, (_, i) => align?.[i] ?? '')}), path, insert: !dialog.existing};
  }
  if (dialog?.kind === 'block' && typeof dialog.language === 'string' && typeof dialog.body === 'string') {
    const node = Tree.find(doc.roots, id)?.item;
    const previous = node ? Tree.nodeBlock(node) : null;
    if (!dialog.existing || previous) {
      return {kind: 'block', value: JSON.stringify({kind: previous?.kind ?? 'codeBlock', language: dialog.language, body: dialog.body}),
        path, insert: !dialog.existing};
    }
  }
  if (dialog?.kind === 'note' && typeof dialog.text === 'string') {
    return {kind: 'note', value: dialog.text, path, insert: false};
  }
  if (typeof record.node === 'string' && path.length > 0) {
    return {kind: 'rename', value: record.node, path, insert: false};
  }
  if (typeof record.title === 'string' && doc.title !== record.title) {
    return {kind: 'rename', value: record.title, path: [], insert: false};
  }
}
