/** @file @brief Markdownソースの箇条書き編集。 */
import Tree from './tree.ts';
/** @brief Commands available for Markdown list editing. */
export type ListCommand = 'enter' | 'break' | 'indent' | 'outdent' | 'up' | 'down';
/** @brief Supported inline text formats. */
export type InlineCommand = 'bold' | 'italic' | 'strike' | 'code';
/** @brief Options for a recognized list line. */
interface ListItem {depth: number; marker: string; body: string; continuation?: boolean}
/** @brief Formattable segment of a single line. */
interface InlineSelection {source: string; from: number; to: number; text: string; kind: string}

const MarkdownEdit = (() => {
  const INDENT = 2;
  /** @brief 行の箇条書き情報を取得する。
   * @param [in] line 行
   * @return インデント幅・記号・本文、またはnull */
  function item(line: string): ListItem | null {
    const m = line.match(/^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*)|$)/);
    return m ? {depth:m[1].replace(/\t/g,'  ').length, marker:m[2], body:m[3] ?? ''} : null;
  }
  /** @brief 箇条書きコマンドを適用する。非箇条書きではnullを返す。
   * @param [in] source Markdown原文
   * @param [in] start 選択開始
   * @param [in] end 選択終了
   * @param [in] command enter/indent/outdent/up/down
   * @return 編集結果、またはnull */
  function apply(source: string, start: number, end: number, command: ListCommand) {
    const lines = source.split('\n');
    let first = source.slice(0, start).split('\n').length - 1;
    const last = source.slice(0, end > start && source[end - 1] === '\n' ? end - 1 : end).split('\n').length - 1;
    const noteLines = protectedLineKinds(lines).notes;
    const info = lines.map((line,i) => noteLines.has(i) ? null : item(line));
    const blocks = tableBlocks(lines);
    for (const table of blocks) {
      if (!info[table.start]) continue;
      for (let i = table.start + 1; i < table.end; i++) {
        const depth = info[table.start]!.depth+info[table.start]!.marker.length+1;
        info[i] = {depth, body:lines[i].slice(depth), marker:'', continuation:true};
      }
    }
    const continuations = new Map<number, number>();
    for (let i=0;i<lines.length;i++) {
      if (!info[i] || blocks.some(block=>i>=block.start&&i<block.end) || noteLines.has(i)) continue;
      const hard=Tree.readHardBreak(lines,i);
      if (!hard) continue;
      for (let j=i+1;j<hard.end;j++) {
        info[j]={depth:hard.indent,body:lines[j].slice(hard.indent),marker:'',continuation:true};
        continuations.set(j,i);
      }
      i=hard.end-1;
    }
    const owner = continuations.get(first) ?? first;
    const current = info[owner];
    const currentTable = blocks.find(value => first >= value.start && first < value.end);
    if (currentTable && (first !== currentTable.start || command === 'enter')) return null;
    if (blocks.some(table => table.start < first && first < table.end)) return null;
    if (!current || (literalBlockLines(lines).has(first) && !currentTable)) return null;
    const same = () => ({source,start,end});
    const caretLine = first;
    const prefix = lines.slice(0, first).reduce((n,line) => n + line.length + 1,0);
    if (command === 'break' || command === 'enter') {
      if (first!==last || currentTable) return null;
      const hard = Tree.readHardBreak(lines,owner);
      const markerPrefix = lines[owner].match(/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]*/)?.[0] ?? '';
      const contentIndent = markerPrefix.replace(/\t/g,'  ').length;
      const bodyStart = first===owner ? markerPrefix.length : Math.min(contentIndent,(lines[first].match(/^[ \t]*/)?.[0].length ?? 0));
      if (start-prefix<bodyStart) return same();
      const left = source.slice(prefix,start), right = source.slice(end,prefix+lines[first].length);
      if (command==='break') {
        if (!left.slice(bodyStart).trim() || (/ {2,}$/.test(lines[first]) && !right.trim())) return same();
        const before=source.slice(0,start).replace(/[ \t]+$/,'');
        const insert='  \n'+' '.repeat(contentIndent);
        const next=before.length+insert.length;
        return {source:before+insert+source.slice(end),start:next,end:next};
      }
      if (hard && first<hard.end-1) return same();
      if (first!==owner && (!left.slice(bodyStart).trim() || right.trim())) return same();
      if (!current.body.trim() || /^\[[ xX]\]\s*$/.test(current.body)) {
        const replacement = ' '.repeat(Math.max(0,current.depth-INDENT)) + (current.depth ? current.marker + ' ' : '');
        return {source:source.slice(0,prefix)+replacement+source.slice(prefix+lines[first].length),start:prefix+replacement.length,end:prefix+replacement.length};
      }
      const marker = /^\d/.test(current.marker) ? String(Number.parseInt(current.marker,10)+1)+current.marker.at(-1) : current.marker;
      const insert = '\n'+' '.repeat(current.depth)+marker+' '+(Tree.taskInfo(current.body)?'[ ] ':'');
      const next = start+insert.length;
      return {source:source.slice(0,start)+insert+source.slice(end),start:next,end:next};
    }
    first=owner;
    // Include descendants, but never consume the next unrelated block.
    let stop = first+1;
    while (stop < lines.length && info[stop] && (info[stop]!.depth > current.depth || (stop <= last && info[stop]!.depth === current.depth))) {
      stop++;
    }
    if (last >= stop) return same();
    let prev = first-1;
    while (prev >= 0 && info[prev] && info[prev]!.depth > current.depth) {
      prev--;
    }
    const previous = info[prev];
    let delta=0, destination=first;
    if (command === 'indent') {
      if (!previous || previous.depth !== current.depth) return same();
      delta=(info[prev+1]?.depth ?? 0) > current.depth ? info[prev+1]!.depth-current.depth : previous.marker.length+1;
    } else if (command === 'outdent') {
      let parent=first-1;
      while (parent >= 0 && info[parent] && info[parent]!.depth >= current.depth) {
        parent--;
      }
      if (current.depth===0 || !info[parent]) return same();
      delta=info[parent]!.depth-current.depth;
      let tail=stop;
      while (tail < lines.length && info[tail] && info[tail]!.depth > info[parent]!.depth) {
        tail++;
      }
      destination=tail-(stop-first);
    } else if (command === 'up') {
      if (!previous || previous.depth!==current.depth) return same();
      destination=prev;
    } else if (command === 'down') {
      if (!info[stop] || info[stop]!.depth!==current.depth) return same();
      let tail=stop+1;
      while (tail<lines.length && info[tail] && info[tail]!.depth>current.depth) {
        tail++;
      }
      destination=tail-(stop-first);
    } else {
      return null;
    }
    const block=lines.splice(first,stop-first).map((line,i) => delta ? ' '.repeat(Math.max(0,info[first+i]!.depth+delta))+(info[first+i]!.continuation ? info[first+i]!.body : line.trimStart()) : line);
    lines.splice(destination,0,...block);
    const newPrefix=lines.slice(0,destination).reduce((n,line)=>n+line.length+1,0);
    const relativeLine = caretLine-first;
    const offset=Math.max(0,start-prefix+delta);
    const newStart=newPrefix+block.slice(0,relativeLine).reduce((n,line)=>n+line.length+1,0)+Math.min(block[relativeLine].length,offset);
    const newEnd=end===start ? newStart : newPrefix+block.join('\n').length;
    return {source:lines.join('\n'),start:newStart,end:newEnd};
  }
  /** @brief 文字列の差分を最小の連続範囲として返す。
   * @param [in] before 編集前の文字列
   * @param [in] after 編集後の文字列
   * @return 編集前の範囲と置換文字列 */
  function changedRange(before: string, after: string) {
    let start = 0;
    const limit = Math.min(before.length, after.length);
    while (start < limit && before[start] === after[start]) {
      start++;
    }
    let end = before.length, tail = after.length;
    while (end > start && tail > start && before[end - 1] === after[tail - 1]) {
      end--; tail--;
    }
    // サロゲートペアの途中で切り離さない。
    if (start > 0 && /[\uD800-\uDBFF]/.test(before[start - 1])) {
      start--;
    }
    if (end < before.length && /[\uDC00-\uDFFF]/.test(before[end])) {
      end++; tail++;
    }
    return {start, end, text:after.slice(start, tail)};
  }
  const MAX_REFS = 60;
  const MAX_REF_BYTES = 4_500_000;
  const MAX_EXPANDED_LENGTH = 8_000_000;
  const IMAGE_LINE = /^([ \t]*(?:(?:#{1,6}|[-+*]|\d+[.)])[ \t]+)?)(!\[[^\]\r\n]{0,100}\]\(data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}\))([ \t]*\r?)$/;
  const REF_LINE = /^([ \t]*(?:(?:#{1,6}|[-+*]|\d+[.)])[ \t]+)?)(!\[([^\]\r\n]{0,100})\]\(totonou-image:([1-9]\d*)\))([ \t]*\r?)$/;
  /** @brief 編集欄用に画像データを短い参照へ変換する。元の参照はUndoのため保持する。
   * @param [in] source 完全なMarkdown
   * @param [in] refs 既存の画像参照
   * @param [in] imageInfo 画像の検証関数
   * @return 短縮ソースと更新した参照 */
  function compactImages(source: string, refs: Map<string, string>, imageInfo: typeof Tree.imageInfo) {
    const next = new Map(refs);
    const known = new Map(Array.from(next, ([id, src]) => [src, id]));
    let total = Array.from(next.values()).reduce((sum, src) => sum + src.length, 0);
    const lines = source.split('\n'), protectedLines = literalBlockLines(lines);
    const compact = lines.map((line,index) => {
      if (protectedLines.has(index)) return line;
      const match = line.match(IMAGE_LINE);
      if (!match) return line;
      const info = imageInfo(match[2]);
      if (!info) return line;
      let id = known.get(info.src);
      if (!id) {
        total += info.src.length;
        if (next.size >= MAX_REFS || total > MAX_REF_BYTES) throw Error('編集中の画像参照が上限に達しました。変更を反映してから再試行してください。');
        id = String(next.size + 1);
        next.set(id, info.src); known.set(info.src, id);
      }
      return match[1] + '![' + info.alt + '](totonou-image:' + id + ')' + match[3];
    }).join('\n');
    return {source:compact, refs:next};
  }
  /** @brief 画像参照を復元する。欠落・不正な参照は保存前に検出する。
   * @param [in] source 編集欄のソース
   * @param [in] refs 画像参照
   * @param [in] partial 選択範囲のコピー用の復元か
   * @return 画像データを含むMarkdown */
  function expandImages(source: string, refs: Map<string, string>, partial = false, protectedSelection?: (offset: number) => boolean) {
    let length = source.length;
    const expand = (match: string, prefix: string, id: string, suffix: string) => {
      const value = refs.get(id);
      if (value === undefined) return match;
      const replacement = prefix + value + suffix;
      length += replacement.length - match.length;
      if (length > MAX_EXPANDED_LENGTH) throw Error('画像展開後のサイズが上限を超えています。');
      return replacement;
    };
    if (partial) {
      return source.replace(/(!\[[^\]\r\n]{0,100}\]\()totonou-image:([1-9]\d*)\)/g, (match, prefix, id, offset) => protectedSelection?.(offset) ? match : expand(match,prefix,id,')'));
    }
    const lines = source.split('\n'), protectedLines = literalBlockLines(lines);
    return lines.map((line,index) => {
      if (protectedLines.has(index)) return line;
      const match = line.match(REF_LINE);
      if (match && refs.has(match[4])) {
        return expand(line, match[1] + '![' + match[3] + '](', match[4], ')' + match[5]);
      }
      if (!/^\s*(?:(?:[-+*]|\d+[.)])\s+)?\|/.test(line) && line.includes('](totonou-image:')) throw Error('画像参照が不正です。画像行を修正するか削除してください。');
      return line;
    }).join('\n');
  }
  /** @brief コードと脚注本文を画像置換・装飾の対象から除く。未閉鎖コードも保護する。
   * @param [in] lines ソース行
   * @return 保護対象の行番号 */
  function literalBlockLines(lines: string[]) {
    const {code,notes} = protectedLineKinds(lines);
    return new Set([...code,...notes]);
  }
  /** @brief コードと脚注本文を区別して保護範囲を取得する。
   * @param [in] lines ソース行
   * @return コード・脚注の行番号集合 */
  function protectedLineKinds(lines: string[]) {
    const protectedLines = new Set<number>(), notes = new Set<number>();
    for (let i=0;i<lines.length;i++) {
      if (/^ {0,3}\[\^[A-Za-z0-9_-]{1,64}\]:/.test(lines[i])) {
        notes.add(i);
        while (i+1 < lines.length && (/^(?: {4}|\t)/.test(lines[i+1]) || (!lines[i+1].trim() && /^(?: {4}|\t)/.test(lines[i+2] ?? '')))) {
          notes.add(++i);
        }
        continue;
      }
      const match=lines[i].match(/^([ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+)?)(\x60{3,}|~{3,})/);
      if (!match) continue;
      const prefix=match[1].replace(/^[ \t]+/,p=>p.replace(/\t/g,'  ')).length;
      const close=new RegExp('^'+match[2][0]+'{'+match[2].length+',}[ \\t]*$');
      protectedLines.add(i);
      for (let j=i+1;j<lines.length;j++) {
        protectedLines.add(j);
        i=j;
        if (lines[j].startsWith(' '.repeat(prefix)) && close.test(lines[j].slice(prefix))) break;
      }
    }
    return {code:protectedLines, notes};
  }
  /** @brief 完成した表・特殊ブロックの行範囲を取得する。
   * @param [in] lines ソース行
   * @return 表の範囲 */
  function tableBlocks(lines: string[]) {
    const blocks = [], notes = protectedLineKinds(lines).notes;
    for (let i = 0; i < lines.length; i++) {
      if (notes.has(i)) continue;
      try {
        const table = Tree.readBlock(lines,i);
        if (table) {
          blocks.push({start:i,end:table.end,kind:table.kind}); i = table.end-1;
        }
      } catch {
        // 不完全な表は変換確定時に検証する。
      }
    }
    return blocks;
  }
  /** @brief 現在行に対応する階層を維持して独立した画像または表を挿入する。
   * @param [in] source 編集中のソース
   * @param [in] cursor カーソル位置
   * @param [in] label 画像参照
   * @return 編集結果 */
  function insertImage(source: string, cursor: number, label: string, markerOverride?: string) {
    const lines = source.split('\n');
    let first = source.slice(0, cursor).split('\n').length - 1;
    if (protectedLineKinds(lines).notes.has(first)) throw Error('注釈の外に挿入してください。');
    const blocks = tableBlocks(lines);
    const currentTable = blocks.find(value => first >= value.start && first < value.end);
    if (currentTable) {
      first = currentTable.start;
    }
    for (let i=0;i<=first;i++) {
      if ((Tree.readHardBreak(lines,i)?.end ?? 0)>first) {
        first=i; break;
      }
    }
    const line = lines[first], current = item(line);
    let destination = currentTable?.end ?? Tree.readHardBreak(lines,first)?.end ?? first + 1;
    if (current && current.body.trim()) {
      while (destination < lines.length && (item(lines[destination])?.depth ?? 0) > current.depth) {
        destination = blocks.find(value => value.start === destination)?.end ?? Tree.readHardBreak(lines,destination)?.end ?? destination+1;
      }
    }
    const marker = current?.marker ?? '-';
    const nextMarker = current?.body.trim() && /^\d/.test(marker) ? String(Number.parseInt(marker,10)+1)+marker.at(-1) : marker;
    const prefix = ' '.repeat(current?.depth ?? 0) + (markerOverride ?? nextMarker) + ' ';
    const inserted = prefix + label.replace(/\n/g,'\n'+' '.repeat(prefix.length));
    if (!line.trim() || (current && !current.body.trim())) {
      destination = first;
      lines.splice(destination, 1, inserted);
    } else {
      lines.splice(destination, 0, inserted);
    }
    const end = lines.slice(0, destination).reduce((sum, value) => sum + value.length + 1, 0) + inserted.length;
    return {source:lines.join('\n'), start:end, end};
  }
  /** @brief 安全に装飾可能な単一行内の選択範囲を取得する。
   * @param [in] source 編集ソース
   * @param [in] start 選択開始
   * @param [in] end 選択終了
   * @param [in] markdown Markdown文書全体か
   * @return 原文・本文・既存装飾の範囲、またはnull */
  function inlineSelection(source: string, start: number, end: number, markdown = false): InlineSelection | null {
    if (start >= end || /[\r\n]/.test(source.slice(start,end))) return null;
    const lineStart = source.lastIndexOf('\n', start-1)+1;
    const next = source.indexOf('\n',end);
    const lineEnd = next === -1 ? source.length : next;
    let bodyStart = lineStart;
    if (markdown) {
      const line = source.slice(lineStart,lineEnd);
      const lineNo = source.slice(0,lineStart).split('\n').length-1;
      if (literalBlockLines(source.split('\n')).has(lineNo) || /^\s*(?:[-+*]|\d+[.)])?\s*\|/.test(line)) return null;
      const prefix = line.match(/^[ \t]*(?:(?:#{1,6}|[-+*]|\d{1,9}[.)]|>)[ \t]+)?(?:\[[ xX]\][ \t]+)?/)?.[0] ?? '';
      bodyStart += prefix.length;
      if (start < bodyStart || !line.slice(prefix.length).trim()) return null;
      if (/^(?:!\[|[-*_]{3,}\s*$)/.test(line.slice(prefix.length))) return null;
    }
    const body = source.slice(bodyStart,lineEnd);
    const s = start-bodyStart, e = end-bodyStart;
    const run = Tree.inlineRuns(body,true).find(run => run.start <= s && run.end >= e);
    if (!run || run.kind === 'link') return null;
    if (run.kind === 'text') {
      if (body.slice(run.start,run.end) !== run.text || /[\x60*~_\\\[\]]/.test(body.slice(s,e))) return null;
      if (/[\x60*~_\\]/.test(body[s-1]??'') || /[\x60*~_]/.test(body[e]??'')) return null;
      const value = body.slice(s,e), text = value.trim();
      if (!text) return null;
      const from = start+value.indexOf(text);
      return {source,from,to:from+text.length,text,kind:'text'};
    }
    const raw = body.slice(run.start,run.end);
    const offset = raw.indexOf(run.text);
    if (!((s===run.start && e===run.end) || (s===run.start+offset && e===run.start+offset+run.text.length))) return null;
    return {source,from:bodyStart+run.start,to:bodyStart+run.end,text:run.text,kind:run.kind};
  }
  /** @brief 選択文字の装飾を切り替える。太字・斜体の併用に対応する。
   * @param [in] selection 装飾可能な選択範囲
   * @param [in] command bold/italic/strike/code
   * @return 編集結果、またはnull */
  function formatInline(selection: InlineSelection, command: InlineCommand) {
    if (!selection || !['bold','italic','strike','code'].includes(command)) return null;
    const {source,from,to,text,kind} = selection;
    let next: InlineCommand | 'text' | 'boldItalic' = kind === command ? 'text' : command;
    if (kind === 'boldItalic' && ['bold','italic'].includes(command)) {
      next = command === 'bold' ? 'italic' : 'bold';
    } else if ((kind === 'bold' && command === 'italic') || (kind === 'italic' && command === 'bold')) {
      next = 'boldItalic';
    } else if (kind !== 'text' && kind !== command) {
      return null;
    }
    const marker = {text:'',bold:'**',italic:'*',boldItalic:'***',strike:'~~',code:'\x60'}[next];
    const replacement = marker+text+marker;
    const parsed = Tree.inlineRuns(replacement);
    if (parsed.length !== 1 || parsed[0].kind !== next || parsed[0].text !== text) return null;
    // 隣接する既存装飾と記号が連結する変更は行わない。
    if (marker && (source[from-1]===marker[0] || source[to]===marker[0])) return null;
    return {source:source.slice(0,from)+replacement+source.slice(to),start:from+marker.length,end:from+marker.length+text.length};
  }
  return {apply, changedRange, compactImages, expandImages, insertImage, literalBlockLines, inlineSelection, formatInline};
})();

export default MarkdownEdit;
