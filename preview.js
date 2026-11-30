/** @file @brief 安全なローカルMarkdownプレビュー（共通データへの書き込みなし）。 */
'use strict';
const Preview = (() => {
  const MAX_SOURCE_LENGTH = 3_000_000;
  const MAX_LINES = 3000;
  const MAX_LINE_LENGTH = 1200;

  /** @brief 対応するインライン記法をDOMへ追加する。HTML・画像は実行しない。
   * @param [in,out] parent 出力先
   * @param [in] source 1行のMarkdown */
  function appendInline(parent, source) {
    const pattern = /\\([!-/:-@\[-\x60{-~])|\x60([^\x60]+)\x60|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|!?\[([^\]]+)\]\(([^()\s]+)\)/g;
    let end = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index > end) {
        parent.append(document.createTextNode(source.slice(end, match.index)));
      }
      const [raw, escaped, code, bold, boldAlt, italic, italicAlt, label, url] = match;
      if (escaped !== undefined) {
        parent.append(document.createTextNode(escaped));
      } else if (url !== undefined) {
        if (!raw.startsWith('!') && /^(?:https?:\/\/|mailto:)/i.test(url)) {
          const link = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = label;
          parent.append(link);
        } else {
          parent.append(document.createTextNode(raw));
        }
      } else {
        const tag = code !== undefined ? 'code' : bold !== undefined || boldAlt !== undefined ? 'strong' : 'em';
        const element = document.createElement(tag);
        element.textContent = code ?? bold ?? boldAlt ?? italic ?? italicAlt;
        parent.append(element);
      }
      end = match.index + raw.length;
    }
    if (end < source.length) {
      parent.append(document.createTextNode(source.slice(end)));
    }
  }

  /** @brief Markdownの限定サブセットを描画する。未対応ブロックは実行せず文字として表示する。
   * @param [in,out] target プレビュー領域
   * @param [in] source 編集中のソース */
  function render(target, source) {
    const fragment = document.createDocumentFragment();
    if (source.length > MAX_SOURCE_LENGTH) {
      target.textContent = 'プレビューの表示上限を超えています。編集・ファイル操作は引き続き利用できます。';
      return;
    }
    const stack = [];
    let count = 0;
    for (const raw of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!raw.trim()) continue;
      if (++count > MAX_LINES || raw.length > MAX_LINE_LENGTH) {
        target.textContent = 'プレビューの表示上限を超えています。編集・ファイル操作は引き続き利用できます。';
        return;
      }
      const heading = raw.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      const item = raw.match(/^([ \t]*)([-+*]|\d{1,9}[.)])\s+(.+?)\s*$/);
      if (heading || !item) {
        stack.length = 0;
        const element = document.createElement(heading ? 'h' + heading[1].length : 'p');
        appendInline(element, heading ? heading[2] : raw.trim());
        fragment.append(element);
        continue;
      }
      const indent = item[1].replace(/\t/g, '  ').length;
      const ordered = /^\d/.test(item[2]);
      while (stack.length && stack.at(-1).indent > indent) {
        stack.pop();
      }
      if (stack.at(-1)?.indent === indent && stack.at(-1).ordered !== ordered) {
        stack.pop();
      }
      let frame = stack.at(-1);
      if (!frame || frame.indent !== indent) {
        const list = document.createElement(ordered ? 'ol' : 'ul');
        if (ordered) {
          list.start = Number.parseInt(item[2], 10);
        }
        (frame?.last ?? fragment).append(list);
        frame = {indent, ordered, list, last: null};
        stack.push(frame);
      }
      const li = document.createElement('li');
      appendInline(li, item[3]);
      frame.list.append(li);
      frame.last = li;
    }
    target.replaceChildren(fragment);
  }
  return {render};
})();
