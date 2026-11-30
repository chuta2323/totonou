/** @file @brief ローカル完結型の3モードエディター。 */
'use strict';
const $ = id => document.getElementById(id);
const HISTORY_LIMIT = 60;
let doc = {title: '無題', roots: [Tree.node('テーマ')]};
let selected = doc.roots[0].id;
let view = 'map';
let zoom = 1;
let folded = new Set();
let past = [], future = [];
let saved = Tree.toJson(doc);
let mdBase = '';
let importName = '';
let layout = null;
/** @brief 現在のドキュメントを複製する。
 * @return 履歴用データ */
function snapshot() { return {doc: structuredClone(doc), selected}; }
/** @brief 編集前の状態を履歴に追加する。 */
function remember() {
  past.push(snapshot());
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
}
/** @brief 作業内容を変更したか判定する。
 * @return 未出力の変更の有無 */
function dirty() { return Tree.toJson(doc) !== saved || (view === 'markdown' && $('markdownText').value !== mdBase) || $('docTitle').value !== doc.title || (view !== 'markdown' && $('nodeText').value !== (Tree.find(doc.roots, selected)?.item.text ?? '')); }
/** @brief 操作結果を表示する。
 * @param [in] message メッセージ
 * @param [in] error エラーか */
function notify(message, error = false) {
  $('message').textContent = message; $('message').hidden = !message; $('message').classList.toggle('error', error);
}
/** @brief ドキュメントとUIを同期する。 */
function render() {
  if (!Tree.find(doc.roots, selected)) selected = doc.roots[0]?.id ?? null;
  $('docTitle').value = doc.title;
  const pos = Tree.find(doc.roots, selected);
  $('nodeText').value = pos?.item.text ?? '';
  $('nodeText').disabled = !pos;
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
  $('toolbar').hidden = view === 'markdown';
  $('nodeEditor').hidden = view === 'markdown';
  for (const control of document.querySelectorAll('[data-organize]')) { control.hidden = view !== 'outline'; }
  for (const tab of document.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    $(`${tab.dataset.view}Panel`).hidden = tab.dataset.view !== view;
  }
  if (view === 'map') renderMap();
  if (view === 'outline') renderOutline();
  if (view === 'markdown') {
    mdBase = Tree.toText(doc.roots, true); $('markdownText').value = mdBase; $('mdStatus').textContent = '';
  }
  refreshStatus();
}
/** @brief 保存状態と項目数を表示する。 */
function refreshStatus() {
  let count = 0;
  /** @brief 階層中の項目を数える。
   * @param [in] items 項目配列 */
  function visit(items) { for (const item of items) { count++; visit(item.children); } }
  visit(doc.roots);
  $('count').textContent = `${count} 項目`;
  $('status').textContent = dirty() ? '未エクスポートの変更あり' : '変更なし';
}
/** @brief テキスト編集中の内容を確定する。
 * @return 反映できたか */
function flush() {
  const title = $('docTitle').value.trim() || '無題';
  const pos = Tree.find(doc.roots, selected);
  const label = $('nodeText').value.trim();
  if (view !== 'markdown' && pos && !label) { notify('項目名を入力してください。', true); return false; }
  let roots = null;
  if (view === 'markdown' && $('markdownText').value !== mdBase) {
    try { roots = Tree.parse($('markdownText').value, 'markdown').roots; }
    catch (err) { notify(err.message, true); return false; }
  }
  if (title !== doc.title || roots || (view !== 'markdown' && pos && label !== pos.item.text)) {
    remember(); doc.title = title;
    if (roots) { doc.roots = roots; selected = roots[0]?.id ?? null; }
    if (view !== 'markdown' && pos) pos.item.text = label;
    render();
  }
  return true;
}
/** @brief 編集後の階層を検証する。
 * @param [in] action 変更操作 */
function edit(action) {
  if (!flush()) return;
  const previous = snapshot();
  try { action(Tree.find(doc.roots, selected)); Tree.normalize(doc.roots); }
  catch (err) { doc = previous.doc; selected = previous.selected; notify(err.message, true); render(); return; }
  past.push(previous); if (past.length > HISTORY_LIMIT) past.shift(); future = [];
  notify(''); render();
}
/** @brief 項目を選択する。
 * @param [in] id 項目ID */
