/** @file @brief ローカル完結型の3モードエディター。 */
'use strict';
const $ = id => document.getElementById(id);
const HISTORY_LIMIT = 60;
const HISTORY_WEIGHT_LIMIT = 4_000_000;
let doc = {title: '無題', roots: [Tree.node('テーマ')]};
let selected = null;
let editingNode = false;
let editingLabel = null;
let originalDisplayText = '';
let composingNode = false;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 24;
let lastTap = null;
let view = 'map';
let zoom = 1;
let folded = new Set();
let past = [], future = [];
let saved = Tree.toJson(doc);
let contentKey = saved;
let nodeCount = 1;
let selectedElement = null;
let selectedText = '';
let mdBase = '';
const PREVIEW_DELAY_MS = 180;
const COMPACT_PREVIEW_QUERY = '(max-width: 680px)';
let previewMode = 'source';
let markdownAutoHeight = false;
let markdownHeightFrame = null;
let previewTimer = null;
let previewSource = null;
let importName = '';
let layout = null;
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
  if (selected && !Tree.find(doc.roots, selected)) { selected = null; editingNode = false; }
  $('docTitle').value = doc.title;
  const pos = Tree.find(doc.roots, selected);
  selectedText = pos?.item.text ?? '';
  $('applyNode').disabled = !pos;
  $('addChild').disabled = false;
  $('addSibling').disabled = !pos;
  $('remove').disabled = !pos;
  $('indent').disabled = !pos || pos.index === 0;
  $('outdent').disabled = !pos?.parent;
  $('up').disabled = !pos || pos.index === 0;
  $('down').disabled = !pos || pos.index === pos.siblings.length - 1;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  for (const control of document.querySelectorAll('[data-node-action]')) {
    control.hidden = view === 'markdown';
  }
  $('emptyAdd').hidden = view === 'markdown' || doc.roots.length !== 0;
  for (const control of document.querySelectorAll('[data-organize]')) { control.hidden = view !== 'outline'; }
  for (const tab of document.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    $(`${tab.dataset.view}Panel`).hidden = tab.dataset.view !== view;
  }
  if (redraw) {
    lastTap = null;
    contentKey = Tree.toJson(doc);
    selectedElement = null;
    if (view === 'map') renderMap();
    if (view === 'outline') renderOutline();
    if (view === 'markdown') {
      mdBase = Tree.toText(doc.roots, true); $('markdownText').value = mdBase; $('mdStatus').textContent = '';
    }
    nodeCount = 0;
    const stack = [...doc.roots];
    while (stack.length) {
      const item = stack.pop(); nodeCount++; stack.push(...item.children);
    }
  } else {
    selectedElement?.classList.remove('selected');
    selectedElement = selected ? $(view === 'map' ? 'mapWorld' : 'outlinePanel').querySelector('[data-node-id="' + selected + '"]') : null;
    selectedElement?.classList.add('selected');
  }
  syncContext();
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
/** @brief テキスト編集中の内容を確定する。
 * @return 反映できたか */
function flush() {
  if (composingNode) return false;
  let title;
  try { title = Tree.validateTitle($('docTitle').value); }
  catch (err) { notify(err.message, true); return false; }
  const pos = Tree.find(doc.roots, selected);
  const label = (editingLabel?.textContent ?? selectedText).trim();
  if (view !== 'markdown' && pos) {
    try { Tree.normalize([{text: label, children: []}], false); }
    catch (err) {
      notify(err.message, true);
      if (editingNode) {
        editingLabel?.focus({preventScroll:true});
      }
      return false;
    }
  }
  let roots = null;
  if (view === 'markdown' && $('markdownText').value !== mdBase) {
    try { roots = Tree.parse($('markdownText').value, 'markdown').roots; }
    catch (err) { notify(err.message, true); return false; }
  }
  if (title !== doc.title || roots || (view !== 'markdown' && pos && label !== pos.item.text)) {
    remember(); doc.title = title;
    if (roots) { doc.roots = roots; selected = null; editingNode = false; }
    if (view !== 'markdown' && pos) { pos.item.text = label; }
    editingNode = false;
    render();
  } else if (editingNode) {
    editingNode = false;
    syncContext();
  }
  return true;
}
/** @brief 編集後の階層を検証する。
 * @param [in] action 変更操作
 * @retval true 変更成功
 * @retval false 変更なし、または失敗 */
