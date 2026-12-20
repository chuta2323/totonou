/** @file @brief Shared editor shell and one logical edit per operation. */
import {useCallback,useEffect,useMemo,useRef,useState, type KeyboardEvent, type ClipboardEvent} from 'react';
import {ROOT_ID, Tree, type Edit, type MediaKind} from './domain/document.ts';
import {BlockFields, ImageFields, TableFields} from './components/MediaEditor.tsx';
import {Header} from './components/Header.tsx';
import {PrintView} from './components/PrintView.tsx';
import {Footer} from './components/Footer.tsx';
import {MarkdownEditor} from './components/Markdown/Editor.tsx';
import {Mindmap} from './components/Mindmap.tsx';
import {BRANCH_TYPE, copyBranch, readBranch, readDeviceBranch, writeBranch} from './application/branch-clipboard.ts';
import {foldedIds, nodeAtPath} from './domain/map-view.ts';
import {applyEdit, applyMarkdown} from './application/commands.ts';
import type {Platform,Snapshot} from './platform/types.ts';

/** @brief Display and edit a document independently of its storage.
 * @param [in] props Host adapter
 * @return Shared editor */
export function App({platform}:{platform:Platform}) {
  const [state,setState]=useState<Snapshot>();
  const [selected,setSelected]=useState(ROOT_ID);
  const [draft,setDraft]=useState<string|null>(null);
  const [error,setError]=useState('');
  const [deleteTarget,setDeleteTarget]=useState<string|null>(null);
  const [nodeWidth, setNodeWidth] = useState(Tree.DEFAULT_NODE_WIDTH);
  const [evenSpacing, setEvenSpacing] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 761px)').matches);
  const [focusId, setFocusId] = useState<string>();
  const fitMap = useRef<(() => void) | undefined>(undefined);
  const [zoom, setZoom] = useState(1);
  const mapScroll = useRef({left: 0, top: 0});
  const saveMapSoon = useRef<() => void>(() => {});
  const [copied, setCopied] = useState<ReturnType<typeof copyBranch>>();
  const clipboardContext = useRef<{revision: number; id: string; enabled: boolean} | undefined>(undefined);

  const [printing, setPrinting] = useState(false);
  const finishPrint = useCallback(() => setPrinting(false), []);
  const [markdown, setMarkdown] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<string>();
  const [draftRevision, setDraftRevision] = useState<number>();
  const [draftKind, setDraftKind] = useState<'rename' | 'note' | MediaKind>('rename');
  const [insertMedia, setInsertMedia] = useState(false);
  const restored = useRef(false);
  const [arrowStart, setArrowStart] = useState<{id: string; revision: number}>();
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const layout = useMemo(() => state ? Tree.layout(state.doc, folded, nodeWidth, undefined, undefined, !wide || !evenSpacing) : null,
    [state?.doc, folded, nodeWidth, wide, evenSpacing]);
  const focusMembers = useMemo(() => {
    const item = focusId && state && Tree.find(state.doc.roots, focusId)?.item;
    if (!item) return;
    const members = new Set<string>();
    const pending = [item];
    while (pending.length) {
      const node = pending.pop()!;
      members.add(node.id);
      pending.push(...node.children);
    }
    return members;
  }, [focusId, state?.doc]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 761px)');
    const update = () => setWide(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const stop = platform.subscribe(snapshot => {
      setState(snapshot);
      if (restored.current) return;
      restored.current = true;
      const map = platform.readMapView?.();
      if (map) {
        setZoom(map.zoom);
        mapScroll.current = {left: map.left, top: map.top};
        setFolded(foldedIds(snapshot.doc.roots, map.folded));
      }
      const saved = platform.readDraft?.();
      if (!saved) return;
      if (saved.kind === 'markdown') {
        setMarkdown(true);
        setSourceDraft(saved.value);
      } else {
        const nodeId = saved.path.length ? nodeAtPath(snapshot.doc.roots, saved.path)?.id : ROOT_ID;
        if (!nodeId) return;
        setSelected(nodeId);
        setDraftKind(saved.kind);
        setInsertMedia(saved.insert);
        setDraft(saved.value);
      }
      setDraftRevision(snapshot.revision);
    });
    platform.start();
    return stop;
  }, [platform]);

  useEffect(() => {
    if (!state) return;
    if (sourceDraft !== undefined) {
      platform.writeDraft?.({kind: 'markdown', value: sourceDraft, path: [], insert: false}, draftRevision ?? -1);
    } else if (draft !== null) {
      const path = Tree.pathFor(state.doc.roots, selected);
      if (path) {
        platform.writeDraft?.({kind: draftKind, value: draft, path, insert: insertMedia}, draftRevision ?? -1);
      }
    } else {
      platform.writeDraft?.(undefined, state.revision);
    }
  }, [platform, state?.doc, state?.revision, draft, draftKind, sourceDraft, selected, draftRevision, insertMedia]);
  useEffect(() => {
    if (!state || !platform.writeMapView) return;
    const {doc, revision} = state;
    let timer: number | undefined;
    /** @brief Persist current view settings on scroll idle or before the browser closes. */
    function saveView() {
      window.clearTimeout(timer);
      const paths = [...folded].flatMap(node => {
        const path = Tree.pathFor(doc.roots, node);
        return path ? [path] : [];
      });
      platform.writeMapView?.({zoom, ...mapScroll.current, folded: paths}, revision);
    }
    saveMapSoon.current = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveView, 150);
    };
    saveMapSoon.current();
    window.addEventListener('pagehide', saveView);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', saveView);
    };
  }, [platform, state?.doc, state?.revision, zoom, folded]);

  if(!state || !layout)return <main>読み込み中…</main>;
  const doc=state.doc;
  const target=layout.nodes.find(node=>(node.id??ROOT_ID)===selected)??layout.nodes[0];
  const id=target.id??ROOT_ID;
  const selectedNode = target.root ? undefined : Tree.find(doc.roots, id)?.item;
  const table = Tree.tableInfo(selectedNode?.text ?? '');
  const image = Tree.imageInfo(selectedNode?.text ?? '');
  const block = selectedNode ? Tree.nodeBlock(selectedNode) : null;
  const canClipboard = !markdown && !state.busy && draft === null && !arrowStart && !deleteTarget && state.format === 'json';
  clipboardContext.current = {revision: state.revision, id, enabled: canClipboard};
  const editable=target.root||Tree.isTextNode(Tree.find(doc.roots,id)!.item);
  /** @brief Apply and forward an edit through the selected host.
   * @param [in] edit Logical edit */
  async function apply(edit:Edit) {
    if(!state||state.busy)return;
    try {
      if (draft !== null && draftRevision !== state.revision) throw Error('文書が更新されました。入力内容を確認し、開き直してください。');
      await applyEdit(platform, state, edit);
      setDraft(null);
      setDeleteTarget(null);
      setError('');
    }
    catch(error){setError(String(error));}
  }
  /** @brief Start editing the selection. */
  function begin(nodeId = id) {
    if (!state || state.busy || draft !== null) return;
    const node = Tree.find(state.doc.roots, nodeId)?.item;
    if (node && state.format === 'json' && !Tree.isTextNode(node)) {
      const kind = Tree.tableInfo(node.text) ? 'table' : Tree.imageInfo(node.text) ? 'image' : Tree.nodeBlock(node) ? 'block' : undefined;
      if (kind) {
        beginMedia(kind, nodeId);
      }
      return;
    }
    if (nodeId !== ROOT_ID && (!node || !Tree.isTextNode(node))) return;
    setSelected(nodeId);
    setDraftKind('rename');
    setDraft(node?.text ?? state.doc.title);
    setDraftRevision(state.revision);
  }

  /** @brief Edit an existing media node or insert a child node. */
  function beginMedia(kind: MediaKind, nodeId = id) {
    if (!state || state.busy || draft !== null) return;
    setDraftKind(kind);
    const node = Tree.find(state.doc.roots, nodeId)?.item;
    const existing = node ? {table: Tree.tableInfo(node.text), image: Tree.imageInfo(node.text), block: Tree.nodeBlock(node)}[kind] : null;
    setSelected(nodeId);
    const initial = {
      table: {rows: [['見出し', '見出し'], ['', '']], align: ['', '']},
      image: {alt: '', src: ''},
      block: {kind: 'codeBlock', language: '', body: ''},
    };
    setInsertMedia(!existing);
    setDraft(JSON.stringify(existing ?? initial[kind]));
    setDraftRevision(state.revision);
  }

  /** @brief Dispatch the active editor's draft as one history operation. */
  function commitDraft() {
    if (draft === null) return;
    if (draftKind === 'image' || draftKind === 'table' || draftKind === 'block') {
      void apply({kind: draftKind, id, value: draft, insert: insertMedia});
    } else {
      void apply({kind: draftKind, id, text: draft});
    }
  }

  /** @brief Keep drafts intact when the host sends a status update. */
  function select(nodeId: string) {
    if (draft !== null || !state || state.busy) return;
    if (arrowStart) {
      setArrowStart(undefined);
      if (arrowStart.revision !== state.revision) {
        setError('文書が更新されました。矢印の接続先を選び直してください。');
        return;
      }
      void apply({kind: 'arrow', id: arrowStart.id, target: nodeId});
      return;
    }
    setSelected(nodeId);
    setDeleteTarget(null);
  }

  /** @brief Switch the view while retaining the selected document. */
  function toggleView() {
    setMarkdown(!markdown);
    setError('');
  }

  /** @brief Validate a raw source edit against the version it started from. */
  async function saveSource() {
    if (!state || state.busy || sourceDraft === undefined) return;
    try {
      if (draftRevision !== state.revision) throw Error('文書が更新されました。原文と入力内容を確認してください。');
      await applyMarkdown(platform, state, sourceDraft);
      setSourceDraft(undefined);
      setError('');
    } catch (failure) {
      setError(String(failure));
    }
  }
  /** @brief Start editing the annotation on the selected node. */
  function editNote() {
    if (!state || state.busy) return;
    const note = target.root ? state.doc.note : Tree.find(state.doc.roots, id)?.item.note;
    setDraftKind('note');
    setDraft(note ?? '');
    setDraftRevision(state.revision);
  }

  /** @brief Fold or unfold the selected branch. */
  function toggleFold() {
    setFolded(previous => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  /** @brief Activate or clear the currently focused branch. */
  function toggleFocus() {
    if (focusMembers) {
      setFocusId(undefined);
    } else if (id !== ROOT_ID) {
      setFocusId(id);
    }
  }

  /** @brief Route the map keyboard shortcuts without intercepting native text shortcuts. */
  function editorKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || state?.busy) return;
    const shortcut = event.ctrlKey || event.metaKey;
    const input = event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'));
    if (!markdown && draft !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDraft(null);
      } else if (event.key === 'F2' || (shortcut && event.key === 'Enter')) {
        event.preventDefault();
        commitDraft();
      }
      return;
    }
    if (input || sourceDraft !== undefined) return;
    if (shortcut && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) {
        platform.redo();
      } else {
        platform.undo();
      }
    } else if (!markdown && event.key === 'F2') {
      event.preventDefault();
      begin();
    } else if (!markdown && event.key === 'Delete' && id !== ROOT_ID && !shortcut) {
      event.preventDefault();
      setDeleteTarget(id);
    } else if (!markdown && event.ctrlKey && event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) {
        toggleFocus();
      }
    } else if (!markdown && event.ctrlKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      void apply({kind: 'move', id, direction: event.key});
    }
  }

  /** @brief Capture the version when the raw Markdown draft begins. */
  function changeSource(value: string) {
    if (!state) return;
    if (sourceDraft === undefined) {
      setDraftRevision(state.revision);
    }
    setSourceDraft(value);
  }

  /** @brief Remember the map position without touching the document. */
  function trackScroll(left: number, top: number) {
    mapScroll.current = {left, top};
    saveMapSoon.current();
  }

  /** @brief Keep the copied branch locally if the device clipboard is unavailable. */
  async function copySelection() {
    if (!canClipboard) return;
    const data = copyBranch(doc, id);
    if (!data) return;
    setCopied(data);
    try {
      await writeBranch(data);
      setError('枝をコピーしました。');
    } catch {
      setError('枝をアプリ内にコピーしました。「直前の枝を貼り付け」を使えます。');
    }
  }

  /** @brief Apply validated clipboard data as one editing operation. */
  function pasteValue(json: string, html = '', plain = '') {
    try {
      const branch = readBranch(json, html, plain);
      if (!branch) throw Error('貼り付けできる枝やテキストがありません。');
      void apply({kind: 'paste', id, branch});
    } catch (failure) {
      setError(String(failure));
    }
  }

  /** @brief Paste from the device only if the original target is still active. */
  async function pasteDevice() {
    if (!canClipboard || !state) return;
    const revision = state.revision;
    try {
      const branch = await readDeviceBranch();
      const current = clipboardContext.current;
      if (!current?.enabled || current.revision !== revision || current.id !== id) return;
      if (!branch) throw Error('貼り付けできる枝やテキストがありません。');
      await apply({kind: 'paste', id, branch});
    } catch (failure) {
      setError(String(failure));
    }
  }

  /** @brief Respect native copy and paste inside text fields and native selections. */
  function clipboardAllowed(event: ClipboardEvent) {
    if (!canClipboard || event.defaultPrevented) return false;
    const target = event.target;
    return !(target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select')));
  }

  /** @brief Handle Ctrl/Cmd+C for the selected branch. */
  function handleCopy(event: ClipboardEvent) {
    if (!clipboardAllowed(event) || window.getSelection()?.toString()) return;
    const data = copyBranch(doc, id);
    if (!data) return;
    setCopied(data);
    event.clipboardData.setData(BRANCH_TYPE, data.json);
    event.clipboardData.setData('text/html', data.html);
    event.clipboardData.setData('text/plain', data.markdown);
    event.preventDefault();
    setError('枝をコピーしました。');
  }

  /** @brief Handle Ctrl/Cmd+V for structured and plain clipboard content. */
  function handlePaste(event: ClipboardEvent) {
    if (!clipboardAllowed(event) || event.clipboardData.files.length) return;
    const json = event.clipboardData.getData(BRANCH_TYPE);
    const html = event.clipboardData.getData('text/html');
    const plain = event.clipboardData.getData('text/plain');
    if (!json && !plain) return;
    event.preventDefault();
    pasteValue(json, html, plain);
  }

  return <div className="shell" onKeyDown={editorKey} onCopy={handleCopy} onPaste={handlePaste}>
    <Header platform={platform} state={state} editing={draft !== null || sourceDraft !== undefined} markdown={markdown} toggleView={toggleView}
      zoom={zoom} changeZoom={setZoom} mapControls={<div className="map-controls" aria-label="表示設定">
        <button onClick={() => fitMap.current?.()}>全体表示</button>
        <label>最大幅 <select aria-label="ノードの最大幅" value={nodeWidth}
          onChange={event => setNodeWidth(Number(event.target.value))}>
          {Tree.NODE_WIDTH_OPTIONS.map(width => <option value={width} key={width}>{width} px</option>)}
        </select></label>
        {wide && <button aria-pressed={evenSpacing} onClick={() => setEvenSpacing(value => !value)}>等間隔</button>}
        <button aria-pressed={Boolean(focusMembers)} disabled={id === ROOT_ID && !focusMembers} onClick={toggleFocus}>フォーカス</button>
      </div>} print={platform.kind === 'browser' ? () => setPrinting(true) : undefined}/>
    {printing && <PrintView doc={doc} markdown={markdown} finish={finishPrint}/>}
    {markdown ? <MarkdownEditor
      source={sourceDraft ?? doc.originalMarkdown ?? Tree.toMarkdown(doc)}
      disabled={Boolean(state.busy)} dirty={sourceDraft !== undefined}
      change={changeSource} commit={saveSource} cancel={() => setSourceDraft(undefined)}/>
      : <Mindmap fitRef={fitMap} focus={focusMembers} toggleTask={state.format === 'json'
        ? (node, checked, body) => void apply({kind: 'rename', id: node, text: (checked ? '[ ] ' : '[x] ') + body})
        : undefined} initialScroll={mapScroll.current} onScroll={trackScroll} zoom={zoom} changeZoom={setZoom} layout={layout} selected={id} select={select} edit={begin}
        disabled={Boolean(state.busy || draft !== null || arrowStart)}
        move={(source, destination, position) => apply({kind: 'drop', id: source, target: destination, position})}/>}
    {!markdown && <section className="actions" aria-label="編集操作">
      {draft !== null ? <form className="draft-form" onSubmit={event => {
        event.preventDefault();
        commitDraft();
      }}>
        {draftKind === 'table' ? <TableFields value={draft} change={setDraft} disabled={Boolean(state.busy)}/>
          : draftKind === 'image' ? <ImageFields value={draft} change={setDraft} disabled={Boolean(state.busy)}/>
          : draftKind === 'block' ? <BlockFields value={draft} change={setDraft} disabled={Boolean(state.busy)}/>
          : <textarea aria-label={draftKind === 'note' ? '注釈' : '項目名'} disabled={state.busy} autoFocus value={draft}
              onChange={event => setDraft(event.target.value)}/>}
        <button type="submit" disabled={state.busy}>確定</button>
        <button type="button" disabled={state.busy} onClick={() => setDraft(null)}>取消</button>
      </form> : <>
        <button disabled={!editable||state.busy} onClick={() => begin()}>編集</button>
        {state.format === 'json' && <>
          <button disabled={state.busy || (!editable && !table)} onClick={() => beginMedia('table')}>{table ? '表を編集' : '表を追加'}</button>
          <button disabled={state.busy || (!editable && !block)} onClick={() => beginMedia('block')}>{block ? 'ブロックを編集' : 'コードブロックを追加'}</button>
          <button disabled={state.busy || (!editable && !image)} onClick={() => beginMedia('image')}>{image ? '画像を編集' : '画像を追加'}</button>
        </>}
        {state.format === 'json' && <>
          <button disabled={!canClipboard || target.root} onClick={copySelection}>枝をコピー</button>
          <button disabled={!canClipboard} onClick={pasteDevice}>貼り付け</button>
          {copied && <button disabled={!canClipboard} onClick={() => pasteValue(copied.json)}>直前の枝を貼り付け</button>}
        </>}
        <button disabled={!editable || state.busy} onClick={editNote}>注釈</button>
        <button disabled={state.format !== 'json' || state.busy} onClick={() => setArrowStart(arrowStart ? undefined : {id, revision: state.revision})}>
          {arrowStart ? '矢印を取消' : '矢印'}
        </button>
        <button disabled={!target.childCount} onClick={toggleFold}>{folded.has(id) ? '展開' : '折りたたむ'}</button>
        <button disabled={!editable||state.busy} onClick={()=>apply({kind:'add',id})}>＋ 子項目</button>
        <button disabled={target.root||state.busy} onClick={()=>{setDeleteTarget(id);}}>削除</button>
      </>}
      {deleteTarget!==null&&<><span>項目、子項目、関連する矢印を削除しますか？</span><button onClick={()=>{apply({kind:'delete',id:deleteTarget});setDeleteTarget(null);}}>削除を確定</button><button onClick={()=>setDeleteTarget(null)}>取消</button></>}
    </section>}
    <Footer message={error || (arrowStart ? '矢印の接続先を選択してください。' : state.status)} count={layout.nodes.length}/>
  </div>;
}
