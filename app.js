/** @file @brief ローカル完結型の2モードエディター。 */
'use strict';
const $ = id => document.getElementById(id);
const HISTORY_LIMIT = 60;
const HISTORY_WEIGHT_LIMIT = 4_000_000;
// 文書名は固定H1であり、本文の項目配列とは分離して保持する。
const DOCUMENT_ROOT_ID = Tree.DOCUMENT_ROOT_ID;
let doc = {title: '無題', roots: []};
let selected = null;
let editingNode = false;
const KEYBOARD_POINTER = matchMedia('(hover: hover) and (pointer: fine)');
const COMPACT_VIEW = matchMedia('(max-width: 680px), (pointer: coarse) and (max-width: 950px)');
let shortcutReturnFocus = null;
let pendingAddition = null;
let editingLabel = null;
let nodeInputViewportContent = null;
let editorEvents = null;
let editingTask = null;
let inlineTarget = null;
let markdownComposing = false;
let inlineFrame = null;
let inlineRetry = null;
let inlineTouchEditor = null;
let inlineTouchButton = null;
let originalDisplayNodes = [];
let composingNode = false;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 24;
let lastTap = null;
let view = 'map';
let zoom = 1;
let mapViewState = null;
const NOTICE_DURATION_MS = 3000;
let noticeTimer = null;
let past = [], future = [];
let saved = Tree.toJson(doc);
let contentKey = saved;
let nodeCount = 0;
let selectedElement = null;
let selectedText = '';
let mdBase = '';
let imageRefs = new Map();
let imageBusy = false;
let exportBusy = false;
let exportRequest = 0;
const VISUAL_EXPORTS = new Set(['svg','png']);
const EXPORT_FORMATS = {map:['opml','png','svg','json'], markdown:['markdown','json']};
let printRequest = 0;
let printingDocument = false;
let printBusy = false;
let imagePickerTarget = null;
let tableDraft = null;
let blockDraft = null;
const PREVIEW_DELAY_MS = 180;
let markdownHeightFrame = null;
let previewTimer = null;
let previewSource = null;
let importName = '';
let importRequest = 0;
let layout = null;
let nodeMaxWidth = Tree.DEFAULT_NODE_WIDTH;
let alignedLayout = false;
let copiedBranch = null;
let nodeMenuOpen = false;
let longPress = null;
let pinch = null;
const LONG_PRESS_MS = 500;
const MAX_CLIPBOARD_LENGTH = 10_000_000;
const ALIGNED_LAYOUT_STORAGE_KEY = 'totonou:aligned-layout:'+new URL('./',location.href).pathname;
const LEGACY_MINIMAL_LAYOUT_STORAGE_KEY = 'totonou:minimal-layout:'+new URL('./',location.href).pathname;
const BRANCH_CLIPBOARD_TYPE = 'application/x-totonou-branch';
const WEB_BRANCH_CLIPBOARD_TYPE = 'web '+BRANCH_CLIPBOARD_TYPE;
const NODE_WIDTH_STORAGE_KEY = 'totonou:node-width:'+new URL('./',location.href).pathname;
const collapsedNodes = new Set();
const DRAG_THRESHOLD = 6;
const TOUCH_DRAG_THRESHOLD = 12;
const DRAG_EDGE_ZONE = 48;
const DRAG_SCROLL_SPEED = 720;
const OVERVIEW_ZOOM = .7;
const NODE_VIEW_MARGIN = 8;
let nodeDrag = null;
let focusRoot = null;
let focusMembers = null;
let viewportDrag = null;
let suppressDragClick = false;
let linkSource = null;
let linkTargets = null;
let recoveryStore = null, recoveryTimer = null;
const RECOVERY_DELAY_MS = 500;
/** @brief 現在のドキュメントを複製する。
 * @return 履歴用データ */
function snapshot() { return {doc: structuredClone(doc), selected, weight: contentKey.length}; }
/** @brief 履歴数と推定データ量を制限する。
 * @param [in,out] entries 履歴配列
 * @param [in] state 追加する状態 */
function pushHistory(entries, state) {
  entries.push(state);
  let weight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  while (entries.length > 1 && (entries.length > HISTORY_LIMIT || weight > HISTORY_WEIGHT_LIMIT)) {
    weight -= entries.shift().weight;
  }
}
/** @brief 編集前の状態を履歴に追加する。 */
function remember() {
  pushHistory(past, snapshot());
  future = [];
}
/** @brief 作業内容を変更したか判定する。
 * @return 未出力の変更の有無 */
function dirty() { return contentKey !== saved || pending(); }
/** @brief 未確定の入力があるか判定する。
 * @return 未確定の入力の有無 */
function pending() {
  return $('docTitle').value !== doc.title || (view === 'markdown' ? $('markdownText').value !== mdBase : editingLabel !== null && editingLabel.textContent !== (editingTask?.body ?? selectedText));
}
/** @brief 操作結果を表示する。
 * @param [in] message メッセージ
 * @param [in] error エラーか */
function notify(message, error = false) {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  $('message').textContent = message; $('message').hidden = !message; $('message').classList.toggle('error', error);
  if (message && !error && !linkSource) {
    noticeTimer = setTimeout(()=>notify(''),NOTICE_DURATION_MS);
  }
}
/** @brief ドキュメントとUIを同期する。
 * @param [in] redraw データ変更時に表示を再構築するか */
function render(redraw = true) {
  if (nodeDrag?.active) {
    finishNodeDrag({pointerId:nodeDrag.pointerId},true);
  }
  cancelLongPress();
  nodeMenuOpen = false;
  resetInlineTouch();
  detachNodeEditor();
  if (redraw) {
    linkSource = null;
    linkTargets = null;
  }
  const pos = Tree.find(doc.roots, selected);
  if (selected && selected !== DOCUMENT_ROOT_ID && !pos) {
    selected = null;
    editingNode = false;
  }
  $('docTitle').value = doc.title;
  selectedText = selected === DOCUMENT_ROOT_ID ? doc.title : pos?.item.text ?? '';
  $('remove').disabled = !pos;
  for (const control of document.querySelectorAll('[data-node-action]')) {
    control.hidden = view === 'markdown';
  }
  for (const tab of document.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    $(`${tab.dataset.view}Panel`).hidden = tab.dataset.view !== view;
  }
  if (redraw) {
    lastTap = null;
    Tree.pruneArrows(doc);
    contentKey = Tree.toJson(doc);
    selectedElement = null;
    if (collapsedNodes.size) {
      const valid = new Set(doc.roots.length ? [DOCUMENT_ROOT_ID] : []);
      const stack = [...doc.roots];
      while (stack.length) {
        const item = stack.pop();
        if (item.children.length) {
          valid.add(item.id);
          stack.push(...item.children);
        }
      }
      for (const id of collapsedNodes) {
        if (!valid.has(id)) {
          collapsedNodes.delete(id);
        }
      }
    }
    if (view === 'map') {
      Tree.expandAncestors(doc.roots,selected,collapsedNodes);
      renderMap();
    }
    if (view === 'markdown') {
      const compact = MarkdownEdit.compactImages(Tree.toMarkdown(doc), new Map(), Tree.imageInfo);
      imageRefs = compact.refs;
      mdBase = compact.source; $('markdownText').value = mdBase; $('mdStatus').textContent = '';
      previewSource = null;
    }
    nodeCount = 0;
    const stack = [...doc.roots];
    while (stack.length) {
      const item = stack.pop(); nodeCount++; stack.push(...item.children);
    }
  } else {
    selectedElement?.classList.remove('selected');
    selectedElement = selected ? $('mapWorld').querySelector('[data-node-id="' + selected + '"]') : null;
    selectedElement?.classList.add('selected');
  }
  syncContext(redraw);
  syncShortcutHelp();
  syncMarkdownPreview();
  refreshStatus();
}
/** @brief 保存状態と項目数を表示する。 */
function refreshStatus() {
  if (editingLabel && !composingNode) {
    ensureEditorTrailingLine(editingLabel);
  }
  resizeNodeEditor();
  if (editingNode) { syncEditingWell(); }
  $('count').textContent = `${nodeCount} 項目`;
  const changed = dirty();
  $('status').textContent = changed ? '未保存' : '変更なし';
  $('undo').disabled = !past.length && !pending();
  $('redo').disabled = !future.length;
  scheduleRecovery();
}
/** @brief 編集中の本文が空欄か判定する。
 * @param [in] label 編集中の本文
 * @retval true 未入力
 * @retval false 入力あり */
function emptyNodeInput(label) {
  return !label.trim();
}
/** @brief 入力本文に元のチェック書式を復元する。
 * @param [in] body 編集中の本文
 * @param [in] task 編集開始時のチェック情報、またはnull
 * @return 保存用のノード文字列 */
function nodeEditText(body, task) {
  const text = body.includes('\n') ? body.split('\n').map(line=>line.trim()).join('\n').trim() : body.trim();
  return task && text ? task.prefix + text : text;
}
/** @brief 未確定の新規ノードを取り消し、追加前の状態と履歴を維持する。 */
function discardAddition() {
  if (!pendingAddition) return;
  doc = pendingAddition.doc;
  selected = pendingAddition.selected;
  pendingAddition = null;
  editingNode = false;
  notify('');
  render();
}
/** @brief テキスト編集中の内容を確定する。
 * @return 反映できたか */
function flush() {
  if (composingNode) return false;
  let title;
  try {
    const titleDraft = selected === DOCUMENT_ROOT_ID && editingLabel && editingLabel.textContent !== selectedText ? editingLabel.textContent : $('docTitle').value;
    title = Tree.validateTitle(titleDraft);
  } catch (err) {
    notify(err.message, true);
    if (selected === DOCUMENT_ROOT_ID && editingLabel) {
      editingLabel.focus({preventScroll:true});
    }
    return false;
  }
  const pos = Tree.find(doc.roots, selected);
  let label = editingLabel ? nodeEditText(editingLabel.textContent, editingTask) : selectedText;
  let removeEmpty = false;
  if (view !== 'markdown' && pos && editingLabel && emptyNodeInput(label)) {
    if (pendingAddition) {
      discardAddition();
      if (title !== doc.title) {
        $('docTitle').value = title;
        return flush();
      }
      return true;
    }
    // 入力済みの子孫や注釈は消さず、ノードの名前を元に戻す。
    removeEmpty = pos.item.children.length === 0 && !pos.item.note;
    if (!removeEmpty) {
      label = pos.item.text;
    }
    notify('');
  }
  if (view !== 'markdown' && pos && !removeEmpty) {
    try { Tree.normalize([{text: label, children: [], format:pos.item.format, ...(pos.item.block ? {block:true} : {})}], false); }
    catch (err) {
      notify(err.message, true);
      if (editingNode) {
        editingLabel?.focus({preventScroll:true});
      }
      return false;
    }
  }
  let roots = null;
  let markdownSource, markdownNote, markdownArrows;
  if (view === 'markdown' && $('markdownText').value !== mdBase) {
    try {
      const source = MarkdownEdit.expandImages($('markdownText').value, imageRefs);
      const firstBreak = source.indexOf('\n');
      const firstLine = firstBreak < 0 ? source : source.slice(0, firstBreak);
      const body = firstBreak < 0 ? '' : source.slice(firstBreak + 1);
      const parsed = Tree.parse(source, 'markdown', doc.title+'.md');
      if (parsed.title !== doc.title) {
        title = parsed.title;
      }
      markdownNote = parsed.note;
      const annotated = Tree.hasNotes(doc);
      const previousSource = annotated ? Tree.toMarkdown(doc) : '';
      const titleOnly = annotated
        ? firstLine === Tree.toMarkdown({...doc,title:parsed.title}).split('\n',1)[0] && body === previousSource.slice(previousSource.indexOf('\n')+1) && parsed.note === doc.note
        : !Tree.hasNotes(parsed) && firstLine.startsWith('# ') && (firstLine.slice(2).trim() || '無題') === parsed.title && body === (doc.markdownSource ?? Tree.toText(doc.roots, true));
      if (titleOnly) {
        roots = structuredClone(doc.roots);
        Tree.reconcileLinks(doc.roots, roots, doc.title, title);
        markdownSource = Tree.rootsKey(roots) === Tree.rootsKey(doc.roots) ? doc.markdownSource : undefined;
      } else {
        if (parsed.warning) throw Error(parsed.warning+' リンクを確認してください。');
        roots = parsed.roots;
        markdownSource = parsed.markdownSource;
        if (title !== parsed.title) {
          const previous = structuredClone(roots);
          Tree.reconcileLinks(previous, roots, parsed.title, title);
          if (Tree.rootsKey(previous) !== Tree.rootsKey(roots)) {
            markdownSource = undefined;
          }
        }
      }
      Tree.normalize(roots,false);
      Tree.validateHeadings(roots);
      const mapped = Tree.remapArrows(doc,roots);
      if (mapped.lost && !confirm(mapped.lost+'件の矢印の接続先を特定できません。該当する矢印を解除して反映しますか？')) return false;
      markdownArrows = mapped.links;
    }
    catch (err) { notify(err.message, true); return false; }
  }
  let renamedRoots = null;
  if (view !== 'markdown' && pos && (removeEmpty || label !== pos.item.text)) {
    try {
      renamedRoots = structuredClone(doc.roots);
      const target = Tree.find(renamedRoots, selected);
      if (removeEmpty) {
        target.siblings.splice(target.index, 1);
      } else {
        target.item.text = label;
      }
      Tree.reconcileLinks(doc.roots, renamedRoots, doc.title, title);
      Tree.normalize(renamedRoots,false);
      Tree.validateHeadings(renamedRoots);
    } catch (error) {
      if (!removeEmpty) {
        notify(error.message,true); editingLabel?.focus({preventScroll:true}); return false;
      }
      // 削除すると既存のリンク・階層が不正になる場合は元のノードを保持する。
      renamedRoots = null;
      removeEmpty = false;
    }
  }
  if (title !== doc.title && !roots && !renamedRoots) {
    try {
      const changed = structuredClone(doc.roots);
      Tree.reconcileLinks(doc.roots, changed, doc.title, title);
      Tree.normalize(changed, false);
      if (Tree.rootsKey(changed) !== Tree.rootsKey(doc.roots)) {
        renamedRoots = changed;
      }
    } catch (error) {
      notify(error.message, true);
      return false;
    }
  }
  if (title !== doc.title || roots || renamedRoots || pendingAddition) {
    if (pendingAddition) {
      pushHistory(past, pendingAddition);
      pendingAddition = null;
      future = [];
    } else {
      remember();
    }
    doc.title = title;
    if (roots) {
      doc.roots = roots;
      doc.crossLinks = markdownArrows;
      if (markdownNote) {
        doc.note = markdownNote;
      } else {
        delete doc.note;
      }
      if (markdownSource === undefined) {
        delete doc.markdownSource;
      } else {
        doc.markdownSource = markdownSource;
      }
      selected = null; editingNode = false;
    }
    if (renamedRoots) {
      doc.roots = renamedRoots;
      if (removeEmpty) {
        selected = (pos.siblings[pos.index + 1] ?? pos.siblings[pos.index - 1] ?? pos.parent)?.id ?? DOCUMENT_ROOT_ID;
      }
      delete doc.markdownSource;
    }
    editingNode = false;
    render();
  } else if (editingNode) {
    editingNode = false;
    syncContext();
    refreshStatus();
  }
  return true;
}
/** @brief 編集後の階層を検証する。
 * @param [in] action 変更操作
 * @param [in] provisional 新規ノードの入力確定まで履歴を保留するか
 * @param [in] reconcile 操作後にリンクを照合するか（操作自体で照合済みならfalse）
 * @retval true 変更成功
 * @retval false 変更なし、または失敗 */
function edit(action, provisional = false, reconcile = true) {
  if (!flush()) return false;
  const previous = snapshot();
  try {
    if (action(Tree.find(doc.roots, selected)) === false) return false;
    if (reconcile) {
      Tree.normalize(doc.roots, false);
      Tree.reconcileLinks(previous.doc.roots, doc.roots, previous.doc.title, doc.title);
    }
    Tree.normalize(doc.roots,false);
    Tree.validateHeadings(doc.roots);
    Tree.pruneArrows(doc);
    delete doc.markdownSource;
  } catch (err) {
    doc = previous.doc; selected = previous.selected; notify(err.message, true); render(); return false;
  }
  if (provisional) {
    pendingAddition = previous;
  } else {
    pushHistory(past, previous); future = [];
  }
  notify(''); render(); return true;
}
/** @brief 項目を選択する。
 * @param [in] id 項目ID
 * @retval true 選択成功
 * @retval false 未確定の入力が不正 */
function selectNode(id) {
  if (selected === id) return true;
  if (!flush()) return false;
  editingNode = false; selected = id;
  render(Tree.expandAncestors(doc.roots,id,collapsedNodes));
  return true;
}
/** @brief 項目に選択・ダブルクリック・ダブルタップ・キー操作を設定する。
 * @param [in,out] element 操作対象のノード
 * @param [in] id 項目ID */
function bindNodeInteraction(element, id) {
  element.tabIndex = 0;
  element.setAttribute('role', 'button');
  let pointerType = '';
  element.addEventListener('pointerdown', event => {
    pointerType = event.pointerType;
    startNodeDrag(event, id);
    if ((event.pointerType === 'touch' || event.pointerType === 'pen') && event.isPrimary !== false && !editingNode && !linkSource && !pinch && !event.target.closest('input,button')) {
      cancelLongPress();
      const press = {id,pointerId:event.pointerId,x:event.clientX,y:event.clientY};
      press.timer = setTimeout(() => {
        if (longPress !== press || nodeDrag?.active || pinch) return;
        longPress = null;
        if (nodeDrag) { finishNodeDrag({pointerId:nodeDrag.pointerId},true); }
        lastTap = null; suppressDragClick = true;
        openNodeMenu(id);
      },LONG_PRESS_MS);
      longPress = press;
    }
  });
  element.addEventListener('contextmenu',event => {
    if (editingNode || linkSource || nodeDrag?.active || pinch || event.target.closest('input,button')) return;
    event.preventDefault(); event.stopPropagation();
    cancelLongPress();
    if (nodeDrag) { finishNodeDrag({pointerId:nodeDrag.pointerId},true); }
    if (pointerType==='touch' || pointerType==='pen') { suppressDragClick=true; lastTap=null; }
    openNodeMenu(id);
  });
  element.onclick = event => {
    if (linkSource) {
      finishCrossLink(id); return;
    }
    if (editingLabel === element) return;
    const type = event.detail === 0 ? '' : pointerType || event.pointerType;
    pointerType = '';
    if (!selectNode(id)) return;
    if (type !== 'touch' && type !== 'pen') {
      focusSelectedNode();
      lastTap = null;
      return;
    }
    const tap = {id, time: event.timeStamp, x: event.clientX, y: event.clientY};
    if (lastTap && lastTap.id === id && tap.time >= lastTap.time && tap.time - lastTap.time <= DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) <= DOUBLE_TAP_DISTANCE) {
      lastTap = null;
      if (!editingNode) { beginNodeEdit(); }
    } else {
      lastTap = tap;
    }
  };
  element.ondblclick = () => {
    if (linkSource) return;
    lastTap = null;
    if (selectNode(id) && !editingNode) { beginNodeEdit(); }
  };
  element.addEventListener('keydown', event => {
    if (editingLabel === element) {
      handleNodeKey(event);
      return;
    }
    if (event.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
      if (selected !== id || linkSource || nodeDrag || view !== 'map') return;
      event.preventDefault();
      if (!event.repeat && edit(()=>Tree.moveByArrow(doc.roots,id,event.key))) {
        revealSelectedNode();
      }
      return;
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); openNodeMenu(id,true); return;
    }
    if (event.ctrlKey || event.metaKey) return;
    if (linkSource && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault(); finishCrossLink(id); return;
    }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && !event.shiftKey) {
      if (event.altKey && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (!selectNode(id)) return;
      if (event.altKey) {
        if (!event.repeat) {
          moveSibling(event.key === 'ArrowUp' ? -1 : 1);
        }
      } else {
        navigateNode(event.key);
      }
      return;
    }
    if (event.altKey || event.repeat) return;
    if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      if (id === DOCUMENT_ROOT_ID) return;
      if (selectNode(id)) {
        add(true, true);
      }
      return;
    }
    if (event.shiftKey) return;
    if (event.key === 'F2') {
      event.preventDefault();
      if (selectNode(id) && !editingNode) { beginNodeEdit(); }
    } else if (selected === id && (event.key === 'Tab' || event.key === 'Enter')) {
      event.preventDefault();
      if (id === DOCUMENT_ROOT_ID && event.key === 'Enter') {
        beginNodeEdit();
      } else {
        add(event.key === 'Enter');
      }
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault(); selectNode(id);
    }
  });
}
/** @brief 矢印キーで親・子・同じ列の上下の項目へ移動する。
 * @param [in] key 矢印キー */