function edit(action) {
  if (!flush()) return false;
  const previous = snapshot();
  try {
    if (action(Tree.find(doc.roots, selected)) === false) return false;
    Tree.normalize(doc.roots, false);
  } catch (err) {
    doc = previous.doc; selected = previous.selected; notify(err.message, true); render(); return false;
  }
  pushHistory(past, previous); future = [];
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
  element.addEventListener('pointerdown', event => { pointerType = event.pointerType; });
  element.onclick = event => {
    if (editingLabel === element) return;
    const type = event.detail === 0 ? '' : pointerType || event.pointerType;
    pointerType = '';
    if (!selectNode(id)) return;
    if (type !== 'touch' && type !== 'pen') {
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
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (view === 'outline' && selected === id && event.key === 'Tab') {
      event.preventDefault();
      changeOutlineDepth(!event.shiftKey);
      return;
    }
    if (event.shiftKey) return;
    if (event.key === 'F2') {
      event.preventDefault();
      if (selectNode(id) && !editingNode) { beginNodeEdit(); }
    } else if (selected === id && (event.key === 'Tab' || event.key === 'Enter')) {
      event.preventDefault();
      add(event.key === 'Enter');
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault(); selectNode(id);
    }
  });
}
/** @brief 項目をアウトラインとして描画する。 */
function renderOutline() {
  const panel = $('outlinePanel'); const fragment = document.createDocumentFragment(); selectedElement = null;
  /** @brief 階層ごとの行を生成する。
   * @param [in] items 項目配列
   * @param [in] depth 深さ */
  function visit(items, depth) {
    for (const item of items) {
      const row = document.createElement('div'); row.className = `outline-row${item.id === selected ? ' selected' : ''}`; row.style.paddingLeft = `${depth * 20}px`; row.dataset.nodeId = item.id; if (item.id === selected) { selectedElement = row; }
      const fold = document.createElement('button'); fold.className = 'fold'; fold.textContent = item.children.length ? (folded.has(item.id) ? '▸' : '▾') : '·'; fold.disabled = !item.children.length; fold.setAttribute('aria-label', '子項目の表示切替');
      fold.onclick = () => { if (!flush()) return; if (folded.has(item.id)) { folded.delete(item.id); } else { folded.add(item.id); } renderOutline(); if (selected && !selectedElement) { selected = null; editingNode = false; } render(false); };
      row.onclick = event => { if (event.target === row && selectNode(item.id)) { focusSelectedNode(); } };
      const label = document.createElement('div'); label.className = 'node-label'; label.textContent = item.text; bindNodeInteraction(label, item.id);
      row.append(fold, label); fragment.append(row);
      if (!folded.has(item.id)) visit(item.children, depth + 1);
    }
  }
  visit(doc.roots, 0);
  if (!doc.roots.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '最初の項目を追加してください。'; fragment.append(empty); }
  panel.replaceChildren(fragment);
}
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
  for (const edge of layout.edges) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', Tree.edgePath(edge)); path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#A49B8B'); path.setAttribute('stroke-width', '2'); svg.append(path); }
  fragment.append(svg);
  for (const n of layout.nodes) {
    const el = document.createElement('div'); el.className = `map-node${n.root ? ' root' : ''}${n.id === selected && n.id ? ' selected' : ''}${n.id ? '' : ' virtual'}`;
    Object.assign(el.style, {left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px`, whiteSpace: 'pre-wrap'}); el.textContent = n.lines.join('\n'); el.title = n.text;
    if (n.id) { el.dataset.nodeId = n.id; if (n.id === selected) { selectedElement = el; } bindNodeInteraction(el, n.id); }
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
/** @brief 子または兄弟の項目を追加する。
 * @param [in] sibling 兄弟として追加するか */
function add(sibling) {
  const added = edit(pos => { const item = Tree.node('新しい項目'); if (pos && sibling) { pos.siblings.splice(pos.index + 1, 0, item); } else if (pos) { pos.item.children.push(item); folded.delete(pos.item.id); } else { doc.roots.push(item); } selected = item.id; });
  if (added && selectedElement) { selectedElement.scrollIntoView({block:'nearest', inline:'nearest'}); beginNodeEdit(); }
}
/** @brief Outlineの選択項目を1段移動し、子項目と編集状態を維持する。
 * @param [in] indent 階層を下げる場合はtrue、上げる場合はfalse */
function changeOutlineDepth(indent) {
  if (view !== 'outline') return;
  const position = Tree.find(doc.roots, selected);
  if (!position || (indent ? position.index === 0 : !position.parent)) return;
  const resumeEdit = editingNode;
  const changed = edit(pos => {
    if (indent) {
      const parent = pos.siblings[pos.index - 1];
      pos.siblings.splice(pos.index, 1);
      parent.children.push(pos.item);
      folded.delete(parent.id);
    } else {
      const parent = Tree.find(doc.roots, pos.parent.id);
      pos.siblings.splice(pos.index, 1);
      parent.siblings.splice(parent.index + 1, 0, pos.item);
    }
  });
  if (!changed) return;
  selectedElement?.scrollIntoView({block:'nearest', inline:'nearest'});
  if (resumeEdit) {
    beginNodeEdit(false);
  } else {
    focusSelectedNode();
  }
}
/** @brief 履歴からドキュメントを復元する。
 * @param [in] undo 元に戻す方向か */
function history(undo) {
  if (!flush()) return;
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
    default: return [Tree.toText(doc.roots, true), 'md', 'text/markdown'];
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
$('applyNode').onclick = finishNodeEdit;
$('emptyAdd').onclick = () => add(false);
$('addChild').onclick = () => add(false); $('addSibling').onclick = () => add(true);
$('remove').onclick = () => edit(pos => { if (!pos) return; if (pos.item.children.length && !confirm('子項目も含めて削除しますか？')) return false; pos.siblings.splice(pos.index, 1); selected = null; editingNode = false; });
$('indent').onclick = () => changeOutlineDepth(true);
$('outdent').onclick = () => changeOutlineDepth(false);
for (const [id, offset] of [['up', -1], ['down', 1]]) $(id).onclick = () => edit(pos => { if (!pos || !pos.siblings[pos.index + offset]) return; [pos.siblings[pos.index], pos.siblings[pos.index + offset]] = [pos.siblings[pos.index + offset], pos.siblings[pos.index]]; });
$('undo').onclick = () => history(true); $('redo').onclick = () => history(false);
$('zoomIn').onclick = () => { zoom = Math.min(2, zoom * 1.25); applyZoom(); }; $('zoomOut').onclick = () => { zoom = Math.max(.05, zoom / 1.25); applyZoom(); }; $('fit').onclick = fit;
$('markdownText').oninput = () => { $('mdStatus').textContent = '編集中'; refreshStatus(); schedulePreview(); scheduleMarkdownHeight(); };
$('mdSource').onclick = () => setPreviewMode('source');
$('mdSplit').onclick = () => setPreviewMode('split');
$('mdPreviewOnly').onclick = () => setPreviewMode('preview');
$('mdAutoHeight').onclick = () => setMarkdownAutoHeight(!markdownAutoHeight);
window.addEventListener('resize', scheduleMarkdownHeight);
matchMedia(COMPACT_PREVIEW_QUERY).addEventListener('change', syncMarkdownPreview);
$('applyMarkdown').onclick = () => { if (flush()) { notify('階層に反映しました。'); } };
$('copyMarkdown').onclick = () => { if (flush()) copy(Tree.toText(doc.roots, true)); };
$('newDoc').onclick = () => { if (dirty() && !confirm('未エクスポートの変更があります。新規作成しますか？')) return; remember(); doc = {title:'無題', roots:[Tree.node('テーマ')]}; selected = null; editingNode = false; saved = Tree.toJson(doc); folded.clear(); notify(''); render(); if (view === 'map') centerMap(); };
$('importBtn').onclick = () => { if (!flush()) return; $('importText').value = ''; $('fileInput').value = ''; $('importError').textContent = ''; $('importFormat').value = 'auto'; importName = ''; $('importDialog').showModal(); };
$('fileInput').onchange = async () => { const file = $('fileInput').files[0]; if (!file) return; $('importError').textContent = ''; $('importText').value = ''; importName = ''; try { if (file.size > 24_000_000) throw Error('ファイルが大きすぎます。'); const value = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); $('importText').value = value; importName = file.name; } catch (err) { $('importError').textContent = err.message; } };
$('doImport').onclick = () => { try { if ($('importError').textContent && !$('importText').value) return; const imported = Tree.parse($('importText').value, $('importFormat').value, importName); const warning = [imported.warning, dirty() ? '未エクスポートの変更を置き換えます。' : ''].filter(Boolean).join('\n'); if (warning && !confirm(warning + '\n続けますか？')) return; remember(); doc = {title: imported.title, roots: imported.roots}; selected = null; editingNode = false; saved = Tree.toJson(doc); folded.clear(); $('importDialog').close(); render(); if (view === 'map') centerMap(); notify('読み込みました。'); } catch (err) { $('importError').textContent = err.message; } };
$('exportBtn').onclick = () => { if (!flush()) return; $('exportFormat').dispatchEvent(new Event('change')); $('exportDialog').showModal(); };
$('exportFormat').onchange = () => { const format = $('exportFormat').value; $('exportNote').textContent = {markdown:'階層付き箇条書き。文書名はファイル名として保存します。', outline:'インデント付きテキスト。文書名はファイル名として保存します。', opml:'対応するアウトライナーで再利用できます。', mindmap:'FreeMindのテキスト・階層。複数のルートには仮の中心ノードを追加します。', json:'タイトルと階層を保持するtotonouの編集用形式です。', svg:'画像として保存します。再編集用にはJSONを保存してください。'}[format]; };
$('copyExport').onclick = () => copy(exportData($('exportFormat').value)[0]);
$('downloadExport').onclick = () => { const format = $('exportFormat').value; const [content, extension, mime] = exportData(format); const url = URL.createObjectURL(new Blob([content], {type:`${mime};charset=utf-8`})); const link = document.createElement('a'); link.href = url; link.download = `${doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'untitled'}.${extension}`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); if (format !== 'svg') saved = contentKey; $('exportDialog').close(); refreshStatus(); notify('エクスポートを開始しました。'); };
window.addEventListener('beforeunload', event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } });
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
  if (view !== 'markdown' || previewMode === 'source') return;
  const source = $('markdownText').value;
  if (source === previewSource) return;
  Preview.render($('markdownPreview'), source);
  previewSource = source;
}
/** @brief 入力停止後のみプレビューを更新する。 */
function schedulePreview() {
  cancelPreview();
  if (view !== 'markdown' || previewMode === 'source') return;
  previewTimer = setTimeout(updatePreview, PREVIEW_DELAY_MS);
}
/** @brief 端末幅と表示モードをプレビュー領域に反映する。 */
function syncMarkdownPreview() {
  cancelPreview();
  if (view !== 'markdown') {
    cancelMarkdownHeight();
    return;
  }
  const compact = matchMedia(COMPACT_PREVIEW_QUERY).matches;
  if (compact && previewMode === 'split') {
    previewMode = 'preview';
  }
  $('mdSplit').hidden = compact;
  $('markdownWorkspace').dataset.layout = previewMode;
  $('markdownText').hidden = previewMode === 'preview';
  $('markdownPreview').hidden = previewMode === 'source';
  for (const [id, mode] of [['mdSource', 'source'], ['mdSplit', 'split'], ['mdPreviewOnly', 'preview']]) {
    $(id).setAttribute('aria-pressed', String(mode === previewMode));
  }
  updatePreview();
  scheduleMarkdownHeight();
}
/** @brief ソース・分割・プレビューを切り替える。
 * @param [in] mode 表示方法 */
function setPreviewMode(mode) {
  previewMode = mode;
  syncMarkdownPreview();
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
  if (view !== 'markdown' || !markdownAutoHeight || source.hidden) return;
  source.style.height = '0px';
  const border = source.offsetHeight - source.clientHeight;
  source.style.height = (source.scrollHeight + border) + 'px';
}
/** @brief 描画フレーム単位で高さ計算をまとめる。 */
function scheduleMarkdownHeight() {
  cancelMarkdownHeight();
  if (view !== 'markdown' || !markdownAutoHeight || $('markdownText').hidden) return;
  markdownHeightFrame = requestAnimationFrame(resizeMarkdownSource);
}
/** @brief 固定表示と自動全体表示を切り替える。
 * @param [in] enabled 自動全体表示を有効にするか */
function setMarkdownAutoHeight(enabled) {
  markdownAutoHeight = enabled;
  $('markdownWorkspace').dataset.autoHeight = String(enabled);
  $('mdAutoHeight').setAttribute('aria-pressed', String(enabled));
  $('mdAutoHeight').title = enabled ? '固定表示に戻す' : '内容に合わせて高さを自動調整';
  $('markdownText').style.height = '';
  scheduleMarkdownHeight();
}
/** @brief ノードの編集状態を解除し、通常表示に戻す。 */
function detachNodeEditor() {
  if (!editingLabel) return;
  editingLabel.removeAttribute('contenteditable');
  editingLabel.removeAttribute('aria-multiline');
  editingLabel.setAttribute('role', 'button');
  editingLabel.classList.remove('inline-node-editor');
  editingLabel.textContent = originalDisplayText;
  editingLabel = null;
  composingNode = false;
}
/** @brief 選択ノードそのものをプレーンテキスト編集可能にする。 */
function attachNodeEditor() {
  const label = view === 'outline' ? selectedElement?.querySelector('.node-label') : selectedElement;
  if (!label || editingLabel === label) return;
  detachNodeEditor();
  editingLabel = label;
  originalDisplayText = label.textContent;
  label.textContent = selectedText;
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
  $('applyNode').hidden = !editingNode || !touch;
  document.body.classList.toggle('context-open', visible);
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
  const bounds = $(view === 'map' ? 'viewport' : 'outlinePanel').getBoundingClientRect();
  const visibleTop = Math.max(0, bounds.top);
  const visibleBottom = Math.min(innerHeight, bounds.bottom);
  const visible = rect.bottom > visibleTop && rect.top < visibleBottom && rect.right > Math.max(0, bounds.left) && rect.left < Math.min(innerWidth, bounds.right);
  panel.style.visibility = visible || editingNode ? '' : 'hidden';
  const width = panel.offsetWidth, height = panel.offsetHeight;
  const x = view === 'outline' ? rect.left + 12 : rect.left + (rect.width - width) / 2;
  const y = rect.bottom + 8 + height <= innerHeight - 8 ? rect.bottom + 8 : rect.top - height - 8;
  panel.style.left = Math.max(8, Math.min(innerWidth - width - 8, x)) + 'px';
  panel.style.top = Math.max(8, Math.min(innerHeight - height - 8, y)) + 'px';
  panel.style.bottom = '';
}
/** @brief 選択項目を編集状態に切り替える。
 * @param [in] selectAll 全文を選択するか（falseの場合は末尾にカーソル） */
function beginNodeEdit(selectAll = true) {
  if (!selectedElement || view === 'markdown') return;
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
  if (view === 'outline' && event.key === 'Tab' && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    changeOutlineDepth(!event.shiftKey);
  } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault(); add(false);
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
  const button = view === 'outline' ? selectedElement?.querySelector('.node-label') : selectedElement;
  button?.focus({preventScroll:true});
}
/** @brief 入力を確定して操作パネルへ戻る。 */
function finishNodeEdit() {
  if (!flush()) return;
  editingNode = false; syncContext(); focusSelectedNode();
}
/** @brief 選択解除前に未確定の入力を保存する。 */
function clearSelection() {
  if (!selected || !flush()) return;
  lastTap = null; selected = null; editingNode = false; render(false);
}
for (const id of ['viewport', 'outlinePanel']) {
  $(id).addEventListener('click', event => { if (!event.target.closest('[data-node-id]')) { clearSelection(); } });
}
// Clicks inside the editor or its controls must not finish the edit.
document.addEventListener('click', event => {
  if (!editingNode || composingNode || event.target.closest('[data-node-id], #contextPanel, #emptyAdd')) return;
  flush();
});
window.addEventListener('scroll', positionContext, true);
window.addEventListener('resize', positionContext);
window.visualViewport?.addEventListener('resize', positionContext);
window.visualViewport?.addEventListener('scroll', positionContext);
for (const id of ['zoomIn', 'zoomOut', 'fit']) { $(id).addEventListener('click', () => requestAnimationFrame(positionContext)); }
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || composingNode || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
  const target = event.target;
  const textInput = target?.isContentEditable || target?.matches?.('input, textarea, select');
  if (!textInput && (event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z' || key === 'y') {
      event.preventDefault(); history(key === 'z' && !event.shiftKey); return;
    }
  }
  if (event.key === 'Delete' && view !== 'markdown' && selected && !editingNode && !textInput && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) {
      $('remove').click();
    }
    return;
  }
  if (event.key !== 'Escape' || view === 'markdown' || !selected) return;
  event.preventDefault();
  if (editingNode) {
    editingNode = false; syncContext(); refreshStatus(); focusSelectedNode();
  } else {
    clearSelection();
  }
});
render(); centerMap();
