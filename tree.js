/** @file @brief 共通階層モデル、ファイル形式変換、マップ配置。 */
'use strict';
const Tree = (() => {
  const MAX_NODES = 3000;
  const MAX_DEPTH = 80;
  const MAX_LABEL = 300;
  let nextId = 0;
  /** @brief 新しい項目を生成する。
   * @param [in] text 項目名
   * @param [in] children 子項目
   * @return 項目 */
  function node(text, children = []) { return {id: `n${++nextId}`, text, children}; }
  /** @brief 外部データを検証し新しいIDで正規化する。
   * @param [in] roots 外部の項目配列
   * @return 正規化済み配列 */
  function normalize(roots) {
    let count = 0;
    /** @brief 項目と子孫を検証する。
     * @param [in] item 項目
     * @param [in] depth 深さ
     * @return 正規化済み項目 */
    function visit(item, depth) {
      if (++count > MAX_NODES || depth > MAX_DEPTH) throw Error('項目数または階層の上限を超えています。');
      if (!item || typeof item.text !== 'string' || !Array.isArray(item.children)) throw Error('項目の形式が正しくありません。');
      if (!item.text.trim() || item.text.length > MAX_LABEL || /[\r\n]/.test(item.text)) throw Error('項目は1行・1〜300文字で入力してください。');
      return node(item.text.trim(), item.children.map(child => visit(child, depth + 1)));
    }
    if (!Array.isArray(roots)) throw Error('項目配列がありません。');
    return roots.map(item => visit(item, 1));
  }
  /** @brief 階層を検索し操作に必要な位置情報を返す。
   * @param [in] roots 項目配列
   * @param [in] id 対象ID
   * @param [in] parent 親項目
   * @return 位置情報、またはnull */
  function find(roots, id, parent = null) {
    for (let index = 0; index < roots.length; index++) {
      const item = roots[index];
      if (item.id === id) return {item, parent, siblings: roots, index};
      const result = find(item.children, id, item);
      if (result) return result;
    }
    return null;
  }
  /** @brief テキストの階層を解釈する。
   * @param [in] source テキスト
   * @param [in] markdown Markdownとして解釈するか
   * @return 項目配列 */
  function parseText(source, markdown) {
    const roots = [];
    const headings = [];
    let list = [];
    for (const raw of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const line = raw.replace(/\t/g, '  ');
      const heading = markdown && line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      if (heading) {
        const level = heading[1].length;
        while (headings.length && headings.at(-1).level >= level) headings.pop();
        const item = node(heading[2]);
        (headings.at(-1)?.item.children ?? roots).push(item);
        headings.push({level, item});
        list = [];
        continue;
      }
      if (markdown && /^\s*(```|~~~)/.test(line)) throw Error('コードブロックは階層に変換できません。');
      const indent = line.match(/^ */)[0].length;
      const body = line.trim();
      const marker = markdown && body.match(/^(?:[-+*]|\d+[.)])\s+(.+)$/);
      if (markdown && !marker) {
        list = [];
        (headings.at(-1)?.item.children ?? roots).push(node(body));
        continue;
      }
      while (list.length && list.at(-1).indent >= indent) list.pop();
      const item = node(marker ? marker[1] : body);
      (list.at(-1)?.item.children ?? headings.at(-1)?.item.children ?? roots).push(item);
      list.push({indent, item});
    }
    return normalize(roots);
  }
  /** @brief テキストを階層付きで出力する。
   * @param [in] roots 項目配列
   * @param [in] markdown 箇条書きの使用
   * @return テキスト */
  function toText(roots, markdown) {
    const lines = [];
    /** @brief 項目を順番に出力する。
     * @param [in] items 項目配列
     * @param [in] depth 深さ */
    function visit(items, depth) {
      for (const item of items) {
        lines.push(`${'  '.repeat(depth)}${markdown ? '- ' : ''}${item.text}`);
        visit(item.children, depth + 1);
      }
    }
    visit(roots, 0);
    return lines.length ? `${lines.join('\n')}\n` : '';
  }
  /** @brief XML内の特殊文字をエスケープする。
   * @param [in] value 文字列
   * @return XML用文字列 */
  function xml(value) { return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'}[char])); }
  /** @brief OPMLを読み込む。
   * @param [in] source XML文字列
   * @return ドキュメント */
  function parseOpml(source) {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('DOCTYPE・ENTITYを含むXMLは読み込めません。');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'opml') throw Error('OPML形式が正しくありません。');
    const body = doc.querySelector('body');
    if (!body) throw Error('OPMLにbodyがありません。');
    /** @brief XML階層を読み取る。
     * @param [in] parent 親要素
     * @param [in] depth 深さ
     * @return 項目配列 */
    function visit(parent, depth) {
      if (depth > MAX_DEPTH + 1) throw Error('階層が深すぎます。');
      return Array.from(parent.children).filter(el => el.localName === 'outline').map(el => ({text: el.getAttribute('text') ?? el.getAttribute('title') ?? '', children: visit(el, depth + 1)}));
    }
    return {title: (doc.querySelector('head > title')?.textContent || '無題').trim().slice(0, 120) || '無題', roots: normalize(visit(body, 1))};
  }
  /** @brief OPMLを出力する。
   * @param [in] doc ドキュメント
   * @return XML文字列 */
  function toOpml(doc) {
    /** @brief 項目をXMLへ変換する。
     * @param [in] items 項目配列
     * @return XML文字列 */
    function visit(items) { return items.map(item => `<outline text="${xml(item.text)}">${visit(item.children)}</outline>`).join(''); }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>${xml(doc.title)}</title></head><body>${visit(doc.roots)}</body></opml>\n`;
  }
  /** @brief FreeMind XMLのテキストと階層を読み込む。
   * @param [in] source XML文字列
   * @param [in] title ファイル名由来のタイトル
   * @return ドキュメント */
  function parseMindmap(source, title) {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('DOCTYPE・ENTITYを含むXMLは読み込めません。');
    const xmlDoc = new DOMParser().parseFromString(source, 'application/xml');
    if (xmlDoc.querySelector('parsererror') || xmlDoc.documentElement.localName !== 'map') throw Error('FreeMind形式が正しくありません。');
    const root = Array.from(xmlDoc.documentElement.children).find(el => el.localName === 'node');
    if (!root) throw Error('中心ノードがありません。');
    /** @brief ノードの階層を読み取る。
     * @param [in] el ノード要素
     * @param [in] depth 深さ
     * @return 項目 */
    function visit(el, depth) {
      if (depth > MAX_DEPTH + 1) throw Error('階層が深すぎます。');
      return {text: el.getAttribute('TEXT') ?? '', children: Array.from(el.children).filter(child => child.localName === 'node').map(child => visit(child, depth + 1))};
    }
    const item = visit(root, 0);
    const virtual = (root.getAttribute('TOTONOU_FOREST') ?? root.getAttribute('TREEFORM_FOREST')) === 'true';
    return {title: (xmlDoc.documentElement.getAttribute('TOTONOU_TITLE') || xmlDoc.documentElement.getAttribute('TREEFORM_TITLE') || title).trim().slice(0, 120) || '無題', roots: normalize(virtual ? item.children : [item])};
  }
  /** @brief FreeMind XMLを生成する。
   * @param [in] doc ドキュメント
   * @return XML文字列 */
  function toMindmap(doc) {
    /** @brief 項目をXMLのノードに変換する。
     * @param [in] item 項目
     * @param [in] attributes 追加属性
     * @return XML文字列 */
    function visit(item, attributes = '') { return `<node TEXT="${xml(item.text)}"${attributes}>${item.children.map(child => visit(child)).join('')}</node>`; }
    const content = doc.roots.length === 1 ? visit(doc.roots[0]) : visit({text: doc.title, children: doc.roots}, ' TOTONOU_FOREST="true"');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.0.1" TOTONOU_TITLE="${xml(doc.title)}">${content}</map>\n`;
  }
  /** @brief 入力形式を判定し階層へ変換する。
   * @param [in] source ファイル内容
   * @param [in] format 形式
   * @param [in] filename ファイル名
   * @return ドキュメント */
  function parse(source, format, filename = '') {
    if (source.length > 2_000_000) throw Error('ファイルが大きすぎます（最大200万文字）。');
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
    if (format === 'json') {
      const data = JSON.parse(source);
      if (data?.schemaVersion !== 1 || typeof data.title !== 'string') throw Error('totonou JSON v1ではありません。');
      return {title: data.title.slice(0, 120) || '無題', roots: normalize(data.roots)};
    }
    if (format === 'opml') {
      return parseOpml(source);
    }
    if (format === 'mindmap') {
      return parseMindmap(source, title);
    }
    return {title: title.slice(0, 120), roots: parseText(source, format === 'markdown')};
  }
  /** @brief 保存用JSONを生成する。
   * @param [in] doc ドキュメント
   * @return JSON文字列 */
  function toJson(doc) {
    return JSON.stringify({schemaVersion: 1, title: doc.title, roots: doc.roots}, (key, value) => key === 'id' ? undefined : value, 2) + '\n';
  }
  /** @brief 項目を左右に展開し、重ならない座標を計算する。
   * @param [in] doc ドキュメント
   * @return ノード、接続線、サイズ */
  function layout(doc) {
    const WIDTH = 180, GAP_X = 76, GAP_Y = 20, PAD = 40;
    const nodes = [], edges = [];
    const root = doc.roots.length === 1 ? doc.roots[0] : {id: null, text: doc.title, children: doc.roots};
    /** @brief 表示用の折り返しを計算する。
     * @param [in] text 項目名
     * @return 行配列 */
    function linesOf(text) {
      const lines = []; let line = '', width = 0;
      for (const char of text) {
        const w = char.codePointAt(0) > 255 ? 2 : 1;
        if (width + w > 20) { lines.push(line); line = ''; width = 0; }
        line += char; width += w;
      }
      lines.push(line);
      return lines;
    }
    /** @brief 部分木の高さを計算する。
     * @param [in] item 項目
     * @return 配置用部分木 */
    function measure(item) {
      const lines = linesOf(item.text), h = Math.max(48, 24 + lines.length * 20);
      const kids = item.children.map(measure);
      const childrenH = kids.reduce((sum, child) => sum + child.span, 0) + Math.max(0, kids.length - 1) * GAP_Y;
      return {item, lines, h, kids, childrenH, span: Math.max(h, childrenH)};
    }
    const center = measure(root);
    const left = [], right = [];
    let leftH = 0, rightH = 0;
    for (const child of center.kids) {
      if (rightH <= leftH) { right.push(child); rightH += child.span + GAP_Y; }
      else { left.push(child); leftH += child.span + GAP_Y; }
    }
    const totalH = Math.max(center.h, leftH - GAP_Y, rightH - GAP_Y);
    /** @brief 部分木を左右どちらかに配置する。
     * @param [in] entry 部分木
     * @param [in] x 横位置
     * @param [in] y 中心縦位置
     * @param [in] side 展開方向
     * @param [in] parent 親の配置 */
    function place(entry, x, y, side, parent) {
      const current = {id: entry.item.id, text: entry.item.text, lines: entry.lines, x, y: y - entry.h / 2, w: WIDTH, h: entry.h, root: !parent};
      nodes.push(current);
      if (parent) {
        edges.push({from: parent, to: current, side});
      }
      if (!parent) return;
      let top = y - entry.childrenH / 2;
      for (const child of entry.kids) {
        place(child, x + side * (WIDTH + GAP_X), top + child.span / 2, side, current);
        top += child.span + GAP_Y;
      }
    }
    place(center, 0, totalH / 2, 1, null);
    for (const [items, side, span] of [[left, -1, leftH], [right, 1, rightH]]) {
      let top = (totalH - span + GAP_Y) / 2;
      for (const child of items) {
        place(child, side * (WIDTH + GAP_X), top + child.span / 2, side, nodes[0]);
        top += child.span + GAP_Y;
      }
    }
    const minX = Math.min(...nodes.map(n => n.x));
    const maxX = Math.max(...nodes.map(n => n.x + n.w));
    for (const n of nodes) { n.x += PAD - minX; n.y += PAD; }
    return {nodes, edges, width: maxX - minX + PAD * 2, height: totalH + PAD * 2};
  }
  /** @brief 接続線のパスを生成する。
   * @param [in] edge 接続線
   * @return SVGパス */
  function edgePath(edge) {
    const {from, to, side} = edge;
    const x1 = from.x + (side > 0 ? from.w : 0), x2 = to.x + (side > 0 ? 0 : to.w);
    const y1 = from.y + from.h / 2, y2 = to.y + to.h / 2, mid = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
  }
  /** @brief マップを独立したSVG画像として出力する。
   * @param [in] doc ドキュメント
   * @return SVG文字列 */
  function toSvg(doc) {
    const {nodes, edges, width, height} = layout(doc);
    const paths = edges.map(edge => `<path d="${edgePath(edge)}" fill="none" stroke="#A49B8B" stroke-width="2"/>`).join('');
    const boxes = nodes.map(n => `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${n.root ? '#302F2C' : '#FFFEFA'}" stroke="#A49B8B"/><text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 - (n.lines.length - 1) * 10 + 5}" font-family="sans-serif" font-size="14" text-anchor="middle" fill="${n.root ? '#FFFEFA' : '#302F2C'}">${n.lines.map((line, i) => `<tspan x="${n.x + n.w / 2}" dy="${i ? 20 : 0}">${xml(line)}</tspan>`).join('')}</text></g>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#FAF8F2"/>${paths}${boxes}</svg>`;
  }
  return {node, normalize, find, parse, toText, toOpml, toMindmap, toJson, layout, edgePath, toSvg, MAX_NODES, MAX_DEPTH};
})();
if (typeof module !== 'undefined') { module.exports = Tree; }
