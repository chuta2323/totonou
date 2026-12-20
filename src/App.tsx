/** @file @brief Shared editor shell and one logical edit per operation. */
import {useCallback,useEffect,useMemo,useRef,useState, type KeyboardEvent} from 'react';
import {ROOT_ID, Tree, type Edit, type Insertion, type MediaKind} from './domain/document.ts';
import {BlockFields, ImageFields, TableFields} from './components/MediaEditor.tsx';
import {useEditorHeight} from './components/useEditorHeight.ts';
import {Header} from './components/Header.tsx';
import {PrintView} from './components/PrintView.tsx';
import {Footer} from './components/Footer.tsx';
import {MarkdownEditor} from './components/Markdown/Editor.tsx';
import {Mindmap} from './components/Mindmap.tsx';
import {useBranchClipboard} from './application/useBranchClipboard.ts';
import {useMapRecovery} from './application/useMapRecovery.ts';
import {nodeAtPath} from './domain/map-view.ts';
import {insertText, renameText} from './application/node-entry.ts';
import {applyEdit, applyMarkdown, UnmatchedArrows} from './application/commands.ts';
import type {Platform,Snapshot} from './platform/types.ts';

/** @brief Display and edit a document independently of its storage.
 * @param [in] props Host adapter
 * @return Shared editor */
