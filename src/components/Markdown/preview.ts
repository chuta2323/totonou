/** @file @brief 安全なローカルMarkdownプレビュー（共通データへの書き込みなし）。 */
import Tree, {type TextRun} from '../../domain/tree.ts';
const Preview = (() => {
  const MAX_SOURCE_LENGTH = 3_000_000;
  const MAX_LINES = 3000;

  /** @brief 装飾付き文字列を安全なDOMへ追加する。
   * @param [in,out] parent 出力先
   * @param [in] runs 装飾付き文字列
   * @param [in] interactive リンクをクリック可能にするか */
  function appendRuns(parent: ParentNode, runs: TextRun[], interactive = true) {
    for (const run of runs) {
      if (run.kind === 'text') {
        parent.append(document.createTextNode(run.text));
        continue;
      }
      if (run.kind === 'task') continue;
      const tag = {code:'code', bold:'strong', italic:'em', boldItalic:'strong', strike:'del', link:interactive ? 'a' : 'span'}[run.kind];
      const element = document.createElement(tag);
      if (run.kind === 'link') {
        if (interactive && element instanceof HTMLAnchorElement && run.url) {
          element.href = run.url;
          if (run.url.startsWith('#')) {
            const anchor = Tree.fragmentId(run.url);
            element.addEventListener('click',event=>{
              event.preventDefault();
              if (anchor === null) return;
              const preview = element.closest('[data-markdown-preview]');
              const heading = Array.from(preview?.querySelectorAll<HTMLElement>('[data-heading-anchor]') ?? []).find(node=>node.dataset.headingAnchor===anchor);
              heading?.scrollIntoView({block:'start'});
            });
          } else {
            element.target = '_blank';
            element.rel = 'noopener noreferrer';
          }
        } else {
          element.className = 'node-link';
        }
      }
      if (run.kind === 'boldItalic') {
        const emphasis = document.createElement('em');
        emphasis.textContent = run.text;
        element.append(emphasis);
      } else {
        element.textContent = run.text;
      }
      parent.append(element);
    }
  }
  /** @brief インラインMarkdownをDOMへ追加する。
   * @param [in,out] parent 出力先
   * @param [in] source Markdown文字列 */
  function appendInline(parent: ParentNode, source: string) {
    const info = Tree.imageInfo(source);
    if (info) {
      const image = document.createElement('img');
      image.alt = info.alt;
      image.src = info.src;
      image.draggable = false;
      parent.append(image);
    } else {
      for (const [index,line] of source.split('\n').entries()) {
        if (index) {
          parent.append(document.createElement('br'));
        }
        appendRuns(parent,Tree.inlineRuns(line));
      }
    }
  }

  /** @brief 表を安全なDOMで描画する。
   * @param [in,out] parent 出力先
   * @param [in] info 表の情報
   * @param [in] compact ノード用省略表示か */
  function appendTable(parent: ParentNode, info: NonNullable<ReturnType<typeof Tree.tableInfo>>, compact = false) {
    const table = document.createElement('table');
    const head = document.createElement('thead'), body = document.createElement('tbody');
    for (const [i,row] of info.rows.entries()) {
      const tr = document.createElement('tr');
      for (const [j,value] of row.entries()) {
        const cell = document.createElement(i ? 'td' : 'th');
        if (compact) {
          cell.textContent = Tree.tableCellLabel(value); cell.title = value;
        } else {
          appendRuns(cell, Tree.inlineRuns(value.replace(/\\\|/g,'|')));
          if (info.align[j]) {
            cell.style.textAlign = info.align[j];
          }
        }
        tr.append(cell);
      }
      (i ? body : head).append(tr);
    }
    table.append(head,body); parent.append(table);
  }
  /** @brief 特殊ブロックを安全なDOMで表示する。
   * @param [in,out] parent 出力先
   * @param [in] block ブロック情報 */
  function appendBlock(parent: ParentNode,block: NonNullable<ReturnType<typeof Tree.readBlock>>) {
    if (block.kind === 'table') {
      appendTable(parent,block);
    } else if (block.kind === 'rule') {
      parent.append(document.createElement('hr'));
    } else if (block.kind === 'codeBlock') {
      const pre = document.createElement('pre'), code = document.createElement('code');
      if (block.language) {
        const lang = document.createElement('div');
        lang.className = 'code-language'; lang.textContent = block.language; parent.append(lang);
      }
      code.textContent = block.body; pre.append(code); parent.append(pre);
    } else if (block.kind === 'quote') {
      const quote = document.createElement('blockquote');
      for (const [index,line] of block.body.split('\n').entries()) {
        if (index) {
          quote.append(document.createTextNode('\n'));
        }
        appendRuns(quote,Tree.inlineRuns(line));
      }
      parent.append(quote);
    }
  }
  /** @brief タスク項目を読み取り専用のチェック状態で表示する。
   * @param [in,out] parent 出力先
   * @param [in] label 項目文字列 */
  function appendListLabel(parent: ParentNode,label: string) {
    const task = Tree.taskInfo(label);
    if (task) {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox'; checkbox.checked = task.checked; checkbox.disabled = true;
      parent.append(checkbox,document.createTextNode(' '));
      appendInline(parent,task.body);
    } else {
      appendInline(parent,label);
    }
  }
  /** @brief 脚注参照と注釈本文への移動操作を描画する。
   * @param [in,out] parent 出力先
   * @param [in] entry 脚注情報
   * @param [in] numbers 脚注表示番号 */
  function appendNoteReference(parent: ParentNode, entry: {text: string; id?: string}, numbers: Map<string, number>) {
    if (!entry.id) return;
    const sup = document.createElement('sup'), link = document.createElement('a');
    link.href = '#'; link.textContent = '['+numbers.get(entry.id)+']';
    link.setAttribute('aria-label', '注釈 '+numbers.get(entry.id));
    link.addEventListener('click', event => {
      event.preventDefault();
      const preview = link.closest('[data-markdown-preview]');
      Array.from(preview?.querySelectorAll<HTMLElement>('[data-note-id]') ?? []).find(element => element.dataset.noteId === entry.id)?.scrollIntoView({block:'start'});
    });
    sup.append(link); parent.append(sup);
  }
  /** @brief Markdownの限定サブセットを描画する。未対応ブロックは実行せず文字として表示する。
   * @param [in,out] target プレビュー領域
   * @param [in] source 編集中のソース
   * @retval true 全文の描画に成功
   * @retval false 表示上限または形式エラー */
  function render(target: HTMLElement, source: string) {
    const fragment = document.createDocumentFragment();
    if (source.length > MAX_SOURCE_LENGTH) {
      target.textContent = 'プレビューの表示上限を超えています。編集・ファイル操作は引き続き利用できます。';
      return false;
    }
    let notes;
    try {
      const extracted = Tree.extractNotes(source);
      source = extracted.source; notes = extracted.notes;
    } catch (error) {
      target.textContent = error instanceof Error ? error.message : String(error);
      return false;
    }
    const noteNumbers = new Map(Array.from(notes.keys(), (id, index) => [id, index+1]));
    const stack: {indent: number; ordered: boolean; list: HTMLOListElement | HTMLUListElement; last: HTMLLIElement | null}[] = [];
    const nextAnchor = Tree.createHeadingAnchor();
    let count = 0, images = 0, imageTotal = 0;
    const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
    const hasTitle = /^ {0,3}#[ \t]+\S/.test(lines.find(line => line.trim()) || '');
    const maxLines = MAX_LINES + (hasTitle ? 1 : 0);
    for (let index = 0; index < lines.length; index++) {
      const raw = lines[index];
      if (!raw.trim()) continue;
      let table;
      try {
        table = Tree.readBlock(lines,index);
      } catch {
        target.textContent = 'ブロックの形式を確認してください。'; return false;
      }
      if (table) {
        index = table.end - 1;
      }
      const hard = table ? null : Tree.readHardBreak(lines,index);
      if (hard) {
        index = hard.end-1;
      }
      const rawLabel = hard ? hard.text : raw.trim().replace(/^(?:#{1,6}|[-+*]|\d{1,9}[.)])\s+/, '');
      let entry;
      try {
        entry = table ? {text:rawLabel} : Tree.splitNote(rawLabel, notes);
      } catch (error) {
        target.textContent = error instanceof Error ? error.message : String(error);
        return false;
      }
      const label = entry.text;
      const image = Tree.imageInfo(label);
      if (image) {
        images++;
        imageTotal += image.src.length;
      }
      if (++count > maxLines || (label.length > Tree.MAX_LABEL && !image && !table) || images > Tree.MAX_IMAGES || imageTotal > Tree.MAX_IMAGE_TOTAL) {
        target.textContent = 'プレビューの表示上限を超えています。編集・ファイル操作は引き続き利用できます。';
        return false;
      }
      const heading = raw.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      const item = raw.match(/^([ \t]*)([-+*]|\d{1,9}[.)])\s+(.+?)\s*$/);
      if (heading || !item) {
        stack.length = 0;
        const element = document.createElement(table ? 'div' : heading ? 'h' + heading[1].length : 'p');
        if (table) {
          appendBlock(element,table);
        } else {
          appendInline(element, label);
          appendNoteReference(element, entry, noteNumbers);
        }
        if (heading) {
          element.dataset.headingAnchor = nextAnchor(label);
        }
        fragment.append(element);
        continue;
      }
      const indent = item[1].replace(/\t/g, '  ').length;
      const ordered = /^\d/.test(item[2]);
      while (stack.length && stack.at(-1)!.indent > indent) {
        stack.pop();
      }
      if (stack.at(-1)?.indent === indent && stack.at(-1)!.ordered !== ordered) {
        stack.pop();
      }
      let frame = stack.at(-1);
      if (!frame || frame.indent !== indent) {
        const list = document.createElement(ordered ? 'ol' : 'ul');
        if (list instanceof HTMLOListElement) {
          list.start = Number.parseInt(item[2], 10);
        }
        (frame?.last ?? fragment).append(list);
        frame = {indent, ordered, list, last: null};
        stack.push(frame);
      }
      const li = document.createElement('li');
      if (table) {
        appendBlock(li,table);
      } else {
        appendListLabel(li,label);
        appendNoteReference(li, entry, noteNumbers);
      }
      frame.list.append(li);
      frame.last = li;
    }
    if (notes.size) {
      const section = document.createElement('section'), heading = document.createElement('h2'), list = document.createElement('ol');
      section.className = 'footnotes';
      heading.textContent = '注釈';
      for (const [id, note] of notes) {
        const li = document.createElement('li');
        li.dataset.noteId = id; li.textContent = note;
        list.append(li);
      }
      section.append(heading,list); fragment.append(section);
    }
    target.replaceChildren(fragment);
    return true;
  }
  return {render, appendRuns, appendTable};
})();

export default Preview;
