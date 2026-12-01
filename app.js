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
let shortcutReturnFocus = null;
let pendingAddition = null;
let editingLabel = null;
let originalDisplayNodes = [];
let composingNode = false;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 24;
let lastTap = null;
let view = 'map';
let zoom = 1;
let past = [], future = [];
let saved = Tree.toJson(doc);
let contentKey = saved;
let nodeCount = 0;
let selectedElement = null;
let selectedText = '';
let mdBase = '';
let imageRefs = new Map();
let imageBusy = false;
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
const DRAG_THRESHOLD = 6;
let nodeDrag = null;
let viewportDrag = null;
let suppressDragClick = false;
let linkSource = null;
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
  return $('docTitle').value !== doc.title || (view === 'markdown' ? $('markdownText').value !== mdBase : editingLabel !== null && editingLabel.textContent !== selectedText);
}
/** @brief 操作結果を表示する。
 * @param [in] message メッセージ
 * @param [in] error エラーか */
function notify(message, error = false) {
  $('message').textContent = message; $('message').hidden = !message; $('message').classList.toggle('error', error);
}
/** @brief ドキュメントとUIを同期する。
 * @param [in] redraw データ変更時に表示を再構築するか */
function render(redraw = true) {
  detachNodeEditor();
  if (redraw) {
    linkSource = null;
  }
  if (selected && selected !== DOCUMENT_ROOT_ID && !Tree.find(doc.roots, selected)) { selected = null; editingNode = false; }
  $('docTitle').value = doc.title;
  const pos = Tree.find(doc.roots, selected);
  selectedText = selected === DOCUMENT_ROOT_ID ? doc.title : pos?.item.text ?? '';
  $('applyNode').disabled = !pos && selected !== DOCUMENT_ROOT_ID;
  $('addChild').disabled = false;
  $('addSibling').disabled = !pos;
  $('addAbove').disabled = !pos;
  $('remove').disabled = !pos;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  for (const control of document.querySelectorAll('[data-node-action]')) {
    control.hidden = view === 'markdown';
  }
  $('emptyAdd').hidden = view === 'markdown' || doc.roots.length !== 0 || selected === DOCUMENT_ROOT_ID;
  for (const tab of document.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    $(`${tab.dataset.view}Panel`).hidden = tab.dataset.view !== view;
  }
  if (redraw) {
    lastTap = null;
    contentKey = Tree.toJson(doc);
    selectedElement = null;
    if (view === 'map') renderMap();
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
  syncContext();
  syncShortcutHelp();
  syncMarkdownPreview();
  refreshStatus();
}
/** @brief 保存状態と項目数を表示する。 */
function refreshStatus() {
  $('count').textContent = `${nodeCount} 項目`;
  const changed = dirty();
  $('status').textContent = changed ? '未保存' : '変更なし';
  $('undo').disabled = !past.length && !pending();
  $('redo').disabled = !future.length;
}
/** @brief 本文ノードの入力が空欄か判定する。チェック項目の記号だけも空欄とする。
 * @param [in] label 編集中の文字列
 * @param [in] original 編集開始前の文字列
 * @retval true 未入力
 * @retval false 入力あり */
function emptyNodeInput(label, original) {
  const text = label.trim();
  return !text || (Boolean(Tree.taskInfo(original)) && /^\[[ xX]\]$/.test(text));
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
  let label = editingLabel ? editingLabel.textContent.trim() : selectedText;
  let removeEmpty = false;
  if (view !== 'markdown' && pos && editingLabel && emptyNodeInput(label, pos.item.text)) {
    if (pendingAddition) {
      discardAddition();
      if (title !== doc.title) {
        $('docTitle').value = title;
        return flush();
      }
      return true;
    }
    // 入力済みの子孫は消さず、親ノードの名前を元に戻す。
    removeEmpty = pos.item.children.length === 0;
    if (!removeEmpty) {
      label = pos.item.text;
    }
    notify('');
  }
  if (view !== 'markdown' && pos && !removeEmpty) {
    try { Tree.normalize([{text: label, children: [], ...(pos.item.block ? {block:true} : {})}], false); }
    catch (err) {
      notify(err.message, true);
      if (editingNode) {
        editingLabel?.focus({preventScroll:true});
      }
      return false;
    }
  }
  let roots = null;
  let markdownSource;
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
      if (firstLine.startsWith('# ') && (firstLine.slice(2).trim() || '無題') === parsed.title && body === (doc.markdownSource ?? Tree.toText(doc.roots, true))) {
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
    Tree.normalize(doc.roots, false);
    if (reconcile) {
      Tree.reconcileLinks(previous.doc.roots, doc.roots, previous.doc.title, doc.title);
    }
    Tree.normalize(doc.roots,false);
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
  editingNode = false; selected = id; render(false); return true;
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
  element.addEventListener('input', () => {
    if (editingLabel === element) {
      refreshStatus();
    }
  });
  element.addEventListener('compositionstart', () => {
    if (editingLabel === element) {
      composingNode = true;
    }
  });
  element.addEventListener('compositionend', () => {
    if (editingLabel === element) {
      composingNode = false;
      refreshStatus();
    }
  });
  element.addEventListener('beforeinput', event => {
    if (editingLabel === element && ['insertParagraph', 'insertLineBreak', 'insertFromDrop'].includes(event.inputType)) {
      event.preventDefault();
    }
  });
  element.addEventListener('paste', event => {
    if (editingLabel !== element) return;
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain').replace(/[\r\n]+/g, ' ') ?? '';
    if (text) {
      document.execCommand('insertText', false, text);
    }
  });
  element.addEventListener('drop', event => {
    if (editingLabel === element) {
      event.preventDefault();
    }
  });
  element.addEventListener('keydown', event => {
    if (editingLabel === element) {
      handleNodeKey(event);
      return;
    }
    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey) return;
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
      if (!node.id || node.x !== current.x) continue;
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
  selectedElement?.scrollIntoView({block:'nearest', inline:'nearest'});
  focusSelectedNode();
  positionContext();
}
/** @brief ドラッグ開始時に選択済みの本文ノードだけを移動対象とする。
 * @param [in] event ポインターイベント
 * @param [in] id 移動する項目 */
function startNodeDrag(event, id) {
  if (view !== 'map' || editingNode || linkSource || !id || selected !== id || id === DOCUMENT_ROOT_ID || event.button !== 0 || event.isPrimary === false || nodeDrag || viewportDrag) return;
  nodeDrag = {id, pointerId:event.pointerId, x:event.clientX, y:event.clientY, active:false, target:null, position:null, element:null};
}
/** @brief ドラッグの移動先を表示する。
 * @param [in] event ポインターイベント */
function updateNodeDrag(event) {
  const drag = nodeDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD) return;
    if (!flush()) {
      nodeDrag = null;
      return;
    }
    drag.active = true;
    lastTap = null;
    document.body.classList.add('node-dragging');
    $('mapWorld').querySelector('[data-node-id="' + drag.id + '"]')?.classList.add('drag-source');
  }
  event.preventDefault();
  const element = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-node-id]');
  const id = element?.dataset.nodeId;
  let position = null;
  if (id === DOCUMENT_ROOT_ID) {
    position = 'child';
  } else if (id) {
    const rect = element.getBoundingClientRect();
    const fraction = (event.clientY - rect.top) / rect.height;
    position = fraction < .25 ? 'before' : fraction > .75 ? 'after' : 'child';
  }
  if (drag.target === id && drag.position === position) return;
  drag.element?.classList.remove('drop-before', 'drop-after', 'drop-child');
  drag.target = id; drag.position = position; drag.element = null;
  const targetId = id === DOCUMENT_ROOT_ID ? doc.roots.at(-1)?.id : id;
  const targetPosition = id === DOCUMENT_ROOT_ID ? 'after' : position;
  if (targetId && Tree.movePlan(doc.roots, drag.id, targetId, targetPosition)) {
    drag.element = element;
    element.classList.add('drop-' + position);
  }
}
/** @brief ドラッグを終了し、有効な移動先に部分木を挿入する。
 * @param [in] event ポインターイベント
 * @param [in] cancelled キャンセルか */