function selectNode(id) {
  if (!flush() || selected === id) return;
  selected = id; render();
}
/** @brief 項目をアウトラインとして描画する。 */
function renderOutline() {
  const panel = $('outlinePanel'); panel.replaceChildren();
  /** @brief 階層ごとの行を生成する。
   * @param [in] items 項目配列
   * @param [in] depth 深さ */
  function visit(items, depth) {
    for (const item of items) {
      const row = document.createElement('div'); row.className = `outline-row${item.id === selected ? ' selected' : ''}`; row.style.paddingLeft = `${depth * 20}px`;
      const fold = document.createElement('button'); fold.className = 'fold'; fold.textContent = item.children.length ? (folded.has(item.id) ? '▸' : '▾') : '·'; fold.disabled = !item.children.length; fold.setAttribute('aria-label', '子項目の表示切替');
      fold.onclick = () => { if (folded.has(item.id)) folded.delete(item.id); else folded.add(item.id); renderOutline(); };
      const label = document.createElement('button'); label.className = 'node-label'; label.textContent = item.text; label.onclick = () => selectNode(item.id); label.ondblclick = () => { $('nodeText').focus(); $('nodeText').select(); };
      row.append(fold, label); panel.append(row);
      if (!folded.has(item.id)) visit(item.children, depth + 1);
    }
  }
  visit(doc.roots, 0);
  if (!doc.roots.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '「＋ 子項目」で最初の項目を追加'; panel.append(empty); }
}
/** @brief マップの倍率を反映する。 */
function applyZoom() {
  if (!layout) return;
  $('mapSizer').style.width = `${layout.width * zoom}px`; $('mapSizer').style.height = `${layout.height * zoom}px`;
  $('mapWorld').style.transform = `scale(${zoom})`; $('zoomValue').textContent = `${Math.round(zoom * 100)}%`;
}
/** @brief マップを描画する。 */
function renderMap() {
  layout = Tree.layout(doc); const world = $('mapWorld'); world.replaceChildren();
  world.style.width = `${layout.width}px`; world.style.height = `${layout.height}px`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', layout.width); svg.setAttribute('height', layout.height);
  for (const edge of layout.edges) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', Tree.edgePath(edge)); path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#A49B8B'); path.setAttribute('stroke-width', '2'); svg.append(path); }
  world.append(svg);
  for (const n of layout.nodes) {
    const el = document.createElement(n.id ? 'button' : 'div'); el.className = `map-node${n.root ? ' root' : ''}${n.id === selected && n.id ? ' selected' : ''}${n.id ? '' : ' virtual'}`;
    Object.assign(el.style, {left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px`, whiteSpace: 'pre-wrap'}); el.textContent = n.lines.join('\n'); el.title = n.text;
    if (n.id) { el.onclick = () => selectNode(n.id); el.ondblclick = () => { $('nodeText').focus(); $('nodeText').select(); }; }
    world.append(el);
  }
  applyZoom();
}
/** @brief マップ全体が画面に収まる倍率を設定する。 */
function fit() {
  if (!layout) return;
  zoom = Math.max(.05, Math.min(1, $('viewport').clientWidth / layout.width, $('viewport').clientHeight / layout.height)); applyZoom(); $('viewport').scrollTo(0, 0);
}
/** @brief 形式を切り替える。
 * @param [in] next 次の表示形式 */
function switchView(next) { if (next === view || !flush()) return; view = next; notify(''); render(); if (view === 'map') fit(); }
/** @brief 子または兄弟の項目を追加する。
 * @param [in] sibling 兄弟として追加するか */
function add(sibling) {
  edit(pos => { const item = Tree.node('新しい項目'); if (pos && sibling) { pos.siblings.splice(pos.index + 1, 0, item); } else if (pos) { pos.item.children.push(item); folded.delete(pos.item.id); } else { doc.roots.push(item); } selected = item.id; });
  $('nodeText').focus(); $('nodeText').select();
}
/** @brief 履歴からドキュメントを復元する。
 * @param [in] undo 元に戻す方向か */
function history(undo) {
  if (!flush()) return;
  const from = undo ? past : future, to = undo ? future : past;
  if (!from.length) return;
  to.push(snapshot()); const state = from.pop(); doc = state.doc; selected = state.selected; render(); notify('');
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
$('nodeText').oninput = refreshStatus; $('nodeText').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); flush(); } };
$('applyNode').onclick = flush;
$('addChild').onclick = () => add(false); $('addSibling').onclick = () => add(true);
$('remove').onclick = () => edit(pos => { if (!pos) return; if (pos.item.children.length && !confirm('子項目も含めて削除しますか？')) return; pos.siblings.splice(pos.index, 1); selected = pos.siblings[Math.min(pos.index, pos.siblings.length - 1)]?.id ?? pos.parent?.id ?? null; });
$('indent').onclick = () => edit(pos => { if (!pos || !pos.index) return; const parent = pos.siblings[pos.index - 1]; pos.siblings.splice(pos.index, 1); parent.children.push(pos.item); folded.delete(parent.id); });
$('outdent').onclick = () => edit(pos => { if (!pos?.parent) return; const parent = Tree.find(doc.roots, pos.parent.id); pos.siblings.splice(pos.index, 1); parent.siblings.splice(parent.index + 1, 0, pos.item); });
for (const [id, offset] of [['up', -1], ['down', 1]]) $(id).onclick = () => edit(pos => { if (!pos || !pos.siblings[pos.index + offset]) return; [pos.siblings[pos.index], pos.siblings[pos.index + offset]] = [pos.siblings[pos.index + offset], pos.siblings[pos.index]]; });
$('undo').onclick = () => history(true); $('redo').onclick = () => history(false);
$('zoomIn').onclick = () => { zoom = Math.min(2, zoom * 1.25); applyZoom(); }; $('zoomOut').onclick = () => { zoom = Math.max(.05, zoom / 1.25); applyZoom(); }; $('fit').onclick = fit;
$('markdownText').oninput = () => { $('mdStatus').textContent = '編集中'; refreshStatus(); };
$('applyMarkdown').onclick = () => { if (flush()) { notify('階層に反映しました。'); } };
$('copyMarkdown').onclick = () => { if (flush()) copy(Tree.toText(doc.roots, true)); };
$('newDoc').onclick = () => { if (dirty() && !confirm('未エクスポートの変更があります。新規作成しますか？')) return; remember(); doc = {title:'無題', roots:[Tree.node('テーマ')]}; selected = doc.roots[0].id; saved = Tree.toJson(doc); folded.clear(); notify(''); render(); if (view === 'map') fit(); };
$('importBtn').onclick = () => { if (!flush()) return; $('importText').value = ''; $('fileInput').value = ''; $('importError').textContent = ''; $('importFormat').value = 'auto'; importName = ''; $('importDialog').showModal(); };
$('fileInput').onchange = async () => { const file = $('fileInput').files[0]; if (!file) return; $('importError').textContent = ''; $('importText').value = ''; importName = ''; try { if (file.size > 8_000_000) throw Error('ファイルが大きすぎます。'); const value = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); $('importText').value = value; importName = file.name; } catch (err) { $('importError').textContent = err.message; } };
$('doImport').onclick = () => { try { if ($('importError').textContent && !$('importText').value) return; const imported = Tree.parse($('importText').value, $('importFormat').value, importName); if (dirty() && !confirm('未エクスポートの変更を置き換えますか？')) return; remember(); doc = imported; selected = doc.roots[0]?.id ?? null; saved = Tree.toJson(doc); folded.clear(); $('importDialog').close(); render(); if (view === 'map') fit(); notify('読み込みました。'); } catch (err) { $('importError').textContent = err.message; } };
$('exportBtn').onclick = () => { if (!flush()) return; $('exportFormat').value = view === 'markdown' ? 'markdown' : view === 'outline' ? 'opml' : 'mindmap'; $('exportFormat').dispatchEvent(new Event('change')); $('exportDialog').showModal(); };
$('exportFormat').onchange = () => { const format = $('exportFormat').value; $('exportNote').textContent = {markdown:'階層をMarkdownの箇条書きとして保存します。', outline:'インデント付きテキストとして保存します。', opml:'対応するアウトライナーで再利用できます。', mindmap:'FreeMind互換のテキスト・階層として保存します。', json:'タイトルと階層を保持するtotonouの編集用形式です。', svg:'画像として保存します。再編集用にはJSONを保存してください。'}[format]; };
$('copyExport').onclick = () => copy(exportData($('exportFormat').value)[0]);
$('downloadExport').onclick = () => { const format = $('exportFormat').value; const [content, extension, mime] = exportData(format); const url = URL.createObjectURL(new Blob([content], {type:`${mime};charset=utf-8`})); const link = document.createElement('a'); link.href = url; link.download = `${doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'untitled'}.${extension}`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); if (format !== 'svg') saved = Tree.toJson(doc); $('exportDialog').close(); refreshStatus(); notify('エクスポートを開始しました。'); };
window.addEventListener('beforeunload', event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } });
render(); fit();
