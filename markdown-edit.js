/** @file @brief Markdownソースの箇条書き編集。 */
'use strict';
const MarkdownEdit = (() => {
  const INDENT = 2;
  /** @brief 行の箇条書き情報を取得する。
   * @param [in] line 行
   * @return インデント幅・記号・本文、またはnull */
  function item(line) {
    const m = line.match(/^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*)|$)/);
    return m ? {depth:m[1].replace(/\t/g,'  ').length, marker:m[2], body:m[3] ?? ''} : null;
  }
  /** @brief 箇条書きコマンドを適用する。非箇条書きではnullを返す。
   * @param [in] source Markdown原文
   * @param [in] start 選択開始
   * @param [in] end 選択終了
   * @param [in] command enter/indent/outdent/up/down
   * @return 編集結果、またはnull */
  function apply(source, start, end, command) {
    const lines = source.split('\n');
    const first = source.slice(0, start).split('\n').length - 1;
    const last = source.slice(0, end > start && source[end - 1] === '\n' ? end - 1 : end).split('\n').length - 1;
    const info = lines.map(item);
    const current = info[first];
    if (!current) return null;
    const same = () => ({source,start,end});
    const prefix = lines.slice(0, first).reduce((n,line) => n + line.length + 1,0);
    if (command === 'enter') {
      if (first !== last) return null;
      if (!current.body.trim()) {
        const replacement = ' '.repeat(Math.max(0,current.depth-INDENT)) + (current.depth ? current.marker + ' ' : '');
        return {source:source.slice(0,prefix)+replacement+source.slice(prefix+lines[first].length),start:prefix+replacement.length,end:prefix+replacement.length};
      }
      const marker = /^\d/.test(current.marker) ? String(Number.parseInt(current.marker,10)+1)+current.marker.at(-1) : current.marker;
      const insert = '\n'+' '.repeat(current.depth)+marker+' ';
      const next = start+insert.length;
      return {source:source.slice(0,start)+insert+source.slice(end),start:next,end:next};
    }
    // Include descendants, but never consume the next unrelated block.
    let stop = first+1;
    while (stop < lines.length && info[stop] && (info[stop].depth > current.depth || (stop <= last && info[stop].depth === current.depth))) {
      stop++;
    }
    if (last >= stop) return same();
    let prev = first-1;
    while (prev >= 0 && info[prev] && info[prev].depth > current.depth) {
      prev--;
    }
    const previous = info[prev];
    let delta=0, destination=first;
    if (command === 'indent') {
      if (!previous || previous.depth !== current.depth) return same();
      delta=info[prev+1]?.depth > current.depth ? info[prev+1].depth-current.depth : INDENT;
    } else if (command === 'outdent') {
      let parent=first-1;
      while (parent >= 0 && info[parent] && info[parent].depth >= current.depth) {
        parent--;
      }
      if (current.depth===0 || !info[parent]) return same();
      delta=info[parent].depth-current.depth;
      let tail=stop;
      while (tail < lines.length && info[tail] && info[tail].depth > info[parent].depth) {
        tail++;
      }
      destination=tail-(stop-first);
    } else if (command === 'up') {
      if (!previous || previous.depth!==current.depth) return same();
      destination=prev;
    } else if (command === 'down') {
      if (!info[stop] || info[stop].depth!==current.depth) return same();
      let tail=stop+1;
      while (tail<lines.length && info[tail] && info[tail].depth>current.depth) {
        tail++;
      }
      destination=tail-(stop-first);
    } else {
      return null;
    }
    const block=lines.splice(first,stop-first).map((line,i) => delta ? ' '.repeat(Math.max(0,info[first+i].depth+delta))+line.trimStart() : line);
    lines.splice(destination,0,...block);
    const newPrefix=lines.slice(0,destination).reduce((n,line)=>n+line.length+1,0);
    const offset=Math.max(0,start-prefix+delta);
    const newStart=newPrefix+Math.min(block[0].length,offset);
    const newEnd=end===start ? newStart : newPrefix+block.join('\n').length;
    return {source:lines.join('\n'),start:newStart,end:newEnd};
  }
  /** @brief 文字列の差分を最小の連続範囲として返す。
   * @param [in] before 編集前の文字列
   * @param [in] after 編集後の文字列
   * @return 編集前の範囲と置換文字列 */
  function changedRange(before, after) {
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
  return {apply, changedRange};
})();