function finishNodeDrag(event, cancelled = false) {
  const drag = nodeDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  nodeDrag = null;
  if (!drag.active) return;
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
  if (view !== 'map' || event.pointerType !== 'mouse' || event.button !== 0 || event.isPrimary === false || nodeDrag || viewportDrag || event.target.closest('.inline-node-editor, input, button, textarea, select')) return;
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
  $('mapWorld').style.transform = `scale(${zoom})`; $('zoomValue').textContent = `${Math.round(zoom * 100)}%`;
}
/** @brief マップを描画する。 */
function renderMap() {
  layout = Tree.layout(doc); const world = $('mapWorld'); const fragment = document.createDocumentFragment();
  world.style.width = `${layout.width}px`; world.style.height = `${layout.height}px`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', layout.width); svg.setAttribute('height', layout.height);
  if (layout.edges.length) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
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
  }
  world.replaceChildren(fragment);
  applyZoom();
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
/** @brief 形式を切り替える。
 * @param [in] next 次の表示形式 */
function switchView(next) { if (next === view || !flush()) return; view = next; selected = null; editingNode = false; notify(''); render(); if (view === 'map') centerMap(); }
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
      pos.item.children.push(item);
    } else {
      doc.roots.push(item);
    }
    selected = item.id;
  }, true);
  if (added && selectedElement) {
    selectedElement.scrollIntoView({block:'nearest', inline:'nearest'});
    beginNodeEdit(!Tree.taskInfo(selectedText));
    refreshStatus();
  }
}
/** @brief 履歴からドキュメントを復元する。
 * @param [in] undo 元に戻す方向か */
