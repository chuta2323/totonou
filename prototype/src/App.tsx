/** @file @brief Shared editor shell and one logical edit per operation. */
import {useEffect,useMemo,useState, type KeyboardEvent} from 'react';
import {ROOT_ID, Tree, type Edit} from './domain/document.ts';
import {Header} from './components/Header.tsx';
import {Footer} from './components/Footer.tsx';
import {MarkdownEditor} from './components/Markdown/Editor.tsx';
import {Mindmap} from './components/Mindmap.tsx';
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
  const [markdown, setMarkdown] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<string>();
  const [draftRevision, setDraftRevision] = useState<number>();
  const [draftKind, setDraftKind] = useState<'rename' | 'note'>('rename');
  const [arrowStart, setArrowStart] = useState<{id: string; revision: number}>();
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const layout = useMemo(() => state ? Tree.layout(state.doc, folded) : null, [state?.doc, folded]);
  useEffect(()=>{const stop=platform.subscribe(snapshot=>{setState(snapshot);});platform.start();return stop;},[platform]);
  if(!state || !layout)return <main>読み込み中…</main>;
  const doc=state.doc;
  const target=layout.nodes.find(node=>(node.id??ROOT_ID)===selected)??layout.nodes[0];
  const id=target.id??ROOT_ID;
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
    if (nodeId !== ROOT_ID && (!node || !Tree.isTextNode(node))) return;
    setSelected(nodeId);
    setDraftKind('rename');
    setDraft(node?.text ?? state.doc.title);
    setDraftRevision(state.revision);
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

  /** @brief Move the selected branch using the existing keyboard shortcuts. */
  function moveNode(event: KeyboardEvent) {
    if (markdown || draft !== null || !event.ctrlKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    void apply({kind: 'move', id, direction: event.key});
  }

  /** @brief Capture the version when the raw Markdown draft begins. */
  function changeSource(value: string) {
    if (!state) return;
    if (sourceDraft === undefined) {
      setDraftRevision(state.revision);
    }
    setSourceDraft(value);
  }

  return <div className="shell" onKeyDown={moveNode}>
    <Header platform={platform} state={state} editing={draft !== null || sourceDraft !== undefined} markdown={markdown} toggleView={toggleView}/>
    {markdown ? <MarkdownEditor
      source={sourceDraft ?? doc.originalMarkdown ?? Tree.toMarkdown(doc)}
      disabled={Boolean(state.busy)} dirty={sourceDraft !== undefined}
      change={changeSource} commit={saveSource} cancel={() => setSourceDraft(undefined)}/>
      : <Mindmap layout={layout} selected={id} select={select} edit={begin}
        disabled={Boolean(state.busy || draft !== null || arrowStart)}
        move={(source, destination, position) => apply({kind: 'drop', id: source, target: destination, position})}/>}
    {!markdown && <section className="actions" aria-label="編集操作">
      {draft!==null?<form onSubmit={event=>{event.preventDefault();apply({kind:draftKind,id,text:draft});}}><textarea aria-label={draftKind === 'note' ? '注釈' : '項目名'} disabled={state.busy} autoFocus value={draft} onChange={event=>setDraft(event.target.value)}/><button type="submit" disabled={state.busy}>確定</button><button type="button" onClick={()=>setDraft(null)}>取消</button></form>:<>
        <button disabled={!editable||state.busy} onClick={() => begin()}>編集</button>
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
