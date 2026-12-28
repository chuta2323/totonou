/** @file @brief 共通階層モデル、ファイル形式変換、マップ配置。 */
import type {JsonNode, Document, Node, Position, Edge, Block} from './document.ts';

/** @brief A text run with Markdown presentation and optional source bounds. */
interface RunData {
  kind: 'text' | 'code' | 'bold' | 'boldItalic' | 'strike' | 'italic' | 'link' | 'break' | 'task';
  text?: string;
  url?: string;
  start?: number;
  end?: number;
}
type InlineRun = (Omit<RunData, "kind"> & {kind: "break"}) | TextRun;
export type TextRun = Omit<RunData, "kind" | "text"> & {kind: Exclude<RunData["kind"], "break">; text: string};
type RangedRun = TextRun & {start: number; end: number};
type LocalLink = RangedRun & {url: string};
type NodeFormat = Node['format'];
type Link = NonNullable<Document['crossLinks']>[number];
type NodeContent = Pick<Node, 'text' | 'children' | 'note' | 'block' | 'format'> & {id: string | null};
/** @brief Dimensions and display content measured before node positioning. */
export interface MeasureContent {
  image: {src: string; alt: string} | null; table: {rows: string[][]; align: string[]} | null;
  block: Block | null;
  task: {checked: boolean; body: string} | null; ordinal?: number;
  lines: string[]; styledLines: TextRun[][]; w: number; h: number;
}
/** @brief Measured subtree used to place siblings without overlap. */
interface MeasuredNode {
  item: NodeContent; content: MeasureContent; w: number; h: number; kids: MeasuredNode[];
  depth: number; childrenH: number; isCollapsed: boolean; noteSpace: number; span: number;
}
type LayoutNode = Position & {hiddenCount: number; heading: number; styledLines: TextRun[][]};
const Tree = (() => {
  const MAX_NODES = 3000;
  const DOCUMENT_ROOT_ID = 'document-title';
  const MAX_DEPTH = 80;
  const MAX_LABEL = 2000;
  const MAX_SOURCE_LENGTH = 8_000_000;
  const MAX_JSON_SOURCE_LENGTH = 24_000_000;
  const MAX_IMAGE_LENGTH = 240_000;
  const MAX_IMAGE_TOTAL = 1_500_000;
  const MAX_IMAGES = 20;
  const MAX_HEADING_DEPTH = 3;
  const MAX_TABLE_ROWS = 12;
  const MAX_TABLE_COLS = 6;
  const MAX_CELL_LENGTH = 120;
  const TABLE_CELL_WIDTH = 112;
  const TABLE_ROW_HEIGHT = 30;
  const MAX_NOTE_LENGTH = 4000;
  const MAX_NOTE_TOTAL = 500_000;
  /** @brief 注釈を検証し、改行を統一する。
   * @param [in] value 注釈本文
   * @return 正規化した本文 */
  function normalizeNote(value: unknown) {
    if (typeof value !== 'string' || value.length > MAX_NOTE_LENGTH || /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value)) throw Error('注釈は4000文字以内のテキストで入力してください。');
    return value.replace(/\r\n?/g, '\n').trim();
  }
  /** @brief 文書に注釈があるかを判定する。
   * @param [in] doc 文書
   * @retval true 注釈あり
   * @retval false 注釈なし */
  function hasNotes(doc: Document) {
    return Boolean(doc.note || itemsInOrder(doc.roots).some(item => item.note));
  }
  /** @brief コードや表の外にある脚注定義を取り出す。
   * @param [in] source Markdown原文
   * @return 本文と脚注定義の対応表 */
  function extractNotes(source: string) {
    const notes = new Map<string, string>();
    const pattern = /^ {0,3}\[\^([A-Za-z0-9_-]{1,64})\]:[ \t]*(.*)$/;
    if (!/^ {0,3}\[\^[A-Za-z0-9_-]{1,64}\]:/m.test(source)) return {source, notes};
    const lines = source.split(/\r?\n/), body = [];
    let noteTotal = 0;
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(pattern);
      if (!match) {
        const block = readBlock(lines, i, true);
        if (block) {
          body.push(...lines.slice(i, block.end));
          i = block.end - 1;
        } else {
          body.push(lines[i]);
        }
        continue;
      }
      if (notes.has(match[1])) throw Error('脚注の識別子が重複しています。');
      const parts = [match[2]];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (/^(?: {4}|\t)/.test(next)) {
          parts.push(next.replace(/^(?: {4}|\t)/, ''));
          i++;
        } else if (!next.trim() && /^(?: {4}|\t)/.test(lines[i + 2] ?? '')) {
          parts.push('');
          i++;
        } else {
          break;
        }
      }
      const note = normalizeNote(parts.join('\n'));
      if (!note) throw Error('空の脚注は変換できません。');
      noteTotal += note.length;
      if (noteTotal > MAX_NOTE_TOTAL + MAX_NOTE_LENGTH) throw Error('注釈の合計サイズが上限を超えています。');
      notes.set(match[1], note);
      if (notes.size > MAX_NODES + 1) throw Error('脚注の数が上限を超えています。');
    }
    return {source: body.join('\n'), notes};
  }
  /** @brief 末尾の脚注参照を分離する。未定義の参照は文字として保持する。
   * @param [in] text ノード本文
   * @param [in] notes 脚注定義
   * @return 本文、参照ID、注釈 */
  function splitNote(text: string, notes: Map<string, string>) {
    const match = text.match(/(?<!\\)\[\^([A-Za-z0-9_-]{1,64})\][ \t]*$/);
    if (!match || !notes.has(match[1])) return {text};
    const label = text.slice(0, match.index).trimEnd();
    const previous = label.match(/(?<!\\)\[\^([A-Za-z0-9_-]{1,64})\]$/);
    if (previous && notes.has(previous[1])) throw Error('1つのノードには1つの脚注を指定してください。');
    return {text:label, id:match[1], note:notes.get(match[1])};
  }
  let nextId = 0;
  /** @brief 新しい項目を生成する。
   * @param [in] text 項目名
   * @param [in] children 子項目
   * @param [in] format 明示した書式（省略時は自動）
   * @return 項目 */
  function node(text: string, children: Node[] = [], format?: NodeFormat): Node {
    const item: Node = {id: `n${++nextId}`, text, children};
    if (format !== undefined) {
      item.format = format;
    }
    return item;
  }
  /** @brief 安全なラスタ画像だけを独立した画像ノードとして解釈する。
   * @param [in] text 項目の文字列
   * @return 画像の情報、またはnull */
  function imageInfo(text: string) {
    if (typeof text !== 'string' || !text.startsWith('![') || text.length > MAX_IMAGE_LENGTH + 160) return null;
    const match = text.match(/^!\[([^\]\r\n]{0,100})\]\((data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2}))\)$/);
    if (!match) return null;
    const [, alt, src, mime, data] = match;
    const signatures = {png:'iVBORw0KGgo', jpeg:'/9j/', webp:'UklGR'};
    if (data.length > MAX_IMAGE_LENGTH || data.length % 4 || !data.startsWith(signatures[mime as keyof typeof signatures])) return null;
    return {alt, src};
  }
  /** @brief 外枠付き表の行を分割する。エスケープしたパイプは保持する。
   * @param [in] text 行
   * @return セル配列、またはnull */
  function tableRow(text: string) {
    const source = text.trim();
    if (!source.startsWith('|') || !source.endsWith('|')) return null;
    const cells = [];
    let cell = '', escaped = false;
    for (const char of source.slice(1)) {
      if (char === '|' && !escaped) {
        cells.push(cell.trim()); cell = '';
      } else {
        cell += char;
      }
      escaped = char === '\\' && !escaped;
    }
    return cell || escaped || !cells.length ? null : cells;
  }
  /** @brief セル配列から表のMarkdownを生成する。
   * @param [in] rows 見出しを含むセル配列
   * @param [in] align 列の揃え方
   * @return 表文字列 */
  function tableText(rows: string[][], align: string[] = []) {
    const line = (cells: string[]) => '| ' + cells.map(cell => cell.trim()).join(' | ') + ' |';
    const separator = rows[0].map((_, i) => ({left:':---',center:':---:',right:'---:'}[align[i] as 'left' | 'center' | 'right'] ?? '---'));
    return [line(rows[0]), line(separator), ...rows.slice(1).map(line)].join('\n');
  }
  /** @brief 表ノードの記法と上限を検証する。
   * @param [in] text 項目文字列
   * @return 表の情報、またはnull */
  function tableInfo(text: string) {
    if (typeof text !== 'string' || !text.startsWith('|') || !text.includes('\n') || text.length > 20_000) return null;
    const lines = text.split('\n');
    if (lines.length < 2 || lines.length > MAX_TABLE_ROWS + 1) return null;
    const rows = lines.map(tableRow);
    if (!rows.every((row): row is string[] => row !== null)) return null;
    const columns = rows[0].length;
    if (columns > MAX_TABLE_COLS || rows.some(row => row.length !== columns || row.some(cell => cell.length > MAX_CELL_LENGTH || /[^\u0009\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(cell)))) return null;
    if (!rows[1].every(cell => /^:?-{3,}:?$/.test(cell))) return null;
    const align = rows[1].map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : (cell.startsWith(':') ? 'left' : ''));
    rows.splice(1, 1);
    return {rows, align};
  }
  /** @brief ソース中の表ブロックを取得する。
   * @param [in] lines 行配列
   * @param [in] start 開始行
   * @param [in] markdown Markdown形式か
   * @return 表ブロック、またはnull */
  function readTable(lines: string[], start: number, markdown = true) {
    const expand = (line: string) => line.replace(/^[ \t]+/, prefix => prefix.replace(/\t/g, '  '));
    const line = expand(lines[start] ?? '');
    const first = line.match(markdown ? /^( *)(?:(?:[-+*]|\d+[.)])[ \t]+)?(\|.*\|)[ \t]*$/ : /^( *)(\|.*\|)[ \t]*$/);
    if (!first || !tableRow(first[2])) return null;
    const prefix = line.indexOf('|');
    const separator = expand(lines[start+1] ?? '');
    if (separator.match(/^ */)![0].length !== prefix || !tableRow(separator)?.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
    const rows = [first[2], separator.trim()];
    let end = start + 2;
    while (end < lines.length) {
      const next = expand(lines[end]);
      if (next.match(/^ */)![0].length !== prefix || !next.trim().startsWith('|')) break;
      rows.push(next.trim()); end++;
      if (rows.length > MAX_TABLE_ROWS + 1) throw Error('表の行数が上限を超えています。');
    }
    const info = tableInfo(rows.join('\n'));
    if (!info) throw Error('表の列数・区切り・セルの長さが正しくありません。');
    return {end, indent:first[1].length, text:tableText(info.rows,info.align), ...info};
  }
  const MAX_BLOCK_LENGTH = 20_000, MAX_BLOCK_LINES = 100;
  /** @brief コード・引用・注記・水平線の記法を検証する。
   * @param [in] text 項目の内容
   * @return ブロック情報、またはnull */
  function blockInfo(text: string): Block | null {
    if (typeof text !== 'string' || !/^[\x60~>_*-]/.test(text) || text.length > MAX_BLOCK_LENGTH || /[^\u0009\u000A\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text)) return null;
    const lines = text.split('\n');
    if (lines.length > MAX_BLOCK_LINES) return null;
    const fence = lines[0].match(/^(\x60{3,}|~{3,})[ \t]*([A-Za-z0-9_+#.-]*)[ \t]*$/);
    if (fence && lines.length >= 2) {
      const close = new RegExp('^'+fence[1][0]+'{'+fence[1].length+',}[ \\t]*$');
      if (close.test(lines.at(-1)!) && !lines.slice(1,-1).some(line=>close.test(line))) return {kind:'codeBlock',language:fence[2],body:lines.slice(1,-1).join('\n')};
    }
    if (lines.every(line=>/^>(?:[ \t]|$)/.test(line))) {
      const body = lines.map(line=>line.replace(/^>[ \t]?/,''));
      if (/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i.test(body[0])) return null;
      return {kind:'quote',body:body.join('\n')};
    }
    if (lines.length === 1 && /^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})$/.test(text)) return {kind:'rule',body:''};
    return null;
  }
  /** @brief 旧版の通常文字と区別してブロックを取得する。
   * @param [in] item ノード
   * @return ブロック情報、またはnull */
  function nodeBlock(item: Pick<Node, "block" | "text"> | undefined) {
    return item?.block === true ? blockInfo(item.text) : null;
  }
  /** @brief Markdownブロックのノードを作成する。
   * @param [in] text ブロックの記法
   * @param [in] children 子項目
   * @param [in] format 箇条書き形式
   * @return ブロックノード */
  function blockNode(text: string,children: Node[]=[],format: NodeFormat='list'): Node {
    const block = blockInfo(text);
    if (!block) throw Error('ブロックの形式が正しくありません。');
    const item = node(block.kind === 'rule' ? '***' : text,children,format);
    item.block = true;
    return item;
  }
  /** @brief タスク記法を取得する。
   * @param [in] text 項目名
   * @return チェック状態と本文、またはnull */
  function taskInfo(text: string) {
    const match = text.match(/^\[([ xX])\][ \t]+([\s\S]+)$/);
    return match ? {checked:match[1].toLowerCase()==='x',body:match[2]} : null;
  }
  /** @brief 表・コード・引用などの連続行を読み取る。
   * @param [in] lines ソース行
   * @param [in] start 開始行
   * @param [in] markdown Markdown形式か
   * @return ブロック情報、またはnull */
  function readBlock(lines: string[],start: number,markdown=true) {
    const table = readTable(lines,start,markdown);
    if (table) return {...table,kind:'table' as const};
    const line = (lines[start]??'').replace(/^[ \t]+/,p=>p.replace(/\t/g,'  '));
    const match = line.match(markdown?/^( *)(?:(?:[-+*]|\d+[.)])[ \t]+)?(.*)$/:/^( *)(.*)$/);
    if (!match) return null;
    const head = match[2].startsWith('>') ? match[2] : match[2].trimEnd(), prefix = line.length-match[2].length;
    if (!/^[`~>_*-]/.test(head)) return null;
    const fence = head.match(/^(\x60{3,}|~{3,})[ \t]*([A-Za-z0-9_+#.-]*)[ \t]*$/);
    const quote = /^>(?:[ \t]|$)/.test(head);
    let end=start+1, parts=[head], length=head.length;
    if (fence || quote) {
      let closed = quote;
      const close = fence ? new RegExp('^'+fence[1][0]+'{'+fence[1].length+',}[ \\t]*$') : null;
      while (end<lines.length) {
        const raw=lines[end];
        if (!raw.startsWith(' '.repeat(prefix)) && (quote || raw.trim())) break;
        const body=raw.slice(prefix);
        if (quote && !/^>(?:[ \t]|$)/.test(body)) break;
        parts.push(body); end++; length+=body.length+1;
        if (parts.length>MAX_BLOCK_LINES || length>MAX_BLOCK_LENGTH) throw Error('ブロックのサイズ上限を超えています。');
        if (!quote && close?.test(body)) {
          closed=true; break;
        }
      }
      if (!closed) throw Error('コードの終了記号がありません。');
    }
    const text=parts.join('\n'), info=blockInfo(text);
    if (!info) {
      if (fence || quote) throw Error('ブロックの形式が正しくありません。');
      return null;
    }
    return {...info,text,end,indent:match[1].length};
  }
  /** @brief 表のセルをノード内の短い表示にする。
   * @param [in] cell セル
   * @return 表示文字列 */
  function tableCellLabel(cell: string) {
    const text = inlineRuns(cell.replace(/\\\|/g,'|')).map(run => run.text).join('');
    let result = '', width = 0;
    for (const char of text) {
      const next = (char.codePointAt(0) ?? 0) > 255 ? 2 : 1;
      if (width + next > 13) return result + '…';
      result += char; width += next;
    }
    return result;
  }
  /** @brief 外部データを検証し新しいIDで正規化する。
   * @param [in] roots 外部の項目配列
   * @param [in] copy 新しいIDのコピーを作成するか
   * @return 正規化済み配列 */
  function normalize(roots: Node[], copy = true): Node[] {
    let count = 0, imageTotal = 0, images = 0, tableTotal = 0, noteTotal = 0;
    /** @brief 項目と子孫を検証する。
     * @param [in] item 項目
     * @param [in] depth 深さ
     * @return 正規化済み項目 */
    function visit(item: Node, depth: number): Node {
      if (++count > MAX_NODES || depth > MAX_DEPTH) throw Error('項目数または階層の上限を超えています。');
      if (!item || typeof item.text !== 'string' || !Array.isArray(item.children)) throw Error('項目の形式が正しくありません。');
      const image = imageInfo(item.text), table = tableInfo(item.text), block = item.block === true ? blockInfo(item.text) : null;
      if (item.block !== undefined && (item.block !== true || !block)) throw Error('ブロック指定が正しくありません。');
      if (table || block) {
        tableTotal += item.text.length;
        if (tableTotal > 1_500_000) throw Error('表の合計サイズが上限を超えています。');
      }
      if (image) {
        imageTotal += image.src.length;
        if (++images > MAX_IMAGES || imageTotal > MAX_IMAGE_TOTAL) throw Error('埋め込み画像の合計上限を超えています。');
      }
      if (!table && !block && (!item.text.trim() || (!image && item.text.length > MAX_LABEL) || /[^\u0009\u000A\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(item.text) || (item.text.includes('\n') && item.text.split('\n').some(line=>!line.trim())) || (item.format === 'heading' && item.text.includes('\n')))) throw Error('項目は1〜'+MAX_LABEL+'文字、空行なしで入力してください。見出しは1行のみです。');
      const text = !table && !block && !image && item.text.includes('\n') ? item.text.split('\n').map(line=>line.trim()).join('\n') : item.text;
      if (item.format !== undefined && !['heading', 'list', 'ordered'].includes(item.format)) throw Error('項目の書式が正しくありません。');
      if (item.number !== undefined && (!Number.isSafeInteger(item.number) || item.number < 0 || item.number > 999999999 || item.format !== 'ordered')) throw Error('番号付きリストの番号が不正です。');
      let note;
      if (item.note !== undefined) {
        note = normalizeNote(item.note);
        if (note && (image || table || block)) throw Error('画像・表・ブロックには注釈を設定できません。');
        noteTotal += note.length;
        if (noteTotal > MAX_NOTE_TOTAL) throw Error('注釈の合計サイズが上限を超えています。');
      }
      if (copy) {
        const children = item.children.map(child => visit(child, depth + 1));
        const format = (table || block) && item.format !== 'ordered' ? 'list' : item.format;
        const result = block ? blockNode(item.text,children,format) : node(table ? tableText(table.rows,table.align) : text.trim(),children,format);
        if (item.number !== undefined) {
          result.number = item.number;
        }
        if (note) {
          result.note = note;
        }
        return result;
      }
      if (note) {
        item.note = note;
      } else {
        delete item.note;
      }
      item.text = table ? tableText(table.rows,table.align) : text;
      if (block) {
        item.block = true;
        if (block.kind === 'rule') {
          item.text = '***';
        }
      }
      if ((table || block) && item.format !== 'ordered') {
        item.format = 'list';
      }
      for (const child of item.children) visit(child, depth + 1);
      return item;
    }
    if (!Array.isArray(roots)) throw Error('項目配列がありません。');
    if (copy) {
      const result = roots.map(item => visit(item,1));
      orderedNumbers(result);
      return result;
    }
    for (const item of roots) visit(item, 1);
    orderedNumbers(roots);
    return roots;
  }
  /** @brief 階層を検索し操作に必要な位置情報を返す。
   * @param [in] roots 項目配列
   * @param [in] id 対象ID
   * @param [in] parent 親項目
   * @return 位置情報、またはnull */
  function find(roots: Node[], id: string, parent: Node | null = null): {item: Node; parent: Node | null; siblings: Node[]; index: number} | null {
    if (!id || id === DOCUMENT_ROOT_ID) return null;
    for (let index = 0; index < roots.length; index++) {
      const item = roots[index];
      if (item.id === id) return {item, parent, siblings: roots, index};
      const result = find(item.children, id, item);
      if (result) return result;
    }
    return null;
  }
  /** @brief インデックス列でノードを特定する。
   * @param [in] roots 本文の項目配列
   * @param [in] id 対象ID
   * @return 項目の位置（中心は空配列、未選択はnull） */
  function pathFor(roots: Node[], id: string) {
    if (!id) {
      return null;
    }
    const path: number[] = [];
    /** @brief 対象に至る添字だけをpathに残す。
     * @param [in] items 検索する項目
     * @return 対象が見つかった場合はtrue */
    function visit(items: Node[]) {
      for (let i = 0; i < items.length; i++) {
        path.push(i);
        if (items[i].id === id || visit(items[i].children)) {
          return true;
        }
        path.pop();
      }
      return false;
    }
    return id === DOCUMENT_ROOT_ID || visit(roots) ? path : null;
  }
  /** @brief 対象までの祖先を展開する。
   * @param [in] roots 項目配列
   * @param [in] id 表示する項目ID
   * @param [in,out] collapsed 折りたたみ状態
   * @retval true 祖先を展開した
   * @retval false 展開不要 */
  function expandAncestors(roots: Node[],id: string,collapsed: Set<string>) {
    if (!collapsed.size || !id || id === DOCUMENT_ROOT_ID) return false;
    const path = pathFor(roots, id);
    if (!path) {
      return false;
    }
    let changed = collapsed.delete(DOCUMENT_ROOT_ID);
    let items = roots;
    for (let i = 0; i < path.length - 1; i++) {
      const ancestor = items[path[i]];
      if (collapsed.delete(ancestor.id)) {
        changed = true;
      }
      items = ancestor.children;
    }
    return changed;
  }
  /** @brief 循環や無変更を除外し、部分木の移動先を計算する。
   * @param [in] roots 項目配列
   * @param [in] id 移動する項目
   * @param [in] targetId 移動先の項目
   * @param [in] position before/after/child
   * @return 移動計画、またはnull */
  function movePlan(roots: Node[], id: string, targetId: string, position: string) {
    if (!id || !targetId || id === targetId || !['before', 'after', 'child'].includes(position)) return null;
    const source = find(roots, id), target = find(roots, targetId);
    if (!source || !target || find(source.item.children, targetId)) return null;
    const siblings = position === 'child' ? target.item.children : target.siblings;
    let index = position === 'child' ? siblings.length : target.index + (position === 'after' ? 1 : 0);
    if (siblings === source.siblings && source.index < index) {
      index--;
    }
    if (siblings === source.siblings && source.index === index) return null;
    return {source, siblings, index};
  }
  /** @brief 子孫ごと項目を移動する。呼出側が階層上限と履歴を管理する。
   * @param [in,out] roots 項目配列
   * @param [in] id 移動する項目
   * @param [in] targetId 移動先
   * @param [in] position before/after/child
   * @retval true 移動した
   * @retval false 移動できない、または無変更 */
  function move(roots: Node[], id: string, targetId: string, position: string) {
    const plan = movePlan(roots, id, targetId, position);
    if (!plan) return false;
    plan.source.siblings.splice(plan.source.index, 1);
    plan.siblings.splice(plan.index, 0, plan.source.item);
    return true;
  }
  /** @brief 選択ノードの部分木を矢印キーの方向へ移動する。
   * @param [in,out] roots 項目配列
   * @param [in] id 移動対象ID
   * @param [in] key 矢印キー
   * @retval true 移動成功
   * @retval false 移動先がない、または無効な方向 */
  function moveByArrow(roots: Node[],id: string,key: string) {
    const pos = find(roots,id);
    if (!pos) return false;
    if (key === 'ArrowLeft') {
      return Boolean(pos.parent && move(roots,id,pos.parent.id,'after'));
    }
    if (key === 'ArrowRight') {
      const previous = pos.siblings[pos.index-1];
      return Boolean(previous && move(roots,id,previous.id,'child'));
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const up = key === 'ArrowUp';
      const target = pos.siblings[pos.index+(up?-1:1)];
      return Boolean(target && move(roots,id,target.id,up?'before':'after'));
    }
    return false;
  }
  /** @brief 階層として扱えないブロック開始記号を識別する。
   * @param [in] text 項目の文字列
   * @retval true 非対応ブロックの開始
   * @retval false 通常の文字列 */
  function unsupportedBlock(text: string) {
    return /^(?:```|~~~|>|\||<(?:[a-zA-Z!/])|(?:[-*_]\s*){3,}$|:?-{3,}:?\s*\|)/.test(text);
  }
  /** @brief インラインMarkdownは保持し、衝突するブロック記号だけをエスケープする。
   * @param [in] text 項目名
   * @return Markdown箇条書き用文字列 */
  function escapeMarkdown(text: string) {
    return unsupportedBlock(text.replace(/^\\+/, '')) ? '\\' + text : text;
  }
  /** @brief ブロック衝突を避けるための先頭エスケープだけを復元する。
   * @param [in] text 項目名
   * @return 項目名 */
  function unescapeMarkdown(text: string) {
    return text.startsWith('\\') && unsupportedBlock(text.replace(/^\\+/, '')) ? text.slice(1) : text;
  }
  /** @brief テキストの階層を解釈する。
   * @param [in] source テキスト
   * @param [in] markdown Markdownとして解釈するか
   * @param [out] sourceLevels 原文の見出しレベル（任意）
   * @param [in] notes 脚注定義（任意）
   * @param [out] used 使用済み脚注ID（任意）
   * @return 項目配列 */
  /** @brief 箇条書きの明示的なハード改行を読み取る。
   * @param [in] lines 原文行
   * @param [in] index 開始行番号
   * @return 継続行を含む本文と終了位置。対象外ならnull */
  function readHardBreak(lines: string[],index: number) {
    const first = lines[index].replace(/^[ \t]+/,prefix=>prefix.replace(/\t/g,'  '));
    const match = first.match(/^( *)([-+*]|\d{1,9}[.)])([ \t]+)(\S.*)$/);
    if (!match || !/ {2,}$/.test(first)) return null;
    const indent = match[1].length + match[2].length + match[3].replace(/\t/g,'  ').length;
    const parts = [match[4].trimEnd()];
    let end = index+1;
    while (/ {2,}$/.test(lines[end-1]) && end < lines.length) {
      const next = lines[end].replace(/^[ \t]+/,prefix=>prefix.replace(/\t/g,'  '));
      if (!next.startsWith(' '.repeat(indent))) break;
      const body = next.slice(indent);
      const trimmed = body.trim();
      if (!trimmed || /^(?:[-+*]|\d{1,9}[.)])\s+/.test(trimmed) || /^#{1,6}\s/.test(trimmed) || unsupportedBlock(trimmed)) break;
      parts.push(/^\d{1,9}\\+[.)]\s/.test(trimmed) ? trimmed.replace(/^(\d+)\\/,'$1') : /^\\+(?:[-+*]|#{1,6})\s/.test(trimmed) ? trimmed.slice(1) : unescapeMarkdown(trimmed));
      end++;
    }
    if (parts.length===1) return null;
    parts[0] = unescapeMarkdown(parts[0]);
    return {text:parts.join('\n'),end,indent,marker:match[2]};
  }
  function parseText(source: string, markdown: boolean, sourceLevels: Map<string, number> | null = null, notes: Map<string, string> | null = null, used: Set<string> | null = null): Node[] {
    const roots: Node[] = [];
    const headings: {level: number; item: Node}[] = [];
    let list: {indent: number; item: Node}[] = [];
    let count = 0;
    const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const raw = lines[index];
      if (!raw.trim()) continue;
      if (++count > MAX_NODES) throw Error('項目数の上限を超えています。');
      const line = raw.replace(/^[ \t]+/, prefix => prefix.replace(/\t/g, '  '));
      const table = markdown ? readBlock(lines,index,true) : readTable(lines,index,false);
      if (table) {
        const marked = markdown && /^ *(?:[-+*]|\d+[.)])\s+/.test(line);
        if (markdown && !marked) {
          list = [];
        }
        while (list.length && list.at(-1)!.indent >= table.indent) list.pop();
        if (list.length + headings.length >= MAX_DEPTH) throw Error('階層が深すぎます。');
        const order = markdown && line.match(/^ *(\d{1,9})[.)]\s+/);
        const format = order ? 'ordered' : 'list';
        const item = 'rows' in table ? node(table.text,[],format) : blockNode(table.text,[],format);
        if (order) {
          item.number = Number(order[1]);
        }
        (list.at(-1)?.item.children ?? headings.at(-1)?.item.children ?? roots).push(item);
        list.push({indent:table.indent, item});
        index = table.end - 1;
        continue;
      }
      const heading = markdown && line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      if (heading) {
        const level = heading[1].length;
        while (headings.length && headings.at(-1)!.level >= level) headings.pop();
        const item = node(heading[2].trim(), [], 'heading');
        if (sourceLevels) {
          sourceLevels.set(item.id, level);
        }
        (headings.at(-1)?.item.children ?? roots).push(item);
        headings.push({level, item});
        list = [];
        continue;
      }
      if (markdown && /^\s*(?:(?:[-+*]|\d+[.)])\s+)?(?:```|~~~|>|\||<(?:[a-zA-Z!/])|(?:[-*_]\s*){3,}$|:?-{3,}:?\s*\|)/.test(line)) {
        throw Error('HTMLまたは不正なブロックは変換できません。記法を確認してください。');
      }
      const indent = line.match(/^ */)![0].length;
      const body = line.trim();
      const marker = markdown && body.match(/^(?:[-+*]|\d+[.)])\s+(.+)$/);
      if (markdown && !marker && indent >= 4) throw Error('インデント付きコード・複数行項目は変換対象外です。');
      if (markdown && !marker) {
        list = [];
        (headings.at(-1)?.item.children ?? roots).push(node(body, [], 'list'));
        continue;
      }
      while (list.length && list.at(-1)!.indent >= indent) list.pop();
      if (list.length + headings.length >= MAX_DEPTH) throw Error('階層が深すぎます。');
      const hard = markdown ? readHardBreak(lines,index) : null;
      const item = node(hard ? hard.text : (markdown ? unescapeMarkdown(marker ? marker[1] : body) : body).trim(), [], markdown ? (/^\d+[.)]\s+/.test(body) ? 'ordered' : 'list') : undefined);
      if (item.format === 'ordered') {
        if (!/^\d{1,9}[.)]\s/.test(body)) throw Error('番号は9桁までです。');
        item.number = Number(body.match(/^\d{1,9}/)![0]);
      }
      (list.at(-1)?.item.children ?? headings.at(-1)?.item.children ?? roots).push(item);
      list.push({indent, item});
      if (hard) {
        index = hard.end-1;
      }
    }
    if (notes?.size) {
      for (const item of itemsInOrder(roots)) {
        if (item.block || tableInfo(item.text)) continue;
        const entry = splitNote(item.text, notes);
        if (entry.note) {
          item.text = entry.text;
          item.note = entry.note;
          used?.add(entry.id!);
        }
      }
    }
    return normalize(roots, false);
  }
  /** @brief 階層を維持できる実際の見出しレベルを決定する。
   * @param [in] roots 項目配列
   * @param [in] override 切替の試算用のIDと書式
   * @param [out] candidates 見出し化可能な項目ID（任意）
   * @param [in] startLevel 本文の開始レベル（旧形式の移行時のみ1）
   * @return IDごとの見出しレベル（0は箇条書き） */
  function headingPlan(roots: Node[], override: {id: string; format: NodeFormat} | null = null, candidates: Set<string> | null = null, startLevel = 2, legacy = false) {
    const levels = new Map<string, number>();
    const fixedList = (item: Node) => tableInfo(item.text) || item.block || item.text.includes('\n');
    const formatOf = (item: Node) => fixedList(item) || (override?.id === item.id ? override.format : item.format) === 'ordered' ? 'list' : (override?.id === item.id ? override.format : item.format);
    /** @brief 兄弟の箇条書き接頭部と見出し接尾部を決める。
     * @param [in] items 兄弟項目
     * @param [in] depth 階層
     * @param [in] allowed 見出しを許可するか */
    function visit(items: Node[], depth: number, allowed: boolean) {
      let firstHeading = items.length;
      if (allowed && depth <= 6) {
        let lastList = -1;
        for (let i = 0; i < items.length; i++) {
          if (formatOf(items[i]) === 'list' || (!legacy && formatOf(items[i]) !== 'heading')) {
            lastList = i;
          }
        }
        if (candidates) {
          for (let i = Math.max(0, lastList); i < items.length; i++) {
            if (!fixedList(items[i]) && (legacy || items[i].format === 'heading')) {
              candidates.add(items[i].id);
            }
          }
        }
        const automatic = legacy && depth - startLevel + 1 <= MAX_HEADING_DEPTH && items.every(item => item.children.length > 0);
        for (let i = lastList + 1; i < items.length; i++) {
          const format = formatOf(items[i]);
          if (format === 'heading' || (format === undefined && automatic)) {
            firstHeading = i;
            break;
          }
        }
      }
      for (let i = 0; i < items.length; i++) {
        const item = items[i], heading = i >= firstHeading;
        levels.set(item.id, heading ? depth : 0);
        visit(item.children, depth + 1, heading);
      }
    }
    visit(roots, startLevel, true);
    return levels;
  }
  /** @brief 選択項目の実際の書式を反転できるか試算する。
   * @param [in] roots 項目配列
   * @param [in] id 選択ID
   * @return 切替先の書式、またはnull */
  function toggleFormat(roots: Node[], id: string) {
    const candidates = new Set<string>();
    const current = headingPlan(roots, null, candidates);
    if (!current.has(id)) return null;
    if (current.get(id)) return 'list';
    return candidates.has(id) ? 'heading' : null;
  }
  /** @brief 通常の文字項目が書式選択に対応するか。
   * @param [in] item 項目
   * @retval true 書式変更可能
   * @retval false 特殊項目または項目なし */
  function isTextNode(item: Node | null | undefined): boolean {
    return Boolean(item && !item.block && !imageInfo(item.text) && !tableInfo(item.text));
  }
  /** @brief 実際の表示書式を4種類の選択肢に対応させる。
   * @param [in] item 項目
   * @param [in] heading 実際に見出しとして表示されるか
   * @return 表示書式 */
  function nodeFormat(item: Node, heading: boolean) {
    return heading ? 'heading' : taskInfo(item.text) ? 'task' : item.format === 'ordered' ? 'ordered' : 'list';
  }
  /** @brief 通常の文字項目の書式を変更し、本文と階層を保持する。
   * @param [in,out] roots 項目配列
   * @param [in] id 選択項目ID
   * @param [in] kind heading/list/ordered/task
   * @retval true 変更した
   * @retval false 変更不要または変更不可 */
  function setNodeFormat(roots: Node[], id: string, kind: "list" | "ordered" | "task" | "heading") {
    const item = find(roots, id)?.item;
    if (!item || !isTextNode(item) || !['heading','list','ordered','task'].includes(kind)) return false;
    const heading = Boolean(headingPlan(roots).get(id));
    if (kind === 'heading' && !heading && toggleFormat(roots, id) !== 'heading') return false;
    const task = heading ? null : taskInfo(item.text);
    const combined = Boolean(task && item.format === 'ordered');
    if (nodeFormat(item, heading) === kind && !combined) return false;
    const text = task ? task.body : item.text;
    // 見出し中のタスクに似た文字列は本文として扱い、リスト化時は曖昧さを避ける。
    item.text = kind === 'task' ? (task?.checked ? '[x] ' : '[ ] ') + text : kind !== 'heading' && heading && taskInfo(text) ? '\\'+text : text;
    item.format = kind === 'task' ? 'list' : kind;
    if (kind !== 'ordered') {
      delete item.number;
    }
    return true;
  }
  /** @brief テキストを階層付きで出力する。
   * @param [in] roots 項目配列
   * @param [in] markdown Markdown見出しと箇条書きを使用するか
   * @param [in] noteRef 注釈参照を生成する関数（任意）
   * @return テキスト */
  function toText(roots: Node[], markdown: boolean, noteRef: ((note?: string) => string) | null = null) {
    const lines: string[] = [];
    const levels = markdown ? headingPlan(roots) : null;
    const numbers = markdown ? orderedNumbers(roots) : null;
    /** @brief 項目を順番に出力する。
     * @param [in] items 項目配列
     * @param [in] depth 実際の階層（ルートは1）
     * @param [in] listDepth 箇条書きの深さ。-1は見出しを使用可能 */
    function visit(items: Node[], depth: number, listDepth: number) {
      for (const item of items) {
        const table = tableInfo(item.text), block = nodeBlock(item);
        if (markdown && levels?.get(item.id)) {
          lines.push('#'.repeat(levels?.get(item.id) ?? 0)+' '+item.text+(noteRef ? noteRef(item.note) : ''));
          visit(item.children,depth+1,-1);
          continue;
        }
        const indent = markdown ? Math.max(0,listDepth) : (depth-1)*2;
        const prefix = ' '.repeat(indent);
        const marker = markdown ? (item.format==='ordered' ? String(numbers?.get(item.id))+'. ' : '- ') : '';
        if (table || block) {
          const rows=(table?tableText(table.rows,table.align):item.text).split('\n');
          lines.push(prefix+marker+rows[0]);
          for (const row of rows.slice(1)) {
            lines.push(prefix+' '.repeat(marker.length)+row);
          }
          if (!markdown) {
            lines.push('');
          }
        } else {
          const parts = item.text.split('\n');
          const note = noteRef ? noteRef(item.note) : '';
          if (!markdown && parts.length>1) throw Error('複数行の項目はMarkdownまたはJSONを使用してください。');
          const escaped = parts.map((part,i) => {
            if (!markdown) return part;
            if (i && /^(?:\\*(?:[-+*]|#{1,6})|\d{1,9}\\*[.)])\s/.test(part)) {
              return /^\d/.test(part) ? part.replace(/^(\d+)/,'$1\\') : '\\'+part;
            }
            return escapeMarkdown(part);
          });
          lines.push(prefix+marker+escaped.join('  \n'+prefix+' '.repeat(marker.length))+note);
        }
        visit(item.children,depth+1,markdown?indent+marker.length:-1);
      }
    }
    visit(roots, 1, -1);
    return lines.length ? lines.join('\n') + '\n' : '';
  }
  /** @brief XML内の特殊文字をエスケープする。
   * @param [in] value 文字列
   * @return XML用文字列 */
  function xml(value: string) {
    const entities: Record<string, string> = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;', '\t':'&#9;', '\n':'&#10;'};
    return value.replace(/[&<>"'\t\n]/g, char => entities[char]);
  }
  /** @brief OPMLを読み込む。
   * @param [in] source XML文字列
   * @return ドキュメント */
  function parseOpml(source: string): Document {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('DOCTYPE・ENTITYを含むXMLは読み込めません。');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'opml') throw Error('OPML形式が正しくありません。');
    const body = doc.querySelector('body');
    if (!body) throw Error('OPMLにbodyがありません。');
    /** @brief XML階層を読み取る。
     * @param [in] parent 親要素
     * @param [in] depth 深さ
     * @return 項目配列 */
    function visit(parent: Element, depth: number): Node[] {
      if (depth > MAX_DEPTH + 1) throw Error('階層が深すぎます。');
      return Array.from(parent.children).filter(el => el.localName === 'outline').map(el => ({id:'', text: el.getAttribute('text') ?? el.getAttribute('title') ?? '', children: visit(el, depth + 1)}));
    }
    const ignored = Array.from(doc.querySelectorAll('outline')).some(el =>
      Array.from(el.attributes).some(attr => !['text', 'title'].includes(attr.name)) ||
      (el.hasAttribute('text') && el.hasAttribute('title') && el.getAttribute('text') !== el.getAttribute('title')) ||
      Array.from(el.children).some(child => child.localName !== 'outline')) ||
      Array.from(body.children).some(child => child.localName !== 'outline') ||
      Array.from(doc.querySelector('head')?.children ?? []).some(el => el.localName !== 'title');
    const result: Document = {title: validateTitle(doc.querySelector('head > title')?.textContent || '無題'), roots: normalize(visit(body, 1))};
    if (ignored) {
      result.warning = 'OPMLの補助情報・注釈・属性は保持しません。';
    }
    return result;
  }
  /** @brief OPMLを出力する。
   * @param [in] doc ドキュメント
   * @return XML文字列 */
  function toOpml(doc: Document) {
    if (hasNotes(doc) || doc.crossLinks?.length) throw Error('注釈・矢印を保持するにはJSONを使用してください。');
    const pending = [...doc.roots];
    while (pending.length) {
      const item = pending.pop();
      if (item!.format === 'ordered' || nodeBlock(item)) throw Error('番号付き項目やブロックを保持するにはJSONを使用してください。');
      for (const child of item!.children) pending.push(child);
    }
    /** @brief 項目をXMLへ変換する。
     * @param [in] items 項目配列
     * @return XML文字列 */
    function visit(items: Node[]): string { return items.map(item => `<outline text="${xml(item.text)}">${visit(item.children)}</outline>`).join(''); }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>${xml(doc.title)}</title></head><body>${visit(doc.roots)}</body></opml>\n`;
  }
  /** @brief FreeMind XMLのテキストと階層を読み込む。
   * @param [in] source XML文字列
   * @param [in] title ファイル名由来のタイトル
   * @return ドキュメント */
  function parseMindmap(source: string, title: string): Document {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('DOCTYPE・ENTITYを含むXMLは読み込めません。');
    const xmlDoc = new DOMParser().parseFromString(source, 'application/xml');
    if (xmlDoc.querySelector('parsererror') || xmlDoc.documentElement.localName !== 'map') throw Error('FreeMind形式が正しくありません。');
    const root = Array.from(xmlDoc.documentElement.children).find(el => el.localName === 'node');
    if (!root) throw Error('中心ノードがありません。');
    /** @brief ノードの階層を読み取る。
     * @param [in] el ノード要素
     * @param [in] depth 深さ
     * @return 項目 */
    function visit(el: Element, depth: number): Node {
      if (depth > MAX_DEPTH + 1) throw Error('階層が深すぎます。');
      if (!el.hasAttribute('TEXT') && Array.from(el.children).some(child => child.localName === 'richcontent')) {
        throw Error('リッチテキストのみのノードは変換できません。通常のテキストへ変換してください。');
      }
      return {id:'', text: el.getAttribute('TEXT') ?? '', children: Array.from(el.children).filter(child => child.localName === 'node').map(child => visit(child, depth + 1))};
    }
    const item = visit(root, 0);
    const virtual = (root.getAttribute('TOTONOU_FOREST') ?? root.getAttribute('TREEFORM_FOREST')) === 'true';
    const ignored = Array.from(xmlDoc.querySelectorAll('node')).some(el =>
      Array.from(el.attributes).some(attr => !['TEXT', 'TOTONOU_FOREST', 'TREEFORM_FOREST'].includes(attr.name)) ||
      Array.from(el.children).some(child => child.localName !== 'node')) ||
      Array.from(xmlDoc.documentElement.children).some(el => el !== root) ||
      Array.from(xmlDoc.documentElement.attributes).some(attr => !['version', 'TOTONOU_TITLE', 'TREEFORM_TITLE'].includes(attr.name));
    const result: Document = {title: validateTitle(xmlDoc.documentElement.getAttribute('TOTONOU_TITLE') || xmlDoc.documentElement.getAttribute('TREEFORM_TITLE') || title), roots: normalize(virtual ? item.children : [item])};
    if (ignored) {
      result.warning = 'FreeMindの装飾・注釈・任意配置などの補助情報は保持しません。';
    }
    return result;
  }
  /** @brief 見出しの階層を正規化し、既存アンカーの接続先を保持する。
   * @param [in,out] doc ドキュメント
   * @param [in] body Markdown本文
   * @param [in] sourceLevels 原文の見出しレベル
   * @param [in] sourceTitle 原文のH1タイトル（存在する場合） */
  function normalizeMarkdownBody(doc: Document, body: string, sourceLevels: Map<string, number>, sourceTitle?: string) {
    const items = itemsInOrder(doc.roots);
    if (items.some(item => item.text.includes('](#'))) {
      const old = anchors(doc.roots, null, sourceTitle, sourceLevels);
      const before = rootsKey(doc.roots);
      if (reconcileAnchors(old, doc.roots, doc.title, true)) {
        doc.warning = '見出し上限により維持できないリンク先があります。該当するリンクは文字だけ保持します。';
      }
      if (before !== rootsKey(doc.roots)) return;
    }
    const planned = headingPlan(doc.roots);
    if (items.every(item => (sourceLevels.get(item.id) || 0) === planned.get(item.id))) {
      if (body !== toText(doc.roots, true)) {
        doc.markdownSource = body;
      }
    }
  }
  /** @brief 先頭の単独H1を文書名とし、複数H1の場合は全項目を本文に保持する。
   * @param [in] source Markdown原文
   * @param [in] fallbackTitle H1がない場合の文書名
   * @return ドキュメント */
  function parseMarkdown(source: string, fallbackTitle: string): Document {
    const extracted = extractNotes(source), notes = extracted.notes, used = new Set<string>();
    source = extracted.source;
    const first = source.match(/^(?:[ \t]*\r?\n)* {0,3}#(?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/);
    const root = first ? splitNote(first[1] || '', notes) : null;
    let title = fallbackTitle, body = source, sourceTitle, roots, note;
    let levels = new Map();
    if (first && root && root.text.trim().length <= 120) {
      const rest = source.slice(first[0].length);
      roots = parseText(rest, true, levels, notes, used);
      if (![...levels.values()].includes(1)) {
        title = validateTitle(root.text);
        sourceTitle = title;
        body = rest;
        if (root.note) {
          note = root.note;
          used.add(root.id!);
        }
      } else {
        roots = undefined;
      }
    }
    if (!roots) {
      levels = new Map();
      used.clear();
      roots = parseText(source, true, levels, notes, used);
    }
    if (used.size !== notes.size) throw Error('参照のない脚注、またはノード末尾以外の脚注があります。');
    const doc: Document = {title: validateTitle(title), roots};
    if (note) {
      doc.note = note;
    }
    normalizeMarkdownBody(doc, body, levels, sourceTitle);
    if (notes.size) {
      delete doc.markdownSource;
    }
    return doc;
  }
  const DOCUMENT_FIELDS = new Set(['schemaVersion', 'titleHeading', 'title', 'roots', 'crossLinks', 'note', 'markdownSource']);
  const NODE_FIELDS = new Set(['id', 'text', 'children', 'format', 'block', 'number', 'note']);

  /** @brief Bind unknown JSON fields to stable IDs only when metadata exists.
   * @param [in,out] doc Normalized document.
   * @param [in] json Original parsed data. */
  function retainMetadata(doc: Document, json: Record<string, unknown> & {roots: JsonNode[]}) {
    const nodes: NonNullable<Document['jsonExtras']>['nodes'] = {};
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
  }
  /** @brief 入力形式を判定し階層へ変換する。
   * @param [in] source ファイル内容
   * @param [in] format 形式
   * @param [in] filename ファイル名
   * @param [in] preserveMetadata JSONの補助情報を編集用に保持するか
   * @return ドキュメント */
  function parse(source: string, format: string, filename = '', preserveMetadata = false): Document {
    if (source.length > MAX_JSON_SOURCE_LENGTH) throw Error('ファイルが大きすぎます（最大2400万文字）。');
    source = source.replace(/^\uFEFF/, '');
    const title = filename.replace(/\.[^.]+$/, '') || '無題';
    if (format === 'auto') {
      if (/\.json$/i.test(filename)) { format = 'json'; }
      else if (/\.mm$/i.test(filename)) { format = 'mindmap'; }
      else if (/\.opml$/i.test(filename)) { format = 'opml'; }
      else if (/\.txt$/i.test(filename)) { format = 'outline'; }
      else if (/\.(md|markdown)$/i.test(filename)) { format = 'markdown'; }
      else if (/^\s*\{\s*"schemaVersion"/.test(source)) { format = 'json'; }
      else if (/^\s*(?:<\?xml[^>]*>\s*)?<map\b/i.test(source)) { format = 'mindmap'; }
      else if (/\.xml$/i.test(filename) || /^\s*(?:<\?xml[^>]*>\s*)?<opml\b/i.test(source)) { format = 'opml'; }
      else { format = 'markdown'; }
    }
    if (format !== 'json' && source.length > MAX_SOURCE_LENGTH) throw Error('ファイルが大きすぎます（最大800万文字）。');
    if (format === 'json') {
      const data = JSON.parse(source);
      if (data?.schemaVersion !== 1 || typeof data.title !== 'string') throw Error('totonou JSON v1ではありません。');
      const result: Document = {title: validateTitle(data.title), roots: normalize(data.roots)};
      if (data.note !== undefined) {
        const note = normalizeNote(data.note);
        if (note) {
          result.note = note;
        }
      }
      if (data.markdownSource !== undefined) {
        if (typeof data.markdownSource !== 'string' || data.markdownSource.length > MAX_SOURCE_LENGTH) throw Error('Markdown原文が正しくありません。');
        const rawLevels = new Map();
        const parsed = parseText(data.markdownSource, true, rawLevels);
        if (rootsKey(parsed) !== rootsKey(result.roots)) throw Error('Markdown原文と階層が一致しません。');
        // 旧JSONには書式がないため、保持された原文から補う。
        const pairs = result.roots.map<[Node, Node]>((item, i) => [item, parsed[i]]);
        while (pairs.length) {
          const [item, sourceItem] = pairs.pop()!;
          if (item.format === undefined || (item.format === 'list' && sourceItem.format === 'ordered' && item.number === undefined)) {
            item.format = sourceItem.format;
            if (sourceItem.number !== undefined) {
              item.number = sourceItem.number;
            }
          }
          item.children.forEach((child, i) => pairs.push([child, sourceItem.children[i]]));
        }
        const startLevel = data.titleHeading === true ? 2 : 1;
        const levels = headingPlan(result.roots, null, null, startLevel, data.crossLinks === undefined);
        const sourceLevels = headingPlan(parsed, null, null, startLevel);
        const actual = [...levels.values()].map(Boolean);
        const expected = [...sourceLevels.values()].map(Boolean);
        const actualNumbers = [...orderedNumbers(result.roots).values()];
        const expectedNumbers = [...orderedNumbers(parsed).values()];
        if (JSON.stringify(actualNumbers) !== JSON.stringify(expectedNumbers)) throw Error('Markdown原文と番号付きリストが一致しません。');
        if (actual.some((value, i) => value !== expected[i])) throw Error('Markdown原文と書式が一致しません。');
        const parsedItems = itemsInOrder(parsed), resultItems = itemsInOrder(result.roots);
        const originalLevels = new Map(resultItems.map((item,i)=>[item.id,rawLevels.get(parsedItems[i].id)||0]));
        normalizeMarkdownBody(result, data.markdownSource, originalLevels, data.titleHeading === true ? result.title : undefined);
      }
      if (data.markdownSource === undefined && data.titleHeading !== true) {
        const old = anchors(result.roots, null, undefined, headingPlan(result.roots, null, null, 1, data.crossLinks === undefined));
        if (reconcileAnchors(old, result.roots, result.title, true)) {
          result.warning = '見出し上限により維持できないリンク先があります。該当するリンクは文字だけ保持します。';
        }
      }
      if (data.crossLinks === undefined) {
        migrateLegacy(result);
      } else {
        loadArrows(result,data.crossLinks);
      }
      const stack = [...data.roots];
      let ignored = Object.keys(data).some(key => !DOCUMENT_FIELDS.has(key));
      while (stack.length && !ignored) {
        const item = stack.pop();
        ignored = Object.keys(item).some(key => !NODE_FIELDS.has(key));
        stack.push(...item.children);
      }
      if (ignored && preserveMetadata) {
        retainMetadata(result, data);
      } else if (ignored) {
        result.warning = [result.warning, 'JSONの補助情報は保持しません。'].filter(Boolean).join('\n');
      }
      return result;
    }
    if (format === 'opml') {
      return parseOpml(source);
    }
    if (format === 'mindmap') {
      return parseMindmap(source, title);
    }
    if (format !== 'markdown' && format !== 'outline') throw Error('未対応の形式です。');
    if (format === 'markdown') return parseMarkdown(source, title);
    return {title: validateTitle(title), roots: parseText(source, false)};
  }
  /** @brief IDと書式を除いた階層の同一性を判定するキーを生成する。
   * @param [in] roots 項目配列
   * @return 階層のキー */
  function rootsKey(roots: Node[]) {
    return JSON.stringify(roots, (key, value) => ['id', 'format','number'].includes(key) ? undefined : value);
  }
  /** @brief 原文が保持されていればそのまま出力する。
   * @param [in] doc ドキュメント
   * @return Markdownソース */
  function toMarkdown(doc: Document) {
    if (!hasNotes(doc)) return '# '+doc.title+'\n'+(doc.markdownSource ?? toText(doc.roots, true));
    const definitions: string[] = [], reserved = new Set();
    for (const text of [doc.title, ...itemsInOrder(doc.roots).map(item => item.text)]) {
      for (const match of text.matchAll(/\[\^([A-Za-z0-9_-]{1,64})\]/g)) {
        reserved.add(match[1]);
      }
    }
    let ordinal = 0;
    /** @brief 一意な脚注参照を生成する。
     * @param [in] note 注釈本文
     * @return 脚注参照 */
    function noteRef(note?: string) {
      if (!note) return '';
      let id;
      do { id = String(++ordinal); } while (reserved.has(id));
      const lines = note.split('\n');
      definitions.push('[^'+id+']: '+lines[0]+lines.slice(1).map(line => '\n    '+line).join(''));
      return ' [^'+id+']';
    }
    const title = '# '+doc.title+noteRef(doc.note)+'\n';
    const body = toText(doc.roots, true, noteRef);
    return title+body+'\n'+definitions.join('\n\n')+'\n';
  }
  /** @brief 保存用JSONを生成する。
   * @param [in] doc ドキュメント
   * @return JSON文字列 */
  const MAX_CROSS_LINKS = 12000;
  /** @brief 有効な矢印端点を列挙する。
   * @param [in] roots 本文
   * @return ID集合 */
  function arrowTargets(roots: Node[]) {
    return new Set([DOCUMENT_ROOT_ID,...itemsInOrder(roots).map(item=>item.id)]);
  }
  /** @brief 選択した枝のコピー用スナップショットを生成する。
   * @param [in] doc 文書
   * @param [in] id コピーする項目ID
   * @return 部分木と内部クロスリンク、またはnull */
  function copyBranch(doc: Document, id: string) {
    const item = find(doc.roots,id)?.item;
    if (!item) return null;
    const ids = new Set(itemsInOrder([item]).map(value=>value.id));
    const links = (doc.crossLinks ?? []).filter(link=>ids.has(link.from)&&ids.has(link.to));
    return structuredClone({item,links});
  }
  /** @brief コピーした枝を新規IDで貼り付ける。呼び出し元で履歴と文書全体を検証する。
   * @param [in,out] doc 文書
   * @param [in] parentId 貼り付け先の親ID
   * @param [in] branch コピー用スナップショット
   * @return 追加した項目ID、またはnull */
  function pasteBranch(doc: Document, parentId: string, branch: {item: Node; links: Link[]}) {
    const children = parentId === DOCUMENT_ROOT_ID ? doc.roots : find(doc.roots,parentId)?.item.children;
    if (!children || !branch) return null;
    const [item] = normalize([branch.item]);
    const original = itemsInOrder([branch.item]), copied = itemsInOrder([item]);
    const ids = new Map(original.map((value,i)=>[value.id,copied[i].id]));
    const links = branch.links.map(link=>({from:ids.get(link.from)!,to:ids.get(link.to)!}));
    if ((doc.crossLinks?.length ?? 0) + links.length > MAX_CROSS_LINKS) throw Error('矢印数の上限を超えています。');
    if (item.format === 'heading') {
      children.push(item);
    } else {
      appendListItem(children,item);
    }
    if (links.length) {
      doc.crossLinks = [...(doc.crossLinks ?? []),...links];
    }
    return item.id;
  }
  /** @brief 文書内の接続を追加または解除する。
   * @param [in,out] doc 文書
   * @param [in] from 接続元ID
   * @param [in] to 接続先ID
   * @retval true 更新成功
   * @retval false 無効な端点 */
  function toggleArrow(doc: Document,from: string,to: string) {
    const ids = arrowTargets(doc.roots);
    if (from===to || !ids.has(from) || !ids.has(to)) return false;
    const links = doc.crossLinks ?? (doc.crossLinks=[]);
    const index = links.findIndex(link=>link.from===from && link.to===to);
    if (index>=0) {
      links.splice(index,1);
    } else {
      if (links.length>=MAX_CROSS_LINKS) throw Error('矢印数の上限を超えています。');
      links.push({from,to});
    }
    return true;
  }
  /** @brief 削除されたノードの接続を除去する。
   * @param [in,out] doc 文書 */
  function pruneArrows(doc: Document) {
    if (!doc.crossLinks?.length) return;
    const ids = arrowTargets(doc.roots);
    doc.crossLinks = doc.crossLinks.filter(link=>ids.has(link.from)&&ids.has(link.to));
  }
  /** @brief JSON用に接続を位置で表現する。
   * @param [in] doc 文書
   * @return 端点の位置の配列 */
  function serializeArrows(doc: Document) {
    if (!doc.crossLinks?.length) return [];
    const paths = new Map<string, number[]>([[DOCUMENT_ROOT_ID,[]]]);
    function visit(items: Node[],path: number[]) {
      items.forEach((item,i)=>{
        const next = [...path,i];
        paths.set(item.id,next);
        visit(item.children,next);
      });
    }
    visit(doc.roots,[]);
    return (doc.crossLinks ?? []).filter(link=>paths.has(link.from)&&paths.has(link.to)).map(link=>({from:paths.get(link.from),to:paths.get(link.to)}));
  }
  /** @brief JSONの位置指定を内部IDに変換する。
   * @param [in,out] doc 文書
   * @param [in] links 位置指定
   */
  function loadArrows(doc: Document,links: unknown) {
    if (!Array.isArray(links) || links.length>MAX_CROSS_LINKS) throw Error('矢印の形式が不正です。');
    function resolve(path: unknown) {
      if (!Array.isArray(path) || path.length>MAX_DEPTH) throw Error('矢印の位置が不正です。');
      let items=doc.roots,id=DOCUMENT_ROOT_ID;
      for (const index of path) {
        if (!Number.isInteger(index)||index<0||index>=items.length) throw Error('矢印の接続先が存在しません。');
        id=items[index].id; items=items[index].children;
      }
      return id;
    }
    doc.crossLinks=[];
    const seen=new Set();
    for (const link of links) {
      const from=resolve(link?.from),to=resolve(link?.to),key=from+':'+to;
      if (from===to||seen.has(key)) throw Error('矢印が重複、または自己接続しています。');
      seen.add(key); doc.crossLinks.push({from,to});
    }
  }
  /** @brief 旧JSONの見出しと矢印を移行する。通常のMarkdownリンクは残す。
   * @param [in,out] doc 文書 */
  function migrateLegacy(doc: Document) {
    const levels=headingPlan(doc.roots,null,null,2,true);
    const byAnchor=new Map(Array.from(anchors(doc.roots,null,doc.title,levels),([id,anchor])=>[anchor,id]));
    doc.crossLinks=[];
    for (const item of itemsInOrder(doc.roots)) {
      if (levels.get(item.id)) {
        item.format='heading';
      } else if (item.format==='heading') {
        item.format='list';
      }
      const links=localLinks(item).filter(run=>run.text==='参照' && byAnchor.has(fragmentId(run.url))&&byAnchor.get(fragmentId(run.url))!==item.id);
      for (const run of links) {
        const to=byAnchor.get(fragmentId(run.url));
        if (!doc.crossLinks.some(link=>link.from===item.id&&link.to===to)) {
          doc.crossLinks.push({from:item.id,to});
        }
      }
      if (links.some(run=>run.text==='参照')) {
        const old=item.text;
        const cleaned=rewriteLinks(old,links.filter(run=>run.text==='参照'),()=> '').trim();
        if (cleaned) {
          item.text=cleaned;
          delete doc.markdownSource;
        }
      }
    }
  }
  /** @brief Markdown編集後は一意に対応する端点だけ引き継ぐ。
   * @param [in] before 変更前文書
   * @param [in] after 変更後の本文
   * @return 接続と維持不能な件数 */
  function remapArrows(before: Document,after: Node[]): {links: Link[]; lost: number} {
    if (!before.crossLinks?.length) return {links:[],lost:0};
    const old=itemsInOrder(before.roots), next=itemsInOrder(after);
    const ids=new Map([[DOCUMENT_ROOT_ID,DOCUMENT_ROOT_ID]]);
    const nextIds=new Set(next.map(item=>item.id));
    for (const item of old) {
      if (nextIds.has(item.id)) ids.set(item.id,item.id);
    }
    if (JSON.stringify(before.roots, (k,v)=>k==='id'?undefined:v)===JSON.stringify(after,(k,v)=>k==='id'?undefined:v)) {
      old.forEach((item,i)=>ids.set(item.id,next[i].id));
    } else {
      const group=(items: Node[])=>{
        const map=new Map<string, string[]>();
        for (const item of items) {
          const key=item.text;
          if (!map.has(key)) {
            map.set(key,[]);
          }
          map.get(key)!.push(item.id);
        }
        return map;
      };
      const left=group(old),right=group(next);
      for (const [key,list] of left) {
        const matches=right.get(key);
        if (list.length===1&&matches?.length===1&&!ids.has(list[0])) {
          ids.set(list[0],matches[0]);
        }
      }
    }
    const links=(before.crossLinks??[]).filter(link=>ids.has(link.from)&&ids.has(link.to)).map(link=>({from:ids.get(link.from)!,to:ids.get(link.to)!}));
    return {links,lost:(before.crossLinks??[]).length-links.length};
  }
  /** @brief 見出しの階層を崩さず通常項目を追加する。
   * @param [in,out] items 兄弟項目配列
   * @param [in] item 追加する通常項目 */
  function appendListItem(items: Node[],item: Node) {
    const index = items.findIndex(value=>value.format==='heading');
    items.splice(index<0 ? items.length : index,0,item);
  }
  /** @brief 明示的見出しを維持できない構造変更を拒否する。
   * @param [in] roots 本文 */
  function validateHeadings(roots: Node[]) {
    const levels=headingPlan(roots);
    if (itemsInOrder(roots).some(item=>item.format==='heading'&&!levels.get(item.id))) throw Error('見出しの階層を維持できません。Markdown側で変更してください。');
  }
  function toJson(doc: Document) {
    return JSON.stringify({schemaVersion: 1, titleHeading: true, title: doc.title, roots: doc.roots, crossLinks: serializeArrows(doc), note: doc.note, markdownSource: doc.markdownSource !== undefined && !hasNotes(doc) ? doc.markdownSource : undefined}, (key, value) => key === 'id' ? undefined : value, 2) + '\n';
  }
  /** @brief 両モード共通のインラインMarkdownを装飾付き文字列へ分解する。
   * @param [in] source Markdown文字列
   * @param [in] withRanges 原文の範囲を付与するか
   * @return 装飾付き文字列の配列 */
  function inlineRuns(source: string, withRanges: true): RangedRun[];
  function inlineRuns(source: string, withRanges?: false): TextRun[];
  function inlineRuns(source: string, withRanges = false): TextRun[] {
    if (source && !/[\\`*_~\[]/.test(source)) {
      return [withRanges ? {kind:'text', text:source, start:0, end:source.length} : {kind:'text', text:source}];
    }
    const pattern = /\\([!-/:-@\[-\x60{-~])|\x60([^\x60]+)\x60|\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_|!?\[([^\]]+)\]\(([^()\s]+)\)/g;
    const runs: TextRun[] = [];
    let end = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index > end) {
        runs.push({kind:'text', text:source.slice(end, match.index)});
        if (withRanges) {
          Object.assign(runs[runs.length-1], {start:end, end:match.index});
        }
      }
      const [raw, escaped, code, both, bothAlt, bold, boldAlt, strike, italic, italicAlt, label, url] = match;
      if (escaped !== undefined) {
        runs.push({kind:'text', text:escaped});
      } else if (url !== undefined) {
        if (!raw.startsWith('!') && /^(?:https?:\/\/|mailto:|#[^#])/i.test(url)) {
          runs.push({kind:'link', text:label, url, start:match.index, end:match.index+raw.length});
        } else {
          runs.push({kind:'text', text:raw});
        }
      } else {
        const kind = code !== undefined ? 'code' : both !== undefined || bothAlt !== undefined ? 'boldItalic' : bold !== undefined || boldAlt !== undefined ? 'bold' : strike !== undefined ? 'strike' : 'italic';
        runs.push({kind, text:code ?? both ?? bothAlt ?? bold ?? boldAlt ?? strike ?? italic ?? italicAlt ?? raw});
      }
      end = match.index + raw.length;
      if (withRanges) {
        Object.assign(runs[runs.length-1], {start:match.index, end});
      }
    }
    if (end < source.length) {
      runs.push({kind:'text', text:source.slice(end)});
      if (withRanges) {
        Object.assign(runs[runs.length-1], {start:end, end:source.length});
      }
    }
    return runs;
  }
  /** @brief 見出しから文書内リンク用のアンカーを生成する。
   * @param [in] text 見出しのMarkdown
   * @param [in,out] used 使用済みアンカー
   * @param [in,out] suffixes 見出しごとの連番。連続生成時に探索を再開する位置を保持する。
   * @return 重複を避けたアンカー */
  function headingAnchor(text: string, used: Set<string>, suffixes: Map<string, number> | null = null) {
    const plain = inlineRuns(text).map(run => run.text).join('').trim().replace(/[ \t]+#+$/, '');
    const base = plain.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- \t]/gu,'').replace(/[ \t]/g,'-');
    let anchor = base;
    if (used.has(base)) {
      let suffix = suffixes?.get(base) ?? 0;
      do {
        anchor = base + '-' + (++suffix);
      } while (used.has(anchor));
      suffixes?.set(base, suffix);
    }
    used.add(anchor);
    return anchor;
  }
  /** @brief 1文書内の見出しに、順番に重複のないアンカーを割り当てる。
   * @return 見出し文字列からアンカーを生成する関数 */
  function createHeadingAnchor() {
    const used = new Set<string>(), suffixes = new Map<string, number>();
    return (text: string) => headingAnchor(text, used, suffixes);
  }
  /** @brief 文書内の全項目を表示順で取得する。
   * @param [in] roots 項目配列
   * @return 項目配列 */
  function itemsInOrder(roots: Node[]) {
    const items: Node[] = [];
    /** @brief 親から子の順に項目を追加する。
     * @param [in] siblings 同じ階層の項目 */
    function collect(siblings: Node[]) {
      for (const item of siblings) {
        items.push(item);
        collect(item.children);
      }
    }
    collect(roots);
    return items;
  }
  /** @brief 実際に見出しとして出力される項目のアンカーを求める。
   * @param [in] roots 項目配列
   * @param [in] override 見出し化の試算用書式
   * @param [in] title H1の文書名（省略時は本文のみ）
   * @param [in] sourceLevels 原文の見出しレベル（任意）
   * @return IDとアンカーの対応 */
  function anchors(roots: Node[], override: {id: string; format: NodeFormat} | null = null, title?: string, sourceLevels: Map<string, number> | null = null) {
    const levels = sourceLevels ?? headingPlan(roots, override), nextAnchor = createHeadingAnchor(), result = new Map();
    if (title !== undefined) {
      result.set(DOCUMENT_ROOT_ID, nextAnchor(title));
    }
    for (const item of itemsInOrder(roots)) {
      if (levels.get(item.id)) {
        result.set(item.id,nextAnchor(item.text));
      }
    }
    return result;
  }
  /** @brief URLのフラグメントを安全に復元する。
   * @param [in] url リンク先
   * @return アンカー、またはnull */
  function fragmentId(url: string) {
    if (!url.startsWith('#') || url.length === 1) return null;
    try { return decodeURIComponent(url.slice(1)); } catch { return null; }
  }
  /** @brief 通常の文字項目の文書内リンクを抽出する。
   * @param [in] item 項目
   * @return リンク配列 */
  function localLinks(item: Node): LocalLink[] {
    if (imageInfo(item.text) || tableInfo(item.text) || item.block) return [];
    return inlineRuns(item.text, true).filter((run): run is LocalLink => run.kind === 'link' && typeof run.url === 'string' && fragmentId(run.url) !== null);
  }
  /** @brief 文字列内のリンクを後ろから置換する。
   * @param [in] text 項目文字列
   * @param [in] links リンク配列
   * @param [in] replace 置換関数
   * @return 置換後の文字列 */
  function rewriteLinks(text: string, links: LocalLink[], replace: (run: LocalLink, raw: string) => string) {
    for (const run of [...links].reverse()) {
      const replacement = replace(run,text.slice(run.start,run.end));
      text = text.slice(0,run.start)+replacement+text.slice(run.end);
    }
    return text;
  }
  /** @brief 元の接続先IDを維持しながら、変更後の見出しアンカーにリンクを追従させる。
   * @param [in] before 変更前の項目配列
   * @param [in,out] after 変更後の項目配列
   * @param [in] beforeTitle 変更前のH1タイトル（任意）
   * @param [in] afterTitle 変更後のH1タイトル（任意） */
  function reconcileLinks(before: Node[], after: Node[], beforeTitle?: string, afterTitle = beforeTitle) {
    if (itemsInOrder(after).some(item => item.text.includes('](#'))) {
      reconcileAnchors(anchors(before, null, beforeTitle), after, afterTitle);
    }
  }
  /** @brief 元のアンカーが指す項目IDを維持する。
   * @param [in] previous 元のID・アンカー対応
   * @param [in,out] after 変更後の項目配列
   * @param [in] title H1タイトル（任意）
   * @param [in] importing 読込時は維持不能なリンクを文字として保持するか
   * @retval true 維持できないリンクがあった
   * @retval false 全リンクを維持 */
  function reconcileAnchors(previous: Map<string, string>, after: Node[], title?: string, importing = false) {
    const old = new Map(Array.from(previous,([id,anchor])=>[anchor,id]));
    const items = itemsInOrder(after);
    const current = anchors(after, null, title), remaining = new Set(items.map(item => item.id));
    if (title !== undefined) {
      remaining.add(DOCUMENT_ROOT_ID);
    }
    let lost = false;
    for (const item of items) {
      if (!item.text.includes('](#')) {
        continue;
      }
      const text = rewriteLinks(item.text,localLinks(item),(run,raw)=>{
        const id = old.get(fragmentId(run.url) ?? "");
        if (!id) return raw;
        if (!remaining.has(id)) return raw;
        const anchor = current.get(id);
        if (!anchor) {
          if (!importing) return raw;
          return raw;
        }
        return anchor === fragmentId(run.url) ? raw : '['+run.text+'](#'+anchor+')';
      });
      item.text = text;
    }
    return lost;
  }
  /** @brief ノードの位置から矢印の両端を求める。
   * @param [in] edge 接続線
   * @return 端点座標 */
  function crossEnds(edge: Edge) {
    const a=edge.from,b=edge.to, ax=a.x+a.w/2, ay=a.y+a.h/2, bx=b.x+b.w/2, by=b.y+b.h/2;
    const dx=bx-ax, dy=by-ay;
    const startScale=1/Math.max(Math.abs(dx)/(a.w/2),Math.abs(dy)/(a.h/2));
    const endScale=1/Math.max(Math.abs(dx)/(b.w/2+3),Math.abs(dy)/(b.h/2+3));
    const x1=ax+dx*startScale,y1=ay+dy*startScale,x2=bx-dx*endScale,y2=by-dy*endScale;
    return {x1,y1,x2,y2};
  }
  /** @brief Draw an arrow between node boundaries.
   * @param [in] edge Connected nodes.
   * @return SVG path data. */
  function crossPath(edge: Edge) {
    const {x1,y1,x2,y2} = crossEnds(edge);
    const angle=Math.atan2(y2-y1,x2-x1), size=9;
    return 'M '+x1+' '+y1+' L '+x2+' '+y2+' M '+(x2-size*Math.cos(angle-.5))+' '+(y2-size*Math.sin(angle-.5))+' L '+x2+' '+y2+' L '+(x2-size*Math.cos(angle+.5))+' '+(y2-size*Math.sin(angle+.5));
  }
  /** @brief 番号付きリストは最初の番号を起点に自動連番とする。
   * @param [in] roots 項目配列
   * @return 表示番号の対応表 */
  function orderedNumbers(roots: Node[]) {
    const numbers = new Map();
    function visit(items: Node[]) {
      let ordinal = null;
      for (const item of items) {
        if (item.format === 'ordered') {
          ordinal = ordinal === null ? (item.number ?? 1) : ordinal+1;
          if (ordinal > 999999999) throw Error('番号付きリストが上限を超えています。');
          numbers.set(item.id,ordinal);
        } else {
          ordinal = null;
        }
        visit(item.children);
      }
    }
    visit(roots);
    return numbers;
  }
  const NODE_WIDTH_OPTIONS = Object.freeze([120,180,240,320,400,480]);
  const DEFAULT_NODE_WIDTH = 180;
  const MIN_NODE_WIDTH = 44;
  const NODE_TEXT_INSET = 28;
  /** @brief 文字ノードの最大幅を検証する。
   * @param [in] value 設定値
   * @return 有効な最大幅（px） */
  function normalizeNodeWidth(value: number) {
    return NODE_WIDTH_OPTIONS.includes(value) ? value : DEFAULT_NODE_WIDTH;
  }
  /** @brief 描画環境がない場合の文字幅を安全側に概算する。
   * @param [in] run 装飾付き文字列
   * @param [in] root 中心ノードか
   * @param [in] text 計測する部分文字列（省略時は全文）
   * @return 推定幅（px） */
  function estimateRunWidth(run: TextRun,root: boolean,text = run.text) {
    if (run.kind === 'task') return 26;
    const bold = root || run.kind === 'bold' || run.kind === 'boldItalic';
    let width = 0;
    for (const char of text) {
      width += char === '\t' ? 64 : (char.codePointAt(0) ?? 0) > 255 ? 16 : bold ? 9 : 8;
    }
    return width;
  }
  /** @brief 項目を右方向に展開し、兄弟の順序を維持した座標を計算する。
   * @param [in] doc ドキュメント
   * @param [in] collapsed 折りたたむ項目IDの集合（表示専用）
   * @param [in] maxTextWidth 文字ノードの最大幅（px）
   * @param [in] measureRun 装飾付き文字列の幅を計測する関数
   * @param [in] editorSize 編集中ノードの表示サイズ（任意）
   * @param [in] minimal 親の幅を基準にした省スペース配置
   * @param [in] controlWidth マップのチェック・枝操作ボタンの幅。静的出力では0。
   * @return ノード、接続線、サイズ */
  function layout(doc: Document, collapsed: Set<string> | null = null, maxTextWidth = DEFAULT_NODE_WIDTH, measureRun = estimateRunWidth, editorSize: {id: string; w: number; h: number; baseNodes?: Map<string, MeasureContent>} | null = null, minimal = false, controlWidth = 0) {
    const WIDTH = 180, GAP_X = minimal ? 40 : 76, GAP_Y = 20, PAD = 40;
    const NOTE_HEIGHT = 30, NOTE_GAP = -8;
    maxTextWidth = normalizeNodeWidth(maxTextWidth);

    let segmenter: Intl.Segmenter | undefined;
    const nodes: LayoutNode[] = [], edges: Edge[] = [], widths: number[] = [];
    const levels = headingPlan(doc.roots), numbers = orderedNumbers(doc.roots);
    const root = {id: null, text: doc.title, children: doc.roots, note:doc.note};
    /** @brief 折りたたんだ子孫の数を計算する。
     * @param [in] item 項目
     * @return 子孫数 */
    function countDescendants(item: NodeContent): number {
      return item.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
    }
    /** @brief 装飾と書記素を保持して、最大幅に応じた表示行と幅を計算する。
     * @param [in] runs 装飾付き文字列
     * @param [in] root 中心ノードか
     * @return 表示行とノード幅 */
    function linesOf(runs: InlineRun[],root: boolean, gutter: number) {
      const lineLimit = maxTextWidth - NODE_TEXT_INSET - gutter;
      const lines: TextRun[][] = [[]];
      let width = 0, widest = 0, wrapped = false;
      /** @brief 次の表示行を開始する。 */
      function newline() {
        widest = Math.max(widest,width);
        lines.push([]);
        width = 0;
      }
      for (const run of runs) {
        if (run.kind === 'break') {
          newline();
          continue;
        }
        const runWidth = measureRun(run,root);
        if (width + runWidth <= lineLimit) {
          lines.at(-1)!.push(run);
          width += runWidth;
          continue;
        }
        if (run.kind === 'task') {
          if (width) {
            newline();
          }
          lines.at(-1)!.push(run);
          width += runWidth;
          continue;
        }
        // 印字可能なASCIIは1文字が1書記素。結合文字や絵文字は分割しない。
        const unicode = /[^ -~]/.test(run.text) && typeof Intl.Segmenter === 'function';
        if (unicode) {
          segmenter ??= new Intl.Segmenter(undefined, {granularity:'grapheme'});
        }
        const characters = unicode ? segmenter!.segment(run.text) : run.text;
        let segment = '', segmentWidth = 0;
        for (const entry of characters) {
          const char = typeof entry === "string" ? entry : entry.segment;
          // 標準の幅は加算可能。外部の計測関数はカーニングを考慮して行全体を渡す。
          const additive = measureRun === estimateRunWidth;
          const charWidth = additive ? estimateRunWidth(run, root, char) : 0;
          const nextWidth = additive ? segmentWidth + charWidth : measureRun({...run,text:segment + char},root);
          if (width+nextWidth > lineLimit && (width || segment)) {
            if (segment) {
              lines.at(-1)!.push({...run,text:segment});
              width += segmentWidth;
            }
            newline();
            wrapped = true;
            segment = char;
            segmentWidth = additive ? charWidth : measureRun({...run,text:char},root);
          } else {
            segment += char;
            segmentWidth = nextWidth;
          }
        }
        if (segment) {
          lines.at(-1)!.push({...run,text:segment});
          width += segmentWidth;
        }
      }
      widest = Math.max(widest,width);
      const naturalWidth = Math.ceil(widest + NODE_TEXT_INSET + gutter);
      return {lines,w:wrapped ? maxTextWidth : Math.max(MIN_NODE_WIDTH,Math.min(maxTextWidth,naturalWidth))};
    }
    /** @brief ノードの本文を表示用の行と寸法に変換する。
     * @param [in] item 対象項目
     * @return 描画内容と寸法 */
    function measureContent(item: NodeContent): MeasureContent {
      const image = item.id ? imageInfo(item.text) : null, table = item.id ? tableInfo(item.text) : null, block = item.id ? nodeBlock(item) : null, task = item.id && !levels.get(item.id) ? taskInfo(item.text) : null, ordinal = numbers.get(item.id ?? "");
      const prefix: TextRun[] = ordinal !== undefined ? [{kind:'text',text:ordinal+'. '}] : [];
      if (task && !controlWidth) {
        prefix.push({kind:'task',text:task.checked?'☑ ':'☐ '});
      }
      const blockLines = block ? (block.kind === 'rule' ? ['────────────'] : [...(block.kind==='codeBlock'&&block.language?[block.language]:[]),...block.body.split('\n')]) : [];
      const textLayout = image || table || block ? null : linesOf(item.id ? [...prefix,...(task?.body ?? item.text).split('\n').flatMap<InlineRun>((line,i)=>i ? [{kind:'break'},...inlineRuns(line)] : inlineRuns(line))] : [{kind:'text',text:item.text}],!item.id, task ? controlWidth : 0);
      const w = table ? Math.max(WIDTH, table.rows[0].length * TABLE_CELL_WIDTH + 20) : block && block.kind !== 'rule' ? 320 : textLayout?.w ?? WIDTH;
      const styledLines: TextRun[][] = image || table ? [[]] : block ? blockLines.slice(0,10).map<TextRun[]>(line=>[{kind:block.kind==='codeBlock'?'code':'text',text:Array.from(line).slice(0,34).join('')+(Array.from(line).length>34?'…':'')}]).concat(blockLines.length>10?[[{kind:'text',text:'…'}]]:[]) : textLayout!.lines;
      const lines = styledLines.map(line => line.map(run => run.text).join(''));
      const h = table ? table.rows.length * TABLE_ROW_HEIGHT + 20 : image ? 144 : 24 + lines.length * 20;
      return {image,table,block,task,ordinal,lines,styledLines,w,h};
    }
    /** @brief 部分木の高さを計算する。
     * @param [in] item 項目
     * @return 配置用部分木 */
    function measure(item: NodeContent, depth = 0): MeasuredNode {
      const id = item.id ?? DOCUMENT_ROOT_ID;
      const cache = editorSize?.baseNodes;
      let content = cache?.get(id);
      if (!content) {
        content = measureContent(item);
        cache?.set(id, content);
      }
      const editing = editorSize && editorSize.id === id;
      const w = editing ? editorSize.w : content.w, h = editing ? editorSize.h : content.h;
      widths[depth] = Math.max(widths[depth] ?? 0,w);
      const isCollapsed = Boolean(collapsed?.has(item.id ?? DOCUMENT_ROOT_ID) && item.children.length);
      const kids = isCollapsed ? [] : item.children.map(child => measure(child,depth+1));
      const childrenH = kids.reduce((sum, child) => sum + child.span, 0) + Math.max(0, kids.length - 1) * GAP_Y;
      const noteSpace = item.note ? NOTE_HEIGHT + NOTE_GAP : 0;
      return {item, content, w, h, depth, kids, childrenH, isCollapsed, noteSpace, span: Math.max(h + noteSpace, childrenH)};
    }
    const center = measure(root);
    const totalH = center.span;
    /** @brief 部分木を右方向へ配置する。
     * @param [in] entry 部分木
     * @param [in] x 横位置
     * @param [in] y 中心縦位置
     * @param [in] parent 親の配置 */
    function place(entry: MeasuredNode, x: number, y: number, parent: LayoutNode | null) {
      const current: LayoutNode = {id: entry.item.id, text: entry.item.text, note:entry.item.note, childCount:entry.item.children.length, hiddenCount:entry.isCollapsed ? countDescendants(entry.item) : 0, image: entry.content.image ?? undefined, table: entry.content.table ?? undefined, task:entry.content.task ?? undefined, lines: entry.content.lines, styledLines: entry.content.styledLines, x, y: y - (entry.h + entry.noteSpace) / 2, w: entry.w, h: entry.h, depth: entry.depth, root: !parent, heading: parent ? (levels.get(entry.item.id ?? "") || 0) : 1};
      if (entry.item.note) {
        current.noteBox = {x:current.x + current.w * .05,y:current.y + current.h + NOTE_GAP,w:current.w * .9,h:NOTE_HEIGHT};
      }
      nodes.push(current);
      if (parent) {
        edges.push({from: parent, to: current, side: 1});
      }
      let top = y - entry.childrenH / 2;
      for (const child of entry.kids) {
        place(child, x + (minimal ? entry.w : widths[entry.depth]) + GAP_X, top + child.span / 2, current);
        top += child.span + GAP_Y;
      }
    }
    place(center, PAD, PAD + totalH / 2, null);
    const width = nodes.reduce((max, item) => Math.max(max, item.x + item.w + (item.hiddenCount ? 74 : controlWidth)), 0) + PAD;
    if (!doc.crossLinks?.length) return {nodes, edges, crossLinks: [], width, height: totalH + PAD * 2};
    const byId = new Map(nodes.map(node=>[node.id ?? DOCUMENT_ROOT_ID,node]));
    const crossLinks = (doc.crossLinks ?? []).filter(link=>byId.has(link.from)&&byId.has(link.to)).map(link=>({from:byId.get(link.from)!,to:byId.get(link.to)!}));
    return {nodes, edges, crossLinks, width, height: totalH + PAD * 2};
  }
  /** @brief 接続線のパスを生成する。
   * @param [in] edge 接続線
   * @return SVGパス */
  function edgePath(edge: Edge) {
    const {from, to, side} = edge;
    const x1 = from.x + ((side ?? 1) > 0 ? from.w : 0), x2 = to.x + ((side ?? 1) > 0 ? 0 : to.w);
    const y1 = from.y + from.h / 2, y2 = to.y + to.h / 2, mid = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
  }
  /** @brief 装飾付き文字列を安全なSVGテキストに変換する。
   * @param [in] run 装飾付き文字列
   * @return SVG文字列 */
  function svgInline(run: TextRun) {
    const attrs = {text:'', task:'', bold:' font-weight="bold"', italic:' font-style="italic"', boldItalic:' font-weight="bold" font-style="italic"', strike:' text-decoration="line-through"', code:' font-family="Noto Sans Mono, Noto Sans Mono CJK JP, monospace"', link:' text-decoration="underline"'}[run.kind as Exclude<InlineRun["kind"], "break">];
    return '<tspan' + attrs + '>' + xml(run.text) + '</tspan>';
  }
  /** @brief マップを独立したSVG画像として出力する。
   * @param [in] doc ドキュメント
   * @param [in] map 現在の文書の配置。省略時は計算する。
   * @return SVG文字列 */
  function toSvg(doc: Document, map = layout(doc)) {
    const {nodes, edges, crossLinks, width, height} = map;
    const paths = edges.length ? `<path d="${edges.map(edgePath).join(' ')}" fill="none" stroke="#A49B8B" stroke-width="2"/>` : '';
    const crosses = crossLinks.length ? `<path d="${crossLinks.map(crossPath).join(' ')}" fill="none" stroke="#A84337" stroke-width="2" stroke-dasharray="6 4"/>` : '';
    const boxes = nodes.map(n => {
      const tableSvg = n.table ? n.table.rows.map((row,i) => row.map((cell,j) => {
        const cellWidth = (n.w-20)/row.length, x = n.x+10+j*cellWidth, y = n.y+10+i*TABLE_ROW_HEIGHT;
        return `<rect x="${x}" y="${y}" width="${cellWidth}" height="${TABLE_ROW_HEIGHT}" fill="${i ? '#FFFEFA' : '#EEE8DE'}" stroke="#C9C1B4"/><text x="${x+cellWidth/2}" y="${y+19}" font-size="12" font-family="Noto Sans JP, system-ui, sans-serif" text-anchor="middle" fill="#302F2C">${xml(tableCellLabel(cell))}</text>`;
      }).join('')).join('') : '';
      const content = n.table ? tableSvg : n.image
        ? `<image x="${n.x+8}" y="${n.y+8}" width="${n.w-16}" height="${n.h-16}" href="${xml(n.image.src)}" preserveAspectRatio="xMidYMid meet"/>`
        : `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 - (n.lines.length - 1) * 10 + 5}" font-family="Noto Sans JP, Noto Sans CJK JP, system-ui, -apple-system, Noto Sans, sans-serif" font-size="14" font-weight="${n.root ? 700 : 400}" xml:space="preserve" text-anchor="middle" fill="${n.root ? '#FFFEFA' : '#302F2C'}">${n.styledLines.map((line, i) => `<tspan x="${n.x + n.w / 2}" dy="${i ? 20 : 0}">${line.map(svgInline).join('')}</tspan>`).join('')}</text>`;
      const noteMark = n.note ? `<g><title>注釈あり</title><rect x="${n.x+n.w-19}" y="${n.y-8}" width="22" height="19" rx="4" fill="#FFF3BA" stroke="#A49B8B"/><path d="M${n.x+n.w-14} ${n.y-3}h12m-12 4h9m-9 4h7" stroke="#302F2C" stroke-width="1.4"/></g>` : '';
      return `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${n.root ? '#302F2C' : '#FFFEFA'}" stroke="#A49B8B" stroke-width="${n.heading ? 3 : 1}"/>${content}${noteMark}</g>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#FAF8F2"/>${paths}${crosses}${boxes}</svg>`;
  }
  /** @brief 文書名の共通形式を検証する。
   * @param [in] title 文書名
   * @return 正規化された文書名 */
  function validateTitle(title: string) {
    if (typeof title !== 'string' || title.length > 120 || /[^\u0009\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(title)) throw Error('文書名は1行・120文字以内で入力してください。');
    return title.trim() || '無題';
  }
  return {DOCUMENT_ROOT_ID, copyBranch, pasteBranch, appendListItem, toggleArrow, nodeFormat, setNodeFormat, pruneArrows, remapArrows, validateHeadings, readHardBreak, NODE_WIDTH_OPTIONS, DEFAULT_NODE_WIDTH, pathFor, expandAncestors, normalizeNote, extractNotes, splitNote, node, normalize, find, move, moveByArrow, imageInfo, tableInfo, tableText, readBlock, blockInfo, nodeBlock, blockNode, taskInfo, tableCellLabel, MAX_TABLE_ROWS, MAX_TABLE_COLS, MAX_CELL_LENGTH, MAX_IMAGES, MAX_IMAGE_TOTAL, parse, validateTitle, toMarkdown, rootsKey, isTextNode, toOpml, toJson, inlineRuns, createHeadingAnchor, fragmentId, reconcileLinks, layout, edgePath, crossEnds, crossPath, toSvg, MAX_LABEL};
})();

export default Tree;