function navigateNode(key) {
  const pos = Tree.find(doc.roots, selected);
  if (!layout) return;
  if (selected === DOCUMENT_ROOT_ID) {
    if (key === 'ArrowRight' && doc.roots.length && selectNode(doc.roots[0].id)) {
      revealSelectedNode();
    }
    return;
  }
  if (!pos) return;
  let id = null;
  if (key === 'ArrowLeft') {
    id = pos.parent?.id ?? DOCUMENT_ROOT_ID;
  } else if (key === 'ArrowRight') {
    id = pos.item.children[0]?.id;
  } else {
    const current = layout.nodes.find(node => node.id === selected);
    if (!current) return;
    const direction = key === 'ArrowUp' ? -1 : 1;
    const center = current.y + current.h / 2;
    let distance = Infinity;
    for (const node of layout.nodes) {
      if (!node.id || node.depth !== current.depth) continue;
      const delta = direction * (node.y + node.h / 2 - center);
      if (delta > 0 && delta < distance) {
        distance = delta; id = node.id;
      }
    }
  }
  if (id && selectNode(id)) {
    revealSelectedNode();
  }
}
/** @brief 選択した部分木を同じ親の中で上下に移動する。
 * @param [in] direction -1は上、1は下 */
function moveSibling(direction) {
  if (edit(pos => {
    if (!pos) return false;
    const target = pos.siblings[pos.index + direction];
    return target ? Tree.move(doc.roots, pos.item.id, target.id, direction < 0 ? 'before' : 'after') : false;
  })) {
    revealSelectedNode();
  }
}
/** @brief 選択項目を表示範囲に入れ、フォーカスを戻す。 */
function revealSelectedNode() {
  ensureNodeVisible();
  focusSelectedNode();
  positionContext();
}
/** @brief マップの実際に見える範囲を求める。
 * @return ビューポートと画面の共通領域 */
function visibleMapBounds() {
  const viewport = $('viewport'), rect = viewport.getBoundingClientRect(), visual = window.visualViewport;
  const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0;
  return {
    left:Math.max(rect.left+viewport.clientLeft,left),
    top:Math.max(rect.top+viewport.clientTop,top),
    right:Math.min(rect.left+viewport.clientLeft+viewport.clientWidth,left+(visual?.width ?? innerWidth)),
    bottom:Math.min(rect.top+viewport.clientTop+viewport.clientHeight,top+(visual?.height ?? innerHeight))
  };
}
/** @brief 対象を可視範囲へ収めるために必要な最小の移動量を求める。
 * @param [in] start 対象の始点
 * @param [in] end 対象の終点
 * @param [in] min 可視範囲の始点
 * @param [in] max 可視範囲の終点
 * @return スクロール量 */
function nearestScrollDelta(start,end,min,max) {
  if (max<=min) return 0;
  if (end-start>max-min && start<=min && end>=max) return 0;
  if (start<min) return start-min;
  if (end>max) return Math.min(end-max,Math.max(0,start-min));
  return 0;
}
/** @brief 選択・編集中のノードを必要な分だけキャンバス内で追従する。 */
function ensureNodeVisible() {
  if (view!=='map' || !selectedElement || nodeDrag?.active || pinch) return;
  const bounds = visibleMapBounds(), viewport = $('viewport'), bar = $('contextPanel');
  let rect = selectedElement.getBoundingClientRect();
  if (editingLabel && !bar.hidden && !wideNodePanel()) {
    const barRect = bar.getBoundingClientRect();
    if (barRect.right>bounds.left && barRect.left<bounds.right && barRect.bottom>bounds.top) {
      bounds.bottom = Math.min(bounds.bottom,barRect.top);
    }
  }
  if (bounds.right-bounds.left<=2*NODE_VIEW_MARGIN || bounds.bottom-bounds.top<=2*NODE_VIEW_MARGIN) return;
  if (editingLabel && (rect.left<bounds.left+NODE_VIEW_MARGIN || rect.right>bounds.right-NODE_VIEW_MARGIN || rect.top<bounds.top+NODE_VIEW_MARGIN || rect.bottom>bounds.bottom-NODE_VIEW_MARGIN)) {
    const selection = window.getSelection();
    if (selection?.focusNode && editingLabel.contains(selection.focusNode)) {
      const caret = document.createRange();
      caret.setStart(selection.focusNode,selection.focusOffset);
      caret.collapse(true);
      const caretRect = caret.getBoundingClientRect();
      if (caretRect.height || caretRect.width) {
        rect = caretRect;
      }
    }
  }
  viewport.scrollLeft += nearestScrollDelta(rect.left,rect.right,bounds.left+NODE_VIEW_MARGIN,bounds.right-NODE_VIEW_MARGIN);
  viewport.scrollTop += nearestScrollDelta(rect.top,rect.bottom,bounds.top+NODE_VIEW_MARGIN,bounds.bottom-NODE_VIEW_MARGIN);
}
/** @brief ドラッグ開始時に選択済みの本文ノードだけを移動対象とする。
 * @param [in] event ポインターイベント
 * @param [in] id 移動する項目 */
function startNodeDrag(event, id) {
  if (view !== 'map' || editingNode || linkSource || pinch || !id || selected !== id || id === DOCUMENT_ROOT_ID || event.button !== 0 || event.isPrimary === false || nodeDrag || viewportDrag) return;
  nodeDrag = {id, pointerId:event.pointerId, x:event.clientX, y:event.clientY, threshold:event.pointerType==='mouse' ? DRAG_THRESHOLD : TOUCH_DRAG_THRESHOLD, active:false, target:null, position:null, element:null};
}
/** @brief ドラッグの移動先を表示する。
 * @param [in] event ポインターイベント */
function updateNodeDrag(event) {
  const drag = nodeDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < drag.threshold) return;
    if (!flush()) {
      nodeDrag = null;
      return;
    }
    drag.active = true;
    cancelLongPress();
    closeNodeMenu();
    lastTap = null;
    document.body.classList.add('node-dragging');
    const source = $('mapWorld').querySelector('[data-node-id="' + drag.id + '"]');
    source?.classList.add('drag-source');
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'drag-ghost';
    drag.ghost.setAttribute('aria-hidden','true');
    drag.ghost.textContent = Tree.find(doc.roots,drag.id)?.item.text ?? source?.title ?? '';
    const size = source?.getBoundingClientRect();
    drag.ghost.style.width = Math.max(64,Math.min(240,size?.width ?? 120))+'px';
    drag.preview = document.createElement('div');
    drag.preview.className = 'drag-preview';
    drag.preview.setAttribute('aria-hidden','true');
    drag.preview.hidden = true;
    document.body.append(drag.ghost,drag.preview);
    drag.frame = requestAnimationFrame(scrollNodeDrag);
  }
  event.preventDefault();
  drag.clientX = event.clientX; drag.clientY = event.clientY;
  // 最初の表示は即時、連続移動の再判定は描画フレームに集約する。
  if (!drag.hasFeedback) {
    drag.hasFeedback = true;
    updateDragFeedback(drag);
  } else {
    drag.feedbackDirty = true;
  }
}
/** @brief ドラッグ位置の表示と移動先判定を更新する。
 * @param [in,out] drag ドラッグ状態 */
function updateDragFeedback(drag) {
  const bounds = visibleMapBounds();
  const x = drag.clientX, y = drag.clientY;
  const ghost = drag.ghost;
  ghost.style.left = Math.max(bounds.left,Math.min(bounds.right-ghost.offsetWidth,x+14))+'px';
  ghost.style.top = Math.max(bounds.top,Math.min(bounds.bottom-ghost.offsetHeight,y+14))+'px';
  const element = document.elementFromPoint(x,y)?.closest('[data-node-id]');
  const id = element?.dataset.nodeId;
  let position = null;
  if (id === DOCUMENT_ROOT_ID) {
    position = 'child';
  } else if (id) {
    const rect = element.getBoundingClientRect();
    position = dragDropPosition(y,rect.top,rect.height,drag.target===id ? drag.position : null);
  }
  if (drag.target !== id || drag.position !== position) {
    drag.element?.classList.remove('drop-before', 'drop-after', 'drop-child');
    drag.target = id; drag.position = position; drag.element = null;
    const targetId = id === DOCUMENT_ROOT_ID ? doc.roots.at(-1)?.id : id;
    const targetPosition = id === DOCUMENT_ROOT_ID ? 'after' : position;
    if (targetId && Tree.movePlan(doc.roots, drag.id, targetId, targetPosition)) {
      drag.element = element;
      element.classList.add('drop-' + position);
    }
  }
  positionDragPreview(drag,bounds);
}
/** @brief ドロップ区分を境界付近の微小な移動で振動しないように判定する。
 * @param [in] y ポインターY座標
 * @param [in] top 対象の上端
 * @param [in] height 対象の高さ
 * @param [in] previous 直前の区分
 * @return before/after/child */
function dragDropPosition(y,top,height,previous) {
  const fraction = (y-top)/Math.max(1,height);
  if (fraction < (previous==='before' ? .32 : .22)) return 'before';
  if (fraction > (previous==='after' ? .68 : .78)) return 'after';
  return 'child';
}
/** @brief 接続先または兄弟間の挿入位置を点線で予告する。
 * @param [in,out] drag ドラッグ状態
 * @param [in] bounds 可視範囲 */
function positionDragPreview(drag,bounds) {
  const preview = drag.preview;
  preview.hidden = !drag.element;
  if (!drag.element) return;
  const rect = drag.element.getBoundingClientRect();
  const child = drag.position==='child';
  const width = child ? Math.min(96,Math.max(24,drag.ghost.offsetWidth*.65)) : rect.width;
  const height = child ? Math.min(36,Math.max(16,rect.height*.7)) : 4;
  const left = child ? rect.right+12 : rect.left;
  const top = child ? rect.top+(rect.height-height)/2 : drag.position==='before' ? rect.top-6 : rect.bottom+2;
  const right = Math.min(left+width,bounds.right), bottom = Math.min(top+height,bounds.bottom);
  const x = Math.max(left,bounds.left), y = Math.max(top,bounds.top);
  preview.hidden = right<=x || bottom<=y;
  preview.classList.toggle('child-preview',child);
  Object.assign(preview.style,{left:x+'px',top:y+'px',width:Math.max(0,right-x)+'px',height:Math.max(0,bottom-y)+'px'});
}
/** @brief 端に近いほど速くなるスクロール速度を算出する。
 * @param [in] value ポインター座標
 * @param [in] min 可視範囲の始点
 * @param [in] max 可視範囲の終点
 * @return 毎秒のスクロール量 */
function dragEdgeVelocity(value,min,max) {
  const zone = Math.min(DRAG_EDGE_ZONE,(max-min)/3);
  if (zone<=0 || value<min-16 || value>max+16) return 0;
  if (value<min+zone) return -DRAG_SCROLL_SPEED*Math.min(1,(min+zone-value)/zone);
  if (value>max-zone) return DRAG_SCROLL_SPEED*Math.min(1,(value-max+zone)/zone);
  return 0;
}
/** @brief ドラッグ中は画面端でキャンバスを自動スクロールし、移動先を再判定する。
 * @param [in] time フレーム時刻 */
function scrollNodeDrag(time) {
  const drag = nodeDrag;
  if (!drag?.active) return;
  const viewport = $('viewport'), bounds = visibleMapBounds();
  const elapsed = Math.min(.032,Math.max(0,(time-(drag.frameTime ?? time))/1000));
  drag.frameTime = time;
  if (drag.clientX>=bounds.left-16 && drag.clientX<=bounds.right+16 && drag.clientY>=bounds.top-16 && drag.clientY<=bounds.bottom+16) {
    const beforeX = viewport.scrollLeft, beforeY = viewport.scrollTop;
    viewport.scrollLeft += dragEdgeVelocity(drag.clientX,bounds.left,bounds.right)*elapsed;
    viewport.scrollTop += dragEdgeVelocity(drag.clientY,bounds.top,bounds.bottom)*elapsed;
    if (viewport.scrollLeft!==beforeX || viewport.scrollTop!==beforeY) {
      drag.feedbackDirty = true;
    }
  }
  if (drag.feedbackDirty) {
    drag.feedbackDirty = false;
    updateDragFeedback(drag);
  }
  drag.frame = requestAnimationFrame(scrollNodeDrag);
}
/** @brief ドラッグを終了し、有効な移動先に部分木を挿入する。
 * @param [in] event ポインターイベント
 * @param [in] cancelled キャンセルか */
function finishNodeDrag(event, cancelled = false) {
  const drag = nodeDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (drag.active && !cancelled && drag.feedbackDirty) {
    updateDragFeedback(drag);
  }
  nodeDrag = null;
  if (!drag.active) return;
  cancelAnimationFrame(drag.frame);
  drag.ghost?.remove();
  drag.preview?.remove();
  suppressDragClick = true;
  drag.element?.classList.remove('drop-before', 'drop-after', 'drop-child');
  $('mapWorld').querySelector('[data-node-id="' + drag.id + '"]')?.classList.remove('drag-source');
  document.body.classList.remove('node-dragging');
  if (!cancelled && drag.element && edit(() => {
    const targetId = drag.target === DOCUMENT_ROOT_ID ? doc.roots.at(-1)?.id : drag.target;
    const targetPosition = drag.target === DOCUMENT_ROOT_ID ? 'after' : drag.position;
    if (!Tree.move(doc.roots, drag.id, targetId, targetPosition)) return false;
    selected = drag.id;
  })) {
    revealSelectedNode();
  } else {
    positionContext();
  }
}
/** @brief マウスで余白または未選択ノードをつかみ、表示範囲を移動する準備をする。
 * @param [in] event ポインターイベント */
function startViewportDrag(event) {
  if (view !== 'map' || pinch || event.pointerType !== 'mouse' || event.button !== 0 || event.isPrimary === false || nodeDrag || viewportDrag || event.target.closest('.inline-node-editor, input, button, textarea, select')) return;
  const viewport = $('viewport'), rect = viewport.getBoundingClientRect();
  const x = event.clientX - rect.left - viewport.clientLeft, y = event.clientY - rect.top - viewport.clientTop;
  if (x < 0 || y < 0 || x >= viewport.clientWidth || y >= viewport.clientHeight) return;
  viewportDrag = {pointerId:event.pointerId, x:event.clientX, y:event.clientY, active:false};
  event.preventDefault();
}
/** @brief ポインターの移動量に合わせて表示範囲をスクロールする。
 * @param [in] event ポインターイベント */
function updateViewportDrag(event) {
  const drag = viewportDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!(event.buttons & 1)) {
    finishViewportDrag(event);
    return;
  }
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    drag.active = true;
    lastTap = null;
    $('viewport').classList.add('viewport-dragging');
  }
  event.preventDefault();
  const viewport = $('viewport');
  viewport.scrollLeft -= dx;
  viewport.scrollTop -= dy;
  drag.x = event.clientX;
  drag.y = event.clientY;
}
/** @brief 余白のドラッグを終了し、クリックによる選択解除を防ぐ。
 * @param [in] event ポインターイベント */
function finishViewportDrag(event) {
  if (!viewportDrag || viewportDrag.pointerId !== event.pointerId) return;
  if (viewportDrag.active) {
    suppressDragClick = true;
    $('viewport').classList.remove('viewport-dragging');
  }
  viewportDrag = null;
}
$('viewport').addEventListener('pointerdown', startViewportDrag);
document.addEventListener('pointermove', updateViewportDrag, {passive:false});
document.addEventListener('pointerup', finishViewportDrag);
document.addEventListener('pointercancel', finishViewportDrag);
document.addEventListener('pointerdown', () => { suppressDragClick = false; }, true);
document.addEventListener('pointermove', updateNodeDrag, {passive:false});
document.addEventListener('pointerup', event => {
  if (nodeDrag?.active) {
    updateNodeDrag(event);
  }
  finishNodeDrag(event);
});
document.addEventListener('pointercancel', event => finishNodeDrag(event, true));
window.addEventListener('blur', () => {
  if (nodeDrag) {
    finishNodeDrag({pointerId:nodeDrag.pointerId}, true);
  }
  if (viewportDrag) {
    finishViewportDrag({pointerId:viewportDrag.pointerId});
  }
});
document.addEventListener('click', event => {
  if (!suppressDragClick) return;
  suppressDragClick = false;
  event.preventDefault(); event.stopImmediatePropagation();
}, true);
/** @brief マップの倍率を反映する。 */
function applyZoom() {
  if (!layout) return;
  $('mapSizer').style.width = `${layout.width * zoom}px`; $('mapSizer').style.height = `${layout.height * zoom}px`;
  $('mapWorld').style.transform = `scale(${zoom})`;
  const label = `${Math.round(zoom * 100)}%`;
  if ($('zoomValue').textContent !== label) {
    $('zoomValue').textContent = label;
  }
  $('mapWorld').classList.toggle('overview',zoom<OVERVIEW_ZOOM);
  if (view==='map') {
    scheduleRecovery();
  }
}
/** @brief 指定したマップ座標を画面上の位置に維持して拡大縮小する。
 * @param [in] value 新しい倍率
 * @param [in] x 画面X座標
 * @param [in] y 画面Y座標
 * @param [in] anchor マップ座標、または省略時は現在の指位置 */
function zoomAt(value,x,y,anchor = null) {
  if (!layout) return;
  const world = $('mapWorld'), viewport = $('viewport'), before = world.getBoundingClientRect();
  const point = anchor ?? {x:(x-before.left)/zoom,y:(y-before.top)/zoom};
  zoom = Math.max(.05,Math.min(2,value)); applyZoom();
  const after = world.getBoundingClientRect();
  viewport.scrollLeft += after.left+point.x*zoom-x;
  viewport.scrollTop += after.top+point.y*zoom-y;
  positionContext();
}
/** @brief ピンチの中心と指間距離を求める。
 * @param [in] touches タッチ点
 * @return 中心と距離 */
