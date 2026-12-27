/** @file @brief Document operations using the existing Tree model and converters. */
import Tree, {type TextRun} from './tree.ts';

/** @brief Legacy node fields; retain additional fields when cloning. */
export interface Node {id: string; text: string; children: Node[]; note?: string; format?: 'list' | 'ordered' | 'heading'; block?: boolean; number?: number; [key: string]: unknown}
/** @brief Existing in-memory document. */
export interface Document {warning?: string; title: string; roots: Node[]; note?: string; crossLinks?: {from: string; to: string}[]; markdownSource?: string; originalMarkdown?: string; jsonExtras?: JsonExtras}
/** @brief JSON metadata attached to stable in-memory node IDs. */
interface JsonExtras {
  document: Record<string, unknown>;
  nodes: Record<string, Record<string, unknown>>;
}

/** @brief JSON node shape used by the existing file format. */
interface JsonNode {
  children: JsonNode[];
  [key: string]: unknown;
}

const DOCUMENT_FIELDS = new Set(['schemaVersion', 'titleHeading', 'title', 'roots', 'crossLinks', 'note', 'markdownSource']);
const NODE_FIELDS = new Set(['id', 'text', 'children', 'format', 'block', 'number', 'note']);

/** @brief Legacy layout result. */
export interface Position {id: string | null; text: string; x: number; y: number; w: number; h: number; root: boolean; depth: number; task?: {checked: boolean; body: string}; childCount: number; table?: {rows: string[][]; align: string[]}; lines: string[]; styledLines: TextRun[][]; note?: string; noteBox?: {x:number;y:number;w:number;h:number}; image?: {src:string;alt:string}}
/** @brief Layout edge. */
export interface Edge {from: Position; to: Position; side?: number}
/** @brief Supported source formats. */
export type Format = 'json' | 'markdown';
/** @brief A single logical edit. */
export type MediaKind = 'table' | 'image' | 'block';
/** @brief Existing Markdown block structure. */
export interface Block {kind: 'codeBlock' | 'quote' | 'rule'; language?: string; body: string}
/** @brief Placement of an uncommitted text node relative to its anchor. */
export type Insertion = 'child' | 'before' | 'after';
export type Edit = {kind: 'format'; id: string; format: 'list' | 'ordered' | 'task'} | {kind: MediaKind; id: string; value: string; insert: boolean} | {kind: 'rename' | 'note'; id: string; text: string} | {kind: 'add' | 'delete'; id: string} | {kind: 'move'; id: string; direction: string} |
  {kind: 'drop'; id: string; target: string; position: 'before' | 'after' | 'child'} |
  {kind: 'arrow'; id: string; target: string; previous?: {from: string; to: string}} | {kind: 'paste'; id: string; branch: Document} | {kind: 'insert-text'; id: string; node: Node; position: Insertion};
export const ROOT_ID = Tree.DOCUMENT_ROOT_ID;

/** @brief Read using the existing parser.
 * @param [in] raw Source
 * @param [in] format File format
 * @param [in] name File name
 * @return Parsed document */
export function readDocument(raw: string, format: Format, name = ''): Document {
  const doc = Tree.parse(raw, format, name);
  if (format === 'markdown') {
    doc.originalMarkdown = raw;
    return doc;
  }

  const json = JSON.parse(raw.replace(/^\uFEFF/, '')) as Record<string, unknown> & {roots: JsonNode[]};
  const nodes: JsonExtras['nodes'] = {};
  /** @brief Preserve fields the legacy parser does not model. */
  function retainFields(source: JsonNode[], parsed: Node[]) {
    parsed.forEach((node, index) => {
      const original = source[index];
      const extras = Object.fromEntries(Object.entries(original).filter(([key]) => !NODE_FIELDS.has(key)));
      if (Object.keys(extras).length) {
        nodes[node.id] = extras;
      }
      retainFields(original.children, node.children);
    });
  }
  retainFields(json.roots, doc.roots);
  doc.jsonExtras = {document: Object.fromEntries(Object.entries(json).filter(([key]) => !DOCUMENT_FIELDS.has(key))), nodes};
  if (doc.warning) {
    const warnings = doc.warning.split('\n').filter(item => item !== 'JSONの補助情報は保持しません。');
    if (warnings.length) {
      doc.warning = warnings.join('\n');
    } else {
      delete doc.warning;
    }
  }
  return doc;
}
/** @brief Serialize using the existing exporter.
 * @param [in] doc Document
 * @param [in] format File format
 * @return Serialized text */
