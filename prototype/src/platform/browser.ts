/** @file @brief Isolated browser persistence and logical edit history. */
import {readDocument,writeDocument,type Document} from '../domain/document.ts';
import type {Platform, Snapshot} from './types.ts';

/** @brief Create a browser host with a single recovery document.
 * @return Browser platform */
export function browserPlatform(): Platform {
  const key = 'totonou-phase1:' + new URL('./', location.href).pathname + ':document';
  let baseline: string|null = null;
  let blocked = false;
  let state: Snapshot = {doc:readDocument('# 無題\n- 項目\n','markdown'),revision:0,status:'検証版',format:'json'};
  const undo: Document[] = [], redo: Document[] = [];
  let listener: (value:Snapshot)=>void = ()=>{};
  try {
    baseline = localStorage.getItem(key);
    if (baseline !== null) state.doc = readDocument(baseline,'json');
  } catch {
    blocked = true;
    state.status = '復元失敗。既存の保存データは上書きしません。';
  }
  /** @brief Reflect document state and history availability. */
  function publish() {
    listener({...state,canUndo:undo.length>0,canRedo:redo.length>0});
  }
  /** @brief Persist the current document without overwriting changes from other tabs. */
  function persist() {
    try {
      if (blocked || localStorage.getItem(key)!==baseline) {
        blocked = true;
        throw Error('保存領域が競合しています。');
      }
      const raw = writeDocument(state.doc,'json');
      if (raw.length>8_000_000) throw Error('保存容量の上限です。');
      localStorage.setItem(key,raw);
      baseline = raw;
      state.status = '自動保存済み';
    } catch {
      state.status = '自動保存不可。JSONを出力してください。';
    }
  }
  /** @brief Apply a new document and persist it.
   * @param [in] doc Document */
  function replace(doc: Document) {
    state = {...state,doc,revision:state.revision+1};
    persist();
    publish();
  }
  /** @brief Bound retained edit history.
   * @param [in,out] list History
   * @param [in] doc Previous document */
  function remember(list: Document[], doc: Document) {
    list.push(doc);
    while(list.length>60 || (list.length>1 && list.reduce((sum,item)=>sum+writeDocument(item,'json').length,0)>4_000_000)) list.shift();
  }
  return {
    kind:'browser',
    subscribe(fn){listener=fn;publish();return ()=>{listener=()=>{};};},
    start(){},
    commit(doc,revision){if(revision!==state.revision)return;remember(undo,state.doc);redo.length=0;replace(doc);},
    save(){
      const url=URL.createObjectURL(new Blob([writeDocument(state.doc,'json')],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='totonou.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    },
    undo(){const prev=undo.pop();if(prev){remember(redo,state.doc);replace(prev);}},
    redo(){const next=redo.pop();if(next){remember(undo,state.doc);replace(next);}},
    async open(file){
      const revision=state.revision;
      try {
        const raw=await file.text();
        const doc=readDocument(raw,/\.md$/i.test(file.name)?'markdown':'json',file.name);
        if(revision!==state.revision)throw Error('読み込み中に変更されました。');
        remember(undo,state.doc);redo.length=0;replace(doc);
      } catch(error){state.status=String(error);publish();}
    }
  };
}