function pinchPoint(touches) {
  const a=touches[0], b=touches[1];
  return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
}
$('viewport').addEventListener('touchstart',event => {
  if (event.touches.length!==2 || editingNode || !layout) return;
  event.preventDefault(); cancelLongPress(); closeNodeMenu();
  if (nodeDrag) { finishNodeDrag({pointerId:nodeDrag.pointerId},true); }
  if (viewportDrag) { finishViewportDrag({pointerId:viewportDrag.pointerId}); }
  const p=pinchPoint(event.touches), rect=$('mapWorld').getBoundingClientRect();
  pinch={zoom,distance:Math.max(1,p.distance),anchor:{x:(p.x-rect.left)/zoom,y:(p.y-rect.top)/zoom}};
  lastTap=null; suppressDragClick=true;
},{passive:false,capture:true});
$('viewport').addEventListener('touchmove',event => {
  if (!pinch) return;
  event.preventDefault();
  if (event.touches.length===2) {
    const p=pinchPoint(event.touches);
    zoomAt(pinch.zoom*p.distance/pinch.distance,p.x,p.y,pinch.anchor);
  }
},{passive:false,capture:true});
for (const type of ['touchend','touchcancel']) {
  $('viewport').addEventListener(type,event => {
    if (!pinch) return;
    if (event.touches.length===0 || type==='touchcancel') { pinch=null; }
    suppressDragClick=true;
  },true);
}
$('viewport').addEventListener('wheel',event => {
  if (!event.ctrlKey || editingNode) return;
  event.preventDefault(); closeNodeMenu();
  zoomAt(zoom*Math.exp(-event.deltaY*.005),event.clientX,event.clientY);
},{passive:false});
/** @brief 選択ノードまたはビューポートの中心を維持して倍率を変える。
 * @param [in] factor 倍率の比 */
function stepZoom(factor) {
  const rect=(selectedElement??$('viewport')).getBoundingClientRect();
  zoomAt(zoom*factor,rect.left+rect.width/2,rect.top+rect.height/2);
  if (editingNode) {
    positionNodeEditPanel();
  } else if (selectedElement) {
    ensureNodeVisible();
  }
}
const nodeWidthCache = new Map();
let nodeMeasureContext = null;
document.fonts?.addEventListener('loadingdone',()=>nodeWidthCache.clear());
/** @brief ブラウザと同じフォントで文字幅を計測する関数を生成する。
 * @return 文字幅の計測関数 */
function createNodeMeasurer() {
  nodeMeasureContext ??= document.createElement('canvas').getContext('2d');
  const context = nodeMeasureContext;
  if (!context) return Tree.estimateRunWidth;
  const style = getComputedStyle(document.documentElement);
  const font = style.fontFamily;
  const mono = style.getPropertyValue('--font-mono').trim();
  return (run,root) => {
    if (run.kind === 'task') return 26;
    const weight = root || run.kind === 'bold' || run.kind === 'boldItalic' ? 700 : 400;
    const italic = run.kind === 'italic' || run.kind === 'boldItalic';
    const family = run.kind === 'code' ? mono : font;
    const key = (italic ? 'italic ' : '')+weight+' 14px '+family;
    const text = run.text.replace(/\t/g,'        ');
    const cacheKey = key+'\n'+text;
    if (nodeWidthCache.has(cacheKey)) return nodeWidthCache.get(cacheKey);
    context.font = key;
    const width = context.measureText(text).width;
    if (text.length <= 256) {
      if (nodeWidthCache.size >= 12000) {
        nodeWidthCache.clear();
      }
      nodeWidthCache.set(cacheKey,width);
    }
    return width;
  };
}
/** @brief 文書全体または折りたたみ表示の配置を同じ幅設定で計算する。
 * @param [in] collapsed 折りたたむ項目の集合
 * @param [in] editorSize 編集中の表示サイズ（任意）
 * @return マップ配置 */
function layoutDocument(collapsed = null, editorSize = null) {
  return Tree.layout(doc,collapsed,nodeMaxWidth,createNodeMeasurer(),editorSize,!effectiveAlignedLayout());
}
/** @brief 表示設定を復元する。文書や履歴には含めない。 */
function initializeNodeWidth() {
  const control = $('nodeMaxWidth');
  try {
    if (!new URLSearchParams(location.search).has('no-recovery')) {
      nodeMaxWidth = Tree.normalizeNodeWidth(Number(localStorage.getItem(NODE_WIDTH_STORAGE_KEY)));
    }
  } catch {
    nodeMaxWidth = Tree.DEFAULT_NODE_WIDTH;
  }
  for (const width of Tree.NODE_WIDTH_OPTIONS) {
    const option = document.createElement('option');
    option.value = String(width);
    option.textContent = width+' px';
    control.append(option);
  }
  control.value = String(nodeMaxWidth);
  control.onchange = () => {
    if (!flush()) {
      control.value = String(nodeMaxWidth);
      return;
    }
    nodeMaxWidth = Tree.normalizeNodeWidth(Number(control.value));
    try {
      if (!new URLSearchParams(location.search).has('no-recovery')) {
        localStorage.setItem(NODE_WIDTH_STORAGE_KEY,String(nodeMaxWidth));
      }
    } catch {
      notify('最大幅の設定を端末に保存できませんでした。現在の画面では利用できます。',true);
    }
    render();
    selectedElement?.scrollIntoView({block:'nearest',inline:'nearest'});
    positionContext();
  };
}
/** @brief コンパクト画面では端末設定を変更せず標準表示を強制する。
 * @retval true 等間隔表示
 * @retval false 標準表示 */
function effectiveAlignedLayout() {
  return !COMPACT_VIEW.matches && alignedLayout;
}
/** @brief 画面幅の変化に合わせて文書・入力状態を維持しながら配置を切り替える。 */
function syncCompactLayout() {
  const control = $('alignedLayout');
  control.setAttribute('aria-pressed',String(effectiveAlignedLayout()));
  control.disabled = COMPACT_VIEW.matches;
  control.hidden = COMPACT_VIEW.matches;
  if (view !== 'map' || !layout) return;
  const viewport = $('viewport');
  const anchor = selectedElement ?? $('mapWorld').querySelector('[data-node-id]');
  const before = anchor?.getBoundingClientRect();
  let next = layoutDocument(collapsedNodes);
  if (editingLabel && editorBaseLayout) {
    const current = layout.nodes.find(node => (node.id ?? DOCUMENT_ROOT_ID) === selected);
    editorBaseLayout = next;
    editorBaseNodes = new Map(next.nodes.map(node => [node.id ?? DOCUMENT_ROOT_ID,node]));
    if (current) {
      next = layoutDocument(collapsedNodes,{id:selected,w:current.w,h:current.h,baseNodes:editorBaseNodes});
    }
  }
  applyMapGeometry(next);
  if (before && anchor) {
    const after = anchor.getBoundingClientRect();
    viewport.scrollLeft += after.left-before.left;
    viewport.scrollTop += after.top-before.top;
  }
  positionContext();
  positionNodeEditPanel();
}
/** @brief 新設定を優先し、旧設定の明示的な選択は反転して引き継ぐ。
 * @param [in] storage 端末の設定保存先
 * @retval true 等間隔表示
 * @retval false 標準表示 */
function readAlignedLayout(storage) {
  const preference = storage.getItem(ALIGNED_LAYOUT_STORAGE_KEY);
  if (preference === 'true' || preference === 'false') return preference === 'true';
  return storage.getItem(LEGACY_MINIMAL_LAYOUT_STORAGE_KEY) === 'false';
}
/** @brief 等間隔表示の端末設定を復元し、切替操作を登録する。 */
function initializeAlignedLayout() {
  const control = $('alignedLayout');
  const persistent = !new URLSearchParams(location.search).has('no-recovery');
  try {
    alignedLayout = persistent && readAlignedLayout(localStorage);
  } catch {
    alignedLayout = false;
  }
  control.setAttribute('aria-pressed',String(effectiveAlignedLayout()));
  control.disabled = COMPACT_VIEW.matches;
  control.hidden = COMPACT_VIEW.matches;
  COMPACT_VIEW.addEventListener('change',()=>{
    syncNodeInputViewport();
    syncNodePanelMode();
    syncImageAction();
    syncCompactLayout();
  });
  control.onclick = () => {
    if (COMPACT_VIEW.matches || !flush()) return;
    alignedLayout = !alignedLayout;
    control.setAttribute('aria-pressed',String(alignedLayout));
    try {
      if (persistent) {
        localStorage.setItem(ALIGNED_LAYOUT_STORAGE_KEY,String(alignedLayout));
      }
    } catch {
      notify('等間隔表示の設定を端末に保存できませんでした。',true);
    }
    render();
    if (selectedElement) {
      selectedElement.scrollIntoView({block:'nearest',inline:'nearest'});
    } else {
      centerMap();
    }
    positionContext();
  };
}
/** @brief 注釈の位置と最大幅をノードの寸法に追従させる。
 * @param [in,out] mark 注釈ボタン
 * @param [in] node ノードの配置 */
function positionNote(mark,node) {
  const box = node.noteBox;
  Object.assign(mark.style,{left:box.x+'px',top:box.y+'px',width:box.w+'px',height:box.h+'px'});
}
/** @brief 枝の操作ボタンのイベントをマップで受け取り、再描画時の登録を省く。
 * @param [in] event ノード脇のボタンで発生したイベント */
