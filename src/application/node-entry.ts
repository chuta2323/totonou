/** @file @brief Prepare one logical Mindmap text edit at a time. */
import {editDocument, ROOT_ID, Tree, type Document, type Insertion} from '../domain/document.ts';

/** @brief Create a new node without adding an empty placeholder to the document or history. */
export function insertText(doc: Document, anchor: string, placement: Insertion, text: string) {
  const sibling = placement !== 'child' ? Tree.find(doc.roots, anchor)?.item : undefined;
  const task = sibling && Tree.taskInfo(sibling.text);
  const value = task && !Tree.taskInfo(text) ? '[ ] ' + text : text;
  const node = Tree.node(value, [], sibling?.format === 'ordered' ? 'ordered' : 'list');
  const document = editDocument(doc, {kind: 'insert-text', id: anchor, node, position: placement});
  const path = Tree.pathFor(document.roots, node.id);
  if (!path) throw Error('追加した項目が見つかりません。');
  return {document, id: node.id, path};
}

/** @brief Prepare a rename and keep the current node path across VS Code re-parsing. */
export function renameText(doc: Document, id: string, text: string) {
  const node = id === ROOT_ID ? undefined : Tree.find(doc.roots, id)?.item;
  const previous = id === ROOT_ID ? doc.title : node?.text;
  const document = previous === text ? doc : editDocument(doc, {kind: 'rename', id, text});
  return {document, id, path: Tree.pathFor(document.roots, id) ?? []};
}

/** @brief Identifier reserved for the unsaved visual entry; never written to storage. */
export const PENDING_ENTRY_ID = '__pending-entry__';

/** @brief Place a display-only draft at its real insertion position without touching the document.
 * @param [in] doc Committed document.
 * @param [in] anchor Parent or sibling ID.
 * @param [in] placement Relative position.
 * @return Display document containing the provisional node. */
export function previewEntry(doc: Document, anchor: string, placement: Insertion): Document {
  const preview = structuredClone(doc);
  const found = Tree.find(preview.roots, anchor);
  const node = {id: PENDING_ENTRY_ID, text: '', children: [], format: 'list' as const};
  if (placement === 'child') {
    Tree.appendListItem(found?.item.children ?? preview.roots, node);
  } else if (found) {
    found.siblings.splice(found.index + (placement === 'after' ? 1 : 0), 0, node);
  }
  return preview;
}
