/** @file @brief Shared editor shell and one logical edit per operation. */
import {useEffect,useState,useRef} from 'react';
import {editDocument, ROOT_ID, Tree, type Edit} from './domain/document.ts';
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
  const file=useRef<HTMLInputElement>(null);
  useEffect(()=>{const stop=platform.subscribe(snapshot=>{setState(snapshot);setDraft(null);setDeleteTarget(null);});platform.start();return stop;},[platform]);
  if(!state)return <main>読み込み中…</main>;
  const doc=state.doc;
  const layout=Tree.layout(doc);
  const target=layout.nodes.find(node=>(node.id??ROOT_ID)===selected)??layout.nodes[0];
  const id=target.id??ROOT_ID;
  const editable=target.root||Tree.isTextNode(Tree.find(doc.roots,id)!.item);
  /** @brief Apply and forward an edit through the selected host.
   * @param [in] edit Logical edit */
  function apply(edit:Edit) {
    if(!state||state.busy)return;
    try {platform.commit(editDocument(state.doc,edit),state.revision);setDraft(null);setError('');}
    catch(error){setError(String(error));}
  }
  /** @brief Start editing the selection. */
  function begin(){if(editable&&!state?.busy)setDraft(target.text);}
  return <div className="shell">
    <header><strong>&gt; totonou.</strong><span className="badge">Phase 1</span><div className="spacer"/>
      {platform.open&&<><button onClick={()=>file.current?.click()}>開く</button><input ref={file} hidden type="file" accept=".json,.md" onChange={event=>{const selectedFile=event.target.files?.[0];if(selectedFile)void platform.open?.(selectedFile);event.target.value='';}}/></>}
      <button disabled={state.busy||draft!==null} onClick={()=>platform.save()}>保存</button>
      <button disabled={state.busy||draft!==null||state.canUndo===false} onClick={()=>platform.undo()}>Undo</button>
      <button disabled={state.busy||draft!==null||state.canRedo===false} onClick={()=>platform.redo()}>Redo</button>
    </header>
    <main aria-label="マインドマップ">
      <svg width={layout.width} height={layout.height} aria-label="接続線" className="edges">
        {layout.edges.map((edge,index)=><path key={index} d={Tree.edgePath(edge)}/>)}
        {layout.crossLinks.map((edge,index)=><path key={index} d={Tree.crossPath(edge)} className="arrow"/>)}
      </svg>
      {layout.nodes.map(node=><div key={node.id??ROOT_ID}>
        <button className={'node'+(node.root?' root':'')+((node.id??ROOT_ID)===id?' selected':'')} style={{left:node.x,top:node.y,width:node.w,height:node.h}} onClick={()=>{setSelected(node.id??ROOT_ID);setDraft(null);setDeleteTarget(null);}} onDoubleClick={()=>{setSelected(node.id??ROOT_ID);if(!state.busy&&(node.root||Tree.isTextNode(Tree.find(doc.roots,node.id!)!.item)))setDraft(node.text);}}>{node.image?<img src={node.image.src} alt={node.image.alt}/>:node.lines.join('\n')}</button>
        {node.noteBox&&<small className="note" style={{left:node.noteBox.x,top:node.noteBox.y,width:node.noteBox.w,height:node.noteBox.h}}>{node.note}</small>}
      </div>)}
    </main>
    <section className="actions" aria-label="編集操作">
      {draft!==null?<form onSubmit={event=>{event.preventDefault();apply({kind:'rename',id,text:draft});}}><textarea aria-label="項目名" autoFocus value={draft} onChange={event=>setDraft(event.target.value)}/><button type="submit">確定</button><button type="button" onClick={()=>setDraft(null)}>取消</button></form>:<>
        <button disabled={!editable||state.busy} onClick={begin}>編集</button>
        <button disabled={!editable||state.busy} onClick={()=>apply({kind:'add',id})}>＋ 子項目</button>
        <button disabled={target.root||state.busy} onClick={()=>{setDeleteTarget(id);}}>削除</button>
      </>}
      {deleteTarget!==null&&<><span>項目、子項目、関連する矢印を削除しますか？</span><button onClick={()=>{apply({kind:'delete',id:deleteTarget});setDeleteTarget(null);}}>削除を確定</button><button onClick={()=>setDeleteTarget(null)}>取消</button></>}
    </section>
    <footer role="status">{error||state.status} <span>{layout.nodes.length} 項目</span></footer>
  </div>;
}