function handleMapControl(event) {
  const button = event.target.closest?.('button[data-well-id],button[data-branch-id],button[data-note-node-id]');
  if (!button) return;
  const {wellId,branchId,noteNodeId} = button.dataset;
  if (event.type === 'mousedown') {
    if (wellId && editingNode) {
      event.preventDefault();
    }
    return;
  }
  event.stopPropagation();
  if (event.type !== 'click') {
    if (wellId && editingNode && event.type === 'pointerdown') {
      event.preventDefault();
    }
    return;
  }
  if (wellId) {
    if (linkSource) return;
    if (editingNode ? wellId === selected && canAddEditingChild() : selectNode(wellId)) {
      add(false);
    }
  } else if (branchId) {
    toggleBranch(branchId);
  } else {
    openNoteEditor(noteNodeId);
  }
}
for (const type of ['pointerdown','mousedown','keydown','click']) {
  $('mapWorld').addEventListener(type,handleMapControl);
}
/** @brief マップを描画する。 */
function renderMap() {
  layout = layoutDocument(collapsedNodes); const world = $('mapWorld'); const fragment = document.createDocumentFragment();
  world.style.width = `${layout.width}px`; world.style.height = `${layout.height}px`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', layout.width); svg.setAttribute('height', layout.height);
  if (layout.edges.length) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('class','tree-links');
    path.setAttribute('d', layout.edges.map(Tree.edgePath).join(' '));
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#A49B8B'); path.setAttribute('stroke-width', '2');
    svg.append(path);
  }
  if (layout.crossLinks.length) {
    const path = document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',layout.crossLinks.map(Tree.crossPath).join(' '));
    path.setAttribute('fill','none'); path.setAttribute('stroke','#A84337');
    path.setAttribute('stroke-width','2'); path.setAttribute('stroke-dasharray','6 4');
    path.setAttribute('class','cross-links');
    svg.append(path);
  }
  fragment.append(svg);
  for (const n of layout.nodes) {
    const id = n.id ?? DOCUMENT_ROOT_ID;
    const el = document.createElement('div'); el.className = `map-node${n.root ? ' root' : ''}${n.heading ? ' heading' : ''}${id === selected ? ' selected' : ''}`;
    Object.assign(el.style, {left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px`, whiteSpace: 'pre-wrap'}); el.title = n.table ? '表（ダブルクリックで編集）' : n.image ? (n.image.alt || '画像') : n.text;
    if (n.block) {
      el.classList.add('special-node',n.block.kind);
      el.title = 'ダブルクリックで編集';
    }
    if (n.table) {
      el.classList.add('table-node'); Preview.appendTable(el,n.table,true);
    }
    if (n.image) {
      const image = document.createElement('img');
      image.src = n.image.src; image.alt = n.image.alt; image.draggable = false;
      el.classList.add('image-node'); el.append(image);
    }
    for (const [i, line] of n.styledLines.entries()) {
      if (i) {
        el.append(document.createTextNode('\n'));
      }
      for (const run of line) {
        if (run.kind === 'task') {
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox'; checkbox.checked = n.task.checked;
          checkbox.setAttribute('aria-label','完了状態');
          checkbox.addEventListener('pointerdown',event=>event.stopPropagation());
          checkbox.addEventListener('click',event=>event.stopPropagation());
          checkbox.addEventListener('keydown',event=>event.stopPropagation());
          checkbox.addEventListener('change',()=>{
            if (linkSource || !selectNode(n.id) || !edit(pos=>{
              const task = pos && Tree.taskInfo(pos.item.text);
              if (!task) return false;
              pos.item.text = (checkbox.checked?'[x] ':'[ ] ')+task.body;
            })) {
              checkbox.checked = n.task.checked;
            }
          });
          el.append(checkbox,document.createTextNode(' '));
        } else {
          Preview.appendRuns(el,[run],false);
        }
      }
    }
    el.dataset.nodeId = id;
    if (id === selected) {
      selectedElement = el;
    }
    bindNodeInteraction(el, id);
    fragment.append(el);
    if (!n.childCount) {
      const well = document.createElement('button');
      well.type = 'button'; well.className = 'branch-toggle node-well'; well.dataset.wellId = id;
      well.textContent = '+'; well.title = '子項目を追加'; well.setAttribute('aria-label',well.title);
      Object.assign(well.style,{left:(n.x+n.w+4)+'px',top:(n.y+n.h/2)+'px'});
      fragment.append(well);
    } else {
      const toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'branch-toggle'; toggle.dataset.branchId = id;
      toggle.textContent = n.hiddenCount ? '+'+n.hiddenCount : '−';
      toggle.title = n.hiddenCount ? n.hiddenCount+'項目を展開' : '子項目を折りたたむ';
      toggle.setAttribute('aria-label',toggle.title); toggle.setAttribute('aria-expanded',String(!n.hiddenCount));
      Object.assign(toggle.style,{left:(n.x+n.w+4)+'px',top:(n.y+n.h/2)+'px'});
      fragment.append(toggle);
    }
    if (n.note) {
      const mark = document.createElement('button');
      mark.type = 'button'; mark.className = 'note-mark'; mark.dataset.noteNodeId = id;
      const text = document.createElement('span');
      text.textContent = n.note.replace(/\s+/g,' ');
      mark.append(text);
      mark.title = n.note; mark.setAttribute('aria-label','注釈を表示・編集: '+n.note);
      positionNote(mark,n);
      fragment.append(mark);
    }
  }
  world.replaceChildren(fragment);
  applyZoom();
}
/** @brief 選択ノードを維持しながら枝の表示状態を切り替える。
 * @param [in] id 親ノードID */
function toggleBranch(id) {
  if (view !== 'map' || linkSource || nodeDrag || !flush()) return;
  const children = id === DOCUMENT_ROOT_ID ? doc.roots : Tree.find(doc.roots,id)?.item.children;
  if (!children?.length) return;
  if (collapsedNodes.has(id)) {
    collapsedNodes.delete(id);
  } else {
    const selectedPath = Recovery.pathFor(doc.roots,selected);
    const branchPath = Recovery.pathFor(doc.roots,id);
    if (selectedPath && branchPath && selectedPath.length>branchPath.length && branchPath.every((value,i)=>selectedPath[i]===value)) {
      selected = id;
    }
    collapsedNodes.add(id);
  }
  editingNode = false;
  render();
  const toggle = Array.from($('mapWorld').querySelectorAll('[data-branch-id]')).find(element=>element.dataset.branchId===id);
  toggle?.scrollIntoView({block:'nearest',inline:'nearest'});
  toggle?.focus({preventScroll:true});
  positionContext();
}
/** @brief マップ全体が画面に収まる倍率を設定する。 */
function fit() {
  if (!layout) return;
  zoom = Math.max(.05, Math.min(1, $('viewport').clientWidth / layout.width, $('viewport').clientHeight / layout.height)); applyZoom(); $('viewport').scrollTo(0, 0);
}
/** @brief 読める倍率で左端のルートを表示する。全体表示ボタンは従来通り縮小する。 */
function centerMap() {
  if (!layout) return;
  const viewport = $('viewport');
  zoom = Math.max(.85, Math.min(1, viewport.clientWidth / layout.width, viewport.clientHeight / layout.height));
  applyZoom();
  const root = layout.nodes[0];
  viewport.scrollTo(0, (root.y + root.h / 2) * zoom - viewport.clientHeight / 2);
}
/** @brief 選択中の枝をアプリ内クリップボードへコピーする。
 * @return コピーされた枝、またはnull */
function copySelectedBranch() {
  if (view !== 'map' || editingNode || linkSource || !selected || !flush()) return null;
  const branch = Tree.copyBranch(doc,selected);
  if (!branch) return null;
  copiedBranch = branch;
  $('pasteInternalNode').hidden = false;
  return branch;
}
/** @brief コピー用にMarkdownと検証可能なJSONを生成する。
 * @param [in] branch コピー対象の枝
 * @return クリップボード用表現 */
function branchClipboard(branch) {
  const model={title:'コピーした枝',roots:[branch.item],crossLinks:branch.links};
  const json=Tree.toJson(model);
  const markdown=Tree.toMarkdown(model).split('\n').slice(1).join('\n').trimEnd();
  const escape=value=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  return {json,markdown,html:'<pre data-totonou-branch="'+escape(json)+'">'+escape(markdown)+'</pre>'};
}
/** @brief 貼り付け用JSONを通常の文書検証に通す。
 * @param [in] json クリップボードのJSON
 * @return 枝、またはnull */
function decodeBranchClipboard(json) {
  if (!json || json.length>MAX_CLIPBOARD_LENGTH) return null;
  try {
    const model=Tree.parse(json,'json');
    return model.roots.length===1 ? Tree.copyBranch(model,model.roots[0].id) : null;
  } catch { return null; }
}
/** @brief HTMLクリップボードから埋め込まれた枝だけを読み取る。
 * @param [in] html クリップボードのHTML
 * @return 枝、またはnull */
function decodeBranchHtml(html) {
  if (!html || html.length>MAX_CLIPBOARD_LENGTH*6) return null;
  const template=document.createElement('template');
  template.innerHTML=html;
  return decodeBranchClipboard(template.content.querySelector('pre[data-totonou-branch]')?.getAttribute('data-totonou-branch'));
}
/** @brief 選択したノードの子として枝を複製する。
 * @param [in] branch 貼り付ける枝 */
function pasteSelectedBranch(branch = copiedBranch) {
  if (view !== 'map' || editingNode || linkSource || !selected || !branch) return;
  if (edit(() => {
    const id = Tree.pasteBranch(doc,selected,branch);
    if (!id) return false;
    selected = id;
  })) {
    revealSelectedNode();
    notify('枝を貼り付けました。');
  }
}
/** @brief 外部テキストを子ノードとして挿入する。
 * @param [in] text クリップボードの文字列 */
function pasteBranchText(text) {
  if (!text || text.length>MAX_CLIPBOARD_LENGTH) { notify('貼り付け可能なテキストがありません。',true); return; }
  const value=text.replace(/\r\n?/g,'\n').split('\n').map(line=>line.trim()).filter(Boolean).join('\n');
  if (!value) return;
  pasteSelectedBranch({item:Tree.node(value),links:[]});
}
$('copyNode').onclick = async () => {
  const branch = copySelectedBranch();
  if (!branch) return;
  try {
    const data=branchClipboard(branch);
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      const types={'text/plain':new Blob([data.markdown],{type:'text/plain'}),'text/html':new Blob([data.html],{type:'text/html'})};
      if (ClipboardItem.supports?.(WEB_BRANCH_CLIPBOARD_TYPE)) {
        types[WEB_BRANCH_CLIPBOARD_TYPE]=new Blob([data.json],{type:BRANCH_CLIPBOARD_TYPE});
      }
      await navigator.clipboard.write([new ClipboardItem(types)]);
    } else {
      await navigator.clipboard.writeText(data.markdown);
    }
    notify('枝をコピーしました。');
  } catch { notify('端末へのコピーに失敗しました。「直前の枝を貼り付け」は利用できます。',true); }
};
$('pasteInternalNode').onclick = () => pasteSelectedBranch();
$('pasteNode').onclick = async () => {
  if (!selected || editingNode || linkSource) return;
  const target=selected, model=doc, key=contentKey;
  let branch=null, plain='';
  try {
    if (navigator.clipboard?.read) {
      const items=await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes(WEB_BRANCH_CLIPBOARD_TYPE)) {
          branch=decodeBranchClipboard(await (await item.getType(WEB_BRANCH_CLIPBOARD_TYPE)).text());
        }
        if (!branch && item.types.includes('text/html')) { branch=decodeBranchHtml(await (await item.getType('text/html')).text()); }
        if (branch) break;
        if (!plain && item.types.includes('text/plain')) { plain=await (await item.getType('text/plain')).text(); }
      }
    } else {
      plain=await navigator.clipboard.readText();
    }
  } catch {
    notify('端末の貼り付けが許可されませんでした。必要に応じて「直前の枝を貼り付け」を選択してください。',true); return;
  }
  if (selected!==target || doc!==model || contentKey!==key || editingNode || linkSource || view!=='map') return;
  if (branch) { pasteSelectedBranch(branch); } else { pasteBranchText(plain); }
};
/** @brief 入力欄のネイティブコピーを維持し、選択ノードのコピーを処理する。
 * @param [in] event クリップボードイベント */
function handleBranchCopy(event) {
  if (document.querySelector('dialog[open]') || event.target?.isContentEditable || event.target?.matches?.('input,textarea,select') || window.getSelection()?.toString()) return;
  if (!event.clipboardData) return;
  const branch = copySelectedBranch();
  if (!branch) return;
  const data=branchClipboard(branch);
  event.preventDefault();
  event.clipboardData.setData('text/plain',data.markdown);
  event.clipboardData.setData('text/html',data.html);
  event.clipboardData.setData(BRANCH_CLIPBOARD_TYPE,data.json);
  notify('枝をコピーしました。');
}
/** @brief 外部画像と編集中の文字入力を妨げず、選択ノードに貼り付ける。
 * @param [in] event クリップボードイベント */
function handleBranchPaste(event) {
  if (event.defaultPrevented || document.querySelector('dialog[open]') || view !== 'map' || editingNode || linkSource || !selected || event.target?.isContentEditable || event.target?.matches?.('input,textarea,select')) return;
  const data = event.clipboardData;
  if (!data || data.files.length) return;
  const branch=decodeBranchClipboard(data.getData(BRANCH_CLIPBOARD_TYPE)) || decodeBranchHtml(data.getData('text/html'));
  const plain=data.getData('text/plain');
  if (!branch && !plain) return;
  event.preventDefault();
  if (branch) { pasteSelectedBranch(branch); } else { pasteBranchText(plain); }
}
document.addEventListener('copy',handleBranchCopy);
document.addEventListener('paste',handleBranchPaste);
/** @brief 現在のマップ表示位置を記録する。
 * @return 倍率とスクロール位置 */
function captureMapViewport() {
  const viewport = $('viewport');
  return {zoom,left:Math.max(0,viewport.scrollLeft),top:Math.max(0,viewport.scrollTop)};
}
/** @brief 保存位置を復元する。範囲外の座標はブラウザがスクロール可能範囲に収める。 */
function restoreMapViewport() {
  if (!mapViewState) {
    centerMap();
    return;
  }
  zoom = mapViewState.zoom;
  applyZoom();
  $('viewport').scrollTo(mapViewState.left,mapViewState.top);
}
/** @brief 形式を切り替える。
 * @param [in] next 次の表示形式 */
function switchView(next) {
  if (next === view || !flush()) return;
  if (view === 'map') {
    mapViewState = captureMapViewport();
  }
  view = next; selected = null; editingNode = false; notify(''); render();
  if (view === 'map') {
    restoreMapViewport();
  }
}
/** @brief 子または上下の兄弟の項目を追加する。
 * @param [in] sibling 兄弟として追加するか
 * @param [in] above 選択項目の上に追加するか */
function add(sibling, above = false) {
  const added = edit(pos => {
    const task = sibling && pos && !Tree.headingPlan(doc.roots).get(pos.item.id) && Tree.taskInfo(pos.item.text);
    const item = Tree.node(task ? '[ ] 新しい項目' : '新しい項目',[],sibling && pos?.item.format==='ordered'?'ordered':task?'list':undefined);
    if (pos && sibling) {
      pos.siblings.splice(pos.index + (above ? 0 : 1), 0, item);
    } else if (pos) {
      Tree.appendListItem(pos.item.children,item);
    } else {
      Tree.appendListItem(doc.roots,item);
    }
    selected = item.id;
  }, true);
  if (added && selectedElement) {
    beginNodeEdit();
    refreshStatus();
  }
}
/** @brief 履歴からドキュメントを復元する。
 * @param [in] undo 元に戻す方向か */
function history(undo) {
  const cancellingAddition = undo && pendingAddition && editingLabel && emptyNodeInput(editingLabel.textContent);
  if (!flush() || cancellingAddition) return;
  const from = undo ? past : future, to = undo ? future : past;
  if (!from.length) return;
  pushHistory(to, snapshot()); const state = from.pop(); doc = state.doc; selected = state.selected; editingNode = false; render(); notify('');
  ensureNodeVisible();
  positionContext();
}
/** @brief 折りたたんだ枝も含めて文書全体を描画する。
 * @return SVG文字列 */
function documentSvg() {
  return Tree.toSvg(doc, collapsedNodes.size || !layout ? layoutDocument() : layout);
}
/** @brief ファイル形式に応じた出力を生成する。
 * @param [in] format 出力形式
 * @return 内容、拡張子、MIME */
function exportData(format) {
  switch (format) {
    case 'opml': return [Tree.toOpml(doc), 'opml', 'text/xml'];
    case 'json': return [Tree.toJson(doc), 'json', 'application/json'];
    case 'svg': return [documentSvg(), 'svg', 'image/svg+xml'];
    case 'markdown': return [Tree.toMarkdown(doc), 'md', 'text/markdown'];
    default: throw Error('出力形式が正しくありません。');
  }
}
/** @brief クリップボードへコピーする。
 * @param [in] content テキスト */
async function copy(content) {
  try { await navigator.clipboard.writeText(content); notify('コピーしました。'); }
  catch { notify('コピーできませんでした。ファイルとして保存してください。', true); }
}
for (const tab of document.querySelectorAll('[data-view]')) tab.onclick = () => switchView(tab.dataset.view);
$('docTitle').oninput = refreshStatus; $('docTitle').onchange = flush;
$('docTitle').onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault(); flush();
  }
};
/** @brief 画像ファイルを端末内で縮小し、保存可能なデータURLを作る。
 * @param [in] file ローカル画像
 * @return 埋め込み用Markdown記法のPromise */
async function prepareImage(file) {
  const MAX_FILE_BYTES = 20_000_000;
  const MAX_SIDE = 1024;
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > MAX_FILE_BYTES) throw Error('PNG・JPEG・WebP（20MB以内）を選択してください。');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw Error('画像を読み込めません。');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw Error('画像の変換に対応していません。');
    let scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const alt = (file.name || '画像').replace(/\.[^.]+$/, '').replace(/[\[\]\\\x00-\x1f]/g, ' ').trim().slice(0, 80) || '画像';
    for (let attempt = 0; attempt < 10; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/webp', .82);
      const label = '![' + alt + '](' + src + ')';
      if (Tree.imageInfo(label)) return label;
      scale *= .75;
    }
    throw Error('画像を埋め込み可能な容量まで縮小できません。');
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** @brief ファイル選択・クリップボード取得の画像を現在のモードへ挿入する。
 * @param [in] getFile 画像取得の非同期関数 */
async function insertLocalImage(getFile) {
  if (imageBusy || composingNode) return;
  if (view === 'map' && !flush()) return;
  const target = imageTarget();
  imageBusy = true;
  $('addImage').disabled = true;
  closeImageMenu();
  try {
    const file = await getFile();
    if (!file) throw Error('クリップボードに対応する画像がありません。');
    const label = await prepareImage(file);
    if (!sameImageTarget(target)) {
      throw Error('挿入先が変更されました。画像を貼り付け直してください。');
    }
    if (view === 'markdown') {
      const compact = MarkdownEdit.compactImages(label, imageRefs, Tree.imageInfo);
      const result = MarkdownEdit.insertImage(target.source, target.start, compact.source);
      Tree.parse(MarkdownEdit.expandImages(result.source, compact.refs), 'markdown');
      imageRefs = compact.refs;
      applyMarkdownCommand('image', result);
      notify('');
    } else if (edit(pos => {
      const item = Tree.node(label, [], 'list');
      Tree.appendListItem(pos?.item.children ?? doc.roots,item);
      selected = item.id;
    })) {
      revealSelectedNode();
    }
  } catch (error) {
    notify(error.message || '画像を読み込めません。', true);
  } finally {
    imageBusy = false;
    $('addImage').disabled = false;
    $('imageInput').value = '';
  }
}
/** @brief 画像メニューを閉じる。
 * @param [in] restoreFocus トリガーへフォーカスを戻すか */
function closeImageMenu(restoreFocus = false) {
  const menu = $('imageMenu');
  if (menu.hidden) return;
  menu.hidden = true;
  const button = $('addImage');
  button.setAttribute('aria-expanded', 'false');
  if (restoreFocus && !button.hidden && !button.disabled) {
    button.focus({preventScroll:true});
  }
}
/** @brief 現在のモードに応じて単一の画像ボタンを配置する。 */
function syncImageAction() {
  closeImageMenu();
  const button = $('addImage');
  const inContext = view === 'map' && Boolean(selectedElement);
  const parent = inContext ? $('otherActions') : $('toolbar');
  const before = inContext ? $('crossLink') : $('undo');
  if (button.parentElement !== parent) {
    parent.insertBefore(button, before);
  }
  button.hidden = view === 'map' && !inContext && (COMPACT_VIEW.matches || doc.roots.length !== 0);
  button.disabled = imageBusy;
  const table = $('addTable');
  if (table.parentElement !== parent) {
    parent.insertBefore(table,before);
  }
  table.hidden = button.hidden;
  const code = $('addCode');
  if (code.parentElement !== parent) {
    parent.insertBefore(code,before);
  }
  code.hidden = button.hidden;
}
/** @brief 画像メニューをトリガーの近くかつ表示領域内に配置する。 */
function positionImageMenu() {
  const menu = $('imageMenu'), button = $('addImage');
  if (menu.hidden) return;
  if (button.hidden || (view === 'map' && selectedElement && ($('contextPanel').hidden || $('otherActions').hidden || $('contextPanel').style.visibility === 'hidden'))) {
    closeImageMenu();
    return;
  }
  const rect = button.getBoundingClientRect(), visual = window.visualViewport;
  const left = (visual?.offsetLeft ?? 0) + 8, top = (visual?.offsetTop ?? 0) + 8;
  const right = left - 16 + (visual?.width ?? innerWidth), bottom = top - 16 + (visual?.height ?? innerHeight);
  if (rect.bottom < top || rect.top > bottom || rect.right < left || rect.left > right) {
    closeImageMenu();
    return;
  }
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const y = rect.bottom + 6 + height <= bottom ? rect.bottom + 6 : rect.top - height - 6;
  menu.style.left = Math.max(left, Math.min(right - width, rect.left + (rect.width - width) / 2)) + 'px';
  menu.style.top = Math.max(top, Math.min(bottom - height, y)) + 'px';
}
/** @brief 現在の画像挿入先を記録する。
 * @return ドキュメントと選択位置 */
function imageTarget() {
  const editor = $('markdownText');
  return {doc, view, selected, source:editor.value, start:editor.selectionStart, end:editor.selectionEnd};
}
/** @brief 画像選択中に挿入先が変更されていないか判定する。
 * @param [in] target 選択開始時の挿入先
 * @retval true 同じ挿入先
 * @retval false 変更された */
function sameImageTarget(target) {
  if (!target || target.doc !== doc || target.view !== view) return false;
  if (view === 'map') return selected === target.selected && !editingNode;
  const editor = $('markdownText');
  return editor.value === target.source && editor.selectionStart === target.start && editor.selectionEnd === target.end;
}
/** @brief 写真選択または端末のカメラを起動する。
 * @param [in] camera カメラ撮影を要求するか */
function chooseImage(camera) {
  if (imageBusy || (view === 'map' && !flush())) return;
  closeImageMenu();
  imagePickerTarget = imageTarget();
  const input = $('imageInput');
  input.value = '';
  if (camera) {
    input.setAttribute('capture', 'environment');
  } else {
    input.removeAttribute('capture');
  }
  input.click();
}
$('addImage').onclick = () => {
  if (imageBusy || (view === 'map' && !flush())) return;
  const menu = $('imageMenu');
  if (!menu.hidden) {
    closeImageMenu(true);
    return;
  }
  menu.hidden = false;
  $('addImage').setAttribute('aria-expanded', 'true');
  positionImageMenu();
  if (!menu.hidden) {
    $('cameraImage').focus({preventScroll:true});
  }
};
$('cameraImage').onclick = () => chooseImage(true);
$('photoImage').onclick = () => chooseImage(false);
$('imageInput').addEventListener('cancel', () => { imagePickerTarget = null; });
$('imageInput').onchange = () => {
  const input = $('imageInput'), file = input.files[0], target = imagePickerTarget;
  imagePickerTarget = null;
  if (!file) return;
  if (!sameImageTarget(target)) {
    input.value = '';
    notify('挿入先が変更されました。画像を選び直してください。', true);
    return;
  }
  insertLocalImage(() => file);
};
$('clipboardImage').onclick = () => {
  closeImageMenu();
  return insertLocalImage(async () => {
    if (!navigator.clipboard?.read) throw Error('このブラウザでは画像の直接読取に対応していません。Ctrl / Cmd + V または写真選択を使用してください。');
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = ['image/png','image/jpeg','image/webp'].find(value => item.types.includes(value));
      if (type) return item.getType(type);
    }
    return null;
  });
};
/** @brief 編集欄またはマップに実画像を貼り付ける。通常の文字貼り付けは維持する。
 * @param [in] event クリップボードイベント */
function handleImagePaste(event) {
  if (document.querySelector('dialog[open]') || composingNode) return;
  const target = event.target, editor = $('markdownText');
  if (view === 'markdown' ? target !== editor : target?.matches?.('input, textarea, select')) return;
  if (view === 'map' && target?.isContentEditable && target !== editingLabel) return;
  const files = Array.from(event.clipboardData?.files ?? []);
  for (const item of Array.from(event.clipboardData?.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        files.push(file);
      }
    }
  }
  const file = files.find(value => ['image/png','image/jpeg','image/webp'].includes(value.type));
  if (file) {
    event.preventDefault(); event.stopImmediatePropagation();
    insertLocalImage(() => file);
    return;
  }
  if (view !== 'markdown' || target !== editor) return;
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (!text.includes('data:image/')) return;
  try {
    const compact = MarkdownEdit.compactImages(text, imageRefs, Tree.imageInfo);
    if (compact.source === text) return;
    event.preventDefault();
    imageRefs = compact.refs;
    const start = editor.selectionStart, end = editor.selectionEnd;
    const result = {source:editor.value.slice(0,start)+compact.source+editor.value.slice(end),start:start+compact.source.length,end:start+compact.source.length};
    applyMarkdownCommand('paste', result);
  } catch (error) {
    event.preventDefault(); notify(error.message, true);
  }
}
document.addEventListener('paste', handleImagePaste, true);
/** @brief 選択範囲の画像参照を完全なデータに戻してコピー・切り取りする。
 * @param [in] event クリップボードイベント
 * @param [in] cut 切り取りか */
function copyMarkdownSelection(event, cut = false) {
  const editor = $('markdownText');
  const start = editor.selectionStart, end = editor.selectionEnd;
  const text = editor.value.slice(start,end);
  try {
    const protectedLines = MarkdownEdit.literalBlockLines(editor.value.split('\n'));
    const expanded = MarkdownEdit.expandImages(text, imageRefs, true, offset=>protectedLines.has(editor.value.slice(0,start+offset).split('\n').length-1));
    if (text === expanded || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', expanded);
    if (cut) {
      applyMarkdownCommand('cut', {source:editor.value.slice(0,start)+editor.value.slice(end),start,end:start});
    }
  } catch (error) {
    event.preventDefault(); notify(error.message, true);
  }
}
/** @brief セル内の未エスケープのパイプを文字として保持する。
 * @param [in] value セルの入力
 * @return Markdownセル */
function escapeTableCell(value) {
  let escaped = false, result = '';
  for (const char of value.trim()) {
    if (char === '|' && !escaped) {
      result += '\\';
    }
    result += char;
    escaped = char === '\\' && !escaped;
  }
  return result;
}
/** @brief 行列数に合わせてセル入力欄を構築する。 */
function renderTableEditor() {
  const table = document.createElement('table');
  for (let i = 0; i < tableDraft.rows; i++) {
    const tr = document.createElement('tr');
    for (let j = 0; j < tableDraft.cols; j++) {
      const td = document.createElement(i ? 'td' : 'th');
      const input = document.createElement('input');
      input.type = 'text'; input.maxLength = Tree.MAX_CELL_LENGTH;
      input.value = tableDraft.cells[i][j];
      input.setAttribute('aria-label', (i ? i+'行目' : '見出し')+'・'+(j+1)+'列目');
      input.addEventListener('input', () => { tableDraft.cells[i][j] = input.value; });
      td.append(input); tr.append(td);
    }
    table.append(tr);
  }
  $('tableGrid').replaceChildren(table);
  $('tableRows').value = String(tableDraft.rows);
  $('tableCols').value = String(tableDraft.cols);
}
/** @brief 新規または選択中の表の入力画面を開く。
 * @param [in] existing 選択した表を編集するか */
function openTableEditor(existing = false) {
  if (view === 'map' && !flush()) return;
  if ($('tableDialog').open) return;
  closeImageMenu();
  const info = existing ? Tree.tableInfo(selectedText) : null;
  if (existing && !info) return;
  const cells = Array.from({length:Tree.MAX_TABLE_ROWS}, (_,i) => Array.from({length:Tree.MAX_TABLE_COLS}, (_,j) => info?.rows[i]?.[j] ?? (i === 0 ? '列'+(j+1) : '')));
  tableDraft = {target:imageTarget(), editId:existing ? selected : null, cells, rows:info?.rows.length ?? 3, cols:info?.rows[0].length ?? 3, align:info?.align ?? []};
  $('tableError').textContent = '';
  renderTableEditor();
  $('tableDialog').showModal();
  scheduleRecovery();
}
/** @brief 行列数を変更する。縮小したセルの内容は確定まで保持する。 */
function resizeTableEditor() {
  if (!tableDraft) return;
  const rows = Number($('tableRows').value), cols = Number($('tableCols').value);
  if (Number.isInteger(rows) && rows >= 1 && rows <= Tree.MAX_TABLE_ROWS && Number.isInteger(cols) && cols >= 1 && cols <= Tree.MAX_TABLE_COLS) {
    tableDraft.rows = rows; tableDraft.cols = cols;
  }
  renderTableEditor();
  scheduleRecovery();
}
/** @brief 表を検証し現在の階層へ反映する。 */
function saveTableEditor() {
  const draft = tableDraft;
  if (!draft || !sameImageTarget(draft.target)) {
    $('tableError').textContent = '挿入先が変更されました。開き直してください。'; return;
  }
  const rows = draft.cells.slice(0,draft.rows).map(row => row.slice(0,draft.cols).map(escapeTableCell));
  const label = Tree.tableText(rows,draft.align);
  const info = Tree.tableInfo(label);
  if (!info || info.rows[0].length !== draft.cols || info.rows.length !== draft.rows) {
    $('tableError').textContent = 'セルの内容または表の大きさを確認してください。'; return;
  }
  try {
    if (view === 'markdown') {
      const editor = $('markdownText');
      const result = MarkdownEdit.insertImage(editor.value,editor.selectionStart,label);
      Tree.parse(MarkdownEdit.expandImages(result.source,imageRefs),'markdown');
      $('tableDialog').close();
      applyMarkdownCommand('table',result);
    } else {
      if (draft.editId && Tree.find(doc.roots,draft.editId)?.item.text === label) {
        $('tableDialog').close(); revealSelectedNode(); return;
      }
      const changed = edit(pos => {
        if (draft.editId) {
          if (!pos || pos.item.id !== draft.editId) return false;
          pos.item.text = label;
        } else {
          const item = Tree.node(label,[],'list');
          Tree.appendListItem(pos?.item.children ?? doc.roots,item);
          selected = item.id;
        }
      });
      if (!changed) {
        $('tableError').textContent = '表を反映できませんでした。文書の上限を確認してください。'; return;
      }
      $('tableDialog').close();
      revealSelectedNode();
    }
  } catch (error) {
    $('tableError').textContent = error.message;
  }
}
$('addTable').onclick = () => openTableEditor();
$('tableRows').onchange = resizeTableEditor;
$('tableCols').onchange = resizeTableEditor;
$('saveTable').onclick = saveTableEditor;
$('tableDialog').addEventListener('submit', event => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault(); saveTableEditor();
});
/** @brief コードブロックの追加、または既存ブロックの編集画面を開く。
 * @param [in] existing 既存ブロックの再編集か */
function openBlockEditor(existing = false) {
  if (view === 'map' && !flush()) return;
  closeImageMenu();
  const item = Tree.find(doc.roots,selected)?.item;
  const block = existing && item ? Tree.nodeBlock(item) : null;
  if (existing && !block) return;
  const kind = block?.kind ?? 'codeBlock';
  blockDraft = {target:imageTarget(), editId:existing ? selected : null, kind};
  const name = {codeBlock:'コードブロック',quote:'引用',rule:'水平線'}[kind];
  $('blockTitle').textContent = name + (existing ? 'を編集' : 'を追加');
  $('blockLanguageLabel').hidden = kind !== 'codeBlock';
  $('blockBodyLabel').hidden = kind === 'rule';
  $('blockLanguage').value = block?.language ?? '';
  $('blockBody').value = block?.body ?? '';
  $('blockError').textContent = '';
  $('blockDialog').showModal();
  scheduleRecovery();
}
/** @brief コードまたは既存ブロックを検証して反映する。 */
function saveBlockEditor() {
  if (!blockDraft || !sameImageTarget(blockDraft.target)) {
    $('blockError').textContent='挿入先が変わりました。開き直してください。'; return;
  }
  const kind=blockDraft.kind, body=$('blockBody').value.replace(/\r\n?/g,'\n'), language=$('blockLanguage').value.trim();
  try {
    let label;
    if (kind==='codeBlock') {
      if (!/^[A-Za-z0-9_+#.-]*$/.test(language)) throw Error('言語名の記号を確認してください。');
      const fence='\x60'.repeat(Math.max(3,...Array.from(body.matchAll(/\x60+/g),match=>match[0].length+1)));
      label=fence+language+'\n'+body+'\n'+fence;
    } else if (kind==='quote') {
      label=body.split('\n').map(line=>'> '+line).join('\n');
    } else if (kind==='rule') {
      label='***';
    } else {
      throw Error('ブロックの書式が正しくありません。');
    }
    if (!Tree.blockInfo(label)) throw Error('ブロックの内容・サイズを確認してください。');
    if (view==='markdown') {
      const editor=$('markdownText');
      const result=MarkdownEdit.insertImage(editor.value,editor.selectionStart,label);
      Tree.parse(MarkdownEdit.expandImages(result.source,imageRefs),'markdown');
      $('blockDialog').close(); applyMarkdownCommand('block',result);
    } else {
      const success=edit(pos=>{
        if (blockDraft.editId) {
          if (!pos || pos.item.id!==blockDraft.editId) return false;
          pos.item.text=label; pos.item.block=true;
        } else {
          const item=Tree.blockNode(label);
          Tree.appendListItem(pos?.item.children ?? doc.roots,item); selected=item.id;
        }
      });
      if (!success) throw Error('項目を反映できませんでした。');
      $('blockDialog').close(); revealSelectedNode();
    }
  } catch (error) {
    $('blockError').textContent=error.message;
  }
}
$('addCode').onclick=()=>openBlockEditor();
$('saveBlock').onclick=saveBlockEditor;
$('blockDialog').addEventListener('submit',event=>{
  if (event.submitter?.value==='cancel') return;
  event.preventDefault(); saveBlockEditor();
});
/** @brief リンク先の選択状態を解除する。 */
function cancelCrossLink() {
  if (!linkSource) return;
  linkSource = null; syncContext(); notify('');
}
/** @brief 見出し化可能な接続先を選び、同じ接続の再選択で解除する。
 * @param [in] id 接続先ID */
function finishCrossLink(id) {
  const from = linkSource;
  if (!from) return;
  if (id === from || !Tree.arrowTargets(doc.roots).has(id)) {
    notify('接続先には別のノードを選択してください。',true); return;
  }
  linkSource = null;
  const source = doc.markdownSource;
  if (edit(()=>Tree.toggleArrow(doc,from,id),false,false)) {
    if (source !== undefined) {
      doc.markdownSource = source;
      render();
    }
    notify('クロスリンクを更新しました。'); revealSelectedNode();
  } else {
    syncContext();
  }
}
$('crossLink').onclick = () => {
  if (linkSource) {
    cancelCrossLink(); return;
  }
  if (!selected || !flush()) return;
  if (collapsedNodes.size) {
    collapsedNodes.clear(); render();
  }
  linkSource = selected; syncContext();
  notify('接続先を選択（再選択で解除、Escで取消）');
};
for (const button of document.querySelectorAll('[data-node-format]')) {
  button.onclick = () => {
    if (edit(pos => pos && Tree.setNodeFormat(doc.roots, pos.item.id, button.dataset.nodeFormat))) {
      focusSelectedNode();
    }
  };
}
$('remove').onclick = () => {
  if (edit(pos => {
    if (!pos) return false;
    if (pos.item.children.length && !confirm('子項目も含めて削除しますか？')) return false;
    selected = (pos.siblings[pos.index + 1] ?? pos.siblings[pos.index - 1] ?? pos.parent)?.id ?? DOCUMENT_ROOT_ID;
    pos.siblings.splice(pos.index, 1);
    editingNode = false;
  })) {
    revealSelectedNode();
  }
};
$('undo').onclick = () => history(true); $('redo').onclick = () => history(false);
$('zoomIn').onclick = () => stepZoom(1.25); $('zoomOut').onclick = () => stepZoom(1/1.25); $('fit').onclick = fit;
$('markdownText').oninput = () => { $('mdStatus').textContent = '編集中'; refreshStatus(); schedulePreview(); scheduleMarkdownHeight(); scheduleInlinePanel(); };
$('markdownText').addEventListener('keydown', handleMarkdownKey);
$('markdownText').addEventListener('copy', event => copyMarkdownSelection(event));
$('markdownText').addEventListener('cut', event => copyMarkdownSelection(event, true));
$('mdIndent').onclick = () => applyMarkdownCommand('indent');
$('mdOutdent').onclick = () => applyMarkdownCommand('outdent');
$('mdUp').onclick = () => applyMarkdownCommand('up');
$('mdDown').onclick = () => applyMarkdownCommand('down');
window.addEventListener('resize', scheduleMarkdownHeight);
$('applyMarkdown').onclick = () => { if (flush()) { notify('階層に反映しました。'); } };
$('copyMarkdown').onclick = () => { if (flush()) copy(Tree.toMarkdown(doc)); };
$('newDoc').onclick = () => { if (pendingAddition && editingLabel && emptyNodeInput(editingLabel.textContent)) { discardAddition(); } if (dirty() && !confirm('未エクスポートの変更があります。新規作成しますか？')) return; if (pendingAddition) { discardAddition(); } remember(); doc = {title:'無題', roots:[]}; collapsedNodes.clear(); mapViewState = null; focusRoot = null; selected = null; editingNode = false; saved = Tree.toJson(doc); notify(''); render(); if (view === 'map') centerMap(); };
$('importBtn').onclick = () => { if (!flush()) return; importRequest++; $('importText').value = ''; $('fileInput').value = ''; $('importError').textContent = ''; $('importFormat').value = 'auto'; $('doImport').disabled = false; importName = ''; $('importDialog').showModal(); };
$('importText').oninput = () => { importRequest++; importName = ''; $('importError').textContent = ''; $('doImport').disabled = false; };
$('fileInput').onchange = async () => {
  const request = ++importRequest;
  const file = $('fileInput').files[0];
  if (!file) { $('doImport').disabled = false; return; }
  $('importError').textContent = ''; $('importText').value = ''; importName = '';
  $('doImport').disabled = true;
  try {
    if (file.size > 24_000_000) throw Error('ファイルが大きすぎます。');
    const value = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer());
    if (request !== importRequest) return;
    $('importText').value = value; importName = file.name;
  } catch (err) {
    if (request === importRequest) {
      $('importError').textContent = err.message;
    }
  } finally {
    if (request === importRequest) {
      $('doImport').disabled = false;
    }
  }
};
$('importDialog').addEventListener('close', () => { importRequest++; $('doImport').disabled = false; });
$('doImport').onclick = () => { try { if ($('importError').textContent && !$('importText').value) return; const imported = Tree.parse($('importText').value, $('importFormat').value, importName); const warning = [imported.warning, dirty() ? '未エクスポートの変更を置き換えます。' : ''].filter(Boolean).join('\n'); if (warning && !confirm(warning + '\n続けますか？')) return; remember(); doc = {title: imported.title, roots: imported.roots, crossLinks: imported.crossLinks ?? []}; collapsedNodes.clear(); mapViewState = null; focusRoot = null; if (imported.note) { doc.note = imported.note; } if (imported.markdownSource !== undefined) { doc.markdownSource = imported.markdownSource; } selected = null; editingNode = false; saved = Tree.toJson(doc); $('importDialog').close(); render(); if (view === 'map') centerMap(); notify('読み込みました。'); } catch (err) { $('importError').textContent = err.message; } };
$('exportBtn').onclick = () => {
  if (exportBusy || !flush()) return;
  const select = $('exportFormat');
  const formats = EXPORT_FORMATS[view];
  const labels = {opml:'OPML (.opml)',png:'PNG (.png)',svg:'SVG (.svg)',markdown:'Markdown (.md)',json:'JSON (.json)'};
  select.replaceChildren(...formats.map(format => new Option(labels[format],format)));
  select.value = formats[0];
  syncExportFormat();
  $('exportDialog').showModal();
};
/** @brief 出力形式に応じて利用できる操作を設定する。 */
function syncExportFormat() {
  const format = $('exportFormat').value;
  const restricted = !EXPORT_FORMATS[view].includes(format) || (format === 'opml' && (doc.crossLinks?.length || Tree.hasNotes(doc) || doc.roots.some(function containsNewFormat(item) { return item.block || item.format==='ordered' || item.children.some(containsNewFormat); })));
  $('exportFormat').disabled = exportBusy;
  $('copyExport').hidden = format === 'png';
  $('copyExport').disabled = restricted || exportBusy;
  $('downloadExport').disabled = restricted || exportBusy;
  $('downloadExport').textContent = exportBusy ? '生成中…' : '保存';
  $('exportNote').textContent = restricted ? '新しい書式を保持できない形式です。MarkdownまたはJSONを選択してください。' : {
    markdown:'見出しと箇条書き。矢印は含まれません。全情報の保存にはJSONを使用してください。',
    opml:'対応するアウトライナーで再利用できます。見出しの書式は保持されません。完全な保存にはJSONを使用してください。',
    json:'タイトルと階層を保持するtotonouの編集用形式です。',
    svg:'マインドマップ全体をベクター画像で保存します。',
    png:'マインドマップ全体をPNG画像で保存します。大きなマップは自動縮小します。'
  }[format] + (VISUAL_EXPORTS.has(format) ? ' 注釈本文は画像に表示されません。再編集用にはMarkdownまたはJSONを保存してください。' : '');
}
$('exportFormat').onchange = syncExportFormat;
$('copyExport').onclick = () => {
  const format = $('exportFormat').value;
  if (!exportBusy && !$('copyExport').disabled && EXPORT_FORMATS[view].includes(format) && format !== 'png') {
    copy(exportData(format)[0]);
  }
};
/** @brief 現在の文書を選択形式のファイルとして保存する。 */
async function downloadDocument() {
  if (exportBusy || $('downloadExport').disabled) return;
  const format = $('exportFormat').value;
  if (!EXPORT_FORMATS[view].includes(format)) return;
  const request = ++exportRequest;
  const filename = doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'untitled';
  let exportError = '';
  try {
    let blob, extension;
    if (format === 'png') {
      exportBusy = true;
      syncExportFormat();
      const svg = documentSvg();
      blob = await ImageExport.create(svg);
      extension = format;
    } else {
      const [content,ext,mime] = exportData(format);
      blob = new Blob([content],{type:mime+';charset=utf-8'});
      extension = ext;
    }
    if (request !== exportRequest || !$('exportDialog').open) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename+'.'+extension;
    document.body.append(link);
    link.click();
    link.remove();
    // モバイルブラウザがダウンロードを開始する余裕を確保する。
    setTimeout(() => URL.revokeObjectURL(url),30000);
    if (format==='json' || (format==='markdown' && !doc.crossLinks?.length) || (format==='opml' && ![...Tree.headingPlan(doc.roots).values()].some(Boolean))) {
      saved = contentKey;
    }
    $('exportDialog').close();
    refreshStatus();
    notify('エクスポートを開始しました。');
  } catch (error) {
    if (request === exportRequest && $('exportDialog').open) {
      exportError = error.message + ' SVGでの保存もお試しください。';
      notify(error.message,true);
    }
  } finally {
    exportBusy = false;
    syncExportFormat();
    if (exportError && $('exportDialog').open) {
      $('exportNote').textContent = exportError;
    }
  }
}
$('downloadExport').onclick = downloadDocument;
/** @brief 印刷準備を解除し、印刷用の文書を破棄する。 */
function resetPrintDocument() {
  printRequest++;
  printingDocument = false;
  printBusy = false;
  document.body.classList.remove('print-document');
  $('printDocument').replaceChildren();
  $('printExport').disabled = false;
  $('printExport').title = '印刷・PDF保存';
}
/** @brief A4の印刷領域にマップ全体が収まる寸法を求める。
 * @param [in] width マップの幅
 * @param [in] height マップの高さ
 * @return 印刷寸法（mm） */
function mapPrintSize(width,height) {
  const MAX_WIDTH_MM = 177, MAX_HEIGHT_MM = 263;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error('マップの寸法が正しくありません。');
  const scale = Math.min(MAX_WIDTH_MM/width,MAX_HEIGHT_MM/height);
  return {width:width*scale,height:height*scale};
}
/** @brief 現在の文書を整形し、読み込み待ちの画像を取得する。
 * @param [in,out] target 印刷用領域
 * @return 画像の読み込みPromise配列 */
function preparePrintDocument(target) {
  if (view === 'markdown') {
    if (!Preview.render(target,Tree.toMarkdown(doc))) throw Error('文書の表示上限を超えているか、形式が正しくありません。');
    return Array.from(target.querySelectorAll('img')).filter(image=>!image.complete || !image.naturalWidth).map(image=>image.decode());
  }
  // 既存のSVG出力を再利用し、ズームや選択に依存せず全体を印刷する。
  const parsed = new DOMParser().parseFromString(documentSvg(),'image/svg+xml');
  if (parsed.querySelector('parsererror')) throw Error('マップを印刷用に変換できません。');
  const svg = document.importNode(parsed.documentElement,true);
  const size = mapPrintSize(Number(svg.getAttribute('width')),Number(svg.getAttribute('height')));
  svg.setAttribute('width',size.width+'mm');
  svg.setAttribute('height',size.height+'mm');
  svg.classList.add('print-map');
  target.replaceChildren(svg);
  return Array.from(svg.querySelectorAll('image'),element=>{
    const image = new Image();
    image.src = element.getAttribute('href');
    return image.decode();
  });
}
/** @brief 現在の表示モードの内容だけを印刷する。 */
async function printCurrentDocument() {
  if (printBusy || exportBusy || !flush()) return;
  resetPrintDocument();
  const request = ++printRequest;
  const button = $('printExport');
  printBusy = true;
  button.disabled = true;
  button.title = '印刷準備中';
  try {
    if (typeof window.print !== 'function') throw Error('印刷機能に対応していません。');
    const images = preparePrintDocument($('printDocument'));
    if (images.length) {
      await Promise.all(images);
    }
    if (request !== printRequest) return;
    printingDocument = true;
    document.body.classList.add('print-document');
    // 画像待ちがなければユーザー操作内で同期的に印刷を開始する。
    window.print();
  } catch (error) {
    if (request === printRequest) {
      resetPrintDocument();
      notify(error.message + ' 通常のブラウザでお試しください。',true);
    }
  }
}
$('printExport').onclick = printCurrentDocument;
window.addEventListener('afterprint',()=>{
  if (printingDocument) resetPrintDocument();
});
$('exportDialog').addEventListener('close', () => { exportRequest++; });
// afterprintが通知されない場合も、次の操作で元の表示に戻す。
document.addEventListener('pointerdown',()=>{
  if (printingDocument || printBusy) resetPrintDocument();
});
document.addEventListener('keydown',()=>{
  if (printingDocument || printBusy) resetPrintDocument();
});
/** @brief 未保存の文書または未確定ダイアログがあるか判定する。
 * @retval true 保護すべき入力あり
 * @retval false 保護すべき入力なし */
function hasUnprotectedInput() {
  return dirty() || ['noteDialog','tableDialog','blockDialog','importDialog'].some(id=>$(id).open);
}
window.addEventListener('beforeunload', event => {
  const recovered = persistRecovery();
  if ((!recovered && hasUnprotectedInput()) || $('importDialog').open) {
    event.preventDefault(); event.returnValue = '';
  }
});
/** @brief Markdownソースに箇条書き操作を適用する。
 * @param [in] command 編集コマンド
 * @param [in] result 計算済みの編集結果（省略時は計算する） */
function applyMarkdownCommand(command, result = null) {
  const editor = $('markdownText');
  if (view !== 'markdown') return;
  result ??= MarkdownEdit.apply(editor.value, editor.selectionStart, editor.selectionEnd, command);
  if (!result || result.source === editor.value) return;
  const change = MarkdownEdit.changedRange(editor.value, result.source);
  editor.focus({preventScroll:true});
  editor.setSelectionRange(change.start, change.end);
  if (!document.execCommand(change.text ? 'insertText' : 'delete', false, change.text)) {
    editor.setRangeText(change.text, change.start, change.end, 'end');
    editor.oninput();
  }
  editor.setSelectionRange(result.start, result.end);
}
/** @brief 装飾パネルを閉じ、古い選択範囲を破棄する。 */
function closeInlinePanel() {
  inlineTarget = null;
  $('inlinePanel').hidden = true;
}
/** @brief タッチ操作の選択確認を停止し、対象の編集欄を解除する。 */
function resetInlineTouch() {
  if (inlineRetry !== null) {
    clearTimeout(inlineRetry);
    inlineRetry = null;
  }
  inlineTouchEditor = null;
  inlineTouchButton = null;
  closeInlinePanel();
}
/** @brief 編集欄から本文の選択位置を取得する。
 * @return 編集欄、原文、選択位置、またはnull */
function inlineEditSelection() {
  if (composingNode || markdownComposing || document.querySelector('dialog[open]')) return null;
  const editor = view === 'markdown' ? $('markdownText') : editingLabel;
  if (!editor || !editor.isConnected) return null;
  // iOSの文字選択メニュー表示中は一時的にフォーカスが外れる場合がある。
  const ownsFocus = document.activeElement === editor;
  if (!ownsFocus && (KEYBOARD_POINTER.matches || inlineTouchEditor !== editor || (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement))) return null;
  if (view === 'markdown') {
    if (editor.selectionStart === editor.selectionEnd) return null;
    return {editor,source:editor.value,start:editor.selectionStart,end:editor.selectionEnd};
  }
  if (selected === DOCUMENT_ROOT_ID) return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
  const prefix = document.createRange();
  prefix.selectNodeContents(editor);
  prefix.setEnd(range.startContainer,range.startOffset);
  const start = prefix.toString().length;
  return {editor,source:editor.textContent,start,end:start+range.toString().length};
}
/** @brief 文字装飾パネルを表示領域に配置する。 */
function positionInlinePanel() {
  const panel = $('inlinePanel');
  if (panel.hidden || !inlineTarget) return;
  const visual = window.visualViewport;
  const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0;
  const width = visual?.width ?? innerWidth, height = visual?.height ?? innerHeight;
  const rect = inlineTarget.editor.getBoundingClientRect();
  const compact = !KEYBOARD_POINTER.matches;
  const selectionRect = !compact && view === 'map' && window.getSelection()?.rangeCount ? window.getSelection().getRangeAt(0).getBoundingClientRect() : rect;
  const x = compact ? left+width/2 : (selectionRect.left+selectionRect.right)/2;
  const y = compact ? top+height-panel.offsetHeight-12 : selectionRect.top-panel.offsetHeight-8;
  panel.style.left = Math.max(left+8,Math.min(left+width-panel.offsetWidth-8,x-panel.offsetWidth/2))+'px';
  panel.style.top = Math.max(top+8,Math.min(top+height-panel.offsetHeight-8,y))+'px';
}
/** @brief 選択時のみ利用可能な装飾を表示する。 */
function syncInlinePanel() {
  if (inlineTouchButton) return;
  const target = inlineEditSelection();
  if (target && inlineTarget && target.editor === inlineTarget.editor && target.source === inlineTarget.source && target.start === inlineTarget.start && target.end === inlineTarget.end && !$('inlinePanel').hidden) {
    positionInlinePanel();
    return;
  }
  const range = target && MarkdownEdit.inlineSelection(target.source,target.start,target.end,view==='markdown');
  if (!range) {
    closeInlinePanel();
    return;
  }
  const buttons = $('inlinePanel').querySelectorAll('[data-inline-format]');
  let available = false;
  for (const button of buttons) {
    const kind = button.dataset.inlineFormat;
    button.disabled = !MarkdownEdit.formatInline(range,kind);
    const active = range.kind === kind || (range.kind === 'boldItalic' && ['bold','italic'].includes(kind));
    button.setAttribute('aria-pressed',String(active));
    available ||= !button.disabled;
  }
  if (!available) {
    closeInlinePanel();
    return;
  }
  inlineTarget = {...target,range};
  $('inlinePanel').hidden = false;
  positionInlinePanel();
}
/** @brief 選択イベントを描画フレーム単位にまとめる。 */
function scheduleInlinePanel() {
  if (inlineFrame !== null) return;
  inlineFrame = requestAnimationFrame(() => {
    inlineFrame = null;
    syncInlinePanel();
  });
}
/** @brief タッチ端末で遅れて通知される文字選択を短時間だけ再確認する。
 * @param [in] event タッチまたは選択イベント */
function retryInlineSelection(event) {
  if (KEYBOARD_POINTER.matches) return;
  const editor = view === 'markdown' ? $('markdownText') : editingLabel;
  if (!editor) return;
  if (event.target === editor || editor.contains(event.target)) {
    inlineTouchEditor = editor;
  }
  if (inlineTouchEditor !== editor) return;
  if (inlineRetry !== null) {
    clearTimeout(inlineRetry);
  }
  let remaining = 5;
  const retry = () => {
    inlineRetry = null;
    if (inlineTouchEditor !== editor || !editor.isConnected || (view === 'markdown' ? $('markdownText') : editingLabel) !== editor || document.hidden) return;
    syncInlinePanel();
    if (--remaining > 0) {
      inlineRetry = setTimeout(retry,150);
    }
  };
  scheduleInlinePanel();
  inlineRetry = setTimeout(retry,100);
}
/** @brief ノードのプレーンテキスト内の選択範囲を設定する。
 * @param [in] editor 編集要素
 * @param [in] start 開始位置
 * @param [in] end 終了位置
 * @retval true 選択成功
 * @retval false 選択範囲が存在しない */
function selectInlineOffsets(editor,start,end) {
  const walker = document.createTreeWalker(editor,NodeFilter.SHOW_TEXT);
  let offset = 0, first = null, last = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent.length;
    if (!first && start <= offset+length) {
      first = [node,start-offset];
    }
    if (end <= offset+length) {
      last = [node,end-offset];
      break;
    }
    offset += length;
  }
  if (!first || !last) return false;
  const range = document.createRange();
  range.setStart(...first); range.setEnd(...last);
  const selection = window.getSelection();
  selection.removeAllRanges(); selection.addRange(range);
  return true;
}
/** @brief 選択した文字列に装飾を適用する。
 * @param [in] command 装飾コマンド */
function applyInlineFormat(command) {
  const target = inlineTarget;
  if (!target || composingNode || markdownComposing) return;
  const editor = target.editor;
  const markdown = view === 'markdown';
  if (editor !== (markdown ? $('markdownText') : editingLabel) || target.source !== (markdown ? editor.value : editor.textContent)) {
    closeInlinePanel();
    return;
  }
  const result = MarkdownEdit.formatInline(target.range,command);
  if (!result) return;
  if (markdown) {
    applyMarkdownCommand(command,result);
  } else {
    const change = MarkdownEdit.changedRange(target.source,result.source);
    editor.focus({preventScroll:true});
    if (!selectInlineOffsets(editor,change.start,change.end) || !document.execCommand(change.text ? 'insertText' : 'delete',false,change.text) || editor.textContent !== result.source) {
      editor.textContent = result.source;
    }
    ensureEditorTrailingLine(editor);
    selectInlineOffsets(editor,result.start,result.end);
    refreshStatus();
  }
  syncInlinePanel();
}
const inlinePanel = $('inlinePanel');
inlinePanel.addEventListener('pointerdown',event=>event.preventDefault());
inlinePanel.addEventListener('mousedown',event=>event.preventDefault());
// タッチの開始時に選択範囲を維持し、ネイティブメニューによるフォーカス移動を防ぐ。
inlinePanel.addEventListener('touchstart',event=>{
  const button = event.target.closest('[data-inline-format]');
  if (!button || button.disabled || !inlineTarget || event.touches.length !== 1) return;
  event.preventDefault();
  inlineTouchButton = button;
},{passive:false});
inlinePanel.addEventListener('touchend',event=>{
  const button = inlineTouchButton;
  if (!button) return;
  event.preventDefault();
  inlineTouchButton = null;
  const touch = event.changedTouches[0];
  if (touch && button.contains(document.elementFromPoint(touch.clientX,touch.clientY))) {
    applyInlineFormat(button.dataset.inlineFormat);
  } else {
    syncInlinePanel();
  }
},{passive:false});
inlinePanel.addEventListener('touchcancel',()=>{
  inlineTouchButton = null;
  syncInlinePanel();
});
for (const button of inlinePanel.querySelectorAll('[data-inline-format]')) {
  button.onclick = () => applyInlineFormat(button.dataset.inlineFormat);
}
document.addEventListener('selectionchange',scheduleInlinePanel);
document.addEventListener('pointerup',scheduleInlinePanel);
document.addEventListener('keyup',scheduleInlinePanel);
document.addEventListener('focusin',event=>{
  const editor = view === 'markdown' ? $('markdownText') : editingLabel;
  if (!KEYBOARD_POINTER.matches && editor && event.target === editor) {
    inlineTouchEditor = editor;
    retryInlineSelection(event);
  } else if (event.target !== editor && !inlinePanel.contains(event.target)) {
    resetInlineTouch();
  }
  scheduleInlinePanel();
});
document.addEventListener('touchstart',event=>{
  if (inlinePanel.contains(event.target)) return;
  const editor = view === 'markdown' ? $('markdownText') : editingLabel;
  if (!editor || !editor.contains(event.target)) {
    resetInlineTouch();
  } else {
    inlineTouchEditor = editor;
  }
},{passive:true});
document.addEventListener('touchend',retryInlineSelection,{passive:true});
document.addEventListener('touchcancel',retryInlineSelection,{passive:true});
document.addEventListener('selectionchange',retryInlineSelection);
$('markdownText').addEventListener('select',scheduleInlinePanel);
$('markdownText').addEventListener('selectionchange',scheduleInlinePanel);
$('markdownText').addEventListener('select',retryInlineSelection);
$('markdownText').addEventListener('selectionchange',retryInlineSelection);
$('markdownText').addEventListener('compositionstart',()=>{ markdownComposing=true; closeInlinePanel(); });
$('markdownText').addEventListener('compositionend',()=>{ markdownComposing=false; scheduleInlinePanel(); });
window.addEventListener('scroll',positionInlinePanel,true);
window.addEventListener('resize',positionInlinePanel);
window.visualViewport?.addEventListener('resize',positionInlinePanel);
window.visualViewport?.addEventListener('scroll',positionInlinePanel);
/** @brief Markdown編集中の階層・行操作。
 * @param [in] event キーボードイベント */
function handleMarkdownKey(event) {
  if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.repeat) return;
  let command;
  if (event.key === 'Tab' && !event.altKey) {
    command = event.shiftKey ? 'outdent' : 'indent';
  } else if (event.key === 'Enter' && !event.altKey) {
    command = event.shiftKey ? 'break' : 'enter';
  } else if (event.altKey && !event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    command = event.key === 'ArrowUp' ? 'up' : 'down';
  }
  if (!command) return;
  const editor = $('markdownText');
  const result = MarkdownEdit.apply(editor.value, editor.selectionStart, editor.selectionEnd, command);
  if (!result) return;
  event.preventDefault();
  applyMarkdownCommand(command, result);
}
/** @brief 非表示時に未実行のプレビューをキャンセルする。 */
function cancelPreview() {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
}
/** @brief 現在のソースを描画する。モード外・同じソースでは処理しない。 */
function updatePreview() {
  cancelPreview();
  if (view !== 'markdown') return;
  const source = $('markdownText').value;
  if (source === previewSource) return;
  try {
    Preview.render($('markdownPreview'), MarkdownEdit.expandImages(source, imageRefs));
  } catch (error) {
    $('markdownPreview').textContent = error.message;
  }
  previewSource = source;
}
/** @brief 入力停止後のみプレビューを更新する。 */
function schedulePreview() {
  cancelPreview();
  if (view !== 'markdown') return;
  previewTimer = setTimeout(updatePreview, PREVIEW_DELAY_MS);
}
/** @brief Markdown表示中はプレビューとソースの高さを更新する。 */
function syncMarkdownPreview() {
  cancelPreview();
  if (view !== 'markdown') {
    cancelMarkdownHeight();
    return;
  }
  updatePreview();
  scheduleMarkdownHeight();
}
/** @brief 予約済みの高さ計算をキャンセルする。 */
function cancelMarkdownHeight() {
  if (markdownHeightFrame !== null) {
    cancelAnimationFrame(markdownHeightFrame);
    markdownHeightFrame = null;
  }
}
/** @brief 表示中のソース欄の高さを折り返しを含めた内容に合わせる。 */
function resizeMarkdownSource() {
  markdownHeightFrame = null;
  const source = $('markdownText');
  if (view !== 'markdown') return;
  source.classList.toggle('has-long-line', /^.{1201}/m.test(source.value));
  source.style.minHeight = '0px';
  source.style.height = '0px';
  const border = source.offsetHeight - source.clientHeight;
  const height = Math.max(120, source.scrollHeight + border);
  source.style.height = '';
  source.style.minHeight = height + 'px';
}
/** @brief 描画フレーム単位で高さ計算をまとめる。 */
function scheduleMarkdownHeight() {
  cancelMarkdownHeight();
  if (view !== 'markdown') return;
  markdownHeightFrame = requestAnimationFrame(resizeMarkdownSource);
}
/** @brief ノードの編集状態を解除し、通常表示に戻す。 */
function detachNodeEditor() {
  if (!editingLabel) return;
  resetInlineTouch();
  editorEvents.abort();
  editorEvents = null;
  editingLabel.removeAttribute('contenteditable');
  editingLabel.removeAttribute('aria-multiline');
  editingLabel.removeAttribute('enterkeyhint');
  delete editingLabel.dataset.editingTask;
  editingLabel.setAttribute('role', 'button');
  editingLabel.classList.remove('inline-node-editor');
  editingLabel.replaceChildren(...originalDisplayNodes);
  if (editorBaseLayout && layout!==editorBaseLayout) {
    applyMapGeometry(editorBaseLayout);
  }
  editorBaseLayout = null;
  editorBaseNodes = null;
  originalDisplayNodes = [];
  editingLabel = null;
  editingTask = null;
  composingNode = false;
}
/** @brief 選択ノードそのものをプレーンテキスト編集可能にする。 */
function attachNodeEditor() {
  const label = selectedElement;
  if (!label || editingLabel === label) return;
  detachNodeEditor();
  editingLabel = label;
  editorBaseLayout = layout;
  originalDisplayNodes = Array.from(label.childNodes);
  // チェック記法は本文から分離し、編集開始時の状態と表記を保持する。
  const task = label.querySelector('input[type="checkbox"]') ? Tree.taskInfo(selectedText) : null;
  editingTask = task ? {...task, prefix:selectedText.slice(0, selectedText.length - task.body.length)} : null;
  if (editingTask) {
    label.dataset.editingTask = String(editingTask.checked);
  }
  label.textContent = pendingAddition ? '' : editingTask?.body ?? selectedText;
  ensureEditorTrailingLine(label);
  label.setAttribute('contenteditable', 'plaintext-only');
  label.setAttribute('role', 'textbox');
  label.setAttribute('aria-multiline', String(canBreakNode()));
  label.setAttribute('enterkeyhint', 'enter');
  label.classList.add('inline-node-editor');
  editorEvents = new AbortController();
  bindEditorEvents(label,{signal:editorEvents.signal});
}
/** @brief 入力中のノードだけで編集イベントを受け取る。
 * @param [in] element 編集するノード
 * @param [in] options 編集終了時にリスナーをまとめて解除するための登録オプション */
function bindEditorEvents(element, options) {
  element.addEventListener('input', refreshStatus, options);
  element.addEventListener('compositionstart', () => {
    composingNode = true;
    syncEditingWell();
    closeInlinePanel();
  }, options);
  element.addEventListener('compositionend', () => {
    composingNode = false;
    refreshStatus();
    scheduleInlinePanel();
  }, options);
  element.addEventListener('beforeinput', event => {
    if (event.defaultPrevented) return;
    if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      event.preventDefault();
      if (!composingNode && !event.isComposing) {
        advanceNodeEdit();
      }
    } else if (event.inputType === 'insertFromDrop') {
      event.preventDefault();
    }
  }, options);
  element.addEventListener('paste', event => {
    event.preventDefault();
    const raw = event.clipboardData?.getData('text/plain') ?? '';
    const text = canBreakNode() ? raw.replace(/\r\n?/g,'\n') : raw.replace(/[\r\n]+/g,' ');
    if (text) {
      const editor=editingLabel;
      const selection=window.getSelection();
      if (!selection?.rangeCount) return;
      const range=selection.getRangeAt(0);
      if (!editor.contains(range.startContainer)||!editor.contains(range.endContainer)) return;
      const prefix=document.createRange();
      prefix.selectNodeContents(editor); prefix.setEnd(range.startContainer,range.startOffset);
      const start=prefix.toString().length,end=start+range.toString().length;
      const expected=editor.textContent.slice(0,start)+text+editor.textContent.slice(end);
      if (!document.execCommand('insertText',false,text) || editor.textContent!==expected) {
        editor.textContent=expected;
        ensureEditorTrailingLine(editor);
        selectInlineOffsets(editor,start+text.length,start+text.length);
      }
      refreshStatus();
    }
  }, options);
  element.addEventListener('drop', event => {
    event.preventDefault();
  }, options);
  element.addEventListener('blur',finishAfterKeyboardDismissal,options);
  element.addEventListener('compositionend',finishAfterKeyboardDismissal,options);
  element.addEventListener('selectionchange',scheduleInlinePanel,options);
  element.addEventListener('selectionchange',retryInlineSelection,options);
}
let editorBaseLayout = null;
let editorBaseNodes = null;
/** @brief 既存のDOMを再生成せずにマップの配置を更新する。
 * @param [in] next 新しいマップ配置 */
function applyMapGeometry(next) {
  const world = $('mapWorld');
  const svg = world.querySelector(':scope > svg');
  if (!svg) return;
  const previous = layout;
  layout = next;
  world.style.width = next.width+'px'; world.style.height = next.height+'px';
  svg.setAttribute('width',next.width); svg.setAttribute('height',next.height);
  // 編集中の再配置ではノードの順序が保たれる。位置・寸法が変わったノードだけDOMへ反映する。
  const positions = new Map();
  next.nodes.forEach((node,index) => {
    const old = previous.nodes[index];
    if (node.x !== old.x || node.y !== old.y || node.w !== old.w || node.h !== old.h) {
      positions.set(node.id ?? DOCUMENT_ROOT_ID,node);
    }
  });
  for (const el of world.querySelectorAll('[data-node-id],[data-branch-id],[data-well-id],[data-note-node-id]')) {
    const node = positions.get(el.dataset.nodeId??el.dataset.branchId??el.dataset.wellId??el.dataset.noteNodeId);
    if (!node) continue;
    if (el.dataset.nodeId) {
      Object.assign(el.style,{left:node.x+'px',top:node.y+'px',width:node.w+'px',height:node.h+'px'});
    } else if (el.dataset.branchId || el.dataset.wellId) {
      Object.assign(el.style,{left:(node.x+node.w+4)+'px',top:(node.y+node.h/2)+'px'});
    } else {
      positionNote(el,node);
    }
  }
  applyZoom();
  updateFocusPaths();
}
/** @brief 入力文字列の全行が見える高さを計測し、周囲のノードと接続線を追従させる。 */
function resizeNodeEditor() {
  const editor = editingLabel;
  if (!editor || !editorBaseLayout || view!=='map') return;
  if (!editorBaseNodes) {
    editorBaseNodes = new Map(editorBaseLayout.nodes.map(node=>[node.id??DOCUMENT_ROOT_ID,node]));
  }
  const base = editorBaseNodes.get(selected);
  if (!base) return;
  const current = layout.nodes.find(node=>(node.id??DOCUMENT_ROOT_ID)===selected);
  if (!current) return;
  const style = getComputedStyle(editor);
  const draft = editor.textContent;
  const original = editingTask?.body ?? selectedText;
  const viewport = $('viewport'), before = editor.getBoundingClientRect();
  editor.style.width = draft === original ? base.w+'px' : 'max-content';
  editor.style.minWidth = Tree.MIN_NODE_WIDTH+'px';
  editor.style.maxWidth = nodeMaxWidth+'px';
  const padding = parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth);
  const lineHeight = parseFloat(style.lineHeight) || 20;
  editor.style.height = 'auto';
  const w = editor.offsetWidth;
  const required = Math.ceil(Math.max(editor.offsetHeight,draft.split('\n').length*lineHeight+padding));
  const h = Math.max(draft === original ? base.h : 48,required);
  editor.style.width = w+'px';
  editor.style.height = h+'px';
  editor.style.minWidth = '';
  editor.style.maxWidth = '';
  if (w===current.w && h===current.h) {
    positionNodeEditPanel();
    return;
  }
  applyMapGeometry(layoutDocument(collapsedNodes,{id:selected,w,h,baseNodes:editorBaseNodes}));
  const after = editor.getBoundingClientRect();
  viewport.scrollLeft += after.left-before.left;
  viewport.scrollTop += after.top-before.top;
  positionNodeEditPanel();
}
/** @brief 入力を確定して子を追加できる状態か。
 * @retval true 空欄・IME変換中ではない入力
 * @retval false 追加を抑止する状態 */
function canAddEditingChild() {
  return Boolean(editingNode && editingLabel && !composingNode && !emptyNodeInput(editingLabel.textContent));
}
/** @brief 編集中の末端ノードのWellを有効にする。 */
function syncEditingWell() {
  const world = $('mapWorld');
  const previous = world.querySelector('.editing-well');
  const well = editingNode && selected ? world.querySelector('[data-well-id="'+selected+'"]') : null;
  if (previous && previous !== well) {
    previous.classList.remove('editing-well');
    previous.removeAttribute('aria-disabled');
  }
  if (well) {
    well.classList.add('editing-well');
    well.setAttribute('aria-disabled',String(!canAddEditingChild()));
  }
}
/** @brief 指定した枝に含まれるノードの集合を作る。
 * @param [in] roots 文書の項目配列
 * @param [in] id 枝の起点
 * @return 枝のノードID集合、またはnull */
function branchFocusMembers(roots,id) {
  const item = id && Tree.find(roots,id)?.item;
  if (!item) return null;
  const result = new Set(), stack = [item];
  while (stack.length) {
    const node = stack.pop();
    result.add(node.id);
    stack.push(...node.children);
  }
  return result;
}
/** @brief 接続線を通常表示と淡色表示に分ける。 */
function updateFocusPaths() {
  const svg = $('mapWorld').querySelector(':scope > svg');
  if (!layout || !svg) return;
  for (const [kind,edges,makePath] of [['tree-links',layout.edges,Tree.edgePath],['cross-links',layout.crossLinks,Tree.crossPath]]) {
    const normal = svg.querySelector('.'+kind);
    if (!normal) continue;
    let dim = svg.querySelector('.focus-'+kind);
    if (!focusMembers) {
      normal.setAttribute('d',edges.map(makePath).join(' '));
      dim?.remove();
      continue;
    }
    const active = [], faded = [];
    for (const edge of edges) {
      const list = focusMembers.has(edge.from.id) && focusMembers.has(edge.to.id) ? active : faded;
      list.push(makePath(edge));
    }
    if (!dim) {
      dim = normal.cloneNode(false);
      dim.setAttribute('class','focus-'+kind+' focus-dim');
      svg.insertBefore(dim,normal);
    }
    normal.setAttribute('d',active.join(' '));
    dim.setAttribute('d',faded.join(' '));
  }
}
/** @brief フォーカス対象を選択状態から独立して維持する。対象が消失した場合のみ解除する。
 * @param [in] refresh 対象または表示中の文書が変わったか */
function syncBranchFocus(refresh) {
  const world = $('mapWorld'), button = $('focusBranch');
  if (refresh) {
    const members = branchFocusMembers(doc.roots,focusRoot);
    if (!members) {
      focusRoot = null;
    }
    focusMembers = view==='map' ? members : null;
  }
  button.disabled = view!=='map' || Boolean(linkSource) || (!focusRoot && (!selected || selected===DOCUMENT_ROOT_ID));
  button.setAttribute('aria-pressed',String(Boolean(focusRoot)));
  if (!refresh || (!focusMembers && !world.classList.contains('focus-active'))) return;
  world.classList.toggle('focus-active',Boolean(focusMembers));
  for (const element of world.querySelectorAll('[data-node-id],[data-well-id],[data-branch-id],[data-note-node-id]')) {
    const id = element.dataset.nodeId ?? element.dataset.wellId ?? element.dataset.branchId ?? element.dataset.noteNodeId;
    element.classList.toggle('focus-dim',Boolean(focusMembers && !focusMembers.has(id)));
  }
  updateFocusPaths();
}
/** @brief 選択した枝のフォーカスを切り替える。解除時は選択状態に依存しない。 */
function toggleBranchFocus() {
  if (view!=='map' || linkSource || nodeDrag?.active || pinch || (!focusRoot && (!selected || selected===DOCUMENT_ROOT_ID))) return;
  if (focusRoot) {
    focusRoot = null;
  } else {
    if (!flush() || !Tree.find(doc.roots,selected)) return;
    focusRoot = selected;
  }
  syncBranchFocus(true);
}
$('focusBranch').onclick = toggleBranchFocus;
/** @brief マウス中心で十分な画面幅がある場合は全操作を直接表示する。
 * @retval true 横並びのPC用パネル
 * @retval false コンパクトなパネル */
function wideNodePanel() {
  return KEYBOARD_POINTER.matches && !COMPACT_VIEW.matches;
}
/** @brief 入力方式と画面幅に応じてパネルの表示状態だけを更新する。 */
function syncNodePanelMode() {
  const panel = $('contextPanel'), available = !panel.hidden, wide = wideNodePanel();
  const trigger = $('nodeMenuTrigger');
  if (wide || !available || linkSource) {
    nodeMenuOpen = false;
  }
  panel.classList.toggle('wide-actions',wide);
  $('otherActions').hidden = !available || Boolean(linkSource) || (!wide && !nodeMenuOpen);
  trigger.hidden = !available || (wide && !linkSource);
  trigger.setAttribute('aria-expanded',String(available && !wide && nodeMenuOpen));
  $('nodeLineBreak').hidden = Boolean(linkSource);
  $('nodeLineBreak').disabled = !editingLabel || !canBreakNode();
}
/** @brief iOSのノード入力中だけページ倍率の自動変更を抑止する。 */
function syncNodeInputViewport() {
  const meta = document.querySelector('meta[name="viewport"]');
  if (!meta) return;
  const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  if (editingLabel && COMPACT_VIEW.matches && appleTouch) {
    // ユーザーがページを拡大済みの場合は倍率を上書きしない。
    if (nodeInputViewportContent!==null || Math.abs((window.visualViewport?.scale ?? 1)-1)>.01) return;
    nodeInputViewportContent = meta.content;
    meta.content = nodeInputViewportContent+',minimum-scale=1,maximum-scale=1';
  } else if (nodeInputViewportContent!==null) {
    meta.content = nodeInputViewportContent;
    nodeInputViewportContent = null;
  }
}
/** @brief 選択項目に応じて操作パネルを表示する。
 * @param [in] redraw マップまたは文書を再描画したか */
function syncContext(redraw = false) {
  if (editingNode) {
    attachNodeEditor();
  } else {
    detachNodeEditor();
  }
  syncNodeInputViewport();
  const available = view === 'map' && Boolean(selectedElement);
  $('contextPanel').hidden = !available;
  $('contextPanel').classList.toggle('link-active',Boolean(linkSource));
  syncNodePanelMode();
  const trigger = $('nodeMenuTrigger');
  trigger.title = linkSource ? '接続を取り消す' : 'その他の操作';
  trigger.setAttribute('aria-label',trigger.title);
  trigger.firstElementChild.innerHTML = linkSource ? '<path d="M6 6l12 12M18 6L6 18"/>' : '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>';
  for (const id of ['copyNode','pasteNode','editNote','remove']) {
    $(id).hidden = Boolean(linkSource);
  }
  $('mapWorld').classList.toggle('editing-node',editingNode);
  syncEditingWell();
  const link = $('crossLink');
  const item = Tree.find(doc.roots,selected)?.item;
  const changeable = Tree.isTextNode(item);
  $('copyNode').disabled = !item || Boolean(linkSource);
  $('pasteNode').disabled = !selected || Boolean(linkSource);
  $('pasteInternalNode').hidden = !copiedBranch || !selected || Boolean(linkSource);
  $('editNote').disabled = !changeable && selected !== DOCUMENT_ROOT_ID;
  $('editNote').setAttribute('aria-pressed', String(Boolean(selected === DOCUMENT_ROOT_ID ? doc.note : item?.note)));
  if (!linkTargets) {
    linkTargets = Tree.arrowTargets(doc.roots);
  }
  const targets = selected ? linkTargets : new Set();
  link.disabled = targets.size === 0 || (targets.size === 1 && targets.has(selected));
  link.setAttribute('aria-pressed',String(Boolean(linkSource)));
  const world = $('mapWorld');
  world.classList.toggle('link-selecting',Boolean(linkSource));
  if (linkSource) {
    for (const element of world.querySelectorAll('[data-node-id]')) {
      element.classList.toggle('link-target', element.dataset.nodeId !== linkSource && targets.has(element.dataset.nodeId));
    }
  }
  const heading = selected === DOCUMENT_ROOT_ID || Boolean(layout?.nodes.find(node => node.id === selected)?.heading);
  const format = selected === DOCUMENT_ROOT_ID ? 'heading' : changeable ? Tree.nodeFormat(item, heading) : null;
  for (const button of document.querySelectorAll('[data-node-format]')) {
    const kind = button.dataset.nodeFormat;
    button.disabled = !changeable || heading;
    button.setAttribute('aria-pressed', String(kind === format));
    button.title = heading && changeable ? '見出しの書式はMarkdown側で変更してください' : button.getAttribute('aria-label');
  }
  document.body.classList.toggle('context-open',available);
  syncImageAction();
  syncBranchFocus(redraw);
  positionContext();
  positionNodeEditPanel();
}
let noteDraft = null;
/** @brief 指定ノードの注釈を編集する。
 * @param [in] id ノードID */
function openNoteEditor(id) {
  if (view !== 'map' || linkSource || !id || !flush() || !selectNode(id)) return;
  const item = id === DOCUMENT_ROOT_ID ? doc : Tree.find(doc.roots, id)?.item;
  if (id !== DOCUMENT_ROOT_ID && !Tree.isTextNode(item)) return;
  noteDraft = id;
  $('noteText').value = item.note ?? '';
  $('noteError').textContent = '';
  $('noteDialog').showModal();
  scheduleRecovery();
}
$('editNote').onclick = () => openNoteEditor(selected);
$('saveNote').onclick = () => {
  if (!noteDraft || noteDraft !== selected) return;
  try {
    const note = Tree.normalizeNote($('noteText').value);
    const item = noteDraft === DOCUMENT_ROOT_ID ? doc : Tree.find(doc.roots, noteDraft)?.item;
    if (!item) throw Error('注釈の対象がありません。');
    if (note !== (item.note ?? '') && !edit(pos => {
      const target = noteDraft === DOCUMENT_ROOT_ID ? doc : pos?.item;
      if (!target) return false;
      if (note) {
        target.note = note;
      } else {
        delete target.note;
      }
    })) {
      throw Error('注釈を保存できません。入力内容を確認してください。');
    }
    $('noteDialog').close();
    focusSelectedNode();
  } catch (error) {
    $('noteError').textContent = error.message;
  }
};
$('noteDialog').addEventListener('close', () => { noteDraft = null; });
/** @brief 選択ノードの操作メニューを開く。
 * @param [in] id ノードID
 * @param [in] focus キーボードから開いた場合にメニューへフォーカスするか */
function openNodeMenu(id, focus = false) {
  if (view !== 'map' || linkSource || (editingNode && id!==selected) || !selectNode(id)) return;
  if (wideNodePanel()) {
    if (focus) {
      $('contextPanel').querySelector('button:not([hidden]):not(:disabled)')?.focus({preventScroll:true});
    }
    return;
  }
  nodeMenuOpen = true; syncContext();
  if (focus) { $('nodeMenuTrigger').focus({preventScroll:true}); }
}
/** @brief 操作メニューを閉じる。
 * @param [in] restoreFocus ノードへフォーカスを戻すか */
function closeNodeMenu(restoreFocus = false) {
  if (!nodeMenuOpen) return;
  nodeMenuOpen = false; syncContext();
  if (restoreFocus) { focusSelectedNode(); }
}
$('nodeMenuTrigger').onclick = () => {
  if (linkSource) { cancelCrossLink(); return; }
  if (wideNodePanel()) return;
  if (nodeMenuOpen) { closeNodeMenu(); } else { openNodeMenu(selected); }
};
$('otherActions').addEventListener('click',event => {
  const action = event.target.closest('button');
  if (action && !action.disabled && action.id !== 'addImage') {
    closeNodeMenu(!editingNode && !document.querySelector('dialog[open]'));
  }
});
document.addEventListener('pointerdown',event => {
  if (nodeMenuOpen && !event.target.closest('#contextPanel,#nodeMenuTrigger,#imageMenu')) { closeNodeMenu(); }
});
/** @brief 長押し候補を解除する。 */
function cancelLongPress() {
  if (!longPress) return;
  clearTimeout(longPress.timer); longPress = null;
}
document.addEventListener('pointermove',event => {
  if (longPress && event.pointerId === longPress.pointerId && Math.hypot(event.clientX-longPress.x,event.clientY-longPress.y) >= TOUCH_DRAG_THRESHOLD) { cancelLongPress(); }
},true);
document.addEventListener('pointerup',cancelLongPress);
document.addEventListener('pointercancel',cancelLongPress);
window.addEventListener('blur',cancelLongPress);
/** @brief 主要パネルとその他メニューを画面内に配置する。 */
function positionContext() {
  const panel = $('contextPanel');
  if (!selectedElement || panel.hidden) return;
  const rect = selectedElement.getBoundingClientRect(), visual = window.visualViewport;
  const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0;
  const width = visual?.width ?? innerWidth, height = visual?.height ?? innerHeight;
  panel.style.maxWidth = Math.max(0,width-16)+'px';
  panel.style.maxHeight = Math.max(0,height-16)+'px';
  const w = panel.offsetWidth, h = panel.offsetHeight;
  const compact = COMPACT_VIEW.matches || !KEYBOARD_POINTER.matches;
  const x = compact ? left+(width-w)/2 : rect.left+(rect.width-w)/2;
  const y = compact ? top+height-h-8 : rect.bottom+8+h<=top+height-8 ? rect.bottom+8 : rect.top-h-8;
  panel.style.left = Math.max(left+8,Math.min(left+width-w-8,x))+'px';
  panel.style.top = Math.max(top+8,Math.min(top+height-h-8,y))+'px';
  panel.style.bottom = 'auto';
}
/** @brief 共通操作パネルの下部余白を確保し、入力位置を可視範囲へ移す。 */
function positionNodeEditPanel() {
  const bar = $('contextPanel'), viewport = $('viewport');
  positionContext();
  if (bar.hidden || !editingLabel || wideNodePanel()) {
    viewport.style.removeProperty('--edit-scroll-space');
    if (viewport.style.paddingBottom) {
      viewport.style.paddingBottom = '';
    }
    if (editingLabel) {
      ensureNodeVisible();
    }
    return;
  }
  const bounds = visibleMapBounds(), rect = viewport.getBoundingClientRect(), barRect = bar.getBoundingClientRect();
  const limit = barRect.right>bounds.left && barRect.left<bounds.right && barRect.bottom>bounds.top ? Math.min(bounds.bottom,barRect.top) : bounds.bottom;
  const padding = Math.max(0,rect.top+viewport.clientTop+viewport.clientHeight-limit);
  if (COMPACT_VIEW.matches) {
    // 下部のスクロール余地はキャンバスの配置・可視領域の寸法から分離する。
    if (viewport.style.paddingBottom) {
      viewport.style.paddingBottom = '';
    }
    const extra = padding>0 ? Math.max(0,viewport.clientHeight-$('mapSizer').offsetHeight)+padding : 0;
    const value = Math.ceil(extra)+'px';
    if (viewport.style.getPropertyValue('--edit-scroll-space')!==value) {
      viewport.style.setProperty('--edit-scroll-space',value);
    }
  } else {
    viewport.style.removeProperty('--edit-scroll-space');
    const value = padding>0 ? Math.ceil(padding)+'px' : '';
    if (viewport.style.paddingBottom!==value) {
      viewport.style.paddingBottom = value;
    }
  }
  if (document.activeElement===editingLabel) {
    ensureNodeVisible();
  }
}
// パネルのタップでは先にフォーカスを外さず、改行・メニュー操作は入力を継続する。
for (const type of ['pointerdown','mousedown']) {
  $('contextPanel').addEventListener(type,event=>{
    if (editingLabel && event.target.closest('button')) {
      event.preventDefault();
    }
  });
}
$('contextPanel').addEventListener('click',event=>{
  const action = event.target.closest('button');
  if (!editingLabel || !action || action.disabled) return;
  if (composingNode) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (action.id==='nodeLineBreak' || action.id==='nodeMenuTrigger') return;
  // 確定によって空欄ノードが消えた場合、別ノードへの誤操作を防ぐ。
  const target = selected, menuWasOpen = nodeMenuOpen;
  if (!flush() || selected!==target) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (menuWasOpen && !wideNodePanel()) {
    nodeMenuOpen = true;
    syncContext();
  }
},true);
let nodeEditPanelFrame = null;
/** @brief キーボードの表示領域の連続変化を描画フレーム単位にまとめる。 */
function scheduleNodeEditPanel() {
  if (nodeEditPanelFrame!==null) return;
  nodeEditPanelFrame = requestAnimationFrame(()=>{
    nodeEditPanelFrame = null;
    positionNodeEditPanel();
  });
}
window.visualViewport?.addEventListener('resize',scheduleNodeEditPanel);
window.visualViewport?.addEventListener('scroll',scheduleNodeEditPanel);
/** @brief 選択項目を編集状態に切り替える。
 * @param [in] selectAll 全文を選択するか（falseの場合は末尾にカーソル） */
function beginNodeEdit(selectAll = true) {
  if (!selectedElement || view === 'markdown') return;
  if (Tree.find(doc.roots,selected)?.item.block) {
    openBlockEditor(true); return;
  }
  if (selected !== DOCUMENT_ROOT_ID && Tree.tableInfo(selectedText)) {
    openTableEditor(true); return;
  }
  if (selected !== DOCUMENT_ROOT_ID && Tree.imageInfo(selectedText)) {
    notify('画像は削除・移動できます。文字ノードとしては編集できません。');
    return;
  }
  editingNode = true;
  syncContext();
  if (!editingLabel) {
    editingNode = false;
    return;
  }
  editingLabel.focus({preventScroll:true});
  const range = document.createRange();
  range.selectNodeContents(editingLabel);
  if (!selectAll) {
    range.collapse(false);
  }
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  if (!KEYBOARD_POINTER.matches) {
    inlineTouchEditor = editingLabel;
    retryInlineSelection({target:editingLabel});
  }
  scheduleInlinePanel();
  positionNodeEditPanel();
  requestAnimationFrame(positionNodeEditPanel);
}
/** @brief Enterで入力を確定し、本文ノードなら兄弟ノードへ進む。
 * @param [in] above 選択項目の上へ追加するか */
function advanceNodeEdit(above = false) {
  if (!editingLabel || composingNode) return;
  if (selected === DOCUMENT_ROOT_ID || emptyNodeInput(editingLabel.textContent)) {
    finishNodeEdit();
  } else {
    add(true, above);
  }
}
/** @brief 通常の本文ノードだけに改行を許可する。
 * @retval true 改行可能
 * @retval false 見出しまたは中心ノード */
function canBreakNode() {
  return Boolean(selected && selected!==DOCUMENT_ROOT_ID && Tree.find(doc.roots,selected)?.item.format!=='heading');
}
/** @brief 末尾の改行にブラウザのキャレットを置けるようにする。
 * @param [in,out] editor 編集中のノード
 * @note BRは表示専用であり、textContent・保存データには含まれない。 */
function ensureEditorTrailingLine(editor) {
  const marker = editor.querySelector('br[data-editor-break]');
  if (!editor.textContent.endsWith('\n')) {
    marker?.remove();
    return;
  }
  if (marker && marker!==editor.lastChild) {
    marker.remove();
  }
  if (editor.lastChild?.nodeName==='BR') {
    editor.lastChild.dataset.editorBreak = '';
  } else {
    const br = document.createElement('br');
    br.dataset.editorBreak = '';
    editor.append(br);
  }
}
/** @brief プレーンテキスト改行を挿入し、同じノードの編集を継続する。 */
function insertNodeBreak() {
  if (!editingLabel || composingNode || !canBreakNode()) return;
  const editor=editingLabel, selection=window.getSelection();
  if (!selection?.rangeCount) return;
  const range=selection.getRangeAt(0);
  if (!editor.contains(range.startContainer)||!editor.contains(range.endContainer)) return;
  const prefix=document.createRange();
  prefix.selectNodeContents(editor);
  prefix.setEnd(range.startContainer,range.startOffset);
  const start=prefix.toString().length,end=start+range.toString().length;
  const source=editor.textContent;
  const expected=source.slice(0,start)+'\n'+source.slice(end);
  editor.focus({preventScroll:true});
  // insertTextによる改行はブラウザによってDIV/BRになり、textContentで欠落する。
  editor.textContent = expected;
  ensureEditorTrailingLine(editor);
  selectInlineOffsets(editor,start+1,start+1);
  refreshStatus();
}
$('nodeLineBreak').onclick=insertNodeBreak;
/** @brief ノード編集中のショートカット。Tab・Enterで次の項目へ進む。
 * @param [in] event キーボードイベント */
function handleNodeKey(event) {
  if (composingNode || event.isComposing || event.keyCode === 229 || event.altKey || event.repeat) return;
  if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault(); finishNodeEdit();
  } else if (selected !== DOCUMENT_ROOT_ID && editingLabel && emptyNodeInput(editingLabel.textContent) && event.key === 'Tab') {
    event.preventDefault(); finishNodeEdit();
  } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault(); add(false);
  } else if (event.key === 'Enter' && (selected === DOCUMENT_ROOT_ID || !event.shiftKey || (!event.ctrlKey && !event.metaKey))) {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      finishNodeEdit();
    } else if (event.shiftKey && canBreakNode()) {
      insertNodeBreak();
    } else if (!event.shiftKey) {
      advanceNodeEdit();
    }
  }
}
/** @brief 選択中の項目のボタンへフォーカスを戻す。 */
function focusSelectedNode() {
  const button = selectedElement;
  button?.focus({preventScroll:true});
}
/** @brief タッチ端末で入力欄からフォーカスが外れたら、変換確定後にノード操作へ戻す。
 * @param [in] event 入力欄のフォーカス喪失または変換終了 */
function finishAfterKeyboardDismissal(event) {
  if (KEYBOARD_POINTER.matches || event.relatedTarget) return;
  const editor = event.currentTarget;
  requestAnimationFrame(() => {
    if (editor !== editingLabel || composingNode || document.hidden) return;
    if (document.activeElement === document.body || document.activeElement === document.documentElement) {
      finishNodeEdit();
    }
  });
}
/** @brief 入力を確定して操作パネルへ戻る。 */
function finishNodeEdit() {
  if (!flush()) return;
  editingNode = false; syncContext(); ensureNodeVisible(); focusSelectedNode(); positionContext();
}
/** @brief 選択解除前に未確定の入力を保存する。 */
function clearSelection() {
  if (linkSource) {
    cancelCrossLink(); return;
  }
  if (!selected || !flush()) return;
  lastTap = null; selected = null; editingNode = false; render(false);
}
for (const id of ['viewport']) {
  $(id).addEventListener('click', event => { if (!event.target.closest('[data-node-id]')) { clearSelection(); } });
}
/** @brief モードに応じたショートカット一覧を表示する。 */
function syncShortcutHelp() {
  $('shortcutMap').hidden = view !== 'map';
  $('shortcutMarkdown').hidden = view !== 'markdown';
  if (!KEYBOARD_POINTER.matches) {
    closeShortcutHelp();
  } else {
    positionShortcutHelp();
  }
}
/** @brief ツールバーの右端を基準に一覧を画面内へ配置する。 */
function positionShortcutHelp() {
  const panel = $('shortcutPanel');
  if (panel.hidden) return;
  const rect = $('shortcutHelp').getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > innerHeight) {
    closeShortcutHelp();
    return;
  }
  const width = panel.offsetWidth, height = panel.offsetHeight;
  const top = rect.bottom + 6 + height <= innerHeight - 8 ? rect.bottom + 6 : rect.top - height - 6;
  panel.style.left = Math.max(8, Math.min(innerWidth - width - 8, rect.right - width)) + 'px';
  panel.style.top = Math.max(8, Math.min(innerHeight - height - 8, top)) + 'px';
}
/** @brief 一覧を閉じ、必要なら操作元にフォーカスを戻す。
 * @param [in] restoreFocus フォーカスを戻すか */
function closeShortcutHelp(restoreFocus = false) {
  const panel = $('shortcutPanel');
  if (panel.hidden) return;
  panel.hidden = true;
  $('shortcutHelp').setAttribute('aria-expanded', 'false');
  const previous = shortcutReturnFocus;
  shortcutReturnFocus = null;
  if (restoreFocus) {
    (previous?.isConnected ? previous : selectedElement ?? $('shortcutHelp')).focus({preventScroll:true});
  }
}
/** @brief ショートカット一覧を開閉する。 */
function toggleShortcutHelp() {
  if (!KEYBOARD_POINTER.matches) return;
  const panel = $('shortcutPanel');
  if (!panel.hidden) {
    closeShortcutHelp(true);
    return;
  }
  shortcutReturnFocus = editingLabel ?? document.activeElement;
  panel.hidden = false;
  $('shortcutHelp').setAttribute('aria-expanded', 'true');
  syncShortcutHelp();
  if (!panel.hidden) {
    $('closeShortcutHelp').focus({preventScroll:true});
  }
}
$('shortcutHelp').onclick = toggleShortcutHelp;
$('closeShortcutHelp').onclick = () => closeShortcutHelp(true);
KEYBOARD_POINTER.addEventListener('change',()=>{
  syncNodePanelMode();
  syncShortcutHelp();
  positionContext();
  positionNodeEditPanel();
});
window.addEventListener('resize', positionShortcutHelp);
window.addEventListener('scroll', positionShortcutHelp, true);
document.addEventListener('pointerdown', event => {
  if (!$('shortcutPanel').hidden && !event.target.closest('#shortcutPanel, #shortcutHelp')) {
    closeShortcutHelp();
  }
});
document.addEventListener('focusin', event => {
  if (!$('shortcutPanel').hidden && !event.target.closest('#shortcutPanel, #shortcutHelp')) {
    closeShortcutHelp();
  }
});
// Clicks inside the editor or its controls must not finish the edit.
document.addEventListener('click', event => {
  if (!editingNode || composingNode || event.target.closest('[data-node-id], #contextPanel, #nodeMenuTrigger, #inlinePanel, #imageMenu, #addImage, #shortcutHelp, #shortcutPanel')) return;
  flush();
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#imageMenu, #addImage')) {
    closeImageMenu();
  }
});
window.addEventListener('scroll', positionContext, true);
window.addEventListener('resize', positionContext);
window.visualViewport?.addEventListener('resize', positionContext);
window.visualViewport?.addEventListener('scroll', positionContext);
window.addEventListener('scroll', positionImageMenu, true);
window.addEventListener('resize', positionImageMenu);
window.visualViewport?.addEventListener('resize', positionImageMenu);
window.visualViewport?.addEventListener('scroll', positionImageMenu);
for (const id of ['zoomIn', 'zoomOut', 'fit']) { $(id).addEventListener('click', () => requestAnimationFrame(positionContext)); }
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || composingNode || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
  if (!$('shortcutPanel').hidden) {
    if (event.key === 'Escape' || event.key === '?') {
      event.preventDefault(); closeShortcutHelp(true);
    }
    return;
  }
  if (event.key === 'Escape' && !$('imageMenu').hidden) {
    event.preventDefault(); closeImageMenu(true); return;
  }
  const target = event.target;
  const textInput = target?.isContentEditable || target?.matches?.('input, textarea, select');
  if (view==='map' && !editingNode && !textInput && event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey && event.code==='Space') {
    if (!$('focusBranch').disabled) {
      event.preventDefault();
      if (!event.repeat) {
        toggleBranchFocus();
      }
    }
    return;
  }
  if (!textInput && event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && KEYBOARD_POINTER.matches) {
    event.preventDefault(); toggleShortcutHelp(); return;
  }
  if (!textInput && (event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z' || key === 'y') {
      event.preventDefault(); history(key === 'z' && !event.shiftKey); return;
    }
  }
  if (event.key === 'Delete' && view !== 'markdown' && selected && selected !== DOCUMENT_ROOT_ID && !editingNode && !textInput && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) {
      $('remove').click();
    }
    return;
  }
  if (event.key === 'Escape' && nodeMenuOpen) {
    event.preventDefault(); closeNodeMenu(true); return;
  }
  if (event.key === 'Escape' && viewportDrag) {
    event.preventDefault(); finishViewportDrag({pointerId:viewportDrag.pointerId}); return;
  }
  if (event.key === 'Escape' && linkSource) {
    event.preventDefault(); cancelCrossLink(); focusSelectedNode(); return;
  }
  if (event.key === 'Escape' && nodeDrag) {
    event.preventDefault(); finishNodeDrag({pointerId:nodeDrag.pointerId}, true); return;
  }
  if (event.key !== 'Escape' || view === 'markdown' || !selected) return;
  event.preventDefault();
  if (editingNode) {
    if (pendingAddition) {
      discardAddition();
      focusSelectedNode();
    } else {
      editingNode = false; syncContext(); refreshStatus(); focusSelectedNode();
    }
  } else {
    clearSelection();
  }
});
/** @brief 現在の文書と未確定入力を、UIを変更せず復元用に記録する。
 * @return 保存文字列または空文書の場合はnull */
function captureRecovery() {
  const unfinished = pendingAddition && (!editingLabel || emptyNodeInput(editingLabel.textContent));
  const model = unfinished ? pendingAddition.doc : doc;
  const modelSelection = unfinished ? pendingAddition.selected : selected;
  const currentKey = unfinished ? Tree.toJson(model) : contentKey;
  const state = {version:1,document:JSON.parse(currentKey),view,path:Recovery.pathFor(model.roots,modelSelection),title:$('docTitle').value,exported:currentKey===saved};
  const mapViewport = view === 'map' ? captureMapViewport() : mapViewState;
  if (mapViewport) {
    state.mapViewport = mapViewport;
  }
  state.folded = Array.from(collapsedNodes,id=>Recovery.pathFor(model.roots,id)).filter(path=>Array.isArray(path));
  if (editingLabel && !unfinished && (pendingAddition || editingLabel.textContent !== (editingTask?.body ?? selectedText))) {
    state.node = editingLabel.textContent;
    if (pendingAddition) {
      state.previous = {document:JSON.parse(Tree.toJson(pendingAddition.doc)),path:Recovery.pathFor(pendingAddition.doc.roots,pendingAddition.selected)};
    }
  }
  if (view === 'markdown') {
    const editor = $('markdownText');
    if (editor.value !== mdBase) {
      state.markdown = editor.value; state.refs = Array.from(imageRefs);
    }
    state.cursor = [editor.selectionStart,editor.selectionEnd];
  }
  if ($('noteDialog').open && noteDraft === selected) {
    state.dialog = {kind:'note',text:$('noteText').value};
  } else if ($('tableDialog').open && tableDraft) {
    state.dialog = {kind:'table',existing:Boolean(tableDraft.editId),rows:tableDraft.rows,cols:tableDraft.cols,cells:tableDraft.cells};
  } else if ($('blockDialog').open && blockDraft) {
    state.dialog = {kind:'block',existing:Boolean(blockDraft.editId),language:$('blockLanguage').value,body:$('blockBody').value};
  }
  if (model.title === '無題' && !model.roots.length && !model.note && state.title===model.title && state.node===undefined && state.markdown===undefined && !state.dialog) return null;
  return JSON.stringify(state);
}
/** @brief 自動保存の異常だけを表示し、再試行中も警告を維持する。
 * @param [in] result 保存結果 */
function showRecoveryStatus(result) {
  if (result==='pending') return;
  const status = $('recoveryStatus');
  const message = {conflict:'別タブで変更：自動保存停止（JSONで保存してください）',failed:'自動保存できません（JSONで保存してください）'}[result] ?? '';
  status.textContent = message;
  status.hidden = !message;
}
/** @brief 短時間に発生した変更の保存をまとめる。 */
function scheduleRecovery() {
  if (!recoveryStore) return;
  if (recoveryTimer !== null) {
    clearTimeout(recoveryTimer);
  }
  showRecoveryStatus('pending');
  recoveryTimer = setTimeout(persistRecovery,RECOVERY_DELAY_MS);
}
/** @brief 変更を端末内に保存する。
 * @retval true 保存できた
 * @retval false 保存不可 */
function persistRecovery() {
  if (recoveryTimer !== null) {
    clearTimeout(recoveryTimer); recoveryTimer = null;
  }
  if (!recoveryStore) return false;
  let result;
  try {
    result = recoveryStore.write(captureRecovery());
  } catch {
    result = 'failed';
  }
  showRecoveryStatus(result);
  return result === 'saved';
}
/** @brief 検証済みの文書と入力状態を復元する。
 * @param [in] restored 検証済み復元データ */
function applyRecovery(restored) {
  const {state} = restored;
  doc = restored.doc; selected = restored.selected; view = state.view;
  mapViewState = restored.mapViewport;
  collapsedNodes.clear();
  for (const id of restored.folded) {
    collapsedNodes.add(id);
  }
  contentKey = Tree.toJson(doc); saved = state.exported ? contentKey : '';
  past = []; future = []; pendingAddition = restored.previous; editingNode = state.node !== undefined;
  render();
  if (view === 'map') {
    if (editingLabel && state.node !== undefined) {
      editingLabel.textContent = state.node;
      ensureEditorTrailingLine(editingLabel);
      resizeNodeEditor();
    }
    restoreMapViewport();
    if (!mapViewState) {
      selectedElement?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  } else {
    const editor = $('markdownText');
    if (state.markdown !== undefined) {
      imageRefs = new Map(state.refs);
      editor.value = state.markdown;
      editor.oninput();
    }
    if (state.cursor) {
      editor.setSelectionRange(...state.cursor);
    }
  }
  if (state.dialog?.kind === 'note') {
    openNoteEditor(selected);
    $('noteText').value = state.dialog.text;
  } else if (state.dialog?.kind === 'table') {
    openTableEditor(state.dialog.existing);
    if (!tableDraft || !$('tableDialog').open) throw Error('表を復元できません。');
    tableDraft.rows = state.dialog.rows; tableDraft.cols = state.dialog.cols; tableDraft.cells = state.dialog.cells;
    renderTableEditor();
  } else if (state.dialog?.kind === 'block') {
    openBlockEditor(state.dialog.existing);
    if (!$('blockDialog').open) throw Error('ブロックを復元できません。');
    $('blockLanguage').value = state.dialog.language; $('blockBody').value = state.dialog.body;
  }
  $('docTitle').value = state.title;
  refreshStatus();
}
/** @brief 確認画面を閉じたりブラウザが表示を抑止したりしても、前回の作業を保持する。
 * @param [in] title 復元する文書名
 * @retval true 前回の作業を復元する
 * @retval false 明示的に破棄して新規作成する */
function shouldRestoreDocument(title) {
  if (confirm('前回の作業「'+title+'」を復元しますか？')) return true;
  return !confirm('前回の復元データを破棄して新規作成しますか？\nキャンセルすると前回の作業を復元します。');
}
/** @brief アプリ起動時に前回作業を読み込む。 */
function initializeRecovery() {
  if (new URLSearchParams(location.search).has('no-recovery')) {
    showRecoveryStatus('disabled');
    return;
  }
  const key = 'totonou:recovery:'+new URL('./',location.href).pathname;
  let store;
  try {
    store = Recovery.open(window.localStorage,key);
    const raw = store.read();
    if (raw !== null) {
      let restored;
      try {
        restored = Recovery.decode(raw);
      } catch (error) {
        if (!confirm('前回の作業を復元できません。復元データを破棄して新規作成しますか？\n'+error.message)) throw error;
        if (store.write(null)!=='saved') throw Error('復元データを破棄できません。');
      }
      if (restored) {
        if (shouldRestoreDocument(restored.doc.title)) {
          applyRecovery(restored);
        } else if (store.write(null)!=='saved') {
          throw Error('復元データを破棄できません。');
        }
      }
    }
    recoveryStore = store;
    window.addEventListener('storage',event=>{
      if (event.key===key || event.key===null) {
        store.external(event.key===null ? null : event.newValue);
        persistRecovery();
      }
    });
    persistRecovery();
  } catch (error) {
    showRecoveryStatus('failed');
    $('recoveryStatus').textContent = '自動復元を開始できませんでした。JSONで保存してください。'+error.message;
  }
}
document.addEventListener('visibilitychange',()=>{
  if (document.visibilityState==='hidden') {
    persistRecovery();
  }
});
window.addEventListener('pagehide',persistRecovery);
$('viewport').addEventListener('scroll',()=>{
  if (view==='map') {
    scheduleRecovery();
  }
},{passive:true});
for (const id of ['noteDialog','tableDialog','blockDialog']) {
  $(id).addEventListener('input',scheduleRecovery);
  $(id).addEventListener('close',scheduleRecovery);
}
initializeNodeWidth();
initializeAlignedLayout();
render(); centerMap();
initializeRecovery();
