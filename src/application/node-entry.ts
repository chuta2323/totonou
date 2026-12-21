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
