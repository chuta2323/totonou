/** @file @brief Document operations using the existing Tree model and converters. */
import Tree from './tree.mjs';

/** @brief Legacy node fields; retain additional fields when cloning. */
export interface Node {id: string; text: string; children: Node[]; note?: string; [key: string]: unknown}
/** @brief Existing in-memory document. */
export interface Document {title: string; roots: Node[]; note?: string; crossLinks?: {from: string; to: string}[]; markdownSource?: string}
/** @brief Legacy layout result. */
export interface Position {id: string | null; text: string; x: number; y: number; w: number; h: number; root: boolean; lines: string[]; note?: string; noteBox?: {x:number;y:number;w:number;h:number}; image?: {src:string;alt:string}}
/** @brief Layout edge. */
export interface Edge {from: Position; to: Position; side?: number}
/** @brief Supported source formats. */
export type Format = 'json' | 'markdown';
/** @brief A single logical edit. */
export type Edit = {kind: 'rename'; id: string; text: string} | {kind: 'add' | 'delete'; id: string};
export const ROOT_ID = Tree.DOCUMENT_ROOT_ID;

/** @brief Read using the existing parser.
 * @param [in] raw Source
 * @param [in] format File format
 * @param [in] name File name
 * @return Parsed document */
export function readDocument(raw: string, format: Format, name = ''): Document {
  return Tree.parse(raw, format, name);
}
/** @brief Serialize using the existing exporter.
 * @param [in] doc Document
 * @param [in] format File format
 * @return Serialized text */
export function writeDocument(doc: Document, format: Format): string {
  if (format === 'json') return Tree.toJson(doc);
  if (doc.crossLinks?.length) throw Error('Markdownには矢印を保存できません。JSONを利用してください。');
  const raw = Tree.toMarkdown(doc);
  const reparsed = Tree.parse(raw, 'markdown');
  const comparable = (model: Document) => {
    const value = JSON.parse(Tree.toJson(Tree.parse(Tree.toJson(model), 'json')));
    delete value.markdownSource;
    return JSON.stringify(value);
  };
  if (comparable(reparsed) !== comparable(doc)) throw Error('Markdownで編集情報を保持できません。JSONを利用してください。');
  return raw;
}
/** @brief Apply one edit without mutating the input.
 * @param [in] doc Original document
 * @param [in] edit Requested edit
 * @return Edited document */
export function editDocument(doc: Document, edit: Edit): Document {
  const next = structuredClone(doc);
  delete next.markdownSource;
  const root = edit.id === ROOT_ID;
  const found = root ? null : Tree.find(next.roots, edit.id);
  if (!root && !found) throw Error('対象が見つかりません。');
  if (edit.kind === 'rename') {
    if (root) {
      next.title = Tree.validateTitle(edit.text);
    } else {
      if (!found || !Tree.isTextNode(found.item)) throw Error('この項目は検証版では編集できません。');
      if (edit.text.length > Tree.MAX_LABEL || !edit.text.trim()) throw Error('文字数または入力内容が不正です。');
      found.item.text = edit.text;
    }
  } else if (edit.kind === 'add') {
    if (!root && found && !Tree.isTextNode(found.item)) throw Error('この項目には追加できません。');
    (found?.item.children ?? next.roots).push(Tree.node('新しい項目', [], 'list'));
  } else {
    if (!found) throw Error('中心ノードは削除できません。');
    found.siblings.splice(found.index, 1);
    Tree.pruneArrows(next);
  }
  Tree.normalize(next.roots, false);
  Tree.validateHeadings(next.roots);
  Tree.parse(Tree.toJson(next), 'json');
  return next;
}
export {Tree};