export function writeDocument(doc: Document, format: Format): string {
  if (format === 'json') {
    const canonical = Tree.toJson(doc);
    if (!doc.jsonExtras) return canonical;
    const json = JSON.parse(canonical) as {roots: JsonNode[]};
    /** @brief Restore metadata to the saved node, even after its path changes. */
    function restoreFields(saved: JsonNode[], nodes: Node[]): JsonNode[] {
      return saved.map((node, index) => ({
        ...doc.jsonExtras?.nodes[nodes[index].id],
        ...node,
        children: restoreFields(node.children, nodes[index].children),
      }));
    }
    return JSON.stringify({...doc.jsonExtras.document, ...json, roots: restoreFields(json.roots, doc.roots)}, null, 2) + '\n';
  }

  if (doc.crossLinks?.length) throw Error('Markdownには矢印を保存できません。JSONを利用してください。');
  if (doc.originalMarkdown !== undefined) return doc.originalMarkdown;
  const raw = Tree.toMarkdown(doc);
  if (!sameContent(Tree.parse(raw, 'markdown'), doc)) throw Error('Markdownで編集情報を保持できません。JSONを利用してください。');
  return raw;
}

/** @brief Compare document meaning without generated IDs or raw text formatting. */
function sameContent(first: Document, second: Document): boolean {
  function comparable(model: Document) {
    const value = JSON.parse(Tree.toJson(Tree.parse(Tree.toJson(model), 'json')));
    delete value.markdownSource;
    return JSON.stringify(value);
  }
  return comparable(first) === comparable(second);
}

