/** @file @brief 共通階層モデル、ファイル形式変換、マップ配置。 */
'use strict';
const Tree = (() => {
  const MAX_NODES = 3000;
  const MAX_DEPTH = 80;
  const MAX_LABEL = 300;
  const MAX_IMAGE_LENGTH = 240_000;
  const MAX_IMAGE_TOTAL = 1_500_000;
  const MAX_IMAGES = 20;
  const MAX_HEADING_DEPTH = 3;
  let nextId = 0;
  /** @brief 新しい項目を生成する。
   * @param [in] text 項目名
   * @param [in] children 子項目
   * @param [in] format 明示した書式（省略時は自動）
   * @return 項目 */
  function node(text, children = [], format) {
    const item = {id: `n${++nextId}`, text, children};
    if (format !== undefined) {
      item.format = format;
    }
    return item;
  }
  /** @brief 安全なラスタ画像だけを独立した画像ノードとして解釈する。
   * @param [in] text 項目の文字列
   * @return 画像の情報、またはnull */
  function imageInfo(text) {
    if (typeof text !== 'string' || !text.startsWith('![') || text.length > MAX_IMAGE_LENGTH + 160) return null;
    const match = text.match(/^!\[([^\]\r\n]{0,100})\]\((data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2}))\)$/);
    if (!match) return null;
    const [, alt, src, mime, data] = match;
    const signatures = {png:'iVBORw0KGgo', jpeg:'/9j/', webp:'UklGR'};
    if (data.length > MAX_IMAGE_LENGTH || data.length % 4 || !data.startsWith(signatures[mime])) return null;
    return {alt, src};
  }
  /** @brief 外部データを検証し新しいIDで正規化する。
   * @param [in] roots 外部の項目配列
   * @param [in] copy 新しいIDのコピーを作成するか
   * @return 正規化済み配列 */
  function normalize(roots, copy = true) {
    let count = 0, imageTotal = 0, images = 0;
    /** @brief 項目と子孫を検証する。
     * @param [in] item 項目
     * @param [in] depth 深さ
     * @return 正規化済み項目 */
    function visit(item, depth) {
      if (++count > MAX_NODES || depth > MAX_DEPTH) throw Error('項目数または階層の上限を超えています。');
      if (!item || typeof item.text !== 'string' || !Array.isArray(item.children)) throw Error('項目の形式が正しくありません。');
      const image = imageInfo(item.text);
      if (image) {
        imageTotal += image.src.length;
        if (++images > MAX_IMAGES || imageTotal > MAX_IMAGE_TOTAL) throw Error('埋め込み画像の合計上限を超えています。');
      }
      if (!item.text.trim() || (!image && item.text.length > MAX_LABEL) || /[^\u0009\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(item.text)) throw Error('項目は1行・1〜300文字、画像は規定の容量以内で入力してください。');
      if (item.format !== undefined && !['heading', 'list'].includes(item.format)) throw Error('項目の書式が正しくありません。');
      if (copy) {
        return node(item.text.trim(), item.children.map(child => visit(child, depth + 1)), item.format);
      }
      for (const child of item.children) visit(child, depth + 1);
      return item;
    }
    if (!Array.isArray(roots)) throw Error('項目配列がありません。');
    if (copy) return roots.map(item => visit(item, 1));
    for (const item of roots) visit(item, 1);
    return roots;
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
  /** @brief 循環や無変更を除外し、部分木の移動先を計算する。
   * @param [in] roots 項目配列
   * @param [in] id 移動する項目
   * @param [in] targetId 移動先の項目
   * @param [in] position before/after/child
   * @return 移動計画、またはnull */
  function movePlan(roots, id, targetId, position) {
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
  function move(roots, id, targetId, position) {
    const plan = movePlan(roots, id, targetId, position);
    if (!plan) return false;
    plan.source.siblings.splice(plan.source.index, 1);
    plan.siblings.splice(plan.index, 0, plan.source.item);
    return true;
  }
  /** @brief 階層として扱えないブロック開始記号を識別する。
   * @param [in] text 項目の文字列
   * @retval true 非対応ブロックの開始
   * @retval false 通常の文字列 */
  function unsupportedBlock(text) {
    return /^(?:```|~~~|>|\||<(?:[a-zA-Z!/])|(?:[-*_]\s*){3,}$|:?-{3,}:?\s*\|)/.test(text);
  }
  /** @brief インラインMarkdownは保持し、衝突するブロック記号だけをエスケープする。
   * @param [in] text 項目名
   * @return Markdown箇条書き用文字列 */
  function escapeMarkdown(text) {
    return unsupportedBlock(text.replace(/^\\+/, '')) ? '\\' + text : text;
  }
  /** @brief ブロック衝突を避けるための先頭エスケープだけを復元する。
   * @param [in] text 項目名
   * @return 項目名 */
  function unescapeMarkdown(text) {
    return text.startsWith('\\') && unsupportedBlock(text.replace(/^\\+/, '')) ? text.slice(1) : text;
  }
  /** @brief テキストの階層を解釈する。
   * @param [in] source テキスト
   * @param [in] markdown Markdownとして解釈するか
   * @return 項目配列 */
  function parseText(source, markdown) {
    const roots = [];
    const headings = [];
    let list = [];
    let count = 0;
    for (const raw of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!raw.trim()) continue;
      if (++count > MAX_NODES) throw Error('項目数の上限を超えています。');
      const line = raw.replace(/^[ \t]+/, prefix => prefix.replace(/\t/g, '  '));
      const heading = markdown && line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      if (heading) {
        const level = heading[1].length;
        while (headings.length && headings.at(-1).level >= level) headings.pop();
        const item = node(heading[2].trim(), [], 'heading');
        (headings.at(-1)?.item.children ?? roots).push(item);
        headings.push({level, item});
        list = [];
        continue;
      }
      if (markdown && /^\s*(?:(?:[-+*]|\d+[.)])\s+)?(?:```|~~~|>|\||<(?:[a-zA-Z!/])|(?:[-*_]\s*){3,}$|:?-{3,}:?\s*\|)/.test(line)) {
        throw Error('コード・引用・表・HTML・区切り線は変換対象外です。箇条書きに直してください。');
      }
      const indent = line.match(/^ */)[0].length;
      const body = line.trim();
      const marker = markdown && body.match(/^(?:[-+*]|\d+[.)])\s+(.+)$/);
      if (markdown && !marker && indent >= 4) throw Error('インデント付きコード・複数行項目は変換対象外です。');
      if (markdown && !marker) {
        list = [];
        (headings.at(-1)?.item.children ?? roots).push(node(body, [], 'list'));
        continue;
      }
      while (list.length && list.at(-1).indent >= indent) list.pop();
      if (list.length + headings.length >= MAX_DEPTH) throw Error('階層が深すぎます。');
      const item = node((markdown ? unescapeMarkdown(marker ? marker[1] : body) : body).trim(), [], markdown ? 'list' : undefined);
      (list.at(-1)?.item.children ?? headings.at(-1)?.item.children ?? roots).push(item);
      list.push({indent, item});
    }
    return normalize(roots, false);
  }
  /** @brief 階層を維持できる実際の見出しレベルを決定する。
   * @param [in] roots 項目配列
   * @param [in] override 切替の試算用のIDと書式
   * @return IDごとの見出しレベル（0は箇条書き） */
  function headingPlan(roots, override = null) {
    const levels = new Map();
    const formatOf = item => override?.id === item.id ? override.format : item.format;
    /** @brief 兄弟の箇条書き接頭部と見出し接尾部を決める。
     * @param [in] items 兄弟項目
     * @param [in] depth 階層
     * @param [in] allowed 見出しを許可するか */
    function visit(items, depth, allowed) {
      let firstHeading = items.length;
      if (allowed && depth <= 6) {
        let lastList = -1;
        for (let i = 0; i < items.length; i++) {
          if (formatOf(items[i]) === 'list') {
            lastList = i;
          }
        }
        const automatic = depth <= MAX_HEADING_DEPTH && items.every(item => item.children.length > 0);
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
    visit(roots, 1, true);
    return levels;
  }
  /** @brief 選択項目の実際の書式を反転できるか試算する。
   * @param [in] roots 項目配列
   * @param [in] id 選択ID
   * @return 切替先の書式、またはnull */
  function toggleFormat(roots, id) {
    const current = headingPlan(roots);
    if (!current.has(id)) return null;
    const format = current.get(id) ? 'list' : 'heading';
    const next = headingPlan(roots, {id, format});
    if (format === 'heading' && !next.get(id)) return null;
    return format;
  }
  /** @brief テキストを階層付きで出力する。
   * @param [in] roots 項目配列
   * @param [in] markdown Markdown見出しと箇条書きを使用するか
   * @return テキスト */
  function toText(roots, markdown) {
    const lines = [];
    const levels = markdown ? headingPlan(roots) : null;
    /** @brief 項目を順番に出力する。
     * @param [in] items 項目配列
     * @param [in] depth 実際の階層（ルートは1）
     * @param [in] listDepth 箇条書きの深さ。-1は見出しを使用可能 */
    function visit(items, depth, listDepth) {
      for (const item of items) {
        if (!markdown) {
          lines.push('  '.repeat(depth - 1) + item.text);
          visit(item.children, depth + 1, -1);
        } else if (levels.get(item.id)) {
          lines.push('#'.repeat(levels.get(item.id)) + ' ' + item.text);
          visit(item.children, depth + 1, -1);
        } else {
          const indent = Math.max(0, listDepth);
          lines.push('  '.repeat(indent) + '- ' + escapeMarkdown(item.text));
          visit(item.children, depth + 1, indent + 1);
        }
      }
    }
    visit(roots, 1, -1);
    return lines.length ? lines.join('\n') + '\n' : '';
  }
  /** @brief XML内の特殊文字をエスケープする。
   * @param [in] value 文字列
   * @return XML用文字列 */
  function xml(value) { return String(value).replace(/[&<>"'\t]/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;', '\t':'&#9;'}[char])); }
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
    const ignored = Array.from(doc.querySelectorAll('outline')).some(el =>
      Array.from(el.attributes).some(attr => !['text', 'title'].includes(attr.name)) ||
      (el.hasAttribute('text') && el.hasAttribute('title') && el.getAttribute('text') !== el.getAttribute('title')) ||
      Array.from(el.children).some(child => child.localName !== 'outline')) ||
      Array.from(body.children).some(child => child.localName !== 'outline') ||
      Array.from(doc.querySelector('head')?.children ?? []).some(el => el.localName !== 'title');
    const result = {title: validateTitle(doc.querySelector('head > title')?.textContent || '無題'), roots: normalize(visit(body, 1))};
    if (ignored) {
      result.warning = 'OPMLの補助情報・注釈・属性は保持しません。';
    }
    return result;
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
      if (!el.hasAttribute('TEXT') && Array.from(el.children).some(child => child.localName === 'richcontent')) {
        throw Error('リッチテキストのみのノードは変換できません。通常のテキストへ変換してください。');
      }
      return {text: el.getAttribute('TEXT') ?? '', children: Array.from(el.children).filter(child => child.localName === 'node').map(child => visit(child, depth + 1))};
    }
    const item = visit(root, 0);
    const virtual = (root.getAttribute('TOTONOU_FOREST') ?? root.getAttribute('TREEFORM_FOREST')) === 'true';
    const ignored = Array.from(xmlDoc.querySelectorAll('node')).some(el =>
      Array.from(el.attributes).some(attr => !['TEXT', 'TOTONOU_FOREST', 'TREEFORM_FOREST'].includes(attr.name)) ||
      Array.from(el.children).some(child => child.localName !== 'node')) ||
      Array.from(xmlDoc.documentElement.children).some(el => el !== root) ||
      Array.from(xmlDoc.documentElement.attributes).some(attr => !['version', 'TOTONOU_TITLE', 'TREEFORM_TITLE'].includes(attr.name));
    const result = {title: validateTitle(xmlDoc.documentElement.getAttribute('TOTONOU_TITLE') || xmlDoc.documentElement.getAttribute('TREEFORM_TITLE') || title), roots: normalize(virtual ? item.children : [item])};
    if (ignored) {
      result.warning = 'FreeMindの装飾・注釈・任意配置などの補助情報は保持しません。';
    }
    return result;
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
    if (source.length > 8_000_000) throw Error('ファイルが大きすぎます（最大800万文字）。');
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
      const result = {title: validateTitle(data.title), roots: normalize(data.roots)};
      if (data.markdownSource !== undefined) {
        if (typeof data.markdownSource !== 'string' || data.markdownSource.length > 8_000_000) throw Error('Markdown原文が正しくありません。');
        const parsed = parseText(data.markdownSource, true);
        if (rootsKey(parsed) !== rootsKey(result.roots)) throw Error('Markdown原文と階層が一致しません。');
        // 旧JSONには書式がないため、保持された原文から補う。
        const pairs = result.roots.map((item, i) => [item, parsed[i]]);
        while (pairs.length) {
          const [item, sourceItem] = pairs.pop();
          if (item.format === undefined) {
            item.format = sourceItem.format;
          }
          item.children.forEach((child, i) => pairs.push([child, sourceItem.children[i]]));
        }
        const levels = headingPlan(result.roots);
        const sourceLevels = headingPlan(parsed);
        const actual = [...levels.values()].map(Boolean);
        const expected = [...sourceLevels.values()].map(Boolean);
        if (actual.some((value, i) => value !== expected[i])) throw Error('Markdown原文と書式が一致しません。');
        result.markdownSource = data.markdownSource;
      }
      const stack = [...data.roots];
      let ignored = Object.keys(data).some(key => !['schemaVersion', 'title', 'roots', 'markdownSource'].includes(key));
      while (stack.length && !ignored) {
        const item = stack.pop();
        ignored = Object.keys(item).some(key => !['id', 'text', 'children', 'format'].includes(key));
        stack.push(...item.children);
      }
      if (ignored) {
        result.warning = 'JSONの補助情報は保持しません。';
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
    const roots = parseText(source, format === 'markdown');
    const result = {title: validateTitle(title), roots};
    if (format === 'markdown' && source !== toText(roots, true)) {
      result.markdownSource = source;
    }
    return result;
  }
  /** @brief IDと書式を除いた階層の同一性を判定するキーを生成する。
   * @param [in] roots 項目配列
   * @return 階層のキー */
  function rootsKey(roots) {
    return JSON.stringify(roots, (key, value) => ['id', 'format'].includes(key) ? undefined : value);
  }
  /** @brief 原文が保持されていればそのまま出力する。
   * @param [in] doc ドキュメント
   * @return Markdownソース */
  function toMarkdown(doc) {
    return doc.markdownSource ?? toText(doc.roots, true);
  }
  /** @brief 保存用JSONを生成する。
   * @param [in] doc ドキュメント
   * @return JSON文字列 */
  function toJson(doc) {
    return JSON.stringify({schemaVersion: 1, title: doc.title, roots: doc.roots, markdownSource: doc.markdownSource}, (key, value) => key === 'id' ? undefined : value, 2) + '\n';
  }
  /** @brief 両モード共通のインラインMarkdownを装飾付き文字列へ分解する。
   * @param [in] source Markdown文字列
   * @return 装飾付き文字列の配列 */
  function inlineRuns(source) {
    const pattern = /\\([!-/:-@\[-\x60{-~])|\x60([^\x60]+)\x60|\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_|!?\[([^\]]+)\]\(([^()\s]+)\)/g;
    const runs = [];
    let end = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index > end) {
        runs.push({kind:'text', text:source.slice(end, match.index)});
      }
      const [raw, escaped, code, both, bothAlt, bold, boldAlt, strike, italic, italicAlt, label, url] = match;
      if (escaped !== undefined) {
        runs.push({kind:'text', text:escaped});
      } else if (url !== undefined) {
        if (!raw.startsWith('!') && /^(?:https?:\/\/|mailto:)/i.test(url)) {
          runs.push({kind:'link', text:label, url});
        } else {
          runs.push({kind:'text', text:raw});
        }
      } else {
        const kind = code !== undefined ? 'code' : both !== undefined || bothAlt !== undefined ? 'boldItalic' : bold !== undefined || boldAlt !== undefined ? 'bold' : strike !== undefined ? 'strike' : 'italic';
        runs.push({kind, text:code ?? both ?? bothAlt ?? bold ?? boldAlt ?? strike ?? italic ?? italicAlt});
      }
      end = match.index + raw.length;
    }
    if (end < source.length) {
      runs.push({kind:'text', text:source.slice(end)});
    }
    return runs;
  }
  /** @brief 項目を右方向に展開し、兄弟の順序を維持した座標を計算する。
   * @param [in] doc ドキュメント
   * @return ノード、接続線、サイズ */
  function layout(doc) {
    const WIDTH = 180, GAP_X = 76, GAP_Y = 20, PAD = 40;
    const nodes = [], edges = [];
    const levels = headingPlan(doc.roots);
    const root = doc.roots.length === 1 ? doc.roots[0] : {id: null, text: doc.title, children: doc.roots};
    /** @brief 装飾を保持して表示文字列を折り返す。
     * @param [in] runs 装飾付き文字列
     * @return 装飾付き行配列 */
    function linesOf(runs) {
      const lines = [[]];
      let width = 0;
      for (const run of runs) {
        let segment = '';
        for (const char of run.text) {
          const w = char.codePointAt(0) > 255 ? 2 : 1;
          if (width + w > 20) {
            if (segment) {
              lines.at(-1).push({...run, text:segment});
            }
            lines.push([]);
            segment = '';
            width = 0;
          }
          segment += char;
          width += w;
        }
        if (segment) {
          lines.at(-1).push({...run, text:segment});
        }
      }
      return lines;
    }
    /** @brief 部分木の高さを計算する。
     * @param [in] item 項目
     * @return 配置用部分木 */
    function measure(item) {
      const image = item.id ? imageInfo(item.text) : null;
      const styledLines = image ? [[]] : linesOf(item.id ? inlineRuns(item.text) : [{kind:'text', text:item.text}]);
      const lines = styledLines.map(line => line.map(run => run.text).join(''));
      const h = image ? 144 : Math.max(48, 24 + lines.length * 20);
      const kids = item.children.map(measure);
      const childrenH = kids.reduce((sum, child) => sum + child.span, 0) + Math.max(0, kids.length - 1) * GAP_Y;
      return {item, image, lines, styledLines, h, kids, childrenH, span: Math.max(h, childrenH)};
    }
    const center = measure(root);
    const totalH = center.span;
    /** @brief 部分木を右方向へ配置する。
     * @param [in] entry 部分木
     * @param [in] x 横位置
     * @param [in] y 中心縦位置
     * @param [in] parent 親の配置 */
    function place(entry, x, y, parent) {
      const current = {id: entry.item.id, text: entry.item.text, image: entry.image, lines: entry.lines, styledLines: entry.styledLines, x, y: y - entry.h / 2, w: WIDTH, h: entry.h, root: !parent, heading: levels.get(entry.item.id) || 0};
      nodes.push(current);
      if (parent) {
        edges.push({from: parent, to: current, side: 1});
      }
      let top = y - entry.childrenH / 2;
      for (const child of entry.kids) {
        place(child, x + WIDTH + GAP_X, top + child.span / 2, current);
        top += child.span + GAP_Y;
      }
    }
    place(center, PAD, PAD + totalH / 2, null);
    const width = nodes.reduce((max, item) => Math.max(max, item.x + item.w), 0) + PAD;
    return {nodes, edges, width, height: totalH + PAD * 2};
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
  /** @brief 装飾付き文字列を安全なSVGテキストに変換する。
   * @param [in] run 装飾付き文字列
   * @return SVG文字列 */
  function svgInline(run) {
    const attrs = {text:'', bold:' font-weight="bold"', italic:' font-style="italic"', boldItalic:' font-weight="bold" font-style="italic"', strike:' text-decoration="line-through"', code:' font-family="Noto Sans Mono, Noto Sans Mono CJK JP, monospace"', link:' text-decoration="underline"'}[run.kind];
    return '<tspan' + attrs + '>' + xml(run.text) + '</tspan>';
  }
  /** @brief マップを独立したSVG画像として出力する。
   * @param [in] doc ドキュメント
   * @return SVG文字列 */
  function toSvg(doc) {
    const {nodes, edges, width, height} = layout(doc);
    const paths = edges.length ? `<path d="${edges.map(edgePath).join(' ')}" fill="none" stroke="#A49B8B" stroke-width="2"/>` : '';
    const boxes = nodes.map(n => {
      const content = n.image
        ? `<image x="${n.x+8}" y="${n.y+8}" width="${n.w-16}" height="${n.h-16}" href="${xml(n.image.src)}" preserveAspectRatio="xMidYMid meet"/>`
        : `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 - (n.lines.length - 1) * 10 + 5}" font-family="Noto Sans JP, Noto Sans CJK JP, system-ui, sans-serif" font-size="14" xml:space="preserve" text-anchor="middle" fill="${n.root ? '#FFFEFA' : '#302F2C'}">${n.styledLines.map((line, i) => `<tspan x="${n.x + n.w / 2}" dy="${i ? 20 : 0}">${line.map(svgInline).join('')}</tspan>`).join('')}</text>`;
      return `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${n.root ? '#302F2C' : '#FFFEFA'}" stroke="#A49B8B" stroke-width="${n.heading ? 3 : 1}"/>${content}</g>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#FAF8F2"/>${paths}${boxes}</svg>`;
  }
  /** @brief 文書名の共通形式を検証する。
   * @param [in] title 文書名
   * @return 正規化された文書名 */
  function validateTitle(title) {
    if (typeof title !== 'string' || title.length > 120 || /[^\u0009\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(title)) throw Error('文書名は1行・120文字以内で入力してください。');
    return title.trim() || '無題';
  }
  return {node, normalize, find, movePlan, move, imageInfo, MAX_IMAGES, MAX_IMAGE_TOTAL, parse, validateTitle, toText, toMarkdown, rootsKey, headingPlan, toggleFormat, toOpml, toMindmap, toJson, inlineRuns, layout, edgePath, toSvg, MAX_NODES, MAX_DEPTH};
})();
if (typeof module !== 'undefined') { module.exports = Tree; }
