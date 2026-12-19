/** @file @brief Webview host using VS Code's TextDocument as source of truth. */
import {readDocument,writeDocument} from '../domain/document.ts';
import type {Platform,Snapshot} from './types.ts';
declare const acquireVsCodeApi: () => {postMessage(message:unknown):void};

/** @brief Create a VS Code host with no local document history.
 * @return VS Code platform */
export function vscodePlatform(): Platform {
  const api=acquireVsCodeApi();
  let state: Snapshot|undefined;
  let listener:(value:Snapshot)=>void=()=>{};
  /** @brief Receive the current editor text.
   * @param [in] event Webview message */
  function receive(event:MessageEvent) {
    const msg=event.data;
    if(msg.type!=='document')return;
    try {
      const doc=readDocument(msg.text,msg.format,msg.name);
      state={doc,format:msg.format,revision:msg.version,status:msg.error??(msg.dirty?'未保存':'保存済み')};
    } catch(error) {
      if(state){state={...state,busy:true,status:String(error)};}
      else {state={doc:readDocument('# 無効な文書\n','markdown'),format:msg.format,revision:msg.version,busy:true,status:String(error)};}
    }
    listener(state);
  }
  return {
    kind:'vscode',
    subscribe(fn){listener=fn;window.addEventListener('message',receive);if(state)fn(state);return()=>window.removeEventListener('message',receive);},
    start(){api.postMessage({type:'ready'});},
    commit(doc,revision){
      if(!state||state.busy||revision!==state.revision)return;
      const text=writeDocument(doc,state.format);
      state={...state,busy:true,status:'反映中'};listener(state);
      api.postMessage({type:'edit',version:revision,text});
    },
    save(){api.postMessage({type:'save'});},
    undo(){api.postMessage({type:'undo'});},
    redo(){api.postMessage({type:'redo'});}
  };
}