/** @brief Change one unambiguous source line and validate the complete result. */
function patchMarkdown(original: Document, edited: Document, edit: Edit): string {
  if (edit.kind !== 'rename') {
    const canonical = {...original};
    delete canonical.markdownSource;
    if (Tree.toMarkdown(canonical) === original.originalMarkdown) {
      const raw = Tree.toMarkdown(edited);
      if (sameContent(Tree.parse(raw, 'markdown'), edited)) return raw;
    }
    throw Error('この操作はMarkdown原文で行ってください。');
  }
  if (edit.text.includes('\n')) {
    throw Error('この操作はMarkdown原文で行ってください。');
  }
  const source = original.originalMarkdown!;
  const root = edit.id === ROOT_ID;
  const previous = root ? original.title : Tree.find(original.roots, edit.id)!.item.text;
  const replacement = root ? edited.title : edit.text;
  const matches: string[] = [];
  const lines = source.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [];
  let offset = 0;
  for (const line of lines) {
    const prefix = line.match(root ? /^\uFEFF?# +/ : /^\s*(?:(?:#{2,6}|[-+*]|\d+[.)]) +)?/)?.[0];
    const content = prefix === undefined ? '' : line.slice(prefix.length).replace(/[ \t\r\n]+$/, '');
    if (prefix !== undefined && content === previous) {
      const start = offset + prefix.length;
      const candidate = source.slice(0, start) + replacement + source.slice(start + previous.length);
      try {
        if (sameContent(Tree.parse(candidate, 'markdown', edited.title + '.md'), edited)) {
          matches.push(candidate);
        }
      } catch {
        // The candidate does not represent the requested edit.
      }
    }
    offset += line.length;
  }
  if (matches.length !== 1) throw Error('原文の変更位置を特定できません。Markdown原文で編集してください。');
  return matches[0];
}
/** @brief Serialize form values to the established Markdown node representation. */
function mediaText(kind: MediaKind, value: string): string {
  const data = JSON.parse(value);
  if (kind === 'image') {
    const label = '![' + data.alt + '](' + data.src + ')';
    if (!Tree.imageInfo(label)) throw Error('代替テキストと画像形式を確認してください。');
    return label;
  }
  if (kind === 'block') {
    const block = data as Block;
    const body = block.body.replace(/\r\n?/g, '\n');
    let label;
    if (block.kind === 'codeBlock') {
      const language = block.language?.trim() ?? '';
      if (!/^[A-Za-z0-9_+#.-]{0,32}$/.test(language)) throw Error('言語名の記号と長さを確認してください。');
      const fence = '\x60'.repeat(Math.max(3, ...Array.from(body.matchAll(/\x60+/g), match => match[0].length + 1)));
      label = fence + language + '\n' + body + '\n' + fence;
    } else if (block.kind === 'quote') {
      label = body.split('\n').map(line => '> ' + line).join('\n');
    } else if (block.kind === 'rule') {
      label = '***';
    }
    if (!label || !Tree.blockInfo(label)) throw Error('ブロックの書式・行数・長さを確認してください。');
    return label;
  }
  // A pipe preceded by an even number of backslashes still needs escaping.
  const rows = (data.rows as string[][]).map(row => row.map(cell => cell.replace(/\\*\|/g, token =>
    token.length % 2 === 1 ? token.slice(0, -1) + '\\|' : token)));
  const label = Tree.tableText(rows, data.align);
  if (!Tree.tableInfo(label)) throw Error('表の行数、列数、セルの長さを確認してください。');
  return label;
}
/** @brief Apply one edit without mutating the input.
 * @param [in] doc Original document
 * @param [in] edit Requested edit
 * @return Edited document */
export function editDocument(doc: Document, edit: Edit): Document {
  const next = structuredClone(doc);
  const root = edit.id === ROOT_ID;
  if (!root || edit.kind !== 'rename') {
    delete next.markdownSource;
  }
  const found = root ? null : Tree.find(next.roots, edit.id);
  if (!root && !found) throw Error('対象が見つかりません。');
  if (edit.kind === 'rename') {
    if (root) {
      next.title = Tree.validateTitle(edit.text);
    } else {
      if (!found || !Tree.isTextNode(found.item)) throw Error('この項目は専用の編集画面で変更してください。');
      if (edit.text.length > Tree.MAX_LABEL || !edit.text.trim()) throw Error('文字数または入力内容が不正です。');
      found.item.text = edit.text;
    }
  } else if (edit.kind === 'image' || edit.kind === 'table' || edit.kind === 'block') {
    const label = mediaText(edit.kind, edit.value);
    if (edit.insert) {
      const children = found?.item.children ?? next.roots;
      Tree.appendListItem(children, edit.kind === 'block' ? Tree.blockNode(label) : Tree.node(label, [], 'list'));
    } else {
      if (!found) throw Error('編集対象の項目を選んでください。');
      found.item.text = label;
      if (edit.kind === 'block') {
        found.item.block = true;
      }
    }
  } else if (edit.kind === 'format') {
    if (!Tree.setNodeFormat(next.roots, edit.id, edit.format)) return doc;
  } else if (edit.kind === 'note') {
    const node = root ? next : found?.item;
    if (!node || (found && !Tree.isTextNode(found.item))) throw Error('この項目には注釈を付けられません。');
    const note = Tree.normalizeNote(edit.text);
    if (note) {
      node.note = note;
    } else {
      delete node.note;
    }
  } else if (edit.kind === 'paste') {
    const item = edit.branch.roots[0];
    if (edit.branch.roots.length !== 1 || !item) throw Error('枝の形式が正しくありません。');
    const pastedId = Tree.pasteBranch(next, edit.id, {item, links: edit.branch.crossLinks ?? []});
    const pasted = pastedId && Tree.find(next.roots, pastedId)?.item;
    if (!pasted) throw Error('枝を貼り付けられませんでした。');
    const extras = edit.branch.jsonExtras?.nodes;
    if (extras) {
      const saved = next.jsonExtras ??= {document: {}, nodes: {}};
      /** @brief Attach copied metadata to the regenerated IDs. */
      function transfer(source: Node, target: Node) {
        if (extras![source.id]) {
          saved.nodes[target.id] = structuredClone(extras![source.id]);
        }
        source.children.forEach((child, index) => transfer(child, target.children[index]));
      }
      transfer(item, pasted);
    }
  } else if (edit.kind === 'arrow') {
    if (edit.previous) {
      const {from, to} = edit.previous;
      const links = next.crossLinks ?? [];
      const link = links.find(item => item.from === from && item.to === to);
      if (!link || edit.id === edit.target || links.some(item => item.from === edit.id && item.to === edit.target)) return doc;
      if (edit.target !== ROOT_ID && !Tree.find(next.roots, edit.target)) return doc;
      link.from = edit.id;
      link.to = edit.target;
    } else if (!Tree.toggleArrow(next, edit.id, edit.target)) {
      return doc;
    }
  } else if (edit.kind === 'drop') {
    if (!Tree.move(next.roots, edit.id, edit.target, edit.position)) return doc;
  } else if (edit.kind === 'move') {
    if (!Tree.moveByArrow(next.roots, edit.id, edit.direction)) return doc;
  } else if (edit.kind === 'insert-text') {
    const node = structuredClone(edit.node);
    if (edit.position === 'child') {
      Tree.appendListItem(found?.item.children ?? next.roots, node);
    } else {
      if (!found) throw Error('中心ノードと同じ階層には追加できません。');
      found.siblings.splice(found.index + (edit.position === 'after' ? 1 : 0), 0, node);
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
  Tree.reconcileLinks(doc.roots, next.roots, doc.title, next.title);
  if (next.markdownSource !== undefined && Tree.rootsKey(doc.roots) !== Tree.rootsKey(next.roots)) {
    delete next.markdownSource;
  }
  Tree.validateHeadings(next.roots);
  Tree.parse(Tree.toJson(next), 'json');
  if (doc.originalMarkdown !== undefined) {
    next.originalMarkdown = patchMarkdown(doc, next, edit);
  }
  return next;
}
export {Tree};
