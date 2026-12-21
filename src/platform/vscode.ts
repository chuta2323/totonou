/** @file @brief Webview host using VS Code's TextDocument as source of truth. */
import {readDocument,writeDocument} from '../domain/document.ts';
import type {Platform,Snapshot} from './types.ts';
declare const acquireVsCodeApi: () => {postMessage(message:unknown):void};

/** @brief Create a VS Code host with no local document history.
 * @return VS Code platform */
export function vscodePlatform(): Platform {
  const api=acquireVsCodeApi();
  let state: Snapshot|undefined;
  let requestId = 0;
  let pending: {id: number; resolve: () => void; reject: (error: Error) => void} | undefined;
  let source: string | undefined;
  let listener:(value:Snapshot)=>void=()=>{};
  /** @brief Receive the current editor text.
   * @param [in] event Webview message */
  function receive(event:MessageEvent) {
    const msg=event.data;
    if(msg.type!=='document')return;
    try {
      const doc = state && source === msg.text ? state.doc : readDocument(msg.text, msg.format, msg.name);
      source = msg.text;
      state={doc,format:msg.format,revision:msg.version,status:msg.error??(msg.dirty?'未保存':'保存済み')};
    } catch(error) {
      if(state){state={...state,busy:true,status:String(error)};}
      else {state={doc:readDocument('# 無効な文書\n','markdown'),format:msg.format,revision:msg.version,busy:true,status:String(error)};}
    }
    if (pending && msg.requestId === pending.id) {
      const request = pending;
      pending = undefined;
      if (msg.error) {
        request.reject(Error(msg.error));
      } else {
        request.resolve();
      }
    }
    listener({...state, busy: state.busy || pending !== undefined});
  }
  return {
    kind:'vscode',
    subscribe(fn){listener=fn;window.addEventListener('message',receive);if(state)fn(state);return()=>window.removeEventListener('message',receive);},
    start(){api.postMessage({type:'ready'});},
    async commit(doc, revision) {
      if (!state || state.busy || pending || revision !== state.revision) throw Error('文書が更新されています。');
      const text = writeDocument(doc, state.format);
      return new Promise<void>((resolve, reject) => {
        pending = {id: ++requestId, resolve, reject};
        listener({...state!, busy: true, status: '反映中'});
        api.postMessage({type: 'edit', version: revision, text, requestId});
      });
    },
    save(){api.postMessage({type:'save'});},
    undo(){api.postMessage({type:'undo'});},
    redo(){api.postMessage({type:'redo'});}
  };
}