function history(undo) {
  const cancellingAddition = undo && pendingAddition && editingLabel && emptyNodeInput(editingLabel.textContent, selectedText);
  if (!flush() || cancellingAddition) return;
  const from = undo ? past : future, to = undo ? future : past;
  if (!from.length) return;
  pushHistory(to, snapshot()); const state = from.pop(); doc = state.doc; selected = state.selected; editingNode = false; render(); notify('');
}
/** @brief ファイル形式に応じた出力を生成する。
 * @param [in] format 出力形式
 * @return 内容、拡張子、MIME */
function exportData(format) {
  switch (format) {
    case 'outline': return [Tree.toText(doc.roots, false), 'txt', 'text/plain'];
    case 'opml': return [Tree.toOpml(doc), 'opml', 'text/xml'];
    case 'mindmap': return [Tree.toMindmap(doc), 'mm', 'text/xml'];
    case 'json': return [Tree.toJson(doc), 'json', 'application/json'];
    case 'svg': return [Tree.toSvg(doc), 'svg', 'image/svg+xml'];
    default: return [Tree.toMarkdown(doc), 'md', 'text/markdown'];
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
$('applyNode').onclick = finishNodeEdit;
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
  const original = doc, originalView = view, parentId = selected;
  const editor = $('markdownText'), source = editor.value;
  const start = editor.selectionStart, end = editor.selectionEnd;
  imageBusy = true;
  $('addImage').disabled = true;
  closeImageMenu();
  try {
    const file = await getFile();
    if (!file) throw Error('クリップボードに対応する画像がありません。');
    const label = await prepareImage(file);
    if (doc !== original || view !== originalView || (view === 'map' && (selected !== parentId || editingNode)) ||
        (view === 'markdown' && (editor.value !== source || editor.selectionStart !== start || editor.selectionEnd !== end))) {
      throw Error('挿入先が変更されました。画像を貼り付け直してください。');
    }
    if (view === 'markdown') {
      const compact = MarkdownEdit.compactImages(label, imageRefs, Tree.imageInfo);
      const result = MarkdownEdit.insertImage(source, start, compact.source);
      Tree.parse(MarkdownEdit.expandImages(result.source, compact.refs), 'markdown');
      imageRefs = compact.refs;
      applyMarkdownCommand('image', result);
      notify('');
    } else if (edit(() => {
      const parent = parentId ? Tree.find(doc.roots,parentId)?.item : null;
      if (parentId && !parent) return false;
      const item = Tree.node(label, [], 'list');
      (parent?.children ?? doc.roots).push(item);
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
  const parent = inContext ? $('contextActions') : $('toolbar');
  const before = inContext ? $('crossLink') : $('undo');
  if (button.parentElement !== parent) {
    parent.insertBefore(button, before);
  }
  button.hidden = view === 'map' && !inContext && doc.roots.length !== 0;
  button.disabled = imageBusy;
  const table = $('addTable');
  if (table.parentElement !== parent) {
    parent.insertBefore(table,before);
  }
  table.hidden = button.hidden;
  const block = $('blockAction');
  if (block.parentElement !== parent) {
    parent.insertBefore(block,before);
  }
  block.hidden = button.hidden;
}
/** @brief 画像メニューをトリガーの近くかつ表示領域内に配置する。 */
function positionImageMenu() {
  const menu = $('imageMenu'), button = $('addImage');
  if (menu.hidden) return;
  if (button.hidden || (view === 'map' && selectedElement && ($('contextPanel').hidden || $('contextPanel').style.visibility === 'hidden'))) {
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
}
/** @brief 行列数を変更する。縮小したセルの内容は確定まで保持する。 */
function resizeTableEditor() {
  if (!tableDraft) return;
  const rows = Number($('tableRows').value), cols = Number($('tableCols').value);
  if (Number.isInteger(rows) && rows >= 1 && rows <= Tree.MAX_TABLE_ROWS && Number.isInteger(cols) && cols >= 1 && cols <= Tree.MAX_TABLE_COLS) {
    tableDraft.rows = rows; tableDraft.cols = cols;
  }
  renderTableEditor();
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
          (pos?.item.children ?? doc.roots).push(item);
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
/** @brief 特殊項目の編集画面を開く。
 * @param [in] existing 既存ブロックの再編集か */
function openBlockEditor(existing = false) {
  if (view === 'map' && !flush()) return;
  closeImageMenu();
  const item = Tree.find(doc.roots,selected)?.item;
  const block = existing && item ? Tree.nodeBlock(item) : null;
  if (existing && !block) return;
  blockDraft = {target:imageTarget(), editId:existing ? selected : null};
  const kind = $('blockKind');
  kind.replaceChildren();
  const options = existing ? [[block.kind,'現在の書式']] : [
    ['task','チェック項目を追加'],['ordered','番号付き項目を追加'],
    ['codeBlock','コードブロックを追加'],['quote','引用を追加'],['rule','水平線を追加']
  ];
  if (!existing && view==='map' && item && !item.block && !Tree.imageInfo(item.text) && !Tree.tableInfo(item.text)) {
    options.unshift(['toggleTask',Tree.taskInfo(item.text)?'選択項目のチェック書式を解除':'選択項目をチェック項目に変更'],['toggleOrdered',item.format==='ordered'?'選択項目を箇条書きに変更':'選択項目を番号付きに変更']);
  }
  for (const [value,label] of options) {
    const opt=document.createElement('option'); opt.value=value; opt.textContent=label; kind.append(opt);
  }
  kind.value=options[0][0]; $('blockLanguage').value=block?.language??'';
  $('blockBody').value=block?.body??''; $('blockError').textContent='';
  syncBlockEditor(); $('blockDialog').showModal();
}
/** @brief 項目種別に必要な入力だけ表示する。 */
function syncBlockEditor() {
  const kind=$('blockKind').value;
  $('blockLanguageLabel').hidden=kind!=='codeBlock';
  $('blockBodyLabel').hidden=['rule','toggleTask','toggleOrdered'].includes(kind);
}
/** @brief 特殊項目を検証して反映する。 */
function saveBlockEditor() {
  if (!blockDraft || !sameImageTarget(blockDraft.target)) {
    $('blockError').textContent='挿入先が変わりました。開き直してください。'; return;
  }
  const kind=$('blockKind').value, body=$('blockBody').value.replace(/\r\n?/g,'\n'), language=$('blockLanguage').value.trim();
  try {
    if (kind==='toggleTask' || kind==='toggleOrdered') {
      const success=edit(pos=>{
        if (!pos) return false;
        if (kind==='toggleTask') {
          const task=Tree.taskInfo(pos.item.text);
          pos.item.text=task ? task.body : '[ ] '+pos.item.text;
          if (!task) {
            pos.item.format='list'; delete pos.item.number;
          }
        } else {
          pos.item.format=pos.item.format==='ordered'?'list':'ordered'; delete pos.item.number;
        }
      });
      if (!success) throw Error('書式を変更できませんでした。');
      $('blockDialog').close(); revealSelectedNode(); return;
    }
    let label, special=false;
    if (kind==='codeBlock') {
      if (!/^[A-Za-z0-9_+#.-]*$/.test(language)) throw Error('言語名の記号を確認してください。');
      const fence='\x60'.repeat(Math.max(3,...Array.from(body.matchAll(/\x60+/g),match=>match[0].length+1)));
      label=fence+language+'\n'+body+'\n'+fence; special=true;
    } else if (kind==='quote') {
      label=body.split('\n').map(line=>'> '+line).join('\n'); special=true;
    } else if (kind==='rule') {
      label='***'; special=true;
    } else {
      if (!body.trim() || body.includes('\n')) throw Error('項目は1行で入力してください。');
      label=(kind==='task'?'[ ] ':'')+body.trim();
    }
    if (special && !Tree.blockInfo(label)) throw Error('ブロックの内容・サイズを確認してください。');
    if (view==='markdown') {
      const editor=$('markdownText');
      const result=MarkdownEdit.insertImage(editor.value,editor.selectionStart,label,kind==='ordered'?'1.':null);
      Tree.parse(MarkdownEdit.expandImages(result.source,imageRefs),'markdown');
      $('blockDialog').close(); applyMarkdownCommand('block',result);
    } else {
      const success=edit(pos=>{
        if (blockDraft.editId) {
          if (!pos || pos.item.id!==blockDraft.editId) return false;
          pos.item.text=label; pos.item.block=true;
        } else {
          const item=special?Tree.blockNode(label):Tree.node(label,[],kind==='ordered'?'ordered':'list');
          (pos?.item.children??doc.roots).push(item); selected=item.id;
        }
      });
      if (!success) throw Error('項目を反映できませんでした。');
      $('blockDialog').close(); revealSelectedNode();
    }
  } catch (error) {
    $('blockError').textContent=error.message;
  }
}
$('blockAction').onclick=()=>openBlockEditor();
$('blockKind').onchange=syncBlockEditor;
$('saveBlock').onclick=saveBlockEditor;
$('blockDialog').addEventListener('submit',event=>{
  if (event.submitter?.value==='cancel') return;
  event.preventDefault(); saveBlockEditor();
});
$('emptyAdd').onclick = () => add(false);
$('addChild').onclick = () => add(false); $('addSibling').onclick = () => add(true);
$('addAbove').onclick = () => add(true, true);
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
  if (id === from || !Tree.crossLinkAnchor(doc.roots, id, doc.title)) {
    notify('リンク先は見出し、または階層を維持して見出し化できる別のノードを選択してください。',true); return;
  }
  linkSource = null;
  if (edit(()=>Tree.toggleCrossLink(doc.roots, from, id, doc.title), false, false)) {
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
  linkSource = selected; syncContext();
  notify('接続先を選択（必要なら見出し化、再選択で解除、Escで取消）');
};
$('toggleHeading').onclick = () => {
  if (edit(pos => {
    if (!pos) return false;
    const format = Tree.toggleFormat(doc.roots, pos.item.id);
    if (!format) return false;
    pos.item.format = format;
    if (format !== 'ordered') {
      delete pos.item.number;
    }
  })) {
    focusSelectedNode();
  }
};
$('remove').onclick = () => {
  if (edit(pos => {
    if (!pos) return false;
    if (pos.item.children.length && !confirm('子項目も含めて削除しますか？')) return false;
    selected = (pos.siblings[pos.index + 1] ?? pos.siblings[pos.index - 1] ?? pos.parent)?.id ?? DOCUMENT_ROOT_ID;
    pos.siblings.splice(pos.index, 1);
    editingNode = false;
  })) {
    if (selectedElement) {
      revealSelectedNode();
    } else {
      $('emptyAdd').focus({preventScroll:true});
    }
  }
};
$('undo').onclick = () => history(true); $('redo').onclick = () => history(false);
$('zoomIn').onclick = () => { zoom = Math.min(2, zoom * 1.25); applyZoom(); }; $('zoomOut').onclick = () => { zoom = Math.max(.05, zoom / 1.25); applyZoom(); }; $('fit').onclick = fit;
$('markdownText').oninput = () => { $('mdStatus').textContent = '編集中'; refreshStatus(); schedulePreview(); scheduleMarkdownHeight(); };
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
$('newDoc').onclick = () => { if (pendingAddition && editingLabel && emptyNodeInput(editingLabel.textContent, selectedText)) { discardAddition(); } if (dirty() && !confirm('未エクスポートの変更があります。新規作成しますか？')) return; if (pendingAddition) { discardAddition(); } remember(); doc = {title:'無題', roots:[]}; selected = null; editingNode = false; saved = Tree.toJson(doc); notify(''); render(); if (view === 'map') centerMap(); };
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
$('doImport').onclick = () => { try { if ($('importError').textContent && !$('importText').value) return; const imported = Tree.parse($('importText').value, $('importFormat').value, importName); const warning = [imported.warning, dirty() ? '未エクスポートの変更を置き換えます。' : ''].filter(Boolean).join('\n'); if (warning && !confirm(warning + '\n続けますか？')) return; remember(); doc = {title: imported.title, roots: imported.roots}; if (imported.markdownSource !== undefined) { doc.markdownSource = imported.markdownSource; } selected = null; editingNode = false; saved = Tree.toJson(doc); $('importDialog').close(); render(); if (view === 'map') centerMap(); notify('読み込みました。'); } catch (err) { $('importError').textContent = err.message; } };
$('exportBtn').onclick = () => { if (!flush()) return; $('exportFormat').dispatchEvent(new Event('change')); $('exportDialog').showModal(); };
$('exportFormat').onchange = () => { const format = $('exportFormat').value;
  const restricted = ['outline','opml','mindmap'].includes(format) && doc.roots.some(function containsNewFormat(item) { return item.block || item.format==='ordered' || item.children.some(containsNewFormat); });
  $('copyExport').disabled=restricted; $('downloadExport').disabled=restricted;
  if (restricted) { $('exportNote').textContent='新しい書式を保持できない形式です。MarkdownまたはJSONを選択してください。'; return; } $('exportNote').textContent = {markdown:'見出し（最大3階層）と箇条書き。文書名はファイル名として保存します。', outline:'インデント付きテキスト。文書名はファイル名として保存します。', opml:'対応するアウトライナーで再利用できます。', mindmap:'FreeMindのテキスト・階層。複数のルートには仮の中心ノードを追加します。', json:'タイトルと階層を保持するtotonouの編集用形式です。', svg:'画像として保存します。再編集用にはJSONを保存してください。'}[format]; };
$('copyExport').onclick = () => copy(exportData($('exportFormat').value)[0]);
$('downloadExport').onclick = () => { const format = $('exportFormat').value; const [content, extension, mime] = exportData(format); const url = URL.createObjectURL(new Blob([content], {type:`${mime};charset=utf-8`})); const link = document.createElement('a'); link.href = url; link.download = `${doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'untitled'}.${extension}`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); if (format !== 'svg') saved = contentKey; $('exportDialog').close(); refreshStatus(); notify('エクスポートを開始しました。'); };
window.addEventListener('beforeunload', event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } });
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
/** @brief Markdown編集中の階層・行操作。
 * @param [in] event キーボードイベント */
function handleMarkdownKey(event) {
  if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.repeat) return;
  let command;
  if (event.key === 'Tab' && !event.altKey) {
    command = event.shiftKey ? 'outdent' : 'indent';
  } else if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
    command = 'enter';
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
  editingLabel.removeAttribute('contenteditable');
  editingLabel.removeAttribute('aria-multiline');
  editingLabel.setAttribute('role', 'button');
  editingLabel.classList.remove('inline-node-editor');
  editingLabel.replaceChildren(...originalDisplayNodes);
  originalDisplayNodes = [];
  editingLabel = null;
  composingNode = false;
}
/** @brief 選択ノードそのものをプレーンテキスト編集可能にする。 */
function attachNodeEditor() {
  const label = selectedElement;
  if (!label || editingLabel === label) return;
  detachNodeEditor();
  editingLabel = label;
  originalDisplayNodes = Array.from(label.childNodes);
  label.textContent = pendingAddition ? (Tree.taskInfo(selectedText) ? '[ ] ' : '') : selectedText;
  label.setAttribute('contenteditable', 'plaintext-only');
  label.setAttribute('role', 'textbox');
  label.setAttribute('aria-multiline', 'false');
  label.classList.add('inline-node-editor');
}
/** @brief 選択項目に応じて操作パネルを表示する。 */
function syncContext() {
  if (editingNode) {
    attachNodeEditor();
  } else {
    detachNodeEditor();
  }
  const touch = !matchMedia('(hover: hover) and (pointer: fine)').matches;
  const visible = view !== 'markdown' && Boolean(selectedElement) && (!editingNode || touch);
  $('contextPanel').hidden = !visible;
  $('contextActions').hidden = editingNode;
  const link = $('crossLink');
  const item = Tree.find(doc.roots,selected)?.item;
  const targets = item ? Tree.crossLinkTargets(doc.roots, doc.title) : new Set();
  link.disabled = !item || Boolean(Tree.imageInfo(item.text) || Tree.tableInfo(item.text) || item.block) || !Array.from(targets).some(id=>id!==selected);
  link.setAttribute('aria-pressed',String(Boolean(linkSource)));
  const world = $('mapWorld');
  world.classList.toggle('link-selecting',Boolean(linkSource));
  if (linkSource) {
    for (const element of world.querySelectorAll('[data-node-id]')) {
      element.classList.toggle('link-target', element.dataset.nodeId !== linkSource && targets.has(element.dataset.nodeId));
    }
  }
  const heading = selected === DOCUMENT_ROOT_ID || Boolean(layout?.nodes.find(node => node.id === selected)?.heading);
  const toggle = $('toggleHeading');
  toggle.disabled = !selected || selected === DOCUMENT_ROOT_ID || !Tree.toggleFormat(doc.roots, selected);
  toggle.setAttribute('aria-pressed', String(heading));
  toggle.title = toggle.disabled ? '親子関係を維持できないため見出しに変更できません' : heading ? '箇条書きに変更' : '見出しに変更';
  $('applyNode').hidden = !editingNode || !touch;
  document.body.classList.toggle('context-open', visible);
  syncImageAction();
  if (visible) { positionContext(); }
}
/** @brief PCでは選択項目の近く、タッチ端末では画面下部へ操作パネルを配置する。 */
function positionContext() {
  const panel = $('contextPanel');
  if (panel.hidden || !selectedElement) return;
  const compact = matchMedia('(max-width:680px),(pointer:coarse)').matches;
  const visual = window.visualViewport;
  const bottom = visual ? Math.max(0, innerHeight - visual.height - visual.offsetTop) : 0;
  if (compact) {
    panel.style.left = ''; panel.style.top = ''; panel.style.bottom = bottom ? (bottom + 8) + 'px' : '';
    panel.style.visibility = '';
    return;
  }
  const rect = selectedElement.getBoundingClientRect();
  const bounds = $('viewport').getBoundingClientRect();
  const visibleTop = Math.max(0, bounds.top);
  const visibleBottom = Math.min(innerHeight, bounds.bottom);
  const visible = rect.bottom > visibleTop && rect.top < visibleBottom && rect.right > Math.max(0, bounds.left) && rect.left < Math.min(innerWidth, bounds.right);
  panel.style.visibility = visible || editingNode ? '' : 'hidden';
  const width = panel.offsetWidth, height = panel.offsetHeight;
  const x = rect.left + (rect.width - width) / 2;
  const y = rect.bottom + 8 + height <= innerHeight - 8 ? rect.bottom + 8 : rect.top - height - 8;
  panel.style.left = Math.max(8, Math.min(innerWidth - width - 8, x)) + 'px';
  panel.style.top = Math.max(8, Math.min(innerHeight - height - 8, y)) + 'px';
  panel.style.bottom = '';
}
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
}
/** @brief ノード編集中のショートカット。Tab・Enterで次の項目へ進む。
 * @param [in] event キーボードイベント */
function handleNodeKey(event) {
  if (composingNode || event.isComposing || event.keyCode === 229 || event.altKey || event.repeat) return;
  if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault(); finishNodeEdit();
  } else if (selected !== DOCUMENT_ROOT_ID && editingLabel && emptyNodeInput(editingLabel.textContent, selectedText) && (event.key === 'Enter' || event.key === 'Tab')) {
    event.preventDefault(); finishNodeEdit();
  } else if (selected === DOCUMENT_ROOT_ID && event.key === 'Enter') {
    event.preventDefault(); finishNodeEdit();
  } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault(); add(false);
  } else if (event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault(); add(true, true);
  } else if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || !matchMedia('(hover: hover) and (pointer: fine)').matches) {
      finishNodeEdit();
    } else {
      add(true);
    }
  }
}
/** @brief 選択中の項目のボタンへフォーカスを戻す。 */
function focusSelectedNode() {
  const button = selectedElement;
  button?.focus({preventScroll:true});
}
/** @brief 入力を確定して操作パネルへ戻る。 */
function finishNodeEdit() {
  if (!flush()) return;
  editingNode = false; syncContext(); focusSelectedNode();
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
KEYBOARD_POINTER.addEventListener('change', syncShortcutHelp);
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
  if (!editingNode || composingNode || event.target.closest('[data-node-id], #contextPanel, #emptyAdd, #imageMenu, #addImage, #shortcutHelp, #shortcutPanel')) return;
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
render(); centerMap();
