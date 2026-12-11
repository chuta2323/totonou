/** @file @brief 端末内の編集中文書を1件だけ保存する。 */
'use strict';
const Recovery = (() => {
  const MAX_RECORD_LENGTH = 8_000_000;
  /** @brief 保存した位置から再生成された項目を取得する。
   * @param [in] roots 本文の項目配列
   * @param [in] path 項目の位置
   * @return 項目またはnull */
  function itemFor(roots,path) {
    if (path === null) return null;
    if (!Array.isArray(path) || path.length > Tree.MAX_DEPTH) throw Error('復元位置が不正です。');
    if (!path.length) return {id:Tree.DOCUMENT_ROOT_ID,children:roots};
    let item;
    for (const index of path) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= roots.length) throw Error('復元位置が見つかりません。');
      item = roots[index]; roots = item.children;
    }
    return item;
  }
  /** @brief 保存した位置から再生成されたIDを取得する。
   * @param [in] roots 本文の項目配列
   * @param [in] path 項目の位置
   * @return ノードIDまたはnull */
  function idFor(roots,path) {
    return itemFor(roots,path)?.id ?? null;
  }
  /** @brief 折りたたんだ項目の位置を文書順に収集する。
   * @param [in] roots 本文の項目配列
   * @param [in] folded 折りたたんだ項目IDの集合
   * @return 保存する位置の配列 */
  function foldedPaths(roots,folded) {
    if (!folded.size) return [];
    const paths = folded.has(Tree.DOCUMENT_ROOT_ID) ? [[]] : [];
    const path = [];
    /** @brief 現在の枝をたどり、一致した位置だけをコピーする。
     * @param [in] items 子項目の配列 */
    function visit(items) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item.children.length) continue;
        path.push(i);
        if (folded.has(item.id)) paths.push(path.slice());
        visit(item.children);
        path.pop();
      }
    }
    visit(roots);
    return paths;
  }
  /** @brief 保存データを検証して読み込む。
   * @param [in] raw 保存文字列
   * @return 復元状態 */
  function decode(raw) {
    if (typeof raw !== 'string' || raw.length > MAX_RECORD_LENGTH) throw Error('復元データが大きすぎます。');
    const state = JSON.parse(raw);
    if (state?.version !== 1 || !['map','markdown'].includes(state.view) || typeof state.exported !== 'boolean' || typeof state.title !== 'string' || state.title.length > 120) throw Error('復元データの形式が不正です。');
    const doc = Tree.parse(JSON.stringify(state.document),'json');
    if (doc.warning) throw Error(doc.warning);
    const selected = idFor(doc.roots,state.path);
    if (state.node !== undefined && (state.view !== 'map' || !selected || typeof state.node !== 'string' || state.node.length > MAX_RECORD_LENGTH)) throw Error('ノードの復元データが不正です。');
    let previous = null;
    if (state.previous) {
      if (state.node === undefined || selected === Tree.DOCUMENT_ROOT_ID) throw Error('新規項目の復元データが不正です。');
      const before = Tree.parse(JSON.stringify(state.previous.document),'json');
      if (before.warning) throw Error(before.warning);
      previous = {doc:before, selected:idFor(before.roots,state.previous.path),weight:Tree.toJson(before).length};
    }
    if (state.markdown !== undefined) {
      if (state.view !== 'markdown' || typeof state.markdown !== 'string' || !Array.isArray(state.refs) || state.refs.length > 60) throw Error('Markdownの復元データが不正です。');
      const ids = new Set();
      for (const ref of state.refs) {
        if (!Array.isArray(ref) || ref.length !== 2 || typeof ref[0] !== 'string' || !/^[1-9]\d*$/.test(ref[0]) || ids.has(ref[0]) || typeof ref[1] !== 'string' || !Tree.imageInfo('![]('+ref[1]+')')) throw Error('画像参照の復元データが不正です。');
        ids.add(ref[0]);
      }
    }
    if (state.cursor !== undefined && (!Array.isArray(state.cursor) || state.cursor.length !== 2 || state.cursor.some(n=>!Number.isSafeInteger(n)||n<0))) throw Error('カーソル位置が不正です。');
    const dialog = state.dialog;
    if (dialog) {
      if (state.node !== undefined) throw Error('編集中の画面が不正です。');
      if (dialog.kind === 'note') {
        if (state.view !== 'map' || !selected || (selected !== Tree.DOCUMENT_ROOT_ID && !Tree.isTextNode(Tree.find(doc.roots,selected)?.item)) || typeof dialog.text !== 'string' || dialog.text.length > Tree.MAX_NOTE_LENGTH) throw Error('注釈の復元データが不正です。');
      } else if (dialog.kind === 'table') {
        if (typeof dialog.existing !== 'boolean' || !Number.isInteger(dialog.rows) || dialog.rows < 1 || dialog.rows > Tree.MAX_TABLE_ROWS || !Number.isInteger(dialog.cols) || dialog.cols < 1 || dialog.cols > Tree.MAX_TABLE_COLS || !Array.isArray(dialog.cells) || dialog.cells.length !== Tree.MAX_TABLE_ROWS || dialog.cells.some(row=>!Array.isArray(row)||row.length!==Tree.MAX_TABLE_COLS||row.some(cell=>typeof cell!=='string'||cell.length>Tree.MAX_CELL_LENGTH))) throw Error('表の復元データが不正です。');
        if (dialog.existing && !Tree.tableInfo(Tree.find(doc.roots,selected)?.item.text ?? '')) throw Error('表の復元対象が見つかりません。');
      } else if (dialog.kind === 'block') {
        if (typeof dialog.existing !== 'boolean' || typeof dialog.language !== 'string' || dialog.language.length > 32 || typeof dialog.body !== 'string' || dialog.body.length > 20000 || (dialog.existing && !Tree.nodeBlock(Tree.find(doc.roots,selected)?.item ?? {text:''}))) throw Error('ブロックの復元データが不正です。');
      } else {
        throw Error('復元画面が不正です。');
      }
    }
    // 表示用の付加情報が壊れていても文書と未確定入力の復元を妨げない。
    const viewport = state.mapViewport;
    const mapViewport = viewport && Number.isFinite(viewport.zoom) && viewport.zoom>=.05 && viewport.zoom<=2 && ['left','top'].every(key=>Number.isFinite(viewport[key]) && viewport[key]>=0 && viewport[key]<=100_000_000)
      ? {zoom:viewport.zoom,left:viewport.left,top:viewport.top} : null;
    const folded = new Set();
    if (Array.isArray(state.folded) && state.folded.length<=Tree.MAX_NODES+1) {
      for (const path of state.folded) {
        try {
          const item = itemFor(doc.roots,path);
          if (item?.children.length) {
            folded.add(item.id);
          }
        } catch {
          // 文書に存在しない折りたたみ位置だけを無視する。
        }
      }
    }
    return {state,doc,selected,previous,mapViewport,folded};
  }
  /** @brief 他タブの変更を検出し、確認済みの記録だけを置き換える。
   * @param [in] storage Web Storage互換の保存先
   * @param [in] key アプリの保存キー
   * @return 保存操作 */
  function open(storage,key) {
    let baseline = storage.getItem(key);
    let conflicted = false;
    return {
      /** @brief 最初に読み込んだ記録。
       * @return 保存文字列またはnull */
      read() { return baseline; },
      /** @brief 記録を更新する。競合時は以後の上書きを拒否する。
       * @param [in] raw 新しい保存文字列（nullで削除）
       * @return saved/conflict/failed */
      write(raw) {
        if (conflicted) return 'conflict';
        try {
          if (storage.getItem(key) !== baseline) {
            conflicted = true;
            return 'conflict';
          }
          if (raw === baseline) return 'saved';
          if (raw === null) {
            storage.removeItem(key);
          } else {
            if (raw.length > MAX_RECORD_LENGTH) return 'failed';
            storage.setItem(key,raw);
          }
          baseline = raw;
          return 'saved';
        } catch {
          return 'failed';
        }
      },
      /** @brief 外部変更を通知する。
       * @param [in] raw 外部の保存文字列 */
      external(raw) {
        if (raw !== baseline) {
          conflicted = true;
        }
      }
    };
  }
  return {pathFor:Tree.pathFor,idFor,foldedPaths,decode,open};
})();