export function App({platform}:{platform:Platform}) {
  const [state,setState]=useState<Snapshot>();
  const currentSnapshot = useRef<Snapshot | undefined>(undefined);
  const writingText = useRef(false);
  const composing = useRef(false);
  const textField = useRef<HTMLTextAreaElement>(null);
  const [placement, setPlacement] = useState<Insertion>('child');
  const [arrowLoss, setArrowLoss] = useState(0);
  const [selected,setSelected]=useState(ROOT_ID);
  const [draft,setDraft]=useState<string|null>(null);
  const [error,setError]=useState('');
  const [moreActions, setMoreActions] = useState(false);
  const [deleteTarget,setDeleteTarget]=useState<string|null>(null);
  const [preferences, setPreferences] = useState(() =>
    platform.readMapPreferences?.() ?? {nodeWidth: Tree.DEFAULT_NODE_WIDTH, evenSpacing: false});
  const {nodeWidth, evenSpacing} = preferences;
  const [shortcutHelp, setShortcutHelp] = useState(false);
  const itemCount = useMemo(() => {
    const pending = [...(state?.doc.roots ?? [])];
    let count = 0;
    while (pending.length) {
      count++;
      for (const child of pending.pop()!.children) pending.push(child);
    }
    return count;
  }, [state?.doc]);
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 761px)').matches);
  const [focusId, setFocusId] = useState<string>();
  const fitMap = useRef<(() => void) | undefined>(undefined);

  const [printing, setPrinting] = useState(false);
  const finishPrint = useCallback(() => setPrinting(false), []);
  const [markdown, setMarkdown] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<string>();
  const editorHeight = useEditorHeight(draft !== null || sourceDraft !== undefined);
  const [draftRevision, setDraftRevision] = useState<number>();
  const [draftKind, setDraftKind] = useState<'rename' | 'note' | 'new-node' | MediaKind>('rename');
  const [insertMedia, setInsertMedia] = useState(false);
  const restored = useRef(false);
  const [arrowStart, setArrowStart] = useState<{id: string; revision: number}>();
  const {zoom, setZoom, mapScroll, folded, setFolded, restoreMap, trackScroll} = useMapRecovery(platform, state);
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
      currentSnapshot.current = snapshot;
      setState(snapshot);
      if (restored.current) return;
      restored.current = true;
      restoreMap(snapshot);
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
        setPlacement(saved.placement ?? 'child');
        setInsertMedia(saved.insert);
        setDraft(saved.value);
      }
      setDraftRevision(snapshot.revision);
    });
    platform.start();
    return stop;
  }, [platform, restoreMap]);

  useEffect(() => {
    if (!state) return;
    if (sourceDraft !== undefined) {
      platform.writeDraft?.({kind: 'markdown', value: sourceDraft, path: [], insert: false}, draftRevision ?? -1);
    } else if (draft !== null) {
      const path = Tree.pathFor(state.doc.roots, selected);
      if (path) {
        platform.writeDraft?.({kind: draftKind, value: draft, path, insert: insertMedia, placement}, draftRevision ?? -1);
      }
    } else {
      platform.writeDraft?.(undefined, state.revision);
    }
  }, [platform, state?.doc, state?.revision, draft, draftKind, sourceDraft, selected, draftRevision, insertMedia, placement]);
  const target = layout?.nodes.find(node => (node.id ?? ROOT_ID) === selected) ?? layout?.nodes[0];
  const id = target?.id ?? ROOT_ID;
  const canClipboard = Boolean(state && !markdown && !state.busy && draft === null && !arrowStart && !deleteTarget && state.format === 'json');
  const {copied, copySelection, pasteDevice, pasteValue, handleCopy, handlePaste} =
    useBranchClipboard({state, id, enabled: canClipboard, notify: setError, apply});
  if (!state || !layout || !target) return <main>読み込み中…</main>;
  const doc = state.doc;
  const selectedNode = target.root ? undefined : Tree.find(doc.roots, id)?.item;
  const table = Tree.tableInfo(selectedNode?.text ?? '');
  const image = Tree.imageInfo(selectedNode?.text ?? '');
  const block = selectedNode ? Tree.nodeBlock(selectedNode) : null;
  const editable = target.root || Boolean(selectedNode && Tree.isTextNode(selectedNode));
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

  /** @brief Open an unsaved entry anchored to a node in the current document. */
  function startEntry(anchor: string, nextPlacement: Insertion, revision: number) {
    setSelected(anchor);
    setDraftKind('new-node');
    setPlacement(nextPlacement);
    setDraftRevision(revision);
    setDraft('');
    setError('');
    requestAnimationFrame(() => textField.current?.focus({preventScroll: true}));
  }

  /** @brief Commit one text edit and optionally continue at its sibling or child. */
  async function confirmText(next?: Insertion, selection?: string) {
    if (!state || state.busy || draft === null || composing.current || writingText.current) return;
    if (draftRevision !== state.revision) {
      setError('文書が更新されました。入力内容を確認し、開き直してください。');
      return;
    }
    const text = draft.trim();
    if (draftKind === 'new-node' && !text) {
      setDraft(null);
      if (selection) {
        setSelected(selection);
      }
      return;
    }
    writingText.current = true;
    try {
      const entry = draftKind === 'new-node' ? insertText(doc, id, placement, text) : renameText(doc, id, text);
      const selectedPath = selection ? Tree.pathFor(entry.document.roots, selection) : null;
      if (entry.document !== doc) {
        await platform.commit(entry.document, state.revision);
      }
      const latest = currentSnapshot.current ?? state;
      const path = selectedPath ?? entry.path;
      const anchor = path.length ? nodeAtPath(latest.doc.roots, path)?.id : ROOT_ID;
      setError('');
      if (next && anchor && latest.format === 'json') {
        if (next === 'child') {
          setFolded(previous => {
            const open = new Set(previous);
            open.delete(anchor);
            return open;
          });
        }
        startEntry(anchor, anchor === ROOT_ID ? 'child' : next, latest.revision);
      } else {
        setDraft(null);
        setSelected(anchor ?? ROOT_ID);
      }
    } catch (failure) {
      setError(String(failure));
    } finally {
      writingText.current = false;
    }
  }

  /** @brief Dispatch the active editor's draft as one history operation. */
  function commitDraft() {
    if (draft === null || composing.current) return;
    if (draftKind === 'image' || draftKind === 'table' || draftKind === 'block') {
      void apply({kind: draftKind, id, value: draft, insert: insertMedia});
    } else if (draftKind === 'note') {
      void apply({kind: 'note', id, text: draft});
    } else {
      void confirmText();
    }
  }

  /** @brief Commit the current label before starting a child of the clicked node. */
  function addAtNode(node: string) {
    if (!state || state.busy || state.format !== 'json' || composing.current || arrowStart) return;
    if (draft === null) {
      startEntry(node, 'child', state.revision);
    } else if (draftKind === 'rename' || draftKind === 'new-node') {
      if (draftKind === 'new-node' && !draft.trim()) {
        startEntry(node, 'child', state.revision);
      } else {
        void confirmText('child', node === id ? undefined : node);
      }
    }
  }

  /** @brief Commit the current label when the map background is clicked. */
  function finishOnBackground() {
    if (draft !== null && (draftKind === 'rename' || draftKind === 'new-node')) {
      void confirmText();
    }
  }

  /** @brief Keep drafts intact when the host sends a status update. */
  function select(nodeId: string) {
    if (!state || state.busy || composing.current) return;
    if (draft !== null) {
      if (nodeId !== id && (draftKind === 'rename' || draftKind === 'new-node')) {
        void confirmText(undefined, nodeId);
      }
      return;
    }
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
    setMoreActions(false);
    setDeleteTarget(null);
  }

  /** @brief Switch the view while retaining the selected document. */
  function toggleView() {
    setMarkdown(!markdown);
    setError('');
  }

  /** @brief Validate a raw source edit against the version it started from. */
  async function saveSource(allowArrowRemoval = false) {
    if (!state || state.busy || sourceDraft === undefined) return;
    try {
      if (draftRevision !== state.revision) throw Error('文書が更新されました。原文と入力内容を確認してください。');
      await applyMarkdown(platform, state, sourceDraft, allowArrowRemoval);
      setArrowLoss(0);
      setSourceDraft(undefined);
      setError('');
    } catch (failure) {
      if (failure instanceof UnmatchedArrows) {
        setArrowLoss(failure.count);
      } else {
        setError(String(failure));
      }
    }
  }
  /** @brief Start editing the annotation on the selected node. */
  function editNote(nodeId = id) {
    if (!state || state.busy) return;
    const note = nodeId === ROOT_ID ? state.doc.note : Tree.find(state.doc.roots, nodeId)?.item.note;
    setSelected(nodeId);
    setDraftKind('note');
    setDraft(note ?? '');
    setDraftRevision(state.revision);
  }

  /** @brief Fold or unfold the selected branch. */
  function toggleFold(nodeId = id) {
    setFolded(previous => {
      const next = new Set(previous);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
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

  /** @brief Navigate the visible map using parent, child, or nearest same-depth node. */
  function navigateMap(nodeId: string, key: string) {
    if (!layout) return;
    const node = Tree.find(doc.roots, nodeId);
    let next: string | undefined;
    if (key === 'ArrowLeft' && node) {
      next = node.parent?.id ?? ROOT_ID;
    } else if (key === 'ArrowRight') {
      next = (node ? node.item.children : doc.roots)[0]?.id;
    } else if (node) {
      const current = layout.nodes.find(item => item.id === nodeId);
      if (!current) return;
      const direction = key === 'ArrowUp' ? -1 : 1;
      const center = current.y + current.h / 2;
      let distance = Infinity;
      for (const item of layout.nodes) {
        const delta = (item.y + item.h / 2 - center) * direction;
        if (item.depth === current.depth && item.id && delta > 0 && delta < distance) {
          next = item.id;
          distance = delta;
        }
      }
    }
    if (!next || !layout.nodes.some(item => (item.id ?? ROOT_ID) === next)) return;
    select(next);
    const destination = window.document.querySelector<HTMLElement>(`[data-map-node="${CSS.escape(next)}"]`);
    destination?.focus();
  }

  /** @brief Route the map keyboard shortcuts without intercepting native text shortcuts. */
  function editorKey(event: KeyboardEvent) {
    if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || state?.busy) return;
    const shortcut = event.ctrlKey || event.metaKey;
    const input = event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'));
    if (!markdown && draft !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDraft(null);
      } else if (event.key === 'F2' || (shortcut && event.key === 'Enter')) {
        event.preventDefault();
        commitDraft();
      } else if (event.target === textField.current && (draftKind === 'rename' || draftKind === 'new-node') &&
          !event.repeat && !event.altKey && !shortcut && (event.key === 'Enter' || event.key === 'Tab')) {
        if (event.key === 'Tab' && (event.shiftKey || state?.format !== 'json')) return;
        event.preventDefault();
        if (event.key === 'Tab') {
          void confirmText('child');
        } else if (event.shiftKey && !event.nativeEvent.getModifierState('AltGraph')) {
          if (id !== ROOT_ID || draftKind === 'new-node') {
            insertLineBreak();
          }
        } else {
          void confirmText(id === ROOT_ID && draftKind !== 'new-node' ? undefined : 'after');
        }
      }
      return;
    }
    if (input || sourceDraft !== undefined) return;
    if (event.key === '?' && !shortcut && !event.altKey && !event.repeat) {
      event.preventDefault();
      setShortcutHelp(previous => !previous);
      return;
    }
    if (event.key === 'Escape' && shortcutHelp) {
      setShortcutHelp(false);
      return;
    }
    if (event.key === 'Escape' && arrowStart) {
      event.preventDefault();
      setArrowStart(undefined);
      return;
    }
    const nodeId = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-map-node]')?.dataset.mapNode : undefined;
    if (!markdown && nodeId && !shortcut && !event.altKey && !arrowStart) {
      const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      if (!event.shiftKey && arrows.includes(event.key)) {
        event.preventDefault();
        navigateMap(nodeId, event.key);
        return;
      }
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        select(nodeId);
        setMoreActions(true);
        return;
      }
      if (state?.format === 'json' && (event.key === 'Enter' || event.key === 'Tab') &&
          (nodeId === id || (event.key === 'Enter' && event.shiftKey)) && !(event.key === 'Tab' && event.shiftKey)) {
        event.preventDefault();
        if (nodeId === ROOT_ID && event.key === 'Enter') {
          if (!event.shiftKey) {
            begin(nodeId);
          }
        } else {
          startEntry(nodeId, event.key === 'Tab' ? 'child' : event.shiftKey ? 'before' : 'after', state.revision);
        }
        return;
      }
    }
    if (shortcut && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) {
        platform.redo();
      } else {
        platform.undo();
      }
    } else if (!markdown && event.key === 'F2') {
      event.preventDefault();
      begin(nodeId ?? id);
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

  /** @brief Insert a line break without committing the current node. */
  function insertLineBreak() {
    const editor = textField.current;
    if (!editor || draft === null || composing.current) return;
    const {selectionStart, selectionEnd} = editor;
    setDraft(draft.slice(0, selectionStart) + '\n' + draft.slice(selectionEnd));
    requestAnimationFrame(() => {
      editor.focus({preventScroll: true});
      editor.setSelectionRange(selectionStart + 1, selectionStart + 1);
    });
  }

  /** @brief Persist only changes explicitly made through a display control.
   * @param [in] width Node width in pixels.
   * @param [in] aligned Whether equal depths are aligned.
   */
  function changePreferences(width: number, aligned: boolean) {
    setPreferences({nodeWidth: width, evenSpacing: aligned});
    platform.writeMapPreferences?.(width, aligned);
  }

  /** @brief Capture the version when the raw Markdown draft begins. */
  function changeSource(value: string) {
    if (!state) return;
    if (sourceDraft === undefined) {
      setDraftRevision(state.revision);
    }
    setArrowLoss(0);
    setSourceDraft(value);
  }

  const inlineEdit = draft !== null && (draftKind === 'rename' || draftKind === 'new-node' || draftKind === 'note')
    ? <textarea className="map-inline-edit" ref={textField} onCompositionStart={() => {composing.current = true;}} onCompositionEnd={() => {composing.current = false;}} aria-label={draftKind === 'note' ? '注釈' : '項目名'} disabled={state.busy} autoFocus value={draft}
              onChange={event => setDraft(event.target.value)}/>
    : undefined;

  return <div className="shell" style={editorHeight === undefined ? undefined : {height: editorHeight}} onKeyDown={editorKey} onCopy={handleCopy} onPaste={handlePaste}>
    <Header platform={platform} state={state} editing={draft !== null || sourceDraft !== undefined} markdown={markdown} toggleView={toggleView}
      zoom={zoom} changeZoom={setZoom} mapControls={<div className="map-controls" aria-label="表示設定">
        <button onClick={() => fitMap.current?.()}>全体表示</button>
        <button type="button" aria-label="キーボードショートカット" aria-expanded={shortcutHelp}
          onClick={() => setShortcutHelp(value => !value)}>?</button>
        <label>最大幅 <select aria-label="ノードの最大幅" value={nodeWidth}
          onChange={event => changePreferences(Number(event.target.value), evenSpacing)}>
          {Tree.NODE_WIDTH_OPTIONS.map(width => <option value={width} key={width}>{width} px</option>)}
        </select></label>
        {wide && <button aria-pressed={evenSpacing} onClick={() => changePreferences(nodeWidth, !evenSpacing)}>等間隔</button>}
        <button aria-pressed={Boolean(focusMembers)} disabled={id === ROOT_ID && !focusMembers} onClick={toggleFocus}>フォーカス</button>
      </div>} print={platform.kind === 'browser' ? () => setPrinting(true) : undefined}/>
    {shortcutHelp && <section className="actions" aria-label="キーボードショートカット">
      <span>F2 編集・確定 / Ctrl＋矢印で枝を移動 / Ctrl＋Zで元に戻す / Escで取消</span>
      <button type="button" onClick={() => setShortcutHelp(false)}>閉じる</button>
    </section>}
    {printing && <PrintView doc={doc} markdown={markdown} finish={finishPrint}/>}
    {markdown ? <MarkdownEditor
      source={sourceDraft ?? doc.originalMarkdown ?? Tree.toMarkdown(doc)}
      disabled={Boolean(state.busy)} dirty={sourceDraft !== undefined}
      change={changeSource} commit={() => saveSource()} cancel={() => {setSourceDraft(undefined); setArrowLoss(0);}}
      arrowLoss={arrowLoss} confirmArrowLoss={() => saveSource(true)} dismissArrowLoss={() => setArrowLoss(0)}/>
      : <Mindmap addChild={state.format === 'json' && !state.busy && !arrowStart && (draft === null || draftKind === 'rename' || draftKind === 'new-node') ? addAtNode : undefined}
        foldBranch={draft === null && !state.busy && !arrowStart ? toggleFold : undefined}
        folded={folded} inlineEdit={inlineEdit} editNote={editNote} openActions={node => {select(node); setMoreActions(true);}} finishOnBackground={finishOnBackground} fitRef={fitMap} focus={focusMembers} toggleTask={state.format === 'json'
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
          : null}
        {(draftKind === 'new-node' || (draftKind === 'rename' && id !== ROOT_ID && selectedNode?.format !== 'heading')) &&
          <button type="button" disabled={state.busy} onClick={insertLineBreak}>改行</button>}
        {(draftKind === 'rename' || draftKind === 'new-node') && (id !== ROOT_ID || draftKind === 'new-node') && state.format === 'json' &&
          <button type="button" disabled={state.busy} onClick={() => confirmText('before')}>上に追加</button>}
        <button type="submit" disabled={state.busy}>確定</button>
        <button type="button" disabled={state.busy} onClick={() => {composing.current = false; setDraft(null);}}>取消</button>
      </form> : <>
        <button disabled={!editable||state.busy} onClick={() => begin()}>編集</button>
        <button disabled={!editable || state.busy} onClick={() => apply({kind:'add',id})}>＋ 子項目</button>
        {!wide && <button aria-label="その他の編集操作" aria-expanded={moreActions} onClick={() => setMoreActions(!moreActions)}>⋯</button>}
        {(wide || moreActions) && <>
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
        <button disabled={!editable || state.busy} onClick={() => editNote()}>注釈</button>
        {state.format === 'json' && editable && !target.root && ([
          ['list', '箇条書き'], ['ordered', '番号付き'], ['task', 'チェック項目'],
        ] as const).map(([format, label]) =>
          <button key={format} disabled={state.busy} onClick={() => apply({kind: 'format', id, format})}>{label}</button>)}

        <button disabled={state.format !== 'json' || state.busy} onClick={() => setArrowStart(arrowStart ? undefined : {id, revision: state.revision})}>
          {arrowStart ? '矢印を取消' : '矢印'}
        </button>
        <button disabled={!target.childCount} onClick={() => toggleFold()}>{folded.has(id) ? '展開' : '折りたたむ'}</button>
        <button disabled={target.root||state.busy} onClick={()=>{setDeleteTarget(id);}}>削除</button>
        </>}
      </>}
      {deleteTarget!==null&&<><span>項目、子項目、関連する矢印を削除しますか？</span><button onClick={()=>{apply({kind:'delete',id:deleteTarget});setDeleteTarget(null);}}>削除を確定</button><button onClick={()=>setDeleteTarget(null)}>取消</button></>}
    </section>}
    <Footer message={error || (arrowStart ? '矢印の接続先を選択してください。' : state.status)} count={itemCount}/>
  </div>;
}
